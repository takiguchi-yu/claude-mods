#!/bin/sh
# mod の検査をまとめて流す: 型検査・claude plugin validate・claude plugin test・仕様の ID とテストの対応。
# 使い方: scripts/check.sh [mod ...]   （省略時は .claude-plugin/plugin.json のあるフォルダすべて）
# pre-commit（.githooks/pre-commit）は、変えたファイルのある mod だけを渡す。
set -eu
cd "$(dirname "$0")/.."

if [ "$#" -eq 0 ]; then
  set -- $(for d in */.claude-plugin/plugin.json; do dirname "$(dirname "$d")"; done)
fi

for mod in "$@"; do
  echo "== $mod"
  ./node_modules/.bin/tsc -p "$mod"
  # validate は警告だけなら 0 で終わる。出力が長いので、失敗したときだけ全文を出す
  out=$(claude plugin validate "$mod" 2>&1) || { printf '%s\n' "$out"; exit 1; }
  printf '%s\n' "$out" | tail -n 1
  out=$(claude plugin test "$mod" 2>&1) || { printf '%s\n' "$out" | grep -A 20 '^(fail)' || printf '%s\n' "$out"; exit 1; }
  printf '%s\n' "$out" | tail -n 1
done
node scripts/check-spec-ids.mjs "$@"
