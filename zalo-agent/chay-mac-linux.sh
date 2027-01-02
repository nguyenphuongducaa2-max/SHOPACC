#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
echo "=========================================================="
echo "  KHO ACC NGUYEN DUC - ZALO AGENT 24/7 (macOS / Linux)"
echo "=========================================================="
if [ ! -d "node_modules" ]; then
  echo "[1/2] Dang cai dat thu vien..."
  npm install --no-audit --no-fund
  npx playwright install chromium
fi
while true; do
  node agent.mjs || true
  echo "[!] Tu dong khoi dong lai sau 6 giay..."
  sleep 6
done
