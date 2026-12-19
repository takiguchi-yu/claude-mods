# README の work-pane.gif と work-pane.png を撮り直す vhs のスクリプト。リポジトリ直下で実行する。
#   vhs work-pane/screenshots/work-pane.tape
#   ffmpeg -y -i /tmp/work-pane.mp4 -filter_complex "fps=10,scale=1400:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=none" work-pane/screenshots/work-pane.gif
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
Type `claude --plugin-dir "$OLDPWD/work-pane" --model sonnet --settings '{"statusLine":{"type":"command","command":"true"}}' --allowedTools "Bash(sleep:*)" Read Edit Glob Grep TaskCreate TaskUpdate Agent`
Enter
Sleep 6s
# 初めてのフォルダを信頼するかの確認で「Yes, I trust this folder」を選ぶ（既定は No）
Down
Enter
Sleep 6s
Show

# タスク・サブエージェント 2 体・ファイルの読み書きを一度に映す
Type "Reply in Japanese. Create a task 'Review the order API' with TaskCreate and set it in_progress. Then launch 2 Explore agents in the background: one reads src/api.ts and src/db.ts, then runs `sleep 15`; the other reads docs/design.md and tests/api.test.ts, then runs `sleep 15`. While they run, read src/ui.tsx, append the line '// reviewed' to src/api.ts with Edit, and run `sleep 25` yourself. Finish by marking the task completed and a one-line summary."
Sleep 500ms
Enter
# 静止画は、サブエージェントが動いていて、タグの下に説明が出ている間に撮る
Sleep 20s
Screenshot "work-pane/screenshots/work-pane.png"
Sleep 35s
Hide
Ctrl+C
Ctrl+C
