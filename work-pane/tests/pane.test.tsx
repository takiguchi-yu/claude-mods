// フックを通した振る舞いのテスト。名前の R 番号は .scratch/work-pane/spec.md を指す。
import { describe, expect, mock, test as rawTest } from 'claude-code/testing'
import type { AgentInfo, On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { GROW_MS } from '../hooks/grow'
import { cellsOf } from '../hooks/model'
import type { Scene, SceneEdge, SceneNode } from '../hooks/scene'
import { agentInfo, bytes, decode, engine, PANE, ROOT, swaps, WORK } from './engine'
import type { World } from './engine'

/** このファイルは、ネオンの演出を切った今の表示・動きを確かめる（R160）。演出は neon.test.tsx が見る */
const test = (name: string, body: Parameters<typeof rawTest>[1]) => rawTest(name, { options: { neon: false } }, body as never)

async function start($: Engine) {
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
}

type Tab = 'tasks' | 'agents' | 'diff'

/** 欄を切り替えるボタンを押して、その欄を出しておく（R85・R86）。選んだ欄は $.state に残る */
async function show($: Engine, tab: Tab) {
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: `tab:${tab}` })
  await ui.unmount()
}

/** ペインの Text を集める。tab を渡したら、先にその欄に切り替える */
async function texts($: Engine, tab?: Tab): Promise<string[]> {
  if (tab !== undefined) await show($, tab)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const all = await ui.findAll({ type: 'Text' })
  await ui.unmount()
  return all.map(t => t.text)
}

/** エージェントの欄を木に切り替えておく（R61）。既定はグラフ（R62）なので、木を確かめるテストは先にこれを呼ぶ */
async function treeView($: Engine) {
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'view:tree' })
  await ui.unmount()
}

type Clock = ReturnType<typeof mock.clock>

/** 入力欄の上の帯を描かせ、席の移動が落ち着いてからの文字を返す。何も描かなければ空 */
async function band($: Engine, clock: Clock, at: { columns: number; isFullscreen?: boolean; maxRows?: number; hasSurvey?: boolean; press?: string }): Promise<string[]> {
  const site = {
    plugin: 'work-pane',
    component: 'AbovePrompt',
    requestId: 'band',
    surface: 'terminal',
    viewport: { columns: at.columns, rows: 79, isFullscreen: at.isFullscreen ?? true },
    props: {
      hasSurvey: at.hasSurvey ?? false,
      isCollapsed: false,
      isWorking: false,
      maxRows: at.maxRows ?? 33,
      bodyColumns: at.columns - 5,
      scroll: { offset: 0, bodyRows: 33 },
      view: {},
    },
  } as const
  const ui = await $.ui.mount(site as never)
  await clock.settle()
  if (at.press !== undefined) await ui.press({ key: at.press })
  const all = await ui.findAll({ type: 'Text' })
  await ui.unmount()
  return all.map(t => t.text)
}

/** 右のペインを、会話の幅 conversation・中身の幅 body で描かせる */
async function dock($: Engine, clock: Clock, conversation: number, body: number) {
  const ui = await $.ui.mount({
    ...PANE,
    surface: 'terminal',
    viewport: { columns: conversation, rows: 79, isFullscreen: true },
    props: { ...PANE.props, bodyColumns: body },
  })
  await clock.settle()
  await ui.unmount()
}

describe('出す場所', () => {
  test('R151: 全画面で 160 桁未満なら帯、160 桁以上ならペイン（T1・T2）', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    await start($)
    expect((await band($, clock, { columns: 159 })).join()).toContain('エージェント')
    expect(world.opened).toBe(0)
    expect(await band($, clock, { columns: 160 })).toEqual([])
    expect(world.opened).toBe(1)
  })

  test('R151: 全画面でない端末は、狭くてもペイン（T3）', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    await start($)
    expect(await band($, clock, { columns: 120, isFullscreen: false })).toEqual([])
    expect(world.opened).toBe(1)
  })

  test('R152: 右のペインで会話が 160 桁未満に縮んでも、全幅が広ければ移らない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    await start($)
    await band($, clock, { columns: 200 })
    await dock($, clock, 118, 81) // 全幅 200
    expect(await band($, clock, { columns: 118 })).toEqual([])
    expect([world.opened, world.closed]).toEqual([1, 0])
  })

  test('R152: 右にいる間は、足し戻した全幅が境目より 4 桁狭くなるまで移らない（境目で往復しない）', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    await start($)
    await band($, clock, { columns: 160 })
    await dock($, clock, 98, 60) // 足し戻すと 159
    await dock($, clock, 95, 60) // 156
    expect(world.closed).toBe(0)
    await dock($, clock, 94, 60) // 155
    expect(world.closed).toBe(1)
  })

  test('R268: 一気に狭まって入力欄の上へ動いたペインからも、帯へ移る。全画面でない端末では移らない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    await start($)
    await band($, clock, { columns: 215 })
    const inline = async (isFullscreen: boolean) => {
      const ui = await $.ui.mount({ ...PANE, surface: 'terminal', viewport: { columns: 108, rows: 81, isFullscreen }, props: { ...PANE.props, placement: 'inline', bodyColumns: 102 } } as never)
      await clock.settle()
      await ui.unmount()
      return world.closed
    }
    expect([await inline(false), await inline(true)]).toEqual([0, 1])
    expect((await band($, clock, { columns: 108 })).join()).toContain('エージェント')
  })

  test('R153・R154: 帯のボタンで欄を切り替えられる', async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    await start($)
    await band($, clock, { columns: 139 })
    expect(await band($, clock, { columns: 139, press: 'tab:tasks' })).toContain('タスク一覧なし')
  })

  test('R2・R153: 狭くなったら帯へ、広がったら右へ移り、読み取りは続く。帯でも /work で閉じる', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    await start($)
    await band($, clock, { columns: 282 })
    await dock($, clock, 77, 61) // 全幅 139
    expect(world.closed).toBe(1)
    expect((await band($, clock, { columns: 139 })).join()).toContain('エージェント')
    const lists = world.agentLists
    await clock.advance(4000)
    expect(world.agentLists).toBeGreaterThan(lists)
    expect(await band($, clock, { columns: 282 })).toEqual([])
    expect(world.opened).toBe(2)
    await dock($, clock, 77, 61)
    await $.command.run(WORK)
    expect(await band($, clock, { columns: 139 })).toEqual([])
  })

  test('R154: 帯では状況の欄を出さず、費用をボタンの行に置く', async ($, on) => {
    const world = engine(on)
    world.usage = { cost: { usd: 4.12 }, context: { window: 200000 } }
    const clock = mock.clock(on)
    await start($)
    await band($, clock, { columns: 139 }) // 使用量は最初の描画のあとに読み終わる
    const shown = await band($, clock, { columns: 139 })
    expect(shown).not.toContain('状況')
    expect(shown).toContain('$4.12')
  })

  test('R155: 帯が 20 行未満なら 1 行にする', async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    await start($)
    expect(await band($, clock, { columns: 139, maxRows: 19 })).toHaveLength(1)
    expect((await band($, clock, { columns: 139, maxRows: 20 })).length).toBeGreaterThan(1)
  })

  test('R156: /work で閉じたら、幅が変わっても出さない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    await start($)
    await band($, clock, { columns: 282 })
    await $.command.run(WORK)
    expect(await band($, clock, { columns: 139 })).toEqual([])
    expect(await band($, clock, { columns: 282 })).toEqual([])
    expect(world.opened).toBe(1)
  })

  test('R157: アンケートが出ている間は帯に出さない', async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    await start($)
    await band($, clock, { columns: 139 })
    expect(await band($, clock, { columns: 139, hasSurvey: true })).toEqual([])
  })

  test('R158: 閉じるのに失敗したら、次の読み取りでもう一度移す', async ($, on) => {
    const world = engine(on)
    world.isCloseBroken = true
    const clock = mock.clock(on)
    await start($)
    await band($, clock, { columns: 282 })
    await dock($, clock, 77, 61)
    expect(world.closed).toBe(0)
    world.isCloseBroken = false
    await clock.advance(2000)
    await clock.settle()
    expect(world.closed).toBe(1)
    expect((await band($, clock, { columns: 139 })).join()).toContain('エージェント')
  })
})

describe('ペインの開閉', () => {
  test('R1: セッションが始まったら、最初の描画でペインを開く', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    await start($)
    await band($, clock, { columns: 282 })
    expect(world.opened).toBe(1)
  })

  test('R2: /work で開いていれば閉じ、閉じていれば開く', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    await start($)
    await band($, clock, { columns: 282 })
    await $.command.run(WORK)
    expect(world.closed).toBe(1)
    await $.command.run(WORK)
    await clock.settle()
    expect(world.opened).toBe(2)
  })

  test('R3: 閉じている間は一覧も差分も取りに行かないが、タスクは記録する', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    on('tool.call', () => ({ result: { task: { id: '1', subject: 'A' } } }))
    await start($)
    await $.command.run(WORK)
    const [lists, diffs] = [world.agentLists, world.diffs.length]
    await clock.advance(10_000)
    await $.tool.call({ tool: 'TaskCreate', subject: 'A', description: 'a' })
    await $.tool.call({ tool: 'Bash', command: 'ls' })
    await clock.settle()
    expect([world.agentLists, world.diffs.length]).toEqual([lists, diffs])
    expect(await texts($, 'tasks')).toContain('○ A')
  })
})

describe('タスクの表示', () => {
  test('R4・R5・R9: 作られ更新されたタスクを、全件 ID 順に印を付けて出す', async ($, on) => {
    engine(on)
    mock.clock(on)
    let next = 0
    on('tool.call', (_, e) => {
      if (e.tool === 'TaskCreate') {
        next += 1
        return { result: { task: { id: String(next), subject: e.subject } } }
      }
      return { result: { success: true, taskId: '1', updatedFields: ['status'] } }
    })
    await start($)
    await $.tool.call({ tool: 'TaskCreate', subject: 'A', description: '' })
    await $.tool.call({ tool: 'TaskCreate', subject: 'B', description: '' })
    await $.tool.call({ tool: 'TaskCreate', subject: 'C', description: '' })
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'in_progress' })
    const shown = await texts($, 'tasks')
    expect(shown).toContain(' A') // 作業中: 先頭はスピナー（R23）
    expect(shown).toContain('○ B') // 未着手は全部
    expect(shown).toContain('○ C')
    expect(shown).toContain('0/3') // 済/全（R22）
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Client', key: 'task:1' })).toBeDefined()
    await ui.unmount()
  })

  test('R8: 失敗した Task の呼び出しは記録を変えない', async ($, on) => {
    engine(on)
    mock.clock(on)
    on('tool.call', (_, e) => {
      if (e.tool === 'TaskCreate') return { deny: 'no' }
      return { result: { success: false, taskId: '1', updatedFields: [] } }
    })
    await start($)
    await $.tool.call({ tool: 'TaskCreate', subject: 'A', description: '' })
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'in_progress' })
    expect(await texts($, 'tasks')).toContain('タスク一覧なし')
  })

  test('R10: タスクが無ければ「タスク一覧なし」', async ($, on) => {
    engine(on)
    mock.clock(on)
    await start($)
    expect(await texts($, 'tasks')).toContain('タスク一覧なし')
  })
})

describe('エージェントの表示', () => {
  test('R11・R12: 2 秒ごとに一覧を読み、直近のツール付きの木を出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    on('tool.call', () => ({ result: {} }))
    await start($)
    await clock.settle()
    const first = world.agentLists
    world.agents = [agentInfo('running')]
    await $.tool.call({ tool: 'Read', file_path: '/repo/vcs.ts', agentId: 'a1' })
    await clock.advance(2000)
    expect(world.agentLists).toBe(first + 1)
    await treeView($)
    const shown = await texts($)
    // R44: 動いているサブエージェントは 2 行。直近のツールは 2 行目
    expect(shown).toContain(' Explore 調査')
    expect(shown.some(t => t.includes('⚒1  Read  vcs.ts'))).toBe(true)
  })

  // R14 の「人の依頼のあとのターンで外す」流れはテスト不能（R65 と同じ理由）。外す対象の計算は model.test.ts の R14 で確かめる
  test('R13・R78: 終わったものに ✓ を付け、人の依頼でないもので始まった main のターンでは外さない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    world.agents = [agentInfo('completed')]
    await start($)
    await clock.settle()
    await treeView($)
    let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /^✓ Explore 調査$/, in: 'done:a1' }))?.text).toBe('✓ Explore 調査')
    await ui.unmount()
    await $.turn.start({ text: '', turnId: 't2' }) // サブエージェントの報告などで始まったターン
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /^✓ Explore 調査$/, in: 'done:a1' }))?.text).toBe('✓ Explore 調査')
    await ui.unmount()
  })

  test('R82: 終わったサブエージェントが一覧から消えても、木と地図に ✓ とそのファイルを出し続ける', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    on('tool.call', () => ({ result: {} }))
    world.agents = [agentInfo('running')]
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'Read', file_path: '/repo/herdr.ts', agentId: 'a1' })
    world.agents = [agentInfo('completed')]
    await clock.advance(2000)
    world.agents = [] // エンジンがバックグラウンドのサブエージェントを一覧から外した
    await clock.advance(4000)
    await treeView($)
    let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /^✓ Explore 調査$/, in: 'done:a1' }))?.text).toBe('✓ Explore 調査')
    await ui.unmount()
    ui = await mapView($, 90)
    expect(await edgeOn(ui, 'e:a1:/repo/herdr.ts')).toBeDefined()
    await ui.unmount()
  })

  test('R82: 一覧から消えて残しているものは、mod を読み直しても出し続ける', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.agents = []
    const kept = { id: 'a1', type: 'Explore', description: '調査', status: 'completed', startTime: 0, tokenCount: 0 }
    // 前の読み込みで置いた記録は、最初の 1 回だけ返す。それ以後は、この読み込みで書いた値を読む
    let isFirst = true
    on('state.get', (_, e, next) => {
      if (e.key !== 'agents' || !isFirst) return next(e)
      isFirst = false
      return { value: { value: { shape: 'agents-2', value: [kept] }, version: 1 } }
    })
    await start($)
    await clock.advance(2000)
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /^✓ Explore 調査$/, in: 'done:a1' }))?.text).toBe('✓ Explore 調査')
    await ui.unmount()
  })

  test('R83: 動いていたサブエージェントが一覧から消えたら、木から外す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.agents = [agentInfo('running')]
    await start($)
    await clock.settle()
    world.agents = []
    await clock.advance(2000)
    expect((await texts($)).some(t => t.includes('Explore 調査'))).toBe(false)
  })

  test('R15: 一覧が読めなければ前回の木を出し続ける', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.agents = [agentInfo('running')]
    await start($)
    await clock.settle()
    world.agents = new Error('boom')
    await clock.advance(2000)
    await treeView($)
    expect((await texts($)).some(t => t.includes('Explore 調査'))).toBe(true)
  })
})

describe('差分の表示', () => {
  test('R16: 書き込むツールの後とターンの終わりに差分を取り直す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    on('tool.call', () => ({ result: {} }))
    on('turn.complete', () => ({ text: '' }))
    await start($)
    await clock.settle()
    const before = world.diffs.length
    await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
    await clock.settle()
    expect(world.diffs.length).toBe(before)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' })
    await clock.settle()
    expect(world.diffs.length).toBe(before + 1)
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
    await clock.settle()
    expect(world.diffs.length).toBe(before + 2)
  })

  test('R17: ボタンで vs HEAD と vs main（既定のブランチ）を切り替える', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    await start($)
    await clock.settle()
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'tab:diff' })
    await ui.press({ key: 'base' })
    await clock.settle()
    expect(world.diffs.at(-1)?.base).toBe('default')
    expect((await ui.find({ type: 'Button', key: 'base' }))?.text).toBe('vs main')
    await ui.unmount()
  })

  test('R18: 変更のあるファイルを +/- 付きで出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.diff = {
      base: 'HEAD',
      files: [
        { path: 'src/a.ts', renamedFrom: null, added: 12, removed: 3, isBinary: false, isUntracked: false },
        { path: 'test/a.test.ts', renamedFrom: null, added: 30, removed: 0, isBinary: false, isUntracked: true },
      ],
    }
    await start($)
    await clock.settle()
    const shown = await texts($, 'diff')
    expect(shown).toContain('▸ test/a.test.ts 新規') // 変更行の多いものが先。中身を出しているファイルに ▸（R93）
    expect(shown).toContain('+30 -0 ▰▰▰▰▰')
    expect(shown).toContain('  src/a.ts')
    expect(shown).toContain('+12 -3 ▰▰▰▰▰')
    // カードのボタンは中身の幅に縮むので、行数が右端にそろうよう空白で埋める（内側 56 からボタンの 1 桁を引いた 55 桁）
    for (const [left, right] of [
      ['▸ test/a.test.ts 新規', '+30 -0 ▰▰▰▰▰'],
      ['  src/a.ts', '+12 -3 ▰▰▰▰▰'],
    ] as const) {
      const row = shown.slice(shown.indexOf(left))
      const gap = row[row.indexOf(right) - 1] ?? '' // 行数のすぐ左の空白
      expect(/^ +$/.test(gap)).toBe(true)
      expect(cellsOf(left) + gap.length + cellsOf(right)).toBe(55)
    }
  })

  test('R19: Git でなければ理由を出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.copy = null
    await start($)
    await clock.settle()
    expect(await texts($, 'diff')).toContain('差分なし（Git の作業コピーではない）')
  })

  test('R19: unknown が返れば理由を出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.diff = { unknown: 'timed out' }
    await start($)
    await clock.settle()
    expect(await texts($, 'diff')).toContain('差分なし（timed out）')
  })

  test('R20: 変更が 0 件なら「変更なし」', async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    await start($)
    await clock.settle()
    expect(await texts($, 'diff')).toContain('変更なし')
  })
})

describe('再読み込み', () => {
  test('R21: 前の読み込みで置いたタスクと比較の基準を引き継ぐ', async ($, on) => {
    engine(on)
    mock.clock(on)
    on('state.get', (_, e, next) => {
      if (e.key === 'tasks') return { value: { value: { shape: 'tasks-1', value: [{ id: '1', subject: 'A', status: 'in_progress' }] }, version: 1 } }
      if (e.key === 'base') return { value: { value: { shape: 'base-1', value: 'default' }, version: 1 } }
      return next(e)
    })
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'tab:tasks' })
    expect(await ui.find({ type: 'Client', key: 'task:1' })).toBeDefined()
    await ui.press({ key: 'tab:diff' })
    expect((await ui.find({ type: 'Button', key: 'base' }))?.text).toBe('vs main')
    await ui.unmount()
  })
})

describe('見た目と動き', () => {
  /** タスクを作って、1 件目を作業中にする */
  async function withTasks($: Engine, on: On, count = 2) {
    let next = 0
    on('tool.call', (_, e) => {
      if (e.tool === 'TaskCreate') {
        next += 1
        return { result: { task: { id: String(next), subject: e.subject } } }
      }
      return { result: { success: true, taskId: '1', updatedFields: ['status'] } }
    })
    await start($)
    for (let i = 0; i < count; i += 1) await $.tool.call({ tool: 'TaskCreate', subject: `T${i + 1}`, description: '' })
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'in_progress' })
  }

  test('R22・R33: 状況の欄と選んだ欄を角丸の枠で囲み、見出しの右に費用・済/全・N 体・基準のボタンを置く', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.agents = [agentInfo('running')]
    await withTasks($, on)
    await clock.settle()
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const cards = (await ui.findAll({ type: 'Box' })).filter(b => b.props.borderStyle === 'round')
    expect(cards).toHaveLength(2)
    expect(cards.every(b => b.props.borderColor === 'subtle')).toBe(true)
    expect(await ui.find({ type: 'Text', text: /^ 1 体$/ })).toBeDefined()
    expect((await ui.find({ type: 'Button', key: 'view:map' }))?.text).toBe('グラフ') // R60
    await ui.press({ key: 'tab:tasks' })
    expect((await ui.find({ type: 'Text', text: /^0\/2$/ }))?.props.dimColor).toBe(true)
    await ui.press({ key: 'tab:diff' })
    expect((await ui.find({ type: 'Button', key: 'base' }))?.text).toBe('vs HEAD')
    await ui.unmount()
  })

  test('R23: 作業中と動いているエージェントはスピナー、未着手は ○、main は ●、失敗は ✕', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.agents = [agentInfo('running'), { ...agentInfo('failed'), id: 'a2' }]
    await withTasks($, on)
    await clock.settle()
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Client', key: 'agent:a1' })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^●$/ }))?.props.color).toBe('claude')
    expect((await ui.find({ type: 'Text', text: /^✕$/, in: 'done:a2' }))?.props.color).toBe('error')
    await ui.press({ key: 'tab:tasks' })
    expect(await ui.find({ type: 'Client', key: 'task:1' })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^○$/ }))?.props.color).toBe('subtle')
    await $.tool.call({ tool: 'TaskUpdate', taskId: '2', status: 'completed' })
    expect((await ui.find({ type: 'Text', text: /^✓$/ }))?.props.color).toBe('success') // R9: 完了は ✓ と控えめな件名
    expect((await ui.find({ type: 'Text', text: /^ T2$/ }))?.props.dimColor).toBe(true)
    await ui.unmount()
  })

  test('R24: 差分の行数を diffAdded・diffRemoved の色で出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.diff = { base: 'HEAD', files: [{ path: 'a.ts', renamedFrom: null, added: 3, removed: 2, isBinary: false, isUntracked: false }] }
    await start($)
    await clock.settle()
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'tab:diff' })
    expect((await ui.find({ type: 'Text', text: /^\+3$/ }))?.props.color).toBe('diffAdded')
    expect((await ui.find({ type: 'Text', text: /^-2$/ }))?.props.color).toBe('diffRemoved')
    expect((await ui.find({ type: 'Text', text: /^▰▰▰$/ }))?.props.color).toBe('diffAdded')
    await ui.unmount()
  })

  test('R25・R29: 進捗バーは完了数が変わると 0.3 秒かけて伸びる', async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    await withTasks($, on)
    await show($, 'tasks')
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /^\d+%$/, in: 'progress' }))?.text).toBe('0%')
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'completed' })
    await clock.settle()
    await ui.advance(90)
    const mid = Number((await ui.find({ type: 'Text', text: /^\d+%$/, in: 'progress' }))?.text.replace('%', ''))
    expect(mid > 0 && mid < 50).toBe(true)
    await ui.advance(300)
    expect((await ui.find({ type: 'Text', text: /^\d+%$/, in: 'progress' }))?.text).toBe('50%')
    await ui.unmount()
  })

  test('R26: スピナーは 0.1 秒ごとにコマを進める', async ($, on) => {
    engine(on)
    mock.clock(on)
    await withTasks($, on)
    await show($, 'tasks')
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', in: 'task:1' }))?.text).toBe('⠋')
    await ui.advance(100)
    expect((await ui.find({ type: 'Text', in: 'task:1' }))?.text).toBe('⠙')
    await ui.advance(200)
    expect((await ui.find({ type: 'Text', in: 'task:1' }))?.text).toBe('⠸')
    await ui.unmount()
  })

  test('R27・R28: 終わったのを見つけたエージェントの行を 1.5 秒強調し、そのあと控えめに戻す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.agents = [agentInfo('running')]
    await start($)
    await clock.settle()
    world.agents = [agentInfo('completed')]
    await clock.advance(2000)
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const lit = await ui.find({ type: 'Text', text: /^Explore 調査$/, in: 'done:a1' })
    expect([lit?.props.bold, lit?.props.color]).toEqual([true, 'success'])
    await ui.advance(1500)
    expect((await ui.find({ type: 'Text', text: /^Explore 調査$/, in: 'done:a1' }))?.props.dimColor).toBe(true)
    await ui.unmount()
  })

  test('R27: ペインを開いた時点で終わっていたエージェントは強調しない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.agents = [agentInfo('completed')]
    await start($)
    await clock.advance(2000)
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /^Explore 調査$/, in: 'done:a1' }))?.props.dimColor).toBe(true)
    await ui.unmount()
  })

  test('R30: 動きを減らす設定では、スピナーを止め、強調しない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.agents = [agentInfo('running')]
    await withTasks($, on)
    await clock.settle()
    world.agents = [agentInfo('completed')]
    await clock.advance(2000)
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.setMotionReduced(true)
    expect((await ui.find({ type: 'Text', text: /^Explore 調査$/, in: 'done:a1' }))?.props.dimColor).toBe(true)
    await ui.press({ key: 'tab:tasks' })
    expect((await ui.find({ type: 'Text', in: 'task:1' }))?.text).toBe('⠹')
    await ui.advance(300)
    expect((await ui.find({ type: 'Text', in: 'task:1' }))?.text).toBe('⠹')
    await ui.unmount()
  })

  test('R31: Client の無い画面では止まった印と標準の Progress で出す', async ($, on) => {
    engine(on)
    mock.clock(on)
    await withTasks($, on)
    const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
    await ui.press({ key: 'tab:tasks' })
    expect(await ui.find({ type: 'Client' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /^⠹$/ })).toBeDefined()
    // vscode は Progress をラベルの Text と塗りの Box に展開して描く
    expect(await ui.find({ type: 'Text', text: /^完了 0\/2$/ })).toBeDefined()
    await ui.unmount()
  })

  test('R32: 動くものが無ければ、スピナーの Client を描かない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.agents = [agentInfo('completed')]
    await start($)
    await clock.settle()
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const clients = await ui.findAll({ type: 'Client' })
    expect(clients.map(c => c.key)).toEqual(['done:a1'])
    await ui.unmount()
  })
  test('R22: 全角の長い件名は、カードの内側の幅に … で収める', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.agents = [{ ...agentInfo('running'), description: 'とても長い説明の付いたサブエージェントの仕事' }]
    await start($)
    await clock.settle()
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 30 }, surface: 'terminal' })
    const row = await ui.find({ type: 'Text', text: /^ Explore とても/ })
    expect(row?.text.endsWith('…')).toBe(true)
    expect(cellsOf(row?.text ?? '') <= 30 - 4 - 2 - 1).toBe(true) // 内側 26 から └ と印の分を引いた幅に、先頭の空白 1 を足した範囲
    await ui.unmount()
  })
})

describe('欄の切り替え', () => {
  test('R85・R87: 状況の下に 3 つの欄のボタンを並べ、記録が無ければエージェントの欄を強調して出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.agents = [agentInfo('running')]
    world.diff = { base: 'HEAD', files: [{ path: 'a.ts', renamedFrom: null, added: 1, removed: 0, isBinary: false, isUntracked: false }] }
    await start($)
    await clock.settle()
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const tabs = await Promise.all(['tasks', 'agents', 'diff'].map(id => ui.find({ type: 'Button', key: `tab:${id}` })))
    expect(tabs.map(b => b?.text)).toEqual(['タスク', 'エージェント 1 体', '差分 1 件']) // タスクが無いときは件数を出さない
    expect(tabs.map(b => b?.props.hotkey)).toEqual(['t', 'a', 'd'])
    expect(tabs.map(b => b?.props.variant ?? null)).toEqual([null, 'primary', null])
    expect(tabs.map(b => b?.props.dimColor ?? null)).toEqual([true, null, true])
    expect(await ui.find({ type: 'Text', text: /^エージェント$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^差分$/ })).toBeUndefined() // 選んでいない欄は出さない
    await ui.unmount()
  })

  test('R86: 押した欄を出し、どれを出しているかを記録する（描き直しても同じ欄）', async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    await start($)
    await clock.settle()
    let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'tab:diff' })
    expect((await ui.find({ type: 'Button', key: 'tab:diff' }))?.props.variant).toBe('primary')
    await ui.unmount()
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Button', key: 'base' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^エージェント$/ })).toBeUndefined()
    await ui.unmount()
  })

  test('R88: 欄を出していない間も一覧は読み続けるが、差分の中身は差分の欄を出している間だけ取る', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    on('tool.call', () => ({ result: {} }))
    world.diff = { base: 'HEAD', files: [{ path: 'a.ts', renamedFrom: null, added: 1, removed: 0, isBinary: false, isUntracked: false }] }
    world.patches['a.ts'] = '@@ -1 +1 @@\n-a\n+b'
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' })
    await clock.settle()
    expect(world.diffs.length > 0).toBe(true)
    expect(world.diffs.every(d => d.isStatOnly === true)).toBe(true)
    await show($, 'diff')
    await clock.settle()
    expect(world.diffs.at(-1)).toEqual({ base: 'head', paths: ['a.ts'], isStatOnly: false })
  })

  test('R89: 選んだ欄の中身を、スクロールできる部分（1 つだけ）に置く', async ($, on) => {
    engine(on)
    mock.clock(on)
    let next = 0
    on('tool.call', (_, e) => {
      next += 1
      return { result: { task: { id: String(next), subject: e.tool === 'TaskCreate' ? e.subject : '' } } }
    })
    await start($)
    await $.tool.call({ tool: 'TaskCreate', subject: 'A', description: '' })
    await $.tool.call({ tool: 'TaskCreate', subject: 'B', description: '' })
    await show($, 'tasks')
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const scrolls = (await ui.findAll({ type: 'Box' })).filter(b => b.props.overflowY === 'scroll')
    expect(scrolls).toHaveLength(1)
    expect(scrolls[0]?.text.includes('○ B')).toBe(true)
    expect(scrolls[0]?.text.includes('%')).toBe(false) // 進捗バーはスクロールさせない
    await ui.unmount()
  })

  test('R90: 編集・タスクの更新・エージェントの起動があっても、出している欄を変えない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    on('tool.call', (_, e) => ({ result: e.tool === 'TaskCreate' ? { task: { id: '1', subject: 'A' } } : {} }))
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'TaskCreate', subject: 'A', description: '' })
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' })
    world.agents = [agentInfo('running')]
    await clock.advance(2000)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Button', key: 'tab:agents' }))?.props.variant).toBe('primary')
    await ui.unmount()
  })

  test('R91: m はエージェントの欄、b は差分の欄を出している間だけ置く', async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    await start($)
    await clock.settle()
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect([await ui.find({ type: 'Button', key: 'view:map' }), await ui.find({ type: 'Button', key: 'base' })].map(b => b?.props.hotkey)).toEqual(['m', undefined])
    await ui.press({ key: 'tab:diff' })
    expect([await ui.find({ type: 'Button', key: 'view:map' }), await ui.find({ type: 'Button', key: 'base' })].map(b => b?.props.hotkey)).toEqual([undefined, 'b'])
    await ui.unmount()
  })
})

describe('差分の中身', () => {
  const file = (path: string, added: number, extra: Record<string, unknown> = {}) => ({ path, renamedFrom: null, added, removed: 0, isBinary: false, isUntracked: false, ...extra })
  /** 差分の欄を出し、2 ファイル（big.ts が変更行の多い方）の中身を置く */
  async function withDiff($: Engine, on: On) {
    const world = engine(on)
    const clock = mock.clock(on)
    on('tool.call', () => ({ result: {} }))
    world.diff = { base: 'HEAD', files: [file('big.ts', 9), file('src/small.ts', 1)] }
    world.patches['big.ts'] = '@@ -1,1 +1,2 @@\n a\n+big'
    world.patches['src/small.ts'] = '@@ -3 +3 @@\n-x\n+small'
    await start($)
    await clock.settle()
    await show($, 'diff')
    await clock.settle()
    return { world, clock }
  }
  const codeOf = async ($: Engine) => {
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const code = await ui.find({ type: 'Code' })
    const marks = (await ui.findAll({ type: 'Text', text: /^▸ \S/ })).map(t => t.text) // 行全体の Text（印だけの Text は除く）
    await ui.unmount()
    return { code: code?.props as { source?: string; format?: string; path?: string; wrap?: string } | undefined, marks }
  }

  test('R92・R93: 一覧の下に、変更行の最も多いファイルの中身を色付きの差分で出し、その行に ▸ を付ける', async ($, on) => {
    await withDiff($, on)
    const { code, marks } = await codeOf($)
    expect(code).toEqual({ source: '@@ -1,1 +1,2 @@\n a\n+big', format: 'diff', path: 'big.ts', wrap: 'truncate-end' })
    expect(marks).toEqual(['▸ big.ts'])
  })

  test('R93: 追従の間は、直近に編集したファイル（リポジトリの根からの相対パス）の中身を出す（S1）', async ($, on) => {
    const { clock } = await withDiff($, on)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/src/small.ts', old_string: 'x', new_string: 'small' })
    await clock.settle()
    const { code, marks } = await codeOf($)
    expect([code?.path, code?.source]).toEqual(['src/small.ts', '@@ -3 +3 @@\n-x\n+small'])
    expect(marks).toEqual(['▸ src/small.ts'])
  })

  test('R94: ファイルの行を押すと固定し、（固定）を付け、そのあとの編集では替えない（S2・S5）', async ($, on) => {
    const { clock } = await withDiff($, on)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'file:src/small.ts' })
    await clock.settle()
    expect((await ui.find({ type: 'Code' }))?.props.path).toBe('src/small.ts')
    expect(await ui.find({ type: 'Text', text: /^（固定）$/ })).toBeDefined()
    await $.tool.call({ tool: 'Write', file_path: '/repo/big.ts', content: 'x' })
    await clock.settle()
    expect((await ui.find({ type: 'Code' }))?.props.path).toBe('src/small.ts')
    await ui.unmount()
  })

  test('R96: 固定したファイルが一覧から消えたら、追従に戻す（S9）', async ($, on) => {
    const { world, clock } = await withDiff($, on)
    let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'file:src/small.ts' })
    await ui.unmount()
    world.diff = { base: 'HEAD', files: [file('big.ts', 9)] }
    await $.tool.call({ tool: 'Bash', command: 'git checkout src/small.ts' })
    await clock.settle()
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Code' }))?.props.path).toBe('big.ts')
    expect(await ui.find({ type: 'Text', text: /^（固定）$/ })).toBeUndefined()
    await ui.unmount()
  })

  test('R97: 中身の無いファイル・バイナリは、中身の場所に理由を出す', async ($, on) => {
    const { world, clock } = await withDiff($, on)
    delete world.patches['big.ts']
    await $.tool.call({ tool: 'Bash', command: 'touch' })
    await clock.settle()
    expect(await texts($)).toContain('中身を出せません（中身が無い）')
    world.diff = { base: 'HEAD', files: [file('logo.png', 0, { isBinary: true })] }
    await $.tool.call({ tool: 'Bash', command: 'touch' })
    await clock.settle()
    expect(await texts($)).toContain('中身を出せません（バイナリ）')
  })

  test('R98: 最後のまとまりが途中で切れていたら、閉じたまとまりまでを出して「… 以降は省略」を付ける', async ($, on) => {
    const { world, clock } = await withDiff($, on)
    world.patches['big.ts'] = '@@ -1 +1 @@\n-a\n+b\n@@ -9,3 +9,3 @@\n x\n-y'
    await $.tool.call({ tool: 'Bash', command: 'touch' })
    await clock.settle()
    const { code } = await codeOf($)
    expect(code?.source).toBe('@@ -1 +1 @@\n-a\n+b')
    expect(await texts($)).toContain('… 以降は省略')
  })

  test('R18: 中身を出しているファイルが上位 8 件に入らなければ、9 行目に足す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    on('tool.call', () => ({ result: {} }))
    world.diff = { base: 'HEAD', files: [...Array.from({ length: 9 }, (_, i) => file(`f${i}.ts`, 10 + i)), file('tiny.ts', 1)] }
    world.patches['tiny.ts'] = '@@ -1 +1 @@\n-a\n+b'
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'Edit', file_path: '/repo/tiny.ts', old_string: 'a', new_string: 'b' })
    await clock.settle()
    const shown = await texts($, 'diff')
    expect(shown).toContain('▸ tiny.ts')
    expect(shown).toContain('… 他 1 件')
  })
})

// ---- 状況・サブエージェントの 2 行目・サブセッション（R33〜R59）。値はすべて架空 ----

/** 時計の起点 */
const T0 = Date.parse('2026-01-01T00:10:00.000Z')
const LOG = `${ROOT}/-repo/self-0001.jsonl`
const said = (id: string, text: string, at: number) =>
  JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), message: { id, content: [{ type: 'text', text }] } })
const herdrList = (agents: [string, string, string, string?, string?][]) => ({
  exitCode: 0,
  stdout: JSON.stringify({
    result: {
      agents: agents.map(([session, tab, status, title, cwd]) => ({
        pane_id: `pane-${session}`,
        agent_session: { value: session },
        cwd: cwd ?? '/repo',
        tab_id: tab,
        agent_status: status,
        terminal_title_stripped: title ?? `題 ${session}`,
      })),
    },
  }),
})

/** サブセッション s-0002 のログの置き場（ROOT の -repo の下） */
const PEER_LOG = `${ROOT}/-repo/s-0002.jsonl`
/** このセッションと、同じタブのサブセッション s-0002 を herdr の一覧に置く */
function withPeer(world: ReturnType<typeof engine>, status = 'working') {
  world.dirs[ROOT] = [{ name: '-repo', kind: 'dir' }]
  world.herdr = herdrList([
    ['self-0001', 'tA', 'working'],
    ['s-0002', 'tA', status],
  ])
}

describe('状況', () => {
  test('R33: このセッションの状態と直近の一文は出さず、返事待ちのサブセッションが無ければ見出しだけにする', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.info = { transcriptPath: LOG, state: { status: 'busy' } }
    world.files[LOG] = `${said('m1', 'テストを流します', T0)}\n`
    await start($)
    await clock.settle()
    const shown = await texts($)
    expect(shown.some(t => /稼働中|入力待ち|質問待ち/.test(t))).toBe(false)
    expect(shown).not.toContain('テストを流します')
    expect(shown.some(t => t.includes('返事待ち'))).toBe(false)
  })

  test('R33・R38: 見出しの右に費用だけを出し、コンテキストの使用率は出さない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.usage = { cost: { usd: 4.125 }, context: { window: 200000, percent: 37.6 } }
    await start($)
    await clock.settle()
    const shown = await texts($)
    expect(shown).toContain('$4.13')
    expect(shown.some(t => t.includes('38%'))).toBe(false)
  })

  test('R39: 使用量が取れなければ — で出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.usage = new Error('取れない')
    await start($)
    await clock.settle()
    expect(await texts($)).toContain('—')
  })

  test('R40: サブセッションのログの末尾 1 MiB の始まりが文字の途中に当たっても、ずらして読み直す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.isStrict = true
    withPeer(world)
    const tail = `${said('m1', '長いログの最後', T0)}\n`
    // 読み始め（大きさ - 1 MiB）が「あ」の 2 バイト目に当たるよう、先頭の詰め物を選ぶ
    const body = (pad: number) => `${' '.repeat(pad)}{"x":"${'あ'.repeat(400_000)}"}\n${tail}`
    const lands = (pad: number) => {
      const start = bytes(body(pad)).length - (1 << 20)
      return (start - (pad + 6)) % 3 === 1
    }
    const all = bytes(body([0, 1, 2].find(lands) ?? 0))
    world.files[PEER_LOG] = decode(all, true)
    expect(() => decode(all.subarray(all.length - (1 << 20)), true)).toThrow() // 前提: ずらさずに読むと失敗する
    await start($)
    await clock.settle()
    await treeView($)
    expect((await texts($)).some(t => t.endsWith('長いログの最後'))).toBe(true)
  })

  test('R42: サブセッションのログが読めなくなっても、前の一文を出し続ける', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    withPeer(world)
    world.files[PEER_LOG] = `${said('m1', '前の一文', T0)}\n`
    await start($)
    await clock.settle()
    delete world.files[PEER_LOG]
    await clock.advance(2000)
    await treeView($)
    expect(await texts($)).toContain(' · 前の一文')
  })

  test('R131: herdr が入力待ちと言っていても、ログに答えの無い AskUserQuestion があれば返事待ちとして出し、答えたら戻す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    withPeer(world, 'idle')
    const ask = JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'AskUserQuestion', input: {} }] } })
    world.files[PEER_LOG] = `${ask}\n`
    await start($)
    await clock.settle()
    await clock.advance(2000)
    const said = async () => {
      const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
      const has = (await ui.find({ type: 'Text', text: '◆ サブ 1 件 返事待ち' })) !== undefined
      await ui.unmount()
      return has
    }
    expect(await said()).toBe(true)
    const answer = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '続ける' }] } })
    world.files[PEER_LOG] = `${ask}\n${answer}\n`
    await clock.advance(2000)
    expect(await said()).toBe(false)
  })

  test('R132・R134: 動いているノードにだけ直近の呼び出しを渡し、サブセッションはログを読み進めて数える', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    on('turn.complete', () => ({ text: '' }))
    world.agents = [agentInfo('running')]
    withPeer(world, 'working')
    const use = (id: string) =>
      JSON.stringify({ type: 'assistant', message: { id, content: [{ type: 'tool_use', id: `${id}t`, name: 'Read', input: { file_path: '/repo/x.ts' } }] } })
    world.files[PEER_LOG] = `${use('m0')}\n`
    await start($)
    await clock.settle()
    await clock.advance(2000)
    const beatOf = async (pick: (n: SceneNode) => boolean) => {
      const ui = await mapView($)
      const n = (await sceneOf(ui)).nodes.find(pick)
      await ui.unmount()
      return n?.beat
    }
    expect(await beatOf(n => n.id === 'main')).toBeUndefined() // ターンの外では鼓動させない
    await $.turn.start({ text: '', turnId: 't1' })
    await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
    expect(await beatOf(n => n.id === 'main')).toHaveLength(1)
    await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
    expect(await beatOf(n => n.id === 'a1')).toHaveLength(1)
    expect(await beatOf(n => n.kind === 'session')).toEqual([]) // 初めて読んだ断片の呼び出しは数えない
    world.files[PEER_LOG] = `${use('m0')}\n${use('m1')}\n${use('m2')}\n`
    await clock.advance(2000)
    expect(await beatOf(n => n.kind === 'session')).toHaveLength(2) // 読み返して重なった m0 は数え直さない
    await clock.advance(2000)
    expect(await beatOf(n => n.kind === 'session')).toHaveLength(2) // 増えていなければそのまま
    withPeer(world, 'blocked')
    await clock.advance(2000)
    expect(await beatOf(n => n.kind === 'session')).toBeUndefined() // 返事待ちは鼓動させない
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
    expect(await beatOf(n => n.id === 'main')).toBeUndefined()
  })

  test('R43: 返事待ちのサブセッションがあれば、状況の欄に ◆ と数を permission の色で出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    withPeer(world, 'blocked')
    await start($)
    await clock.settle()
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: '◆ サブ 1 件 返事待ち' }))?.props.color).toBe('permission')
    await ui.unmount()
  })
})

describe('サブエージェントの 2 行目', () => {
  test('R44・R45・R46: 動いているものは 2 行目に経過・⟳ステップ・⚒呼び出し・直近のツール・トークンを出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    world.agents = [{ ...agentInfo('running'), startTime: T0 - 102_000, tokenCount: 31_400 } as AgentInfo]
    await start($)
    // テストの道具は turn.step の土台（モデルへの要求）を持たないので、要求そのものは失敗する。
    // 数えるのは要求の前なので、失敗しても数は増える
    for (let i = 0; i < 3; i += 1) {
      try {
        for await (const _ of $.turn.step({ turnId: 't1', index: i, model: 'm', messageCount: 1, agentId: 'a1' } as never)) void _
      } catch {
        // 土台が無いことによる失敗
      }
    }
    await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
    await $.tool.call({ tool: 'Read', file_path: '/repo/vcs.ts', agentId: 'a1' })
    await clock.settle()
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', in: 'agent-clock:a1' }))?.text).toBe('1:42 ')
    expect(await ui.find({ type: 'Text', text: '⟳3 ⚒2  Read  vcs.ts  31k' })).toBeDefined()
    await ui.unmount()
  })

  test('R47: 終わったサブエージェントは引き続き 1 行で出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.agents = [{ ...agentInfo('completed'), startTime: T0 - 5000, tokenCount: 10 } as AgentInfo]
    await start($)
    await clock.settle()
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Client', key: 'done:a1' })).toBeDefined()
    expect(await ui.find({ type: 'Client', key: 'agent-clock:a1' })).toBeUndefined()
    await ui.unmount()
  })
})

describe('サブセッション', () => {
  test('R48・R49・R50: 同じタブのほかの claude を、印・「セッション」・タイトルと、状態の言葉・経過で出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0002', 'tA', 'working', '下調べ役'],
      ['s-0003', 'tB', 'blocked', '別のタブ'],
    ])
    await start($)
    await clock.settle()
    await clock.advance(40_000)
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Client', key: 'peer:s-0002' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: ' セッション 下調べ役' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '稼働中 ' })).toBeDefined()
    expect((await ui.find({ type: 'Text', in: 'peer-clock:s-0002' }))?.text).toBe('0:40')
    expect(await ui.find({ type: 'Text', text: /別のタブ/ })).toBeUndefined()
    await ui.unmount()
  })

  test('R50・R51: 返事待ちは ◆ で、サブエージェントより前に、それ以外は後ろに並べる', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.agents = [agentInfo('running')]
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0002', 'tA', 'idle'],
      ['s-0003', 'tA', 'blocked'],
    ])
    await start($)
    await clock.settle()
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const keys = (await ui.findAll({ type: 'Box' })).map(b => b.key).filter(k => typeof k === 'string' && k.startsWith('row:'))
    expect(keys).toEqual(['row:peer:s-0003', 'row:a1', 'row:peer:s-0002'])
    expect((await ui.find({ type: 'Text', text: '返事待ち ' }))?.props.color).toBe('permission')
    await ui.unmount()
  })

  test('R52・R53・R41: 状態が変わったら経過を数え直し、そのセッションのログから一文を添える', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    const peerLog = `${ROOT}/-other/s-0002.jsonl`
    world.dirs[ROOT] = [
      { name: '-repo', kind: 'dir' },
      { name: '-other', kind: 'dir' },
    ]
    world.files[peerLog] = `${said('p1', '# 調べ終えました\n詳細は下に', T0)}\n`
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0002', 'tA', 'working'],
    ])
    await start($)
    await clock.settle()
    await treeView($)
    let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /^ · / }))?.text).toBe(' · 詳細は下に')
    await ui.unmount()
    await clock.advance(30_000)
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0002', 'tA', 'idle'],
    ])
    await clock.advance(2000)
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /^ · / }))?.text).toBe(' · 調べ終えました')
    expect((await ui.find({ type: 'Text', in: 'peer-clock:s-0002' }))?.text).toBe('たった今')
    await ui.unmount()
  })

  test('R53: 別の設定フォルダ（~/.claude*）にあるログも、作業場所からの近道と総当たりで見つける', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    const other = '/home/u/.claude-personal/projects'
    world.dirs['/home/u'] = [
      { name: '.claude', kind: 'dir' },
      { name: '.claude-personal', kind: 'dir' },
      { name: '.cache', kind: 'dir' },
    ]
    world.dirs[ROOT] = [{ name: '-repo', kind: 'dir' }]
    world.dirs[other] = [
      { name: '-work-a', kind: 'dir' },
      { name: '-moved', kind: 'dir' },
    ]
    world.files[`${other}/-work-a/s-0002.jsonl`] = `${said('p1', '近道で見つけた', T0)}\n`
    world.files[`${other}/-moved/s-0003.jsonl`] = `${said('p2', '総当たりで見つけた', T0)}\n`
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0002', 'tA', 'working', 'A', '/work/a'],
      ['s-0003', 'tA', 'working', 'B', '/work/b'],
    ])
    await start($)
    await clock.settle()
    await treeView($)
    const shown = await texts($)
    expect(shown).toContain(' · 近道で見つけた')
    expect(shown).toContain(' · 総当たりで見つけた')
  })

  test('R54: herdr が失敗した、またはこのセッションが一覧に無ければ、サブセッションを出さない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.herdr = { exitCode: 1, stdout: '' }
    await start($)
    await clock.settle()
    expect((await texts($)).some(t => t.includes('セッション'))).toBe(false)
    world.herdr = herdrList([['s-0002', 'tA', 'working']])
    await clock.advance(2000)
    expect((await texts($)).some(t => t.includes('セッション'))).toBe(false)
  })

  test('R55: herdr を起動できなければ、それ以後は呼ばない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    await start($)
    await clock.settle()
    expect(world.herdrRuns).toBe(1)
    await clock.advance(6000)
    expect(world.herdrRuns).toBe(1)
  })

  /** サブセッションのログに tool_use の行を置き、設定フォルダの tasks/<ID>/ にタスクを置く */
  const TASKS = '/home/u/.claude/tasks/s-0002'
  const toolUse = (name: string, input: Record<string, unknown>) =>
    JSON.stringify({ type: 'assistant', message: { id: 'm9', content: [{ type: 'tool_use', id: 'tu1', name, input }] } })
  function withPeerWork(world: World, tasks: Record<string, unknown>[] | null) {
    withPeer(world)
    world.files[PEER_LOG] = `${toolUse('Read', { file_path: '/repo/b.ts' })}\n`
    if (tasks === null) return
    world.dirs[TASKS] = tasks.map(t => ({ name: `${String(t.id)}.json`, kind: 'file' as const }))
    for (const t of tasks) world.files[`${TASKS}/${String(t.id)}.json`] = JSON.stringify(t)
  }

  test('R99・R100・R101: 稼働中のサブセッションは、2 行目に作業中のタスク · 直近のツール · 経過を出す（T1）', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    withPeerWork(world, [
      { id: '2', subject: '材料を集める', activeForm: '材料を集めています', status: 'in_progress' },
      { id: '1', subject: '始める', activeForm: '始めています', status: 'completed' },
    ])
    await start($)
    await clock.settle()
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: /^材料を集めています$/ })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^ · Read {2}b\.ts$/ }))?.props.dimColor).toBe(true)
    expect(await ui.find({ type: 'Client', key: 'peer-clock:s-0002' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^稼働中 $/ })).toBeUndefined() // 「稼働中」を置き換える
    await ui.unmount()
  })

  test('R102: タスクのフォルダが無ければ、直近のツール · 経過で出す（T3）', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    withPeerWork(world, null)
    await start($)
    await clock.settle()
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: /^Read {2}b\.ts$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^稼働中 $/ })).toBeUndefined()
    await ui.unmount()
  })

  test('R99: 稼働中でなければ、作業中のタスクがあっても状態の言葉で出す（T5）', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    withPeerWork(world, [{ id: '1', subject: '材料を集める', status: 'in_progress' }])
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0002', 'tA', 'blocked'],
    ])
    await start($)
    await clock.settle()
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: /^返事待ち $/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^材料を集める$/ })).toBeUndefined()
    await ui.unmount()
  })

  test('R56: ログが見つからなければ、2 行目は状態の言葉と経過だけ', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0002', 'tA', 'working'],
    ])
    await start($)
    await clock.settle()
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Client', key: 'peer-clock:s-0002' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^ · / })).toBeUndefined()
    await ui.unmount()
  })
})

describe('時計と引き継ぎ', () => {
  test('R57: 経過は描画の時計で 1 秒ごとに進む', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    withPeer(world)
    await start($)
    await clock.settle()
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', in: 'peer-clock:s-0002' }))?.text).toBe('0:00')
    await ui.advance(3000)
    expect((await ui.find({ type: 'Text', in: 'peer-clock:s-0002' }))?.text).toBe('0:03')
    await ui.unmount()
  })

  test('R57: 同じ起点の間は描き直しても経過を戻さず、状態が変わったら 0 から数える', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    withPeer(world)
    await start($)
    await clock.settle()
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const shown = async () => (await ui.find({ type: 'Text', in: 'peer-clock:s-0002' }))?.text
    await ui.advance(3000) // 描画の時計だけが 3 秒進んだ
    expect(await shown()).toBe('0:03')
    await clock.advance(1000) // エンジンの時計は 1 秒
    await $.tool.call({ tool: 'Bash', command: 'ls' }) // 描き直させる（経過は 0:01 で届く）
    expect(await shown()).toBe('0:03')
    withPeer(world, 'blocked')
    await clock.advance(1000) // 次の読み取りで状態が変わり、起点が今になる
    expect(await shown()).toBe('0:00')
    await ui.unmount()
  })

  test('R57: Client の無い画面では、描いた時点の値で出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    withPeer(world)
    await start($)
    await clock.settle()
    await clock.advance(7000)
    await treeView($)
    const ui = await $.ui.mount({ ...PANE, surface: 'vscode' })
    expect(await ui.find({ type: 'Text', text: '0:07' })).toBeDefined()
    await ui.unmount()
  })

  test('R58: ペインが開いていない間は、使用量・ログ・herdr を読まない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.herdr = herdrList([['self-0001', 'tA', 'working']])
    await start($)
    await clock.settle()
    await $.command.run(WORK)
    const [usage, herdr] = [world.usageReads, world.herdrRuns]
    await clock.advance(6000)
    expect([world.usageReads, world.herdrRuns]).toEqual([usage, herdr])
  })

  test('R59: 前の読み込みで置いた、サブセッションとその一文を引き継ぐ', async ($, on) => {
    engine(on)
    mock.clock(on, { now: T0 })
    const peer = { id: 's-0002', title: '下調べ役', status: 'blocked', since: T0 }
    on('state.get', (_, e) => {
      if (e.key === 'peers') return { value: { value: { shape: 'peers-1', value: [peer] }, version: 1 } }
      if (e.key === 'view') return { value: { value: { shape: 'view-1', value: 'tree' }, version: 1 } } // 木を選んだ記録（R61）
      if (e.key === 'words')
        return { value: { value: { shape: 'words-1', value: { 's-0002': { messageId: 'm1', first: '結論', last: 'どちらにしますか', at: T0 } } }, version: 1 } }
      return { value: { value: undefined, version: 0 } }
    })
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Text', text: '◆ サブ 1 件 返事待ち' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: ' · どちらにしますか' })).toBeDefined()
    await ui.unmount()
  })
})

// ---- 地図（R60〜R76）。値はすべて架空 ----

const use = (id: string, name: string, input: object) =>
  JSON.stringify({ type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] } })
const useAt = (id: string, name: string, input: object, at: number) =>
  JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] } })
const asked = (id: string, text: string) => JSON.stringify({ type: 'user', uuid: id, origin: { kind: 'human' }, message: { content: text } })

/** 欄を地図に切り替えた画面を開く */
async function mapView($: Engine, bodyColumns: number = PANE.props.bodyColumns) {
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, surface: 'terminal' })
  if ((await ui.find({ type: 'Button', key: 'view:map' }))?.props.variant !== 'primary') await ui.press({ key: 'view:map' })
  return ui
}
type MapUi = Awaited<ReturnType<typeof mapView>>

/** 地図の場面（graph.tsx に渡した props） */
async function sceneOf(ui: MapUi): Promise<Scene> {
  return (await ui.find({ type: 'Client', key: 'graph' }))?.props.props as Scene
}

/** 地図の線（id は e:<ノード>:<パス>、main からの線は t:<ノード>）。無ければ undefined */
async function edgeOn(ui: MapUi, id: string): Promise<SceneEdge | undefined> {
  return (await sceneOf(ui))?.edges.find(e => e.id === id)
}

/** 地図の Client の中で、その色で描いた桁の数。凡例（R112）の記号は数えない */
async function colorCells(ui: MapUi, color: string): Promise<number> {
  let n = 0
  let skip = 0 // 凡例の行の、まだ飛ばしていない文字数（行の Text のあとに、行を分けた Text が続く）
  for (const t of await ui.findAll({ type: 'Text', in: 'graph' })) {
    if (skip > 0) skip -= t.text.length
    else if (t.text.startsWith('● main')) skip = t.text.length
    else if (t.props.color === color) n += [...t.text].length
  }
  return n
}

/** 地図の Client の文字（点の位置の見比べに使う） */
async function graphText(ui: MapUi): Promise<string> {
  return (await ui.findAll({ type: 'Text', in: 'graph' })).map(t => t.text).join('\n')
}

describe('地図', () => {
  test('R60・R61・R62: 既定はグラフ。ツリーとグラフのボタンを並べて出している方を強調し、m で入れ替え、選んだ方を覚える', async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    await start($)
    await clock.settle()
    let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const look = async () =>
      Promise.all(['view:tree', 'view:map'].map(async key => {
        const b = await ui.find({ type: 'Button', key })
        return [b?.text, b?.props.variant ?? null, b?.props.hotkey ?? null]
      }))
    expect(await look()).toEqual([
      ['ツリー', null, 'm'], // キー m は出していない方に付く
      ['グラフ', 'primary', null],
    ])
    expect(await ui.find({ type: 'Text', text: 'このターンに触ったファイルはまだありません', in: 'graph' })).toBeDefined()
    await ui.press({ key: 'view:tree' })
    expect(await look()).toEqual([
      ['ツリー', 'primary', null],
      ['グラフ', null, 'm'],
    ])
    expect(await ui.find({ type: 'Client', key: 'graph' })).toBeUndefined()
    await ui.press({ key: 'view:tree' }) // 出している方を押しても変わらない
    expect((await look())[0]?.[1]).toBe('primary')
    await ui.unmount()
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' }) // R61: 開き直してもツリーのまま
    expect((await look())[0]?.[1]).toBe('primary')
    await ui.press({ key: 'view:map' })
    expect((await look())[1]?.[1]).toBe('primary')
    await ui.unmount()
  })

  test('R63・R64・R69・R70・R113: 成功した呼び出しのファイルを、読んだ線と書いた線でエージェントにつなぐ', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    on('tool.call', (_, e) => {
      if ('file_path' in e && e.file_path === '/repo/denied.ts') return { deny: 'no' }
      if ('file_path' in e && e.file_path === '/repo/broken.ts') return { result: {}, isError: true } as never
      return { result: {} }
    })
    world.agents = [agentInfo('running')]
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'Read', file_path: '/repo/model.ts' })
    await $.tool.call({ tool: 'Edit', file_path: '/repo/denied.ts', old_string: 'a', new_string: 'b' })
    await $.tool.call({ tool: 'Read', file_path: '/repo/broken.ts' })
    await $.tool.call({ tool: 'Bash', command: 'cat /repo/x.ts' })
    await $.tool.call({ tool: 'Edit', file_path: '/repo/herdr.ts', old_string: 'a', new_string: 'b', agentId: 'a1' })
    await clock.advance(2000)
    const ui = await mapView($, 90)
    const sc = await sceneOf(ui)
    expect(await edgeOn(ui, 'e:main:/repo/model.ts')).toMatchObject({ kind: 'read', flow: 'in' })
    expect(await edgeOn(ui, 'e:a1:/repo/herdr.ts')).toMatchObject({ kind: 'write', flow: 'out' })
    expect(await edgeOn(ui, 'e:main:/repo/denied.ts')).toBeUndefined()
    expect(await edgeOn(ui, 'e:main:/repo/broken.ts')).toBeUndefined()
    expect(sc.edges.filter(e => e.kind !== 'trunk')).toHaveLength(2)
    // R70・R113: 動いているエージェントは中くらいの円とタグ
    expect(sc.nodes.find(n => n.id === 'a1')).toMatchObject({ kind: 'agent', tag: 'E1', radius: 2.2, badge: { label: '編集中' }, title: '調査', word: '稼働中' }) // R125
    expect(await graphText(ui)).toContain('E1')
    expect(await colorCells(ui, 'merged')).toBeGreaterThan(0) // R69: サブエージェントの色
    expect(await ui.find({ type: 'Text', text: '● main  ● Session  ● Agent  ● File', in: 'graph' })).toBeDefined() // R112
    await ui.unmount()
  })

  test('R72・R103・R105・R74: 記録した直後の線は 1 秒だけ claude の色で光って点が進み、そのあと戻る。動きを減らす設定では光らない', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' })
    let ui = await mapView($)
    expect(await edgeOn(ui, 'e:main:/repo/a.ts')).toMatchObject({ isFresh: true })
    const lit = await colorCells(ui, 'claude')
    expect(await colorCells(ui, 'warning')).toBe(0) // 書いた線が丸ごと光っている
    const early = await graphText(ui)
    await ui.advance(500)
    expect(await graphText(ui)).not.toBe(early) // R103: 点が進む
    await ui.advance(600)
    expect(await colorCells(ui, 'claude')).toBeLessThan(lit)
    expect(await colorCells(ui, 'warning')).toBeGreaterThan(0)
    await ui.unmount()
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'b', new_string: 'c' })
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.setMotionReduced(true)
    expect(await colorCells(ui, 'warning')).toBeGreaterThan(0)
    await ui.unmount()
    // R74: Client の無い画面では光らせず、ファイルごとの 1 行で出す
    const plain = await $.ui.mount({ ...PANE, surface: 'vscode' })
    expect(await plain.find({ type: 'Client' })).toBeUndefined()
    expect((await plain.find({ type: 'Box', key: 'map:0' }))?.text).toBe('a.ts ━━ ● main')
    expect((await plain.find({ type: 'Text', text: '━━' }))?.props.color).toBe('warning')
    await plain.unmount()
  })

  test('R104・R105: 動いているエージェントへの線に点を流し続け、0.25 秒ごとに進める。動きを減らす設定では流さない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.agents = [agentInfo('running')]
    await start($)
    await clock.settle()
    const ui = await mapView($)
    expect(await edgeOn(ui, 't:a1')).toMatchObject({ isFlowing: true })
    const a = await graphText(ui)
    await ui.advance(250)
    expect(await graphText(ui)).not.toBe(a)
    await ui.advance(750)
    expect(await graphText(ui)).toBe(a) // 4 桁おきなので、4 コマで元の形
    await ui.setMotionReduced(true)
    const still = await graphText(ui)
    await ui.advance(250)
    expect(await graphText(ui)).toBe(still)
    await ui.unmount()
  })

  test('R132・R133・R134・R137: ターンの途中の main は鼓動し、ツールが多いほど速く打つ。動きを減らす設定では打たない', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    await start($)
    await clock.settle()
    await $.turn.start({ text: '', turnId: 't1' })
    // ファイルに触らないツールだけにして、流し続ける点（R106）を出さない
    let ui = await mapView($)
    const rest = await graphText(ui) // 時計が回る前は鼓動を描いていない
    await ui.advance(50)
    expect(await graphText(ui)).not.toBe(rest) // 動き出すと拍の初めから打つ（波紋が出る）
    await ui.advance(1050)
    expect(await graphText(ui)).toBe(rest) // 1 分に 50 拍（1.2 秒に 1 拍）なので、1.1 秒では休んでいる
    await ui.setMotionReduced(true)
    const still = await graphText(ui)
    for (let k = 0; k < 6; k += 1) {
      await ui.advance(200)
      expect(await graphText(ui)).toBe(still) // R137
    }
    await ui.unmount()
    for (let k = 0; k < 5; k += 1) await $.tool.call({ tool: 'Bash', command: 'ls' })
    ui = await mapView($)
    const busyRest = await graphText(ui)
    await ui.advance(1100)
    expect(await graphText(ui)).not.toBe(busyRest) // 1 分に 120 拍（0.5 秒に 1 拍）なので、1.1 秒では次の拍を打っている
    await ui.unmount()
  })

  test('R139・R141・R142・R143・R149: 表示中に出たサブエージェントは線が伸びきってから出し、消えるときは線を縮める。開いた時点のものと動きを減らす設定ではすぐ出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.agents = [agentInfo('running')] // 動いているエージェントは、一覧から外れたら地図からも消える（R83）
    await start($)
    await clock.settle()
    await clock.advance(2000)
    const ui = await mapView($)
    const hasE1 = async () => /(^|\s)E1(\s|$)/m.test(await graphText(ui))
    expect(await hasE1()).toBe(true) // R141: 開いた時点で出ているものは伸ばさずに出す
    world.agents = []
    await clock.advance(2000)
    expect(await hasE1()).toBe(false) // R142: 円とタグはすぐ消す
    const shrinking = await graphText(ui)
    await ui.advance(GROW_MS / 2)
    const half = await graphText(ui)
    await ui.advance(GROW_MS / 2)
    const after = await graphText(ui)
    expect(new Set([shrinking, half, after]).size).toBe(3) // 縮めている線が、縮みながら残っていた
    await ui.advance(GROW_MS)
    expect(await graphText(ui)).toBe(after) // 縮めきったら動かない（main は待機中で打たない）
    world.agents = [agentInfo('running')]
    await clock.advance(2000)
    await ui.advance(GROW_MS / 2)
    expect(await hasE1()).toBe(false) // R139: 伸びきるまで出さない
    expect(await graphText(ui)).not.toBe(after) // 線は伸び始めている
    expect(await colorCells(ui, 'merged')).toBe(0) // R143: 動いていても、伸びきるまで鼓動の膨らみ・波紋を描かない
    await ui.advance(GROW_MS / 2)
    expect(await hasE1()).toBe(true)
    // R149: 動きを減らす設定では、すぐ消してすぐ出す
    await ui.setMotionReduced(true)
    world.agents = []
    await clock.advance(2000)
    expect(await hasE1()).toBe(false)
    const reducedGone = await graphText(ui)
    await ui.advance(GROW_MS)
    expect(await graphText(ui)).toBe(reducedGone)
    world.agents = [agentInfo('running')]
    await clock.advance(2000)
    expect(await hasE1()).toBe(true)
    await ui.unmount()
  })

  test('R140・R148: 表示中に出たファイルは光りながら伸びて点を流さず、そのあとまた触れたときは今どおり点を流す', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    await start($)
    await clock.settle()
    const ui = await mapView($)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' })
    await ui.advance(GROW_MS)
    const lit = await graphText(ui)
    expect(lit).toContain('a.ts')
    await ui.advance(200)
    expect(await graphText(ui)).toBe(lit) // R140: 伸びきったあとは光っているだけで、点は進まない
    await clock.advance(2000)
    await ui.advance(1000)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'b', new_string: 'c' })
    const early = await graphText(ui)
    await ui.advance(500)
    expect(await graphText(ui)).not.toBe(early) // R148: 点が進む
    await ui.unmount()
  })

  test('R141: ツリーに切り替えている間に増えた・消えたものは、グラフに戻したときに伸ばしも縮めもせずに出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    world.agents = [agentInfo('running')]
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'Read', file_path: '/repo/old.ts', agentId: 'a1' })
    await clock.advance(2000)
    const ui = await mapView($)
    expect(/(^|\s)E1(\s|$)/m.test(await graphText(ui))).toBe(true)
    await ui.press({ key: 'view:tree' })
    world.agents = [] // 動いていたエージェントが消え（R83）、main のファイルが増える
    await $.tool.call({ tool: 'Edit', file_path: '/repo/new.ts', old_string: 'a', new_string: 'b' })
    await clock.advance(2000) // 新しい記録が光る 1 秒（R72）を過ぎてから戻す
    await ui.press({ key: 'view:map' })
    const shown = await graphText(ui) // 戻した直後
    expect(shown).toContain('new.ts')
    expect(/(^|\s)E1(\s|$)/m.test(shown)).toBe(false)
    await ui.unmount()
    const fresh = await mapView($) // 開き直した画面と同じ図（伸ばしている線も縮めている線も無い）
    expect(await graphText(fresh)).toBe(shown)
    await fresh.unmount()
  })

  test('R106・R107・R110・R105・R113: main はターンの途中だけ、最後に触ったファイルの線に点を流し続け、ターンが終わったら止める', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    on('turn.complete', () => ({ text: '' }))
    await start($)
    await clock.settle()
    await $.turn.start({ text: '', turnId: 't1' })
    await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
    await clock.advance(10)
    await $.tool.call({ tool: 'Read', file_path: '/repo/b.ts' })
    await clock.advance(3000) // 1 回だけ流す 1 秒（R103）を過ぎても
    const ui = await mapView($)
    expect(await edgeOn(ui, 'e:main:/repo/b.ts')).toMatchObject({ isLive: true })
    expect(await edgeOn(ui, 'e:main:/repo/a.ts')).toMatchObject({ isLive: false }) // R110
    expect((await sceneOf(ui)).nodes.find(n => n.id === 'f:main:/repo/b.ts')?.radius).toBe(1.6) // R113
    await ui.advance(5000)
    const later = await graphText(ui)
    await ui.advance(250)
    expect(await graphText(ui)).not.toBe(later) // 5 秒後も 0.25 秒ごとに点が進む
    // R105: 動きを減らす設定では流さない
    await ui.setMotionReduced(true)
    const still = await graphText(ui)
    await ui.advance(250)
    expect(await graphText(ui)).toBe(still)
    await ui.setMotionReduced(false)
    // R107: ターンが終わったら止める
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
    await ui.advance(300)
    expect(await edgeOn(ui, 'e:main:/repo/b.ts')).toMatchObject({ isLive: false })
    const stopped = await graphText(ui)
    await ui.advance(250)
    expect(await graphText(ui)).toBe(stopped)
    await ui.unmount()
  })

  test('R110: 流し続けていない線は、同じファイルにまた触れるたびに 1 回光らせる', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
    const ui = await mapView($)
    const lit = await colorCells(ui, 'claude')
    await ui.advance(1100)
    const base = await colorCells(ui, 'claude')
    expect(lit).toBeGreaterThan(base)
    await clock.advance(2000)
    await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
    expect(await colorCells(ui, 'claude')).toBeGreaterThan(base)
    await ui.advance(1100)
    expect(await colorCells(ui, 'claude')).toBe(base)
    await ui.unmount()
  })

  test('R115・R116・R117・R118・R119: クリックとキーで選んだノードの詳細をインスペクタに出し、つながらないものを dim にする', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    world.agents = [agentInfo('running')]
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'Read', file_path: '/repo/model.ts' })
    await $.tool.call({ tool: 'Edit', file_path: '/repo/herdr.ts', old_string: 'a', new_string: 'b', agentId: 'a1' })
    await clock.advance(2000)
    const ui = await mapView($, 90)
    const head = async () => (await ui.findAll({ type: 'Text', in: 'graph' })).map(t => t.text).find(t => / {2,}(稼働中|入力待ち|Read|Write)$/.test(t))
    expect(await head()).toMatch(/^main {2}指示を待機中 +入力待ち$/) // 選んでいなければ main（R122・R123）
    // R116: n で次（main のファイル）、もう一度で E1
    await ui.key({ key: 'n', in: 'graph' })
    expect(await head()).toMatch(/^model\.ts {2}main が参照 +Read$/) // R128
    expect((await ui.findAll({ type: 'Text', in: 'graph' })).map(t => t.text).slice(-2)).toEqual(['Read · main', 'Read · main']) // R115: 3 行目は読んだか書いたかと、触ったノード
    await ui.key({ key: 'p', in: 'graph' })
    expect(await head()).toMatch(/^main /)
    // R117: 円をクリックすると選ぶ
    const sc = await sceneOf(ui)
    const a1 = sc.nodes.find(n => n.id === 'a1')!
    await ui.pointer({ type: 'down', x: a1.col, y: a1.row + 1, button: 'left', in: 'graph' })
    expect(await head()).toMatch(/^E1 {2}調査 +稼働中$/) // R125
    // R118: a1 につながらない main のファイルは dim、a1 自身は元の色
    const texts = await ui.findAll({ type: 'Text', in: 'graph' })
    expect(texts.some(t => t.props.color === 'suggestion' && t.props.dimColor === true)).toBe(true)
    expect(texts.some(t => t.props.color === 'merged' && t.props.dimColor !== true)).toBe(true)
    // R118: マウスが乗っている間はそのノード、離れたら選んだノード
    const m = sc.nodes.find(n => n.id === 'main')!
    await ui.pointer({ type: 'move', x: m.col, y: m.row + 1, in: 'graph' })
    expect(await head()).toMatch(/^main /)
    await ui.pointer({ type: 'leave', x: m.col, y: m.row + 1, in: 'graph' })
    expect(await head()).toMatch(/^E1 /)
    // R117: 何も無い所をクリックすると選択を解く
    await ui.pointer({ type: 'down', x: 0, y: 1, button: 'left', in: 'graph' })
    expect(await head()).toMatch(/^main /)
    // R119: 選んでいたノードが地図から消えたら、選択を解く
    await ui.pointer({ type: 'down', x: a1.col, y: a1.row + 1, button: 'left', in: 'graph' })
    world.agents = []
    await clock.advance(2000)
    expect(await head()).toMatch(/^main /)
    world.agents = [agentInfo('running')] // 同じノードがまた現れても、選び直さない
    await clock.advance(2000)
    expect((await sceneOf(ui)).nodes.some(n => n.id === 'a1')).toBe(true)
    expect(await head()).toMatch(/^main /)
    await ui.unmount()
  })

  test('R66・R108・R109・R106・R107: 後から現れたログも次の読み取りで見つけて光らせ、読み込む前の呼び出しはログの時刻で記録する', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.dirs[ROOT] = [{ name: '-repo', kind: 'dir' }]
    // s-0003 は読み込む前から動いていて、ログに時刻つきの呼び出しがある
    world.files[`${ROOT}/-repo/s-0003.jsonl`] = [
      useAt('h1', 'Read', { file_path: '/repo/older.ts' }, T0 - 90_000),
      useAt('h2', 'Read', { file_path: '/repo/old.ts' }, T0 - 60_000),
      '',
    ].join('\n')
    // s-0002 は起動したばかりで、まだログが無い
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0002', 'tA', 'working', '新入り', '/repo'],
      ['s-0003', 'tA', 'working', '古参', '/repo'],
    ])
    await start($)
    await clock.settle()
    let ui = await mapView($, 90)
    const props = async (id: string) => edgeOn(ui, id)
    // R66: 読み込む前の呼び出しは光らせない。R111: 稼働中になったのを見つけた時刻より前なので、流し続けもしない
    expect(await props('e:peer:s-0003:/repo/old.ts')).toMatchObject({ isFresh: false, isLive: false })
    expect(await props('e:peer:s-0003:/repo/older.ts')).toMatchObject({ isFresh: false, isLive: false })
    await ui.unmount()

    // R109: ログが現れたら、30 秒を待たずに次の読み取り（2 秒後）で見つける
    await clock.advance(1000)
    world.files[`${ROOT}/-repo/s-0002.jsonl`] = [
      useAt('n1', 'Read', { file_path: '/repo/a.ts' }, T0 + 500),
      useAt('n2', 'Read', { file_path: '/repo/b.ts' }, T0 + 900),
      '',
    ].join('\n')
    await clock.advance(1000)
    ui = await mapView($, 90)
    // R66: 見つけた最初の読み取りでも、読み込んだ後の呼び出しは光らせる。R108: 1 回の読み取りで拾った 2 件は、後ろの b.ts が最後
    expect(await props('e:peer:s-0002:/repo/a.ts')).toMatchObject({ isFresh: true, isLive: false })
    expect(await props('e:peer:s-0002:/repo/b.ts')).toMatchObject({ isFresh: true, isLive: true })
    await ui.unmount()

    // R108: 記録の並び（初めて触った順）と、触った順が違っても、ログで後ろに現れた方を最後とする
    world.files[`${ROOT}/-repo/s-0002.jsonl`] += [useAt('n3', 'Read', { file_path: '/repo/c.ts' }, T0 + 2500), useAt('n4', 'Read', { file_path: '/repo/a.ts' }, T0 + 2600), ''].join('\n')
    await clock.advance(2000)
    ui = await mapView($, 90)
    expect(await props('e:peer:s-0002:/repo/a.ts')).toMatchObject({ isLive: true })
    expect(await props('e:peer:s-0002:/repo/c.ts')).toMatchObject({ isLive: false })
    await ui.unmount()

    // R107: 入力待ちになったら止める
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0002', 'tA', 'idle', '新入り', '/repo'],
      ['s-0003', 'tA', 'working', '古参', '/repo'],
    ])
    await clock.advance(2000)
    ui = await mapView($, 90)
    expect(await props('e:peer:s-0002:/repo/a.ts')).toMatchObject({ isLive: false })
    await ui.unmount()

    // R111: また稼働中になっても、そのあとで触るまでは、前の稼働で最後に読んだ a.ts を流さない
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0002', 'tA', 'working', '新入り', '/repo'],
      ['s-0003', 'tA', 'working', '古参', '/repo'],
    ])
    await clock.advance(2000)
    ui = await mapView($, 90)
    expect(await props('e:peer:s-0002:/repo/a.ts')).toMatchObject({ isLive: false })
    await ui.unmount()
    world.files[`${ROOT}/-repo/s-0002.jsonl`] += [useAt('n5', 'Read', { file_path: '/repo/c.ts' }, T0 + 8500), ''].join('\n')
    await clock.advance(2000)
    ui = await mapView($, 90)
    expect(await props('e:peer:s-0002:/repo/c.ts')).toMatchObject({ isLive: true })
    await ui.unmount()
  })

  test('R66・R71: 読み込む前の呼び出しはログの時刻で記録するので、多すぎるときは新しい方の 12 個を出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.dirs[ROOT] = [{ name: '-repo', kind: 'dir' }]
    const name = (i: number) => `/repo/f${String(i).padStart(2, '0')}.ts`
    world.files[`${ROOT}/-repo/s-0003.jsonl`] = [...Array.from({ length: 14 }, (_, i) => useAt(`h${i}`, 'Read', { file_path: name(i) }, T0 - 100_000 + i * 1000)), ''].join('\n')
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0003', 'tA', 'working', '古参', '/repo'],
    ])
    await start($)
    await clock.settle()
    const ui = await mapView($, 90)
    expect(await edgeOn(ui, `e:peer:s-0003:${name(13)}`)).toBeDefined()
    expect(await edgeOn(ui, `e:peer:s-0003:${name(0)}`)).toBeUndefined()
    expect(await edgeOn(ui, `e:peer:s-0003:${name(1)}`)).toBeUndefined()
    await ui.unmount()
  })

  test('R111・R77: 報告で始まった main のターンでは、そのターンで触るまで前のターンのファイルの線を流さない', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    on('turn.complete', () => ({ text: '' }))
    await start($)
    await clock.settle()
    await $.turn.start({ text: '', turnId: 't1' })
    await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
    await clock.advance(5000)
    // 人の依頼でないもので次のターンが始まる。記録は残る（R77）が、前のターンの a.ts は流さない
    await $.turn.start({ text: '', turnId: 't2' })
    let ui = await mapView($)
    expect((await edgeOn(ui, 'e:main:/repo/a.ts'))).toMatchObject({ isLive: false })
    await ui.unmount()
    await clock.advance(10)
    await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
    ui = await mapView($)
    expect((await edgeOn(ui, 'e:main:/repo/a.ts'))).toMatchObject({ isLive: true })
    await ui.unmount()
  })

  // R65 の「人の依頼のあとのターンで消す」流れはテスト不能: テストキットは人の依頼（origin composer）を起こせない
  // （$.prompt.submit は origin が plugin になる）。判定は map.test.ts の isHumanAsk で、流れは実機で確かめる
  test('R66・R67・R77: 人の依頼でないターンでは記録を残し、サブセッションの記録はそのログの依頼で区切る', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    const peerLog = `${ROOT}/-repo/s-0002.jsonl`
    world.dirs[ROOT] = [{ name: '-repo', kind: 'dir' }]
    world.files[peerLog] = `${use('tu1', 'Read', { file_path: '/repo/README.md' })}\n`
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0002', 'tA', 'working', '下調べ役'],
    ])
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'Read', file_path: '/repo/model.ts' })
    const peerEdge = 'e:peer:s-0002:/repo/README.md'
    let ui = await mapView($, 90)
    // R66: 読み込み直後の 1 回目に見つけたものは光らせない
    expect((await edgeOn(ui, peerEdge))).toMatchObject({ isFresh: false })
    expect((await sceneOf(ui)).nodes.find(n => n.id === 'peer:s-0002')).toMatchObject({ kind: 'session', tag: 'S1' })
    await ui.unmount()

    // 2 回目以降に見つけたものは見つけた時刻で記録し、同じ id は数え直さない
    world.files[peerLog] += `${use('tu2', 'Edit', { file_path: '/repo/herdr.ts', old_string: 'a', new_string: 'b' })}\n`
    await clock.advance(2000)
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await edgeOn(ui, 'e:peer:s-0002:/repo/herdr.ts'))).toMatchObject({ kind: 'write', isFresh: true })
    expect((await edgeOn(ui, peerEdge))).toMatchObject({ isFresh: false })
    await ui.unmount()

    // R77: 人の依頼でないもの（サブエージェントの報告など）で始まったターンでは、記録を残す
    await $.turn.start({ text: '', turnId: 't2' })
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await edgeOn(ui, 'e:main:/repo/model.ts')).toBeDefined()
    await ui.unmount()

    // R67: サブセッションに人の依頼が来たら、それより前の記録を消す
    world.files[peerLog] += `${asked('u1', '次はこれ')}\n${use('tu3', 'Read', { file_path: '/repo/spec.md' })}\n`
    await clock.advance(2000)
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Client', key: peerEdge })).toBeUndefined()
    expect(await edgeOn(ui, 'e:peer:s-0002:/repo/spec.md')).toBeDefined()
    await ui.unmount()

    // R66・R67: ログを重ねて読み直しても、一度区切った依頼で区切り直さず、記録済みの線を光らせ直さない
    await clock.advance(4000) // 2 秒ごとの読み取りが、次の advance の終わりちょうどに来るように合わせる
    world.files[peerLog] += `${use('tu4', 'Read', { file_path: '/repo/types.ts' })}\n`
    await clock.advance(2000)
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await edgeOn(ui, 'e:peer:s-0002:/repo/spec.md'))).toMatchObject({ isFresh: false })
    expect((await edgeOn(ui, 'e:peer:s-0002:/repo/types.ts'))).toMatchObject({ isFresh: true })
    await ui.unmount()
  })

  test('R121: グラフの欄の最下行に操作のヒントを出す。ツリーと Client の無い画面では出さない', async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    await start($)
    await clock.settle()
    const hint = /^クリックで選択 · n\/p 次・前 · hjkl\/矢印 移動 · Esc 戻る$/
    let ui = await mapView($, 90)
    const texts = await ui.findAll({ type: 'Text' })
    const at = texts.findIndex(t => hint.test(t.text))
    expect(at).toBeGreaterThan(-1)
    expect(texts[at]?.props.dimColor).toBe(true)
    // 欄の枠の中で、スクロールする部分のすぐ後ろ（最下行）に置く
    type Child = { type?: string; props?: { key?: string }; children?: unknown[] } | null
    const card = (await ui.findAll({ type: 'Box' })).find(b => b.children.some(c => (c as Child)?.props?.key === 'scroll'))
    const kids = (card?.children ?? []) as Child[]
    const scroll = kids.findIndex(c => c?.props?.key === 'scroll')
    expect(scroll).toBeGreaterThan(-1)
    expect(scroll).toBe(kids.length - 2) // スクロールする部分の後ろはヒントの行だけ
    expect(JSON.stringify(kids[scroll + 1])).toContain('クリックで選択')
    await ui.press({ key: 'view:tree' })
    expect(await ui.find({ type: 'Text', text: hint })).toBeUndefined()
    await ui.press({ key: 'view:map' })
    await ui.unmount()
    ui = await mapView($, 30) // 入らない幅では … で切る
    expect(await ui.find({ type: 'Text', text: /^クリックで選択 .*…$/ })).toBeDefined()
    await ui.unmount()
    const plain = await $.ui.mount({ ...PANE, surface: 'vscode' })
    expect(await plain.find({ type: 'Text', text: hint })).toBeUndefined()
    await plain.unmount()
  })

  test('R69・R113: 失敗したサブエージェントは error の色で dim にせず、完了したものは dim にする', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.agents = [{ ...agentInfo('completed'), id: 'a1' }, { ...agentInfo('failed'), id: 'a2' }]
    await start($)
    await clock.settle()
    const ui = await mapView($, 90)
    const nodes = (await sceneOf(ui)).nodes
    expect(nodes.find(n => n.id === 'a1')).toMatchObject({ isDim: true, word: '完了' })
    expect(nodes.find(n => n.id === 'a2')).toMatchObject({ isDim: false, word: '失敗', alert: 'error' })
    expect(await colorCells(ui, 'error')).toBeGreaterThan(0)
    await ui.unmount()
  })

  test('R79: サブセッションが返事待ちになって木の並びが入れ替わっても、地図のエージェントは同じ置き場に残る', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.agents = [agentInfo('running')]
    withPeer(world)
    await start($)
    await clock.settle()
    /** main から見た、そのノードの上下と左右（-1・0・1） */
    const side = async (pick: (n: SceneNode) => boolean) => {
      const ui = await mapView($, 90)
      const sc = await sceneOf(ui)
      await ui.unmount()
      const m = sc.nodes.find(n => n.id === 'main') as SceneNode
      const w = sc.nodes.find(pick) as SceneNode
      return [Math.sign(w.row - m.row), Math.sign(w.col - m.col)]
    }
    const before = await side(n => n.id === 'a1')
    expect(before).toEqual([-1, 1]) // 先に見えた方が 0（右上）
    withPeer(world, 'blocked') // R51 で、返事待ちのサブセッションが木の先頭に来る
    await clock.advance(2000)
    expect(await side(n => n.id === 'a1')).toEqual(before)
    expect(await side(n => n.kind === 'session')).toEqual([1, -1])
  })

  test('R122・R124・R126・R127: 一文は同じステップの発話を最優先にし、次のステップでは捨てる。終わったサブエージェントは報告の 1 文目', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    const answers = ['## **仕様**を確認します。そのあと直します', '']
    on('turn.step', async function* (_, e) {
      return { turnId: e.turnId, index: e.index, answer: answers[e.index] ?? '', toolUses: [] } as never
    })
    world.agents = [agentInfo('running')]
    await start($)
    await clock.settle()
    await $.turn.start({ text: '', turnId: 't1' })
    const step = async (index: number) => {
      for await (const _ of $.turn.step({ turnId: 't1', index, model: 'm', messageCount: 1 } as never)) void _
    }
    const main = async () => {
      const ui = await mapView($)
      const n = (await sceneOf(ui)).nodes.find(x => x.id === 'main')
      await ui.unmount()
      return `[${n?.badge?.label}] ${n?.title}`
    }
    await step(0)
    expect(await main()).toBe('[思考中] 仕様を確認します') // R124: 記号を外した先頭の 1 文
    await $.tool.call({ tool: 'Read', file_path: '/repo/docs/design.md' })
    expect(await main()).toBe('[確認中] 仕様を確認します') // 発話を優先し、フェーズはツールで決める
    await step(1)
    expect(await main()).toBe('[思考中] ') // 次のステップでは前の発話とツールを捨てる。決まり文句は出さない（R126）
    await $.tool.call({ tool: 'Edit', file_path: '/repo/api.ts', old_string: 'a', new_string: 'b' })
    expect(await main()).toBe('[編集中] api.ts を編集中') // R125
    // R127: サブエージェントが報告を送ったら、その 1 文目を終わったときの一文にする
    await $.tool.call({ tool: 'SubagentHandback', report: '4 つのファイルを順に読みました。詳しくは以下', agentId: 'a1' } as never)
    world.agents = [agentInfo('completed')]
    await clock.advance(2000)
    const ui = await mapView($)
    const a1 = (await sceneOf(ui)).nodes.find(x => x.id === 'a1')
    expect([a1?.badge, a1?.title, a1?.word]).toEqual([undefined, '4 つのファイルを順に読みました', '完了'])
    await ui.unmount()
  })

  test('R129・R130: 動いているノードと返事待ちのノードはタグの下にフェーズを添え、作業中のタスク（サブエージェントは説明）をインスペクタの一文にする', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', (_, e) => ({ result: e.tool === 'TaskCreate' ? { task: { id: '1', subject: 'README を作成' } } : {} }))
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    on('turn.complete', () => ({ text: '' }))
    world.agents = [agentInfo('running')]
    withPeer(world, 'idle')
    await start($)
    await clock.settle()
    const nodeOf = async (pick: (n: SceneNode) => boolean) => {
      const ui = await mapView($)
      const n = (await sceneOf(ui)).nodes.find(pick)
      await ui.unmount()
      return { badge: n?.badge?.label, title: n?.title }
    }
    const byId = (id: string) => nodeOf(n => n.id === id)
    await $.turn.start({ text: '', turnId: 't1' })
    await $.tool.call({ tool: 'TaskCreate', subject: 'README を作成', description: '' } as never)
    expect(await byId('main')).toEqual({ badge: '計画中', title: 'タスクを整理中' }) // 未着手だけならタスクは出さない
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'in_progress' } as never)
    expect(await byId('main')).toEqual({ badge: '計画中', title: 'README を作成' })
    await $.tool.call({ tool: 'Read', file_path: '/repo/README.md' })
    expect(await byId('main')).toEqual({ badge: '確認中', title: 'README を作成' }) // フェーズは今のツールで変わり、一文はタスクのまま
    const ui = await mapView($)
    const rows = (await graphText(ui)).split('\n').filter(r => r.length >= 40) // 行ごとの Text（入れ子の断片を除く）
    const tagRow = rows.findIndex(r => /(^|\s)main(\s|$)/.test(r) && !r.includes('●')) // 凡例の行ではなく、タグの行
    expect(tagRow).toBeGreaterThan(0)
    expect(rows[tagRow + 1]).toContain('確認中') // 下端の main の下にも 1 行空けて添える
    const rule = rows.findIndex(r => r.startsWith('─'))
    expect(rows.slice(0, rule).some(r => r.includes('README を作成'))).toBe(false) // タスクは図には描かない
    expect(rows[rule + 1]).toMatch(/^main {2}README を作成 +稼働中$/) // インスペクタの 1 行目に出す
    await ui.unmount()
    expect(await byId('a1')).toEqual({ badge: '思考中', title: '調査' }) // サブエージェントはタスクの代わりに説明
    await $.tool.call({ tool: 'Bash', command: 'npm test', agentId: 'a1' })
    expect(await byId('a1')).toEqual({ badge: '実行中', title: '調査' })
    expect((await nodeOf(n => n.kind === 'session')).badge).toBeUndefined() // 入力待ちのサブセッションには添えない
    withPeer(world, 'blocked')
    await clock.advance(2000)
    expect((await nodeOf(n => n.kind === 'session')).badge).toBe('待機') // 返事待ちのサブセッションには添える
    withPeer(world, 'working')
    await clock.advance(2000)
    expect((await nodeOf(n => n.kind === 'session')).badge).toBe('思考中')
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
    world.agents = [agentInfo('completed')]
    withPeer(world, 'idle')
    await clock.advance(2000)
    expect((await byId('main')).badge).toBeUndefined() // 止まったら添えない
    expect((await byId('a1')).badge).toBeUndefined()
    expect((await nodeOf(n => n.kind === 'session')).badge).toBeUndefined()
  })

  test('R76: 地図を出している間も、エージェントの一覧と直近のツールは取り続ける', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    on('tool.call', () => ({ result: {} }))
    await start($)
    await clock.settle()
    let ui = await mapView($)
    await ui.unmount()
    const before = world.agentLists
    world.agents = [agentInfo('running')]
    await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
    await clock.advance(2000)
    expect(world.agentLists).toBe(before + 1)
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Client', key: 'graph' }))?.props.props).toMatchObject({ nodes: expect.arrayContaining([expect.objectContaining({ id: 'a1', radius: 2.2 })]) })
    await ui.press({ key: 'view:tree' })
    expect((await ui.findAll({ type: 'Text' })).some(t => t.text.includes('Bash  ls'))).toBe(true)
    await ui.unmount()
  })
})

// ---- 会話の入れ替わり（R223〜R230）。値はすべて架空 ----

/** session.load が受け取る入力。/rewind は、いまの ID と残すメッセージを渡す */
const CLEAR = { messages: [] }
const BRANCH = { messages: [{ role: 'user', content: '続き' }] } as never
const RESUME = { id: 'self-0009' }
const REWIND = { id: 'self-0001', messages: [] }

describe('会話の入れ替わり', () => {
  /** エージェントの欄を地図に切り替えた画面を開く */
  async function mapViewOf($: Engine) {
    await show($, 'agents')
    return mapView($)
  }
  const file = (path: string, added: number) => ({ path, renamedFrom: null, added, removed: 0, isBinary: false, isUntracked: false })
  /** 選んでいるボタン（variant が primary のもの）の key */
  async function chosen($: Engine, keys: string[]) {
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const picked: string[] = []
    for (const key of keys) if ((await ui.find({ type: 'Button', key }))?.props.variant === 'primary') picked.push(key)
    await ui.unmount()
    return picked
  }

  for (const [name, to] of [['/clear', CLEAR], ['/branch', BRANCH], ['/resume', RESUME]] as const) {
    test(`R223: 右のペインに出しているとき、${name} のあとも閉じずに読み取りを続ける`, async ($, on) => {
      const world = engine(on)
      const clock = mock.clock(on, { now: T0 })
      const swap = swaps(on, world)
      withPeer(world)
      await start($)
      await band($, clock, { columns: 200 })
      swap.during = () => clock.advance(4000) // 入れ替わりの途中で、読み取りの時刻が 2 回来る
      await $.session.load(to)
      expect(world.sessionId).not.toBe('self-0001')
      const reads = () => [world.agentLists, world.usageReads, world.herdrRuns]
      const before = reads()
      const diffs = world.diffs.length
      await clock.advance(4000)
      expect(reads()).toEqual(before.map(n => n + 3)) // 入れ替わった直後と、2 秒ごと
      expect(world.diffs.length).toBe(diffs + 1)
      expect(await band($, clock, { columns: 118 })).toEqual([]) // ペインの分だけ縮んだ幅で描いても、帯へ移らない
      expect([world.opened, world.closed]).toEqual([1, 0])
    })
  }

  test('R223: 引き継いでいる途中で帯が描かれても、ペインの分だけ縮んだ幅を端末の幅と取り違えて帯へ移らない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    const swap = swaps(on, world)
    await start($)
    await band($, clock, { columns: 200 })
    const drawn: string[][] = []
    swap.wrote = async key => {
      if (key === 'seat' || key === 'isOpen') drawn.push(await band($, clock, { columns: 118 }))
    }
    await $.session.load(CLEAR)
    await clock.advance(4000)
    expect(drawn).toEqual([[], []])
    expect([world.opened, world.closed]).toEqual([1, 0])
  })

  test('R223: 帯に出しているときは、入れ替わったあとも帯に出し続ける', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    swaps(on, world)
    await start($)
    await band($, clock, { columns: 120 })
    const closes = world.closed
    await $.session.load(CLEAR)
    await clock.advance(4000)
    expect((await band($, clock, { columns: 120 })).join()).toContain('エージェント')
    expect([world.opened, world.closed]).toEqual([0, closes])
  })

  test('R224: 閉じているときは、入れ替わっても出さず、読み取りも始めない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    swaps(on, world)
    withPeer(world)
    await start($)
    await band($, clock, { columns: 200 })
    await $.command.run(WORK)
    await $.session.load(CLEAR)
    const reads = () => [world.agentLists, world.usageReads, world.herdrRuns, world.diffs.length]
    const before = reads()
    await clock.advance(6000)
    expect(reads()).toEqual(before)
    expect(await band($, clock, { columns: 120 })).toEqual([])
    expect([world.opened, world.closed]).toEqual([1, 1])
  })

  test('R225: 選んだ欄・木か地図か・比較の基準を引き継ぐ。閉じているときも同じ', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    swaps(on, world)
    world.diff = { base: 'HEAD', files: [file('a.ts', 1)] }
    await start($)
    await clock.settle()
    await treeView($)
    await show($, 'diff')
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'base' })
    await ui.unmount()
    const kept = async () => {
      expect(await chosen($, ['tab:tasks', 'tab:agents', 'tab:diff'])).toEqual(['tab:diff'])
      const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
      expect((await ui.find({ type: 'Button', key: 'base' }))?.text).toBe('vs main')
      await ui.unmount()
      expect(world.diffs.at(-1)?.base).toBe('default')
      await show($, 'agents')
      expect(await chosen($, ['view:tree', 'view:map'])).toEqual(['view:tree'])
      await show($, 'diff')
    }
    await $.session.load(CLEAR)
    await clock.settle()
    await kept()
    await $.command.run(WORK) // 閉じる
    await $.session.load(CLEAR)
    await $.command.run(WORK) // 開く
    await clock.settle()
    await kept()
  })

  test('R226: 前の会話のタスク・固定・直近に編集したファイル・main の記録は引き継がない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    swaps(on, world)
    on('tool.call', (_, e) => ({ result: e.tool === 'TaskCreate' ? { task: { id: '1', subject: '前の会話のタスク' } } : {} }) as never)
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    on('turn.complete', () => ({ text: '' }))
    world.diff = { base: 'HEAD', files: [file('big.ts', 9), file('small.ts', 1)] }
    world.patches = { 'big.ts': '@@ -1,1 +1,2 @@\n a\n+big', 'small.ts': '@@ -3 +3 @@\n-x\n+small' }
    await start($)
    await clock.settle()
    const mainNode = async () => {
      const ui = await mapViewOf($)
      const node = (await sceneOf(ui)).nodes.find(n => n.id === 'main')
      await ui.unmount()
      return node
    }
    await $.turn.start({ text: '', turnId: 't1' })
    const fresh = await mainNode()
    await $.tool.call({ tool: 'TaskCreate', subject: '前の会話のタスク', description: '' } as never)
    await $.tool.call({ tool: 'Edit', file_path: '/repo/small.ts', old_string: 'x', new_string: 'small' })
    await show($, 'diff')
    let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'file:small.ts' })
    await clock.settle()
    expect((await ui.find({ type: 'Code' }))?.props.path).toBe('small.ts')
    await ui.unmount()
    ui = await mapViewOf($)
    expect((await sceneOf(ui)).edges.map(e => e.id)).toEqual(['e:main:/repo/small.ts'])
    await ui.unmount()
    expect(await mainNode()).not.toEqual(fresh)
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })

    await $.session.load(CLEAR)
    await clock.settle()
    await $.turn.start({ text: '', turnId: 't2' })
    ui = await mapViewOf($)
    expect((await sceneOf(ui)).edges).toEqual([])
    await ui.unmount()
    expect(await mainNode()).toEqual(fresh) // 直近のツール・一文・鼓動も、始まったときに戻る
    await show($, 'diff')
    await clock.settle()
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Code' }))?.props.path).toBe('big.ts') // 追従に戻り、変更行の最も多いファイルを出す
    expect(await ui.find({ type: 'Text', text: /^（固定）$/ })).toBeUndefined()
    await ui.unmount()
    expect(await texts($, 'tasks')).toContain('タスク一覧なし')
  })

  test('R226: 終わっているサブエージェントは、エンジンの一覧に残っていても出さない。閉じている間に終わったものも同じ', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    swaps(on, world)
    world.agents = [agentInfo('completed')]
    await start($)
    await clock.settle()
    const shown = async () => {
      const ui = await mapViewOf($)
      const ids = (await sceneOf(ui)).nodes.map(n => n.id)
      await ui.unmount()
      return ids
    }
    expect(await shown()).toEqual(['main', 'a1'])
    await $.session.load(CLEAR)
    await clock.advance(4000)
    expect(await shown()).toEqual(['main'])
    world.agents = [agentInfo('completed'), { ...agentInfo('running'), id: 'a2' }]
    await clock.advance(2000)
    expect(await shown()).toEqual(['main', 'a2'])
    await $.command.run(WORK) // 閉じる
    world.agents = [agentInfo('completed'), { ...agentInfo('failed'), id: 'a2' }]
    await $.session.load(CLEAR)
    await $.command.run(WORK) // 開く
    await clock.advance(4000)
    expect(await shown()).toEqual(['main'])
  })

  test('R227: 動いているサブエージェントは、ステップ数・呼び出し数・触ったファイルごと出し続ける', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    swaps(on, world)
    on('tool.call', () => ({ result: {} }))
    world.agents = [agentInfo('running')]
    await start($)
    await clock.settle()
    for (const name of ['x', 'y']) await $.tool.call({ tool: 'Read', file_path: `/repo/${name}.ts`, agentId: 'a1' })
    await $.session.load(CLEAR)
    world.agents = new Error('読めない') // 次の一覧を待たずに出し続けていることを見る
    await clock.settle()
    let ui = await mapViewOf($)
    expect((await sceneOf(ui)).edges.map(e => e.id)).toEqual(expect.arrayContaining(['e:a1:/repo/x.ts', 'e:a1:/repo/y.ts']))
    await ui.unmount()
    await treeView($)
    const shown = await texts($)
    expect(shown.some(t => t.includes('Explore 調査'))).toBe(true)
    expect(shown.some(t => t.includes('⚒2'))).toBe(true)
    expect(shown.some(t => t.includes('Read  y.ts'))).toBe(true)
  })

  test('R227: サブセッションは、経過・直近の一文・ツール・触ったファイルを引き継いで出し続ける', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    swaps(on, world)
    world.herdr = herdrList([['self-0001', 'tA', 'working'], ['s-0002', 'tA', 'working'], ['s-0003', 'tA', 'idle']])
    world.files[`${ROOT}/-repo/s-0003.jsonl`] = `${said('m1', '調べ終わりました', T0)}\n`
    world.files[PEER_LOG] = `${said('m1', '下調べ中です', T0)}\n${use('r1', 'Read', { file_path: '/repo/x.ts' })}\n`
    world.dirs['/home/u/.claude/tasks/s-0002'] = [{ name: '1.json', kind: 'file' }]
    world.files['/home/u/.claude/tasks/s-0002/1.json'] = JSON.stringify({ id: '1', subject: '材料を集める', status: 'in_progress' })
    await start($)
    await clock.advance(40_000)
    await treeView($)
    const look = async () => {
      const ui = await mapViewOf($)
      const edges = (await sceneOf(ui)).edges.map(e => e.id)
      const now = (await sceneOf(ui)).nodes.find(n => n.id === 'peer:s-0002')
      await ui.press({ key: 'view:tree' })
      const clockText = (await ui.find({ type: 'Text', in: 'peer-clock:s-0002' }))?.text
      const lines = (await ui.findAll({ type: 'Text' })).map(t => t.text).filter(t => /材料|x\.ts|調べ|セッション/.test(t))
      await ui.unmount()
      return { edges, title: now?.title, badge: now?.badge, clockText, lines }
    }
    const before = await look()
    expect(before.clockText).toBe('0:40')
    expect(before.edges).toContain('e:peer:s-0002:/repo/x.ts')
    expect(before.lines).toEqual(expect.arrayContaining([' セッション 題 s-0002', '材料を集める', ' · Read  x.ts', ' · 調べ終わりました']))
    await $.session.load(CLEAR)
    world.herdr = { exitCode: 0, stdout: 'not json' } // 次の一覧を待たずに出し続けていることを見る
    expect(await look()).toEqual(before)
  })

  test('R228: ID が同じままの巻き戻しと、取りやめた入れ替えでは、記録も場所も変えない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    const swap = swaps(on, world)
    on('tool.call', () => ({ result: { task: { id: '1', subject: '続きのタスク' } } }) as never)
    world.agents = [agentInfo('completed')]
    await start($)
    await band($, clock, { columns: 200 })
    await $.tool.call({ tool: 'TaskCreate', subject: '続きのタスク', description: '' } as never)
    const same = async () => {
      const lists = world.agentLists
      await clock.advance(4000)
      expect(world.agentLists).toBe(lists + 3) // 読み取りは続ける
      const ui = await mapViewOf($)
      expect((await sceneOf(ui)).nodes.map(n => n.id)).toEqual(['main', 'a1'])
      await ui.unmount()
      expect((await texts($, 'tasks')).some(t => t.includes('続きのタスク'))).toBe(true)
      expect([world.opened, world.closed]).toEqual([1, 0])
    }
    await $.session.load(REWIND)
    await same()
    swap.isRefused = true
    await $.session.load(CLEAR)
    await same()
    expect(world.sessionId).toBe('self-0001')
  })

  test('R229: 引き継ぎに失敗しても、会話の入れ替えは止めない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    const swap = swaps(on, world)
    await start($)
    await band($, clock, { columns: 200 })
    swap.refuse = { get: 'peers' } // 入れ替わる前に読めない
    await $.session.load(CLEAR)
    expect(world.sessionId).toBe('self-new-1')
    swap.refuse = { set: 'isOpen' } // 入れ替わったあとに書けない
    await $.session.load(CLEAR)
    expect(world.sessionId).toBe('self-new-2')
  })

  test('R229: 1 つ書き戻せなくても、残りは引き継いで出し続ける', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    const swap = swaps(on, world)
    await start($)
    await band($, clock, { columns: 200 })
    await show($, 'tasks')
    swap.refuse = { set: 'words' }
    await $.session.load(CLEAR)
    await clock.advance(4000)
    expect(await chosen($, ['tab:tasks', 'tab:agents', 'tab:diff'])).toEqual(['tab:tasks'])
    expect([world.opened, world.closed]).toEqual([1, 0])
  })

  test('R230: /branch のあとに herdr が前のセッション ID を答えても、ペイン ID で自分のタブを見つける', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    swaps(on, world)
    world.env.HERDR_PANE_ID = 'pane-self-0001'
    withPeer(world)
    await start($)
    await clock.settle()
    await treeView($)
    await $.session.load(BRANCH)
    await clock.advance(4000)
    expect((await texts($)).filter(t => t.startsWith(' セッション'))).toEqual([' セッション 題 s-0002']) // 自分の行はサブセッションに数えない
  })

  test('R230: HERDR_PANE_ID が無ければ、入れ替わったあとの新しいセッション ID で自分のタブを見つける', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    swaps(on, world)
    withPeer(world)
    await start($)
    await clock.settle()
    await treeView($)
    await $.session.load(CLEAR)
    world.herdr = herdrList([[world.sessionId, 'tA', 'working'], ['s-0002', 'tA', 'working']])
    await clock.advance(4000)
    expect((await texts($)).filter(t => t.startsWith(' セッション'))).toEqual([' セッション 題 s-0002'])
  })
})
