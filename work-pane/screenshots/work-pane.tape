# README の work-pane.gif と work-pane.png を撮り直す vhs のスクリプト。リポジトリ直下で実行する。
#   vhs work-pane/screenshots/work-pane.tape
#   ffmpeg -y -ss 9 -t 40 -i /tmp/work-pane.mp4 -filter_complex "fps=5,scale=900:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=200:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle" work-pane/screenshots/work-pane.gif
# コマ数は 1 秒 5 コマにする。方眼が 1 秒に 5 桁進むので、合わないと 1 コマに 2 桁飛ぶ所ができて、カクついて見える。
# ターンの間は背景がずっと動くので、GIF は長さと大きさを抑えないと 10 MB を超える。色数は減らさない（64 色では枠とバーの虹色が段になる）。切り出す秒数は、エージェントの呼び出しから、ターンが終わって花火が消え、方眼が止まるまでに合わせる。
# ペインが自動で開くのは 144 桁から（Claude Code の既定）なので、幅を広く取る。
# サブセッションは herdr の中でしか出ないので、この録画にはサブエージェントだけが映る。
Output "/tmp/work-pane.mp4"
Set Shell zsh
Set FontSize 14
Set Width 1800
Set Height 900
Set Framerate 20
Set Padding 16
Set TypingSpeed 10ms

# 撮影用の小さなフォルダを作り、Claude Code の中から実行したときに引き継ぐ警告と、利用状況が映るステータスラインを外して起動する
Hide
Type "unset CLAUDE_CODE_CHILD_SESSION && rm -rf /tmp/work-pane-demo && mkdir -p /tmp/work-pane-demo/src /tmp/work-pane-demo/docs /tmp/work-pane-demo/tests && cd /tmp/work-pane-demo"
Enter
Type `printf 'export function getOrders() {\n  return db.query(1)\n}\n' > src/api.ts && printf 'export const db = { query: (q: number) => [] }\n' > src/db.ts && printf 'export function OrderList() {\n  return null\n}\n' > src/ui.tsx`
Enter
Type `printf '# design\n\n- ui calls api\n- api calls db\n' > docs/design.md && printf 'test(1)\n' > tests/api.test.ts && clear`
Enter
# TMUX は、Claude Code に「直前の文字を繰り返す」命令（CSI b）を使わせないため。vhs の端末はこれを正しく描けず、枠の線が数字や記号に化ける。
# CLAUDE_CODE_TMUX_TRUECOLOR は、TMUX があると 256 色に落ちるのを防ぐ。CLAUDE_CODE_NO_FLICKER は、右のペインが出る全画面で必ず起動させる
Type `TMUX=x CLAUDE_CODE_TMUX_TRUECOLOR=1 CLAUDE_CODE_NO_FLICKER=1 claude --plugin-dir "$OLDPWD/work-pane" --model sonnet --settings '{"statusLine":{"type":"command","command":"true"}}' --allowedTools "Bash(sleep:*)" "Bash(node:*)" Read Edit Glob Grep TaskCreate TaskUpdate Agent`
Enter
Sleep 6s
# 初めてのフォルダを信頼するかの確認で「Yes, I trust this folder」を選ぶ（既定は No）
Down
Enter
Sleep 6s
Show

# タスク 3 つ（枠の色が進み具合で変わる）・サブエージェント 2 体・ファイルの読み書き・失敗するコマンドを一度に映す
Type "Reply in Japanese. Create 3 tasks 'Read the UI', 'Review the order API' and 'Summarize' with TaskCreate, and set the first in_progress. Then launch 2 Explore agents in the background: one reads src/api.ts and src/db.ts, then runs `sleep 8`; the other reads docs/design.md and tests/api.test.ts, then runs `sleep 8`. While they run, read src/ui.tsx, mark the first task completed, append the line '// reviewed' to src/api.ts with Edit, run `node -e 'process.exit(1)'` (it fails on purpose), mark the second task completed, and run `sleep 12` yourself. Finish by marking the last task completed and a one-line summary."
Sleep 500ms
Enter
# 静止画は、サブエージェントが動いていて、タグの下に説明が出ている間に撮る
Sleep 20s
Screenshot "work-pane/screenshots/work-pane.png"
Sleep 35s
Hide
Ctrl+C
Ctrl+C
