// ネオンの図を組み立てる面（R167・R176・R183）。先に描いたものが勝つので、手前のもの（絵・タグ）から順に描く。
import { cellsOf } from '../model'
import type { Run } from '../raster'
import { hexOf } from './color'
import type { Rgb } from './color'

const BIT: readonly (readonly number[])[] = [
  [0x01, 0x02, 0x04, 0x40],
  [0x08, 0x10, 0x20, 0x80],
]
/** 全角の右半分のマス */
const TAIL = ''

export type Glyph = { ch: string; fg: string; bg?: string; isBold?: boolean }

export class Canvas {
  private readonly cells: (Glyph | undefined)[]
  /** 点字の点。1 マスを横 2・縦 4 に分ける */
  private readonly bits: Uint8Array
  private readonly inks: (string | undefined)[]

  constructor(
    readonly columns: number,
    readonly rows: number,
  ) {
    this.cells = new Array<Glyph | undefined>(columns * rows).fill(undefined)
    this.bits = new Uint8Array(columns * rows)
    this.inks = new Array<string | undefined>(columns * rows).fill(undefined)
  }

  isInside(x: number, y: number): boolean {
    return x >= 0 && x < this.columns && y >= 0 && y < this.rows
  }

  isFree(x: number, y: number): boolean {
    return this.isInside(x, y) && this.cells[y * this.columns + x] === undefined
  }

  /** 空いているマスに 1 文字（1 桁幅）を置く */
  put(x: number, y: number, ch: string, fg: Rgb, bg?: Rgb, isBold = false): void {
    if (!this.isFree(x, y)) return
    this.cells[y * this.columns + x] = { ch, fg: hexOf(fg), ...(bg === undefined ? {} : { bg: hexOf(bg) }), ...(isBold ? { isBold } : {}) }
  }

  /** 1 ドット（1 マスの上半分か下半分）を置く。py は上からのドット。絵が片側だけ使っているマスは、空いた側を埋める */
  pixel(x: number, py: number, ink: Rgb): void {
    const y = Math.floor(py / 2)
    const isUpper = py % 2 === 0
    if (!this.isInside(x, y)) return
    const cell = this.cells[y * this.columns + x]
    if (cell === undefined) this.put(x, y, isUpper ? '▀' : '▄', ink)
    else if (cell.bg === undefined && cell.ch === (isUpper ? '▄' : '▀')) cell.bg = hexOf(ink)
  }

  /** 文字列を置く。全角は 2 マス使う */
  text(x: number, y: number, s: string, fg: Rgb, isBold = false): void {
    let c = x
    for (const ch of s) {
      const w = cellsOf(ch)
      if (this.isFree(c, y) && (w === 1 || this.isFree(c + 1, y))) {
        this.put(c, y, ch, fg, undefined, isBold)
        if (w === 2) this.cells[y * this.columns + c + 1] = { ch: TAIL, fg: '' }
      }
      c += w
    }
  }

  /** 点を打つ。x・y はマスの単位（小数）。打った点は flush するまで図に出ない */
  dot(x: number, y: number, ink: Rgb): void {
    const px = Math.floor(x * 2 + 1)
    const py = Math.floor(y * 4 + 2)
    const c = Math.floor(px / 2)
    const r = Math.floor(py / 4)
    if (!this.isInside(c, r)) return
    const i = r * this.columns + c
    this.bits[i] = (this.bits[i] ?? 0) | BIT[px - c * 2]![py - r * 4]!
    this.inks[i] = hexOf(ink)
  }

  /** 打った点を、空いているマスに点字で写す。写した点は消す */
  flush(): void {
    for (let i = 0; i < this.cells.length; i += 1) {
      const bits = this.bits[i] ?? 0
      if (bits === 0) continue
      if (this.cells[i] === undefined) this.cells[i] = { ch: String.fromCharCode(0x2800 + bits), fg: this.inks[i] ?? '' }
      this.bits[i] = 0
    }
  }

  /** 行ごとの、同じ見た目の文字のまとまり。shift は左右に揺らす桁数（R176） */
  toRows(shift = 0): Run[][] {
    return Array.from({ length: this.rows }, (_, y) => {
      const runs: Run[] = []
      for (let x = 0; x < this.columns; x += 1) {
        const from = x - shift
        const cell = from >= 0 && from < this.columns ? this.cells[y * this.columns + from] : undefined
        if (cell?.ch === TAIL && x > 0) continue
        const isCut = cell !== undefined && cell.ch !== TAIL && cellsOf(cell.ch) === 2 && x === this.columns - 1
        const last = runs[runs.length - 1]
        if (cell === undefined || cell.ch === TAIL || isCut) {
          // 空きは前の文字列に続ける（背景の付いた文字列には続けない。背景が伸びるため）
          if (last !== undefined && last.bg === undefined) last.text += ' '
          else runs.push({ text: ' ' })
          continue
        }
        const isSame = last !== undefined && last.bg === cell.bg && (last.isBold ?? false) === (cell.isBold ?? false)
        if (isSame && (last.color === cell.fg || (last.color === undefined && last.text.trim() === ''))) {
          last.text += cell.ch
          last.color = cell.fg
        } else runs.push({ text: cell.ch, color: cell.fg, ...(cell.bg === undefined ? {} : { bg: cell.bg }), ...(cell.isBold === true ? { isBold: true } : {}) })
      }
      return runs
    })
  }
}

/** 1 つの文字列が JSON の木に載るときの、文字以外の長さ（type・key・color・children の分）と、背景色・太字の分 */
const RUN_CHARS = 78
const BG_CHARS = 30
const BOLD_CHARS = 12

/** 図を木にしたときの、およその文字数。実際より少なくは見積もらない（R183） */
export function sizeOf(rows: readonly (readonly Run[])[]): number {
  return rows.reduce((n, runs) => runs.reduce((m, r) => m + RUN_CHARS + r.text.length + (r.bg === undefined ? 0 : BG_CHARS) + (r.isBold === true ? BOLD_CHARS : 0), n + RUN_CHARS), 0)
}
