// 地図のノードの鼓動（R132〜R138）: 拍の位置・速さ・その時点の膨らみと波紋を決める。描くのは raster.ts、時計を回すのは graph.tsx。

/** 速さの幅（1 分の拍数）と、最も速くなるツールの数・数える時間（R134） */
export const BEAT = { minBpm: 50, maxBpm: 120, busyCalls: 5, windowMs: 10_000 } as const
/** 膨らむ大きさと、波紋が届く距離（点。R132・R133）。main とほかで分ける */
export const SWELL = { main: 1.2, other: 0.9 } as const
export const RIPPLE_REACH = { main: 9, other: 5 } as const
/** 波紋が広がる、拍の中の長さ（R133） */
const RIPPLE_SPAN = 0.7

/** ある時点の鼓動の見た目。swell は膨らみの強さ（0〜1）、ripple は波紋の進み（0〜1。出していなければ null） */
export type BeatLook = { swell: number; ripple: number | null }

/** 直近の呼び出しの経過時間（ms）から、1 分の拍数を出す（R134） */
export function bpmOf(callAges: readonly number[]): number {
  const n = callAges.filter(age => age >= 0 && age < BEAT.windowMs).length
  return BEAT.minBpm + ((BEAT.maxBpm - BEAT.minBpm) * Math.min(n, BEAT.busyCalls)) / BEAT.busyCalls
}

/**
 * 鼓動させるノードと、その速さ（R132・R134）。since は場面を受け取ってからの時計で、呼び出しの経過をその分進める。
 * hidden は線が伸びきっていないノード（R143）で、鼓動させない。拍は伸びきって入ったときから数える（R135）
 */
export function beatingOf(
  nodes: readonly { id: string; beat?: readonly number[] }[],
  since: number,
  hidden: ReadonlySet<string>,
): { id: string; bpm: number }[] {
  return nodes.flatMap(n => (n.beat === undefined || hidden.has(n.id) ? [] : [{ id: n.id, bpm: bpmOf(n.beat.map(age => age + since)) }]))
}

/** 1 拍の中の膨らみ（0〜1）。強く 1 回、弱く 1 回膨らんで、残りは休む（R132） */
export function pulse(phase: number): number {
  if (phase >= 0 && phase < 0.12) return 1 - Math.abs(phase - 0.06) / 0.06
  if (phase >= 0.19 && phase < 0.29) return 0.6 * (1 - Math.abs(phase - 0.24) / 0.05)
  return 0
}

/** 拍の位置（0〜1）での見た目（R132・R133） */
export function lookOf(phase: number): BeatLook {
  return { swell: pulse(phase), ripple: phase < RIPPLE_SPAN ? phase / RIPPLE_SPAN : null }
}

/**
 * 拍の位置を dtMs だけ進める（R135）。beating は今鼓動しているノードと速さ。
 * 新しく動き出したノードは 0（拍の初め）から、続けて動いているノードは続きから進め、止まったノードは捨てる
 */
export function advance(
  prev: ReadonlyMap<string, number>,
  beating: readonly { id: string; bpm: number }[],
  dtMs: number,
): Map<string, number> {
  const next = new Map<string, number>()
  for (const b of beating) {
    const was = prev.get(b.id)
    next.set(b.id, was === undefined ? 0 : (was + (dtMs / 60_000) * b.bpm) % 1)
  }
  return next
}

/** 描く点が変わるかを比べる鍵（R138）。膨らみは 0.1 点、波紋は 0.25 点の刻みで丸める */
export function beatKey(looks: Readonly<Record<string, BeatLook>>): string {
  return Object.entries(looks)
    .map(([id, l]) => `${id}:${Math.round(l.swell * 10)}:${l.ripple === null ? '-' : Math.round(l.ripple * 36)}`)
    .sort()
    .join('|')
}
