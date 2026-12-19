// タスクの進捗バー（R25・R29・R30）。値が変わったら 0.3 秒かけて新しい値まで動き、着いたらタイマーを止める（R32）
import type { ClientSurface, RenderElement } from 'claude-code'

import { approach, fillBar, GROW_MS } from './model'

type Props = { ratio: number; cells: number }
type State = { from: number; to: number; elapsed: number }

const TICK_MS = 30
/** 動いている途中のバーのタイマーを止める関数。surface は描き直しをまたいで同じもの */
const stops = new WeakMap<object, () => void>()

export default function Bar(props: Props, surface: ClientSurface<State>): RenderElement {
  const { Text } = surface.elements
  const draw = (ratio: number) => {
    const { filled, empty } = fillBar(ratio, props.cells)
    return (
      <Text>
        <Text color="success">{filled}</Text>
        <Text color="subtle">{empty}</Text> <Text dimColor>{Math.round(ratio * 100)}%</Text>
      </Text>
    )
  }
  const now = surface.state
  const settled = { from: props.ratio, to: props.ratio, elapsed: GROW_MS }
  if (now === undefined) {
    surface.setState(settled) // 最初に描かれたときは動かさない（値が変わったときだけ動く）
    return draw(props.ratio)
  }
  if (now.to !== props.ratio) {
    if (surface.isMotionReduced) {
      surface.setState(settled)
      return draw(props.ratio)
    }
    const current = approach(now.from, now.to, now.elapsed)
    surface.setState({ from: current, to: props.ratio, elapsed: 0 })
    if (!stops.has(surface)) {
      const stop = surface.every(TICK_MS, () => {
        const s = surface.state
        if (s === undefined) return
        const elapsed = s.elapsed + TICK_MS
        surface.setState({ ...s, elapsed })
        if (elapsed >= GROW_MS) {
          stops.get(surface)?.()
          stops.delete(surface)
        }
      })
      stops.set(surface, stop)
    }
    return draw(current)
  }
  return draw(approach(now.from, now.to, now.elapsed))
}
