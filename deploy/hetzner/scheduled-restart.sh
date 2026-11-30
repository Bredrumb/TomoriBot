#!/usr/bin/env bash
set -euo pipefail

# The bot's anonymous working set grows steadily without plateauing, so it sinks
# progressively into swap while resident memory stays flat. Once swap depth is large
# enough, major-fault stalls hold handlers long enough that Bun's SQL pool retires
# their queries on its idle timeout, and every database-touching handler starts
# failing together. The gateway heartbeat is independent of handlers, so the bot goes
# on reporting healthy while this happens and nothing restarts it. Recycling on a
# timer bounds the swap depth. This treats the symptom, not the accumulation.
#
# searxng also grows across the host's whole uptime (measured at 22MB to 95MB between a
# fresh boot and 13 hours), and nothing else restarts it. It cannot bound itself: its
# Granian worker respawns on an RSS ceiling, but RSS reads near zero once the worker is
# swapped out, so the guard is anti-correlated with the pressure it exists to catch.

# A searxng failure must not block the bot's own restart, which is the one that matters,
# but it must not pass silently either.
DEGRADED=0

host_swap_mb() { free -m | awk '/^Swap:/ { print $3 }'; }

echo "host_swap_before=$(host_swap_mb)MB"

# Recycled before the bot so its cold start, which is the most allocation-heavy moment
# in the cycle, runs with the reclaimed headroom already available.
SEARX_CID="$(docker ps -q --filter 'label=com.docker.compose.service=searxng' | head -1)"
if [ -n "$SEARX_CID" ]; then
  if docker restart -t 15 "$SEARX_CID" > /dev/null; then
    echo "recycled searxng"
  else
    echo "WARNING: failed to recycle searxng"
    DEGRADED=1
  fi
else
  echo "searxng not running; skipping"
fi

# Resolve through the compose label instead of the generated container name, which
# would silently stop matching if the compose project were ever renamed.
CID="$(docker ps -q --filter 'label=com.docker.compose.service=tomoribot' | head -1)"
if [ -z "$CID" ]; then
  echo "no running tomoribot container; co-tenants recycled, nothing else to do"
  echo "host_swap_after=$(host_swap_mb)MB"
  exit "$DEGRADED"
fi
CID="$(docker inspect -f '{{.Id}}' "$CID")"

swap_mb() {
  local f="/sys/fs/cgroup/system.slice/docker-$1.scope/memory.swap.current"
  if [ -r "$f" ]; then echo $(( $(cat "$f") / 1048576 )); else echo "?"; fi
}

# Anonymous memory plus swap, because RSS reads low exactly when pages have been swapped
# out, which is the growth this gate exists to catch.
footprint_mb() {
  local d="/sys/fs/cgroup/system.slice/docker-$1.scope" anon="" swap=""
  anon="$(awk '/^anon / { print $2 }' "$d/memory.stat" 2>/dev/null)" || true
  swap="$(cat "$d/memory.swap.current" 2>/dev/null)" || true
  if [ -z "$anon" ] || [ -z "$swap" ]; then echo "?"; return; fi
  echo $(( (anon + swap) / 1048576 ))
}

# A skipped container plus the largest measured day of growth (about 660 MB) stays under the
# bot's 75% memory warning line (2304 MB of its 3072 MB limit) until the next run.
RECYCLE_FOOTPRINT_MB=1600

# A deploy recreates the container, which already resets the swap depth this exists to
# bound. Restarting a young container spends an outage and buys nothing. The co-tenants
# above are recycled regardless, since their growth tracks host uptime rather than this
# container's age.
STARTED="$(docker inspect -f '{{.State.StartedAt}}' "$CID")"
AGE=$(( $(date +%s) - $(date -d "$STARTED" +%s) ))
if [ "$AGE" -lt 21600 ]; then
  echo "container is $AGE seconds old (under 6h); skipping bot restart"
  echo "host_swap_after=$(host_swap_mb)MB"
  exit "$DEGRADED"
fi

# Skipping a healthy container keeps long uptimes observable, which is how a leak is told
# apart from warmup. An unreadable footprint restarts, since the gate cannot vouch for it.
FOOTPRINT="$(footprint_mb "$CID")"
if [ "$FOOTPRINT" != "?" ] && [ "$FOOTPRINT" -lt "$RECYCLE_FOOTPRINT_MB" ]; then
  echo "footprint $FOOTPRINT MB under $RECYCLE_FOOTPRINT_MB MB (age=$AGE seconds); skipping bot restart"
  echo "host_swap_after=$(host_swap_mb)MB"
  exit "$DEGRADED"
fi

T0=$(date +%s)
echo "restarting: age=$AGE seconds footprint=$FOOTPRINT MB cg_swap=$(swap_mb "$CID")MB"

# Docker's 10s default stop grace is short enough to SIGKILL the bot partway through
# its own shutdown.
docker restart -t 40 "$CID"

for _ in $(seq 1 30); do
  if curl -sf -o /dev/null --max-time 5 http://127.0.0.1:8081/healthz; then
    echo "healthy after $(( $(date +%s) - T0 ))s, cg_swap=$(swap_mb "$CID")MB"
    echo "host_swap_after=$(host_swap_mb)MB"
    exit "$DEGRADED"
  fi
  sleep 3
done

# Exiting non-zero leaves the unit visibly failed, since an unattended restart that
# never came back must not look identical to a successful one.
echo "ERROR: not healthy within 90s of restart"
echo "host_swap_after=$(host_swap_mb)MB"
exit 1
