// 虹色をゆっくり流す小さな Client（枠・見出し・バー・ゲージ）が共通で使う時計（R187・R189・R190）。
import type { ClientSurface } from 'claude-code'

/** 時計の刻み（ms） */
export const TICK_MS = 50
/** 色を流すだけのときに描き直す間隔（ms）。ターンの外では間を空けて、端末の描き直しを減らす */
const FLOW_MS = { busy: 100, rest: 250 } as const

/** 時計 ms が、色を流すために描き直す時点か */
export const isFlowTick = (ms: number, isBusy: boolean): boolean => ms % (isBusy ? FLOW_MS.busy : FLOW_MS.rest) === 0

export type Flow = { ms: number }
/** 時計の手は描いたときの props を閉じ込めるので、ターンの間かどうかの最新はここから読む */
const busy = new WeakMap<object, boolean>()

/** 描いた時点の秒。初めて描くときに時計を始める。動きを減らす設定では進めない（R182） */
export function flowSeconds(surface: ClientSurface<Flow>, isBusy: boolean): number {
  busy.set(surface, isBusy)
  if (surface.state === undefined) {
    surface.setState({ ms: 0 })
    let ms = 0
    surface.every(TICK_MS, () => {
      ms += TICK_MS
      if (!surface.isMotionReduced && isFlowTick(ms, busy.get(surface) === true)) surface.setState({ ms })
    })
  }
  return (surface.state?.ms ?? 0) / 1000
}
