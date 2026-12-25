// ペインに出す中身を組み立てる純粋な関数。Claude Code の API は知らない。
// 仕様は .scratch/work-pane/spec.md（R 番号はそこを指す）。

import type { AgentSnap, DiffFile, Peer, Task, TaskStatus } from '../types'

export const MAIN = 'main'
/** 差分の欄に出すファイルの上限（R18） */
export const MAX_FILES = 8
/** 直近のツールに添える引数の長さ（R11） */
export const ARG_CHARS = 30

// ---- タスク（R4〜R10） ----

/** R4・R84: すべて完了した一覧にタスクが足されたら、完了した分を外して始め直す（Claude Code の一覧に合わせる） */
export function created(tasks: readonly Task[], id: string, subject: string): Task[] {
  const kept = tasks.length > 0 && tasks.every(t => t.status === 'completed') ? [] : tasks
  return [...kept.filter(t => t.id !== id), { id, subject, status: 'pending' }]
}

export type TaskPatch = { taskId: string; subject?: string; status?: TaskStatus | 'deleted' }

export function updated(tasks: readonly Task[], patch: TaskPatch): Task[] {
  const status = patch.status
  if (status === 'deleted') return tasks.filter(t => t.id !== patch.taskId)
  const known = tasks.some(t => t.id === patch.taskId)
  const base: readonly Task[] = known
    ? tasks
    : [...tasks, { id: patch.taskId, subject: patch.subject ?? patch.taskId, status: 'pending' }]
  return base.map(t =>
    t.id === patch.taskId
      ? { ...t, subject: patch.subject ?? t.subject, status: status ?? t.status }
      : t,
  )
}

/** 数字の ID は数として、それ以外は文字列として比べる */
function byId(a: Task, b: Task): number {
  const x = Number(a.id)
  const y = Number(b.id)
  if (Number.isFinite(x) && Number.isFinite(y)) return x - y
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** タスクの欄に出すもの（R9・R25）: 全件を ID の数の小さい順に、完了数と全数 */
export type TaskView = { list: Task[]; done: number; total: number }

export function taskView(tasks: readonly Task[]): TaskView {
  const sorted = [...tasks].sort(byId)
  return { list: sorted, done: sorted.filter(t => t.status === 'completed').length, total: sorted.length }
}

/** グラフの下の一覧に出すもの（R215・R216）。folded は 1 行に畳んだ完了の件数、rest は末尾にまとめた件数 */
export type TaskGlance = { folded: number; list: Task[]; rest: number }

/** 一覧を出す最小の行数。畳んだ完了・タスク 1 件・「… 他 N 件」が入る */
const GLANCE_MIN_ROWS = 3

/** rows 行に収まる一覧（R215 の決定表）。タスクが無いか、入らなければ null */
export function taskGlance(view: TaskView, rows: number): TaskGlance | null {
  if (view.total === 0) return null // R219
  if (view.total <= rows) return { folded: 0, list: view.list, rest: 0 } // T1
  if (rows < GLANCE_MIN_ROWS) return null // T2
  const open = view.list.filter(t => t.status !== 'completed')
  const left = rows - (view.done > 0 ? 1 : 0)
  if (open.length <= left) return { folded: view.done, list: open, rest: 0 } // T3
  // T4・R216: 「… 他 N 件」に 1 行を使い、作業中を先に選ぶ
  const isActive = (t: Task) => t.status === 'in_progress'
  const picked = new Set([...open.filter(isActive), ...open.filter(t => !isActive(t))].slice(0, left - 1))
  return { folded: view.done, list: open.filter(t => picked.has(t)), rest: open.length - picked.size }
}

// ---- 直近のツール（R11） ----

const ARG_KEYS = ['command', 'pattern', 'file_path', 'notebook_path', 'path', 'url', 'query', 'description', 'prompt', 'subject', 'skill']

function baseName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path
}

/** ツール名と、引数の頭 ARG_CHARS 文字 */
export function brief(tool: string, input: Readonly<Record<string, unknown>>): string {
  const key = ARG_KEYS.find(k => typeof input[k] === 'string' && input[k] !== '')
  const raw = key === undefined ? '' : String(input[key])
  const arg = (key === 'file_path' || key === 'notebook_path' ? baseName(raw) : raw)
    .replace(/\s+/g, ' ')
    .trim()
  const head = arg.length > ARG_CHARS ? `${arg.slice(0, ARG_CHARS - 1)}…` : arg
  return head === '' ? tool : `${tool}  ${head}`
}

// ---- エージェントの木（R12〜R14） ----

const FINISHED = new Set(['completed', 'failed', 'killed'])

export function isFinished(status: string): boolean {
  return FINISHED.has(status)
}

export type AgentRow = {
  id: string
  depth: number
  /** main は 'main'、ほかは「種別 説明」 */
  label: string
  mark: '' | '✓' | '✕'
  tool: string | null
}

function markOf(status: string): AgentRow['mark'] {
  if (status === 'completed') return '✓'
  if (status === 'failed' || status === 'killed') return '✕'
  return ''
}

/** main を根に、parentId で入れ子にした行を深さ優先で並べる。親が見えないものは main の子に置く */
export function tree(
  agents: readonly AgentSnap[],
  tools: Readonly<Record<string, string>>,
  hidden: readonly string[],
): AgentRow[] {
  const shown = agents.filter(a => !hidden.includes(a.id))
  const ids = new Set(shown.map(a => a.id))
  const parentOf = (a: AgentSnap) => (a.parentId !== undefined && ids.has(a.parentId) ? a.parentId : MAIN)
  const rows: AgentRow[] = [{ id: MAIN, depth: 0, label: MAIN, mark: '', tool: tools[MAIN] ?? null }]
  const walk = (parent: string, depth: number) => {
    for (const a of shown.filter(x => parentOf(x) === parent)) {
      rows.push({
        id: a.id,
        depth,
        label: a.description === '' ? a.type : `${a.type} ${a.description}`,
        mark: markOf(a.status),
        tool: tools[a.id] ?? null,
      })
      walk(a.id, depth + 1)
    }
  }
  walk(MAIN, 1)
  return rows
}

/**
 * 一覧を読み直したときの、木の材料（R82・R83）。前回終わっていて今回の一覧から消えたものは、外す（hidden）まで前回の記録のまま残す。
 * エンジンはバックグラウンドのサブエージェントを、人の依頼を待たずに一覧から外すため。動いていたまま消えたものは、終わり方が分からないので残さない。
 * 並びは前回のまま保ち、新しく現れたものを後ろに足す
 */
export function keepDropped(prev: readonly AgentSnap[], next: readonly AgentSnap[], hidden: readonly string[]): AgentSnap[] {
  const latest = new Map(next.map(a => [a.id, a]))
  const kept = prev.flatMap(a => {
    const now = latest.get(a.id)
    if (now !== undefined) return [now]
    return isFinished(a.status) && !hidden.includes(a.id) ? [a] : []
  })
  const known = new Set(prev.map(a => a.id))
  return [...kept, ...next.filter(a => !known.has(a.id))]
}

/** 人の次の依頼で始まる main のターンで外す id（R14）: いま終わっているものを足す */
export function hideFinished(hidden: readonly string[], agents: readonly AgentSnap[]): string[] {
  const more = agents.filter(a => isFinished(a.status) && !hidden.includes(a.id)).map(a => a.id)
  return [...hidden, ...more]
}

/** ノードごとの記録から、会話が入れ替わっても動き続けるもの（サブセッションと、live のサブエージェント）の分を残す（R226・R227） */
export function carried<T>(all: Readonly<Record<string, T>>, live: readonly string[]): Record<string, T> {
  return Object.fromEntries(Object.entries(all).filter(([who]) => who.startsWith('peer:') || live.includes(who)))
}

// ---- 差分（R18） ----

export type DiffSummary = { shown: DiffFile[]; rest: number }

export function summarize(files: readonly DiffFile[], limit = MAX_FILES): DiffSummary {
  const sorted = [...files].sort((a, b) => b.added + b.removed - (a.added + a.removed) || (a.path < b.path ? -1 : 1))
  return { shown: sorted.slice(0, limit), rest: Math.max(0, sorted.length - limit) }
}

// ---- 差分の中身（R18・R92〜R98） ----

/** 中身に出す字数の上限（R98）。Code は 1 回の描画で 10 万字まで */
export const MAX_PATCH_CHARS = 100_000

/** 絶対パスを、作業コピーの根からの相対パスにする。根の外なら null */
export function relativeTo(root: string, path: string): string | null {
  const head = root.endsWith('/') ? root : `${root}/`
  return path.startsWith(head) ? path.slice(head.length) : null
}

/** 中身を出すファイル（R93）。固定したファイル、直近に編集したファイル、変更行の最も多いファイルの順に、一覧にあるものを選ぶ */
export function shownFile(files: readonly DiffFile[], pinned: string | null, edited: string | null): string | null {
  const has = (p: string | null): p is string => p !== null && files.some(f => f.path === p)
  if (has(pinned)) return pinned
  if (has(edited)) return edited
  return summarize(files).shown[0]?.path ?? null
}

/** 一覧に出す行（R18）。上位 8 件に入らない、中身を出しているファイルは 9 行目に足す */
export function diffRows(files: readonly DiffFile[], shown: string | null): DiffSummary {
  const s = summarize(files)
  const extra = shown === null || s.shown.some(f => f.path === shown) ? undefined : files.find(f => f.path === shown)
  return extra === undefined ? s : { shown: [...s.shown, extra], rest: s.rest - 1 }
}

/** 固定したファイルが一覧から消えたら、固定を解く（R96） */
export function keptPin(pinned: string | null, files: readonly DiffFile[]): string | null {
  return pinned !== null && files.some(f => f.path === pinned) ? pinned : null
}

const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/

/**
 * 中身を、閉じたまとまり（hunk）だけにする（R98）。途中で切れた最後のまとまりと、maxChars を超える分を落とし、落としたかを返す。
 * まとまりの行数は見出し（@@ -a,b +c,d @@）の b（前）と d（後）で数える（省略は 1）。` ` は両方、`-` は前、`+` は後に数え、`\` の行は数えない
 */
export function wholeHunks(patch: string, maxChars = MAX_PATCH_CHARS): { text: string; isCut: boolean } {
  const lines = patch.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  const kept: string[] = []
  let chars = 0
  let i = 0
  while (i < lines.length) {
    const head = HUNK.exec(lines[i] as string)
    if (head === null) return { text: kept.join('\n'), isCut: true } // まとまりの外の行。ここから先は読めない
    let before = head[1] === undefined ? 1 : Number(head[1])
    let after = head[2] === undefined ? 1 : Number(head[2])
    let j = i + 1
    for (; j < lines.length && (before > 0 || after > 0); j += 1) {
      const c = (lines[j] as string)[0]
      if (c === ' ') {
        before -= 1
        after -= 1
      } else if (c === '-') before -= 1
      else if (c === '+') after -= 1
      else if (c !== '\\') break
    }
    while (j < lines.length && (lines[j] as string).startsWith('\\')) j += 1 // 末尾の改行なしの印
    if (before > 0 || after > 0) return { text: kept.join('\n'), isCut: true } // 途中で切れている
    const hunk = lines.slice(i, j)
    const size = hunk.reduce((n, l) => n + l.length + 1, 0)
    if (chars + size > maxChars) return { text: kept.join('\n'), isCut: true }
    kept.push(...hunk)
    chars += size
    i = j
  }
  return { text: kept.join('\n'), isCut: false }
}

// ---- サブセッションの 2 行目（R99〜R102） ----

/**
 * Claude Code の保存したタスク（tasks/<セッション ID>/<ID>.json を読んだもの）から、作業中のタスクの言葉を選ぶ（R100）。
 * in_progress のうち ID の数が最も小さいものの activeForm、無ければ subject。読めない形のものは飛ばす
 */
export function activeTask(items: readonly unknown[]): string | null {
  const doing = items
    .map(x => x as { id?: unknown; subject?: unknown; activeForm?: unknown; status?: unknown })
    .filter(x => x.status === 'in_progress' && typeof x.id === 'string')
    .sort((a, b) => byId({ id: a.id as string, subject: '', status: 'pending' }, { id: b.id as string, subject: '', status: 'pending' }))
  for (const x of doing) {
    if (typeof x.activeForm === 'string' && x.activeForm.trim() !== '') return x.activeForm.trim()
    if (typeof x.subject === 'string' && x.subject.trim() !== '') return x.subject.trim()
  }
  return null
}

/** サブセッションの 2 行目に出す言葉（R99）。稼働中で、作業中のタスクか直近のツールがあればそれを、無ければ null（状態の言葉で出す） */
export function peerDoing(status: string, task: string | null, tool: string | null): { task: string | null; tool: string | null } | null {
  const t = task === null || task === '' ? null : task
  const u = tool === null || tool === '' ? null : tool
  if (status !== 'working' || (t === null && u === null)) return null
  return { task: t, tool: u }
}

// ---- 見た目（R24・R25）と動き（R26〜R29） ----

/** スピナーの 10 コマ（R26）と、動きを減らす設定のときの止まったコマ（R30） */
export const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const
export const STILL = '⠹'
export const SPIN_MS = 100
/** 終わったエージェントの行を強調する長さ（R28） */
export const FLASH_MS = 1500
/** 進捗バーが新しい値まで伸びる長さ（R29） */
export const GROW_MS = 300
/** 差分の比率バーの桁数（R24） */
export const RATIO_CELLS = 5

export type RatioBar = { plus: string; minus: string; empty: string }

/** 追加と削除の比で ▰ を塗り分ける。変更行が 0 なら ▱ だけ（R24） */
export function ratioBar(added: number, removed: number, cells = RATIO_CELLS): RatioBar {
  const total = added + removed
  if (total === 0) return { plus: '', minus: '', empty: '▱'.repeat(cells) }
  const plus = Math.round((added / total) * cells)
  return { plus: '▰'.repeat(plus), minus: '▰'.repeat(cells - plus), empty: '' }
}

/** 進捗バーの塗り（R25）。ratio は 0〜1 */
export function fillBar(ratio: number, cells: number): { filled: string; empty: string } {
  const n = Math.max(0, Math.min(cells, Math.round(ratio * cells)))
  return { filled: '█'.repeat(n), empty: '░'.repeat(cells - n) }
}

/** from から to へ duration かけて動くときの、elapsed 時点の値（ease-out）。R29 */
export function approach(from: number, to: number, elapsed: number, duration = GROW_MS): number {
  if (elapsed >= duration) return to
  const t = Math.max(0, elapsed) / duration
  return from + (to - from) * (1 - (1 - t) * (1 - t))
}

/** 前回の一覧では終わっていなかった（または居なかった）のに、今回は終わっているエージェント（R27） */
export function newlyFinished(prev: readonly AgentSnap[], next: readonly AgentSnap[]): string[] {
  const before = new Map(prev.map(a => [a.id, a.status]))
  return next.filter(a => isFinished(a.status) && !isFinished(before.get(a.id) ?? '')).map(a => a.id)
}

/** 終わってから FLASH_MS 以内か（R28） */
export function isFresh(doneAt: number | undefined, now: number): boolean {
  return doneAt !== undefined && now - doneAt < FLASH_MS
}

// ---- 状況（R33〜R43・R50・R57） ----

/** サブセッションの状態の見せ方。clock は経過の出し方（変わってからの m:ss か「N 分前」か、出さないか） */
export type Look = {
  mark: string
  color: string
  word: string
  isSpinning: boolean
  clock: 'elapsed' | 'ago' | 'none'
}

/** サブセッションの状態の見せ方（R50）。status は herdr の agent_status */
export function peerLook(status: string): Look {
  if (status === 'working') return { mark: '', color: 'claude', word: '稼働中', isSpinning: true, clock: 'elapsed' }
  if (status === 'blocked') return { mark: '◆', color: 'permission', word: '返事待ち', isSpinning: false, clock: 'elapsed' }
  if (status === 'done') return { mark: '✓', color: 'success', word: '終わった', isSpinning: false, clock: 'ago' }
  if (status === 'idle') return { mark: '○', color: 'subtle', word: '入力待ち', isSpinning: false, clock: 'ago' }
  return { mark: '?', color: 'subtle', word: '不明', isSpinning: false, clock: 'ago' }
}

/** 返事を待っているサブセッションか（R43・R51） */
export function isAsking(peer: Peer): boolean {
  return peer.status === 'blocked'
}

/** 入力待ちなら最初の行、それ以外は最後の行を出す（R41）。サブセッションは idle・done が入力待ち */
export function isAtRest(status: string): boolean {
  return status === 'idle' || status === 'done'
}

/** 経過を m:ss（1 時間を超えたら h:mm:ss）で（R44・R50） */
export function hms(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  const pad = (n: number) => String(n).padStart(2, '0')
  if (sec < 3600) return `${Math.floor(sec / 60)}:${pad(sec % 60)}`
  return `${Math.floor(sec / 3600)}:${pad(Math.floor((sec % 3600) / 60))}:${pad(sec % 60)}`
}

/** どれだけ前か（R50）。ai-floor の ago() と同じ刻み */
export function ago(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  if (sec < 10) return 'たった今'
  if (sec < 60) return `${sec} 秒前`
  if (sec < 3600) return `${Math.floor(sec / 60)} 分前`
  if (sec < 86400) return `${Math.floor(sec / 3600)} 時間前`
  return `${Math.floor(sec / 86400)} 日前`
}

/** 使ったトークン（R44）。1,000 以上は k、1,000,000 以上は M */
export function tokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1000) return `${Math.floor(n / 1000)}k`
  return String(n)
}

/** 費用（R38・R39）。取れなければ —。コンテキストの使用率は状態行に出ているので出さない（R33） */
export function costText(usd: number | null): string {
  return usd === null ? '—' : `$${usd.toFixed(2)}`
}

/** サブセッションの行。main の子として木に入る（R49） */
export type PeerRow = { id: string; depth: 1; peer: Peer }

/** main の子を、返事待ちのサブセッション → サブエージェント → それ以外のサブセッションの順に並べる（R51） */
export function withPeers(rows: readonly AgentRow[], peers: readonly Peer[]): Array<AgentRow | PeerRow> {
  const asRow = (peer: Peer): PeerRow => ({ id: `peer:${peer.id}`, depth: 1, peer })
  const [main, ...rest] = rows
  const asking = peers.filter(isAsking).map(asRow)
  const others = peers.filter(p => !isAsking(p)).map(asRow)
  return main === undefined ? [...asking, ...others] : [main, ...asking, ...rest, ...others]
}

// ---- 表示幅（全角は 2 マス） ----

/** 端末で 2 マスを使う文字か（East Asian Wide・Fullwidth と絵文字の主な範囲。Ambiguous は 1 マスの端末に合わせて 1） */
function isWide(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0x303e) ||
    (code >= 0x3041 && code <= 0x33ff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0xa000 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  )
}

/** 文字列が端末で使うマス数 */
export function cellsOf(s: string): number {
  let n = 0
  for (const ch of s) n += isWide(ch.codePointAt(0) ?? 0) ? 2 : 1
  return n
}

/** 表示幅が max マスを超えるなら、末尾を … にして max マスに収める */
export function fit(s: string, max: number): string {
  if (cellsOf(s) <= max) return s
  let out = ''
  let used = 0
  for (const ch of s) {
    const w = isWide(ch.codePointAt(0) ?? 0) ? 2 : 1
    if (used + w > max - 1) break
    out += ch
    used += w
  }
  return `${out}…`
}
