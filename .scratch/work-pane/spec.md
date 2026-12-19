# work-pane: 作業のいまを横のペインに出す

チャットの横に常駐するペインに、このセッションの「タスク（今・次・済）」「エージェントの木」「差分の要約」を出す mod。
見る範囲はこのセッションだけ。herdr の別ペインで動くサブセッションは対象外。

**Status:** 実装済み。2026-12-19 に `~/.claude/settings.json` の `CLAUDE_CODE_PLUGIN_DIRS` へ追加（新しいセッションから読み込まれる）
**Blocked by:** なし

## 見た目

```
┌ 作業のいま ──────────────────────┐
│ ▶ 今: テストと実データで確かめる │   ← 作業中のタスク（複数なら全部）
│ · 次: PR の本文を書く            │   ← 未着手の先頭 1 件
│ ✓ 2/4                            │   ← 完了数 / 全数
├ エージェント ────────────────────┤
│ main      Bash  npm test         │   ← 直近のツール名と引数の頭
│ ├ Explore 調査  Grep vcs.diff    │   ← 種別・description・直近のツール
│ │ └ general-purpose …            │   ← 孫は parentId で入れ子
│ └ reviewer ✓                     │
├ 差分 HEAD 比  [mainline 比]  ────┤   ← ボタンで比較の基準を切り替える
│ src/a.ts        +12 -3           │
│ test/a.test.ts  +30   (新規)     │
│ … 他 4 件                        │
└──────────────────────────────────┘
```

## 材料（Claude Code 2.1.353 の型定義）

| 表示 | 材料 |
| --- | --- |
| タスク | `tool.call` で TaskCreate（結果の `task.id`・`subject`）と TaskUpdate（`taskId`・`status`・`subject`）を受け取る |
| エージェントの木 | `$.agent.list()` の `id`・`type`・`description`・`status`・`parentId`。直近のツールは `tool.call` の `agentId`（無ければ main） |
| 差分 | `$.vcs.detect` で作業コピーを特定し、`$.vcs.diff({ path, vcs, base, isStatOnly: true })` の `files` |

## 振る舞い

### ペインの開閉

R1 [WHEN] セッションが始まったとき、work-pane はペイン「作業のいま」を開く。
R2 [WHEN] `/work` が実行されたとき、work-pane はペインが開いていれば閉じ、閉じていれば開く。
R3 [WHILE] ペインが開いていない間、work-pane はエージェント一覧と差分を取りに行かない（タスクと直近のツールは記録し続ける）。

### タスク

R4 [WHEN] TaskCreate が成功したとき、work-pane は結果の `task.id` と `subject` を未着手として記録する。
R5 [WHEN] TaskUpdate が成功したとき、work-pane は `taskId` のタスクの状態と件名を入力どおりに更新する。
R6 [WHEN] TaskUpdate で状態が `deleted` になったとき、work-pane はそのタスクを記録から外す。
R7 [IF] TaskUpdate の `taskId` が記録に無い場合、work-pane はその ID と入力の件名（無ければ ID）でタスクを記録してから更新する。
R8 [IF] Task の呼び出しが失敗した場合（拒否・エラー・`success: false`）、work-pane は記録を変えない。
R9 [ALWAYS] work-pane は「今」に作業中のタスクをすべて、「次」に未着手のタスクのうち ID が最も小さい 1 件を、「済」に完了数と全数を出す。
R10 [IF] 記録にタスクが 1 件も無い場合、work-pane はタスクの欄に「タスク一覧なし」と出す。

### エージェント

R11 [WHEN] ツールの呼び出しが始まったとき、work-pane はその呼び出しのエージェント（`agentId`、無ければ main）の直近のツールを、ツール名と引数の頭 30 文字で記録する。
R12 [WHILE] ペインが開いている間、work-pane は 2 秒ごとに `$.agent.list()` を読み、`parentId` で入れ子にした木を出す。
R13 [ALWAYS] work-pane は main を木の根に置き、状態が `completed` のエージェントには ✓、`failed`・`killed` には ✕ を付ける。
R14 [WHEN] 新しいターンが main で始まったとき、work-pane は終わった（`completed`・`failed`・`killed`）エージェントを木から外す。
R15 [IF] `$.agent.list()` が失敗した場合、work-pane は前回の木を出し続ける。

### 差分

R16 [WHEN] Edit・Write・NotebookEdit・Bash の呼び出しが終わったとき、またはターンが終わったとき、work-pane は差分を取り直す。
R17 [WHEN] 比較の基準のボタンが押されたとき、work-pane は基準を HEAD 比と mainline 比（`base: 'default'`）の間で切り替え、差分を取り直す。
R18 [ALWAYS] work-pane は変更行の多い順に最大 8 ファイルを出し、超えた分を「… 他 N 件」とまとめる。
R19 [IF] 作業コピーが Git でない、または `$.vcs.diff` が `unknown` を返した場合、work-pane は差分の欄に「差分なし（理由）」と出す。
R20 [IF] 変更が 0 件の場合、work-pane は差分の欄に「変更なし」と出す。

### 再読み込み

R21 [WHEN] mod が再読み込みされたとき、work-pane は `$.state` に置いたタスク・直近のツール・比較の基準を引き継ぐ。

## 決めたこと

- ペインは起動時に自動で開く（R1）。端末の幅が足りないときはエンジンが待たせる（型定義の `$.ui.open`）。邪魔なら `/work` で閉じる
- 差分はファイル名と行数だけで、中身（patch）は出さない。中身を読むのは herdr の変更レビューや `git diff` に任せる
- `--resume` で再開したセッションは、次に Task が呼ばれるまでタスクの欄が空になる。mod から過去のタスク一覧を読む API が見当たらないため

## 完了条件

- [x] R1〜R21 の各 ID に対応するテストが `claude plugin test` で通る（R12 の 2 秒周期と R16 の差分の取り直しは、フェイクの時計と vcs で確かめる）
- [x] `claude plugin validate` と `tsc -p work-pane` が通る
- [ ] 実機（このマシンの対話セッション）で、ペインにタスク・エージェント・差分が出る — 一部未達: `claude --plugin-dir` の実機（疑似端末）で、3 つの欄の見出し、「変更なし」、`/work` で閉じること、ターン中の「· 次: 確認用B」「✓ 0/2」と「▶ 今」の印の描画を確認した。今の行の件名、サブエージェントの木、変更があるときのファイル一覧はテストでしか確かめていない。ユーザーの対話セッションでの見え方は、次に始めるセッションで確かめる
