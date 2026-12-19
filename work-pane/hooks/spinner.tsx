// スピナー（R26・R30）。画面の時計で 0.1 秒ごとにコマを進める。描かれている間だけ動く（R32）
import type { ClientSurface, RenderElement } from 'claude-code'

import { SPIN_MS, SPINNER, STILL } from './model'

type Props = { color: string }
type State = { frame: number }

export default function Spinner(props: Props, surface: ClientSurface<State>): RenderElement {
  const { Text } = surface.elements
  if (surface.isMotionReduced) return <Text color={props.color}>{STILL}</Text>
  if (surface.state === undefined) {
    surface.setState({ frame: 0 })
    surface.every(SPIN_MS, () => surface.setState({ frame: ((surface.state?.frame ?? 0) + 1) % SPINNER.length }))
  }
  return <Text color={props.color}>{SPINNER[surface.state?.frame ?? 0]}</Text>
}
