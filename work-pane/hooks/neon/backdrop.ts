// 会話の余白に出す背景（R184・R185）: 方眼と花火を、Raster のマスの列（文字・文字色・背景色の 3 つ組）にする。
import { brushOn } from './brush'
import { drawBurst } from './burst'
import type { Burst } from './burst'
import { BIT, filled } from './cells'
import { dim, gold, packOf } from './color'
import type { Rgb } from './color'
import { drawFlight, drawWave, duskAt, strikeOf } from './finale'
import type { FinaleKind } from './finale'
import { COLUMN_MS, eachGrid, gridInks } from './grid'

/** 端末の既定の色 */
const DEFAULT = 0x01000000
/** 花火はペインの縁から離して開く。方眼は縁まで描く（layer.ts の cellsAt が空ける桁数） */
export const EDGE = 3

/** グラフの見せ場の、会話の側に出す続き（R285・R287・R288）。t は始まってからの秒、home は画面の中の Clawd のマス、top は図の上端の行、left は図の左端の桁 */
export type Act = { kind: FinaleKind; t: number; isRare: boolean; home: { x: number; y: number }; top: number; left: number }

/** visible は花火と方眼を描く幅（桁）。右のペインの下は見えないので、会話の側にだけ描く。ms は花火の時計、flow は方眼が流れた時間（ms） */
export type Sky = { columns: number; rows: number; visible: number; ms: number; flow: number; bursts: readonly Burst[]; act?: Act | null }

/** 最後に描いた方眼。1 桁進むまで変わらないので、花火や UFO の間のコマで使い回す */
let last: { key: string; words: Uint32Array } | null = null

/** 方眼だけの背景。step は進んだ桁数、dusk は暗さ（R285） */
function gridOf(columns: number, rows: number, width: number, step: number, dusk: number): Uint32Array {
  const key = [columns, rows, width, step, dusk].join()
  if (last?.key === key) return last.words
  const flow = step * COLUMN_MS
  const words = filled(columns * rows, DEFAULT, DEFAULT)
  // 止めている間の暗さ（R283）で描くと、端末の地の色より黒い線になって目立つので、方眼ごと消す
  if (dusk > 0.8) return words
  const inks = gridInks(flow).map(c => packOf(dim(c, 1 - dusk)))
  eachGrid(width, rows, flow, (x, y, cell) => {
    const i = (y * columns + x) * 3
    words[i] = cell.ch.charCodeAt(0)
    words[i + 1] = inks[cell.step]!
  })
  last = { key, words }
  return words
}

/** 背景 1 コマ。返すのは [文字, 文字色, 背景色] を行の順に並べたもの */
export function paintSky(sky: Sky): Uint32Array {
  const { columns, rows, ms, flow } = sky
  const act = sky.act ?? null
  const words = gridOf(columns, rows, Math.min(columns, sky.visible + EDGE), Math.floor(flow / COLUMN_MS), act === null ? 0 : duskAt(act.kind, act.t)).slice()
  if (act !== null && act.kind === 'push') drawPush(words, sky, act)
  const heads: [number, number, number][] = []
  for (const b of sky.bursts) {
    drawBurst(b, ms, {
      columns: sky.visible,
      rows,
      radius: 27,
      grains: 120,
      dot: (x, y, ink) => {
        const px = Math.floor(x * 2 + 1)
        const py = Math.floor(y * 4 + 2)
        const c = Math.floor(px / 2)
        const r = Math.floor(py / 4)
        if (c < 0 || c >= columns || r < 0 || r >= rows) return
        const i = (r * columns + c) * 3
        const was = words[i]!
        words[i] = (was >= 0x2800 && was <= 0x28ff ? was : 0x2800) | BIT[px - c * 2]![py - r * 4]!
        words[i + 1] = packOf(ink)
      },
      head: (x, y, ch, ink) => {
        if (x >= 0 && x < columns && y >= 0 && y < rows) heads.push([(y * columns + x) * 3, ch.charCodeAt(0), packOf(ink)])
      },
    })
  }
  for (const [i, ch, ink] of heads) {
    words[i] = ch
    words[i + 1] = ink
  }
  return words
}

/** push の UFO と大きな輪。グラフと同じ式を、画面の座標で描く */
function drawPush(words: Uint32Array, sky: Sky, act: Act): void {
  const { columns, rows } = sky
  const edge = Math.min(columns, sky.visible + EDGE)
  const pixel = (x: number, py: number, ink: Rgb): void => {
    const y = Math.floor(py / 2)
    if (x < 0 || x >= edge || y < 0 || y >= rows) return
    const i = (y * columns + x) * 3
    const half = py % 2 === 0 ? UPPER : LOWER
    if (words[i] === UPPER || words[i] === LOWER) {
      if (words[i] !== half && words[i + 2] === DEFAULT) words[i + 2] = packOf(ink)
      return
    }
    words[i] = half
    words[i + 1] = packOf(ink)
  }
  const at = brushOn({ columns, pixel, dot: () => undefined }, act.home, act.isRare ? gold : c => c)
  const b = { ...at, top: (act.top - act.home.y) * 2 }
  const a = act.t - strikeOf('push')
  drawFlight(b, a, act.home.x, true, act.isRare)
  drawWave(b, a)
}
const UPPER = 0x2580
const LOWER = 0x2584
