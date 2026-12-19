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
