// 地図の点字の図（R68・R69・R72・R103〜R106・R112〜R118・R132〜R137・R139〜R149）: 場面（scene.ts）を、行ごとの色の付いた文字の並びにする。
// 1 桁を横 2・縦 4 の点に分け、線は点の列、ノードは塗りつぶした円で描く。1 桁に色は 1 つなので、
// 円の桁は円の色だけにし（線の点を消す）、線どうしが重なる桁は後から描いた線の色にする。鼓動の膨らみと波紋は、タグを置いたあとに重ねる。
// 伸ばしている線の先のノードは、伸びきった図でタグの置き場所を決めてから消す。
// 入力（graph.tsx）から使う、押された桁のノード（hitAt）と、キーで移る先のノード（stepFrom）もここで決める。
import { RIPPLE_REACH, SWELL } from './beat'
import type { BeatLook } from './beat'
import type { Phase } from './doing'
import { hiddenOf } from './grow'
import type { GhostLine } from './grow'
import { TRUNK_GAP } from './map'
import type { Frame } from './neon/canvas'
import { cellsOf, fit } from './model'
import type { Scene, SceneEdge, SceneKind, SceneNode } from './scene'

/** 種類ごとの色（R69） */
export const KIND_COLOR: Readonly<Record<SceneKind, string>> = { main: 'claude', session: 'text', agent: 'merged', file: 'suggestion' }
/** 凡例とインスペクタに出す種類の名前（R112・R115） */
export const KIND_NAME: Readonly<Record<SceneKind, string>> = { main: 'main', session: 'Session', agent: 'Agent', file: 'File' }
const EDGE_COLOR: Readonly<Record<SceneEdge['kind'], string>> = { trunk: 'inactive', read: 'inactive', write: 'warning' }
/** 光らせる色と、流す点の色（R72・R103） */
const GLOW_COLOR = 'claude'
/** 流す点の円の半径（点。R103） */
const DOT_RADIUS = 1.2
/** ファイルのタグを縮める下限（R114） */
const MIN_TAG_CELLS = 5

/** 1 行の中の、同じ見た目の文字のまとまり */
/**
 * 終わったエージェントの色（R113）。今のテーマの merged（#A78BFA）を背景（#262626）へ 45% 寄せた色。
 * Claude Code は dimColor の文字を種類の色ではなく灰色で描き、mod からテーマの色は読めないので、固定の色にする
 */
export const STILL_AGENT_COLOR = '#6D5E9B'

/** ノードを塗る色と、dimColor にするか（R69・R113）。返事待ち・失敗は種類の色より優先する */
function looksOf(n: SceneNode): { color: string; isDim: boolean } {
  if (n.alert !== undefined) return { color: n.alert, isDim: false }
  if (n.kind === 'agent' && n.isDim) return { color: STILL_AGENT_COLOR, isDim: false }
  return { color: KIND_COLOR[n.kind], isDim: n.isDim }
}

/** ノードを塗る色（R69・R113） */
export function colorOf(n: SceneNode): string {
  return looksOf(n).color
}

export type Run = { text: string; color?: string; bg?: string; isDim?: boolean; isBold?: boolean }

/**
 * 描くときの状態。focus は強調するノード（R118）、frame は流し続ける点のコマ（R104・R106）、
 * flashes は光らせている線と、その経過（0〜1。R72・R103）、beats はノードごとの鼓動の見た目（R132・R133）
 */
export type View = {
  focus: string | null
  frame: number
  flashes: Readonly<Record<string, number>>
  beats: Readonly<Record<string, BeatLook>>
  /** 伸ばしている線の伸び（0〜1。R139・R140）。1 は伸びきって、まだ R103 の点を流さない線 */
  grows: Readonly<Record<string, number>>
  /** 縮めている線（R142） */
  ghosts: readonly GhostLine[]
  isMotionReduced: boolean
}

/** 桁の中身。layer は 0 空き・1 線・2 流す点・3 円 */
/** isEdge は線が通る桁（流す点は数えない。点は動くので、タグの置き場所がコマごとに揺れないように） */
type Cell = { bits: number; color: string; layer: number; isDim: boolean; isEdge: boolean; owner: string | null }
/** タグの 1 桁。tail は全角の右半分 */
type Label = { kind: 'char'; ch: string; color: string; isDim: boolean; isBold: boolean; owner: string } | { kind: 'tail'; owner: string }

const BIT: readonly (readonly number[])[] = [
  [0x01, 0x02, 0x04, 0x40],
  [0x08, 0x10, 0x20, 0x80],
]

/** 描いた図。rows は行ごとの文字のまとまり、owner は桁ごとのノード（押された桁を決める。R117） */
export type Painted = { rows: Run[][]; owner: (string | null)[][]; frame?: Frame }

/** ノードの中心（点の座標）。桁の幅が場面と違えば横を伸び縮みさせる */
function center(n: Pick<SceneNode, 'col' | 'row'>, scale: number): { x: number; y: number } {
  return { x: Math.round(n.col * scale) * 2 + 0.5, y: n.row * 4 + 1.5 }
}

/** 強調しているノードと、線でつながるノード・線（R118）。focus が無ければ null */
export function neighbors(scene: Scene, focus: string | null): { nodes: Set<string>; edges: Set<string> } | null {
  if (focus === null || !scene.nodes.some(n => n.id === focus)) return null
  const nodes = new Set([focus])
  const edges = new Set<string>()
  for (const e of scene.edges) {
    if (e.from !== focus && e.to !== focus) continue
    edges.add(e.id)
    nodes.add(e.from)
    nodes.add(e.to)
  }
  return { nodes, edges }
}

/** 線の点の列（from から to へ）。両端の円の中は除く */
function linePoints(a: { x: number; y: number }, b: { x: number; y: number }, ra: number, rb: number): { x: number; y: number }[] {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))))
  const out: { x: number; y: number }[] = []
  for (let i = 0; i <= n; i += 1) {
    const x = Math.round(a.x + ((b.x - a.x) * i) / n)
    const y = Math.round(a.y + ((b.y - a.y) * i) / n)
    const da = Math.hypot(x - a.x, y - a.y)
    const db = Math.hypot(x - b.x, y - b.y)
    if (da <= ra + 0.5 || db <= rb + 0.5) continue
    const last = out[out.length - 1]
    if (last === undefined || last.x !== x || last.y !== y) out.push({ x, y })
  }
  return out
}

/** 場面を描く。columns は描く桁数（欄の幅） */
export function paint(scene: Scene, columns: number, view: View): Painted {
  const width = Math.max(1, columns)
  const height = scene.rows
  const scale = scene.columns > 0 ? (width - 1) / Math.max(1, scene.columns - 1) : 1
  const cells: Cell[][] = Array.from({ length: height }, () =>
    Array.from({ length: width }, (): Cell => ({ bits: 0, color: '', layer: 0, isDim: false, isEdge: false, owner: null })),
  )
  const labels: (Label | undefined)[][] = Array.from({ length: height }, () => new Array<Label | undefined>(width).fill(undefined))
  const near = neighbors(scene, view.focus)
  const byId = new Map(scene.nodes.map(n => [n.id, n]))
  const at = (x: number, y: number) => {
    const c = Math.floor(x / 2)
    const r = Math.floor(y / 4)
    return r >= 0 && r < height && c >= 0 && c < width ? { cell: cells[r]![c]!, bit: BIT[x - c * 2]![y - r * 4]!, r, c } : null
  }

  // 伸ばしている線と縮めている線（R139・R142）。動きを減らす設定では、どちらも描かずに今の場面のとおり出す（R149）
  const grows = view.isMotionReduced ? {} : view.grows
  const ghosts = view.isMotionReduced ? [] : view.ghosts
  const hidden = hiddenOf(scene, grows)
  /** 線の点を描く。isEdge は、タグの置き場所を決めるときに線として避けるか */
  const stroke = (pts: readonly { x: number; y: number }[], color: string, isDim: boolean, isEdge: boolean) => {
    for (const p of pts) {
      const hit = at(p.x, p.y)
      if (hit === null) continue
      hit.cell.bits |= hit.bit
      hit.cell.color = color
      hit.cell.layer = Math.max(hit.cell.layer, 1)
      hit.cell.isDim = isDim
      if (isEdge) hit.cell.isEdge = true
    }
  }

  // 線（R69）。強調しているときは、つながらない線を dim にする（R118）。
  // 伸ばしている線は親の側から伸びた分だけ描き、ファイルへの線は claude の色にする（R139・R140）
  const paths = new Map<string, { x: number; y: number }[]>()
  for (const e of scene.edges) {
    const a = byId.get(e.from)
    const b = byId.get(e.to)
    if (a === undefined || b === undefined) continue
    const pts = linePoints(center(a, scale), center(b, scale), a.radius, b.radius)
    paths.set(e.id, pts)
    const flash = view.flashes[e.id]
    const grow = grows[e.id] ?? 1
    const color = grow < 1 ? (e.kind === 'trunk' ? EDGE_COLOR.trunk : GLOW_COLOR) : flash !== undefined && !view.isMotionReduced ? GLOW_COLOR : EDGE_COLOR[e.kind]
    const drawn = Math.ceil(grow * pts.length)
    stroke(pts.slice(0, drawn), color, near !== null && !near.edges.has(e.id), true)
    // R146: まだ伸びていない先も、タグの置き場所を決めるときは線として避ける
    for (const p of pts.slice(drawn)) {
      const hit = at(p.x, p.y)
      if (hit !== null) hit.cell.isEdge = true
    }
  }
  // 縮めている線（R142）。消える前の位置のまま、親の側から残りの長さだけ描く。
  // どのノードのものでもないので選べず、タグの置き場所も縮めきったあとの図で決める（避けない）
  for (const g of ghosts) {
    const pts = linePoints(center(g.from, scale), center(g.to, scale), g.from.radius, g.to.radius)
    stroke(pts.slice(0, Math.ceil(g.remain * pts.length)), EDGE_COLOR[g.kind], near !== null, false)
  }

  // 円（R113）。円の桁は線の点を消して円の色だけにする。
  // 伸びきっていないノードの円は描かず、桁だけ覚えておく（R139。タグはその桁を避けて置く。R146）
  const reserved = new Set<Cell>()
  for (const n of scene.nodes) {
    const c = center(n, scale)
    const r = n.radius
    const isDim = looksOf(n).isDim || (near !== null && !near.nodes.has(n.id))
    for (let y = Math.floor(c.y - r - 1); y <= Math.ceil(c.y + r + 1); y += 1) {
      for (let x = Math.floor(c.x - r - 1); x <= Math.ceil(c.x + r + 1); x += 1) {
        if ((x - c.x) ** 2 + (y - c.y) ** 2 > r * r + 0.5) continue
        const hit = at(x, y)
        if (hit === null) continue
        if (hidden.has(n.id)) {
          reserved.add(hit.cell)
          continue
        }
        if (hit.cell.layer < 3) Object.assign(hit.cell, { bits: 0, layer: 3, owner: n.id })
        hit.cell.bits |= hit.bit
        hit.cell.color = colorOf(n)
        hit.cell.isDim = isDim
      }
    }
  }

  /** 流す点を 1 つ描く（R103 と同じ円）。円の桁には描かない */
  const dot = (d: { x: number; y: number }) => {
    for (let y = Math.floor(d.y - DOT_RADIUS); y <= Math.ceil(d.y + DOT_RADIUS); y += 1) {
      for (let x = Math.floor(d.x - DOT_RADIUS); x <= Math.ceil(d.x + DOT_RADIUS); x += 1) {
        if ((x - d.x) ** 2 + (y - d.y) ** 2 > DOT_RADIUS * DOT_RADIUS) continue
        const hit = at(x, y)
        if (hit === null || hit.cell.layer === 3) continue
        if (hit.cell.layer < 2) Object.assign(hit.cell, { layer: 2, isDim: false })
        hit.cell.bits |= hit.bit
        hit.cell.color = GLOW_COLOR
      }
    }
  }

  // 流す点（R103・R104・R106）。動きを減らす設定では流さない（R105）
  if (!view.isMotionReduced) {
    for (const e of scene.edges) {
      const pts = paths.get(e.id)
      if (pts === undefined || pts.length === 0) continue
      const grow = grows[e.id]
      if (grow !== undefined && grow < 1) continue // R143: 伸ばしている間は流さない（先端の点はタグのあとで描く）
      const seq = e.flow === 'out' ? pts : [...pts].reverse()
      const dots: { x: number; y: number }[] = []
      if (e.isLive || e.isFlowing) {
        // 4 桁おき（R104・R106）: 点の列を桁ごとに数え、進む側の端から数えて間隔をそろえる
        const steps = cellSteps(seq)
        steps.forEach((p, k) => {
          if ((((k - view.frame) % TRUNK_GAP) + TRUNK_GAP) % TRUNK_GAP === 0) dots.push(p)
        })
      } else {
        const flash = view.flashes[e.id]
        // R140: 伸ばして出した記録では流さない（伸びている間の先端の点がその代わり）
        if (flash !== undefined && grow === undefined) dots.push(seq[Math.min(seq.length - 1, Math.floor(flash * seq.length))]!)
      }
      dots.forEach(dot)
    }
  }

  // R146: タグの置き場所は、伸びきっていないノードの円もある図で決める
  const layout = reserved.size === 0 ? cells : cells.map(row => row.map(cell => (reserved.has(cell) ? { ...cell, layer: 3 } : cell)))
  placeTags(scene, width, scale, layout, labels, near, near === null ? null : view.focus)

  // R139: 伸びきっていないノードのタグとフェーズは、置き場所を決めたあとで消す（円は描いていないので選べない）
  if (hidden.size > 0) labels.forEach(row => row.forEach((label, c) => label !== undefined && hidden.has(label.owner) && (row[c] = undefined)))
  // R140: 伸ばしているファイルへの線の先端に、R103 と同じ点を置く
  for (const e of scene.edges) {
    const grow = grows[e.id]
    if (grow === undefined || grow >= 1 || e.kind === 'trunk') continue
    const pts = paths.get(e.id) ?? []
    const tip = pts[Math.ceil(grow * pts.length) - 1]
    if (tip !== undefined) dot(tip)
  }

  // 鼓動（R132・R133）。タグとフェーズを置いたあとに描くので、膨らみと波紋は置き場所を変えず（R136）、文字の桁には描かない。
  // 膨らんだ桁の owner は変えない（当たり判定は元の半径。R136）。動きを減らす設定では描かない（R137）
  if (!view.isMotionReduced) {
    for (const n of scene.nodes) {
      const look = view.beats[n.id]
      if (look === undefined) continue
      const isMain = n.kind === 'main'
      const c = center(n, scale)
      const color = colorOf(n)
      const isDim = looksOf(n).isDim || (near !== null && !near.nodes.has(n.id))
      const grown = n.radius + (isMain ? SWELL.main : SWELL.other) * look.swell
      const inner = n.radius * n.radius + 0.5
      for (let y = Math.floor(c.y - grown - 1); y <= Math.ceil(c.y + grown + 1); y += 1) {
        for (let x = Math.floor(c.x - grown - 1); x <= Math.ceil(c.x + grown + 1); x += 1) {
          const d = (x - c.x) ** 2 + (y - c.y) ** 2
          if (d <= inner || d > grown * grown + 0.5) continue
          const hit = at(x, y)
          if (hit === null || labels[hit.r]![hit.c] !== undefined) continue
          if (hit.cell.layer === 3 && hit.cell.owner !== null && hit.cell.owner !== n.id) continue // ほかのノードの円は塗らない
          if (hit.cell.layer < 3) Object.assign(hit.cell, { bits: 0, layer: 3 })
          hit.cell.bits |= hit.bit
          hit.cell.color = color
          hit.cell.isDim = isDim
        }
      }
      if (look.ripple === null) continue
      // 波紋は何も描いていない桁にだけ描く。広がる後半は dimColor（R133）
      const ring = n.radius + 1 + look.ripple * (isMain ? RIPPLE_REACH.main : RIPPLE_REACH.other)
      for (let y = Math.floor(c.y - ring - 1); y <= Math.ceil(c.y + ring + 1); y += 1) {
        for (let x = Math.floor(c.x - ring - 1); x <= Math.ceil(c.x + ring + 1); x += 1) {
          if (Math.abs(Math.hypot(x - c.x, y - c.y) - ring) > 0.55) continue
          const hit = at(x, y)
          if (hit === null || hit.cell.layer !== 0 || labels[hit.r]![hit.c] !== undefined) continue
          hit.cell.bits |= hit.bit
          hit.cell.color = color
          hit.cell.isDim = isDim || look.ripple >= 0.5
        }
      }
    }
  }
  return { rows: toRuns(cells, labels), owner: ownerGrid(cells, labels) }
}

/** 点の列を、桁が変わるところで 1 つずつ拾う（流し続ける点の間隔を桁で数えるため） */
function cellSteps(seq: readonly { x: number; y: number }[]): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = []
  let last = ''
  for (const p of seq) {
    const key = `${Math.floor(p.x / 2)},${Math.floor(p.y / 4)}`
    if (key === last) continue
    last = key
    out.push(p)
  }
  return out
}

/** 円が覆う桁の範囲 */
function extent(n: SceneNode, scale: number): { left: number; right: number; top: number; bottom: number } {
  const c = center(n, scale)
  // 円を塗る点と同じ条件（中心からの距離の 2 乗が r² + 0.5 以下）で、点の行・列にいちばん近い組から端を出す。
  // 中心は点と点の間（0.5 ずれ）にあるので、もう一方の向きのずれは最小で 0.5
  const reach = Math.sqrt(n.radius * n.radius + 0.25)
  return {
    left: Math.floor(Math.ceil(c.x - reach) / 2),
    right: Math.floor(Math.floor(c.x + reach) / 2),
    top: Math.floor(Math.ceil(c.y - reach) / 4),
    bottom: Math.floor(Math.floor(c.y + reach) / 4),
  }
}

/**
 * タグを置く（R114）。強調しているノードとその隣、エージェント、ファイルの順に、ほかの円とタグに重ならない位置を探す。
 * ファイルは外側・内側・下・上、エージェントは内側・下・上・外側、main は下・上・右・左の順
 */
function placeTags(
  scene: Scene,
  width: number,
  scale: number,
  cells: Cell[][],
  labels: (Label | undefined)[][],
  near: { nodes: Set<string> } | null,
  focus: string | null,
) {
  const rank = (n: SceneNode) => (near?.nodes.has(n.id) === true ? 0 : n.kind === 'file' ? 2 : 1)
  const order = [...scene.nodes].sort((a, b) => rank(a) - rank(b))
  const isFree = (r: number, c: number) => r >= 0 && r < cells.length && c >= 0 && c < width && cells[r]![c]!.layer !== 3 && labels[r]![c] === undefined
  const isClear = (r: number, c: number) => isFree(r, c) && !cells[r]![c]!.isEdge
  const placed = new Map<string, { r: number; start: number; len: number }>()
  for (const n of order) {
    // 1 巡目は線の通らない桁だけ（線をタグで切ると、隠れなかった桁が欠けらに見えるため）、2 巡目は線の上も許す
    for (const isOpen of [isClear, isFree]) if (placeTag(n, isOpen)) break
  }
  // R129: フェーズの行は、すべてのタグを置いたあとに、タグの真下へ添える（置き場が無ければ添えない）
  for (const n of order) {
    const at = placed.get(n.id)
    if (n.badge === undefined || at === undefined) continue
    for (const isOpen of [isClear, isFree]) if (placeBadge(n, n.badge, at, isOpen)) break
  }

  /** タグの真下の行に、タグの左端か右端に揃えてフェーズを置けたら true。入らなければ置かない */
  function placeBadge(n: SceneNode, badge: Phase, at: { r: number; start: number; len: number }, isOpen: (r: number, c: number) => boolean): boolean {
    const r = at.r + 1
    const text = badge.label
    const want = cellsOf(text)
    const run = (start: number) => {
      let k = 0
      while (k < want && isOpen(r, start + k)) k += 1
      return k
    }
    const starts = [at.start, at.start + at.len - want]
    for (const start of starts) {
      const free = run(start)
      // 途中で塞がれたら置かない（フェーズは短いので縮めると読めない）
      if (free < want) continue
      let c = start
      for (const ch of text) {
        const w = cellsOf(ch)
        labels[r]![c] = { kind: 'char', ch, color: badge.color, isDim: false, isBold: false, owner: n.id }
        if (w === 2) labels[r]![c + 1] = { kind: 'tail', owner: n.id }
        c += w
      }
      return true
    }
    return false
  }

  /** そのノードのタグを置けたら true */
  function placeTag(n: SceneNode, isOpen: (r: number, c: number) => boolean): boolean {
    // 左端 start から右へ何桁空いているか（max まで）
    const room = (r: number, start: number, max: number) => {
      let k = 0
      while (k < max && isOpen(r, start + k)) k += 1
      return k
    }
    const e = extent(n, scale)
    const want = cellsOf(n.tag)
    const min = n.kind === 'file' ? Math.min(want, MIN_TAG_CELLS) : want
    const row = Math.round(n.row)
    const mid = Math.round(n.col * scale) - Math.floor(want / 2)
    // ファイル名は円から 1 桁空ける（エージェントと main のタグは円に付けて置く）
    const gap = n.kind === 'file' ? 1 : 0
    const right = () => ({ r: row, start: e.right + 1 + gap, len: room(row, e.right + 1 + gap, want) })
    const left = () => {
      let k = 0
      while (k < want && isOpen(row, e.left - 1 - gap - k)) k += 1
      return { r: row, start: e.left - gap - k, len: k }
    }
    const centered = (r: number) => ({ r, start: mid, len: room(r, mid, want) === want ? want : 0 })
    const below = () => centered(e.bottom + 1)
    const above = () => centered(e.top - 1)
    const outer = n.side === -1 ? left : right
    const inner = n.side === -1 ? right : left
    // ファイルは外側（親から離れる側）、エージェントは内側（外側はファイルへの線が通る）、main は上下（左右はファイルへの線が通る）
    const tries = n.kind === 'file' ? [outer, inner, below, above] : n.kind === 'main' ? [below, above, right, left] : [inner, below, above, outer]
    for (const t of tries) {
      const { r, start, len } = t()
      if (len < min || len === 0) continue
      const text = len >= want ? n.tag : fit(n.tag, len)
      const isDim = looksOf(n).isDim || (near !== null && !near.nodes.has(n.id))
      let c = start
      for (const ch of text) {
        const w = cellsOf(ch)
        labels[r]![c] = { kind: 'char', ch, color: colorOf(n), isDim, isBold: n.id === focus, owner: n.id }
        if (w === 2) labels[r]![c + 1] = { kind: 'tail', owner: n.id }
        c += w
      }
      placed.set(n.id, { r, start, len: cellsOf(text) })
      return true
    }
    return false
  }
}

function toRuns(cells: Cell[][], labels: (Label | undefined)[][]): Run[][] {
  return cells.map((row, r) => {
    const runs: Run[] = []
    row.forEach((cell, c) => {
      const label = labels[r]![c]
      let run: Run
      if (label !== undefined) {
        if (label.kind === 'tail') return
        run = { text: label.ch, color: label.color, isDim: label.isDim, isBold: label.isBold }
      } else if (cell.bits !== 0) run = { text: String.fromCharCode(0x2800 + cell.bits), color: cell.color, isDim: cell.isDim }
      else run = { text: ' ' }
      const last = runs[runs.length - 1]
      if (last !== undefined && last.color === run.color && last.isDim === run.isDim && last.isBold === run.isBold) last.text += run.text
      else runs.push(run)
    })
    return runs
  })
}

function ownerGrid(cells: Cell[][], labels: (Label | undefined)[][]): (string | null)[][] {
  return cells.map((row, r) => row.map((cell, c) => labels[r]![c]?.owner ?? cell.owner))
}

/** 押された桁のノード（R117）。円とタグの桁、無ければ左右 1 桁の円 */
export function hitAt({ owner }: Pick<Painted, 'owner'>, x: number, y: number): string | null {
  const row = owner[y]
  if (row === undefined) return null
  return row[x] ?? row[x - 1] ?? row[x + 1] ?? null
}

/** キーで移る先（R116）。next・prev は場面の並び順、方向はその向きにいちばん近いノード */
export function stepFrom(scene: Scene, from: string | null, key: 'next' | 'prev' | 'left' | 'right' | 'up' | 'down'): string | null {
  const nodes = scene.nodes
  if (nodes.length === 0) return null
  const i = nodes.findIndex(n => n.id === from)
  if (i < 0) return nodes[0]!.id
  if (key === 'next') return nodes[(i + 1) % nodes.length]!.id
  if (key === 'prev') return nodes[(i - 1 + nodes.length) % nodes.length]!.id
  const cur = nodes[i]!
  const dir = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[key]
  let best: SceneNode | null = null
  let bestScore = Infinity
  for (const n of nodes) {
    if (n.id === cur.id) continue
    // 桁は行の約半分の高さなので、行を 2 倍にして比べる
    const dx = n.col - cur.col
    const dy = (n.row - cur.row) * 2
    const along = dx * dir[0]! + dy * dir[1]!
    if (along <= 0) continue
    const across = Math.abs(dx * dir[1]! - dy * dir[0]!)
    const score = along + 2 * across
    if (score < bestScore) {
      bestScore = score
      best = n
    }
  }
  return best?.id ?? cur.id
}

/** 凡例（R112） */
/**
 * 凡例の 1 行（R112）。ノードの種類の色に続けて、線の意味（書いた・読んだ・流れる点）を線と同じ色の記号で出す。
 * width に入らなければ区切りの空白を詰め、それでも入らなければ線の部分を省く（2 行にはしない）。
 * 動きを減らす設定では点を流さないので、Live を出さない（R105）
 */
export function legend(width: number = Number.POSITIVE_INFINITY, isMotionReduced: boolean = false): Run[] {
  const kinds: SceneKind[] = ['main', 'session', 'agent', 'file']
  const nodes: Run[][] = kinds.map(k => [{ text: '●', color: KIND_COLOR[k] }, { text: ` ${KIND_NAME[k]}`, isDim: true }])
  const edges: Run[][] = [
    [{ text: '⠤⠤', color: EDGE_COLOR.write }, { text: ' Write', isDim: true }],
    [{ text: '⠤⠤', color: EDGE_COLOR.read }, { text: ' Read', isDim: true }],
    ...(isMotionReduced ? [] : [[{ text: '•', color: GLOW_COLOR }, { text: ' Live', isDim: true }]]),
  ]
  const join = (groups: Run[][], sep: string): Run[] => groups.flatMap((g, i) => (i === 0 ? g : [{ text: sep }, ...g]))
  const tries = [join([...nodes, ...edges], '  '), join([...nodes, ...edges], ' '), join(nodes, '  '), join(nodes, ' ')]
  return tries.find(runs => cellsOf(runs.map(r => r.text).join('')) <= width) ?? tries[tries.length - 1]!
}

/**
 * インスペクタの 3 行（R115）。width は欄の桁数。
 * 1 行目は、ノードのタグ・一文・右端の状態（R122・R123）。一文は表示幅で数えて「…」で切り、右端と重ねない。
 * フェーズは図のタグの下（R129）と右端の状態に出ているので、ここには重ねて出さない
 */
export function inspector(node: SceneNode, width: number): Run[][] {
  const head = `${node.tag}  `
  const word = node.word === '' ? '' : `  ${node.word}`
  const room = width - cellsOf(head) - cellsOf(word)
  const title = room >= 1 ? fit(node.title, room) : ''
  const gap = Math.max(0, width - cellsOf(head) - cellsOf(title) - cellsOf(word))
  return [
    [
      { text: node.tag, color: colorOf(node), isBold: true },
      { text: '  ' },
      { text: title + ' '.repeat(gap) },
      node.alert === undefined ? { text: word, isDim: true } : { text: word, color: node.alert },
    ],
    [{ text: fit(node.info, width) }],
    [{ text: fit(node.detail, width), isDim: true }],
  ]
}
