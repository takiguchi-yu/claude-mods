// 会話の余白に出す背景（R184・R185）: 方眼と花火を、Raster のマスの列（文字・文字色・背景色の 3 つ組）にする。
import { drawBurst } from './burst'
import type { Burst } from './burst'
import { BIT, filled } from './cells'
import { packOf } from './color'
import { eachGrid, gridInks } from './grid'

/** 端末の既定の色 */
const DEFAULT = 0x01000000
/** 花火はペインの縁から離して開く。方眼は縁まで描く（layer.ts の cellsAt が空ける桁数） */
export const EDGE = 3

/** visible は花火と方眼を描く幅（桁）。右のペインの下は見えないので、会話の側にだけ描く。ms は花火の時計、flow は方眼が流れた時間（ms） */
export type Sky = { columns: number; rows: number; visible: number; ms: number; flow: number; bursts: readonly Burst[] }

/** 背景 1 コマ。返すのは [文字, 文字色, 背景色] を行の順に並べたもの */
export function paintSky(sky: Sky): Uint32Array {
  const { columns, rows, ms, flow } = sky
  const words = filled(columns * rows, DEFAULT, DEFAULT)
  const inks = gridInks(flow).map(packOf)
  eachGrid(Math.min(columns, sky.visible + EDGE), rows, flow, (x, y, cell) => {
    const i = (y * columns + x) * 3
    words[i] = cell.ch.charCodeAt(0)
    words[i + 1] = inks[cell.step]!
  })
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
