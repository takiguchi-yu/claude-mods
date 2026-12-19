// 地図（R63・R68〜R75）: エージェントとファイルをノードにした図を、行ごとの部品の並びにする。
// main を中心に、main が触ったファイルを左、エージェントを右、そのファイルをさらに右に置く。
// 文字の図で 1 つのノードに線を集めると交差して読めないので、同じファイルは触ったエージェントごとに出す。
import type { Touch } from '../types'
import { cellsOf, fit } from './model'

/** 全体で出すファイルの上限（R71） */
export const MAX_MAP_FILES = 12
/** 出すエージェントの上限（main を除く。R71） */
export const MAX_MAP_AGENTS = 6
/** 線を光らせる長さ（R72） */
export const GLOW_MS = 1000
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
export type MapNode = { id: string; mark: Mark; label: string; isDim?: boolean; touches: readonly Touch[] }

/** 1 行を組み立てる部品。spin はスピナー、edge はファイルへの線（光らせることがある） */
export type Part =
  | { kind: 'text'; text: string; color?: string; isDim?: boolean }
  | { kind: 'spin'; key: string }
  | { kind: 'edge'; key: string; text: string; color: string; at: number; isFresh: boolean }

/** 罫線のつなぎ目。上下左右のどちらに線が伸びるかで文字を決める */
export function junction(up: boolean, down: boolean, left: boolean, right: boolean): string {
  const key = `${up ? 'u' : ''}${down ? 'd' : ''}${left ? 'l' : ''}${right ? 'r' : ''}`
  const table: Readonly<Record<string, string>> = {
    ud: '│',
    dr: '┌',
    ur: '└',
    udr: '├',
    dl: '┐',
    ul: '┘',
    udl: '┤',
    lr: '─',
    dlr: '┬',
    ulr: '┴',
    udlr: '┼',
    u: '│',
    d: '│',
    l: '─',
    r: '─',
  }
  return table[key] ?? ' '
}

type Shown = { node: MapNode; files: Touch[] }

/** 出すエージェントとファイルを選ぶ（R71）。ファイルは新しい順に全体で上限まで、各ノードの中では初めて触った順 */
function choose(main: MapNode, others: readonly MapNode[]): { shown: Shown[]; restFiles: number; restAgents: number } {
  const nodes = [main, ...others.slice(0, MAX_MAP_AGENTS)]
  const all = nodes.flatMap(n => n.touches.map(t => ({ id: n.id, t })))
  const keep = new Set(
    [...all]
      .sort((a, b) => b.t.at - a.t.at)
      .slice(0, MAX_MAP_FILES)
      .map(x => `${x.id}\u0000${x.t.path}`),
  )
  const shown = nodes.map(node => ({ node, files: node.touches.filter(t => keep.has(`${node.id}\u0000${t.path}`)) }))
  return { shown, restFiles: all.length - keep.size, restAgents: Math.max(0, others.length - MAX_MAP_AGENTS) }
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
const padStart = (s: string, cells: number) => ' '.repeat(Math.max(0, cells - cellsOf(s))) + s
const space = (cells: number): Part => ({ kind: 'text', text: ' '.repeat(cells) })
const line = (text: string): Part => ({ kind: 'text', text, color: 'subtle' })

function edgeOf(node: MapNode, t: Touch, now: number): Part {
  return {
    kind: 'edge',
    key: `edge:${node.id}:${t.path}`,
    text: t.kind === 'write' ? '━━' : '──',
    color: t.kind === 'write' ? 'diffAdded' : 'subtle',
    at: t.at,
    isFresh: t.at > 0 && now - t.at < GLOW_MS,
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

/** 地図を行ごとの部品にする（R68〜R75）。width は欄の内側の桁数、now は光らせる判定に使う時刻 */
export function drawMap(main: MapNode, others: readonly MapNode[], width: number, now: number): Part[][] {
  const { shown, restFiles, restAgents } = choose(main, others)
  const names = namesOf(shown)
  const tail: Part[][] = []
  const fileCount = shown.reduce((n, s) => n + s.files.length, 0)
  if (fileCount === 0) tail.push([{ kind: 'text', text: 'このターンに触ったファイルはまだありません', isDim: true }]) // R73
  const rest = [restFiles > 0 ? `ファイル ${restFiles}` : '', restAgents > 0 ? `エージェント ${restAgents}` : ''].filter(x => x !== '')
  if (rest.length > 0) tail.push([{ kind: 'text', text: `… 他 ${rest.join('・')}`, isDim: true }]) // R71

  const body = width < MIN_MAP_CELLS ? null : radial(shown, names, width, now)
  return [...(body ?? listed(shown, names, width, now)), ...tail]
}

/** main を中心にした図（R68）。収まらなければ null */
function radial(shown: readonly Shown[], names: ReadonlyMap<string, string>, width: number, now: number): Part[][] | null {
  const [me, ...kids] = shown as [Shown, ...Shown[]]
  const nameCells = (files: readonly Touch[]) => Math.max(0, ...files.map(f => cellsOf(names.get(f.path) ?? '')))
  const hasLeft = me.files.length > 0
  const hasKids = kids.length > 0
  const hasKidFiles = kids.some(k => k.files.length > 0)
  const mainCells = 2 + cellsOf(me.node.label)
  // 幅: 左の名前 + 「 ━━┐── 」、main、「 ──┬── 」+ エージェント、「 ──┐━━ 」+ 右の名前（つなぎはどれも 7 桁）
  const fixed = (hasLeft ? 7 : 0) + mainCells + (hasKids ? 7 : 0) + (hasKidFiles ? 7 : 0)
  const want = [hasLeft ? nameCells(me.files) : 0, hasKids ? Math.max(...kids.map(k => 2 + cellsOf(k.node.label))) : 0, hasKidFiles ? nameCells(kids.flatMap(k => k.files)) : 0]
  const sized = shrink(
    want.filter(w => w > 0),
    width - fixed,
  )
  if (sized === null) return null
  const it = sized[Symbol.iterator]()
  const [lw, cw, rw] = want.map(w => (w > 0 ? (it.next().value as number) : 0)) as [number, number, number]

  // 縦の配置: エージェントごとに、触ったファイルの数（最低 1）の行を取る
  const blocks: { start: number; row: number; kid: Shown }[] = []
  let next = 0
  for (const kid of kids) {
    const h = Math.max(1, kid.files.length)
    blocks.push({ start: next, row: next + Math.floor((h - 1) / 2), kid })
    next += h
  }
  const mainRow = hasKids ? (blocks[Math.floor((blocks.length - 1) / 2)] as (typeof blocks)[number]).row : 0
  const leftStart = mainRow - Math.floor((me.files.length - 1) / 2)
  const top = Math.min(0, hasLeft ? leftStart : 0)
  const bottom = Math.max(next - 1, hasLeft ? leftStart + me.files.length - 1 : 0, mainRow)
  const kidRows = blocks.map(b => b.row)
  const firstKid = kidRows[0] ?? mainRow
  const lastKid = kidRows[kidRows.length - 1] ?? mainRow

  const rows: Part[][] = []
  for (let r = top; r <= bottom; r += 1) {
    const parts: Part[] = []
    if (hasLeft) {
      const j = r - leftStart
      const f = j >= 0 && j < me.files.length ? (me.files[j] as Touch) : null
      if (f === null) parts.push(space(lw + 3))
      else parts.push({ kind: 'text', text: padStart(fit(names.get(f.path) ?? '', lw), lw) + ' ' }, edgeOf(me.node, f, now))
      const inSpan = r >= leftStart && r <= leftStart + me.files.length - 1
      parts.push(line(inSpan ? junction(r > leftStart, r < leftStart + me.files.length - 1, f !== null, r === mainRow) : ' '))
      parts.push(line(r === mainRow ? '── ' : '   '))
    }
    if (r === mainRow) parts.push(...nodeParts(me.node, mainCells))
    else parts.push(space(mainCells))
    if (hasKids) {
      const block = blocks.find(b => r >= b.start && r < b.start + Math.max(1, b.kid.files.length))
      const isKidRow = block !== undefined && block.row === r
      parts.push(line(r === mainRow ? ' ──' : '   '))
      const inSpan = r >= firstKid && r <= lastKid
      parts.push(line(inSpan ? junction(r > firstKid, r < lastKid, r === mainRow, isKidRow) : ' '))
      parts.push(line(isKidRow ? '── ' : '   '))
      if (isKidRow && block !== undefined) parts.push(...nodeParts(block.kid.node, cw))
      else parts.push(space(cw))
      if (hasKidFiles && block !== undefined && block.kid.files.length > 0) {
        const files = block.kid.files
        const j = r - block.start
        const f = files[j] as Touch
        parts.push(line(isKidRow ? ' ──' : '   '))
        parts.push(line(junction(j > 0, j < files.length - 1, isKidRow, true)))
        parts.push(edgeOf(block.kid.node, f, now), { kind: 'text', text: ` ${fit(names.get(f.path) ?? '', rw)}` })
      }
    }
    rows.push(trimEnd(parts))
  }
  return rows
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
