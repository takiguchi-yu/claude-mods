// フックを通した振る舞いのテスト。名前の R 番号は .scratch/work-pane/spec.md を指す。
// 下の on(...) は、プラグインの下にいるエンジンの代わり。
import { describe, expect, mock, test } from 'claude-code/testing'
import type { AgentInfo, On } from 'claude-code'
import type { Engine } from 'claude-code/testing'
import { cellsOf } from '../hooks/model'

const PANE = {
  plugin: 'work-pane',
  component: 'Pane',
  requestId: 'work-pane',
  props: {
    title: '作業のいま',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

/** ログの置き場（架空） */
const ROOT = '/home/u/.claude/projects'
const bytes = (text: string) => new TextEncoder().encode(text)
/** fatal を付けると、文字の途中から始まるバイト列で失敗する。mod の型には options が無いので広げて呼ぶ */
const Decoder = TextDecoder as unknown as new (label: string, options: { fatal: boolean }) => { decode: (b: Uint8Array) => string }
const decode = (b: Uint8Array, isStrict: boolean) => new Decoder('utf-8', { fatal: isStrict }).decode(b)

/** 人が入力欄で /work を打ったときの入力 */
const WORK = { command: 'work', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } } as const

type World = {
  sessionId: string
  info: { transcriptPath: string; state?: { status: 'busy' | 'waiting' | 'idle'; waitingFor?: string } }
  usage: { cost?: { usd: number }; context: { window: number; percent?: number } } | Error
  /** パスごとの中身。fs.stat・fs.read・fs.exists が読む */
  files: Record<string, string>
  dirs: Record<string, { name: string; kind: 'dir' | 'file' }[]>
  herdr: { exitCode: number; stdout: string } | Error
  herdrRuns: number
  usageReads: number
  /** 読み手が UTF-8 の文字の途中から読むのを拒むか */
  isStrict: boolean
  opened: number
  closed: number
  agentLists: number
  diffs: { base: string; paths?: readonly string[]; isStatOnly?: boolean }[]
  /** ファイルごとの中身（vcs.diff を isStatOnly: false で呼ばれたときに返す） */
  patches: Record<string, string>
  agents: AgentInfo[] | Error
  diff: unknown
  copy: unknown
}

/** エンジンの代わりを置く。返した World で呼ばれた回数を数え、答えを差し替える */
function engine(on: On): World {
  const world: World = {
    sessionId: 'self-0001',
    info: { transcriptPath: `${ROOT}/-repo/self-0001.jsonl` },
    usage: { context: { window: 200000 } },
    files: {},
    dirs: {},
    herdr: new Error('herdr: command not found'),
    herdrRuns: 0,
    usageReads: 0,
    isStrict: false,
    opened: 0,
    closed: 0,
    agentLists: 0,
    diffs: [],
    patches: {},
    agents: [],
    diff: { base: 'HEAD', files: [] },
    copy: { vcs: 'git', root: '/repo', mainRoot: null, revision: null, branch: 'main', defaultBranch: 'main', remote: null },
  }
  on('command.register', () => ({ value: { command: 'work' } }))
  on('ui.open', () => {
    world.opened += 1
    return { value: { isPlaced: true } }
  })
  on('ui.close', () => {
    world.closed += 1
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('agent.list', () => {
    world.agentLists += 1
    if (world.agents instanceof Error) throw world.agents
    return { value: world.agents }
  })
  on('session.id', () => ({ value: world.sessionId }))
  on('session.info', () => ({ value: world.info as never }))
  on('session.usage', () => {
    world.usageReads += 1
    if (world.usage instanceof Error) throw world.usage
    return { value: world.usage as never }
  })
  on('fs.stat', (_, e) => {
    const text = world.files[e.path]
    if (text === undefined) throw new Error(`ENOENT: ${e.path}`)
    return { value: { kind: 'file', size: bytes(text).length, mtimeMs: 0, isLink: false } }
  })
  on('fs.read', (_, e) => {
    const text = world.files[e.path]
    if (text === undefined) throw new Error(`ENOENT: ${e.path}`)
    const all = bytes(text)
    const from = e.offset ?? 0
    return { value: decode(all.subarray(from, from + (e.length ?? all.length)), world.isStrict) }
  })
  on('fs.exists', (_, e) => ({ value: world.files[e.path] !== undefined || world.dirs[e.path] !== undefined }))
  on('fs.list', (_, e) => ({ value: (world.dirs[e.path] ?? []) as never }))
  on('process.run', () => {
    world.herdrRuns += 1
    if (world.herdr instanceof Error) throw world.herdr
    return { value: { ...world.herdr, stderr: '' } as never }
  })
  on('vcs.detect', () => world.copy as never)
  on('vcs.diff', (_, e) => {
    world.diffs.push({ base: e.base, ...(e.paths === undefined ? {} : { paths: e.paths }), ...(e.isStatOnly === undefined ? {} : { isStatOnly: e.isStatOnly }) })
    if (e.isStatOnly === false) {
      const listed = (world.diff as { files?: { path: string }[] }).files ?? []
      const files = listed
        .filter(f => e.paths === undefined || e.paths.includes(f.path))
        .map(f => ({ ...f, ...(world.patches[f.path] === undefined ? {} : { patch: world.patches[f.path] }) }))
      return { base: 'HEAD', files } as never
    }
    return world.diff as never
  })
  return world
}

/** エージェント一覧の 1 件。木に要らない項目は型に合わせて埋める */
const agentInfo = (status: AgentInfo['status']): AgentInfo => ({ id: 'a1', type: 'Explore', description: '調査', status }) as AgentInfo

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

describe('ペインの開閉', () => {
  test('R1: セッションが始まったらペインを開く', async ($, on) => {
    const world = engine(on)
    mock.clock(on)
    await start($)
    expect(world.opened).toBe(1)
  })

  test('R2: /work で開いていれば閉じ、閉じていれば開く', async ($, on) => {
    const world = engine(on)
    mock.clock(on)
    await start($)
    await $.command.run(WORK)
    expect(world.closed).toBe(1)
    await $.command.run(WORK)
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
    let ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /^✓ Explore 調査$/, in: 'done:a1' }))?.text).toBe('✓ Explore 調査')
    await ui.unmount()
    ui = await mapView($, 90)
    expect(await ui.find({ type: 'Client', key: 'edge:a1:/repo/herdr.ts' })).toBeDefined()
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
    expect(await texts($)).toContain(' · 前の一文')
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

describe('地図', () => {
  test('R60・R61・R62: 既定はツリー。ツリーとグラフのボタンを並べて出している方を強調し、m で入れ替え、選んだ方を覚える', async ($, on) => {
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
      ['ツリー', 'primary', null],
      ['グラフ', null, 'm'], // キー m は出していない方に付く
    ])
    expect(await ui.find({ type: 'Text', text: 'このターンに触ったファイルはまだありません' })).toBeUndefined()
    await ui.press({ key: 'view:map' })
    expect(await look()).toEqual([
      ['ツリー', null, 'm'],
      ['グラフ', 'primary', null],
    ])
    expect(await ui.find({ type: 'Text', text: 'このターンに触ったファイルはまだありません' })).toBeDefined()
    await ui.press({ key: 'view:map' }) // 出している方を押しても変わらない
    expect((await look())[1]?.[1]).toBe('primary')
    await ui.unmount()
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' }) // R61: 開き直してもグラフのまま
    expect((await look())[1]?.[1]).toBe('primary')
    await ui.press({ key: 'view:tree' })
    expect((await look())[0]?.[1]).toBe('primary')
    await ui.unmount()
  })

  test('R63・R64・R69・R70: 成功した呼び出しのファイルを、読んだ線と書いた線でエージェントにつなぐ', async ($, on) => {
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
    expect((await ui.find({ type: 'Client', key: 'edge:main:/repo/model.ts' }))?.props.props).toMatchObject({ text: '○───', color: 'subtle' })
    expect((await ui.find({ type: 'Client', key: 'edge:a1:/repo/herdr.ts' }))?.props.props).toMatchObject({ text: '━━━○', color: 'diffAdded' })
    expect(await ui.find({ type: 'Client', key: 'edge:main:/repo/denied.ts' })).toBeUndefined()
    expect(await ui.find({ type: 'Client', key: 'edge:main:/repo/broken.ts' })).toBeUndefined()
    expect((await ui.findAll({ type: 'Client' })).filter(c => c.key?.startsWith('edge:'))).toHaveLength(2)
    expect(await ui.find({ type: 'Client', key: 'map-spin:a1' })).toBeDefined() // R70: 動いているエージェントはスピナー
    expect(await ui.find({ type: 'Text', text: /^ Explore 調査/ })).toBeDefined()
    await ui.unmount()
  })

  test('R72: 記録した直後の線は 1 秒だけ claude の色で光り、そのあと元の色に戻る。動きを減らす設定では光らない', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' })
    let ui = await mapView($)
    expect((await ui.find({ type: 'Text', in: 'edge:main:/repo/a.ts' }))?.props.color).toBe('claude')
    await ui.advance(1000)
    expect((await ui.find({ type: 'Text', in: 'edge:main:/repo/a.ts' }))?.props.color).toBe('diffAdded')
    await ui.unmount()
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'b', new_string: 'c' })
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.setMotionReduced(true)
    expect((await ui.find({ type: 'Text', in: 'edge:main:/repo/a.ts' }))?.props.color).toBe('diffAdded')
    await ui.unmount()
    const plain = await $.ui.mount({ ...PANE, surface: 'vscode' }) // Client の無い画面では光らせずに線だけ出す
    expect(await plain.find({ type: 'Client' })).toBeUndefined()
    expect((await plain.find({ type: 'Text', text: '━━' }))?.props.color).toBe('diffAdded')
    await plain.unmount()
  })

  test('R103: 光っている 1 秒の間に、書いた線はノードから ○ へ、読んだ線は ○ からノードへ点が 1 回進む', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' })
    await $.tool.call({ tool: 'Read', file_path: '/repo/b.ts' })
    const ui = await mapView($)
    const dot = async (key: string) => (await ui.find({ type: 'Text', text: /^[•●]$/, in: key }))?.text
    expect(await dot('edge:main:/repo/a.ts')).toBe('•') // 書いた: ノードの側から
    expect(await dot('edge:main:/repo/b.ts')).toBe('●') // 読んだ: ○ の上から
    await ui.advance(950)
    expect(await dot('edge:main:/repo/a.ts')).toBe('●')
    expect(await dot('edge:main:/repo/b.ts')).toBe('•')
    await ui.advance(100)
    expect(await dot('edge:main:/repo/a.ts')).toBeUndefined()
    expect((await ui.find({ type: 'Text', in: 'edge:main:/repo/a.ts' }))?.props.color).toBe('diffAdded')
    await ui.unmount()
  })

  test('R104・R105: 動いているエージェントへの線に、4 マスおきの点を 0.25 秒に 1 マス流す。動きを減らす設定と Client の無い画面では流さない', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on, { now: T0 })
    world.agents = [agentInfo('running')]
    await start($)
    await clock.settle()
    const ui = await mapView($)
    const cells = (await ui.findAll({ type: 'Client' })).filter(c => c.key?.startsWith('trunk:a1~'))
    expect(cells.length).toBeGreaterThan(1)
    const dots = async () => {
      const out: number[] = []
      for (const c of cells) if ((await ui.find({ type: 'Text', in: c.key }))?.text === '•') out.push(Number(c.key?.split('~')[1]))
      return out.sort((a, b) => a - b)
    }
    const frame = Math.floor(T0 / 250)
    const expected = (f: number) => cells.map(c => Number(c.key?.split('~')[1])).filter(i => (((i - f) % 4) + 4) % 4 === 0).sort((a, b) => a - b)
    expect(await dots()).toEqual(expected(frame))
    await ui.advance(250)
    expect(await dots()).toEqual(expected(frame + 1))
    await ui.setMotionReduced(true)
    expect(await dots()).toEqual([])
    await ui.unmount()
    const plain = await $.ui.mount({ ...PANE, surface: 'vscode' })
    if ((await plain.find({ type: 'Button', key: 'view:map' }))?.props.variant !== 'primary') await plain.press({ key: 'view:map' })
    expect(await plain.find({ type: 'Client' })).toBeUndefined()
    expect(await plain.find({ type: 'Text', text: '•' })).toBeUndefined()
    await plain.unmount()
  })

  /** key で始まる線の Client（行ごとに分かれる）に出ている点の数 */
  async function dotsOn(ui: Awaited<ReturnType<typeof mapView>>, key: string): Promise<number> {
    let n = 0
    for (const c of await ui.findAll({ type: 'Client' })) {
      if (c.key !== key && !c.key?.startsWith(`${key}~`)) continue
      n += (await ui.findAll({ type: 'Text', text: /^[•●]$/, in: c.key })).length
    }
    return n
  }

  /** key で始まる線の Client ごとの文字（点の位置の見比べに使う） */
  async function lineOn(ui: Awaited<ReturnType<typeof mapView>>, key: string): Promise<string[]> {
    const out: string[] = []
    for (const c of await ui.findAll({ type: 'Client' })) {
      if (c.key !== key && !c.key?.startsWith(`${key}~`)) continue
      out.push((await ui.findAll({ type: 'Text', in: c.key })).map(t => t.text).join('|'))
    }
    return out
  }

  test('R106・R107・R110・R105: main はターンの途中だけ、最後に触ったファイルの線に点を流し続け、ターンが終わったら止める', async ($, on) => {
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
    const props = async (key: string) => (await ui.find({ type: 'Client', key }))?.props.props
    expect(await props('edge:main:/repo/b.ts')).toMatchObject({ isLive: true })
    expect(await props('edge:main:/repo/a.ts')).toMatchObject({ isLive: false })
    expect(await dotsOn(ui, 'edge:main:/repo/b.ts')).toBeGreaterThan(0)
    expect(await dotsOn(ui, 'edge:main:/repo/a.ts')).toBe(0) // R110: 最後でない線は流し続けない
    const before = await dotsOn(ui, 'edge:main:/repo/b.ts')
    await ui.advance(5000)
    expect(await dotsOn(ui, 'edge:main:/repo/b.ts')).toBe(before) // 5 秒後も流れている
    const shown = await lineOn(ui, 'edge:main:/repo/b.ts')
    await ui.advance(250)
    expect(await lineOn(ui, 'edge:main:/repo/b.ts')).not.toEqual(shown) // 0.25 秒ごとに点が進む
    // R105: 動きを減らす設定では流さない
    await ui.setMotionReduced(true)
    expect(await dotsOn(ui, 'edge:main:/repo/b.ts')).toBe(0)
    await ui.setMotionReduced(false)
    expect(await dotsOn(ui, 'edge:main:/repo/b.ts')).toBeGreaterThan(0)
    // R107: ターンが終わったら止める
    await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
    await ui.advance(300)
    expect(await props('edge:main:/repo/b.ts')).toMatchObject({ isLive: false })
    expect(await dotsOn(ui, 'edge:main:/repo/b.ts')).toBe(0)
    await ui.unmount()
  })

  test('R110: 流し続けていない線は、同じファイルにまた触れるたびに 1 回流す', async ($, on) => {
    engine(on)
    const clock = mock.clock(on, { now: T0 })
    on('tool.call', () => ({ result: {} }))
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
    const ui = await mapView($)
    expect(await dotsOn(ui, 'edge:main:/repo/a.ts')).toBe(1)
    await ui.advance(1100)
    expect(await dotsOn(ui, 'edge:main:/repo/a.ts')).toBe(0)
    await clock.advance(2000)
    await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
    expect(await dotsOn(ui, 'edge:main:/repo/a.ts')).toBe(1)
    await ui.advance(1100)
    expect(await dotsOn(ui, 'edge:main:/repo/a.ts')).toBe(0)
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
    const props = async (key: string) => (await ui.find({ type: 'Client', key }))?.props.props
    // R66: 読み込む前の呼び出しは光らせない。R111: 稼働中になったのを見つけた時刻より前なので、流し続けもしない
    expect(await props('edge:peer:s-0003:/repo/old.ts')).toMatchObject({ isFresh: false, isLive: false })
    expect(await props('edge:peer:s-0003:/repo/older.ts')).toMatchObject({ isFresh: false, isLive: false })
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
    expect(await props('edge:peer:s-0002:/repo/a.ts')).toMatchObject({ isFresh: true, isLive: false })
    expect(await props('edge:peer:s-0002:/repo/b.ts')).toMatchObject({ isFresh: true, isLive: true })
    await ui.unmount()

    // R108: 記録の並び（初めて触った順）と、触った順が違っても、ログで後ろに現れた方を最後とする
    world.files[`${ROOT}/-repo/s-0002.jsonl`] += [useAt('n3', 'Read', { file_path: '/repo/c.ts' }, T0 + 2500), useAt('n4', 'Read', { file_path: '/repo/a.ts' }, T0 + 2600), ''].join('\n')
    await clock.advance(2000)
    ui = await mapView($, 90)
    expect(await props('edge:peer:s-0002:/repo/a.ts')).toMatchObject({ isLive: true })
    expect(await props('edge:peer:s-0002:/repo/c.ts')).toMatchObject({ isLive: false })
    await ui.unmount()

    // R107: 入力待ちになったら止める
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0002', 'tA', 'idle', '新入り', '/repo'],
      ['s-0003', 'tA', 'working', '古参', '/repo'],
    ])
    await clock.advance(2000)
    ui = await mapView($, 90)
    expect(await props('edge:peer:s-0002:/repo/a.ts')).toMatchObject({ isLive: false })
    await ui.unmount()

    // R111: また稼働中になっても、そのあとで触るまでは、前の稼働で最後に読んだ a.ts を流さない
    world.herdr = herdrList([
      ['self-0001', 'tA', 'working'],
      ['s-0002', 'tA', 'working', '新入り', '/repo'],
      ['s-0003', 'tA', 'working', '古参', '/repo'],
    ])
    await clock.advance(2000)
    ui = await mapView($, 90)
    expect(await props('edge:peer:s-0002:/repo/a.ts')).toMatchObject({ isLive: false })
    await ui.unmount()
    world.files[`${ROOT}/-repo/s-0002.jsonl`] += [useAt('n5', 'Read', { file_path: '/repo/c.ts' }, T0 + 8500), ''].join('\n')
    await clock.advance(2000)
    ui = await mapView($, 90)
    expect(await props('edge:peer:s-0002:/repo/c.ts')).toMatchObject({ isLive: true })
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
    expect(await ui.find({ type: 'Client', key: `edge:peer:s-0003:${name(13)}` })).toBeDefined()
    expect(await ui.find({ type: 'Client', key: `edge:peer:s-0003:${name(0)}` })).toBeUndefined()
    expect(await ui.find({ type: 'Client', key: `edge:peer:s-0003:${name(1)}` })).toBeUndefined()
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
    expect((await ui.find({ type: 'Client', key: 'edge:main:/repo/a.ts' }))?.props.props).toMatchObject({ isLive: false })
    await ui.unmount()
    await clock.advance(10)
    await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
    ui = await mapView($)
    expect((await ui.find({ type: 'Client', key: 'edge:main:/repo/a.ts' }))?.props.props).toMatchObject({ isLive: true })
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
    const peerEdge = 'edge:peer:s-0002:/repo/README.md'
    let ui = await mapView($, 90)
    // R66: 読み込み直後の 1 回目に見つけたものは光らせない
    expect((await ui.find({ type: 'Client', key: peerEdge }))?.props.props).toMatchObject({ isFresh: false })
    expect(await ui.find({ type: 'Text', text: /^ セッション 下調べ役/ })).toBeDefined()
    await ui.unmount()

    // 2 回目以降に見つけたものは見つけた時刻で記録し、同じ id は数え直さない
    world.files[peerLog] += `${use('tu2', 'Edit', { file_path: '/repo/herdr.ts', old_string: 'a', new_string: 'b' })}\n`
    await clock.advance(2000)
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Client', key: 'edge:peer:s-0002:/repo/herdr.ts' }))?.props.props).toMatchObject({ color: 'diffAdded', isFresh: true })
    expect((await ui.find({ type: 'Client', key: peerEdge }))?.props.props).toMatchObject({ isFresh: false })
    await ui.unmount()

    // R77: 人の依頼でないもの（サブエージェントの報告など）で始まったターンでは、記録を残す
    await $.turn.start({ text: '', turnId: 't2' })
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Client', key: 'edge:main:/repo/model.ts' })).toBeDefined()
    await ui.unmount()

    // R67: サブセッションに人の依頼が来たら、それより前の記録を消す
    world.files[peerLog] += `${asked('u1', '次はこれ')}\n${use('tu3', 'Read', { file_path: '/repo/spec.md' })}\n`
    await clock.advance(2000)
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect(await ui.find({ type: 'Client', key: peerEdge })).toBeUndefined()
    expect(await ui.find({ type: 'Client', key: 'edge:peer:s-0002:/repo/spec.md' })).toBeDefined()
    await ui.unmount()

    // R66・R67: ログを重ねて読み直しても、一度区切った依頼で区切り直さず、記録済みの線を光らせ直さない
    await clock.advance(4000) // 2 秒ごとの読み取りが、次の advance の終わりちょうどに来るように合わせる
    world.files[peerLog] += `${use('tu4', 'Read', { file_path: '/repo/types.ts' })}\n`
    await clock.advance(2000)
    ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await ui.find({ type: 'Client', key: 'edge:peer:s-0002:/repo/spec.md' }))?.props.props).toMatchObject({ isFresh: false })
    expect((await ui.find({ type: 'Client', key: 'edge:peer:s-0002:/repo/types.ts' }))?.props.props).toMatchObject({ isFresh: true })
    await ui.unmount()
  })

  test('R74: 欄の内側が 50 桁に満たなければ、ファイルごとの 1 行で出す', async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    on('tool.call', () => ({ result: {} }))
    await start($)
    await clock.settle()
    await $.tool.call({ tool: 'Read', file_path: '/repo/model.ts' })
    // 線の Client は文字を持たないので、行の文字は「名前 印 件名」が左端から始まるか、main を中央に寄せた位置から始まるかで見分ける
    let ui = await mapView($, 53) // 内側 49
    expect((await ui.find({ type: 'Box', key: 'map:0' }))?.text).toBe('model.ts  ● main')
    await ui.unmount()
    ui = await mapView($, 54) // 内側 50
    expect((await ui.find({ type: 'Box', key: 'map:0' }))?.text).toBe('        model.ts  ● main')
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
    const side = async (text: string) => {
      const ui = await mapView($, 90)
      const rows: string[] = []
      for (let i = 0; ; i += 1) {
        const box = await ui.find({ type: 'Box', key: `map:${i}` })
        if (box === undefined) break
        rows.push(box.text)
      }
      await ui.unmount()
      const at = (t: string) => {
        const row = rows.findIndex(r => r.includes(t))
        return { row, col: cellsOf((rows[row] ?? '').slice(0, (rows[row] ?? '').indexOf(t))) }
      }
      const m = at('● main')
      const w = at(text)
      return [Math.sign(w.row - m.row), Math.sign(w.col - (m.col + 3))]
    }
    const before = await side('Explore 調査')
    expect(before).toEqual([-1, 1]) // 先に見えた方が 0（右上）
    withPeer(world, 'blocked') // R51 で、返事待ちのサブセッションが木の先頭に来る
    await clock.advance(2000)
    expect(await side('Explore 調査')).toEqual(before)
    expect(await side('セッション')).toEqual([1, -1])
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
    expect(await ui.find({ type: 'Client', key: 'map-spin:a1' })).toBeDefined()
    await ui.press({ key: 'view:tree' })
    expect((await ui.findAll({ type: 'Text' })).some(t => t.text.includes('Bash  ls'))).toBe(true)
    await ui.unmount()
  })
})
