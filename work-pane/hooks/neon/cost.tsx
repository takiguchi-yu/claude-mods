// 費用（R188）。値が変わったら前の値から新しい値まで数字を転がし、着いたら止める。色は虹色で流す。
import type { ClientSurface, RenderElement } from 'claude-code'

import { approach, costText } from '../model'
import { hexOf, hsv, rainbow } from './color'
import { isFlowTick, TICK_MS } from './flow'

type Props = { usd: number | null; isBusy: boolean }
/** from から to へ、elapsed ms の時点まで転がしている。ms は色を流す時計 */
type State = { ms: number; from: number | null; to: number | null; elapsed: number }

/** 転がす長さ（ms） */
export const ROLL_MS = 900

const latest = new WeakMap<object, Props>()

function shownOf(s: State): number | null {
  return s.from === null || s.to === null ? s.to : approach(s.from, s.to, s.elapsed, ROLL_MS)
}

export default function Cost(props: Props, surface: ClientSurface<State>): RenderElement {
  const { Text } = surface.elements
  latest.set(surface, props)
  const settled: State = { ms: surface.state?.ms ?? 0, from: props.usd, to: props.usd, elapsed: ROLL_MS }
  let s = surface.state
  if (s === undefined) {
    s = settled // 最初に描かれたときは転がさない
    surface.setState(s)
    let ms = 0
    surface.every(TICK_MS, () => {
      ms += TICK_MS
      const was = surface.state
      if (was === undefined || surface.isMotionReduced) return
      const isRolling = was.elapsed < ROLL_MS
      if (isRolling || isFlowTick(ms, latest.get(surface)?.isBusy === true)) surface.setState({ ...was, ms, elapsed: Math.min(ROLL_MS, was.elapsed + TICK_MS) })
    })
  } else if (s.to !== props.usd) {
    s = surface.isMotionReduced ? settled : { ...s, from: shownOf(s) ?? props.usd, to: props.usd, elapsed: 0 } // R182
    surface.setState(s)
  }
  const isRolling = s.elapsed < ROLL_MS
  const sec = s.ms / 1000
  return (
    <Text bold>
      {[...costText(shownOf(s))].map((ch, i) => (
        <Text key={String(i)} color={hexOf(isRolling ? hsv(i * 0.09 - sec * 0.9, 0.7, 1) : rainbow(i * 4, 0, sec))}>
          {ch}
        </Text>
      ))}
    </Text>
  )
}
