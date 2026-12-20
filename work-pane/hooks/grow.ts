// 地図の線が生える・縮む（R139〜R150）: 前の場面と今の場面を比べて、新しく出た線に伸ばし始める時計を、消えた線に縮める線を残す。
// 描くのは raster.ts、時計を回すのは graph.tsx。どちらも Client の中だけで持ち、hooks とはやり取りしない。
import { GLOW_MS } from './map'
import type { Scene, SceneEdge, SceneNode } from './scene'

/** 伸ばす・縮める長さ（R139・R142） */
export const GROW_MS = 500
/**
 * 伸ばし始めた線を覚えておく長さ。伸びきったあとも光らせる 1 秒（R72）の間は、
 * R103 の点を流さないために覚えておく（R140）
 */
const BORN_KEEP_MS = Math.max(GROW_MS, GLOW_MS)

/** 線の両端（場面のノードの桁・行・半径） */
type End = Pick<SceneNode, 'col' | 'row' | 'radius'>

/** 縮めている線（R142）。消える前の両端の位置と、縮め始めた時計、縮め始めたときの長さ（0〜1）を持つ */
export type Ghost = { id: string; kind: SceneEdge['kind']; from: End; to: End; start: number; length: number }

/** 描くときの縮めている線。remain は残りの長さ（0〜1。親の側から数える） */
export type GhostLine = { id: string; kind: SceneEdge['kind']; from: End; to: End; remain: number }

/** 伸ばし始めた線（線の id と伸ばし始める時計）と、縮めている線 */
export type Growth = { born: ReadonlyMap<string, number>; ghosts: readonly Ghost[] }

export const NO_GROWTH: Growth = { born: new Map(), ghosts: [] }

const end = (n: SceneNode): End => ({ col: n.col, row: n.row, radius: n.radius })

/**
 * 前の場面から今の場面への main のずれ。場面は行を 0 から数え直す（いちばん上のものが消えると全体が上がる）ので、
 * 縮めている線も main と同じだけずらして、main からの線のまま縮める（R142）
 */
function shiftOf(prev: Scene, next: Scene): { col: number; row: number } {
  const a = prev.nodes.find(n => n.kind === 'main')
  const b = next.nodes.find(n => n.kind === 'main')
  return a === undefined || b === undefined ? { col: 0, row: 0 } : { col: b.col - a.col, row: b.row - a.row }
}

/** 伸ばし始めた線の、ms の時点の伸び（0〜1） */
function progressOf(start: number, ms: number): number {
  return Math.min(1, Math.max(0, (ms - start) / GROW_MS))
}

/**
 * 前の場面から今の場面に変わったときの、伸ばす線と縮める線（R139・R142・R144・R145）。ms は今の時計。
 * 新しく出た線は ms から伸ばす。ただし親のノードへの線も伸ばしている最中なら、それが伸びきってから（R144）。
 * 消えた線は、前の場面の両端の位置を main のずれの分だけ動かして、縮める線として残す（縮めている線も同じだけ動かす）。
 * 縮めている線がまた出たら、縮めるのをやめて伸ばし直す（R145）
 */
export function diffScenes(prev: Scene, next: Scene, ms: number, growth: Growth): Growth {
  const prevIds = new Set(prev.edges.map(e => e.id))
  const nextIds = new Set(next.edges.map(e => e.id))
  const born = new Map(growth.born)
  // main からの線を先に決める。ファイルへの線は、親のノードへの線が伸びきる時計を見て決める
  const fresh = next.edges.filter(e => !prevIds.has(e.id)).sort((a, b) => Number(b.kind === 'trunk') - Number(a.kind === 'trunk'))
  for (const e of fresh) {
    const parent = e.kind === 'trunk' ? undefined : born.get(`t:${e.from}`)
    born.set(e.id, parent === undefined ? ms : Math.max(ms, parent + GROW_MS))
  }
  const byId = new Map(prev.nodes.map(n => [n.id, n]))
  const ghosts: Ghost[] = growth.ghosts.filter(g => !nextIds.has(g.id))
  for (const e of prev.edges) {
    if (nextIds.has(e.id)) continue
    const from = byId.get(e.from)
    const to = byId.get(e.to)
    if (from === undefined || to === undefined) continue
    const start = born.get(e.id)
    born.delete(e.id)
    ghosts.push({ id: e.id, kind: e.kind, from: end(from), to: end(to), start: ms, length: start === undefined ? 1 : progressOf(start, ms) })
  }
  const shift = shiftOf(prev, next)
  const move = (e: End): End => ({ ...e, col: e.col + shift.col, row: e.row + shift.row })
  return { born, ghosts: shift.col === 0 && shift.row === 0 ? ghosts : ghosts.map(g => ({ ...g, from: move(g.from), to: move(g.to) })) }
}

/** 覚えておく長さを過ぎた線を捨てる */
export function settle(growth: Growth, ms: number): Growth {
  const born = new Map([...growth.born].filter(([, start]) => ms - start < BORN_KEEP_MS))
  const ghosts = growth.ghosts.filter(g => ms - g.start < GROW_MS)
  return born.size === growth.born.size && ghosts.length === growth.ghosts.length ? growth : { born, ghosts }
}

/**
 * ms の時点の、伸ばし始めた線ごとの伸び（0〜1）。1 は伸びきって、まだ覚えている線（R140 で R103 の点を流さない）。
 * 伸ばし始める前の線（R144 で親を待っている線）は 0
 */
export function growsAt(growth: Growth, ms: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [id, start] of growth.born) out[id] = progressOf(start, ms)
  return out
}

/** ms の時点の、縮めている線と残りの長さ */
export function ghostsAt(growth: Growth, ms: number): GhostLine[] {
  return growth.ghosts.flatMap(g => {
    const remain = g.length * (1 - progressOf(g.start, ms))
    return remain > 0 ? [{ id: g.id, kind: g.kind, from: g.from, to: g.to, remain }] : []
  })
}

/** 伸びきっていない線の先のノード（R139。円・タグ・フェーズを描かず、選べない） */
export function hiddenOf(scene: Scene, grows: Readonly<Record<string, number>>): Set<string> {
  return new Set(scene.edges.filter(e => (grows[e.id] ?? 1) < 1).map(e => e.to))
}

/** 描く点が変わるかを比べる鍵（R150）。伸びと残りの長さを 1/40 の刻みで丸める */
export function growKey(grows: Readonly<Record<string, number>>, ghosts: readonly GhostLine[]): string {
  const a = Object.entries(grows).map(([id, p]) => `${id}:${Math.round(p * 40)}`)
  const b = ghosts.map(g => `~${g.id}:${Math.round(g.remain * 40)}`)
  return [...a, ...b].sort().join('|')
}
