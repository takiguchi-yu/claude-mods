// 会話の余白に出す背景（R184・R185）: 方眼と花火を、Raster のマスの列（文字・文字色・背景色の 3 つ組）にする。
import { drawBurst } from './burst'
import type { Burst } from './burst'
import type { Rgb } from './color'
import { gridAt, gridInks } from './grid'

/** 端末の既定の色 */
const DEFAULT = 0x01000000
const SPACE = 0x20
const BIT: readonly (readonly number[])[] = [
  [0x01, 0x02, 0x04, 0x40],
  [0x08, 0x10, 0x20, 0x80],
]

/** 16 段に丸めた色。Raster が 1 度に出せる色の組は 1024 までなので、段を減らす */
const packed = (c: Rgb): number => c.reduce((n, v) => (n << 8) | (Math.round(Math.max(0, Math.min(255, v)) / 17) * 17), 0)

/** visible は花火を開かせる幅（桁）。右のペインの下は見えないので、会話の側にだけ上げる */
export type Sky = { columns: number; rows: number; visible: number; ms: number; drift: number; bursts: readonly Burst[] }

/** 背景 1 コマ。返すのは [文字, 文字色, 背景色] を行の順に並べたもの */
export function paintSky(sky: Sky): Uint32Array {
  const { columns, rows, ms, drift } = sky
  const words = new Uint32Array(columns * rows * 3)
  const sec = ms / 1000
  const inks = gridInks(sec).map(packed)
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const i = (y * columns + x) * 3
      const cell = gridAt(x, y, drift, sec)
      words[i] = cell === null ? SPACE : cell.ch.charCodeAt(0)
      words[i + 1] = cell === null ? DEFAULT : inks[cell.step]!
      words[i + 2] = DEFAULT
    }
  }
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
        words[i + 1] = packed(ink)
      },
      head: (x, y, ch, ink) => {
        if (x >= 0 && x < columns && y >= 0 && y < rows) heads.push([(y * columns + x) * 3, ch.charCodeAt(0), packed(ink)])
      },
    })
  }
  for (const [i, ch, ink] of heads) {
    words[i] = ch
    words[i + 1] = ink
  }
  return words
}

/** Raster の cells（base64）にする */
export function encode(words: Uint32Array): string {
  // toBase64 は実行環境にあるが、型の版が古くて載っていない
  return (new Uint8Array(words.buffer) as unknown as { toBase64: () => string }).toBase64()
}
