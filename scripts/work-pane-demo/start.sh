#!/bin/sh
# work-pane のデモの準備: 架空の注文アプリを作業フォルダに広げ、呼んだペインの下に herdr のペインを 2 つ開いて、
# サブセッション demo-a・demo-b の claude を起動する。あとは herdr agent prompt demo-a "…" で作業を渡す。
# herdr の中（HERDR_ENV=1）から呼ぶ。片付けは stop.sh。
#
# 使い方: scripts/work-pane-demo/start.sh [作業フォルダ]   （既定 /tmp/work-pane-demo-herdr）
set -eu
[ "${HERDR_ENV:-}" = 1 ] || { echo 'herdr の中で実行する' >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
dir=${1:-/tmp/work-pane-demo-herdr}

# 前回のデモで書き足した行を消すため、毎回上書きで広げ直す。git にしておくと、差分の欄にも変更が出る
mkdir -p "$dir"
cp -R "$here/fixture/." "$dir/"
cd "$dir"
[ -d .git ] || { git init -q && git add -A && git -c user.name=demo -c user.email=demo@example.invalid commit -qm init; }

pane_of() { python3 -I -c 'import json,sys; print(json.load(sys.stdin)["result"]["pane"]["pane_id"])'; }
a=$(herdr pane split "$HERDR_PANE_ID" --direction down --cwd "$dir" --no-focus | pane_of)
b=$(herdr pane split "$a" --direction right --cwd "$dir" --no-focus | pane_of)
printf '%s\n%s\n' "$a" "$b" > "$dir/.panes"

# 初めてのフォルダでは「Trust this folder?」で止まり、agent start が agent_not_ready で返る。
# 信頼はフォルダの場所ごとに 1 回なので、既定の場所を使い続ければ 2 回目からは止まらない
for pair in "demo-a $a" "demo-b $b"; do
  set -- $pair
  herdr agent start "$1" --kind claude --pane "$2" >/dev/null 2>&1 ||
    echo "$1 は起動の途中で止まった（初回なら信頼の確認）。ペイン $2 で選んでから使う: herdr agent read $1 --source visible" >&2
done
echo "demo-a=$a demo-b=$b dir=$dir"
