// 虹色の見出し（R187）
import type { ClientSurface, RenderElement } from 'claude-code'

import { hexOf, rainbow } from './color'
import { flowSeconds } from './flow'
import type { Flow } from './flow'

type Props = { text: string; isBusy: boolean }

export default function Title(props: Props, surface: ClientSurface<Flow>): RenderElement {
  const { Text } = surface.elements
  const sec = flowSeconds(surface, props.isBusy)
  return (
    <Text bold>
      {[...props.text].map((ch, i) => (
        <Text key={String(i)} color={hexOf(rainbow(i * 4, 0, sec))}>
          {ch}
        </Text>
      ))}
    </Text>
  )
}
