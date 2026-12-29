// 地図の場面（R68〜R71・R80・R81・R103〜R106・R113・R115）: 出すノードとファイルを選び、欄の桁と行の上の置き場、
// 円の大きさ、タグ、線、インスペクタの文を決めて、graph.tsx に渡す JSON にする。描くこと（点字・色・入力）は graph.tsx がする。
// 置き場は放射状で固定する（R79）。見ている最中にノードが跳ねないように、力学で動かすことはしない。
import { BEAT } from './beat'
import { fileDoing } from './doing'
import type { Phase } from './doing'
import type { DiffFile, Touch } from '../types'
import { choose, GLOW_MS, liveOf, namesOf, restNote } from './map'
import type { Flow, MapNode, Shown } from './map'

export type SceneKind = 'main' | 'session' | 'agent' | 'file'

/**
 * 図のノード。col・row は円の中心の桁と行（図の左上が 0）、radius は点の数（R113）。
 * side はタグを置く外側（R114。0 は右から探す）。title・word・info・detail はインスペクタの 4 つの欄（R115）。
 * alert は種類の色の代わりに塗る色（R69。返事待ちは permission、失敗は error。木の ◆・✕ と同じ色）
 */
export type SceneNode = {
  id: string
  kind: SceneKind
  col: number
  row: number
  radius: number
  tag: string
  side: -1 | 0 | 1
  isDim: boolean
  alert?: 'permission' | 'error'
  /** タグの下に添えるフェーズ（R129）。無ければ添えない */
  badge?: Phase
  /** 鼓動させるノードの、直近のツールの呼び出しの経過時間（ms。場面を作った時点。R132・R134）。鼓動させないノードは無し */
  beat?: readonly number[]
  title: string
  word: string
  info: string
  detail: string
}

/**
 * 図の線。trunk は main からエージェントへの線で、isFlowing なら点を流し続ける（R104）。
 * read・write はノードからファイルへの線で、isFresh なら 1 回光らせて点を流し（R72・R103）、isLive なら点を流し続ける（R106）
 */
export type SceneEdge = { id: string; from: string; to: string; kind: 'trunk' | 'read' | 'write'; at: number; isFresh: boolean; isLive: boolean; isFlowing: boolean; flow: Flow }

/** graph.tsx に渡す場面。notes は図の下に出す行（R71・R73）。frame は流し続ける点のコマの起点（R104）。isFigureOnly なら図の下に何も出さない（R270） */
export type Scene = { columns: number; rows: number; nodes: SceneNode[]; edges: SceneEdge[]; notes: string[]; frame: number; isFigureOnly?: boolean }

/** 差分の欄の材料（R115 の 3 行目の行数と、2 行目の相対パス） */
export type SceneDiff = { root: string; files: readonly DiffFile[] }

/** 置き場の番号ごとの向き（R68）。h は左右（-1 左・0 真ん中・1 右）、v は上下（-1 上・1 下） */
const SLOTS: readonly { h: -1 | 0 | 1; v: -1 | 1 }[] = [
  { h: 1, v: -1 }, // 0 右上
  { h: -1, v: 1 }, // 1 左下
  { h: -1, v: -1 }, // 2 左上
  { h: 1, v: 1 }, // 3 右下
  { h: 0, v: -1 }, // 4 真上
  { h: 0, v: 1 }, // 5 真下
]

/** 円の半径（点。R113） */
export const RADIUS = { main: 3.2, active: 2.2, still: 1.6, file: 1, liveFile: 1.6 } as const

const KIND_TAG: Readonly<Record<'main' | 'session', string>> = { main: 'main', session: 'S' }

/** サブエージェントのタグの頭文字（R70）: type の最後の : より後の、頭の英字の大文字。無ければ A */
export function tagLetter(type: string): string {
  const name = type.slice(type.lastIndexOf(':') + 1)
  const m = /[A-Za-z]/.exec(name)
  return m === null ? 'A' : m[0].toUpperCase()
}

/** n 番目（0 から）のファイルの、並びの根元からの行のずれ。v は伸ばす向き。0, v, -v, 2v, 3v, … （根元の 1 行だけ main 側に戻す） */
function fanRow(i: number, v: -1 | 1): number {
  if (i === 0) return 0
  if (i === 2) return -v
  return (i === 1 ? 1 : i - 1) * v
}

/** main と真上・真下のファイルは左右に交互に置く（R80）。n 番目の側と、その側での順番 */
function alternate(i: number): { side: -1 | 1; j: number } {
  return { side: i % 2 === 0 ? -1 : 1, j: Math.floor(i / 2) }
}

/** main のファイルの行のずれ（0, -1, 1, -2, 2, …） */
function mainRow(j: number): number {
  return j === 0 ? 0 : j % 2 === 1 ? -Math.ceil(j / 2) : Math.ceil(j / 2)
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
const base = (p: string) => p.slice(p.lastIndexOf('/') + 1)

/** インスペクタの 2 行目（R115）: 触ったファイルを Write と Read に分けて新しい順に */
function filesLine(touches: readonly Touch[], names: ReadonlyMap<string, string>): string {
  if (touches.length === 0) return 'ファイルはまだありません'
  const sorted = [...touches].sort((a, b) => b.at - a.at)
  const nameOf = (t: Touch) => names.get(t.path) ?? base(t.path)
  const part = (kind: Touch['kind'], label: string) => {
    const list = sorted.filter(t => t.kind === kind).map(nameOf)
    return list.length === 0 ? null : `${label} ${list.join(' ')}`
  }
  return [part('write', 'Write'), part('read', 'Read')].filter(x => x !== null).join(' · ')
}

/** 差分の根の下なら根からの相対パス、そうでなければそのまま */
function shownPath(path: string, diff: SceneDiff | null): string {
  if (diff === null) return path
  const root = diff.root.endsWith('/') ? diff.root : `${diff.root}/`
  return path.startsWith(root) ? path.slice(root.length) : path
}

function diffOf(path: string, diff: SceneDiff | null): DiffFile | null {
  if (diff === null) return null
  const rel = shownPath(path, diff)
  return diff.files.find(f => f.path === rel) ?? null
}

/**
 * 場面を組み立てる。width は欄の内側の桁数、now は光らせる判定（R72）に使う時刻、
 * slots はエージェントの置き場（R79。assignSlots で決めたもの）、diff は差分の欄の材料（無ければ null）、
 * frame は流し続ける点のコマの起点（R104）
 */
export function buildScene(
  main: MapNode,
  others: readonly MapNode[],
  width: number,
  now: number,
  slots: ReadonlyMap<string, number>,
  diff: SceneDiff | null,
  frame: number,
): Scene {
  const { shown, restFiles, restAgents } = choose(main, others)
  const names = namesOf(shown)
  const cx = Math.floor(width / 2)
  const mainDx = Math.max(5, Math.round(width * 0.28))
  const agentDx = Math.max(5, Math.round(width * 0.2))
  const fileDx = Math.max(3, Math.round(width * 0.12))
  const centerDx = Math.max(3, Math.round(width * 0.15))
  const nodes: SceneNode[] = []
  const edges: SceneEdge[] = []
  const tags = new Map<string, string>()
  const counter = new Map<string, number>()

  // R70: 番号は同じ頭文字の中で、置き場の番号の順に振る
  const [mainShown, ...agentShown] = shown as [Shown, ...Shown[]]
  const bySlot = [...agentShown].sort((a, b) => (slots.get(a.node.id) ?? 0) - (slots.get(b.node.id) ?? 0))
  tags.set(main.id, KIND_TAG.main)
  for (const s of bySlot) {
    const letter = s.node.kind === 'session' ? KIND_TAG.session : tagLetter(s.node.type ?? '')
    const n = (counter.get(letter) ?? 0) + 1
    counter.set(letter, n)
    tags.set(s.node.id, `${letter}${n}`)
  }

  const isActive = (n: MapNode) => n.mark.kind === 'spin' || n.word === '返事待ち'
  const pushNode = (n: MapNode, kind: Exclude<SceneKind, 'file'>, col: number, row: number, side: -1 | 0 | 1) => {
    nodes.push({
      id: n.id,
      kind,
      col: clamp(col, 1, width - 2),
      row,
      radius: kind === 'main' ? RADIUS.main : isActive(n) ? RADIUS.active : RADIUS.still,
      tag: tags.get(n.id) ?? n.id,
      side,
      isDim: kind !== 'main' && n.isDim === true,
      ...(n.word === '返事待ち' ? { alert: 'permission' as const } : n.word === '失敗' ? { alert: 'error' as const } : {}),
      ...(n.badge === undefined ? {} : { badge: n.badge }),
      ...(n.calls === undefined ? {} : { beat: n.calls.map(t => now - t).filter(age => age >= 0 && age < BEAT.windowMs) }),
      title: n.doing?.text ?? n.title ?? n.label,
      word: n.word ?? '',
      info: filesLine(n.touches, names),
      detail: n.detail ?? '',
    })
  }
  const pushFile = (owner: MapNode, t: Touch, col: number, row: number, side: -1 | 0 | 1) => {
    const id = `f:${owner.id}:${t.path}`
    const isLive = liveOf(owner) === t.path
    const d = diffOf(t.path, diff)
    const how = t.kind === 'write' ? 'Write' : 'Read'
    // R128: そのファイルに触った、図に出ているノードを新しい順に並べる
    const touchers = shown
      .flatMap(s => {
        const mine = s.node.touches.filter(x => x.path === t.path)
        const last = mine[mine.length - 1]
        if (last === undefined) return []
        const kind = mine.some(x => x.kind === 'write') ? ('write' as const) : ('read' as const)
        return [{ tag: tags.get(s.node.id) ?? s.node.id, kind, isLive: liveOf(s.node) === t.path, at: last.at }]
      })
      .sort((a, b) => b.at - a.at)
    nodes.push({
      id,
      kind: 'file',
      col: clamp(col, 1, width - 2),
      row,
      radius: isLive ? RADIUS.liveFile : RADIUS.file,
      tag: names.get(t.path) ?? base(t.path),
      side,
      isDim: false,
      title: fileDoing(touchers),
      word: how,
      info: shownPath(t.path, diff),
      detail: [`${how} · ${tags.get(owner.id) ?? owner.id}`, d === null ? '' : `+${d.added} −${d.removed}`].filter(x => x !== '').join(' · '),
    })
    edges.push({
      id: `e:${owner.id}:${t.path}`,
      from: owner.id,
      to: id,
      kind: t.kind,
      at: t.at,
      isFresh: t.at > 0 && now - t.at < GLOW_MS,
      isLive,
      isFlowing: false,
      flow: t.kind === 'write' ? 'out' : 'in',
    })
  }

  // main と、そのファイル（左右に交互。R80）
  pushNode(main, 'main', cx, 0, 0)
  let mainHalf = 0
  mainShown.files.forEach((t, i) => {
    const { side, j } = alternate(i)
    const row = mainRow(j)
    mainHalf = Math.max(mainHalf, Math.abs(row))
    pushFile(main, t, cx + side * mainDx, row, side)
  })

  // 斜めの置き場（R81: main のファイルの並びより 2 行外）
  const diagRow = Math.max(3, mainHalf + 2)
  const reach: Record<-1 | 1, number> = { [-1]: diagRow, [1]: diagRow }
  const placed: { s: Shown; col: number; row: number; h: -1 | 0 | 1; v: -1 | 1 }[] = []
  const slotOf = (s: Shown) => SLOTS[slots.get(s.node.id) ?? 0] ?? { h: 1 as const, v: -1 as const }
  for (const s of bySlot) {
    const slot = slotOf(s)
    if (slot.h === 0) continue
    const row = slot.v * diagRow
    placed.push({ s, col: cx + slot.h * agentDx, row, h: slot.h, v: slot.v })
    s.files.forEach((_, i) => (reach[slot.v] = Math.max(reach[slot.v], Math.abs(row + fanRow(i, slot.v)))))
  }
  // 真上・真下（R81: 斜めの並びより 3 行外）
  for (const s of bySlot) {
    const slot = slotOf(s)
    if (slot.h !== 0) continue
    placed.push({ s, col: cx, row: slot.v * (reach[slot.v] + 3), h: 0, v: slot.v })
  }
  for (const { s, col, row, h, v } of placed) {
    pushNode(s.node, s.node.kind === 'session' ? 'session' : 'agent', col, row, h)
    edges.push({
      id: `t:${s.node.id}`,
      from: main.id,
      to: s.node.id,
      kind: 'trunk',
      at: 0,
      isFresh: false,
      isLive: false,
      isFlowing: s.node.mark.kind === 'spin',
      flow: 'out',
    })
    s.files.forEach((t, i) => {
      if (h !== 0) pushFile(s.node, t, col + h * fileDx, row + fanRow(i, v), h)
      else {
        const { side, j } = alternate(i)
        pushFile(s.node, t, col + side * centerDx, row + v * j, side)
      }
    })
  }

  // 円がはみ出す行（main は上下 1 行）と、タグを置く余白 1 行を含めて、行を 0 から数え直す
  const span = (n: SceneNode) => Math.max(0, Math.floor((n.radius + 1.5) / 4))
  const top = Math.min(...nodes.map(n => n.row - span(n))) - 1
  // R129: フェーズを添えるノードがあれば、いちばん下のタグの下にもう 1 行空ける
  const bottom = Math.max(...nodes.map(n => n.row + span(n))) + 1 + (nodes.some(n => n.badge !== undefined) ? 1 : 0)
  for (const n of nodes) n.row -= top
  return { columns: width, rows: bottom - top + 1, nodes, edges, notes: restNote(shown, restFiles, restAgents), frame }
}
