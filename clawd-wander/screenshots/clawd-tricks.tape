# README の clawd-tricks.gif（/clawd の doze・squash・surf・butterfly）を撮り直す vhs のスクリプト。リポジトリ直下で実行する。
#   vhs clawd-wander/screenshots/clawd-tricks.tape
#   ffmpeg -y -t 51 -i /tmp/clawd-tricks.mp4 -filter_complex "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=none" clawd-wander/screenshots/clawd-tricks.gif
# 1 コマ 0.1 秒なので、GIF も 10 コマ/秒にする。蝶々を追う長さは毎回 10〜20 秒から選ばれるので、切り出す秒数は最後に Clawd が消えるまでに合わせる。
Output "/tmp/clawd-tricks.mp4"
Set Shell zsh
Set FontSize 15
Set Width 1200
Set Height 400
Set Framerate 20
Set Padding 16
Set TypingSpeed 5ms

# 撮影用の小さなフォルダを作り、Claude Code の中から実行したときに引き継ぐ警告と、利用状況が映るステータスラインと、ほかの mod を外して起動する
Hide
Type "unset CLAUDE_CODE_CHILD_SESSION && export MOD=$PWD/clawd-wander && mkdir -p /tmp/clawd-wander-demo && cd /tmp/clawd-wander-demo && clear"
Enter
Type `TMUX=x CLAUDE_CODE_TMUX_TRUECOLOR=1 claude --plugin-dir $MOD --model sonnet --settings '{"statusLine":{"type":"command","command":"true"},"env":{"CLAUDE_CODE_PLUGIN_DIRS":""}}'`
Enter
Sleep 6s
# 初めてのフォルダを信頼するかの確認で「Yes, I trust this folder」を選ぶ（既定は No）
Down
Enter
Sleep 6s

# 打っている間は録画しない（/ で開くコマンドの一覧に、自分の環境のスキル名が写るため）。
# 波乗りは後ろの順番にする。始まりの Clawd は左端にいて、後ろから来るうねりが帯の外になるため
Type "/clawd doze"
Enter
Sleep 300ms
Show
Sleep 5s
Hide
Type "/clawd squash"
Enter
Sleep 300ms
Show
Sleep 6s
Hide
Type "/clawd surf"
Enter
Sleep 300ms
Show
Sleep 13s
Hide
Type "/clawd butterfly"
Enter
Sleep 300ms
Show
Sleep 27s
Hide
Ctrl+C
Ctrl+C
