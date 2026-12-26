# clawd-wander 開発メモ

## 開発コマンド

```bash
claude plugin validate clawd-wander   # フックするイベントと呼ぶ機能を確かめる
claude plugin test clawd-wander
```

振る舞いの仕様はリポジトリ直下の `.scratch/` にある。

`~/.claude/settings.json` の `env` に `CLAUDE_CODE_PLUGIN_DIRS` を入れておくと（リポジトリ直下の README）、対話セッションは保存だけで読み直し、
Clawd が紙吹雪と「読み直しました（#N）」のトーストで知らせる（`.scratch/reload-fanfare/spec.md`）。

絵や動きを直したら、読み直されたあと `/clawd <演目>` で偶然を待たずに確かめられる（`/clawd surf`、`/clawd hammer` など。仕様は `.scratch/tricks/spec.md`）。
確かめるのは会話欄が 100 桁以上のペインで。狭いと隠れて演じない（`.scratch/narrow/spec.md`）。
README の GIF は [vhs](https://github.com/charmbracelet/vhs) で撮っている。撮り直す手順は `screenshots/clawd-wander.tape`（作業中の様子）と `screenshots/clawd-tricks.tape`（`/clawd` の演目）の冒頭にある。

## 仕組み

フックするイベントは 6 つ。

- `ui.render`: プロンプト上の帯 `AbovePrompt` に絵を描く
- `tool.call`: ツール名・呼び出し元のエージェント・Bash のコマンド・タスクのツールの結果と成否を見て、持つ道具と居眠り・驚き・紙吹雪・跳ねを決める
- `agent.spawn`: サブエージェントの仲間を増やす
- `session.compact`: 会話の圧縮の始まりと終わりを見て、マスコットをつぶす・戻す
- `session.start`: `/clawd` コマンドを登録する。このセッションで 2 回目以降の読み込み（読み直し）なら、紙吹雪とトーストで知らせる
- `command.run`: `/clawd <演目>` を受けて、演目の出番を始める（進め方は `hooks/tricks.ts`）

使うエンジンの機能: `$.agent.list`（動いているサブエージェントの一覧。1 秒ごとと、狭くて隠れていた帯がまた出るとき）、`$.clock`（100 ms ごとのタイマー）、`$.ui.blit`・`$.ui.invalidate`・`$.ui.resolve`（帯の描画）、`$.command.register`（`/clawd`）、`$.ui.toast`（演目を始められなかった理由・読み直しの回数）、`$.state`（このセッションの読み込みの回数と、開いているタスクの id。契約は `types/index.d.ts`）。

## しないこと

- ツールの呼び出しや会話の圧縮を止めたり、書き換えたりしない。結果もそのまま返す
- 通信しない。ファイルを読み書きしない。コマンドを実行しない
- 見たコマンドやエージェントの情報を保存・送信しない（道具を決めたら捨てる。残すのは、開いているタスクの id だけで、セッションの中に閉じる）
