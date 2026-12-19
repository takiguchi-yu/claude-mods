// 地図の線（R72）。記録の直後に描かれたときだけ claude の色で 1 秒光り、そのあと元の色に戻る。
// 同じ線にもう一度触れたら（at が変わったら）、また光る。
import type { ClientSurface, RenderElement } from 'claude-code'

import { GLOW_MS } from './map'

type Props = { text: string; color: string; at: number; isFresh: boolean }
type State = { at: number; isLit: boolean }

export default function Glow(props: Props, surface: ClientSurface<State>): RenderElement {
  const { Text } = surface.elements
  const s = surface.state
  if (s === undefined || s.at !== props.at) {
    const isLit = props.isFresh && !surface.isMotionReduced
    surface.setState({ at: props.at, isLit })
    if (isLit) {
      const stop = surface.every(GLOW_MS, () => {
        stop()
        const now = surface.state
        if (now !== undefined) surface.setState({ ...now, isLit: false })
      })
    }
  }
  const isLit = (s === undefined || s.at !== props.at ? props.isFresh : s.isLit) && !surface.isMotionReduced
  return <Text color={isLit ? 'claude' : props.color}>{props.text}</Text>
}
