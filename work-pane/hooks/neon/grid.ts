// 流れる方眼と、横切る光の帯（R184）。グラフの空いたマスと、会話の余白の両方がここを使う。
import { hsv, INK, mix } from './color'
import type { Rgb } from './color'

const GAP_X = 10
const GAP_Y = 5
/** 縦線が 1 桁進む時間（ms）。背景はこの間隔で描き直すので、毎回ちょうど 1 桁ずつ進む（R199） */
export const COLUMN_MS = 200
/** 光の帯の段数。段を減らして、同じ色のマスを増やす（R183） */
const STEPS = 5

export type GridCell = { ch: string; step: number }

/** そのマスの罫線と、光の強さの段（0〜STEPS）。方眼の線でなければ null。flow は流れた時間（ms） */
export function gridAt(x: number, y: number, flow: number): GridCell | null {
  const isV = (x + Math.floor(flow / COLUMN_MS)) % GAP_X === 0
  const isH = (y + Math.floor(flow / (COLUMN_MS * 2))) % GAP_Y === 0
  if (!isV && !isH) return null
  const wave = Math.max(0, Math.sin(x * 0.045 + y * 0.09 - flow * 0.0009)) ** 6
  return { ch: isV && isH ? '┼' : isH ? '─' : '│', step: Math.round(wave * STEPS) }
}

/** 方眼の線のマスだけを順に渡す。線の無いマスは見ない */
export function eachGrid(columns: number, rows: number, flow: number, visit: (x: number, y: number, cell: GridCell) => void): void {
  const first = (GAP_X - (Math.floor(flow / COLUMN_MS) % GAP_X)) % GAP_X
  for (let y = 0; y < rows; y += 1) {
    const isH = (y + Math.floor(flow / (COLUMN_MS * 2))) % GAP_Y === 0
    for (let x = isH ? 0 : first; x < columns; x += isH ? 1 : GAP_X) visit(x, y, gridAt(x, y, flow)!)
  }
}

/** 段ごとの色。光の帯の色相は時間とともに青緑から桃色の間を行き来する */
export function gridInks(flow: number): Rgb[] {
  const glow = hsv(0.6 + 0.3 * Math.sin(flow * 0.0002), 0.8, 0.85)
  return Array.from({ length: STEPS + 1 }, (_, i) => mix(INK.grid, glow, (i / STEPS) * 0.6))
}
