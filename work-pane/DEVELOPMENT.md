# work-pane 開発メモ

## 開発コマンド

```bash
claude plugin validate work-pane   # フックするイベントと呼ぶ機能を確かめる
claude plugin test work-pane
npm run typecheck                  # リポジトリ直下で実行する
```

振る舞いの仕様はリポジトリ直下の `.scratch/work-pane/spec.md` にある（R 番号はここを指す）。

README の GIF と静止画は [vhs](https://github.com/charmbracelet/vhs) で撮っている。撮り直す手順は `screenshots/work-pane.tape` の冒頭にある。撮影用の小さなフォルダを `/tmp/work-pane-demo` に作り、そこで `--plugin-dir` で読み込んだ claude を動かす。

## 仕組み

フックするイベントは 9 つ。

- `session.start`: `/work` を登録し、このセッションの ID を覚えて、ペインを開く
- `command.run`: `/work` を受けて、ペインを閉じる・開く
- `ui.close`: 人がペインを閉じたら、取りに行く読み取りを止める
- `ui.render`: ペイン「作業のいま」を描く
- `tool.call`: 直近のツールと呼び出し数を数え（インスペクタの一文に使うツールと引数も覚える）、TaskCreate・TaskUpdate でタスクを、Read・Edit・Write・NotebookEdit・Grep で触ったファイルを記録する。Edit・Write・NotebookEdit・Bash のあとは差分を取り直す
- `turn.step`: エージェントごとにステップ数を数え、ステップの発話の先頭 1 文を覚える（インスペクタの一文。ステップの始まりで前の発話とツールを捨てる）
- `prompt.submit`: 人が送った依頼か（`origin.kind` が `composer`・`bridge`・`slack-ping`）を覚える
- `turn.start`: 人の依頼で始まった main のターンで、終わったエージェントを外し、main とサブエージェントの記録を消し、差分の固定を解く
- `turn.complete`: main のターンが終わったら、流し続ける線を止めて差分を取り直す

使うエンジンの機能: `$.agent.list`（エージェントの木。2 秒ごと）、`$.vcs.detect`・`$.vcs.diff`（ファイル一覧と 1 ファイルの中身）、`$.session.usage`（費用）、`$.session.id`・`$.session.info`（サブセッションとログの置き場を探す）、`$.session.cwd`（作業コピーを探す）、`$.process.run`（`herdr agent list`。2 秒ごと）、`$.fs.read`・`$.fs.list`・`$.fs.exists`・`$.fs.stat`（サブセッションのログとタスクのファイル）、`$.clock`（2 秒ごとの読み取りと時刻）、`$.ui.open`・`$.ui.close`・`$.ui.resolve`（ペイン）、`$.command.register`（`/work`）、`$.state`（タスク・欄・比較の基準などの記録。契約は `types/index.d.ts`）。

グラフは 1 つの `Client`（`hooks/graph.tsx`）が描く。出すノードとファイルの選び方・エージェントの置き場は `hooks/map.ts`、ノードの位置・円の大きさ・タグ・線の場面は `hooks/scene.ts` が決める。`Client` は点字に塗り（`hooks/raster.ts`）、点を流し、選択とマウスを受ける。タグの下のフェーズとインスペクタの一文は `hooks/doing.ts` が、作業中のタスク・発話・ツールと引数・サブエージェントの説明から作る。

## しないこと

- ツールの呼び出しやターンを止めたり、書き換えたりしない。結果もそのまま返し、記録に失敗しても呼び出しは通す
- 通信しない。ファイルを書かない。実行するコマンドは `herdr agent list` だけ
- ペインを閉じている間は、エージェント一覧・差分・使用量・ログ・herdr を読みに行かない（タスクと直近のツールの記録は続ける）
