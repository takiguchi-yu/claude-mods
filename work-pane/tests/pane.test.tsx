// フックを通した振る舞いのテスト。名前の R 番号は .scratch/work-pane/spec.md を指す。
// 下の on(...) は、プラグインの下にいるエンジンの代わり。
import { describe, expect, mock, test } from 'claude-code/testing'
import type { AgentInfo, On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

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

/** 人が入力欄で /work を打ったときの入力 */
const WORK = { command: 'work', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } } as const

type World = {
  opened: number
  closed: number
  agentLists: number
  diffs: { base: string }[]
  agents: AgentInfo[] | Error
  diff: unknown
  copy: unknown
}

/** エンジンの代わりを置く。返した World で呼ばれた回数を数え、答えを差し替える */
function engine(on: On): World {
  const world: World = {
    opened: 0,
    closed: 0,
    agentLists: 0,
    diffs: [],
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
  on('vcs.detect', () => world.copy as never)
  on('vcs.diff', (_, e) => {
    world.diffs.push({ base: e.base })
    return world.diff as never
  })
  return world
}

/** エージェント一覧の 1 件。木に要らない項目は型に合わせて埋める */
const agentInfo = (status: AgentInfo['status']): AgentInfo => ({ id: 'a1', type: 'Explore', description: '調査', status }) as AgentInfo

async function start($: Engine) {
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
}

async function texts($: Engine): Promise<string[]> {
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
    expect(await texts($)).toContain('· 次: A')
  })
})

describe('タスクの表示', () => {
  test('R4・R5・R9: 作られ更新されたタスクを今・次・済で出す', async ($, on) => {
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
    await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'in_progress' })
    const shown = await texts($)
    expect(shown).toContain('▶ 今: A')
    expect(shown).toContain('· 次: B')
    expect(shown).toContain('✓ 0/2')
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
    expect(await texts($)).toContain('タスク一覧なし')
  })

  test('R10: タスクが無ければ「タスク一覧なし」', async ($, on) => {
    engine(on)
    mock.clock(on)
    await start($)
    expect(await texts($)).toContain('タスク一覧なし')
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
    expect(shown.some(t => t.includes('Explore 調査') && t.includes('Read  vcs.ts'))).toBe(true)
  })

  test('R13・R14: 終わったものに ✓ を付け、main の次のターンで外す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    on('turn.start', (_, e) => ({ turnId: e.turnId }))
    world.agents = [agentInfo('completed')]
    await start($)
    await clock.settle()
    expect((await texts($)).some(t => t.includes('Explore 調査 ✓'))).toBe(true)
    await $.turn.start({ text: 'next', turnId: 't2' })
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

  test('R17: ボタンで HEAD 比と mainline 比を切り替える', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    await start($)
    await clock.settle()
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'base' })
    await clock.settle()
    expect(world.diffs.at(-1)?.base).toBe('default')
    await ui.unmount()
    expect((await texts($)).some(t => t.includes('mainline 比'))).toBe(true)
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
    const shown = await texts($)
    expect(shown).toContain('test/a.test.ts  +30 -0  (新規)')
    expect(shown).toContain('src/a.ts  +12 -3')
  })

  test('R19: Git でなければ理由を出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.copy = null
    await start($)
    await clock.settle()
    expect(await texts($)).toContain('差分なし（Git の作業コピーではない）')
  })

  test('R19: unknown が返れば理由を出す', async ($, on) => {
    const world = engine(on)
    const clock = mock.clock(on)
    world.diff = { unknown: 'timed out' }
    await start($)
    await clock.settle()
    expect(await texts($)).toContain('差分なし（timed out）')
  })

  test('R20: 変更が 0 件なら「変更なし」', async ($, on) => {
    engine(on)
    const clock = mock.clock(on)
    await start($)
    await clock.settle()
    expect(await texts($)).toContain('変更なし')
  })
})

describe('再読み込み', () => {
  test('R21: 前の読み込みで置いたタスクと比較の基準を引き継ぐ', async ($, on) => {
    engine(on)
    mock.clock(on)
    on('state.get', (_, e) => {
      if (e.key === 'tasks') return { value: { value: { shape: 'tasks-1', value: [{ id: '1', subject: 'A', status: 'in_progress' }] }, version: 1 } }
      if (e.key === 'base') return { value: { value: { shape: 'base-1', value: 'default' }, version: 1 } }
      return { value: { value: undefined, version: 0 } }
    })
    const shown = await texts($)
    expect(shown).toContain('▶ 今: A')
    expect(shown.some(t => t.includes('mainline 比'))).toBe(true)
  })
})
