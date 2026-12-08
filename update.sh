#!/usr/bin/env bash
# One command update: pulls new files from GitHub, sorts them into folders, restarts EDITH.
cd "$(dirname "$0")" || exit 1
git add -A && git commit -qm "local changes" 2>/dev/null
git pull --no-rebase --no-edit -q || { echo "PULL FAILED. Send a screenshot to Claude."; exit 1; }
bash organize.sh
npm install --no-audit --no-fund
pkill -f "node server/main.js" 2>/dev/null
sleep 1
nohup npm start > /tmp/edith.log 2>&1 &
sleep 4
cat /tmp/edith.log
git add -A && git commit -qm "update" 2>/dev/null
git push -q 2>/dev/null
echo "Updated. Open EDITH from the Ports tab (port 3000) and refresh the page."
