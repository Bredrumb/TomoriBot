#!/usr/bin/env bash
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root." >&2; exit 1; }
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
install -d -m 0700 /etc/tomoribot /etc/tomoribot/postgres /etc/tomoribot/backup
install -m 0644 docker-compose.yml /etc/tomoribot/
install -m 0644 postgres/Dockerfile postgres/postgresql.conf postgres/pg_hba.conf /etc/tomoribot/postgres/
install -m 0600 postgres/roles.sql postgres/grants.sql postgres/rowcounts.sql /etc/tomoribot/postgres/
for script in bootstrap migrate verify-host deploy; do
  install -m 0700 "$script.sh" "/etc/tomoribot/$script.sh"
done
install -d -m 0755 /usr/local/lib/tomoribot
install -m 0755 deploy-request.py /usr/local/lib/tomoribot/deploy-request.py
install -m 0755 runner-job-started.sh /usr/local/lib/tomoribot/runner-job-started.sh
for runner_unit in /etc/systemd/system/actions.runner.*.service; do
  [[ -e $runner_unit ]] || continue
  install -d -m 0755 "$runner_unit.d"
  printf '[Service]\nEnvironment=ACTIONS_RUNNER_HOOK_JOB_STARTED=/usr/local/lib/tomoribot/runner-job-started.sh\n' \
    > "$runner_unit.d/job-started-hook.conf"
done
install -d -m 0700 /etc/tomoribot/deploy /var/lib/tomoribot-deploy
if ! getent passwd 999 >/dev/null; then
  useradd --system --uid 999 --gid nogroup --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin tomori-postgres
fi
[[ $(getent passwd 999 | cut -d: -f1) == tomori-postgres ]] || {
  echo "Host UID 999 must belong to tomori-postgres, because the PostgreSQL container runs as that UID." >&2; exit 1;
}
if ! id tomori-ci >/dev/null 2>&1; then
  useradd --system --create-home --home-dir /var/lib/tomoribot-runner --shell /usr/sbin/nologin tomori-ci
fi
install -m 0440 runner.sudoers /etc/sudoers.d/tomoribot-runner
visudo -cf /etc/sudoers.d/tomoribot-runner
install -m 0755 backup.sh /usr/local/bin/tomoribot-backup.sh
install -m 0755 alert.sh /usr/local/sbin/tomoribot-alert
install -m 0755 login-alert.sh /usr/local/sbin/tomoribot-login-alert
login_hook="session optional pam_exec.so quiet /usr/local/sbin/tomoribot-login-alert"
for service in sshd login; do
  grep -qxF "$login_hook" "/etc/pam.d/$service" || printf '%s\n' "$login_hook" >> "/etc/pam.d/$service"
done
install -m 0755 install-vertex-key.sh /usr/local/sbin/tomoribot-install-vertex-key
install -m 0755 install-tunnel-token.sh /usr/local/sbin/tomoribot-install-tunnel-token
install -m 0644 systemd/* /etc/systemd/system/
install -m 0755 progress-watchdog.sh /usr/local/sbin/tomoribot-progress-watchdog.sh
install -m 0755 scheduled-restart.sh /usr/local/sbin/tomoribot-scheduled-restart.sh
[[ -e /etc/tomoribot/watchdog.conf ]] || install -m 0644 watchdog.conf /etc/tomoribot/watchdog.conf
systemctl daemon-reload
echo "Files installed; gateway and timers remain stopped."
