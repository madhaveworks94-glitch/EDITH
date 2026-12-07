#!/usr/bin/env bash
# Moves the flat uploaded files into the right folders. Safe to run more than once.
cd "$(dirname "$0")" || exit 1
mkdir -p server src public
mv_if() { if [ -f "$1" ]; then mv "$1" "$2/"; fi; }
for f in main config db keys llm director project senses browser gmail render training timeline; do mv_if "$f.js" server; done
for f in index.ts Root.tsx Main.tsx types.ts fonts.ts timeline.ts; do mv_if "$f" src; done
for f in index.html style.css app.js; do mv_if "$f" public; done
printf 'node_modules/\ndata/\nout/\n.env\n*.log\n.DS_Store\n' > .gitignore
echo "EDITH files organized."
