#!/usr/bin/env bash
set -euo pipefail
umask 077

mapfile -t lines
[[ ${#lines[@]} -eq 1 ]] || { echo "Expected one public key." >&2; exit 1; }
read -r type data _ <<< "${lines[0]%$'\r'}"
[[ $type == ssh-ed25519 ]] || { echo "Expected an Ed25519 public key." >&2; exit 1; }
printf '%s %s\n' "$type" "$data" | ssh-keygen -lf - >/dev/null

dir=/var/lib/tomoribot-ci/.ssh
tmp=$(mktemp "$dir/.authorized_keys.XXXXXX")
trap 'rm -f "$tmp"' EXIT
printf 'restrict,command="/usr/bin/sudo -n /usr/local/lib/tomoribot/deploy-request.py" ssh-ed25519 %s\n' "$data" > "$tmp"
chmod 0644 "$tmp"
mv -f "$tmp" "$dir/authorized_keys"
