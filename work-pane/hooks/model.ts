// ペインに出す中身を組み立てる純粋な関数。Claude Code の API は知らない。
// 仕様は .scratch/work-pane/spec.md（R 番号はそこを指す）。

import type { AgentSnap, DiffFile, Task, TaskStatus } from '../types'

export const MAIN = 'main'
/** 差分の欄に出すファイルの上限（R18） */
export const MAX_FILES = 8
/** 直近のツールに添える引数の長さ（R11） */
export const ARG_CHARS = 30

// ---- タスク（R4〜R10） ----

export function created(tasks: readonly Task[], id: string, subject: string): Task[] {
  return [...tasks.filter(t => t.id !== id), { id, subject, status: 'pending' }]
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

export type TaskView = { now: Task[]; next: Task | null; done: number; total: number }

export function taskView(tasks: readonly Task[]): TaskView {
  const sorted = [...tasks].sort(byId)
  return {
    now: sorted.filter(t => t.status === 'in_progress'),
    next: sorted.find(t => t.status === 'pending') ?? null,
    done: sorted.filter(t => t.status === 'completed').length,
    total: sorted.length,
  }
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

/** main の新しいターンで外す id（R14）: いま終わっているものを足す */
export function hideFinished(hidden: readonly string[], agents: readonly AgentSnap[]): string[] {
  const more = agents.filter(a => isFinished(a.status) && !hidden.includes(a.id)).map(a => a.id)
  return [...hidden, ...more]
}

// ---- 差分（R18） ----

export type DiffSummary = { shown: DiffFile[]; rest: number }

export function summarize(files: readonly DiffFile[], limit = MAX_FILES): DiffSummary {
  const sorted = [...files].sort((a, b) => b.added + b.removed - (a.added + a.removed) || (a.path < b.path ? -1 : 1))
  return { shown: sorted.slice(0, limit), rest: Math.max(0, sorted.length - limit) }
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
