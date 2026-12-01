#!/usr/bin/env bash
set -euo pipefail
# pam_exec runs with only the PAM environment, which need not set PATH.
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[[ ${PAM_TYPE:-} == open_session ]] || exit 0
# grafana-tunnel reconnects whenever the operator workstation wakes, and it can only forward the read-only metrics port.
[[ ${PAM_USER:-} != grafana-tunnel ]] || exit 0
exec /usr/local/sbin/tomoribot-alert "login as ${PAM_USER:-unknown}" \
  "Through ${PAM_SERVICE:-unknown} from ${PAM_RHOST:-the local console}."
