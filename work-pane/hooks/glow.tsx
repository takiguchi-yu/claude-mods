// 地図のファイルへの線（R72・R103・R106）。記録の直後に描かれたときだけ、claude の色で 1 秒光らせ、
// その間に点を 1 回流す。読んだファイルは ○ からノードへ、書いたファイルはノードから ○ へ進め、
// ○ の上では ● にする。同じ線にもう一度触れたら（at が変わったら）、また光らせて流す。
// ノードがいま扱っている線（isLive）では、1 回ではなく、幹（R104）と同じ 4 マスおきの点を流し続ける。
// 1 本の線は行ごとに別の Client に分かれるので、各升目の線の中の番号（idx）と線の長さで点の位置を決める
import type { ClientSurface, RenderElement } from 'claude-code'

import type { Flow } from './map'
import { GLOW_MS, TRUNK_MS } from './map'
import { isDotAt } from './trunk'

/** 点を進める間隔。線の長さに関わらず GLOW_MS で端から端まで進むよう、経過から位置を出す */
const DOT_MS = 50

type Props = { text: string; color: string; at: number; isFresh: boolean; isLive: boolean; frame: number; idx: readonly number[]; length: number; flow: Flow }
/** run は時計を始めるたびに 1 増やす番号。古い時計が自分の番でないと気づいて止まるため */
type State = { at: number; isLive: boolean; isLit: boolean; tick: number; frame: number; run: number }

/** 経過 tick のときに点がいる、線の中の番号（ノードの側が 0） */
export function dotAt(tick: number, length: number, flow: Flow): number {
  const step = Math.min(length - 1, Math.floor(((tick * DOT_MS) / GLOW_MS) * length))
  return flow === 'out' ? step : length - 1 - step
}

/** 流し続ける線（R106）で、コマ frame のとき線の中の番号 idx の升目に点があるか。点が進む側の端から数え直して幹と同じ間隔にする */
export function liveDotAt(idx: number, length: number, flow: Flow, frame: number): boolean {
  return isDotAt(flow === 'out' ? idx : length - 1 - idx, frame)
}

export default function Glow(props: Props, surface: ClientSurface<State>): RenderElement {
  const { Text } = surface.elements
  const s = surface.state
  const isLive = props.isLive && !surface.isMotionReduced
  const isNew = s === undefined || s.at !== props.at || s.isLive !== isLive
  // 新しく触れたときだけ 1 回流す。流し続けていた線が止まっただけ（at が同じ）なら流し直さない
  const isTouched = s === undefined || s.at !== props.at
  const cur: State = isNew
    ? { at: props.at, isLive, isLit: !isLive && isTouched && props.isFresh && !surface.isMotionReduced, tick: 0, frame: props.frame, run: (s?.run ?? 0) + 1 }
    : s
  if (isNew) {
    const { at, run } = cur
    surface.setState(cur)
    if (cur.isLive || cur.isLit) {
      const stop = surface.every(cur.isLive ? TRUNK_MS : DOT_MS, () => {
        const now = surface.state
        // 光っている間にまた触れたら、または流し続けるかが変わったら、新しい時計に任せる
        if (now === undefined || now.run !== run || now.at !== at) return stop()
        if (now.isLive) return surface.setState({ ...now, frame: now.frame + 1 })
        const tick = now.tick + 1
        if (tick * DOT_MS >= GLOW_MS) {
          stop()
          surface.setState({ ...now, isLit: false, tick })
        } else surface.setState({ ...now, tick })
      })
    }
  }
  const chars = Array.from(props.text)
  if (cur.isLive) {
    // 線は元の色のまま、点だけを claude の色にする（幹と同じ見た目）
    const has = chars.map((_, i) => {
      const k = props.idx[i]
      return k !== undefined && liveDotAt(k, props.length, props.flow, cur.frame)
    })
    if (!has.includes(true)) return <Text color={props.color}>{props.text}</Text>
    return (
      <Text color={props.color}>
        {chars.map((ch, i) =>
          has[i] === true ? (
            <Text key={String(i)} color="claude" bold>
              {ch === '○' ? '●' : '•'}
            </Text>
          ) : (
            ch
          ),
        )}
      </Text>
    )
  }
  // 光っている途中で動きを減らす設定に変わったら、その場で線だけにする（R105）
  if (!cur.isLit || surface.isMotionReduced) return <Text color={props.color}>{props.text}</Text>
  const dot = dotAt(cur.tick, props.length, props.flow)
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
