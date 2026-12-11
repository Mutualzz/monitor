#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${RELAY:-}" ]]; then
  echo "Set RELAY to the relay's SSH target, for example RELAY=ubuntu@host" >&2
  exit 1
fi

cd "$(dirname "$0")/.."
pnpm build
scp dist/index.mjs deploy/mutualzz-monitor.service "$RELAY:/tmp/"
ssh -t "$RELAY" '
  sudo install -o root -g root -m 0644 /tmp/index.mjs /opt/mutualzz-monitor/index.mjs &&
  sudo install -o root -g root -m 0644 /tmp/mutualzz-monitor.service /etc/systemd/system/mutualzz-monitor.service &&
  rm /tmp/index.mjs /tmp/mutualzz-monitor.service &&
  sudo systemctl daemon-reload &&
  sudo systemctl enable mutualzz-monitor &&
  sudo systemctl restart mutualzz-monitor &&
  sleep 3 &&
  systemctl --no-pager --lines=5 status mutualzz-monitor
'
