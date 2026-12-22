# README の clawd-wander.gif を撮り直す vhs のスクリプト。リポジトリ直下で実行する。
#   vhs clawd-wander/screenshots/clawd-wander.tape
#   ffmpeg -y -ss 4 -t 42 -i /tmp/clawd-wander.mp4 -filter_complex "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=none" clawd-wander/screenshots/clawd-wander.gif
# 道具の動きは 1 コマ 0.1 秒なので、GIF も 10 コマ/秒にする。切り出す秒数は、依頼の送信から Clawd が消えるまでに合わせる。
Output "/tmp/clawd-wander.mp4"
Set Shell zsh
Set FontSize 15
Set Width 1200
Set Height 640
Set Framerate 20
Set Padding 16
Set TypingSpeed 5ms

# 撮影用の小さなフォルダを作り、Claude Code の中から実行したときに引き継ぐ警告と、利用状況が映るステータスラインと、ほかの mod を外して起動する
Hide
Type "unset CLAUDE_CODE_CHILD_SESSION && export MOD=$PWD/clawd-wander && mkdir -p /tmp/clawd-wander-demo && cd /tmp/clawd-wander-demo"
Enter
Type `printf 'module.exports = a => a + 1\n' > add.js && printf 'require("node:test")("add", () => {})\n' > add.test.js && rm -f note.md && clear`
Enter
Type `TMUX=x CLAUDE_CODE_TMUX_TRUECOLOR=1 claude --plugin-dir $MOD --model sonnet --settings '{"statusLine":{"type":"command","command":"true"},"env":{"CLAUDE_CODE_PLUGIN_DIRS":""}}' --allowedTools "Bash(sleep:*)" "Bash(node:*)" Read Edit Write TaskCreate TaskUpdate Agent`
Enter
Sleep 6s
# 初めてのフォルダを信頼するかの確認で「Yes, I trust this folder」を選ぶ（既定は No）
Down
Enter
Sleep 6s
Show

# 仲間が増える・6 つのうち 5 つの道具を使う・タスクが 1 つ終わる・全部終わる・仲間が消える、までを一度に映す
Type "One tool call per step, no commentary. 1) TaskCreate 'edit'. 2) TaskCreate 'test'. 3) In one message, launch 2 general-purpose agents in the background: each runs `sleep 5`, reads add.js, runs `sleep 22`, and replies 'done'. 4) Read add.js. 5) `sleep 2`. 6) Edit add.js: change 1 to 2. 7) `sleep 2`. 8) Write note.md with one line. 9) `sleep 2`. 10) complete task 'edit'. 11) `node --test`. 12) `sleep 2`. 13) complete task 'test'. 14) `sleep 3`. End with a one-line summary."
Sleep 500ms
Enter
Sleep 55s
Hide
Ctrl+C
Ctrl+C
