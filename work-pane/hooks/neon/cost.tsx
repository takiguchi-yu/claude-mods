// 費用（R188）。値が変わったら前の値から新しい値まで数字を転がし、着いたら止める。
// タスクの進み具合とは関係の無い数字なので、枠やバーと違って色は変えない（R198）。
import type { ClientSurface, RenderElement } from 'claude-code'

import { costText } from '../model'
import { hexOf, tint } from './color'
import { tween } from './tween'
import type { Tween } from './tween'

type Props = { usd: number | null }

/** 転がす長さ（ms） */
export const ROLL_MS = 900

export default function Cost(props: Props, surface: ClientSurface<Tween>): RenderElement {
  const { Text } = surface.elements
  return (
    <Text bold color={hexOf(tint(0, 0))}>
      {costText(tween(surface, props.usd, ROLL_MS))}
    </Text>
  )
}
