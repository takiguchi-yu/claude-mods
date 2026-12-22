// 流れる方眼と、横切る光の帯（R184）。グラフの空いたマスと、会話の余白の両方がここを使う。
import { hsv, INK, mix } from './color'
import type { Rgb } from './color'

const GAP_X = 10
const GAP_Y = 5
/** 光の帯の段数。段を減らして、同じ色のマスを増やす（R183） */
const STEPS = 5

export type GridCell = { ch: string; step: number }

/** そのマスの罫線と、光の強さの段（0〜STEPS）。方眼の線でなければ null */
export function gridAt(x: number, y: number, drift: number, sec: number): GridCell | null {
  const isV = (x + Math.floor(drift * 2)) % GAP_X === 0
  const isH = (y + Math.floor(drift)) % GAP_Y === 0
  if (!isV && !isH) return null
  const wave = Math.max(0, Math.sin(x * 0.045 + y * 0.09 - sec * 0.9)) ** 6
  return { ch: isV && isH ? '┼' : isH ? '─' : '│', step: Math.round(wave * STEPS) }
}

/** 段ごとの色。光の帯の色相は時間とともに青緑から桃色の間を行き来する */
export function gridInks(sec: number): Rgb[] {
  const glow = hsv(0.6 + 0.3 * Math.sin(sec * 0.2), 0.8, 0.85)
  return Array.from({ length: STEPS + 1 }, (_, i) => mix(INK.grid, glow, (i / STEPS) * 0.6))
}
