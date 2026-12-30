// ネオンの演出の、フックを通した振る舞いのテスト。名前の R 番号は .scratch/work-pane/spec.md を指す。
// 図の計算だけを見るテストは neon-paint.test.ts に置く。
import { describe, expect, mock, test } from 'claude-code/testing'
import type { On, RenderElement } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import type { NeonScene } from '../hooks/neon/graph'
import { hexOf, tint } from '../hooks/neon/color'
import { MAX_CHARS } from '../hooks/neon/paint'
import { HOLD_MS, SpriteHold } from '../hooks/neon/hold'
import { Revival } from '../hooks/revive'
import { agentInfo, bytes, engine, PANE, ROOT, WORK } from './engine'

const T0 = 1_000_000
/** 全画面の端末の、広い右のペイン */
const WIDE = { ...PANE, surface: 'terminal', props: { ...PANE.props, bodyColumns: 89, scroll: { offset: 0, bodyRows: 85 } } } as const

async function start($: Engine) {
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
}
type Ui = Awaited<ReturnType<typeof openPane>>
const openPane = ($: Engine) => $.ui.mount(WIDE)
const sceneIn = async (ui: Ui) => (await ui.find({ type: 'Client', key: 'neon' }))?.props.props as NeonScene
/** 記録された出来事を「種類 ノード」で並べる */
const events = async (ui: Ui) => (await sceneIn(ui)).fx.map(f => `${f.kind} ${f.who}`)
const textIn = async (ui: Ui, key: string) => (await ui.findAll({ type: 'Text', in: key })).map(t => t.text).join('\n')
/** Raster に描いた図（R278）の、最後のコマの文字と、書き換えた回数。isRefused なら書き換えを拒む */
function figureOf(on: On) {
  const at = { text: '', posts: 0, isRefused: false }
  on('ui.blit', (_, e) => {
    const { key, cells } = e as unknown as { key: string; cells: string }
    if (key !== 'figure') return { value: {} } as never
    at.posts += 1
    if (at.isRefused) return { deny: 'hidden' } as never
    at.text = charsOf(cells)
    return { value: {} } as never
  })
  return at
}
const charsOf = (cells: string) => [...new Uint32Array(Uint8Array.from(atob(cells), c => c.charCodeAt(0)).buffer)].filter((_, i) => i % 3 === 0).map(c => String.fromCharCode(c)).join('')
/** ツールの結果を差し替えられる、下のエンジン */
function tools(on: On) {
  const answer: { ran: Record<string, unknown> } = { ran: { result: {} } }
  on('tool.call', () => answer.ran as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  return answer
}
const endTurn = ($: Engine, reason: 'answer' | 'aborted' | 'error') => $.turn.complete({ answer: '', turnId: 't1', reason } as never)
const SKY = { plugin: 'work-pane', component: 'Underlay', requestId: 'site:underlay', surface: 'terminal', props: { columns: 120, rows: 30, isWorking: false, view: {} } } as const

describe('切り替え', () => {
  test('R159: 設定が無ければ、端末にネオンのグラフを出す', async ($, on) => {
    engine(on)
    mock.clock(on, { now: T0 })
    await start($)
    const ui = await openPane($)
    expect(await ui.find({ type: 'Client', key: 'neon' })).toBeDefined()
    expect(await ui.find({ type: 'Client', key: 'graph' })).toBeUndefined()
    await ui.unmount()
  })

  test('R160: オフなら今のグラフと枠のままで、背景も出さない', { options: { neon: false } }, async ($, on) => {
    engine(on)
    on('ui.render', { component: 'Underlay' }, () => ({ type: 'engine', ref: 0 }) as never)
    mock.clock(on, { now: T0 })
    await start($)
    const ui = await openPane($)
    expect(await ui.find({ type: 'Client', key: 'graph' })).toBeDefined()
    expect(await ui.find({ type: 'Client', key: 'neon' })).toBeUndefined()
    expect(await ui.find({ type: 'Client', key: 'edge:状況:top' })).toBeUndefined()
    await ui.unmount()
    const sky = await $.ui.mount(SKY as never)
    expect(await sky.find({ type: 'Raster' })).toBeUndefined()
    await sky.unmount()
  })

  test('R193: 端末でない画面では、オンでも今のとおりに出す', async ($, on) => {
    engine(on)
    mock.clock(on, { now: T0 })
    await start($)
    const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect(await desktop.find({ type: 'Client', key: 'graph' })).toBeDefined()
    await desktop.unmount()
    const plain = await $.ui.mount({ ...PANE, surface: 'vscode' })
    expect(await plain.find({ type: 'Client' })).toBeUndefined()
    await plain.unmount()
  })
})

describe('出来事の記録', () => {
  test('R161・R163: ツールの結果ごとに出来事を記録し、拒否された呼び出しの結果は記録しない', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    const answer = tools(on)
    await start($)
    const ui = await openPane($)
    await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' })
    await $.tool.call({ tool: 'WebFetch', url: 'https://example.com', prompt: 'x' })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await $.tool.call({ tool: 'Agent', description: 'd', prompt: 'p' } as never)
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'completed' })
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'in_progress' })
    await clock.settle()
    expect(await events(ui)).toEqual(['read main', 'write main', 'look main', 'run main', 'spawn main', 'task main', 'look main'])
    expect((await sceneIn(ui)).fx[1]).toMatchObject({ seq: 2, file: '/repo/a.ts' })
    answer.ran = { result: {}, isError: true }
    await $.tool.call({ tool: 'Read', file_path: '/repo/b.ts' })
    answer.ran = { deny: 'no' }
    await $.tool.call({ tool: 'Edit', file_path: '/repo/c.ts', old_string: 'a', new_string: 'b' })
    await clock.settle()
    expect((await events(ui)).slice(7)).toEqual(['fail main'])
    await ui.unmount()
  })

  test('R161: 記録は直近の 16 件までで、番号は増え続ける', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    tools(on)
    await start($)
    const ui = await openPane($)
    for (let i = 0; i < 20; i += 1) await $.tool.call({ tool: 'WebFetch', url: 'https://example.com', prompt: 'x' })
    await clock.settle()
    const { fx } = await sceneIn(ui)
    expect([fx.length, fx[0]?.seq, fx[15]?.seq]).toEqual([16, 5, 20])
    await ui.unmount()
  })

  test('R161・R163: 依頼の送信・ボタン・ターンの終わりを記録し、中断とエラーでは記録しない', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    tools(on)
    await start($)
    const ui = await openPane($)
    await $.prompt.submit({ text: 'x', origin: { kind: 'composer' } } as never)
    await $.turn.start({ text: '', turnId: 't1' })
    await endTurn($, 'answer')
    await clock.settle()
    expect(await events(ui)).toEqual(['send main', 'turn main'])
    await endTurn($, 'aborted')
    await endTurn($, 'error')
    await ui.press({ key: 'tab:agents' })
    await clock.settle()
    expect((await events(ui)).slice(2)).toEqual(['press main'])
    await ui.unmount()
  })

  test('R162: 出来事の記録に失敗しても、ツールの結果はそのまま返る', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    const answer = tools(on)
    on('state.set', (_, e, next) => {
      // 例外を投げると、このフックが飛ばされて書き込みが通ってしまうので、拒否を返す
      if ((e as unknown as { key?: string }).key === 'fx') return { deny: 'refused' } as never
      return next(e)
    })
    await start($)
    answer.ran = { result: { ok: 1 } }
    expect(await $.tool.call({ tool: 'Bash', command: 'ls' })).toMatchObject({ result: { ok: 1 } })
    await clock.settle()
  })

  test('R164: 閉じている間は、出来事を記録せず、背景も出さない', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    tools(on)
    on('ui.render', { component: 'Underlay' }, () => ({ type: 'engine', ref: 0 }) as never)
    let blits = 0
    on('ui.blit', () => {
      blits += 1
      return { value: {} } as never
    })
    await start($)
    const sky = await $.ui.mount(SKY as never)
    expect(await sky.find({ type: 'Raster', key: 'sky' })).toBeDefined()
    await clock.advance(1000)
    expect(blits).toBeGreaterThan(0)
    await $.command.run(WORK) // 閉じる
    await clock.advance(1000)
    const was = blits
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await clock.advance(5000)
    expect(blits).toBe(was)
    expect(await sky.find({ type: 'Raster' })).toBeUndefined()
    await sky.unmount()
    await $.command.run(WORK) // 開き直す
    const ui = await openPane($)
    expect(await events(ui)).toEqual([])
    await ui.unmount()
  })

  test('R165: サブエージェントの完了と失敗を、一覧で見つけたときに 1 回だけ記録する', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.agents = [agentInfo('running'), { ...agentInfo('running'), id: 'a2' }]
    await start($)
    await clock.settle()
    const ui = await openPane($)
    world.agents = [agentInfo('completed'), { ...agentInfo('failed'), id: 'a2' }]
    await clock.advance(6000)
    expect(await events(ui)).toEqual(['done a1', 'fail a2'])
    await ui.unmount()
  })

  test('R166: サブセッションの読み書きは、1 回の読み取りで最後の 1 件だけを記録し、読み込む前のものは記録しない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    const log = `${ROOT}/-repo/s-0002.jsonl`
    const call = (id: string, tool: string, at: number) =>
      `${JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), message: { id: `m${id}`, content: [{ type: 'tool_use', id, name: tool, input: { file_path: `/repo/${id}.ts` } }] } })}\n`
    world.herdr = { exitCode: 0, stdout: JSON.stringify({ result: { agents: [
      { agent: 'claude', agent_status: 'working', cwd: '/repo', tab_id: 'tA', title: 'self', agent_session: { value: 'self-0001' } },
      { agent: 'claude', agent_status: 'working', cwd: '/repo', tab_id: 'tA', title: 'sub', agent_session: { value: 's-0002' } },
    ] } }) }
    world.files[log] = call('old', 'Read', T0 - 5000)
    await start($)
    await clock.settle()
    const ui = await openPane($)
    expect((await sceneIn(ui)).nodes.some(n => n.id === 'peer:s-0002')).toBe(true)
    expect(await events(ui)).toEqual([])
    world.files[log] += call('x1', 'Read', T0 + 100) + call('x2', 'Edit', T0 + 200)
    await clock.advance(2000)
    expect(bytes(world.files[log]!).length).toBeGreaterThan(0)
    expect(await events(ui)).toEqual(['peer-write peer:s-0002'])
    await ui.unmount()
  })
})

describe('グラフ', () => {
  test('R168: 狭い欄や低いペインでは、R68 の置き場のまま 1 文字の印で描く', async ($, on) => {
    const world = engine(on)
    mock.clock(on, { now: T0 })
    world.agents = [agentInfo('running')]
    await start($)
    const at = async (bodyColumns: number, bodyRows: number) => {
      const ui = await $.ui.mount({ ...PANE, surface: 'terminal', props: { ...PANE.props, bodyColumns, scroll: { offset: 0, bodyRows } } })
      const got = { isSprite: (await sceneIn(ui)).isSprite, text: await textIn(ui, 'neon') }
      await ui.unmount()
      return got
    }
    expect((await at(89, 60)).isSprite).toBe(true)
    expect((await at(89, 20)).isSprite).toBe(false)
    const narrow = await at(60, 60)
    expect(narrow.isSprite).toBe(false)
    expect(narrow.text).toContain('◈')
    expect(narrow.text).toContain('▲')
  })

  test('R170・R282: クリックとキーで選んだノードの詳細を出し、ほかを暗くする', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    tools(on)
    await start($)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' })
    await clock.settle()
    const ui = await openPane($)
    const scene = await sceneIn(ui)
    const file = scene.nodes.find(n => n.kind === 'file')!
    const main = scene.nodes.find(n => n.kind === 'main')!
    const inspected = async () => (await textIn(ui, 'neon')).split('─────').pop()!
    await ui.pointer({ type: 'down', button: 'left', x: file.col, y: file.row + 1, in: 'neon' })
    expect(await inspected()).toContain('Write')
    // ドット絵の端の桁でも、そのノードを選ぶ
    await ui.pointer({ type: 'down', button: 'left', x: main.col - 6, y: main.row + 1 + 1, in: 'neon' })
    expect(await inspected()).toContain('入力待ち')
    await ui.key({ key: 'n', in: 'neon' })
    expect(await inspected()).toContain('a.ts')
    await ui.unmount()
  })

  test('R180: 描き始めるまでに起きた出来事には反応せず、描き始めたあとの出来事に反応する', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    const answer = tools(on)
    const figure = figureOf(on)
    await start($)
    answer.ran = { result: {}, isError: true }
    await $.tool.call({ tool: 'Bash', command: 'false' })
    await clock.settle()
    const ui = await openPane($)
    await ui.advance(200)
    expect(figure.text).toContain('▀')
    expect(figure.text).not.toMatch(/[╲╱]/)
    await $.tool.call({ tool: 'Bash', command: 'false' })
    await clock.settle()
    await ui.advance(200)
    expect(figure.text).toMatch(/[╲╱]/)
    await ui.unmount()
  })

  test('R204・R207・R209: main のツールの実行中だけ、それをグラフに伝える。サブエージェントのツールと、投げて終わった呼び出しは残さない', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    const seen: unknown[] = []
    const probe: { look: () => Promise<void>; isBroken: boolean } = { look: async () => undefined, isBroken: false }
    on('tool.call', async () => {
      await probe.look()
      if (probe.isBroken) throw new Error('x')
      return { result: {} } as never
    })
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    await start($)
    await $.turn.start({ text: '', turnId: 't1' })
    const ui = await openPane($)
    const calling = async () => (await sceneIn(ui)).calling
    probe.look = async () => void seen.push(await calling())
    expect(await calling()).toBeNull()
    await $.tool.call({ tool: 'Bash', command: 'sleep 60' })
    await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
    await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' } as never)
    await clock.settle()
    expect(seen).toEqual(['run', 'other', null])
    expect(await calling()).toBeNull()
    probe.isBroken = true
    await $.tool.call({ tool: 'Bash', command: 'ls' }).catch(() => undefined)
    probe.isBroken = false
    await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts', agentId: 'a1' } as never)
    await clock.settle()
    expect(await calling()).toBeNull()
    await ui.unmount()
  })

  test('R182: 動きを減らす設定では、出来事に反応せず、線に ✦ も流さず、時間が経っても図と枠が変わらない', async ($, on) => {
    engine(on).agents = [agentInfo('running')] // main からの線に ✦ が流れ続ける場面
    const clock = mock.clock(on, { now: T0 })
    const answer = tools(on)
    const figure = figureOf(on)
    await start($)
    await $.turn.start({ text: '', turnId: 't1' })
    const ui = await openPane($)
    await ui.advance(100)
    expect(figure.text).toContain('✦')
    await ui.setMotionReduced(true)
    const all = async () => JSON.stringify(await Promise.all(['neon', 'edge:状況:top', 'cost'].map(k => ui.drawn({ in: k }))))
    answer.ran = { result: {}, isError: true }
    await $.tool.call({ tool: 'Bash', command: 'false' })
    await clock.settle()
    const was = [await all(), figure.text]
    await ui.advance(700)
    expect([await all(), figure.text]).toEqual(was)
    expect((await textIn(ui, 'neon')) + figure.text).not.toMatch(/[╲╱✦]|Live/)
    await ui.unmount()
  })

  test('R183・R279: Raster で渡せない大きさの図は文字で描き、ノードがいちばん多く、演出が重なったときも、1 回の描画は 9 万字に収まる', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    const answer = tools(on)
    world.agents = Array.from({ length: 6 }, (_, i) => ({ ...agentInfo('running'), id: `a${i}` }))
    await start($)
    await $.turn.start({ text: '', turnId: 't1' })
    for (let i = 0; i < 12; i += 1) await $.tool.call({ tool: 'Edit', file_path: `/repo/file-${i}.ts`, old_string: 'a', new_string: 'b' })
    await clock.settle()
    const ui = await $.ui.mount({ ...WIDE, props: { ...WIDE.props, bodyColumns: 190 } })
    expect(await ui.find({ type: 'Raster', key: 'figure' })).toBeUndefined()
    await endTurn($, 'answer')
    await $.tool.call({ tool: 'Agent', description: 'd', prompt: 'p' } as never)
    answer.ran = { result: {}, isError: true }
    await $.tool.call({ tool: 'Bash', command: 'false' })
    await clock.settle()
    let most = 0
    for (let t = 0; t < 3000; t += 100) {
      await ui.advance(100)
      const tree: RenderElement = await ui.drawn({ in: 'neon' })
      most = Math.max(most, JSON.stringify(tree).length)
    }
    expect(most).toBeGreaterThan(20_000)
    expect(most).toBeLessThanOrEqual(MAX_CHARS)
    await ui.unmount()
  })

  test('R278・R281: 図は Raster に描き、ターンの間は 0.1 秒ごと、演出の間は 0.05 秒ごとにコマだけを替えて、文字の木は替えない', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    tools(on)
    const figure = figureOf(on)
    await start($)
    await $.turn.start({ text: '', turnId: 't1' })
    const ui = await openPane($)
    const tree = async () => JSON.stringify(await ui.drawn({ in: 'neon' }))
    /** ms 進める間にコマを替えた回数 */
    const during = async (ms: number) => {
      const was = figure.posts
      for (let t = 0; t < ms; t += 50) await ui.advance(50)
      return figure.posts - was
    }
    await during(100)
    expect(await during(1000)).toBe(10)
    await $.tool.call({ tool: 'Bash', command: 'git commit -m x' })
    await clock.settle()
    await during(300) // 揺れの間（R176・R284）は、重ねた全角の文字も一緒に動く
    const was = await tree()
    expect(await during(500)).toBe(10)
    expect(await during(100)).toBe(0) // R292: 決まる直前は止める
    await during(350)
    expect(await during(500)).toBe(10)
    expect(await tree()).toBe(was)
    expect(was).not.toMatch(/[▀▄┼]{2}/)
    await ui.unmount()
  })

  test('R280: 図を書き換えられない間は、最後のコマを 1 秒ごとに試し、ペインを描き直したときはそのコマから出す', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    tools(on)
    const figure = figureOf(on)
    figure.isRefused = true
    await start($)
    const ui = await openPane($)
    await clock.settle()
    const tried = figure.posts
    expect(tried).toBeGreaterThan(0)
    await clock.advance(3000)
    expect(figure.posts - tried).toBeGreaterThanOrEqual(2)
    expect(figure.posts - tried).toBeLessThanOrEqual(4)
    await ui.redraw()
    const raster = await ui.find({ type: 'Raster', key: 'figure' })
    expect(charsOf(raster!.props.cells as string)).toContain('▀')
    figure.isRefused = false
    await clock.advance(1000)
    expect(figure.text).toContain('▀')
    const done = figure.posts
    await clock.advance(5000)
    expect(figure.posts - done).toBeLessThanOrEqual(3) // 2 秒ごとの読み直しでペインが描き直される分だけ
    await ui.unmount()
  })
})

describe('グラフの下のタスク一覧', () => {
  type Node = { type?: string; props?: Record<string, unknown>; children?: unknown[] }
  const childrenOf = (n: Node): unknown[] => n.children ?? []
  const nodesIn = (n: unknown): Node[] => (typeof n !== 'object' || n === null ? [] : [n as Node, ...childrenOf(n as Node).flatMap(nodesIn)])
  /** 1 行に見える文字。回っている印は「*」にする */
  const lineOf = (n: unknown): string => (typeof n === 'string' ? n : typeof n !== 'object' || n === null ? '' : (n as Node).type === 'Client' ? '*' : childrenOf(n as Node).map(lineOf).join(''))
  /** 一覧の行。出していなければ null */
  async function rowsOf(ui: { drawn: () => Promise<unknown> }): Promise<string[] | null> {
    const box = nodesIn(await ui.drawn()).find(n => n.props?.key === 'glance')
    return box === undefined ? null : childrenOf(box).map(lineOf)
  }
  const RULE = '─'.repeat(WIDE.props.bodyColumns - 4)
  const tall = (bodyRows: number, over: Record<string, unknown> = {}) => ({ ...WIDE, props: { ...WIDE.props, scroll: { offset: 0, bodyRows }, ...over } }) as typeof WIDE

  /** statuses の順にタスクを作る。件名は T1・T2… */
  async function withTasks($: Engine, on: On, statuses: readonly ('completed' | 'in_progress' | 'pending')[]) {
    const clock = mock.clock(on, { now: T0 })
    let n = 0
    on('tool.call', (_, e) => (e.tool === 'TaskCreate' ? { result: { task: { id: String((n += 1)), subject: e.subject } } } : { result: {} }) as never)
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    on('turn.complete', () => ({ text: '' }))
    await start($)
    for (const [i] of statuses.entries()) await $.tool.call({ tool: 'TaskCreate', subject: `T${i + 1}`, description: '' })
    for (const [i, status] of statuses.entries()) if (status !== 'pending') await $.tool.call({ tool: 'TaskUpdate', taskId: String(i + 1), status })
    await clock.settle()
    return clock
  }
  const FIVE = ['completed', 'in_progress', 'pending', 'pending', 'pending'] as const

  for (const neon of [true, false])
    test(`R214: グラフのすぐ下に、欄の幅の区切り線・見出し・全件を ID 順に出す（neon: ${neon}）`, { options: { neon } }, async ($, on) => {
      engine(on)
      await withTasks($, on, FIVE)
      const ui = await openPane($)
      expect(await rowsOf(ui)).toEqual([RULE, 'タスク', '✓ T1', '⠹ T2', '○ T3', '○ T4', '○ T5'])
      // 印の色と、控えめな件名はタスクの欄と同じ
      const inks = nodesIn(nodesIn(await ui.drawn()).find(n => n.props?.key === 'glance')).filter(n => n.type === 'Text' && /^[✓⠹○]$/.test(lineOf(n)))
      expect(inks.map(n => n.props?.color)).toEqual(['success', 'claude', 'subtle', 'subtle', 'subtle'])
      expect((await ui.find({ type: 'Text', text: /^ T1$/ }))?.props.dimColor).toBe(true)
      // 図の Client のすぐ次に置く
      const parent = nodesIn(await ui.drawn()).find(n => childrenOf(n).some(c => (c as Node).props?.key === 'glance'))!
      expect(childrenOf(parent).map(c => (c as Node).props?.key)).toEqual([neon ? 'stack' : 'graph', 'glance'])
      await ui.unmount()
    })

  test('R214・R22: 欄の幅に入らない件名は、末尾を … にする', async ($, on) => {
    engine(on)
    const clock = await withTasks($, on, ['pending'])
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', subject: '長'.repeat(60) })
    await clock.settle()
    const ui = await openPane($)
    expect((await rowsOf(ui))?.[2]).toBe(`○ ${'長'.repeat(41)}…`) // 85 桁から印と空白を引いた 83 桁
    await ui.unmount()
  })

  test('R215・R218: 高さが足りなくなるほど、全件、完了を畳んで末尾をまとめた形、隠す、と替え、図の行数は減らさない', async ($, on) => {
    engine(on)
    await withTasks($, on, FIVE)
    const at = async (bodyRows: number) => {
      const ui = await $.ui.mount(tall(bodyRows))
      const got = { rows: (await rowsOf(ui))?.slice(2) ?? null, figure: (await sceneIn(ui)).rows }
      await ui.unmount()
      return got
    }
    // 状況の欄 4 行・ボタン 1 行・枠 2・見出し・凡例・図 40・注記・区切り線・インスペクタ 3・ヒント・余白 1 で 56 行。一覧は区切り線と見出しに 2 行を使う
    expect(await at(63)).toEqual({ rows: ['✓ T1', '⠹ T2', '○ T3', '○ T4', '○ T5'], figure: 40 })
    expect(await at(62)).toEqual({ rows: ['✓ 完了 1 件', '⠹ T2', '○ T3', '… 他 2 件'], figure: 40 })
    expect(await at(61)).toEqual({ rows: ['✓ 完了 1 件', '⠹ T2', '… 他 3 件'], figure: 40 })
    expect(await at(60)).toEqual({ rows: null, figure: 40 })
    expect(await at(50)).toEqual({ rows: null, figure: 34 })
  })

  test('R215: 設定 neon がオフでも、図と欄のほかの行を引いた残りに収める', { options: { neon: false } }, async ($, on) => {
    engine(on)
    await withTasks($, on, FIVE)
    const at = async (bodyRows: number) => {
      const ui = await $.ui.mount(tall(bodyRows))
      const got = { rows: (await rowsOf(ui))?.slice(2) ?? null, figure: ((await ui.find({ type: 'Client', key: 'graph' }))?.props.props as NeonScene).rows }
      await ui.unmount()
      return got
    }
    const { figure } = await at(85)
    // 状況の欄にバーが無いので、オンのときより 1 行少ない 15 行と、一覧の区切り線と見出しの 2 行を引く
    expect((await at(figure + 17 + 5)).rows).toEqual(['✓ T1', '⠹ T2', '○ T3', '○ T4', '○ T5'])
    expect((await at(figure + 17 + 4)).rows).toEqual(['✓ 完了 1 件', '⠹ T2', '○ T3', '… 他 2 件'])
    expect((await at(figure + 17 + 2)).rows).toBeNull()
  })

  test('R215: 返事待ちの行が状況の欄に出ると、その分だけ一覧に使える行が減る', async ($, on) => {
    const world = engine(on)
    const herdr = (status: string) => ({
      exitCode: 0,
      stdout: JSON.stringify({ result: { agents: [
        { agent: 'claude', agent_status: 'working', cwd: '/repo', tab_id: 'tA', title: 'self', agent_session: { value: 'self-0001' } },
        { agent: 'claude', agent_status: status, cwd: '/repo', tab_id: 'tA', title: 'sub', agent_session: { value: 's-0002' } },
      ] } }),
    })
    world.herdr = herdr('working')
    const clock = await withTasks($, on, FIVE)
    const ui = await $.ui.mount(tall(63))
    expect((await rowsOf(ui))?.[2]).toBe('✓ T1')
    world.herdr = herdr('blocked')
    await clock.advance(2000)
    expect(await ui.find({ type: 'Text', text: /サブ 1 件 返事待ち/ })).toBeDefined()
    expect((await rowsOf(ui))?.[2]).toBe('✓ 完了 1 件')
    await ui.unmount()
  })

  test('R217: 作業中の印は、ターンの間だけ回し、ターンの外では止める', async ($, on) => {
    engine(on)
    const clock = await withTasks($, on, FIVE)
    const ui = await openPane($)
    expect((await rowsOf(ui))?.[3]).toBe('⠹ T2')
    await $.turn.start({ text: '', turnId: 't1' })
    await clock.settle()
    expect((await rowsOf(ui))?.[3]).toBe('* T2')
    expect((await ui.find({ type: 'Client', key: 'task:2' }))?.props.module).toMatch(/spinner\.tsx$/)
    await endTurn($, 'answer')
    await clock.settle()
    expect((await rowsOf(ui))?.[3]).toBe('⠹ T2')
    // タスクの欄では、今までどおりターンの外でも回す（R23）
    await ui.press({ key: 'tab:tasks' })
    expect(await ui.find({ type: 'Client', key: 'task:2' })).toBeDefined()
    await ui.unmount()
  })

  test('R219: タスクが無ければ、見出しも区切り線も出さず、図も伸ばさない', async ($, on) => {
    engine(on)
    await withTasks($, on, [])
    const ui = await openPane($)
    expect(await rowsOf(ui)).toBeNull()
    expect((await sceneIn(ui)).rows).toBe(40)
    await ui.unmount()
  })

  for (const neon of [true, false])
    test(`R220: ツリー・タスクの欄・差分の欄・入力欄の上・端末でない画面では、行が余っていても出さない（neon: ${neon}）`, { options: { neon } }, async ($, on) => {
      engine(on)
      const clock = await withTasks($, on, FIVE)
      const inline = await $.ui.mount(tall(85, { placement: 'inline' }))
      expect(await rowsOf(inline)).toBeNull()
      await inline.unmount()
      for (const surface of ['desktop', 'vscode'] as const) {
        const other = await $.ui.mount({ ...tall(85), surface } as never)
        expect(await rowsOf(other as never)).toBeNull()
        await other.unmount()
      }
      const ui = await openPane($)
      expect(await rowsOf(ui)).not.toBeNull()
      for (const key of ['view:tree', 'tab:tasks', 'tab:diff']) {
        await ui.press({ key })
        expect(await rowsOf(ui)).toBeNull()
      }
      await ui.press({ key: 'tab:agents' })
      expect(await rowsOf(ui)).toBeNull() // ツリーのまま
      await ui.press({ key: 'view:map' })
      expect(await rowsOf(ui)).not.toBeNull()
      await ui.unmount()
      const band = await openBand($, clock, 79)
      expect(await band.find({ type: 'Client', key: neon ? 'neon' : 'graph' })).toBeDefined()
      expect(await rowsOf(band)).toBeNull()
      await band.unmount()
    })

  test('R221: 一覧を出していても、ボタンの済/全・状況のバー・タスクの欄の全件はそのまま出す', async ($, on) => {
    engine(on)
    await withTasks($, on, FIVE)
    const ui = await openPane($)
    expect(await rowsOf(ui)).not.toBeNull()
    expect((await ui.find({ type: 'Button', key: 'tab:tasks' }))?.text).toBe('タスク 1/5')
    expect(await ui.find({ type: 'Client', key: 'overall' })).toBeDefined()
    await ui.press({ key: 'tab:tasks' })
    expect(await ui.find({ type: 'Client', key: 'progress' })).toBeDefined()
    expect((await ui.findAll({ type: 'Text', text: /^ T\d$/ })).map(t => t.text)).toEqual([' T1', ' T2', ' T3', ' T4', ' T5'])
    await ui.unmount()
  })

  test('R222: 一覧が出ても隠れても、グラフで選んだノードを保つ', async ($, on) => {
    engine(on)
    const clock = await withTasks($, on, [])
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' })
    await clock.settle()
    const ui = await openPane($)
    const file = (await sceneIn(ui)).nodes.find(n => n.kind === 'file')!
    await ui.pointer({ type: 'down', button: 'left', x: file.col, y: file.row + 1, in: 'neon' })
    const title = async () => (await textIn(ui, 'neon')).split('─────').pop()!
    const selected = await title()
    expect(selected).toContain('a.ts')
    await $.tool.call({ tool: 'TaskCreate', subject: 'A', description: '' })
    await clock.settle()
    expect(await rowsOf(ui)).toEqual([RULE, 'タスク', '○ A'])
    expect(await title()).toBe(selected)
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'deleted' })
    await clock.settle()
    expect(await rowsOf(ui)).toBeNull()
    expect(await title()).toBe(selected)
    await ui.unmount()
  })
})

/** 狭い全画面の端末の、入力欄の上の帯 */
async function openBand($: Engine, clock: ReturnType<typeof mock.clock>, maxRows: number) {
  const ui = await $.ui.mount({
    plugin: 'work-pane',
    component: 'AbovePrompt',
    requestId: 'band',
    surface: 'terminal',
    viewport: { columns: 120, rows: 79, isFullscreen: true },
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows, bodyColumns: 115, scroll: { offset: 0, bodyRows: maxRows }, view: {} },
  } as never)
  await clock.settle()
  return ui as unknown as Ui // as never で渡すと、端末だけの操作（pointer・key）が型から消えるため
}

describe('枠・数値・背景', () => {
  test('R187・R196〜R198: 枠の色は、タスクが無ければ青 1 色で、進むほど広がり、全部済むと虹色になる。見出しと費用の色は変えない（R197・R198）', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    let n = 0
    on('tool.call', (_, e) => (e.tool === 'TaskCreate' ? { result: { task: { id: String((n += 1)), subject: 'x' } } } : { result: {} }) as never)
    await start($)
    const ui = await openPane($)
    const inks = async (key: string) => (await ui.findAll({ type: 'Text', in: key })).map(t => t.props.color as string | undefined).filter(c => c !== undefined)
    const kinds = async (key: string) => new Set(await inks(key)).size
    const keys = ['edge:状況:top', 'edge:状況:bottom']
    const titles = async () => (await Promise.all([/^状況$/, /^エージェント$/].map(text => ui.find({ type: 'Text', text })))).map(t => t?.props.color)
    for (const key of keys) expect(await kinds(key)).toBe(1)
    const none = await inks('edge:状況:top')
    const cost = await inks('cost')
    expect(cost).toEqual([hexOf(tint(0, 0))])
    expect(await titles()).toEqual([cost[0], cost[0]])
    for (const subject of ['A', 'B']) await $.tool.call({ tool: 'TaskCreate', subject, description: '' })
    await clock.settle()
    expect(await inks('edge:状況:top')).toEqual(none) // 0% はタスクが無いときと同じ
    const widths = [await kinds('edge:状況:top')]
    for (const taskId of ['1', '2']) {
      await $.tool.call({ tool: 'TaskUpdate', taskId, status: 'completed' })
      await clock.settle()
      widths.push(await kinds('edge:状況:top'))
    }
    // 見出しと費用は、全部済んでも色を変えない（R198）
    expect(await inks('cost')).toEqual(cost)
    expect(await titles()).toEqual([cost[0], cost[0]])
    expect(widths[1]).toBeGreaterThan(widths[0]!)
    expect(widths[2]).toBeGreaterThan(widths[1]!)
    // グラフの場面は、オフのときと同じ「欄の幅から枠と余白の 4 桁を引いた」幅で作る
    expect((await sceneIn(ui)).columns).toBe(WIDE.props.bodyColumns - 4)
    await ui.unmount()
  })

  test('R187: 枠はターンの間だけ明るい', async ($, on) => {
    engine(on)
    tools(on)
    const clock = mock.clock(on, { now: T0 })
    await start($)
    const ui = await openPane($)
    const ink = async () => (await ui.findAll({ type: 'Text', in: 'edge:状況:top' })).map(t => t.props.color).find(c => c !== undefined)
    expect(await ink()).toBe(hexOf(tint(0, 0, 0.65)))
    await $.turn.start({ text: '', turnId: 't1' })
    await clock.settle()
    expect(await ink()).toBe(hexOf(tint(0, 0, 1)))
    await ui.unmount()
  })

  test('R188: 費用が変わると前の値から新しい値まで数字を転がし、着いたら止まる', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.usage = { cost: { usd: 1 }, context: { window: 200000 } }
    await start($)
    await clock.settle()
    const ui = await openPane($)
    const cost = async () => (await ui.findAll({ type: 'Text', in: 'cost' })).map(t => t.text)[0]
    expect(await cost()).toBe('$1.00')
    world.usage = { cost: { usd: 3 }, context: { window: 200000 } }
    await clock.advance(6000)
    await ui.advance(300)
    const mid = Number((await cost())!.slice(1))
    expect(mid > 1 && mid < 3).toBe(true)
    await ui.advance(900)
    expect(await cost()).toBe('$3.00')
    await ui.unmount()
  })

  test('R189: 右のペインでは状況の欄にバーを出し、バーの下に行を足さない。タスクが無ければ見出しだけにする', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    let n = 0
    on('tool.call', (_, e) => (e.tool === 'TaskCreate' ? { result: { task: { id: String((n += 1)), subject: 'x' } } } : { result: {} }) as never)
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    on('turn.complete', () => ({ text: '' }))
    await start($)
    const ui = await openPane($)
    /** 状況の欄の、枠と費用を除いた部品 */
    const inStatus = async () => {
      const keys = (await ui.findAll({ type: 'Client' })).map(c => String(c.key))
      return keys.slice(keys.indexOf('cost') + 1, keys.indexOf('edge:エージェント:top')).filter(k => !k.startsWith('edge:'))
    }
    expect(await inStatus()).toEqual([]) // タスクが無い
    await $.tool.call({ tool: 'TaskCreate', subject: 'A', description: '' })
    await $.tool.call({ tool: 'TaskCreate', subject: 'B', description: '' })
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'completed' })
    await clock.settle()
    await ui.advance(1000)
    expect(await textIn(ui, 'overall')).toMatch(/50% 1\/2/)
    expect(await inStatus()).toEqual(['overall'])
    await ui.press({ key: 'tab:tasks' })
    expect(await ui.find({ type: 'Client', key: 'overall' })).toBeUndefined() // タスクの欄のバーだけを出す
    expect(await ui.find({ type: 'Client', key: 'progress' })).toBeDefined()
    await ui.unmount()
  })

  for (const neon of [true, false])
    test(`R270・R272: 帯では図の下に何も出さず、クリックとキーでの強調は残す（neon: ${neon}）`, { options: { neon } }, async ($, on) => {
      const world = engine(on)
      const clock = mock.clock(on, { now: T0 })
      tools(on)
      world.agents = [agentInfo('running')]
      await start($)
      await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' })
      await clock.settle()
      const ui = await openBand($, clock, 33)
      const key = neon ? 'neon' : 'graph'
      const client = await ui.find({ type: 'Client', key })
      const scene = client?.props.props as NeonScene
      const look = async () => (await ui.findAll({ type: 'Text', in: key })).map(t => [t.text, t.props.color, t.props.dimColor])
      // 欄の幅の区切り線（背景の方眼は 9 桁で途切れる）と、main・選んだファイルの詳細（R273 のテストでは、同じ文字がペインに出る）
      const below = /─{20}|指示を待機中|入力待ち|Write a\.ts|Write · main/
      expect(await textIn(ui, key)).not.toMatch(below)
      expect(await ui.find({ type: 'Text', text: /クリックで選択/ })).toBeUndefined()
      const before = await look()
      const file = scene.nodes.find(n => n.kind === 'file')!
      await ui.pointer({ type: 'down', button: 'left', x: file.col, y: file.row + 1, in: key })
      const picked = await look()
      expect(picked).not.toEqual(before)
      expect(await textIn(ui, key)).not.toMatch(below)
      await ui.key({ key: 'p', in: key })
      expect(await look()).not.toEqual(picked)
      await ui.unmount()
    })

  test('R270: 触ったファイルが無いときの注記も、帯では出さない', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    await start($)
    const ui = await openBand($, clock, 33)
    expect(await textIn(ui, 'neon')).not.toContain('触ったファイル')
    await ui.unmount()
  })

  test('R273: 全画面でない端末で入力欄の上に置かれたペインでは、注記・詳細・ヒントを出す', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    await start($)
    await clock.settle()
    const ui = await $.ui.mount({
      ...WIDE,
      surface: 'terminal',
      viewport: { columns: 108, rows: 79, isFullscreen: false },
      props: { ...WIDE.props, placement: 'inline' },
    })
    const shown = await textIn(ui, 'neon')
    for (const part of ['触ったファイル', '─────', '指示を待機中']) expect(shown).toContain(part)
    expect(await ui.find({ type: 'Text', text: /クリックで選択/ })).toBeDefined()
    await ui.unmount()
  })

  test('R191・R271: 帯では、状況のバーを出さず、ほかの mod の分を空けた行数に収める', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.agents = ['a1', 'a2'].map(id => ({ ...agentInfo('running'), id }))
    await start($)
    await clock.settle()
    const open = async (maxRows: number) => {
      const ui = await openBand($, clock, maxRows)
      const got = await Promise.all([
        ui.find({ type: 'Client', key: 'overall' }),
        ui.find({ type: 'Client', key: 'edge:エージェント:top' }),
        ui.find({ type: 'Client', key: 'neon' }),
      ])
      await ui.unmount()
      return { bar: got[0], edge: got[1], scene: got[2]?.props.props as NeonScene }
    }
    const tall = await open(33)
    expect(tall.bar).toBeUndefined()
    expect(tall.edge).toBeDefined()
    expect(tall.scene.isSprite).toBe(true)
    // R271: 図のほかに 5 行（ボタン・枠 2・見出し・凡例）を使い、4 行をほかの mod に空ける
    const enough = tall.scene.rows + 5 + 4
    expect((await open(enough)).scene.isSprite).toBe(true)
    // R232: 1 行少なければ絵の上の余白を諦める。もう 1 行少なければ 1 行の要約になる（R155）
    const low = (await open(enough - 1)).scene
    expect([low.isSprite, low.rows]).toEqual([true, tall.scene.rows - 1])
    expect((await open(enough - 2)).scene).toBeUndefined()
  })

  for (const neon of [true, false])
    test(`R192: 帯が 20 行未満なら 1 行の要約を出し、文字は設定で変わらない（neon: ${neon}）`, { options: { neon } }, async ($, on) => {
      const world = engine(on)
      const clock = mock.clock(on, { now: T0 })
      world.usage = { cost: { usd: 1.25 }, context: { window: 200000 } }
      world.agents = [agentInfo('running')]
      await start($)
      await clock.settle()
      const ui = await openBand($, clock, 19)
      const texts = await ui.findAll({ type: 'Text' })
      expect(await ui.find({ type: 'Client' })).toBeUndefined()
      const line = texts[0]!.text
      expect(line).toContain('エージェント 1')
      expect(line).toContain('$1.25')
      const inks = texts.map(t => t.props.color as string | undefined).filter(c => c?.startsWith('#') === true)
      expect(inks.length > 0).toBe(neon)
      await ui.unmount()
    })

  test('R194: ターンの間も、枠・費用・進捗バーは描き直さず、背景は 0.2 秒より細かく描き直さない', async ($, on) => {
    engine(on)
    const answer = tools(on)
    const clock = mock.clock(on, { now: T0 })
    let blits = 0
    on('ui.render', { component: 'Underlay' }, () => ({ type: 'engine', ref: 0 }) as never)
    on('ui.blit', (_, e) => {
      if ((e as unknown as { key: string }).key === 'sky') blits += 1
      return { value: {} } as never
    })
    await start($)
    const ui = await openPane($)
    answer.ran = { result: { task: { id: '1', subject: 'A' } } }
    await $.tool.call({ tool: 'TaskCreate', subject: 'A', description: '' })
    await $.turn.start({ text: '', turnId: 't1' })
    await clock.settle()
    expect(await ui.find({ type: 'Client', key: 'overall' })).toBeDefined()
    const keys = ['edge:状況:top', 'edge:状況:bottom', 'cost', 'overall'] // 左右の辺は、テストの道具では高さが 0 になる
    const drawn = () => Promise.all(keys.map(async key => JSON.stringify(await ui.drawn({ in: key }))))
    const changes = keys.map(() => 0)
    let was = await drawn()
    for (let t = 0; t < 1000; t += 50) {
      await ui.advance(50)
      const now = await drawn()
      now.forEach((d, i) => (changes[i]! += d === was[i] ? 0 : 1))
      was = now
    }
    expect(changes).toEqual([0, 0, 0, 0])
    const sky = await $.ui.mount(SKY as never)
    await clock.advance(200)
    blits = 0
    for (let t = 0; t < 2000; t += 50) await clock.advance(50)
    expect(blits).toBeLessThanOrEqual(10)
    expect(blits).toBeGreaterThanOrEqual(8)
    await sky.unmount()
    await ui.unmount()
  })

  /** 背景だけを出し、書き換えの回数と、最後に描いた縦線の桁（10 桁おきなので 0〜9）を見る */
  async function skyOf($: Engine, on: On, clock: ReturnType<typeof mock.clock>) {
    const at = { blits: 0, isRefused: false, column: -1, dots: 0 }
    on('ui.render', { component: 'Underlay' }, () => ({ type: 'engine', ref: 0 }) as never)
    on('ui.blit', (_, e) => {
      at.blits += 1
      const words = new Uint32Array(Uint8Array.from(atob((e as unknown as { cells: string }).cells), c => c.charCodeAt(0)).buffer)
      const row = Array.from({ length: 120 }, (_, x) => String.fromCharCode(words[(120 * 2 + x) * 3]!))
      const crossing = Array.from({ length: 120 }, (_, x) => String.fromCharCode(words[(120 * 3 + x) * 3]!))
      at.column = [row, crossing].map(r => r.findIndex(ch => ch === '│')).find(x => x >= 0) ?? -1
      at.dots = Array.from({ length: words.length / 3 }, (_, k) => words[k * 3]!).filter(c => c > 0x2800 && c <= 0x28ff).length
      return (at.isRefused ? { deny: 'hidden' } : { value: {} }) as never
    })
    await start($)
    const sky = await $.ui.mount(SKY as never)
    /** ms 進める間に背景を書き換えた回数 */
    const during = async (ms: number) => {
      const was = at.blits
      for (let t = 0; t < ms; t += 50) await clock.advance(50)
      return at.blits - was
    }
    return { at, during, close: () => sky.unmount() }
  }

  test('R199: ターンの間、背景の縦線は、1 回の描き直しで必ず 1 桁だけ進む', async ($, on) => {
    engine(on)
    tools(on)
    const clock = mock.clock(on, { now: T0 })
    const sky = await skyOf($, on, clock)
    await $.turn.start({ text: '', turnId: 't1' })
    await clock.settle()
    await sky.during(400)
    const steps: number[] = []
    for (let k = 0; k < 20; k += 1) {
      const [column, blits] = [sky.at.column, sky.at.blits]
      while (sky.at.blits === blits) await clock.advance(50)
      steps.push((column - sky.at.column + 10) % 10)
    }
    expect(steps).toEqual(steps.map(() => 1))
    await sky.close()
  })

  test('R200: ターンの外では背景を描き直さない。花火は最後まで描いてから止まり、ターンが始まるとまた流れる', async ($, on) => {
    engine(on)
    tools(on)
    const clock = mock.clock(on, { now: T0 })
    const sky = await skyOf($, on, clock)
    await sky.during(1000)
    const still = sky.at.column
    expect(await sky.during(10_000)).toBe(0)
    // 長く止まっていたあとでも、花火は上がり、消えてから止まる。その間も方眼は動かない
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'completed' })
    await clock.settle()
    await sky.during(1000) // 決まるまでは花火が上がらない（R246）
    expect(await sky.during(500)).toBeGreaterThan(3)
    expect(sky.at.dots).toBeGreaterThan(0)
    await sky.during(6000)
    expect([sky.at.dots, sky.at.column]).toEqual([0, still])
    expect(await sky.during(3000)).toBe(0)
    await $.turn.start({ text: '', turnId: 't1' })
    await clock.settle()
    expect(await sky.during(2000)).toBeGreaterThanOrEqual(8)
    await endTurn($, 'answer')
    await clock.settle()
    await sky.during(6000)
    expect(await sky.during(3000)).toBe(0)
    await sky.close()
  })

  test('R186: 背景を書き換えられない間は 1 秒ごとに試し、書き換えられるようになったら元の速さに戻す', async ($, on) => {
    engine(on)
    tools(on)
    const clock = mock.clock(on, { now: T0 })
    const { at, during, close } = await skyOf($, on, clock)
    await $.turn.start({ text: '', turnId: 't1' })
    await clock.settle()
    expect(await during(2000)).toBeGreaterThanOrEqual(8)
    at.isRefused = true
    await during(1000)
    expect(await during(4000)).toBeLessThanOrEqual(4)
    at.isRefused = false
    await during(1000)
    expect(await during(2000)).toBeGreaterThanOrEqual(8)
    // 書き換えられないままターンが終わったら、書き換えられるまで試し、1 回描いて止まる
    at.isRefused = true
    await during(1000)
    await endTurn($, 'answer')
    await during(8000)
    expect(await during(2000)).toBeGreaterThanOrEqual(1)
    at.isRefused = false
    await during(2000)
    expect(await during(3000)).toBe(0)
    await close()
  })
})

describe('用途ごとの出来事と /work <名前>', () => {
  const fxOf = async (ui: Ui) => (await sceneIn(ui)).fx
  const say = ($: Engine, args: string) => $.command.run({ ...WORK, args } as never) as unknown as Promise<{ text: string }>

  test('R238〜R240・R243: コマンドの用途ごとに、始めたときと成功したときの出来事を記録する', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    const answer = tools(on)
    await start($)
    const ui = await openPane($)
    const kinds = async (command: string, ran: Record<string, unknown>, more = {}) => {
      const from = (await fxOf(ui)).at(-1)?.seq ?? 0
      answer.ran = ran
      await $.tool.call({ tool: 'Bash', command, ...more })
      await clock.settle()
      return (await fxOf(ui)).filter(f => f.seq > from).map(f => (f.isTest === true ? `${f.kind}:test` : f.kind))
    }
    const ok = { result: { stdout: '' } }
    expect(await kinds('npm test', ok)).toEqual(['test', 'pass'])
    expect(await kinds('npm test && git commit -m x && git push', ok)).toEqual(['test', 'push'])
    expect(await kinds('npm ci', ok)).toEqual(['build'])
    expect(await kinds('npm test', { ...ok, isError: true })).toEqual(['test', 'fail:test'])
    expect(await kinds('git push', { ...ok, isError: true })).toEqual(['run', 'fail'])
    expect(await kinds('git push', { deny: 'no' })).toEqual(['run'])
    expect(await kinds('npm test', ok, { run_in_background: true })).toEqual(['test'])
    expect(await kinds('npm test', { result: { backgroundTaskId: 'b1' } })).toEqual(['test'])
    await ui.unmount()
  })

  test('R247・R251: /work push gold で金色の push を起こし、引数が無ければ開閉する', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    await start($)
    const ui = await openPane($)
    expect((await say($, 'push gold')).text).toContain('push')
    await clock.settle()
    expect((await fxOf(ui)).map(f => [f.kind, f.isRare])).toEqual([['push', true]])
    await say($, 'test')
    await clock.settle()
    await clock.advance(3600)
    await clock.settle()
    expect((await fxOf(ui)).map(f => f.kind)).toEqual(['push', 'test', 'pass'])
    expect(world.closed).toBe(0)
    expect((await say($, '')).text).toContain('閉じました')
    await ui.unmount()
  })

  test('R248: 知らない名前では、開閉せずに一覧を返す', async ($, on) => {
    const world = engine(on)
    mock.clock(on, { now: T0 })
    await start($)
    const ui = await openPane($)
    expect((await say($, 'psuh')).text).toContain('commit, push')
    expect(world.closed).toBe(0)
    await ui.unmount()
  })

  test('R249: グラフに Clawd が出ていなければ、演じずに理由を返す', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    await start($)
    const small = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await say($, 'push')).text).toContain('幅か高さが足りない')
    expect(await fxOf(small)).toEqual([])
    await small.unmount()
    const ui = await openPane($)
    await ui.press({ key: 'tab:tasks' })
    await clock.settle()
    expect((await say($, 'push')).text).toContain('グラフを出しているときだけ')
    await ui.unmount()
  })

  test('R249: 設定 neon がオフなら、開閉もせずに理由を返す', { options: { neon: false } }, async ($, on) => {
    const world = engine(on)
    mock.clock(on, { now: T0 })
    await start($)
    expect((await say($, 'push')).text).toContain('neon')
    expect(world.closed).toBe(0)
  })

  test('R250: 閉じていれば開き、1 秒後に演じる。Clawd が出ていなければトーストで知らせる', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    const toasts: string[] = []
    on('ui.toast', (_, e) => {
      toasts.push(JSON.stringify(e))
      return { value: undefined } as never
    })
    await start($)
    await say($, '')
    await say($, 'commit')
    const ui = await openPane($)
    await clock.settle()
    expect(await fxOf(ui)).toEqual([])
    await clock.advance(1000)
    await clock.settle()
    expect((await fxOf(ui)).map(f => f.kind)).toEqual(['commit'])
    await ui.unmount()
    await say($, '')
    await say($, 'commit')
    await clock.advance(1000)
    await clock.settle()
    expect(toasts.length).toBe(1)
  })
})

// テストのエンジンは ui.fault を起こせないので、フックが使う Revival を直に確かめる。フックは、待ってから描き直すだけ
describe('外れたグラフ', () => {
  test('R266: 外されるたびに新しい key で出し直し、間は倍にして 30 秒までにする', () => {
    const graphs = new Revival(['neon', 'graph'])
    const waits: (number | null)[] = []
    expect(graphs.keyOf('neon')).toBe('neon')
    for (let i = 0; i < 7; i += 1) {
      waits.push(graphs.fell(graphs.keyOf('neon'), i % 2 === 0 ? 'render' : 'run', T0 + i * 31_000))
      graphs.revive()
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000])
    expect([graphs.keyOf('neon'), graphs.keyOf('graph')]).toEqual(['neon#7', 'graph#7'])
  })

  test('R266: 60 秒外されなければ、間を 1 秒に戻す', () => {
    const second = (gap: number) => {
      const graphs = new Revival(['neon'])
      graphs.fell('neon', 'render', T0)
      graphs.revive()
      return graphs.fell('neon#1', 'render', T0 + gap)
    }
    expect([second(59_999), second(60_000)]).toEqual([2000, 1000])
  })

  test('R266: 待っている間の知らせ、前のグラフの知らせ、ほかの部品の知らせは数えない', () => {
    const graphs = new Revival(['neon', 'graph'])
    expect(graphs.fell('cost', 'render', T0)).toBeNull()
    expect(graphs.fell('neon', 'render', T0)).toBe(1000)
    expect(graphs.fell('neon', 'render', T0 + 10)).toBeNull()
    expect(graphs.keyOf('neon')).toBe('neon') // 待っている間は、描き直しても同じ key のまま
    graphs.revive()
    expect(graphs.fell('neon', 'render', T0 + 1000)).toBeNull()
    expect(graphs.fell('neon#1', 'render', T0 + 2000)).toBe(2000)
  })

  test('R267: 読み込めなかったグラフは出し直さない', () => {
    expect(new Revival(['neon']).fell('neon', 'load', T0)).toBeNull()
  })
})

describe('記号からドット絵へ戻す間', () => {
  test('R274・R269・R249: 帯で 3 体目が増えたらすぐ記号にし、演じるのを断る。2 体に減って 5 秒たつとドット絵に戻す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    const three = ['a1', 'a2', 'a3'].map(id => ({ ...agentInfo('running'), id }))
    world.agents = three.slice(0, 2)
    await start($)
    await clock.settle()
    const ui = await openBand($, clock, 33)
    /** 一覧を読み直す間隔（R12）だけ進める */
    const reread = async () => {
      await clock.advance(2000)
      await clock.settle()
      return (await sceneIn(ui)).isSprite
    }
    expect((await sceneIn(ui)).isSprite).toBe(true)
    world.agents = three
    expect(await reread()).toBe(false)
    expect(await $.command.run({ command: 'work', args: 'push' } as never)).toMatchObject({ text: expect.stringContaining('エージェントが 3 体以上') })
    // 実行中のまま一覧から消えたものは、すぐ外れる（R82）
    world.agents = three.slice(1)
    expect(await reread()).toBe(false)
    await clock.advance(HOLD_MS - 1)
    await clock.settle()
    expect((await sceneIn(ui)).isSprite).toBe(false)
    await clock.advance(1)
    await clock.settle()
    const back = await sceneIn(ui)
    expect([back.isSprite, back.rows]).toEqual([true, 12])
    await ui.unmount()
  })

  test('R269: 足りる状態が 5 秒続いてから戻す。途中で足りなくなったら数え直す。足りなくなったらすぐ記号にする', () => {
    const hold = new SpriteHold()
    const seen = ([[0, true], [100, false], [1000, true], [5900, true], [5950, false], [6000, true], [10_999, true], [11_000, true], [11_001, false]] as const).map(([at, fits]) => hold.look('AbovePrompt', fits, T0 + at))
    expect(seen.map(s => s.isSprite)).toEqual([true, false, false, false, false, false, false, true, false])
    expect(seen.map(s => s.wait)).toEqual([null, null, HOLD_MS, null, null, HOLD_MS, null, null, null])
  })

  test('R269: 描く場所が変わったときと、開き直したときは待たない', () => {
    const hold = new SpriteHold()
    hold.look('AbovePrompt', false, T0)
    expect(hold.look('Pane', true, T0 + 1).isSprite).toBe(true)
    hold.look('Pane', false, T0 + 2)
    hold.reset()
    expect(hold.look('Pane', true, T0 + 3).isSprite).toBe(true)
  })

  test('R269: 高さが戻っても 5 秒は記号のまま描き、5 秒たつと自分でドット絵に描き直す', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    await start($)
    const at = (bodyRows: number) => ({ ...WIDE, props: { ...WIDE.props, scroll: { offset: 0, bodyRows } } }) as const
    const low = await $.ui.mount(at(12))
    expect((await sceneIn(low)).isSprite).toBe(false)
    await low.unmount()
    const tall = await $.ui.mount(at(85))
    const seen = [(await sceneIn(tall)).isSprite]
    for (const ms of [HOLD_MS - 1, 1]) {
      await clock.advance(ms)
      await clock.settle()
      seen.push((await sceneIn(tall)).isSprite)
    }
    expect(seen).toEqual([false, false, true])
    await tall.unmount()
  })
})
