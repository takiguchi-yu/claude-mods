#!/bin/sh
# start.sh で開いたペインを閉じる（サブセッションの claude も終わる）。作業フォルダは残す。
# 使い方: scripts/work-pane-demo/stop.sh [作業フォルダ]   （既定 /tmp/work-pane-demo-herdr）
set -eu
dir=${1:-/tmp/work-pane-demo-herdr}
[ -f "$dir/.panes" ] || { echo "開いたペインの記録が無い: $dir/.panes" >&2; exit 1; }
while read -r pane; do
  herdr pane close "$pane" >/dev/null 2>&1 && echo "closed $pane" || echo "閉じられなかった（もう無い）: $pane"
done < "$dir/.panes"
: > "$dir/.panes"
