// 値が変わったら、前の値から新しい値まで動かす時計（費用 R188・進捗バー R189）。
// 着いたらタイマーごと止め、値が変わらない間は描き直さない（R194）。
import type { ClientSurface } from 'claude-code'

import { approach } from '../model'

const TICK_MS = 50

/** from から to へ、elapsed ms の時点まで動いている。値が無い（null）ときは動かさない */
export type Tween = { from: number | null; to: number | null; elapsed: number }

/** 動いている途中のタイマーを止める関数。surface は描き直しをまたいで同じもの */
const stops = new WeakMap<object, () => void>()

/** いま見せる値。最初に描いたときと、動きを減らす設定（R182）では、動かさずに新しい値を返す */
export function tween(surface: ClientSurface<Tween>, to: number | null, length: number): number | null {
  const at = (t: Tween) => (t.from === null || t.to === null ? t.to : approach(t.from, t.to, t.elapsed, length))
  let now = surface.state
  if (now === undefined || now.to !== to) {
    const from = now === undefined || surface.isMotionReduced ? to : (at(now) ?? to)
    now = { from, to, elapsed: from === to ? length : 0 }
    surface.setState(now)
    if (now.elapsed < length) run(surface, length)
  }
  return at(now)
}

function run(surface: ClientSurface<Tween>, length: number): void {
  if (stops.has(surface)) return
  const stop = surface.every(TICK_MS, () => {
    const s = surface.state
    if (s === undefined) return
    const elapsed = Math.min(length, s.elapsed + TICK_MS)
    surface.setState({ ...s, elapsed })
    if (elapsed < length) return
    stops.get(surface)?.()
    stops.delete(surface)
  })
  stops.set(surface, stop)
}
