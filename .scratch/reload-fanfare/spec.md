# clawd-wander: 読み直しファンファーレ

mod が読み直されるたびに、Clawd が紙吹雪付きで現れ、何回目の読み直しかをトーストで知らせる。
保存だけで反映される設定（`CLAUDE_CODE_PLUGIN_DIRS`）と組み合わせ、「いまの変更が効いた」ことを目で分かるようにする。

**Status:** done（2026-10-15。テストで確認。実機の見た目は未確認）
**Blocked by:** .scratch/tricks/spec.md（出番の仕組みを使う。done）

## 要件

「読み込み」は session.start の 1 回。モジュールが読み直されると register がもう一度動き、session.start がもう一度来る（plugin-authoring スキルの記述）。

```text
R1  [WHEN]  このセッションで 2 回目以降の読み込みのとき、帯は confetti の出番（.scratch/tricks/spec.md）を始め、
            トーストで「clawd-wander を読み直しました（#N）」を出す。N はこのセッションでの読み直しの回数（読み込みの回数 - 1）。
            会話欄が狭くて隠れている間は、トーストだけを出す（.scratch/narrow/spec.md の R7）。
R2  [KEEP]  セッションの最初の読み込みでは、出番もトーストも出さない。
R3  [UBIQ]  読み込みの回数は $.state（セッションの間だけ持ち、読み直しでは消えない）に持つ。$.store には書かない。
R4  [KEEP]  ファンファーレの間に /clawd を受けたら、その演目に替える（tricks の R7 のまま）。
```

## 契約

```text
契約: $.state clawd-wander.loads（types/index.d.ts）
- 値: このセッションで session.start を受けた回数。初めは 0
- 書くのは register.ts の session.start だけ
```

## テストとの対応

- [x] R1・R2・R3・register: 1 回目の session.start ではトーストも紙吹雪も出ず、2 回目・3 回目で #1・#2 のトーストと紙吹雪が出る
- [ ] 実機: 保存で読み直されたときに session.start が来ること（スキルの記述どおりか）を、次のセッションで確かめる

## 記録（2026-10-15）

- ユーザーが「次に足す演出」の候補から選んだ（同時に、全セッションで保存だけで反映される設定を選んだ）
- `/config` で設定を変えたときもモジュールが読み直されるので、ファンファーレが出る。設定が効いた合図にもなるので、そのままにした
- 未確認: `/clear` で session.start が来るか、$.state が消えるか。`/reload-plugins` で session.start が来るか
- 古い版を読み込んだまま始まったセッションは loads を書いていないので、そのセッションでの最初の読み直しは 1 回目に数えられ、ファンファーレが出ない
