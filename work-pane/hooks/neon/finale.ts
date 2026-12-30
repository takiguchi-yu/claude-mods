// 節目の見せ場（R283〜R291）: main の commit・タスクの完了・push・ターンの終わりを、溜めて、決めて、弾けさせる。
// いつ決まるか・まわりの暗さ・静止・揺れと、光・衝撃波・火の粉・導火線・飛び去る UFO の絵を持つ。グラフと会話の余白の背景が、同じ式で続きを描く。
import type { FxKind } from '../../types'
import { CYAN, ORANGE, PINK, RED, VIOLET, WHITE, YELLOW } from './brush'
import type { Brush, Point } from './brush'
import { clamp, dim, hash, mix } from './color'
import type { Rgb } from './color'

export type FinaleKind = Extract<FxKind, 'commit' | 'task' | 'push' | 'turn'>

/** 決まる瞬間と、演じ終わるまで（秒）。宝箱のふたが閉まる時・UFO が飛び去る時・導火線が燃え尽きる時に合わせる */
const SCRIPT: Readonly<Record<FinaleKind, { strike: number; length: number }>> = {
  commit: { strike: 0.95, length: 2.2 },
  task: { strike: 0.95, length: 2.2 },
  push: { strike: 1.5, length: 3.8 },
  turn: { strike: 1.75, length: 3.1 },
}

export const isFinale = (kind: FxKind): kind is FinaleKind => kind in SCRIPT
export const strikeOf = (kind: FinaleKind): number => SCRIPT[kind].strike
export const lengthOf = (kind: FinaleKind): number => SCRIPT[kind].length

/** 光を集める長さと、決まる直前に止める長さ（秒。R283） */
const GATHER_S = 0.8
export const HOLD_S = 0.15
/** 決まったあと、暗さが戻るまで（秒） */
const DAWN_S = 0.4

/** 光を集めてから決めるものか。push は UFO が、ターンの終わりは導火線が、代わりに溜めを作る */
export const isGathered = (kind: FinaleKind): boolean => kind === 'commit' || kind === 'task'

/** まわりの暗さ（0〜1。R283）。集めるほど暗くし、止まっている間がいちばん暗い */
export function duskAt(kind: FinaleKind, t: number): number {
  if (!isGathered(kind)) return 0
  const a = t - strikeOf(kind)
  if (a >= 0) return clamp(DAWN_S - a, 0, DAWN_S)
  return a >= -HOLD_S ? 0.9 : clamp((a + HOLD_S + GATHER_S) / GATHER_S, 0, 1) * 0.65
}

/** すべてを止めている間か（R283） */
export const isHeldAt = (kind: FinaleKind, t: number): boolean => isGathered(kind) && t >= strikeOf(kind) - HOLD_S && t < strikeOf(kind)

/** 決まった瞬間の揺れ（桁。R284） */
const QUAKE = [2, -2, 2, -1, 1, -1] as const
const RUMBLE = [1, -1, 1, 0] as const
export const quakeAt = (a: number, isStrong: boolean): number => (a < 0 ? 0 : ((isStrong ? QUAKE : RUMBLE)[Math.floor(a / 0.05 + 1e-6)] ?? 0))

/** Clawd に集まる光（R283）。t は始まってからの秒 */
export function drawGather(b: Brush, t: number): void {
  for (let i = 0; i < 26; i += 1) {
    const u = (t * 1.7 + hash(i, 1)) % 1
    const angle = hash(i, 2) * Math.PI * 2
    const r = 34 * (1 - u)
    if (r > 8) b.dot(Math.cos(angle) * r, Math.sin(angle) * r, i % 2 === 0 ? CYAN : YELLOW)
  }
}

/** 決まった瞬間の衝撃波（R284）。3 本の輪を図の端まで広げる。a は決まってからの秒 */
export function drawBoom(b: Brush, a: number): void {
  for (const lag of [0, 0.07, 0.2]) {
    const age = a - lag
    if (age <= 0 || age >= 0.75) continue
    const r = (1 - (1 - clamp(age / 0.8, 0, 1)) ** 3) * 52
    circle(b, 0, 0, r, dim(mix(WHITE, lag === 0 ? YELLOW : ORANGE, clamp(a * 2, 0, 1)), 1 - age))
  }
}

/** 飛び散って落ちる火の粉（R284） */
export function drawEmbers(b: Brush, x: number, y: number, a: number, look: { count: number; seed: number; speed: number }): void {
  if (a < 0) return
  for (let i = 0; i < look.count; i += 1) {
    const life = 0.5 + hash(i + 9, look.seed) * 0.7
    if (a > life) continue
    const angle = hash(i, look.seed) * Math.PI * 2
    const speed = look.speed * (0.35 + hash(look.seed, i) * 0.65)
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)]
    const [px, py] = [x + dx * speed * a * 1.3, y + dy * speed * a + 18 * a * a]
    b.dot(px, py, dim([YELLOW, ORANGE, WHITE][i % 3]!, 1 - (a / life) * 0.6))
    if (a < life * 0.5) b.dot(px - dx, py - dy, ORANGE)
  }
}

function circle(b: Brush, x: number, y: number, r: number, ink: Rgb): void {
  const n = Math.ceil(r * 7)
  for (let i = 0; i < n; i += 1) b.dot(x + Math.cos((i / n) * Math.PI * 2) * r, y + Math.sin((i / n) * Math.PI * 2) * r, ink)
}

/** 導火線（R290・R291）: 1 つ目のファイルが弾ける時と、次までの間、線を走る長さ（秒）。弾けさせるのは 5 つまで */
const FUSE = { first: 0.75, gap: 0.2, run: 0.6 } as const
export const MAX_FUSES = 5
/** Clawd に重なる、線の始まりのマス数 */
const COVERED = 7

/** 線を走る火と、弾けるファイル。path は main からファイルへの、中心からのドットの道。t は始まってからの秒 */
export function drawFuse(b: Brush, path: readonly Point[], i: number, t: number): void {
  const to = path[path.length - 1]
  if (to === undefined) return
  const a = t - FUSE.first - i * FUSE.gap
  const u = (a + FUSE.run) / FUSE.run
  if (u > 0 && u < 1) {
    const head = Math.floor(u * path.length)
    for (let q = 0; q < 7 && head - q > COVERED; q += 1) {
      const p = path[head - q]!
      b.dot(p.x, p.y, mix(WHITE, RED, q / 7))
      if (q < 2) b.dot(p.x, p.y - 1, YELLOW)
    }
  }
  if (a <= 0) return
  drawEmbers(b, to.x, to.y, a, { count: 18, seed: i + 20, speed: 18 })
  if (a < 0.5) circle(b, to.x, to.y, a * 22, mix(YELLOW, RED, a * 2))
}

/** push の UFO（R287〜R289）。飛び去る向きは左。会話の余白があるときは、そこを端まで横切る */
const UFO = ['...SCS...', '..SCCCS..', 'VVYVMVYVV', '.VVVVVVV.'] as const
/** 宝箱を吸い上げるときの、UFO の左端 */
export const HOVER_X = -18
const CROSS_S = 1.9
const AWAY_S = 0.7
/** 光の尾の長さと、UFO が去ってから消えるまで（秒） */
const TRAIL = 44
/** こぼれた星が落ちて消えるまで（秒）。見せ場が終わる前に消え切る長さにする */
const STAR_S = 0.8
const FADE_S = 0.4
export const hoverY = (b: Brush): number => Math.max(b.top, -12)

/** 金に塗り替えると窓と縁が同じ明るさになるので、窓だけ暗くする（R245） */
export const drawSaucer = (b: Brush, x: number, y: number, isRare: boolean): void => b.art(UFO, x, y, c => (!isRare ? c : c === CYAN ? [60, 40, 20] : c === PINK ? WHITE : c))

/** 飛び去る UFO・光の尾・こぼれる星。a は飛び去り始めてからの秒、reach は Clawd から左の端までの桁、isWide は会話の余白を横切るか */
export function drawFlight(b: Brush, a: number, reach: number, isWide: boolean, isRare: boolean): void {
  if (a < 0) return
  const length = isWide ? CROSS_S : AWAY_S
  const at = (t: number) => {
    const u = clamp(t / length, 0, 1) ** 1.5
    return { x: HOVER_X - u * (reach + 12 + HOVER_X), y: hoverY(b) - Math.sin(u * Math.PI) * 14 + u * 4 }
  }
  const p = at(a)
  if (a < length) drawSaucer(b, p.x, p.y, isRare)
  const glow = clamp(1 - (a - length) / FADE_S, 0, 1)
  if (glow === 0) return
  for (let i = 0; i < TRAIL; i += 1) {
    const x = p.x + 10 + i
    if (x > HOVER_X + 9) break
    const light = (1 - i / (TRAIL + 2)) * glow
    if (light < 0.2) break // これより暗いと、端末の地の色より黒く沈んで影に見える
    const ink = dim(mix(CYAN, VIOLET, i / TRAIL), light)
    b.dot(x, p.y + 1 + Math.round(Math.sin(i * 0.5 + a * 8) * 0.8), ink)
    if (i < 30) b.dot(x, p.y + 2, ink)
  }
  for (let i = 0; i < 26; i += 1) {
    const from = hash(i, 3) * length * 0.78
    const fall = a - from
    if (fall <= 0 || fall >= STAR_S) continue
    const s = at(from)
    b.dot(s.x + hash(i, 4) * 8, s.y + 4 + fall * 26, dim(i % 2 === 0 ? YELLOW : WHITE, 1 - fall))
  }
}

/** 大きな輪が広がる長さ（秒） */
const WAVE_S = 1.7
/** 飛び去るときの大きな輪（R288）。グラフから会話の余白へ、画面の端まで広げる */
export function drawWave(b: Brush, a: number): void {
  for (const lag of [0, 0.15]) {
    const age = a - lag
    if (age > 0 && age < WAVE_S) circle(b, 0, 0, age * 110, dim(mix(CYAN, VIOLET, age / WAVE_S), 1 - (age / WAVE_S) * 0.7))
  }
}
