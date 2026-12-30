// 小道具と虫を描く筆: Clawd の中心からのドットで、色の付いた点・絵・輪・星を置く。
import type { Rgb } from './color'

export type Point = { x: number; y: number }
/** 描かれる面。グラフの Canvas と、会話の余白の背景（backdrop.ts）が満たす。x はマス、py は上からのドット、dot はマスの単位の小数 */
export type Surface = { columns: number; pixel: (x: number, py: number, ink: Rgb) => void; dot: (x: number, y: number, ink: Rgb) => void }
export type Brush = {
  /** 面の上端と右端（中心からのドット） */
  top: number
  right: number
  dot: (x: number, y: number, c: Rgb) => void
  art: (lines: readonly string[], x: number, y: number, tone?: (c: Rgb) => Rgb) => void
  ring: (x: number, y: number, r: number, c: Rgb) => void
  star: (x: number, y: number, c: Rgb, isBig?: boolean) => void
}

export const WHITE: Rgb = [255, 255, 255]
export const YELLOW: Rgb = [255, 225, 60]
export const ORANGE: Rgb = [255, 150, 40]
export const RED: Rgb = [255, 50, 80]
export const GREEN: Rgb = [80, 255, 150]
export const LEAF: Rgb = [30, 150, 90]
export const CYAN: Rgb = [40, 240, 255]
export const TEAL: Rgb = [30, 130, 170]
export const VIOLET: Rgb = [170, 90, 255]
export const SOIL: Rgb = [95, 50, 160]
export const PINK: Rgb = [255, 60, 200]
export const STEEL: Rgb = [110, 118, 150]
export const PANEL: Rgb = [30, 26, 50]
export const PALETTE: Readonly<Record<string, Rgb>> = { W: WHITE, K: PANEL, Y: YELLOW, R: RED, G: GREEN, g: LEAF, C: CYAN, V: VIOLET, M: PINK, y: [170, 120, 20], D: STEEL, T: [126, 70, 40], t: [84, 46, 30], S: [205, 212, 230] }

export const PLUS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const
export const SQUARE = [[0, 0], [1, 0], [0, 1], [1, 1]] as const

export function brushOn(canvas: Surface, p: Point, tone: (c: Rgb) => Rgb): Brush {
  const dot: Brush['dot'] = (x, y, c) => canvas.pixel(p.x + Math.round(x), p.y * 2 + Math.round(y), tone(c))
  return {
    top: -p.y * 2,
    right: canvas.columns - p.x,
    dot,
    art: (lines, x, y, paint = c => c) =>
      lines.forEach((line, j) =>
        [...line].forEach((ch, i) => {
          const ink = PALETTE[ch]
          if (ink !== undefined) dot(x + i, y + j, paint(ink))
        }),
      ),
    ring: (x, y, r, c) => {
      const n = Math.ceil(r * 7)
      for (let i = 0; i < n; i += 1) canvas.dot(p.x + x + Math.cos((i / n) * Math.PI * 2) * r, p.y + (y + Math.sin((i / n) * Math.PI * 2) * r) / 2, tone(c))
    },
    star: (x, y, c, isBig = true) => {
      dot(x, y, WHITE)
      if (isBig) for (const [dx, dy] of PLUS) dot(x + dx, y + dy, c)
    },
  }
}
