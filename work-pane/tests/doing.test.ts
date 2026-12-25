// インスペクタの一文（R122〜R128）
import { describe, expect, test } from 'claude-code/testing'

import { argOf, descOf, doingOf, EMPTY_NOW, fileDoing, firstSentence, fromTool } from '../hooks/doing'
import { cellsOf } from '../hooks/model'
import { inspector } from '../hooks/raster'
import type { SceneNode } from '../hooks/scene'
import { askingAfter, lastStepOf } from '../hooks/transcript'
import { withAsking } from '../hooks/herdr'

const line = (value: object) => JSON.stringify(value)
const node = (over: Partial<SceneNode>): SceneNode => ({
  id: 'main',
  kind: 'main',
  col: 0,
  row: 0,
  radius: 3.2,
  tag: 'main',
  side: 0,
  isDim: false,
  title: 'design.md の仕様を読み取り中',
  word: '稼働中',
  info: '',
  detail: '',
  ...over,
})

describe('一文の材料', () => {
  test('R124: 発話は Markdown の記号を外し、最初の空でない行の最初の 1 文を取って、末尾の句点とコロンを落とす', () => {
    expect(firstSentence('設計ファイルを確認します。そのあと直します。')).toBe('設計ファイルを確認します')
    expect(firstSentence('## **設計**を確認します:\n- 次の行')).toBe('設計を確認します')
    expect(firstSentence('\n\n- `api.ts` の [仕様](https://x) を読みます！')).toBe('api.ts の 仕様 を読みます')
    expect(firstSentence("I'll read the spec first. Then edit.")).toBe("I'll read the spec first")
    expect(firstSentence('v1.2 を確認します')).toBe('v1.2 を確認します') // 数字の中の . では切らない
    expect(firstSentence('```ts\nconst a = 1\n```\n| a | b |\n結果を見ます')).toBe('結果を見ます') // コードの塊と表は飛ばす
    expect(firstSentence('')).toBe('')
    expect(firstSentence('```\nだけ\n```')).toBe('')
  })

  test('R125: 一文に使う引数は、ファイルなら名前だけ、Bash はコマンド、Agent は説明', () => {
    expect(argOf('Read', { file_path: '/r/docs/design.md' })).toBe('design.md')
    expect(argOf('NotebookEdit', { notebook_path: '/r/a.ipynb' })).toBe('a.ipynb')
    expect(argOf('Bash', { command: 'npm test' })).toBe('npm test')
    expect(argOf('Agent', { description: '認証フローの調査', prompt: '長い' })).toBe('認証フローの調査')
    expect(argOf('Grep', { pattern: 'x' })).toBe('')
  })

  test('R125: ツールと引数から、フェーズと一文を作る', () => {
    const t = (tool: string, arg = '') => {
      const d = fromTool(tool, arg)
      return `[${d.phase.label}] ${d.text}`
    }
    expect(t('Read', 'design.md')).toBe('[確認中] design.md を読み込み中')
    expect(t('Edit', 'api.ts')).toBe('[編集中] api.ts を編集中')
    expect(t('Write', 'new.ts')).toBe('[編集中] new.ts を編集中')
    expect(t('NotebookEdit', 'a.ipynb')).toBe('[編集中] a.ipynb を編集中')
    expect(t('Grep')).toBe('[検索中] コードベース内を検索中')
    expect(t('Glob')).toBe('[検索中] コードベース内を検索中')
    expect(t('Bash', 'claude plugin test work-pane')).toBe('[実行中] テストを実行中')
    expect(t('Bash', 'npm run build')).toBe('[実行中] ビルドを実行中')
    expect(t('Bash', 'cd x && git status')).toBe('[実行中] Git操作を実行中')
    expect(t('Bash', 'ls /tmp/contest')).toBe('[実行中] コマンドを実行中') // 語の一部の test では分けない
    expect(t('WebSearch')).toBe('[調査中] Web情報を調査中')
    expect(t('WebFetch')).toBe('[調査中] Web情報を調査中')
    expect(t('Agent', '認証フローの調査')).toBe('[委任中] 認証フローの調査 を依頼中')
    expect(t('TaskUpdate')).toBe('[計画中] タスクを整理中')
    expect(t('AskUserQuestion')).toBe('[待機] あなたの返事を待機中')
    expect(t('mcp__x__y')).toBe('[実行中] mcp__x__y を実行中')
    expect(t('Read')).toBe('[確認中] ファイルを読み込み中') // 引数が取れなければ一般の言い方
  })

  test('R126・R127・R130: 動いている間はタスク・発話・ツールの順で、どれも無ければ空。終わったら報告の 1 文目か説明、待ちと失敗はそれぞれの文', () => {
    const d = (o: Parameters<typeof doingOf>[0]) => {
      const x = doingOf(o)
      return `[${x.phase.label}] ${x.text}`
    }
    const now = (said: string, tool = '', arg = '') => ({ said, tool, arg })
    expect(d({ kind: 'main', state: 'running', now: now('設計を確認します', 'Read', 'design.md') })).toBe('[確認中] 設計を確認します')
    expect(d({ kind: 'main', state: 'running', now: now('', 'Edit', 'api.ts') })).toBe('[編集中] api.ts を編集中')
    expect(d({ kind: 'main', state: 'running', now: now('まとめます') })).toBe('[思考中] まとめます')
    expect(d({ kind: 'main', state: 'running', now: EMPTY_NOW })).toBe('[思考中] ') // 決まり文句は出さない
    expect(d({ kind: 'agent', state: 'running', now: EMPTY_NOW, desc: '認証フローの調査' })).toBe('[思考中] ')
    // R130: 作業中のタスクは発話とツールより先。フェーズはツールで決める
    expect(d({ kind: 'main', state: 'running', now: now('設計を確認します', 'Read', 'design.md'), task: 'README を書き直す' })).toBe('[確認中] README を書き直す')
    expect(d({ kind: 'agent', state: 'running', now: EMPTY_NOW, desc: '認証フローの調査', task: '認証フローの調査' })).toBe('[思考中] 認証フローの調査')
    expect(d({ kind: 'main', state: 'running', now: now('', 'Edit', 'api.ts'), task: '  ' })).toBe('[編集中] api.ts を編集中') // 空白だけのタスクは無いのと同じ
    expect(d({ kind: 'main', state: 'running', now: now('聞きます', 'AskUserQuestion'), task: 'x' })).toBe('[待機] あなたの返事を待機中') // 返事待ちはタスクより先
    expect(d({ kind: 'main', state: 'idle', now: EMPTY_NOW, task: 'x' })).toBe('[待機] 指示を待機中') // 止まっていればタスクは出さない
    expect(d({ kind: 'agent', state: 'done', now: EMPTY_NOW, desc: '調査', task: '調査' })).toBe('[完了] 調査 を完了')
    expect(d({ kind: 'main', state: 'running', now: now('聞きます', 'AskUserQuestion') })).toBe('[待機] あなたの返事を待機中')
    expect(d({ kind: 'session', state: 'asking', now: now('x', 'Read', 'a') })).toBe('[待機] あなたの返事を待機中')
    expect(d({ kind: 'main', state: 'idle', now: now('前の発話') })).toBe('[待機] 指示を待機中')
    expect(d({ kind: 'agent', state: 'done', now: now('4 つのファイルを読み終えました'), desc: 'Demo reader' })).toBe('[完了] 4 つのファイルを読み終えました')
    expect(d({ kind: 'agent', state: 'done', now: EMPTY_NOW, desc: '認証フローの調査' })).toBe('[完了] 認証フローの調査 を完了')
    expect(d({ kind: 'agent', state: 'failed', now: now('x'), desc: '認証フローの調査' })).toBe('[失敗] 認証フローの調査 に失敗')
    expect(d({ kind: 'session', state: 'unknown', now: EMPTY_NOW })).toBe('[不明] 状態が分からない')
    expect(descOf('Explore 認証フローの調査')).toBe('認証フローの調査')
    expect(descOf('Explore')).toBe('Explore')
  })

  test('R128: ファイルは触ったノードを並べ、いま扱っているものに「中」を付ける', () => {
    expect(fileDoing([{ tag: 'S1', kind: 'write', isLive: false }, { tag: 'E1', kind: 'read', isLive: true }])).toBe('S1 が編集・E1 が参照中')
    expect(fileDoing([{ tag: 'S1', kind: 'write', isLive: true }])).toBe('S1 が編集中')
    expect(fileDoing([{ tag: 'main', kind: 'read', isLive: false }, { tag: 'E1', kind: 'write', isLive: false }])).toBe('main が参照・E1 が編集')
  })

  test('R131: ログを読み進めて、答えの無い AskUserQuestion があるかを追う', () => {
    const ask = line({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'AskUserQuestion', input: {} }] } })
    const answer = line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '続ける' }] } })
    const text = line({ type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: '続けます' }] } })
    const side = line({ type: 'assistant', isSidechain: true, message: { id: 'm3', content: [{ type: 'text', text: '横' }] } })
    const human = line({ type: 'user', message: { content: [{ type: 'text', text: '次へ' }] } })
    expect(askingAfter(ask, false)).toBe(true)
    expect(askingAfter(`${ask}\n${answer}`, false)).toBe(false) // 答えた・取り消した
    expect(askingAfter(answer, true)).toBe(false) // 前の断片で聞き、この断片で答えた
    expect(askingAfter(text, true)).toBe(false) // 本流がほかのことを始めた
    expect(askingAfter(`${side}\n${human}\n{"type":"assis`, true)).toBe(true) // サブエージェントの行・tool_result の無い行・書きかけの行では変えない
    expect(askingAfter('', true)).toBe(true)
  })

  test('R131: ログで返事待ちと分かったサブセッションは、herdr が入力待ちと言っても返事待ちにする', () => {
    const a = (status: string) => ({ paneId: 'p1', sessionId: 's1', tabId: 't', status, title: '', cwd: '' })
    const asking = new Set(['s1'])
    expect(withAsking([a('idle')], asking)[0]?.status).toBe('blocked')
    expect(withAsking([a('done')], asking)[0]?.status).toBe('blocked')
    expect(withAsking([a('working')], asking)[0]?.status).toBe('working') // 動いていれば herdr を信じる
    expect(withAsking([a('idle')], new Set())[0]?.status).toBe('idle')
  })

  test('R124〜R126: サブセッションのログは、最後の assistant のメッセージ（同じ id の行）の発話とツールを取る', () => {
    const chunk = [
      line({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: '古い発話です。' }] } }),
      line({ type: 'user', message: { content: [] } }),
      line({ type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: '仕様を読みます。' }] } }),
      line({ type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/r/spec.md' } }] } }),
      line({ type: 'assistant', isSidechain: true, message: { id: 'm3', content: [{ type: 'text', text: '横の発話' }] } }),
    ].join('\n')
    expect(lastStepOf(chunk)).toEqual({ text: '仕様を読みます。', tool: { name: 'Read', input: { file_path: '/r/spec.md' } } })
    const toolOnly = line({ type: 'assistant', message: { id: 'm4', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } })
    expect(lastStepOf(`${chunk}\n${toolOnly}`)).toEqual({ text: '', tool: { name: 'Bash', input: { command: 'ls' } } }) // 前のステップの発話は持ち越さない
    expect(lastStepOf(line({ type: 'user', message: { content: [] } }))).toBeNull()
  })
})

describe('インスペクタの 1 行目', () => {
  test('R122・R123: ノードのタグから始め、一文の後ろの右端に状態を出す。フェーズのタグは出さない', () => {
    const text = (n: SceneNode, w: number) => inspector(n, w)[0]!.map(r => r.text).join('')
    const a = text(node({}), 60)
    const b = text(node({ title: '指示を待機中', word: '入力待ち' }), 60)
    expect(a).toMatch(/^main {2}design\.md の仕様を読み取り中 +稼働中$/)
    expect(b).toMatch(/^main {2}指示を待機中 +入力待ち$/)
    expect(cellsOf(a)).toBe(60)
    const runs = inspector(node({}), 60)[0]!
    expect(runs[0]).toMatchObject({ text: 'main', isBold: true }) // 先頭はノードのタグ
  })

  test('R123: 入らない一文は表示幅で数えて … で切り、右端の状態と重ねない。とても狭くても 1 行の幅を超えない', () => {
    const long = node({ title: 'とても長い一文のステータスで欄の幅には入りきらないもの' })
    const t30 = inspector(long, 30)[0]!.map(r => r.text).join('')
    expect(cellsOf(t30)).toBe(30)
    expect(t30).toMatch(/^main {2}とても.*… +稼働中$/)
    const t15 = inspector(long, 15)[0]!.map(r => r.text).join('')
    expect(t15).toBe('main  …  稼働中') // 一文の欄が 1 桁なら … だけ
    expect(cellsOf(t15)).toBe(15)
  })
})
