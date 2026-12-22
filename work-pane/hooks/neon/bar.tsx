// タスクの進捗バー（R189）。値が変わったら 1/8 マスの刻みで新しい値まで伸ばす。色も伸びに合わせて変わる（R196）。
import type { ClientSurface, RenderElement } from 'claude-code'

import { clamp, hexOf, INK, tint } from './color'
import { tween } from './tween'
import type { Tween } from './tween'

/** cells はバーの桁数、label はバーの右に出す文字（無ければ割合だけ） */
type Props = { ratio: number; cells: number; label?: string }

/** 伸ばす長さ（ms） */
export const FILL_MS = 700
const EIGHTHS = ' ▏▎▍▌▋▊▉'

export default function NeonBar(props: Props, surface: ClientSurface<Tween>): RenderElement {
  const { Text } = surface.elements
  const ratio = tween(surface, props.ratio, FILL_MS) ?? props.ratio
  const full = ratio * props.cells
  return (
    <Text>
      {Array.from({ length: props.cells }, (_, i) => {
        const k = clamp(full - i, 0, 1)
        return (
          <Text key={String(i)} color={hexOf(k > 0 ? tint(i / props.cells, ratio) : INK.grid)}>
            {k >= 1 ? '█' : k > 0 ? (EIGHTHS[Math.floor(k * 8)] ?? ' ') : '░'}
          </Text>
        )
      })}
      <Text key="label" bold color={hexOf(tint(ratio, ratio))}>
        {` ${String(Math.round(ratio * 100)).padStart(3)}%${props.label === undefined ? '' : ` ${props.label}`}`}
      </Text>
    </Text>
  )
}
