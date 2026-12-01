#!/usr/bin/env bash
set -euo pipefail
if [[ ${GITHUB_WORKFLOW_REF:-} == */.github/workflows/deploy-hetzner.yml@refs/heads/release &&
  ${GITHUB_REF:-} == refs/heads/release && ${GITHUB_JOB:-} == deploy &&
  ${GITHUB_EVENT_NAME:-} =~ ^(push|workflow_dispatch)$ ]]; then
  exit 0
fi
logger -t tomoribot-runner-hook -- \
  "Refused ${GITHUB_EVENT_NAME:-unknown} job ${GITHUB_JOB:-unknown} from ${GITHUB_WORKFLOW_REF:-unknown}"
sudo -n /usr/local/sbin/tomoribot-alert "runner refused a job" "See journalctl -t tomoribot-runner-hook on the host." || true
echo "This runner only accepts the deploy job of deploy-hetzner.yml from release." >&2
exit 1
