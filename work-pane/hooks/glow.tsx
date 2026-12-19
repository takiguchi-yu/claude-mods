// 地図のファイルへの線（R72・R103）。記録の直後に描かれたときだけ、claude の色で 1 秒光らせ、
// その間に点を 1 回流す。読んだファイルは ○ からノードへ、書いたファイルはノードから ○ へ進め、
// ○ の上では ● にする。同じ線にもう一度触れたら（at が変わったら）、また光らせて流す。
// 1 本の線は行ごとに別の Client に分かれるので、各升目の線の中の番号（idx）と線の長さで点の位置を決める
import type { ClientSurface, RenderElement } from 'claude-code'

import type { Flow } from './map'
import { GLOW_MS } from './map'

/** 点を進める間隔。線の長さに関わらず GLOW_MS で端から端まで進むよう、経過から位置を出す */
const DOT_MS = 50

type Props = { text: string; color: string; at: number; isFresh: boolean; idx: readonly number[]; length: number; flow: Flow }
type State = { at: number; isLit: boolean; tick: number }

/** 経過 tick のときに点がいる、線の中の番号（ノードの側が 0） */
export function dotAt(tick: number, length: number, flow: Flow): number {
  const step = Math.min(length - 1, Math.floor(((tick * DOT_MS) / GLOW_MS) * length))
  return flow === 'out' ? step : length - 1 - step
}

export default function Glow(props: Props, surface: ClientSurface<State>): RenderElement {
  const { Text } = surface.elements
  const s = surface.state
  if (s === undefined || s.at !== props.at) {
    const isLit = props.isFresh && !surface.isMotionReduced
    const at = props.at
    surface.setState({ at, isLit, tick: 0 })
    if (isLit) {
      const stop = surface.every(DOT_MS, () => {
        const now = surface.state
        // 光っている間にまた触れたら、新しい at の時計に任せる
        if (now === undefined || now.at !== at) return stop()
        const tick = now.tick + 1
        if (tick * DOT_MS >= GLOW_MS) {
          stop()
          surface.setState({ ...now, isLit: false, tick })
        } else surface.setState({ ...now, tick })
      })
    }
  }
  const isNew = s === undefined || s.at !== props.at
  const isLit = (isNew ? props.isFresh : s.isLit) && !surface.isMotionReduced
  if (!isLit) return <Text color={props.color}>{props.text}</Text>
  const dot = dotAt(isNew ? 0 : s.tick, props.length, props.flow)
  const chars = Array.from(props.text)
  const at = chars.findIndex((_, i) => props.idx[i] === dot)
  if (at === -1) return <Text color="claude">{props.text}</Text>
  return (
    <Text color="claude">
      {chars.slice(0, at).join('')}
      <Text bold>{chars[at] === '○' ? '●' : '•'}</Text>
      {chars.slice(at + 1).join('')}
    </Text>
  )
}
