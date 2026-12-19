// main から動いているノードへの線の 1 マス（R104）。4 マスおきの点を、main からノードへ 0.25 秒に 1 マスずつ流す。
// 画面の時計は Client ごとに描き始めから数えるので、描いたときの時刻のコマ（frame）から始めて、線どうしの点をそろえる
import type { ClientSurface, RenderElement } from 'claude-code'

import { TRUNK_GAP, TRUNK_MS } from './map'

type Props = { text: string; idx: number; frame: number }
type State = { frame: number }

/** コマ frame のとき、線の中の番号 idx の升目に点があるか */
export function isDotAt(idx: number, frame: number): boolean {
  return (((idx - frame) % TRUNK_GAP) + TRUNK_GAP) % TRUNK_GAP === 0
}

export default function Trunk(props: Props, surface: ClientSurface<State>): RenderElement {
  const { Text } = surface.elements
  if (surface.isMotionReduced) return <Text color="subtle">{props.text}</Text>
  if (surface.state === undefined) {
    surface.setState({ frame: props.frame })
    surface.every(TRUNK_MS, () => surface.setState({ frame: (surface.state?.frame ?? props.frame) + 1 }))
  }
  return isDotAt(props.idx, surface.state?.frame ?? props.frame) ? <Text color="claude">•</Text> : <Text color="subtle">{props.text}</Text>
}
