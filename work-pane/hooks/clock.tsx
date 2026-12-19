// 経過の時計（R57）。描いた時点の経過を受け取り、そこから 1 秒ごとに進める。
// 部品には時刻を読む手段が無いので、受け取った値に、描いてから数えた秒を足す。
// 同じ起点の間は戻さない（描画の時計の刻みが実時間より先に進み、描き直しで 1 秒戻って見えたため）。
import type { ClientSurface, RenderElement } from 'claude-code'

import { ago, hms } from './model'

type Props = {
  /** 何から数えた経過か（状態が変わった時刻・始まった時刻）。変わったら数え直す */
  anchor: number
  /** 描いた時点の経過（ミリ秒） */
  ms: number
  mode: 'elapsed' | 'ago'
  color?: string
  isDim?: boolean
  before?: string
  after?: string
}
/** shown は表示中の経過、seen は最後に受け取った ms */
type State = { anchor: number; seen: number; shown: number }

export const TICK_MS = 1000

export default function Clock(props: Props, surface: ClientSurface<State>): RenderElement {
  const { Text } = surface.elements
  const s = surface.state
  if (s === undefined) {
    surface.setState({ anchor: props.anchor, seen: props.ms, shown: props.ms })
    surface.every(TICK_MS, () => {
      const now = surface.state
      if (now !== undefined) surface.setState({ ...now, shown: now.shown + TICK_MS })
    })
  } else if (s.anchor !== props.anchor) {
    // 状態が変わった。新しい起点から数え直す
    surface.setState({ anchor: props.anchor, seen: props.ms, shown: props.ms })
  } else if (s.seen !== props.ms) {
    // 同じ起点のまま描き直された。描画の時計の刻みはずれるので、戻さずに大きいほうを採る
    surface.setState({ ...s, seen: props.ms, shown: Math.max(s.shown, props.ms) })
  }
  const ms = s === undefined || s.anchor !== props.anchor ? props.ms : Math.max(s.shown, props.ms)
  const text = `${props.before ?? ''}${props.mode === 'elapsed' ? hms(ms) : ago(ms)}${props.after ?? ''}`
  return (
    <Text color={props.color} dimColor={props.isDim}>
      {text}
    </Text>
  )
}
