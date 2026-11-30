#!/usr/bin/env bash
set -uo pipefail

# Docker restarts a container that exits and leaves a merely unhealthy one alone, so the
# failure this covers is the one where the process is alive and reporting healthy while
# making no progress. That is not hypothetical: a heap snapshot once left the main thread
# pinned for 15.5 hours while Discord stayed connected and /healthz kept answering 200, and
# nothing recorded it. Readiness and websocket ping are both blind to it, which is why the
# bot publishes event-loop staleness separately.
#
# Two shapes count as no progress and they look different on the wire. A starved loop still
# answers /healthz, with an inflated stalenessMs. A fully blocked one cannot answer at all,
# because the health server shares that loop, so the probe times out instead. Treating only
# the first would miss the worse case.
#
# This runs on the host rather than in the bot deliberately: an in-process detector stops
# running during exactly the starvation it exists to detect.

# Defaults precede the config file so a missing or partial file cannot leave a variable
# unset under set -u.
WATCHDOG_ARMED=false
WATCHDOG_STALENESS_LIMIT_MS=30000
WATCHDOG_REQUIRED_FAILURES=5
WATCHDOG_WINDOW_CHECKS=8
WATCHDOG_STARTUP_GRACE_SEC=900
WATCHDOG_MIN_ACTION_INTERVAL_SEC=3600

CONF=/etc/tomoribot/watchdog.conf
if [ -r "$CONF" ]; then . "$CONF"; fi

# State lives on tmpfs so a reboot clears it, which is correct: booting already produced a
# fresh container, and accumulated check history describes a process that is gone.
# HISTORY holds one character per recent check, oldest first: x stalled, . made progress.
STATE=/run/tomoribot-watchdog.state
HISTORY=""
LAST_ACTION_AT=0
if [ -r "$STATE" ]; then . "$STATE"; fi

save_state() {
  printf 'HISTORY=%s\nLAST_ACTION_AT=%s\n' "$HISTORY" "$LAST_ACTION_AT" > "$STATE"
}

count_failures() {
  printf '%s' "$HISTORY" | tr -cd x | wc -c | tr -d ' '
}

NOW=$(date +%s)
PREVIOUS=$(printf '%s' "$HISTORY" | tail -c 1)

# Recorded as a stall before probing and corrected only on success. Under deep starvation
# systemd kills this unit at TimeoutStartSec before it finishes, and a check that could not
# complete is itself evidence of no progress; recording afterwards would drop exactly those
# checks from the window.
HISTORY=$(printf '%sx' "$HISTORY" | tail -c "$WATCHDOG_WINDOW_CHECKS")
save_state

BODY=$(curl -sf --max-time 5 http://127.0.0.1:8081/healthz 2>/dev/null)
PROBE_RC=$?
REASON=""

if [ "$PROBE_RC" -ne 0 ]; then
  REASON="probe failed rc=$PROBE_RC"
  STALLED=1
else
  # sed rather than jq, which is not installed on this host.
  STALENESS=$(printf '%s' "$BODY" | sed -n 's/.*"stalenessMs":\([0-9]*\).*/\1/p' | head -1)
  if [ -z "$STALENESS" ]; then
    # A build with no eventLoop field is not a stall and must not be treated as one.
    echo "no stalenessMs in /healthz body; this build predates the event-loop monitor, skipping"
    HISTORY=""
    save_state
    exit 0
  fi
  if [ "$STALENESS" -ge "$WATCHDOG_STALENESS_LIMIT_MS" ]; then
    REASON="staleness $STALENESS ms at or above the $WATCHDOG_STALENESS_LIMIT_MS ms limit"
    STALLED=1
  else
    STALLED=0
  fi
fi

if [ "$STALLED" -eq 0 ]; then
  HISTORY="$(printf '%s' "$HISTORY" | sed 's/x$//')."
  save_state
  if [ "$PREVIOUS" = "x" ]; then
    echo "progress resumed ($(count_failures) of the last $WATCHDOG_WINDOW_CHECKS checks stalled)"
  fi
  exit 0
fi

FAILURES=$(count_failures)
echo "no progress: $REASON ($FAILURES of the last $WATCHDOG_WINDOW_CHECKS checks stalled, acting at $WATCHDOG_REQUIRED_FAILURES)"

if [ "$FAILURES" -lt "$WATCHDOG_REQUIRED_FAILURES" ]; then exit 0; fi

CID=$(docker ps -q --filter 'label=com.docker.compose.service=tomoribot' | head -1)
if [ -z "$CID" ]; then
  echo "no running tomoribot container; nothing to recycle"
  exit 0
fi

STARTED=$(docker inspect -f '{{.State.StartedAt}}' "$CID")
AGE=$(( NOW - $(date -d "$STARTED" +%s) ))
if [ "$AGE" -lt "$WATCHDOG_STARTUP_GRACE_SEC" ]; then
  echo "container is $AGE seconds old, inside the $WATCHDOG_STARTUP_GRACE_SEC second grace; not acting"
  exit 0
fi

SINCE_ACTION=$(( NOW - LAST_ACTION_AT ))
if [ "$LAST_ACTION_AT" -ne 0 ] && [ "$SINCE_ACTION" -lt "$WATCHDOG_MIN_ACTION_INTERVAL_SEC" ]; then
  # Repeating inside the limit means the previous recycle did not fix it, which is a
  # different and worse problem than a single stall, so it is said louder.
  echo "ALERT: still stalled $SINCE_ACTION seconds after the last recycle; rate limit holds, not acting"
  exit 0
fi

if [ "$WATCHDOG_ARMED" != "true" ]; then
  echo "OBSERVE-ONLY: would recycle co-tenants then the bot ($REASON, age=$AGE s). Set WATCHDOG_ARMED=true in $CONF to arm."
  # The action time advances even when disarmed, so the rate limit is exercised during the
  # observation period rather than meeting reality for the first time once armed.
  LAST_ACTION_AT=$NOW
  HISTORY=""
  save_state
  exit 0
fi

echo "ACTING: $REASON (age=$AGE s)"
LAST_ACTION_AT=$NOW
HISTORY=""
save_state

# Co-tenants first, matching the scheduled recycle order: recycling them alone was measured
# cutting host IO pressure 43%, and it is the cheaper rung. A failure here must not block
# the bot's own restart, which is the one that matters.
SEARX_CID=$(docker ps -q --filter 'label=com.docker.compose.service=searxng' | head -1)
if [ -n "$SEARX_CID" ]; then
  docker restart -t 15 "$SEARX_CID" > /dev/null && echo "recycled searxng" || echo "WARNING: failed to recycle searxng"
fi

# Matches the scheduled recycle's grace: Docker's 10s default is short enough to SIGKILL
# the bot partway through its own shutdown.
docker restart -t 40 "$CID"

for _ in $(seq 1 30); do
  if curl -sf -o /dev/null --max-time 5 http://127.0.0.1:8081/healthz; then
    echo "healthy again after $(( $(date +%s) - NOW )) seconds"
    exit 0
  fi
  sleep 3
done

# Exiting non-zero leaves the unit visibly failed, since a recycle that never came back
# must not look identical to a successful one.
echo "ERROR: not healthy within 90s of the watchdog recycle"
exit 1
