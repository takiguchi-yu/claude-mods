# work-pane 開発メモ

## 開発コマンド

```bash
npm run check -- work-pane         # リポジトリ直下で実行する。型検査・validate・test・仕様の ID とテストの対応をまとめて流す
claude plugin validate work-pane   # 個別に流すとき: フックするイベントと呼ぶ機能を確かめる
claude plugin test work-pane
```

commit の前には `.githooks/pre-commit` が、stage したファイルのある mod だけ `scripts/check.sh` を流す（clone ごとに `git config core.hooksPath .githooks` で有効にする）。仕様の ID は `scripts/check-spec-ids.mjs` が、どれかのテストの名前かコメントに出てくるか（または仕様の「テスト不能」の行にあるか）を確かめる。

振る舞いの仕様はリポジトリ直下の `.scratch/work-pane/spec.md` にある（R 番号はここを指す）。

## 直した版を手元のセッションに反映する

| セッション | 読んでいる場所 | 反映のしかた |
| --- | --- | --- |
| ふつうの対話セッション | このフォルダ（`~/.claude/settings.json` の `CLAUDE_CODE_PLUGIN_DIRS`） | 保存のたびに読み直す。ターンの途中で保存した分は、ターンが終わってから替わる。何もしない |
| herdr の新しいペインの claude | 読まない（`~/.claude-personal` の設定で動き、上の env が無い） | `herdr agent start <名前> --kind claude --pane <id> -- --plugin-dir <このフォルダ>` で起動する |
| plugin-authoring スキルでホットリロードを有効にしたセッション | `~/.claude/dev-mods/<セッション ID>/work-pane/` のコピー | `scripts/sync-dev.sh work-pane <セッション ID>` で写す。写すまで古い版のまま |

## デモ

`scripts/work-pane-demo/` に、herdr の中でデモを見せる道具がある（リポジトリ直下から実行する）。

- `start.sh`: 架空の注文アプリ（`fixture/`）を `/tmp/work-pane-demo-herdr` に広げ、呼んだペインの下にペインを 2 つ開いて、サブセッション `demo-a`・`demo-b` の claude を起動する。作業は `herdr agent prompt demo-a "…"` で渡す
- `peek.sh`: 呼んだペインの画面から、右の work-pane の欄だけを切り出して出す（`--format ansi` で色も）。端末の幅が 160 桁未満だと帯に出るので使えない
- `stop.sh`: `start.sh` で開いたペインを閉じる

AskUserQuestion・タスク・ファイルの編集・バックグラウンドのサブエージェントを順に頼むと、タグの下のフェーズ（待機・計画中・実行中など）と線が一通り出る。確認中・検索中は一瞬で終わるので、`sleep` を挟むと見やすい。

README の GIF と静止画は [vhs](https://github.com/charmbracelet/vhs) で撮っている。撮り直す手順は `screenshots/work-pane.tape` の冒頭にある。撮影用の小さなフォルダを `/tmp/work-pane-demo` に作り、そこで `--plugin-dir` で読み込んだ claude を動かす。

## 仕組み

フックするイベントは 10 個。ネオンの演出がオンのときは、`ui.press` と、`ui.render` の `Underlay`（会話の余白の背景）が加わる。

- `session.start`: `/work` を登録し、このセッションの ID を覚えて、出し始める（場所は最初の描画で決める）
- `session.load`: 会話の入れ替わり（`/clear`・`/resume`・`/branch` など）。エンジンが `$.state` を初期値に戻すので、出している場所・選んだ欄・サブセッションなどを前に読んでおき、後で書き戻す（`holdOver`）。セッションの ID も覚え直す
- `command.run`: `/work` を受けて、ペインを閉じる・開く。名前が付いていれば Clawd に演じさせる（`neon/show.ts`・`neon/layer.ts` の `perform`）
- `ui.close`: 人がペインを閉じたら、取りに行く読み取りを止める
- `ui.render`: 右のペイン（`Pane`）か入力欄の上の帯（`AbovePrompt`）に「作業のいま」を描き、端末の幅が境目をまたいだら席を移す（判定は `hooks/seat.ts`）。描画の処理中は `$.state` に書けないので、移すのは `$.clock.after` で描画の後にする
- `tool.call`: 直近のツールと呼び出し数を数え（インスペクタの一文に使うツールと引数も覚える）、TaskCreate・TaskUpdate でタスクを、Read・Edit・Write・NotebookEdit・Grep で触ったファイルを記録する。Edit・Write・NotebookEdit・Bash のあとは差分を取り直す
- `turn.step`: エージェントごとにステップ数を数え、ステップの発話の先頭 1 文を覚える（インスペクタの一文。ステップの始まりで前の発話とツールを捨てる）
- `prompt.submit`: 人が送った依頼か（`origin.kind` が `composer`・`bridge`・`slack-ping`）を覚える
- `turn.start`: 人の依頼で始まった main のターンで、終わったエージェントを外し、main とサブエージェントの記録を消し、差分の固定を解く
- `turn.complete`: main のターンが終わったら、流し続ける線を止めて差分を取り直す

使うエンジンの機能: `$.agent.list`（エージェントの木。2 秒ごと）、`$.vcs.detect`・`$.vcs.diff`（ファイル一覧と 1 ファイルの中身）、`$.session.usage`（費用）、`$.session.id`・`$.session.info`（サブセッションとログの置き場を探す）、`$.session.cwd`（作業コピーを探す）、`$.env.get`（`HERDR_PANE_ID`。herdr の一覧から自分の行を探す）、`$.process.run`（`herdr agent list`。2 秒ごと）、`$.fs.read`・`$.fs.list`・`$.fs.exists`・`$.fs.stat`（サブセッションのログとタスクのファイル）、`$.clock`（2 秒ごとの読み取りと時刻）、`$.ui.open`・`$.ui.close`・`$.ui.resolve`（ペイン）、`$.ui.blit`（会話の余白の背景。ネオンの演出だけ）、`$.command.register`（`/work`）、`$.state`（タスク・欄・比較の基準などの記録。契約は `types/index.d.ts`）。

グラフは 1 つの `Client` が描く。選択・キー・マウス・時計は `hooks/graph.tsx` が持ち、見た目だけを `Skin`（点字の `dots` か、`hooks/neon/graph.tsx` の `neon`）で差し替える。出すノードとファイルの選び方・エージェントの置き場は `hooks/map.ts`、ノードの位置・円の大きさ・タグ・線の場面は `hooks/scene.ts` が決める。`Client` は点字に塗り（`hooks/raster.ts`）、点を流し、選択とマウスを受ける。タグの下のフェーズとインスペクタの一文は `hooks/doing.ts` が、作業中のタスク・発話・ツールと引数・サブエージェントの説明から作る。

グラフの下のタスクの一覧は、`Client` の外に `hooks/register.tsx` が描く。使える行数は図を置いた残りから数え、全件を出す・畳む・隠すのどれにするかは `hooks/model.ts` の `taskGlance` が決める。

### ネオンの演出（`hooks/neon/`）

設定 `neon`（`plugin.json` の `userConfig`）がオンのときだけ働く、見た目だけの層。出すノード・ファイル・数値は、オフのときと同じものを使う。

| ファイル | 役割 |
| --- | --- |
| `layer.ts` | 入口。出来事を `$.state` の `fx` に記録し、会話の余白の背景を `$.ui.blit` で書き換える |
| `fx.ts` | 出来事の段階（小・中・大・失敗）と、演出の時計 `Stage`。明滅の間隔もここで抑える |
| `graph.tsx`・`paint.ts`・`place.ts`・`sprites.ts` | ネオンのグラフ。`place.ts` が `scene.ts` の場面をドット絵の並びに置き直し、`paint.ts` が塗る |
| `clawd.ts`・`hero.ts` | main の Clawd。`clawd.ts` が目・口・足の位置から絵を作り、`hero.ts` が出来事と時計からアクションを選んで、姿とまわりに描くものを決める。続いた呼び出しの回数と、静かだった時間は `fx.ts` の `Stage` が数える |
| `hold.ts` | 使える行数が増えたり減ったりしても、ドット絵と記号が数秒おきに入れ替わらないようにする |
| `foes.ts` | テストの虫。いつ・どの方向に・何匹出るかと、倒れるところ・成功の爆発・失敗の反撃の絵 |
| `brush.ts` | 小道具と虫を、Clawd の中心からのドットで描く筆と色 |
| `gear.ts` | commit・push・ビルドなどの小道具（宝箱・UFO・ブロック・窓・スポットライト・芽・考えごとの雲）の絵 |
| `finale.ts` | main の節目（commit・タスクの完了・push・ターンの終わり）の見せ場。決まる時刻・暗さ・静止・揺れと、光・輪・火の粉・導火線・UFO の飛行の絵。グラフ（`paint.ts`）と会話の余白（`backdrop.ts`）が同じ式を使う |
| `shell.ts` | Bash のコマンドの文字列から、テスト・ビルド・commit・push を見分ける |
| `show.ts` | `/work <名前> [gold]` の引数を読む |
| `burst.ts`・`grid.ts`・`backdrop.ts` | 花火・方眼・会話の余白の背景 |
| `parts.tsx` と `edge.tsx`・`cost.tsx`・`bar.tsx` | 欄の枠・見出し・費用・進捗バー |
| `canvas.ts`・`cells.ts`・`color.ts`・`tween.ts` | 図の面、`Raster` に渡すマスの列、色の計算（`tint` がタスクの進み具合を色にする）、費用とバーを新しい値まで動かす時計 |

変えるときに当たるエンジンの制約:

- 同じイベントに、matcher の無いフックを 2 つ登録できない。ツール・送信・ターンの出来事は、`register.tsx` のフックから `noteStart`・`noteEnd`・`noteFx` を呼んで知らせる
- `on` と `$` は、最上位の関数にしか渡せない（クラスやオブジェクトのメソッドには渡せない）。`read`・`update` に渡す atom は、同じファイルで宣言する。`fx`・`isOpen`・`turnAt` は `layer.ts` にも同じ宣言があり、`shape` を上げるときは両方を上げる
- 図は `Raster` 1 枚に描く（`Client` の中には置けない）。`graph.tsx` がコマを作って `surface.post` で渡し、`layer.ts` が `$.ui.blit` で書き換える。`Raster` は 1 桁幅の文字だけを受け、1 文字でも外れると図ごと拒む。全角などは `canvas.ts` の `toFrame` が分けて返し、`Client` が上に重ねる
- 1 度に渡せるのは 10 万字まで。入らない大きさの図は、文字の行で描く。`Client` は 1 回の描画が 10 万字を超えると外れる。`paint.ts` が 9 万字で方眼、火花と花火の順に省く
- `Client` は 1 回の描画が 1 秒（実時間）を超えても外れ、同じ `key` では二度と描かれない。グラフは `hooks/revive.ts` の間を空けて、新しい `key` で出し直す
- `Underlay` は全画面の端末でだけ出て、文字の無いマスにだけ見える。右のペインは不透明なので、グラフの中の方眼は `paint.ts` が別に描く

## しないこと

- ツールの呼び出しやターンを止めたり、書き換えたりしない。結果もそのまま返し、記録に失敗しても呼び出しは通す
- 通信しない。ファイルを書かない。実行するコマンドは `herdr agent list` だけ
- ペインを閉じている間は、エージェント一覧・差分・使用量・ログ・herdr を読みに行かない（タスクと直近のツールの記録は続ける）。会話が入れ替わったときだけ、終わったサブエージェントを外すために、エージェント一覧を 1 回読む
