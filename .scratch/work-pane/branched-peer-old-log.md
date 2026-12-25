# `/branch` したサブセッションの行が、分ける前の会話のまま止まる

同じ herdr タブのサブセッションで `/branch` を打つと、その行の一文・作業中のタスク・触ったファイルが、分ける前の会話のものから進まない。答えの無い AskUserQuestion を見分ける R131 も、同じログを読む。
状態（稼働中・終わった）とタイトルは herdr から取るので、今のものが出る。

**Status:** 待ち（herdr の直し）
**Blocked by:** herdr #5557（https://github.com/herdrdev/herdr/issues/5557 。2026-12-25 の時点で未解決、最新は 0.9.5）

## 見つけたときの状況

`peer-id-mismatch.md` を直したあとの実機の確認で見つけた（Claude Code 2.1.358・herdr 0.9.5）。同じタブの別のセッションから、サブセッションの行をツリーで見た。

| サブセッションで打ったもの | 実際の返事 | 行に出た一文 | herdr が答える ID |
| --- | --- | --- | --- |
| `/clear` のあと、1 つ目の依頼 | kotae-clear | kotae-clear | 今の ID |
| `/branch` のあと、次の依頼 | kotae-ato | kotae-clear（前のまま） | 分ける前の ID |
| `/clear` のあと、次の依頼 | kotae-fin | kotae-fin | 今の ID |

work-pane は、herdr が答えるセッション ID でログを探す（R53）。herdr は `/branch` の報告（`source` が `fork`）を受け付けず、分ける前の ID を答え続けるので、前のログを読み続ける。

work-pane の側で直さない理由:

- `/branch` したあとのログには元の ID（`forkedFrom`）が残るので、新しい会話を推すことはできる。ただし、作業場所のフォルダにあるログを調べて回る仕組みが要り、同じ会話から 2 度分けたときは、どちらがそのペインの会話かを決められない。herdr の側は、受け付ける `source` に `fork` を足す 1 行で直る（#5557 の提案）
- work-pane から正しい ID を herdr に報告すると、「実行するコマンドは `herdr agent list` だけ」（`work-pane/DEVELOPMENT.md` の「しないこと」）に反する

## 完了条件

- [ ] herdr #5557 が直った版で、`/branch` したサブセッションの行に、分けたあとの一文・タスク・ファイルが出る（実機）
- [ ] README の「注意」と、仕様の「決めたこと」から、この制限を外す

## 着手できる条件

herdr #5557 が直った版が出る。それまでは、そのサブセッションで `/clear` か `/resume` をすると追いつく。
