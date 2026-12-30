// ドット絵の置き場（R168・R169・R191）: scene.ts が選んだノードと線はそのままに、桁と行だけを、絵とタグが重ならない間隔に置き直す。
import type { Scene, SceneNode } from '../scene'
import { SPRITE_ROWS } from './sprites'

/** ドット絵を並べられる、図のいちばん狭い幅（R168） */
export const MIN_COLUMNS = 64
/** 右のペインで埋める行数の上限（R169） */
const MAX_ROWS = 40
/** 絵 4 行とタグ 1 行 */
const BLOCK = SPRITE_ROWS + 1
/** main とエージェントの中心の間。絵とタグと、線の見える 1 行分 */
const APART = BLOCK + 1
/** いちばん上の絵の上に空ける行。絵は 2 ドット（1 行）まで浮く（R231） */
const HEADROOM = 1

/** 置き場の番号ごとの向き（R79 と同じ番号。0 右上・1 左下・2 左上・3 右下・4 真上・5 真下） */
const SLOTS: readonly { h: -1 | 0 | 1; v: -1 | 1 }[] = [
  { h: 1, v: -1 },
  { h: -1, v: 1 },
  { h: -1, v: -1 },
  { h: 1, v: 1 },
  { h: 0, v: -1 },
  { h: 0, v: 1 },
]

/** 帯にドット絵で並べるエージェントの上限。3 体目からは上と下に並び、図が 12 行から 18 行に増えて会話を狭くする（R274） */
const MAX_BAND_AGENTS = 2

/** 帯での向き。2 体までを上の左右に並べる（R236）。3 体目以降だけが残っても、下の行を取らないようにする */
function bandFacing(slots: readonly number[]): (typeof SLOTS)[number][] {
  const own = slots.map(s => SLOTS[s]!.h)
  const first = own[0] || (own[1] === 1 ? -1 : 1)
  return [first, -first as -1 | 1].map(h => ({ h, v: -1 }))
}

/** isFill は使える行数を埋めるか（右のペイン）。帯では要る行数だけにして、会話の行数を減らさない */
export type Room = { rows: number; isFill: boolean }

/** 望む行の列を、gap 行以上離し、0〜last に収める。順番は変えない */
function spread(wanted: readonly number[], gap: number, last: number): number[] {
  const out: number[] = []
  wanted.forEach((w, i) => out.push(Math.max(Math.round(w), i === 0 ? 0 : out[i - 1]! + gap)))
  for (let i = out.length - 1; i >= 0; i -= 1) out[i] = Math.min(out[i]!, last - (out.length - 1 - i) * gap)
  return out
}

/** center のまわりに n 個を 3 行おきに並べたときの、i 番目の行 */
const fan = (center: number, i: number, n: number) => center + (i - (n - 1) / 2) * 3

/** ドット絵の並びにした場面。幅か行数が足りないか、帯のエージェントが多ければ null（1 文字の印で描く。R168・R274） */
export function place(scene: Scene, slots: ReadonlyMap<string, number>, room: Room): Scene | null {
  if (scene.columns < MIN_COLUMNS) return null
  const byId = new Map(scene.nodes.map(n => [n.id, n]))
  const filesOf = (id: string) => scene.edges.filter(e => e.kind !== 'trunk' && e.from === id).flatMap(e => byId.get(e.to) ?? [])
  const main = scene.nodes.find(n => n.kind === 'main')
  if (main === undefined) return null
  const slotOf = (n: SceneNode) => slots.get(n.id) ?? 0
  const others = scene.nodes.filter(n => n.kind === 'agent' || n.kind === 'session').sort((a, b) => slotOf(a) - slotOf(b))
  if (!room.isFill && others.length > MAX_BAND_AGENTS) return null
  const facing = room.isFill ? others.map(n => SLOTS[slotOf(n)]!) : bandFacing(others.map(slotOf))
  const agents = others.map((node, i) => ({ node, ...facing[i]! }))
  const inBand = (v: -1 | 1) => agents.filter(a => a.v === v)
  /** 真上・真下のエージェントのファイルを、その外側に 2 つずつ並べる行数 */
  const extra = (v: -1 | 1) => Math.max(0, ...inBand(v).map(a => (a.h === 0 ? Math.ceil(filesOf(a.node.id).length / 2) : 0)))
  const [above, below] = [extra(-1), extra(1)]
  const mainFiles = filesOf(main.id)
  /** その側に縦に並ぶファイル。上のエージェント・main・下のエージェントの順 */
  const sideOf = (h: -1 | 1) => ({
    top: agents.filter(a => a.h === h && a.v === -1).flatMap(a => filesOf(a.node.id)),
    middle: mainFiles.filter((_, i) => (i % 2 === 0 ? -1 : 1) === h),
    bottom: agents.filter(a => a.h === h && a.v === 1).flatMap(a => filesOf(a.node.id)),
  })
  const sides = ([-1, 1] as const).map(h => ({ h, ...sideOf(h) }))

  /** main の中心から、いちばん上・いちばん下のエージェントの側に要る行数 */
  const reach = { up: inBand(-1).length > 0 ? above + APART : 0, down: inBand(1).length > 0 ? below + APART : 0 }
  const half = Math.max(reach.up, reach.down)
  // 右のペインでは main を中央から動かさないように上下を同じにし、帯では下の行を取らない（R235）
  const { up, down } = room.isFill ? { up: half, down: half } : reach
  const body = up + down + BLOCK
  const crowd = Math.max(...sides.map(s => s.top.length + s.middle.length + s.bottom.length))
  const needed = Math.max(body, crowd)
  const limit = Math.min(MAX_ROWS, room.rows)
  if (needed > limit) return null
  /** 余白を足さないときの、いちばん上の絵の上の行数。上にエージェントがいなければ main がいちばん上 */
  const overhead = inBand(-1).length > 0 ? up - APART : up
  const lift = Math.max(0, HEADROOM - overhead)
  // 余白が入らない高さでは、記号に変えずに余白を諦める（R232・R233）。はみ出す分は drawSprite が浮かせない
  const rows = room.isFill ? limit : Math.min(limit, Math.max(needed, body + lift))

  // 中央に寄せる。上下のエージェントと main のタグが入る範囲からは出さない
  const lowest = rows - 3 - down
  const mid = Math.min(lowest, Math.max(Math.floor((rows - 1) / 2), up + 2 + lift))
  const topRow = Math.min(mid - APART, Math.max(above + 2, 2 + HEADROOM, Math.round(0.17 * (rows - 1))))
  const bottomRow = Math.max(mid + APART, Math.min(rows - 3 - below, Math.round(0.82 * (rows - 1))))
  const at = new Map<string, { col: number; row: number; side: -1 | 0 | 1 }>()
  const wide = scene.columns - 1
  const cx = Math.floor(scene.columns / 2)
  /** 左右の端からの割合を桁にする */
  const colOf = (h: -1 | 1, share: number) => (h === -1 ? Math.round(share * wide) : wide - Math.round(share * wide))

  at.set(main.id, { col: cx, row: mid, side: 0 })
  for (const a of agents) {
    const row = a.v === -1 ? topRow : bottomRow
    at.set(a.node.id, { col: a.h === 0 ? cx : colOf(a.h, 0.28), row, side: a.h })
    if (a.h !== 0) continue
    filesOf(a.node.id).forEach((f, i) => {
      const h = i % 2 === 0 ? -1 : 1
      at.set(f.id, { col: cx + h * 9, row: row + a.v * 3 + a.v * Math.floor(i / 2), side: h })
    })
  }
  for (const s of sides) {
    const list: { node: SceneNode; want: number; share: number }[] = [
      ...s.top.map((node, i) => ({ node, want: fan(topRow, i, s.top.length), share: 0.05 })),
      ...s.middle.map((node, i) => ({ node, want: fan(mid, i, s.middle.length), share: i % 2 === 0 ? 0.15 : 0.1 })),
      ...s.bottom.map((node, i) => ({ node, want: fan(bottomRow, i, s.bottom.length), share: 0.05 })),
    ]
    // 名前を印の下に置けるよう 2 行おき。入らないほど多ければ 1 行おき（名前は印の横に出る）
    const gap = list.length * 2 <= rows ? 2 : 1
    const lines = spread(list.map(x => x.want), gap, rows - gap)
    list.forEach((x, i) => at.set(x.node.id, { col: colOf(s.h, x.share), row: lines[i]!, side: s.h }))
  }
  return { ...scene, rows, nodes: scene.nodes.map(n => ({ ...n, ...at.get(n.id) })) }
}
