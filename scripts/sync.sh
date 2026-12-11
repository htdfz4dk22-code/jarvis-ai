#!/usr/bin/env bash
# Synchronise le projet entre deux developpeurs, puis lance JARVIS.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== git pull --rebase =="
if ! git pull --rebase --autostash; then
  echo "!! conflit : resous-le, puis 'git rebase --continue' et relance ce script."
  exit 1
fi

echo "== dependances =="
npm install --silent

echo "== taches ouvertes =="
grep -E '^- \[ \]' TASKS.md || echo "(aucune)"

echo "== acces =="
node scripts/setup.mjs || echo "(corrige les lignes FAIL ci-dessus)" 

echo "== demarrage =="
exec npm start
