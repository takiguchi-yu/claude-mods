# claude-mods

手元で使う Claude Code の mod 置き場。このフォルダがマーケットプレイス `local-mods` になっている。

## mods

| mod | 内容 |
| --- | --- |
| [clawd-wander](clawd-wander/) | 作業中、プロンプトの上で Clawd とサブエージェントの仲間がうろうろする |
| [colorful-body](colorful-body/) | 応答の本文を glow 風に描く（見出し・インラインコード・箇条書き・表に色を付ける） |
| [work-pane](work-pane/) | チャットの横のペインに、タスク・エージェント（既定はグラフ、ツリーに切り替えられる）・差分（ファイル一覧と 1 ファイルの中身）を切り替えて出す。`/work` で開閉 |

## インストール

```bash
claude plugin marketplace add ~/git/dev/claude-mods
claude plugin install <mod>@local-mods --scope user
```

プラグインはこのフォルダを直接読むので、移動・削除すると読み込まれなくなる。
編集後は各セッションで `/reload-plugins` を実行すると反映される。

保存だけで反映させるには、`~/.claude/settings.json` の `env` に各 mod のフォルダを `:` で区切って入れる。
対話セッションはフォルダを見張り、保存のたびに読み直す。インストール済みの版は上書きされ、二重には読み込まれない。
効くのは、設定を入れたあとに始めたセッションから。

```json
"CLAUDE_CODE_PLUGIN_DIRS": "/Users/<you>/git/dev/claude-mods/clawd-wander:/Users/<you>/git/dev/claude-mods/colorful-body"
```
