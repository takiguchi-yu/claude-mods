// テストの相手の虫（R243・R256・R260〜R263）: いつ・どの方向に・どの虫が何匹出るかを決め、撃たれるところと、結果が出たときの爆発と反撃を描く。
// 乱数の代わりに seed から決めるので、描き直しても同じ虫が同じ所に出る。
import { brushOn, CYAN, GREEN, ORANGE, PALETTE, RED, WHITE, YELLOW } from './brush'
import type { Brush, Point } from './brush'
import type { Canvas } from './canvas'
import { hash, mix } from './color'
import type { Rgb } from './color'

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

/** 虫の出る所の中心（Clawd の中心からのドット）。右から反時計回りの 8 方向 */
export const SPOTS: readonly Point[] = [{ x: 14, y: 1 }, { x: 13, y: -10 }, { x: 0, y: -13 }, { x: -13, y: -10 }, { x: -14, y: 1 }, { x: -13, y: 10 }, { x: 0, y: 11 }, { x: 13, y: 10 }]
/** 虫の絵が中心から届く範囲（ドット）。歩いて寄ってくる分は含めない */
const REACH = { x: 4, up: 3, down: 2 } as const

/** 次の組が出るまで（秒。R260） */
export const WAVE_S = 3
/** 1 匹目が弾に当たる時と、次の 1 匹に当たるまでの間。1 秒に 3 回より速く光らせない（R181） */
const HIT_S = 0.95
const NEXT_S = 0.35
/** 弾が飛ぶ長さと、倒れてはじける長さ */
const FLY_S = 0.35
const POP_S = 0.4
/** 2〜3 匹が一度に出る割合（R262） */
const CROWD_RATE = 0.25

export type Foe = { bug: number; spot: Point; hitAt: number }
/** 虫の出る場面。phase は撃ち合い・成功の爆発・失敗の反撃、t はその場面が始まってから、clock はテストが始まってからの秒（結果が出たあとは、出た時で止まる） */
export type Hunt = { phase: 'fight' | 'win' | 'lose'; t: number; clock: number; seed: number }

/** k 番目の番号。0 以上 n 未満で、続けて同じ番号にならない */
function walk(seed: number, salt: number, k: number, n: number): number {
  let i = Math.floor(hash(seed, salt) * n)
  for (let j = 1; j <= k; j += 1) i = (i + 1 + Math.floor(hash(seed + j, salt) * (n - 1))) % n
  return i
}

/** k 組目に出る虫。撃つ順。free は空いている所（R261） */
export function waveOf(seed: number, k: number, free: readonly Point[]): readonly Foe[] {
  const open = free.length > 0 ? free : SPOTS.slice(0, 1)
  const crowd = hash(seed + k, 11) < CROWD_RATE ? (hash(seed + k, 12) < 0.5 ? 2 : 3) : 1
  const rest = [...open]
  return Array.from({ length: Math.min(crowd, open.length) }, (_, i) => {
    const at = i === 0 ? walk(seed, 13, k, rest.length) : Math.floor(hash(seed + k, 14 + i) * rest.length)
    const bug = i === 0 ? walk(seed, 17, k, BUGS.length) : Math.floor(hash(seed + k, 18 + i) * BUGS.length)
    return { bug, spot: rest.splice(at, 1)[0]!, hitAt: HIT_S + i * NEXT_S }
  })
}

/** 虫を置いても、ほかのもの（isTaken）にも面の外にも掛からない所 */
export function freeSpots(p: Point, size: { columns: number; rows: number }, isTaken: (x: number, y: number) => boolean): readonly Point[] {
  return SPOTS.filter(s => {
    const [top, bottom] = [Math.floor((p.y * 2 + s.y - REACH.up) / 2), Math.floor((p.y * 2 + s.y + REACH.down) / 2)]
    const [left, right] = [p.x + s.x - REACH.x, p.x + s.x + REACH.x]
    if (top < 0 || bottom >= size.rows || left < 0 || right >= size.columns) return false
    for (let y = top; y <= bottom; y += 1) for (let x = left; x <= right; x += 1) if (isTaken(x, y)) return false
    return true
  })
}

const partOf = (clock: number) => ({ k: Math.floor(clock / WAVE_S), s: clock % WAVE_S })

/** Clawd が見る向き。狙っている虫（結果が出たあとは最後の 1 匹）のいる側で、いなければ正面 */
export function aimOf(hunt: Hunt, free: readonly Point[]): -1 | 0 | 1 {
  const { k, s } = partOf(hunt.clock)
  const wave = waveOf(hunt.seed, k, free)
  const foe = hunt.phase === 'fight' ? wave.find(f => s < f.hitAt + 0.1) : wave[wave.length - 1]
  return foe === undefined ? 0 : (Math.sign(foe.spot.x) as -1 | 0 | 1)
}

/** 虫の出る場面を描く。キャンバスは先に描いたものが勝つので、手前のものから描く */
export function drawHunt(canvas: Canvas, hunt: Hunt, free: readonly Point[], p: Point, tone: (c: Rgb) => Rgb): void {
  const b = brushOn(canvas, p, tone)
  const { k, s } = partOf(hunt.clock)
  const wave = waveOf(hunt.seed, k, free)
  if (hunt.phase === 'fight') return wave.forEach(f => drawPrey(b, f, s))
  const last = wave[wave.length - 1]!
  const others = wave.slice(0, -1).filter(f => s < f.hitAt) // まだ倒していなかった虫
  if (hunt.phase === 'win') {
    others.forEach(f => drawPop(b, f.spot, hunt.t))
    return drawVictory(b, hunt.t, last)
  }
  drawBeam(b, last.spot, hunt.t)
  for (const f of [last, ...others]) drawBug(b, f, hunt.t, f.spot)
}

/** 出てきて、一発で倒れる 1 匹（R260）。s は組が出てからの秒 */
function drawPrey(b: Brush, foe: Foe, s: number): void {
  const { x, y } = foe.spot
  if (s >= foe.hitAt) return drawPop(b, foe.spot, s - foe.hitAt)
  const flown = (s - foe.hitAt + FLY_S) / FLY_S
  if (flown > 0) for (let i = 0; i < 3; i += 1) b.dot(x * (0.45 + flown * 0.5 - i * 0.06), y * (0.45 + flown * 0.5 - i * 0.06), i === 0 ? WHITE : CYAN)
  // 外側から 8 ドット歩いて寄ってくる
  const far = (Math.max(0, 1 - s / 0.25) * 8) / Math.hypot(x, y)
  drawBug(b, foe, s, { x: x * (1 + far), y: y * (1 + far) })
}

/** 絵は左向き。左側に出た虫は裏返して、Clawd の方を向かせる */
function drawBug(b: Brush, foe: Foe, t: number, at: Point): void {
  const art = BUGS[foe.bug]![Math.floor(t * 4) % 2]!
  b.art(foe.spot.x < 0 ? art.map(l => [...l].reverse().join('')) : art, at.x - Math.floor(art[0].length / 2), at.y - REACH.up + 6 - art.length)
}

function drawPop(b: Brush, at: Point, t: number): void {
  if (t >= POP_S) return
  const a = t / POP_S
  for (let i = 0; i < 10; i += 1) b.dot(at.x + Math.cos(i * 0.628) * (2 + a * 6), at.y + Math.sin(i * 0.628) * (1.5 + a * 5), [YELLOW, ORANGE, WHITE][i % 3]!)
}

/** 虫から Clawd へ走る光線（R243） */
function drawBeam(b: Brush, from: Point, t: number): void {
  if (t >= 0.25) return
  const isSide = Math.abs(from.x) >= Math.abs(from.y)
  for (const d of [0, -1, 1]) for (let u = 0.45; u < 0.8; u += 0.04) b.dot(from.x * u + (isSide ? 0 : d), from.y * u + (isSide ? d : 0), d === 0 ? WHITE : RED)
}

/** 成功の大爆発（R263） */
function drawVictory(b: Brush, t: number, foe: Foe): void {
  const art: readonly string[] = BUGS[foe.bug]![0]
  const { x, y } = foe.spot
  const [middle, waist] = [Math.floor(art[0]!.length / 2), Math.floor(art.length / 2)]
  if (t < 0.2) return b.art(art, x - middle + (Math.floor(t * 20) % 2), y - waist, c => mix(c, WHITE, 0.7))
  const a = t - 0.2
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
