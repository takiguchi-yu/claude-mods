// main の Clawd の小道具（R204・R243）とスポットライト（R252〜R254）と考えごとの雲（R258・R259）: 虫・宝箱・UFO・ブロック・窓・スポットライト・芽を、Clawd の中心からのドットで描く。
// 高さが足りない帯では、面の外に出た分だけ欠ける。
import type { FxKind } from '../../types'
import type { Canvas } from './canvas'
import { clamp, dim, hash, mix } from './color'
import type { Rgb } from './color'

/** 小道具を使うアクション。foe は、テストの失敗で撃ち返す虫（R243） */
export type GearKind = Extract<FxKind, 'test' | 'pass' | 'commit' | 'push' | 'build' | 'browse' | 'plan'> | 'foe'
/** bug は、テストの相手の虫の番号（BUGS） */
export type Gear = { kind: GearKind; t: number; isRare: boolean; bug: number }

type Point = { x: number; y: number }
type Brush = {
  /** 面の上端と右端（中心からのドット） */
  top: number
  right: number
  dot: (x: number, y: number, c: Rgb) => void
  art: (lines: readonly string[], x: number, y: number, tone?: (c: Rgb) => Rgb) => void
  ring: (x: number, y: number, r: number, c: Rgb) => void
  star: (x: number, y: number, c: Rgb, isBig?: boolean) => void
}

const WHITE: Rgb = [255, 255, 255]
const YELLOW: Rgb = [255, 225, 60]
const ORANGE: Rgb = [255, 150, 40]
const RED: Rgb = [255, 50, 80]
const GREEN: Rgb = [80, 255, 150]
const LEAF: Rgb = [30, 150, 90]
const CYAN: Rgb = [40, 240, 255]
const TEAL: Rgb = [30, 130, 170]
const VIOLET: Rgb = [170, 90, 255]
const SOIL: Rgb = [95, 50, 160]
const PINK: Rgb = [255, 60, 200]
const STEEL: Rgb = [110, 118, 150]
const PANEL: Rgb = [30, 26, 50]
const PALETTE: Readonly<Record<string, Rgb>> = { W: WHITE, K: PANEL, Y: YELLOW, R: RED, G: GREEN, g: LEAF, C: CYAN, V: VIOLET, M: PINK, y: [170, 120, 20], D: STEEL, T: [126, 70, 40], t: [84, 46, 30], S: [205, 212, 230] }

/** テストの相手の虫（R256）。Clawd の半分ほどの幅で、2 コマずつ。まるい虫・てんとう虫・いも虫 */
export const BUGS = [
  [
    ['.y...y.', '..YYY..', '.YYYYY.', 'YWKYWKY', 'YYYYYYY', '.y.y.y.'],
    ['.y...y.', '..YYY..', '.YYYYY.', 'YWKYWKY', 'YYYYYYY', 'y..y..y'],
  ],
  [
    ['.D.....', '..RRRR.', 'DDRKRRR', 'WDRRRKR', 'DDRRKRR', '.D.D.D.'],
    ['.D.....', '..RRRR.', 'DDRKRRR', 'WDRRRKR', 'DDRRKRR', 'D..D..D'],
  ],
  [
    ['g.g......', 'GGGG.....', 'KGKG.GGg.', 'GGGGgGGgG', '.g..g.g.g'],
    ['g.g......', 'GGGG.....', 'KGKG.gGG.', 'GGGGGgGGg', 'g..g.g.g.'],
  ],
] as const
/** 今回の虫を決める（R256）。0 以上 1 未満の数から選ぶ */
export const bugOf = (random: number): number => Math.floor(random * BUGS.length)
const CHEST_OPEN = ['.YYYYYYYYY.', 'YTTTTTTTTTY', 'YtttttttttY', 'YtttttttttY', '.KKKKKKKKK.', 'KKKKKKKKKKK', 'YYYYYYYYYYY', 'TTTTYYYTTTT', 'TTTTYKYTTTT', 'YTTTTYTTTTY', 'TTTTTTTTTTT'] as const
const CHEST_SHUT = ['.TTTTTTTTT.', 'TTTTTTTTTTT', 'YYYYYYYYYYY', 'TTTTYYYTTTT', 'TTTTYKYTTTT', 'YTTTTYTTTTY', 'TTTTTTTTTTT'] as const
const UFO = ['......SSS......', '.....SCCCS.....', '....SCCCCCS....', '.VVVVVVVVVVVVV.', 'VMVVYVVMVVYVVMV', '..VVVVVVVVVVV..'] as const
const CURSOR = ['W....', 'WW...', 'WWW..', 'WWWW.', 'WWWWW', 'WWW..', 'W.WW.', '...W.'] as const
/** 横 6・縦 4 のマスをちょうど埋める、落ちる順のブロック */
const PIECES: readonly { ink: Rgb; at: readonly (readonly [number, number])[] }[] = [
  { ink: CYAN, at: [[0, 3], [1, 3], [2, 3], [3, 3]] },
  { ink: YELLOW, at: [[4, 3], [5, 3], [4, 2], [5, 2]] },
  { ink: [80, 140, 255], at: [[0, 2], [1, 2], [2, 2], [0, 1]] },
  { ink: PINK, at: [[3, 2], [3, 1], [4, 1], [5, 1]] },
  { ink: GREEN, at: [[1, 1], [2, 1], [0, 0], [1, 0]] },
  { ink: VIOLET, at: [[2, 0], [3, 0], [4, 0], [5, 0]] },
]
const PLUS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const
const SQUARE = [[0, 0], [1, 0], [0, 1], [1, 1]] as const

/** 撃つ間隔と、敵の弾の間隔（秒） */
export const SHOT_S = 0.6
export const FOE_SHOT_S = 1.2
/** 宝箱のふたが閉まる時と、UFO が飛び去る時（秒）。火花と花火もここで出す（R246） */
export const SHUT_S = 0.95
export const LEAVE_S = 1.5
/** UFO が飛び去り始めてから、面の外へ出切るまで（秒。R255） */
const AWAY_S = 0.7
/** UFO の後ろに付く光の長さ */
const TRAIL = 14
/** ブロックを 1 回積み切って消すまで（秒） */
export const STACK_S = 3.6
/** 窓のボタンを押す時（秒） */
const CLICK_S = 0.5

const BUG_X = 17
/** Clawd の足元（中心からのドット）。虫はここに立つ */
const GROUND = 4
const CHEST_X = 11
const easeOut = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 3

function brushOn(canvas: Canvas, p: Point, tone: (c: Rgb) => Rgb): Brush {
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

/** 小道具を描く。キャンバスは先に描いたものが勝つので、手前のものから描く */
export function drawGear(canvas: Canvas, gear: Gear, p: Point, tone: (c: Rgb) => Rgb): void {
  const { t } = gear
  const bug = BUGS[gear.bug] ?? BUGS[0]
  const b = brushOn(canvas, p, tone)
  switch (gear.kind) {
    case 'test':
      return drawFight(b, t, bug)
    case 'pass':
      return drawVictory(b, t, bug[0])
    case 'foe':
      b.art(bug[Math.floor(t * 6) % 2]!, BUG_X, GROUND - bug[0].length)
      if (t < 0.25) for (let x = 7; x < BUG_X; x += 1) for (const y of [-1, 0, 1]) b.dot(x, y, y === 0 ? WHITE : RED)
      return
    case 'commit':
      return drawChest(b, t, gear.isRare)
    case 'push':
      return drawUfo(b, t, gear.isRare)
    case 'build':
      return drawStack(b, t % STACK_S)
    case 'browse':
      return drawWindow(b, t)
    case 'plan':
      return drawSprout(b, t)
  }
}

function drawFight(b: Brush, t: number, bug: (typeof BUGS)[number]): void {
  const isHit = t > SHOT_S && t % SHOT_S < 0.12
  b.art(bug[Math.floor(t * 4) % 2]!, BUG_X + (isHit ? 1 : 0), GROUND - bug[0].length - Math.round(Math.abs(Math.sin(t * 3))), c => (isHit ? mix(c, WHITE, 0.6) : c))
  const shot = (t % SHOT_S) / 0.5
  if (shot < 1) for (let i = 0; i < 3; i += 1) b.dot(8 + shot * 9 + i, 0, i === 2 ? WHITE : CYAN)
  const back = (t % FOE_SHOT_S) / 1.1
  if (back < 1) for (const [x, y] of SQUARE) b.dot(BUG_X - 2 - back * 26 + x, 2 + y, x === 1 ? ORANGE : RED)
}

function drawVictory(b: Brush, t: number, art: readonly string[]): void {
  const top = GROUND - art.length
  if (t < 0.2) return b.art(art, BUG_X + (Math.floor(t * 20) % 2), top, c => mix(c, WHITE, 0.7))
  const a = t - 0.2
  const [middle, waist] = [Math.floor(art[0]!.length / 2), Math.floor(art.length / 2)]
  const x = BUG_X + middle
  const y = top + waist
  art.forEach((line, j) =>
    [...line].forEach((ch, i) => {
      const ink = PALETTE[ch]
      if (ink === undefined || hash(i, j) < a * 0.9) return
      const spread = 1 + a * 3.4
      b.dot(x + (i - middle) * spread, y + (j - waist) * spread * 0.8 + a * a * 9, t < 0.6 ? mix(YELLOW, ink, t) : ink)
    }),
  )
  for (let k = 0; k < 14; k += 1) {
    const far = (14 + hash(k, 6) * 16) * (1 - Math.exp(-2.4 * a))
    if (t < 0.8 + hash(k, 7) * 0.5) b.star(x + Math.cos(k * 0.449) * far, y + Math.sin(k * 0.449) * far * 0.8, [YELLOW, ORANGE, GREEN][k % 3]!, t < 0.7)
  }
  if (t < 0.9) for (const lag of [0, 1, 2.5, 4]) if (a * 20 > lag) b.ring(x, y, a * 20 - lag, mix(YELLOW, RED, t))
}

function drawChest(b: Brush, t: number, isRare: boolean): void {
  const middle = CHEST_X + 5
  if (t < SHUT_S) {
    for (let k = 0; k < 7; k += 1) {
      const u = (t - k * 0.09) / 0.4
      if (u < 0 || u > 1) continue
      const x = middle + (hash(k, 3) - 0.5) * 34
      const y = Math.max(b.top, -14)
      b.star(x + (middle - x) * u, y + (-3 - y) * u * u, [CYAN, PINK, YELLOW][k % 3]!, u < 0.75)
    }
    if (t > 0.35) for (let i = 1; i < 10; i += 1) for (const y of [-3, -2]) b.dot(CHEST_X + i, y, mix(YELLOW, WHITE, 0.5 + 0.5 * Math.sin(t * 9 + i + y)))
    return b.art(CHEST_OPEN, CHEST_X, -7)
  }
  const a = t - SHUT_S
  for (let k = 0; k < 6 && a < 0.9; k += 1) {
    const glint = (a * 1.6 + hash(k, 8)) % 1
    b.star(middle + Math.cos(k * 1.05) * (8 + glint * 4), -1 - Math.abs(Math.sin(k * 1.05)) * (6 + glint * 4), YELLOW, glint > 0.3 && glint < 0.7)
  }
  // 金のときは、ふたの隙間から宝石があふれる
  for (let k = 0; k < 12 && isRare; k += 1) {
    const v = a - hash(k, 2) * 0.2
    if (v > 0) b.dot(middle + (hash(k, 5) - 0.5) * 34 * v, -4 - 22 * v + 30 * v * v, k % 2 === 0 ? YELLOW : WHITE)
  }
  b.art(CHEST_SHUT, CHEST_X, a < 0.1 ? -2 : -3)
}

function drawUfo(b: Brush, t: number, isRare: boolean): void {
  const high = Math.max(b.top, -15)
  const away = 1 - easeOut(t / 0.6)
  const go = clamp((t - LEAVE_S) / AWAY_S, 0, 1) ** 2
  if (go === 1) return
  const from = CHEST_X - 2
  // R255: 決まった距離で止めると、広い面では端に残って固まって見える。後ろの光まで右端を抜ける所を目指す
  const x = from + away * 26 + go * (b.right + TRAIL + 2 - from)
  const y = high - away * 6 - go * 16
  const lift = clamp((t - 0.7) / 0.75, 0, 1)
  // 金に塗り替えると窓と縁が同じ明るさになるので、窓だけ暗くする
  b.art(UFO, x, y, c => (!isRare ? c : c === CYAN ? [60, 40, 20] : c === PINK ? WHITE : c))
  if (lift < 1) b.art(CHEST_SHUT, CHEST_X, -3 + (high + 8) * lift * lift, c => mix(c, CYAN, lift * 0.45))
  if (t >= 0.6 && t < LEAVE_S) {
    for (let row = y + 6; row < 4; row += 1) {
      const half = 3 + ((row - y - 6) / Math.max(1, -y - 2)) * 5
      for (let dx = -Math.round(half); dx <= half; dx += 1) {
        if (Math.abs(dx) >= half - 1) b.dot(CHEST_X + 5 + dx, row, TEAL)
        else if (Math.round(row + t * 14) % 4 === 0) b.dot(CHEST_X + 5 + dx, row, dim(CYAN, 0.8))
      }
    }
  }
  if (go > 0) for (let i = 0; i < TRAIL; i += 1) b.dot(x - 2 - i, y + 3 + Math.round(i * 0.5), dim(mix(CYAN, VIOLET, i / TRAIL), 1 - i / (TRAIL + 2)))
}

function drawStack(b: Brush, t: number): void {
  const [x, y] = [10, -4]
  const glow = t < 2.8 ? 0 : clamp((t - 2.8) / 0.25, 0, 1) * 0.8
  PIECES.forEach((piece, k) => {
    const s = (t - k * 0.45) / 0.36
    if (s < 0) return
    const drop = Math.round((1 - Math.min(1, s)) * (4 + Math.min(8, -b.top / 2)))
    for (const [c, r] of piece.at) {
      if (t >= 3.05 && Math.abs(c - 2.5) < (t - 3.05) * 9) continue // そろったら、まん中から消える
      for (const [i, j] of SQUARE) b.dot(x + c * 2 + i, y + (r - drop) * 2 + j, mix(i + j === 0 ? mix(piece.ink, WHITE, 0.45) : i + j === 2 ? dim(piece.ink, 0.6) : piece.ink, WHITE, glow))
    }
  })
  for (let j = -4; j < 8; j += 1) for (const side of [-2, 13]) b.dot(x + side, y + j, STEEL)
  for (let i = -2; i <= 13; i += 1) b.dot(x + i, y + 8, STEEL)
}

function drawWindow(b: Brush, t: number): void {
  const [x, y, w, h] = [10, -7, 21, 11]
  const isOn = t >= CLICK_S + 0.05
  const near = 1 - easeOut(t / 0.45)
  b.art(CURSOR, x + 12 + near * 9, y + 6 + near * 5 + (t >= CLICK_S && t < CLICK_S + 0.12 ? 1 : 0))
  if (isOn) b.ring(x + 12, y + 6, 2 + (t - CLICK_S - 0.05) * 22, YELLOW)
  for (let j = 0; j < h; j += 1) {
    for (let i = 0; i < w; i += 1) {
      const lamp = j === 0 ? [RED, YELLOW, GREEN][(i - 1) / 2] : undefined
      const isFrame = j < 2 || i === 0 || i === w - 1 || j === h - 1
      const isButton = i >= 7 && i <= 14 && j >= 5 && j <= 7
      const isText = j === 3 && i >= 3 && i <= 17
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
const CLOUD = ['....SSSSSSS......', '..SSWWWWWWWSSS...', '.SWWWWWWWWWWWWS..', 'SWWWWWWWWWWWWWWS.', 'SWWWWWWWWWWWWWWWS', 'SWWWWWWWWWWWWWWWS', '.SWWWWWWWWWWWWWS.', '..SSSWWWWWWSSSS..', '.....SSSSSS......'] as const
const CLOUD_AT = { x: 10, y: -16 } as const
/** 雲の中の点の色と、点が 1 つ増えるまで（秒） */
const THOUGHT: Rgb = [40, 90, 170]
const THOUGHT_S = 0.5

/** 考えている間の雲（R258）。size は 0〜1 で、大きさだけを変える（R259）。薄くすると、重なったノードを暗い雲が覆うため */
export function drawCloud(canvas: Canvas, p: Point, size: number, t: number, tone: (c: Rgb) => Rgb): void {
  if (size <= 0) return
  const b = brushOn(canvas, p, tone)
  const [wide, high] = [CLOUD[0].length, CLOUD.length]
  const y = Math.max(b.top, CLOUD_AT.y + Math.round(Math.sin(t * 2) * 0.6)) // 低い帯では、上端に合わせて下げる
  if (size === 1) for (let k = 0; k < Math.floor(t / THOUGHT_S) % 4; k += 1) for (const [i, j] of SQUARE) b.dot(CLOUD_AT.x + 4 + k * 4 + i, y + 4 + j, THOUGHT)
  // 小さい間は、元の絵のマスを間引いて、まん中に寄せる
  const [w, h] = [Math.max(1, Math.round(wide * size)), Math.max(1, Math.round(high * size))]
  const small = Array.from({ length: h }, (_, j) => Array.from({ length: w }, (_, i) => CLOUD[Math.floor(((j + 0.5) * high) / h)]![Math.floor(((i + 0.5) * wide) / w)]!).join(''))
  b.art(small, CLOUD_AT.x + Math.floor((wide - w) / 2), y + Math.floor((high - h) / 2))
  b.dot(7, -3, PALETTE['S']!)
  if (size > 0.5) for (const [i, j] of SQUARE) b.dot(8 + i, -7 + j, PALETTE['S']!)
}

function drawSprout(b: Brush, t: number): void {
  const x = 12
  if (t < 0.25) return b.star(x, -8 + (t / 0.25) * 10, YELLOW)
  const grown = Math.min(4, Math.round((t - 0.25) * 16))
  const fade = clamp((1.4 - t) / 0.3, 0, 1)
  for (let j = 0; j < grown; j += 1) b.dot(x, 3 - j, dim(GREEN, fade))
  if (grown >= 2) b.dot(x - 1, 2, dim(LEAF, fade))
  if (grown >= 3) for (const d of [-2, -1, 1, 2]) b.dot(x + d, d % 2 === 0 ? -1 : 0, dim(GREEN, fade))
  if (grown >= 4 && t < 1.2) b.star(x, -3, YELLOW)
  for (let i = -2; i <= 2; i += 1) b.dot(x + i, 4, dim(SOIL, fade))
}
