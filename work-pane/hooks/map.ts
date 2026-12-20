// 地図の材料（R63・R71・R74・R79・R106）: 記録したファイル、出すノードとファイルの選び方、エージェントの置き場、
// いま扱っているファイル。点字の図は scene.ts が組み立て、graph.tsx が描く。ここには Client の無い画面の 1 行ずつの形（R74）だけを残す。
// 同じファイルは触ったエージェントごとに出す（どのノードの並びに属するかで、置き場と線が決まるため）。
import type { Phase } from './doing'
import type { Touch } from '../types'
import { cellsOf, fit } from './model'

/** 全体で出すファイルの上限（R71） */
export const MAX_MAP_FILES = 12
/** 出すエージェントの上限（main を除く。R71） */
export const MAX_MAP_AGENTS = 6
/** 線を光らせる長さ（R72）。点もこの間に端から端まで流す（R103） */
export const GLOW_MS = 1000
/** 流し続ける点が 1 桁進む間（R104・R106） */
export const TRUNK_MS = 250
/** 流し続ける点の間隔（桁。R104・R106） */
export const TRUNK_GAP = 4
/** エージェントの置き場の数（R68） */
export const SLOT_COUNT = 6

const READERS: Readonly<Record<string, string>> = { Read: 'file_path', Grep: 'path' }
const WRITERS: Readonly<Record<string, string>> = { Edit: 'file_path', Write: 'file_path', NotebookEdit: 'notebook_path' }

/** 人が送った依頼の出どころ（R65）。端末で打ったもの・スマホから・Slack から本人が呼んだもの */
const HUMAN_ORIGINS = new Set(['composer', 'bridge', 'slack-ping'])

/** その依頼で地図の記録を区切るか（R65・R77）。サブエージェントの報告（peer）や通知では区切らない */
export function isHumanAsk(originKind: string): boolean {
  return HUMAN_ORIGINS.has(originKind)
}

/** ツールの呼び出しから、触ったファイルと、読んだか書いたかを決める（R63）。ファイルでなければ null */
export function touchOf(tool: string, input: Readonly<Record<string, unknown>>): { path: string; kind: Touch['kind'] } | null {
  const readKey = READERS[tool]
  const writeKey = WRITERS[tool]
  const key = readKey ?? writeKey
  if (key === undefined) return null
  const path = input[key]
  if (typeof path !== 'string' || path === '') return null
  // Grep の path はフォルダのこともある。最後の / の後に . があるものだけファイルとみなす
  if (tool === 'Grep' && !path.slice(path.lastIndexOf('/') + 1).includes('.')) return null
  return { path, kind: writeKey === undefined ? 'read' : 'write' }
}

/** 記録に 1 つ足す。同じパスは初めて触った位置のまま時刻を更新し、一度書いたら書いたままにする */
export function addTouch(list: readonly Touch[], t: Touch): Touch[] {
  const i = list.findIndex(x => x.path === t.path)
  if (i < 0) return [...list, t]
  const old = list[i] as Touch
  const merged: Touch = { path: t.path, kind: old.kind === 'write' ? 'write' : t.kind, at: Math.max(old.at, t.at) }
  return list.map((x, j) => (j === i ? merged : x))
}

export type Mark = { kind: 'spin' } | { kind: 'text'; text: string; color: string }
/**
 * 地図のノードの材料。label は Client の無い画面（R74）に出す件名。
 * isRunning は動いているか。無ければ印がスピナーかで決める（main は印が動かないので、ターンの途中かを渡す）。
 * since は今回動き出した時刻（R106）。無ければ問わない。
 * kind・type はタグと色（R69・R70）、title・word・detail はインスペクタ（R115）に使う
 */
export type MapNode = {
  id: string
  mark: Mark
  label: string
  isDim?: boolean
  isRunning?: boolean
  since?: number
  touches: readonly Touch[]
  kind?: 'main' | 'session' | 'agent'
  type?: string
  title?: string
  /** インスペクタの 1 行目のフェーズと一文（R122）。無ければ title を出す */
  doing?: { phase: Phase; text: string }
  /** タグの下に添えるフェーズ（R129）。動いている間と返事待ちの間だけ渡す */
  badge?: Phase
  /** 直近のツールの呼び出しの時刻（R134）。鼓動させるノード（動いている間）にだけ渡す（R132） */
  calls?: readonly number[]
  word?: string
  detail?: string
}

/**
 * ノードがいま扱っているファイル（R106・R111）。動いている間だけ、今回動き出してから触ったうち記録の時刻がいちばん新しいもの。
 * 時刻 0（いつ触ったか分からない記録）は除き、同じ時刻なら記録の後ろのものにする
 */
export function liveOf(node: MapNode): string | null {
  if (!(node.isRunning ?? node.mark.kind === 'spin')) return null
  const since = node.since ?? 0
  let best: Touch | null = null
  for (const t of node.touches) if (t.at > 0 && t.at >= since && (best === null || t.at >= best.at)) best = t
  return best?.path ?? null
}

/** 点の向き（R103）。in はファイルからノードへ（読んだ）、out はノードからファイルへ（書いた） */
export type Flow = 'in' | 'out'

/** Client の無い画面で 1 行を組み立てる部品（R74） */
export type Part = { kind: 'text'; text: string; color?: string; isDim?: boolean } | { kind: 'spin'; key: string }

export type Shown = { node: MapNode; files: Touch[] }

/**
 * 出すエージェントとファイルを選ぶ（R71）。ファイルは各ノードから新しい順に 1 個ずつ取る巡回を、全体で上限になるまで繰り返す。
 * 忙しい 1 つのノードに、ほかのノードの扇が押し出されないようにするため。並びは各ノードの中で初めて触った順のまま
 */
export function choose(main: MapNode, others: readonly MapNode[]): { shown: Shown[]; restFiles: number; restAgents: number } {
  const nodes = [main, ...others.slice(0, MAX_MAP_AGENTS)]
  const queues = nodes.map(n => [...n.touches].sort((a, b) => b.at - a.at))
  const keyOf = (id: string, t: Touch) => `${id}\u0000${t.path}`
  const keep = new Set<string>()
  for (let round = 0; keep.size < MAX_MAP_FILES; round += 1) {
    const picks = nodes.flatMap((n, i) => {
      const t = queues[i]?.[round]
      return t === undefined ? [] : [{ id: n.id, t }]
    })
    if (picks.length === 0) break
    // 1 巡で全部は取れないときは、時刻の新しいものから取る
    for (const p of picks.sort((a, b) => b.t.at - a.t.at).slice(0, MAX_MAP_FILES - keep.size)) keep.add(keyOf(p.id, p.t))
  }
  const total = nodes.reduce((n, node) => n + node.touches.length, 0)
  const shown = nodes.map(node => ({ node, files: node.touches.filter(t => keep.has(keyOf(node.id, t))) }))
  return { shown, restFiles: total - keep.size, restAgents: Math.max(0, others.length - MAX_MAP_AGENTS) }
}

/** 出すファイルの名前。同じ名前が 2 つ以上あれば親フォルダを付ける（R70） */
export function namesOf(shown: readonly Shown[]): Map<string, string> {
  const base = (p: string) => p.slice(p.lastIndexOf('/') + 1)
  const parent = (p: string) => {
    const dir = p.slice(0, p.lastIndexOf('/'))
    return `${dir.slice(dir.lastIndexOf('/') + 1)}/${base(p)}`
  }
  const paths = [...new Set(shown.flatMap(s => s.files.map(f => f.path)))]
  const count = new Map<string, number>()
  for (const p of paths) count.set(base(p), (count.get(base(p)) ?? 0) + 1)
  return new Map(paths.map(p => [p, (count.get(base(p)) ?? 0) > 1 ? parent(p) : base(p)]))
}

const pad = (s: string, cells: number) => s + ' '.repeat(Math.max(0, cells - cellsOf(s)))

/** Client の無い画面のファイルへの線（R69・R74）。書いたものは太線 */
function edgeOf(t: Touch): Part {
  return t.kind === 'write' ? { kind: 'text', text: '━━', color: 'warning' } : { kind: 'text', text: '──', color: 'inactive' }
}

function markOf(node: MapNode): Part {
  return node.mark.kind === 'spin' ? { kind: 'spin', key: `map-spin:${node.id}` } : { kind: 'text', text: node.mark.text, color: node.mark.color }
}

/** ノード（印・空白・件名）を cells 桁に収める */
function nodeParts(node: MapNode, cells: number): Part[] {
  const label = fit(node.label, Math.max(1, cells - 2))
  return [markOf(node), { kind: 'text', text: ` ${label}`, isDim: node.isDim === true }]
}

/** 選んだノードとファイルの、数えきれなかった分の行（R71）と、ファイルが無いときの行（R73） */
export function restNote(shown: readonly Shown[], restFiles: number, restAgents: number): string[] {
  const out: string[] = []
  if (shown.every(s => s.files.length === 0)) out.push('このターンに触ったファイルはまだありません')
  const rest = [restFiles > 0 ? `${restFiles} ファイル` : '', restAgents > 0 ? `${restAgents} 体` : ''].filter(x => x !== '')
  if (rest.length > 0) out.push(`… 他 ${rest.join('・')}`)
  return out
}

/** Client の無い画面の地図（R74）: ファイルごとに 1 行（ファイル名、線、触ったエージェントの印と件名） */
export function drawList(main: MapNode, others: readonly MapNode[], width: number): Part[][] {
  const { shown, restFiles, restAgents } = choose(main, others)
  const names = namesOf(shown)
  const pairs = shown.flatMap(s => s.files.map(f => ({ s, f })))
  const nameCells = Math.min(Math.max(0, ...pairs.map(p => cellsOf(names.get(p.f.path) ?? ''))), Math.floor(width / 2))
  const rows: Part[][] = pairs.map(({ s, f }) => [
    { kind: 'text', text: `${pad(fit(names.get(f.path) ?? '', nameCells), nameCells)} ` },
    edgeOf(f),
    { kind: 'text', text: ' ' },
    ...nodeParts(s.node, Math.max(4, width - nameCells - 4)),
  ])
  return [...rows, ...restNote(shown, restFiles, restAgents).map((text): Part[] => [{ kind: 'text', text, isDim: true }])]
}

/**
 * エージェントの置き場を決める（R79）。前に置き場があったものはそのまま、新しいものには空いている一番若い番号を当てる。
 * 木の並び（R51）は返事待ちで入れ替わるので、置き場はそれに合わせて動かさない
 */
export function assignSlots(prev: ReadonlyMap<string, number>, ids: readonly string[]): Map<string, number> {
  const next = new Map<string, number>()
  for (const id of ids) {
    const s = prev.get(id)
    if (s !== undefined && s < SLOT_COUNT) next.set(id, s)
  }
  const used = new Set(next.values())
  for (const id of ids) {
    if (next.has(id)) continue
    let s = 0
    while (used.has(s)) s += 1
    next.set(id, s)
    used.add(s)
  }
  return next
}
