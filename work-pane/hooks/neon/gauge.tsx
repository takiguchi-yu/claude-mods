// ターンの間だけ走るゲージ（R190）。進み具合は表さない。ターンの外では止まった目盛りを出す。
import type { ClientSurface, RenderElement } from 'claude-code'

import { hexOf, hsv, INK, mix } from './color'
import type { Flow } from './flow'

type Props = { cells: number; isBusy: boolean }

/** 描き直す間隔（ms。R194） */
const GAUGE_MS = 100

const busy = new WeakMap<object, boolean>()

export default function Gauge(props: Props, surface: ClientSurface<Flow>): RenderElement {
  const { Text } = surface.elements
  busy.set(surface, props.isBusy)
  if (surface.state === undefined) {
    surface.setState({ ms: 0 })
    surface.every(GAUGE_MS, () => {
      if (busy.get(surface) === true && !surface.isMotionReduced) surface.setState({ ms: (surface.state?.ms ?? 0) + GAUGE_MS })
    })
  }
  const sec = (surface.state?.ms ?? 0) / 1000
  const isMoving = props.isBusy && !surface.isMotionReduced
  return (
    <Text>
      {Array.from({ length: props.cells }, (_, i) => {
        // 帯の頭がいちばん明るく、後ろへ 3 乗で暗くなる
        const p = (((i / props.cells - sec * 2.2) % 1) + 1) % 1
        const k = isMoving ? p ** 3 : 0
        return (
          <Text key={String(i)} color={hexOf(mix(INK.grid, hsv(0.5 + i * 0.006 + sec * 0.2, 0.8, 1), k))}>
            {k > 0.15 ? '▰' : '▱'}
          </Text>
        )
      })}
    </Text>
  )
}
