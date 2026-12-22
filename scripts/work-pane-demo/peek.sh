#!/bin/sh
# herdr のペインの画面から、右に出ている work-pane の欄だけを切り出して出す（枠の罫線は外す）。
# 使い方: scripts/work-pane-demo/peek.sh [ペイン ID]   （既定は呼んだペイン。--format ansi を足すと色も出る）
set -eu
pane=${1:-$HERDR_PANE_ID}
[ $# -gt 0 ] && shift
herdr pane read "$pane" --source visible "$@" | python3 -I -c '
import re, sys, unicodedata
lines = sys.stdin.read().split("\n")
def width(ch):
    return 2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1
# 欄の左端: 40 桁より右にある、枠の左上の角から取る（角丸の枠と、設定 neon の太い枠）。
# neon では会話の余白にも方眼の縦線が出るので、縦線では見つけられない
col = None
for line in lines:
    corner = re.search("\u256d\u2500{8}|\u250f\u2501{8}", line)
    if corner and sum(map(width, line[:corner.start()])) > 40:
        col = sum(map(width, line[:corner.start()]))
        break
if col is None:
    sys.exit("work-pane の欄が見つからない（ペインが閉じているか、画面が狭い）")
for line in lines:
    out, c = "", 0
    for ch in line:
        if c >= col:
            out += ch
        c += width(ch)
    out = out.lstrip("\u2502\u2503").removeprefix(" ").rstrip().rstrip("\u2502\u2503").rstrip()
    # 枠だけの行（角と横線）・方眼だけの行・閉じるボタンだけの行は出さない
    if out.strip(" \u256d\u256e\u2570\u256f\u2500\u2715\u250f\u2513\u2517\u251b\u2501\u2502\u253c") != "":
        print(out)
'
