// テストで使う、プラグインの下にいるエンジンの代わりと、描かせる場所。pane.test.tsx と neon.test.tsx が使う。
import type { AgentInfo, On } from 'claude-code'

export const PANE = {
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
export const ROOT = '/home/u/.claude/projects'
export const bytes = (text: string) => new TextEncoder().encode(text)
/** fatal を付けると、文字の途中から始まるバイト列で失敗する。mod の型には options が無いので広げて呼ぶ */
const Decoder = TextDecoder as unknown as new (label: string, options: { fatal: boolean }) => { decode: (b: Uint8Array) => string }
export const decode = (b: Uint8Array, isStrict: boolean) => new Decoder('utf-8', { fatal: isStrict }).decode(b)

/** 人が入力欄で /work を打ったときの入力 */
export const WORK = { command: 'work', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } } as const

export type World = {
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
  /** ペインを閉じる操作を失敗させるか */
  isCloseBroken: boolean
  agentLists: number
  diffs: { base: string; paths?: readonly string[]; isStatOnly?: boolean }[]
  /** ファイルごとの中身（vcs.diff を isStatOnly: false で呼ばれたときに返す） */
  patches: Record<string, string>
  agents: AgentInfo[] | Error
  diff: unknown
  copy: unknown
}

/** エンジンの代わりを置く。返した World で呼ばれた回数を数え、答えを差し替える */
export function engine(on: On): World {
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
    isCloseBroken: false,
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
  on('ui.close', (_, e) => {
    if (world.isCloseBroken) throw new Error('busy')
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
export const agentInfo = (status: AgentInfo['status']): AgentInfo => ({ id: 'a1', type: 'Explore', description: '調査', status }) as AgentInfo
