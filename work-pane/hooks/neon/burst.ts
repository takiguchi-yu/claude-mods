// 花火（R177・R181・R185）: いつ・どこで開くかと、開いてからの粒の位置。グラフと背景の両方がここを使う。
import { clamp, dim, gold, hash, hsv, INK, mix } from './color'
import type { Rgb } from './color'

/** 花火どうしの間（ms）。明滅を 1 秒 3 回までに抑える（R181。WCAG 2.3.1） */
export const GAP_MS = 340
/** 1 発の寿命（ms） */
export const BURST_MS = 1900
/** これより先まで打ち上げの予定が詰まったら、残りは上げない。古い出来事の花火が後から上がり続けないように */
const QUEUE_MS = 3000

/** x・y は図の中の割合（0〜1）、at は開く時計（ms）。isRare は金色の大きな花火（R245） */
export type Burst = { at: number; x: number; y: number; hue: number; reach: number; seed: number; isRare?: boolean }

/** 金色の花火の、広がる半径と粒の数の倍率（R245） */
const RARE = { radius: 1.5, grains: 1.8 } as const

/** 出来事 1 つ分の花火の予定を足す。delay は 1 発目を遅らせる長さ（ms。R246）。seq が同じなら、どの図でも同じ場所と色になる */
export function launch(prev: readonly Burst[], seq: number, count: number, ms: number, { delay = 0, isRare = false }: { delay?: number; isRare?: boolean } = {}): Burst[] {
  const out = prev.filter(b => ms - b.at < BURST_MS)
  let next = Math.max(ms + delay, (out[out.length - 1]?.at ?? Number.NEGATIVE_INFINITY) + GAP_MS)
  for (let i = 0; i < count && next - ms - delay <= QUEUE_MS; i += 1, next += GAP_MS) {
    const seed = seq * 13 + i
    out.push({ at: next, x: 0.06 + 0.88 * hash(seed, 1), y: 0.12 + 0.6 * hash(seed, 2), hue: hash(seed, 3), reach: isRare ? 1 : 0.55 + 0.45 * hash(seed, 4), seed, ...(isRare ? { isRare } : {}) })
  }
  return out
}

export type BurstView = {
  /** 図の桁数と行数 */
  columns: number
  rows: number
  /** 広がる半径（行。横は 2 倍に広がる）と、粒の数 */
  radius: number
  grains: number
  /** 尾の点（マスの単位の小数）と、先端の光 */
  dot: (x: number, y: number, ink: Rgb) => void
  head: (x: number, y: number, ch: string, ink: Rgb) => void
}

type Grain = { cos: number; sin: number; speed: number; ink: number }
type Shell = { count: number; grains: Grain[]; inks: Rgb[] }
/** 花火ごとの粒の向き・速さ・色。開いている間は変わらないので、コマごとに計算し直さない */
const shells = new WeakMap<Burst, Shell>()

function shellOf(b: Burst, count: number): Shell {
  const known = shells.get(b)
  if (known?.count === count) return known
  const tone = b.isRare === true ? gold : (c: Rgb) => c
  const grains = Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2 + hash(i, b.seed)
    const speed = 0.45 + 0.55 * hash(b.seed, i)
    return { cos: Math.cos(angle), sin: Math.sin(angle), speed, ink: Math.floor(speed * 3) }
  })
  const shell = { count, grains, inks: [0, 1, 2, 3].map(k => tone(hsv(b.hue + k * 0.08, 0.75, 1))) }
  shells.set(b, shell)
  return shell
}

/** 花火 1 発の、時計 ms での粒を描く。色は 1 発につき 3 色までにして、同じ色のマスを増やす（R183） */
export function drawBurst(b: Burst, ms: number, view: BurstView): void {
  const a = (ms - b.at) / 1000
  if (a < 0 || a >= BURST_MS / 1000) return
  const cx = b.x * view.columns
  const cy = b.y * view.rows
  const life = clamp(1.35 - a / 1.6, 0, 1)
  const { grains, inks } = shellOf(b, b.isRare === true ? Math.round(view.grains * RARE.grains) : view.grains)
  const radius = (b.isRare === true ? view.radius * RARE.radius : view.radius) * b.reach
  /** 尾の古い方からの 4 点。広がりと落ち方と色は、粒の向きによらない */
  const tail = [3, 2, 1, 0].flatMap(k => {
    const t = a - k * 0.045
    return t < 0 ? [] : [{ r: radius * (1 - Math.exp(-2.6 * t)), fall: t * t * 2.4, inks: inks.map(ink => dim(ink, life * (k < 2 ? 1 : 0.7))) }]
  })
  const now = tail[tail.length - 1]!
  const ch = a < 0.5 ? '✦' : a < 1.1 ? '*' : '·'
  const heads = inks.map(ink => dim(mix(INK.white, ink, clamp(a * 2.2, 0, 1)), clamp(1.5 - a / 1.4, 0, 1)))
  grains.forEach((g, i) => {
    const [gx, gy] = [g.cos * g.speed * 1.9, g.sin * g.speed * 0.95]
    for (const p of tail) view.dot(cx + gx * p.r, cy + gy * p.r + p.fall, p.inks[g.ink]!)
    if (i % 3 === 0) view.head(Math.round(cx + gx * now.r), Math.round(cy + gy * now.r + now.fall), ch, heads[g.ink]!)
  })
}
