#!/bin/sh
# herdr のペインの画面から、右に出ている work-pane の欄だけを切り出して出す（枠の罫線は外す）。
# 使い方: scripts/work-pane-demo/peek.sh [ペイン ID]   （既定は呼んだペイン。--format ansi を足すと色も出る）
set -eu
pane=${1:-$HERDR_PANE_ID}
[ $# -gt 0 ] && shift
herdr pane read "$pane" --source visible "$@" | python3 -I -c '
import sys, unicodedata
lines = sys.stdin.read().split("\n")
def width(ch):
    return 2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1
# 欄の左端: 左が空白だけで、40 桁より右に縦線のある行から取る
col = None
for line in lines:
    rest = line.lstrip(" ")
    if rest.startswith("\u2502") and len(line) - len(rest) > 40:
        col = len(line) - len(rest)
        break
if col is None:
    sys.exit("work-pane の欄が見つからない（ペインが閉じているか、画面が狭い）")
for line in lines:
    out, c = "", 0
    for ch in line:
        if c >= col:
            out += ch
        c += width(ch)
    out = out.lstrip("\u2502").removeprefix(" ").rstrip().removesuffix("\u2502").rstrip()
    # 枠だけの行（角と横線）と、閉じるボタンだけの行は出さない
    if out.strip(" \u256d\u256e\u2570\u256f\u2500\u2715") != "":
        print(out)
'
