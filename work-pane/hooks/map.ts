// 地図（R63・R68〜R75・R79）: エージェントとファイルをノードにした図を、行ごとの部品の並びにする。
// main を中央に置き、エージェントを main の斜め上下・真上・真下の 6 か所に、触ったファイルを各ノードの外側に扇の形で置く。
// ペインは縦に長いので、エージェントが増えたら上下に伸ばし、横には伸ばさない。
// 文字の図で 1 つのノードに線を集めると交差して読めないので、同じファイルは触ったエージェントごとに出す。
import type { Touch } from '../types'
import { cellsOf, fit } from './model'

/** 全体で出すファイルの上限（R71） */
export const MAX_MAP_FILES = 12
/** 出すエージェントの上限（main を除く。R71） */
export const MAX_MAP_AGENTS = 6
/** 線を光らせる長さ（R72）。点もこの間に端から端まで流す（R103） */
export const GLOW_MS = 1000
/** 幹の点が 1 マス進む間（R104） */
export const TRUNK_MS = 250
/** 幹の点の間隔（マス。R104） */
export const TRUNK_GAP = 4
/** この幅に満たなければ、ファイルごとの 1 行で出す（R74） */
export const MIN_MAP_CELLS = 50
/** 名前に使える最小の幅。これを割るなら R74 の形にする */
const MIN_NAME_CELLS = 6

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
 * isRunning は動いているか。無ければ印がスピナーかで決める（main は印が動かないので、ターンの途中かを渡す）。
 * since は今回動き出した時刻（R106）。無ければ問わない
 */
export type MapNode = { id: string; mark: Mark; label: string; isDim?: boolean; isRunning?: boolean; since?: number; touches: readonly Touch[] }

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

/** 点の向き（R103）。in はファイルの ○ からノードへ（読んだ）、out はノードから ○ へ（書いた） */
export type Flow = 'in' | 'out'

/**
 * 1 行を組み立てる部品。spin はスピナー、edge はファイルへの線（光らせ、点を流すことがある）、
 * trunk は main から動いているノードへの線の 1 マス（点を流す）。
 * idx は線の中の番号（ノードの側が 0）で、edge は文字ごと、length は線のマスの数
 */
export type Part =
  | { kind: 'text'; text: string; color?: string; isDim?: boolean }
  | { kind: 'spin'; key: string }
  | { kind: 'edge'; key: string; text: string; color: string; at: number; isFresh: boolean; isLive: boolean; idx: number[]; length: number; flow: Flow }
  | { kind: 'trunk'; key: string; text: string; idx: number }

type Shown = { node: MapNode; files: Touch[] }

/**
 * 出すエージェントとファイルを選ぶ（R71）。ファイルは各ノードから新しい順に 1 個ずつ取る巡回を、全体で上限になるまで繰り返す。
 * 忙しい 1 つのノードに、ほかのノードの扇が押し出されないようにするため。並びは各ノードの中で初めて触った順のまま
 */
function choose(main: MapNode, others: readonly MapNode[]): { shown: Shown[]; restFiles: number; restAgents: number } {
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
function namesOf(shown: readonly Shown[]): Map<string, string> {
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
const space = (cells: number): Part => ({ kind: 'text', text: ' '.repeat(cells) })

/** ファイルへの線の見た目。狭いときの形（R74）では 2 マスの線で、左がファイル側（番号 1）、右がノード側（番号 0） */
function edgeOf(node: MapNode, t: Touch, now: number): Extract<Part, { kind: 'edge' }> {
  return {
    kind: 'edge',
    key: `edge:${node.id}:${t.path}`,
    text: t.kind === 'write' ? '━━' : '──',
    color: t.kind === 'write' ? 'diffAdded' : 'subtle',
    at: t.at,
    isFresh: t.at > 0 && now - t.at < GLOW_MS,
    isLive: liveOf(node) === t.path,
    idx: [1, 0],
    length: 2,
    flow: t.kind === 'write' ? 'out' : 'in',
  }
}

function markOf(node: MapNode): Part {
  return node.mark.kind === 'spin' ? { kind: 'spin', key: `map-spin:${node.id}` } : { kind: 'text', text: node.mark.text, color: node.mark.color }
}

/** ノード（印・空白・件名）を cells 桁に収める */
function nodeParts(node: MapNode, cells: number): Part[] {
  const label = fit(node.label, Math.max(1, cells - 2))
  return [markOf(node), { kind: 'text', text: pad(` ${label}`, cells - 1), isDim: node.isDim === true }]
}

/** 名前の幅を、合計が room に収まるまで大きいものから 1 桁ずつ削る。最小を割るなら null */
function shrink(widths: number[], room: number): number[] | null {
  const w = [...widths]
  let total = w.reduce((a, b) => a + b, 0)
  while (total > room) {
    let i = 0
    for (let j = 1; j < w.length; j += 1) if ((w[j] as number) > (w[i] as number)) i = j
    if ((w[i] as number) <= MIN_NAME_CELLS) return null
    w[i] = (w[i] as number) - 1
    total -= 1
  }
  return w
}

/**
 * 地図を行ごとの部品にする（R68〜R75）。width は欄の内側の桁数、now は光らせる判定に使う時刻。
 * slots は前に描いたときのエージェントの置き場（R79）。無いエージェントには空いている若い番号を当てる
 */
export function drawMap(
  main: MapNode,
  others: readonly MapNode[],
  width: number,
  now: number,
  slots: ReadonlyMap<string, number> = new Map(),
): Part[][] {
  const { shown, restFiles, restAgents } = choose(main, others)
  const names = namesOf(shown)
  const tail: Part[][] = []
  const fileCount = shown.reduce((n, s) => n + s.files.length, 0)
  if (fileCount === 0) tail.push([{ kind: 'text', text: 'このターンに触ったファイルはまだありません', isDim: true }]) // R73
  const rest = [restFiles > 0 ? `${restFiles} ファイル` : '', restAgents > 0 ? `${restAgents} 体` : ''].filter(x => x !== '')
  if (rest.length > 0) tail.push([{ kind: 'text', text: `… 他 ${rest.join('・')}`, isDim: true }]) // R71

  const body = width < MIN_MAP_CELLS ? null : radial(shown, names, width, now, assignSlots(slots, others.slice(0, MAX_MAP_AGENTS).map(n => n.id)))
  return [...(body ?? listed(shown, names, width, now)), ...tail]
}

/** エージェントの置き場（R68）。v は main から見た上下（-1 上・1 下）、h は左右（-1 左・0 真ん中・1 右） */
const PLACES: readonly { v: -1 | 1; h: -1 | 0 | 1 }[] = [
  { v: -1, h: 1 }, // 0 右上
  { v: 1, h: -1 }, // 1 左下
  { v: -1, h: -1 }, // 2 左上
  { v: 1, h: 1 }, // 3 右下
  { v: -1, h: 0 }, // 4 真上
  { v: 1, h: 0 }, // 5 真下
]
/** main の中心から、斜めに置くエージェントの端までの桁数 */
const GAP = 3

/**
 * エージェントの置き場を決める（R79）。前に置き場があったものはそのまま、新しいものには空いている一番若い番号を当てる。
 * 木の並び（R51）は返事待ちで入れ替わるので、置き場はそれに合わせて動かさない
 */
export function assignSlots(prev: ReadonlyMap<string, number>, ids: readonly string[]): Map<string, number> {
  const next = new Map<string, number>()
  for (const id of ids) {
    const s = prev.get(id)
    if (s !== undefined && s < PLACES.length) next.set(id, s)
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

/** 升目 1 つ分の中身。tail は全角の右半分 */
type Ink =
  | { kind: 'line'; ch: string }
  | { kind: 'edge'; ch: string; key: string; color: string; at: number; isFresh: boolean; isLive: boolean; idx: number; length: number; flow: Flow }
  | { kind: 'trunk'; ch: string; key: string; idx: number }
  | { kind: 'text'; ch: string; color?: string; isDim?: boolean }
  | { kind: 'spin'; key: string }
  | { kind: 'tail' }

/** 行と桁で書き込み、最後に行ごとの部品にまとめる升目。行は負の番号も使う（main の行が 0） */
class Canvas {
  private readonly rows = new Map<number, (Ink | undefined)[]>()
  constructor(private readonly width: number) {}

  put(r: number, c: number, ink: Ink) {
    if (c < 0 || c >= this.width) return
    let row = this.rows.get(r)
    if (row === undefined) {
      row = new Array<Ink | undefined>(this.width).fill(undefined)
      this.rows.set(r, row)
    }
    row[c] = ink
  }

  write(r: number, c: number, text: string, style: { color?: string; isDim?: boolean } = {}) {
    let at = c
    for (const ch of text) {
      this.put(r, at, { kind: 'text', ch, ...style })
      if (cellsOf(ch) === 2) this.put(r, at + 1, { kind: 'tail' })
      at += cellsOf(ch)
    }
  }

  parts(): Part[][] {
    const keys = [...this.rows.keys()]
    const out: Part[][] = []
    for (let r = Math.min(...keys); r <= Math.max(...keys); r += 1) {
      const row = trimEnd(merged(this.rows.get(r) ?? []))
      out.push(row.length > 0 ? row : [{ kind: 'text', text: ' ' }])
    }
    return out
  }
}

/** 隣り合う升目のうち、同じ見た目の文字と、同じ線の升目を 1 つの部品にまとめる */
function merged(row: readonly (Ink | undefined)[]): Part[] {
  const out: Part[] = []
  for (const ink of row) {
    if (ink?.kind === 'tail') continue
    const next: Part =
      ink === undefined
        ? { kind: 'text', text: ' ' }
        : ink.kind === 'line'
          ? { kind: 'text', text: ink.ch, color: 'subtle' }
          : ink.kind === 'text'
            ? { kind: 'text', text: ink.ch, ...(ink.color === undefined ? {} : { color: ink.color }), ...(ink.isDim === true ? { isDim: true } : {}) }
            : ink.kind === 'spin'
              ? { kind: 'spin', key: ink.key }
              : ink.kind === 'trunk'
                ? { kind: 'trunk', key: ink.key, text: ink.ch, idx: ink.idx }
                : { kind: 'edge', key: ink.key, text: ink.ch, color: ink.color, at: ink.at, isFresh: ink.isFresh, isLive: ink.isLive, idx: [ink.idx], length: ink.length, flow: ink.flow }
    const last = out[out.length - 1]
    if (last !== undefined && last.kind === 'text' && next.kind === 'text' && last.color === next.color && last.isDim === next.isDim)
      out[out.length - 1] = { ...last, text: last.text + next.text }
    else if (last !== undefined && last.kind === 'edge' && next.kind === 'edge' && last.key === next.key)
      out[out.length - 1] = { ...last, text: last.text + next.text, idx: [...last.idx, ...next.idx] }
    else out.push(next)
  }
  return out
}

type Leaf = { t: Touch; name: string }

/** 扇の分け方: 1 つ目を根元の行に、残りを上と下に交互に置く */
function split(leaves: readonly Leaf[]): { mid: Leaf | undefined; ups: Leaf[]; downs: Leaf[] } {
  const [mid, ...rest] = leaves
  return { mid, ups: rest.filter((_, i) => i % 2 === 0), downs: rest.filter((_, i) => i % 2 === 1) }
}

/** 扇の根元から葉の ○ までの桁数。上下に n 段あるとき、斜めの線が重ならない幅 */
const reach = (leaves: readonly Leaf[]) => {
  const { ups, downs } = split(leaves)
  return 2 * Math.max(ups.length, downs.length) + 3
}
const heightOf = (leaves: readonly Leaf[]) => {
  const { ups, downs } = split(leaves)
  return { up: ups.length, down: downs.length }
}

/** 名前に使う幅。want が avail に収まればそのまま、最小（短い名前ならその長さ）を割るなら null */
function room(want: number, avail: number): number | null {
  if (want === 0) return 0
  return avail < Math.min(want, MIN_NAME_CELLS) ? null : Math.min(want, avail)
}

/**
 * ノードの外側にファイルを扇の形で置く（R68・R69）。anchor は扇の根元の桁、side はどちらへ広げるか。
 * 上の段ほど、根元に近い桁から斜めに出す。こうすると斜めの線どうしも、横の線とも交わらない
 */
function drawFan(cv: Canvas, node: MapNode, row: number, anchor: number, side: 1 | -1, leaves: readonly Leaf[], nameCells: number, now: number) {
  if (leaves.length === 0) return
  const { mid, ups, downs } = split(leaves)
  const leafCol = anchor + side * reach(leaves)
  // 線の部品の key は、葉の ○ がある行では edge:<ノード>:<パス>、斜めだけが通るほかの行では末尾に ~<段> を付ける。
  // 画面は同じ key の Client を 2 度描けない（行が違っても）ため。
  // 点を流すため（R103）、線の各マスに、ノードの側から数えた番号（idx）と線のマスの数（length）を持たせる
  const ink = (t: Touch, ch: string, idx: number, length: number, step?: number): Ink => {
    const e = edgeOf(node, t, now)
    const key = step === undefined ? e.key : `${e.key}~${step}`
    return { kind: 'edge', ch, key, color: e.color, at: e.at, isFresh: e.isFresh, isLive: e.isLive, idx, length, flow: e.flow }
  }
  /** 斜めの j マスの後に、from から ○ まで横に引く。線のマスの数は 斜め・横・○ の合計 */
  const leaf = (r: number, l: Leaf, from: number, j: number) => {
    const length = j + Math.abs(leafCol - from) + 1
    let n = j
    for (let c = from; c !== leafCol; c += side) cv.put(r, c, ink(l.t, l.t.kind === 'write' ? '━' : '─', n++, length))
    cv.put(r, leafCol, ink(l.t, '○', n, length))
    const name = fit(l.name, nameCells)
    cv.write(r, side === 1 ? leafCol + 2 : leafCol - 1 - cellsOf(name), name)
  }
  if (mid !== undefined) leaf(row, mid, anchor, 0)
  for (const [list, v] of [
    [ups, -1],
    [downs, 1],
  ] as const) {
    list.forEach((l, i) => {
      const j = i + 1
      const start = anchor + side * 2 * (list.length - j)
      const ch = (v === -1) === (side === 1) ? '╱' : '╲'
      const length = j + Math.abs(leafCol - (start + side * j)) + 1
      for (let k = 1; k <= j; k += 1) cv.put(row + v * k, start + side * (k - 1), ink(l.t, ch, k - 1, length, k === j ? undefined : k))
      leaf(row + v * j, l, start + side * j, j)
    })
  }
}

/** 印と件名を cells 桁に収めたときの、実際の桁数。全角の途中で切ると 1 桁余るので、線の根元はこれで決める */
const cellsAfterFit = (label: string, cells: number) => 2 + cellsOf(fit(label, cells - 2))

/** ノードの印と件名を c 桁目から書く */
function drawNode(cv: Canvas, row: number, c: number, node: MapNode, labelCells: number) {
  if (node.mark.kind === 'spin') cv.put(row, c, { kind: 'spin', key: `map-spin:${node.id}` })
  else cv.put(row, c, { kind: 'text', ch: node.mark.text, color: node.mark.color })
  cv.write(row, c + 2, fit(node.label, labelCells), node.isDim === true ? { isDim: true } : {})
}

/** 置いたノード 1 つ分。row は main からの行、up・down は扇が上下に何段使うか */
type Placed = { kid: Shown; v: -1 | 1; h: -1 | 0 | 1; up: number; down: number; draw: (cv: Canvas, row: number) => void }

/** main を中央にした図（R68）。収まらなければ null */
function radial(shown: readonly Shown[], names: ReadonlyMap<string, string>, width: number, now: number, slots: ReadonlyMap<string, number>): Part[][] | null {
  const [me, ...kids] = shown as [Shown, ...Shown[]]
  const leavesOf = (files: readonly Touch[]): Leaf[] => files.map(t => ({ t, name: names.get(t.path) ?? '' }))
  const widest = (leaves: readonly Leaf[]) => Math.max(0, ...leaves.map(l => cellsOf(l.name)))
  const cx = Math.floor(width / 2)

  // main: 件名の真ん中を cx に合わせ、ファイルを左右に交互に分ける
  const mainCells = 2 + cellsOf(me.node.label)
  const mm = cx - Math.floor(mainCells / 2)
  const all = leavesOf(me.files)
  const lefts = all.filter((_, i) => i % 2 === 0)
  const rights = all.filter((_, i) => i % 2 === 1)
  const mainLeft = mm - 2
  const mainRight = mm + mainCells + 1
  const lw = room(widest(lefts), mainLeft - reach(lefts) - 1)
  const rw = room(widest(rights), width - (mainRight + reach(rights)) - 2)
  if (lw === null || rw === null) return null

  // エージェント: 置き場ごとに、件名とファイル名の幅を決める
  const placed: Placed[] = []
  for (const kid of kids) {
    const place = PLACES[slots.get(kid.node.id) ?? 0] as (typeof PLACES)[number]
    const leaves = leavesOf(kid.files)
    const want = 2 + cellsOf(kid.node.label)
    if (place.h === 0) {
      // 真上・真下: 印を cx に置き、ファイルは左右に交互に分ける
      const ls = leaves.filter((_, i) => i % 2 === 0)
      const rs = leaves.filter((_, i) => i % 2 === 1)
      const lsw = room(widest(ls), cx - 2 - reach(ls) - 1)
      const sized = rs.length === 0 ? [room(want, width - cx)] : shrink([want, widest(rs)], width - cx - reach(rs) - 3)
      if (lsw === null || sized === null || sized[0] === null || sized[0] === undefined) return null
      const label = cellsAfterFit(kid.node.label, sized[0])
      const rsw = sized[1] ?? 0
      const hl = heightOf(ls)
      const hr = heightOf(rs)
      placed.push({
        kid,
        ...place,
        up: Math.max(hl.up, hr.up),
        down: Math.max(hl.down, hr.down),
        draw: (cv, row) => {
          drawNode(cv, row, cx, kid.node, label - 2)
          drawFan(cv, kid.node, row, cx - 2, -1, ls, lsw, now)
          drawFan(cv, kid.node, row, cx + label + 1, 1, rs, rsw, now)
        },
      })
      continue
    }
    // 斜め: 右なら印を cx+GAP に置いてファイルを右へ、左なら件名の端を cx-GAP に揃えてファイルを左へ
    const avail = place.h === 1 ? width - (cx + GAP) : cx - GAP + 1
    const sized = leaves.length === 0 ? [room(want, avail)] : shrink([want, widest(leaves)], avail - reach(leaves) - 3)
    if (sized === null || sized[0] === null || sized[0] === undefined) return null
    const label = cellsAfterFit(kid.node.label, sized[0])
    const nw = sized[1] ?? 0
    const markCol = place.h === 1 ? cx + GAP : cx - GAP - label + 1
    const h = heightOf(leaves)
    placed.push({
      kid,
      ...place,
      ...h,
      draw: (cv, row) => {
        drawNode(cv, row, markCol, kid.node, label - 2)
        if (place.h === 1) drawFan(cv, kid.node, row, markCol + label + 1, 1, leaves, nw, now)
        else drawFan(cv, kid.node, row, markCol - 2, -1, leaves, nw, now)
      },
    })
  }

  // 縦の配置: main の上下に、斜めの段・真上（真下）の段の順に積む。段と段の間は 1 行空ける
  const hm = { up: Math.max(heightOf(lefts).up, heightOf(rights).up), down: Math.max(heightOf(lefts).down, heightOf(rights).down) }
  const rowOf = new Map<Placed, number>()
  for (const v of [-1, 1] as const) {
    const diag = placed.filter(p => p.v === v && p.h !== 0)
    const straight = placed.filter(p => p.v === v && p.h === 0)
    const near = (p: Placed) => (v === -1 ? p.down : p.up)
    const far = (p: Placed) => (v === -1 ? p.up : p.down)
    let edge = v === -1 ? hm.up : hm.down // main の側の、いま使っている一番外の段
    if (diag.length > 0) {
      const d = Math.max(GAP + 1, edge + Math.max(...diag.map(near)) + 2)
      for (const p of diag) rowOf.set(p, v * d)
      edge = d + Math.max(...diag.map(far))
    }
    for (const p of straight) rowOf.set(p, v * Math.max(2, edge + near(p) + 2))
  }

  const cv = new Canvas(width)
  // 線（main とエージェント）を先に、ノードと名前を後に書く。
  // R104: スピナーで出すノードへの線は、main の側から数えた番号を持つ 1 マスずつの部品にする（点を流す）
  for (const p of placed) {
    const row = rowOf.get(p) as number
    const isFlowing = p.kid.node.mark.kind === 'spin'
    let n = 0
    const put = (r: number, c: number, ch: string) => {
      cv.put(r, c, isFlowing ? { kind: 'trunk', ch, key: `trunk:${p.kid.node.id}~${n}`, idx: n } : { kind: 'line', ch })
      n += 1
    }
    if (p.h === 0) {
      for (let r = p.v; r !== row; r += p.v) put(r, cx, '│')
      continue
    }
    const ch = (p.v === -1) === (p.h === 1) ? '╱' : '╲'
    for (let k = 1; k < GAP; k += 1) put(p.v * k, cx + p.h * k, ch)
    for (let r = p.v * GAP; r !== row; r += p.v) put(r, cx + p.h * GAP, '│')
  }
  drawNode(cv, 0, mm, me.node, mainCells - 2)
  drawFan(cv, me.node, 0, mainLeft, -1, lefts, lw, now)
  drawFan(cv, me.node, 0, mainRight, 1, rights, rw, now)
  for (const p of placed) p.draw(cv, rowOf.get(p) as number)
  return cv.parts()
}

/** 狭いときの形（R74）: ファイルごとに 1 行、名前・線・触ったエージェント */
function listed(shown: readonly Shown[], names: ReadonlyMap<string, string>, width: number, now: number): Part[][] {
  const pairs = shown.flatMap(s => s.files.map(f => ({ s, f })))
  const nameCells = Math.min(Math.max(0, ...pairs.map(p => cellsOf(names.get(p.f.path) ?? ''))), Math.floor(width / 2))
  return pairs.map(({ s, f }) =>
    trimEnd([
      { kind: 'text', text: `${pad(fit(names.get(f.path) ?? '', nameCells), nameCells)} ` },
      edgeOf(s.node, f, now),
      space(1),
      ...nodeParts(s.node, Math.max(4, width - nameCells - 4)),
    ]),
  )
}

/** 行末の空白を落とす（空白だけの部品は部品ごと） */
function trimEnd(parts: Part[]): Part[] {
  const out = [...parts]
  while (out.length > 0) {
    const last = out[out.length - 1] as Part
    if (last.kind !== 'text') break
    const text = last.text.trimEnd()
    if (text !== '') {
      out[out.length - 1] = { ...last, text }
      break
    }
    out.pop()
  }
  return out
}
