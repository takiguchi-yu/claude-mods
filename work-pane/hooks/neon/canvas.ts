// ネオンの図を組み立てる面（R167・R176・R183）。先に描いたものが勝つので、手前のもの（絵・タグ）から順に描く。
import { cellsOf } from '../model'
import type { Run } from '../raster'
import { BIT, encode, filled, SPACE } from './cells'
import { hexFrom, mix, NIGHT, NIGHT_RGB, packOf } from './color'
import type { Rgb } from './color'

/** 空いたマスと、全角の右半分のマス。文字のマスは符号位置を持つ */
const EMPTY = 0
const TAIL = 1
const NONE = -1

/** Raster に置けない文字（全角など。Raster は 1 桁幅の文字だけを受ける）。図の上に文字として重ねる */
export type Wide = { x: number; y: number; text: string; color: string; isBold: boolean }
/** Raster で描く 1 コマ（R278） */
export type Frame = { cells: string; wides: Wide[] }

export class Canvas {
  private readonly chars: Uint32Array
  private readonly inks: Uint32Array
  private readonly grounds: Int32Array
  private readonly bolds: Uint8Array
  /** 点字の点と色。打ったマスの番号は dotted に覚える */
  private readonly bits: Uint8Array
  private readonly dotInks: Uint32Array
  private dotted: number[] = []
  /** これから描くものを暗くする割合（0〜1）。先に描いた手前のものは明るいまま残る（R283） */
  shade = 0

  constructor(
    readonly columns: number,
    readonly rows: number,
  ) {
    const n = columns * rows
    this.chars = new Uint32Array(n)
    this.inks = new Uint32Array(n)
    this.grounds = new Int32Array(n).fill(NONE)
    this.bolds = new Uint8Array(n)
    this.bits = new Uint8Array(n)
    this.dotInks = new Uint32Array(n)
  }

  private pack(ink: Rgb): number {
    return packOf(this.shade === 0 ? ink : mix(ink, NIGHT_RGB, this.shade))
  }

  isInside(x: number, y: number): boolean {
    return x >= 0 && x < this.columns && y >= 0 && y < this.rows
  }

  isFree(x: number, y: number): boolean {
    return this.isInside(x, y) && this.chars[y * this.columns + x] === EMPTY
  }

  /** 空いているマスに 1 文字（1 桁幅）を置く */
  put(x: number, y: number, ch: string, fg: Rgb, bg?: Rgb, isBold = false): void {
    if (!this.isFree(x, y)) return
    const i = y * this.columns + x
    this.chars[i] = ch.codePointAt(0)!
    this.inks[i] = this.pack(fg)
    if (bg !== undefined) this.grounds[i] = this.pack(bg)
    if (isBold) this.bolds[i] = 1
  }

  /** 1 ドット（1 マスの上半分か下半分）を置く。py は上からのドット。絵が片側だけ使っているマスは、空いた側を埋める */
  pixel(x: number, py: number, ink: Rgb): void {
    const y = Math.floor(py / 2)
    const isUpper = py % 2 === 0
    if (!this.isInside(x, y)) return
    const i = y * this.columns + x
    if (this.chars[i] === EMPTY) this.put(x, y, isUpper ? '▀' : '▄', ink)
    else if (this.grounds[i] === NONE && this.chars[i] === (isUpper ? LOWER : UPPER)) this.grounds[i] = this.pack(ink)
  }

  /** 文字列を置く。全角は 2 マス使う */
  text(x: number, y: number, s: string, fg: Rgb, isBold = false): void {
    let c = x
    for (const ch of s) {
      const w = cellsOf(ch)
      if (this.isFree(c, y) && (w === 1 || this.isFree(c + 1, y))) {
        this.put(c, y, ch, fg, undefined, isBold)
        if (w === 2) this.chars[y * this.columns + c + 1] = TAIL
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
    if (this.bits[i] === 0) this.dotted.push(i)
    this.bits[i] = this.bits[i]! | BIT[px - c * 2]![py - r * 4]!
    this.dotInks[i] = this.pack(ink)
  }

  /** 打った点を、空いているマスに点字で写す。写した点は消す */
  flush(): void {
    for (const i of this.dotted) {
      if (this.chars[i] === EMPTY) {
        this.chars[i] = 0x2800 + this.bits[i]!
        this.inks[i] = this.dotInks[i]!
      }
      this.bits[i] = 0
    }
    this.dotted = []
  }

  /** 行ごとの、同じ見た目の文字のまとまり。shift は左右に揺らす桁数（R176） */
  toRows(shift = 0): Run[][] {
    return Array.from({ length: this.rows }, (_, y) => {
      const runs: Run[] = []
      for (let x = 0; x < this.columns; x += 1) {
        const from = x - shift
        const i = y * this.columns + from
        const code = from >= 0 && from < this.columns ? this.chars[i]! : EMPTY
        if (code === TAIL && x > 0) continue
        const ch = code === EMPTY || code === TAIL ? ' ' : String.fromCodePoint(code)
        const isCut = code > 0xff && x === this.columns - 1 && cellsOf(ch) === 2
        const last = runs[runs.length - 1]
        if (code <= TAIL || isCut) {
          // 空きは前の文字列に続ける（背景の付いた文字列には続けない。背景が伸びるため）
          if (last !== undefined && last.bg === undefined) last.text += ' '
          else runs.push({ text: ' ' })
          continue
        }
        const color = hexFrom(this.inks[i]!)
        const bg = this.grounds[i] === NONE ? undefined : hexFrom(this.grounds[i]!)
        const isBold = this.bolds[i] === 1
        const isSame = last !== undefined && last.bg === bg && (last.isBold ?? false) === isBold
        if (isSame && (last.color === color || (last.color === undefined && last.text.trim() === ''))) {
          last.text += ch
          last.color = color
        } else runs.push({ text: ch, color, ...(bg === undefined ? {} : { bg }), ...(isBold ? { isBold } : {}) })
      }
      return runs
    })
  }

  /** Raster の 1 コマ。全角と、幅の決まらない文字は空けて、上に重ねる文字として返す（R278） */
  toFrame(shift = 0): Frame {
    const words = filled(this.columns * this.rows, 0xffffff, NIGHT_INK)
    const wides: Wide[] = []
    for (let y = 0; y < this.rows; y += 1) {
      /** 直前に重ねた文字列の、次の桁 */
      let end = NONE
      for (let from = 0; from < this.columns; from += 1) {
        const at = y * this.columns + from
        const code = this.chars[at]!
        const x = from + shift
        if (code <= TAIL || x < 0 || x >= this.columns) continue
        const color = this.inks[at]!
        if (!isDrawable(code)) {
          const text = String.fromCodePoint(code)
          const w = cellsOf(text)
          if (x + w > this.columns) continue
          const last = wides[wides.length - 1]
          if (last !== undefined && end === x && last.color === hexFrom(color)) last.text += text
          else wides.push({ x, y, text, color: hexFrom(color), isBold: this.bolds[at] === 1 })
          end = x + w
          continue
        }
        const i = (y * this.columns + x) * 3
        words[i] = code
        words[i + 1] = color
        if (this.grounds[at] !== NONE) words[i + 2] = this.grounds[at]!
      }
    }
    return { cells: encode(words), wides }
  }
}

const UPPER = '▀'.charCodeAt(0)
const LOWER = '▄'.charCodeAt(0)
const NIGHT_INK = Number.parseInt(NIGHT.slice(1), 16)

/** Raster に置ける、必ず 1 桁幅の文字か。ASCII と、演出が使う記号（矢印から絵記号まで）と点字だけを通す。1 文字でも外れると図ごと拒まれる */
const isDrawable = (code: number): boolean => (code >= SPACE && code <= 0x7e) || code === 0xb7 || (code >= 0x2500 && code <= 0x25ff) || SIGNS.has(code) || (code >= 0x2800 && code <= 0x28ff)
const SIGNS: ReadonlySet<number> = new Set([...'✦★•'].map(ch => ch.charCodeAt(0)))

/** 1 つの文字列が JSON の木に載るときの、文字以外の長さ（type・key・color・children の分）と、背景色・太字の分 */
const RUN_CHARS = 78
const BG_CHARS = 30
const BOLD_CHARS = 12

/** 図を木にしたときの、およその文字数。実際より少なくは見積もらない（R183） */
export function sizeOf(rows: readonly (readonly Run[])[]): number {
  return rows.reduce((n, runs) => runs.reduce((m, r) => m + RUN_CHARS + r.text.length + (r.bg === undefined ? 0 : BG_CHARS) + (r.isBold === true ? BOLD_CHARS : 0), n + RUN_CHARS), 0)
}
