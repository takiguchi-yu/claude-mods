// main の Clawd の小道具（R204）とスポットライト（R252〜R254）と考えごとの雲（R258・R259）: 宝箱・UFO・ブロック・窓・スポットライト・芽を、Clawd の中心からのドットで描く。
// 高さが足りない帯では、面の外に出た分だけ欠ける。
import type { FxKind } from '../../types'
import { brushOn, CYAN, GREEN, LEAF, PALETTE, PANEL, PINK, RED, SOIL, SQUARE, STEEL, TEAL, VIOLET, WHITE, YELLOW } from './brush'
import type { Brush, Point } from './brush'
import type { Canvas } from './canvas'
import { clamp, dim, hash, mix } from './color'
import type { Rgb } from './color'

/** 小道具を使うアクション。テストの虫は foes.ts が描く */
export type GearKind = Extract<FxKind, 'commit' | 'push' | 'build' | 'browse' | 'plan'>
/** ages は、続けて作ったタスクの芽の、植えてからの秒（R264）。plan だけが使う */
export type Gear = { kind: GearKind; t: number; isRare: boolean; ages: readonly number[] }

/** 小道具は、虫（foes.ts）と同じくらいの大きさにする（R265） */
const CHEST_OPEN = ['.YYYYY.', 'YTTTTTY', '.KKKKK.', 'YYYYYYY', 'TTYKYTT', 'TTTTTTT'] as const
const CHEST_SHUT = ['.TTTTT.', 'YYYYYYY', 'TTYKYTT', 'TTTTTTT'] as const
const UFO = ['...SCS...', '..SCCCS..', 'VVYVMVYVV', '.VVVVVVV.'] as const
const CURSOR = ['W...', 'WW..', 'WWW.', 'WWWW', '.WW.'] as const
/** 横 4・縦 3 のマスをちょうど埋める、落ちる順のブロック */
const PIECES: readonly { ink: Rgb; at: readonly (readonly [number, number])[] }[] = [
  { ink: CYAN, at: [[0, 2], [1, 2], [2, 2], [3, 2]] },
  { ink: PINK, at: [[0, 1], [0, 0], [1, 1], [2, 1]] },
  { ink: YELLOW, at: [[1, 0], [2, 0], [3, 0], [3, 1]] },
]
/** 宝箱のふたが閉まる時と、UFO が飛び去る時（秒）。火花と花火もここで出す（R246） */
export const SHUT_S = 0.95
export const LEAVE_S = 1.5
/** UFO が飛び去り始めてから、面の外へ出切るまで（秒。R255） */
const AWAY_S = 0.7
/** UFO の後ろに付く光の長さ */
const TRAIL = 9
/** ブロックを 1 回積み切って消すまで（秒） */
export const STACK_S = 3.6
/** 窓のボタンを押す時（秒） */
const CLICK_S = 0.5

const CHEST_X = 10
const easeOut = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 3

/** 小道具を描く。キャンバスは先に描いたものが勝つので、手前のものから描く */
export function drawGear(canvas: Canvas, gear: Gear, p: Point, tone: (c: Rgb) => Rgb): void {
  const { t } = gear
  const b = brushOn(canvas, p, tone)
  switch (gear.kind) {
    case 'commit':
      return drawChest(b, t, gear.isRare)
    case 'push':
      return drawUfo(b, t, gear.isRare)
    case 'build':
      return drawStack(b, t % STACK_S)
    case 'browse':
      return drawWindow(b, t)
    case 'plan':
      return drawGarden(b, gear.ages)
  }
}

function drawChest(b: Brush, t: number, isRare: boolean): void {
  const middle = CHEST_X + 3
  if (t < SHUT_S) {
    for (let k = 0; k < 7; k += 1) {
      const u = (t - k * 0.09) / 0.4
      if (u < 0 || u > 1) continue
      const x = middle + (hash(k, 3) - 0.5) * 24
      const y = Math.max(b.top, -11)
      b.star(x + (middle - x) * u, y + (-1 - y) * u * u, [CYAN, PINK, YELLOW][k % 3]!, u < 0.75)
    }
    if (t > 0.35) for (let i = 1; i < 6; i += 1) b.dot(CHEST_X + i, 0, mix(YELLOW, WHITE, 0.5 + 0.5 * Math.sin(t * 9 + i)))
    return b.art(CHEST_OPEN, CHEST_X, -2)
  }
  const a = t - SHUT_S
  for (let k = 0; k < 6 && a < 0.9; k += 1) {
    const glint = (a * 1.6 + hash(k, 8)) % 1
    b.star(middle + Math.cos(k * 1.05) * (6 + glint * 3), 1 - Math.abs(Math.sin(k * 1.05)) * (5 + glint * 3), YELLOW, glint > 0.3 && glint < 0.7)
  }
  // 金のときは、ふたの隙間から宝石があふれる
  for (let k = 0; k < 12 && isRare; k += 1) {
    const v = a - hash(k, 2) * 0.2
    if (v > 0) b.dot(middle + (hash(k, 5) - 0.5) * 24 * v, -1 - 18 * v + 26 * v * v, k % 2 === 0 ? YELLOW : WHITE)
  }
  b.art(CHEST_SHUT, CHEST_X, a < 0.1 ? 1 : 0)
}

function drawUfo(b: Brush, t: number, isRare: boolean): void {
  const high = Math.max(b.top, -12)
  const away = 1 - easeOut(t / 0.6)
  const go = clamp((t - LEAVE_S) / AWAY_S, 0, 1) ** 2
  if (go === 1) return
  const from = CHEST_X - 1
  // R255: 決まった距離で止めると、広い面では端に残って固まって見える。後ろの光まで右端を抜ける所を目指す
  const x = from + away * 26 + go * (b.right + TRAIL + 2 - from)
  const y = high - away * 6 - go * 16
  const lift = clamp((t - 0.7) / 0.75, 0, 1)
  // 金に塗り替えると窓と縁が同じ明るさになるので、窓だけ暗くする
  b.art(UFO, x, y, c => (!isRare ? c : c === CYAN ? [60, 40, 20] : c === PINK ? WHITE : c))
  if (lift < 1) b.art(CHEST_SHUT, CHEST_X, (high + 4) * lift * lift, c => mix(c, CYAN, lift * 0.45))
  if (t >= 0.6 && t < LEAVE_S) {
    for (let row = y + 4; row < 4; row += 1) {
      const half = 2 + ((row - y - 4) / Math.max(1, -y)) * 2.5
      for (let dx = -Math.round(half); dx <= half; dx += 1) {
        if (Math.abs(dx) >= half - 1) b.dot(CHEST_X + 3 + dx, row, TEAL)
        else if (Math.round(row + t * 14) % 4 === 0) b.dot(CHEST_X + 3 + dx, row, dim(CYAN, 0.8))
      }
    }
  }
  if (go > 0) for (let i = 0; i < TRAIL; i += 1) b.dot(x - 2 - i, y + 2 + Math.round(i * 0.5), dim(mix(CYAN, VIOLET, i / TRAIL), 1 - i / (TRAIL + 2)))
}

function drawStack(b: Brush, t: number): void {
  const [x, y] = [10, -2]
  const glow = t < 2.8 ? 0 : clamp((t - 2.8) / 0.25, 0, 1) * 0.8
  PIECES.forEach((piece, k) => {
    const s = (t - k * 0.8) / 0.36
    if (s < 0) return
    const drop = Math.round((1 - Math.min(1, s)) * (4 + Math.min(8, -b.top / 2)))
    for (const [c, r] of piece.at) {
      if (t >= 3.05 && Math.abs(c - 1.5) < (t - 3.05) * 7) continue // そろったら、まん中から消える
      for (const [i, j] of SQUARE) b.dot(x + c * 2 + i, y + (r - drop) * 2 + j, mix(i + j === 0 ? mix(piece.ink, WHITE, 0.45) : i + j === 2 ? dim(piece.ink, 0.6) : piece.ink, WHITE, glow))
    }
  })
  for (let j = -2; j < 6; j += 1) for (const side of [-1, 8]) b.dot(x + side, y + j, STEEL)
  for (let i = -1; i <= 8; i += 1) b.dot(x + i, y + 6, STEEL)
}

function drawWindow(b: Brush, t: number): void {
  const [x, y, w, h] = [9, -4, 11, 8]
  const isOn = t >= CLICK_S + 0.05
  const near = 1 - easeOut(t / 0.45)
  b.art(CURSOR, x + 6 + near * 7, y + 5 + near * 4 + (t >= CLICK_S && t < CLICK_S + 0.12 ? 1 : 0))
  if (isOn) b.ring(x + 6, y + 5, 2 + (t - CLICK_S - 0.05) * 14, YELLOW)
  for (let j = 0; j < h; j += 1) {
    for (let i = 0; i < w; i += 1) {
      const lamp = j === 0 ? [RED, YELLOW, GREEN][(i - 1) / 2] : undefined
      const isFrame = j === 0 || i === 0 || i === w - 1 || j === h - 1
      const isButton = i >= 3 && i <= 7 && j >= 4 && j <= 5
      const isText = j === 2 && i >= 2 && i <= 8
      b.dot(x + i, y + j, lamp ?? (isFrame ? STEEL : isButton ? (isOn ? GREEN : TEAL) : isText ? [70, 74, 110] : PANEL))
    }
  }
}

/**
 * 光の濃さの段。暗い順。ink は文字の色、half は体が半分だけ使うマスの空いた側の色。
 * 色を計算で暗くすると、16 段の丸め（hexOf）で赤や緑に濁るので、丸めても変わらない色を並べる
 */
const BEAM: readonly { glyph: string; ink: Rgb; half: Rgb }[] = [
  { glyph: '░', ink: [68, 51, 34], half: [17, 17, 34] },
  { glyph: '░', ink: [102, 85, 34], half: [34, 34, 34] },
  { glyph: '░', ink: [136, 119, 51], half: [34, 34, 34] },
  { glyph: '░', ink: [187, 153, 51], half: [51, 51, 34] },
  { glyph: '▒', ink: [153, 119, 51], half: [85, 68, 34] },
  { glyph: '▒', ink: [187, 153, 51], half: [102, 85, 34] },
]

/** 質問が出ている間のスポットライト（R252・R253）。足の行で止め、すぐ下のタグの行には描かない（R254） */
export function drawLight(canvas: Canvas, p: Point, light: number, t: number, tone: (c: Rgb) => Rgb): void {
  const step = Math.ceil(clamp(light, 0, 1) * BEAM.length)
  if (step === 0) return
  const b = brushOn(canvas, p, tone)
  if (step > 3) for (let k = 0; k < 4; k += 1) b.dot([-9, 9, -8, 8][k]!, [-5, -2, 0, -7][k]! + Math.round(Math.sin(t * 0.8 + k * 2) * 2), [255, 238, 153])
  const [core, edge] = [BEAM[step - 1]!, BEAM[Math.max(0, step - 3)]!]
  const feet = p.y + 1
  for (let y = 0; y <= Math.min(feet, canvas.rows - 1); y += 1) {
    const half = Math.round(3 + (y / Math.max(1, feet)) * 9)
    for (let x = -half; x <= half; x += 1) {
      const { glyph, ink, half: rest } = half - Math.abs(x) < 2 ? edge : core
      canvas.put(p.x + x, y, glyph, tone(ink))
      for (const j of [0, 1]) canvas.pixel(p.x + x, y * 2 + j, tone(rest))
    }
  }
}

/** 考えごとの雲。Clawd の右上に浮かべる */
const CLOUD = ['..SSSSSSS..', '.SWWWWWWWS.', 'SWWWWWWWWWS', 'SWWWWWWWWWS', '.SWWWWWWWS.', '..SSSSSSS..'] as const
const CLOUD_AT = { x: 10, y: -12 } as const
/** 雲の中の点の色と、0.1 秒ごとの点の高さ（ドット）。左から 3 コマずつずらし、いつもどれか 1 つが動くようにする（R276） */
const THOUGHT: Rgb = [40, 90, 170]
const BOUNCE = [1, 2, 1, 0, 0, 0, 0, 0, 0] as const

/** 考えている間の雲（R258）。size は 0〜1 で、大きさだけを変える（R259）。薄くすると、重なったノードを暗い雲が覆うため */
export function drawCloud(canvas: Canvas, p: Point, size: number, t: number, tone: (c: Rgb) => Rgb): void {
  if (size <= 0) return
  const b = brushOn(canvas, p, tone)
  const [wide, high] = [CLOUD[0].length, CLOUD.length]
  const y = Math.max(b.top, CLOUD_AT.y + Math.round(Math.sin(t * 2) * 0.6)) // 低い帯では、上端に合わせて下げる
  if (size === 1) {
    const step = Math.floor(t * 10 + 1e-6) // 0.3 × 10 のような小数の誤差で、1 コマ戻らないようにする
    for (let k = 0; k < 3; k += 1) for (const j of [3, 4]) b.dot(CLOUD_AT.x + 2 + k * 3, y + j - BOUNCE[(step + BOUNCE.length - k * 3) % BOUNCE.length]!, THOUGHT)
  }
  // 小さい間は、元の絵のマスを間引いて、まん中に寄せる
  const [w, h] = [Math.max(1, Math.round(wide * size)), Math.max(1, Math.round(high * size))]
  const small = Array.from({ length: h }, (_, j) => Array.from({ length: w }, (_, i) => CLOUD[Math.floor(((j + 0.5) * high) / h)]![Math.floor(((i + 0.5) * wide) / w)]!).join(''))
  b.art(small, CLOUD_AT.x + Math.floor((wide - w) / 2), y + Math.floor((high - h) / 2))
  b.dot(7, -3, PALETTE['S']!)
  if (size > 0.5) for (const [i, j] of SQUARE) b.dot(8 + i, -6 + j, PALETTE['S']!)
}

/** タスクの芽が出る順の位置（Clawd の中心からのドット。R264）。4 輪までは、幅 85 桁の図でもファイル名に掛からない */
export const BEDS = [10, 15, -10, -15, 20, -20, 25, -25] as const
/** 続けて作ったとみなす間隔と、最後の 1 輪からまとめて消えるまでの長さ（秒） */
export const SPROUT_S = 1.4

/** ages は、植えた順の、植えてからの秒 */
function drawGarden(b: Brush, ages: readonly number[]): void {
  const fade = clamp((SPROUT_S - (ages[ages.length - 1] ?? SPROUT_S)) / 0.3, 0, 1)
  ages.slice(0, BEDS.length).forEach((t, k) => drawSprout(b, BEDS[k]!, t, fade))
}

function drawSprout(b: Brush, x: number, t: number, fade: number): void {
  if (t < 0.25) return b.star(x, -8 + (t / 0.25) * 10, YELLOW)
  const grown = Math.min(4, Math.round((t - 0.25) * 16))
  for (let j = 0; j < grown; j += 1) b.dot(x, 3 - j, dim(GREEN, fade))
  if (grown >= 2) b.dot(x - 1, 2, dim(LEAF, fade))
  if (grown >= 3) for (const d of [-2, -1, 1, 2]) b.dot(x + d, d % 2 === 0 ? -1 : 0, dim(GREEN, fade))
  if (grown >= 4 && fade > 0.33) b.star(x, -3, YELLOW)
  for (let i = -2; i <= 2; i += 1) b.dot(x + i, 4, dim(SOIL, fade))
}
