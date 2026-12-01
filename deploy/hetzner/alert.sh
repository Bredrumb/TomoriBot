#!/usr/bin/env bash
set -euo pipefail
source /etc/tomoribot/alert-email.env
body=$(jq -n --arg from "$ALERT_FROM" --arg to "$ALERT_TO" --arg subject "$(hostname): $1" --arg text "$2" \
  '{from: $from, to: [$to], subject: $subject, text: $text}')
# The key goes through stdin so it never appears in the process list.
printf 'header = "Authorization: Bearer %s"\n' "$RESEND_API_KEY" |
  curl -fsS --connect-timeout 3 --max-time 5 --config - -H 'Content-Type: application/json' \
    --data "$body" https://api.resend.com/emails >/dev/null
