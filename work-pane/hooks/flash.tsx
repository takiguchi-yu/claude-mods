// 終わったエージェントの印と件名（R28・R30）。終わった直後に描かれたときだけ 1.5 秒強調し、そのあと控えめに戻る
import type { ClientSurface, RenderElement } from 'claude-code'

import { FLASH_MS } from './model'

type Props = { mark: '✓' | '✕'; label: string; isFresh: boolean }
type State = { isLit: boolean }

export default function Flash(props: Props, surface: ClientSurface<State>): RenderElement {
  const { Text } = surface.elements
  const color = props.mark === '✓' ? 'success' : 'error'
  if (surface.state === undefined) {
    const isLit = props.isFresh && !surface.isMotionReduced
    surface.setState({ isLit })
    if (isLit) {
      const stop = surface.every(FLASH_MS, () => {
        stop()
        surface.setState({ isLit: false })
      })
    }
  }
  const isLit = (surface.state?.isLit ?? false) && !surface.isMotionReduced
  return (
    <Text>
      <Text color={color}>{props.mark}</Text>{' '}
      {isLit ? (
        <Text bold color={color}>
          {props.label}
        </Text>
      ) : (
        <Text dimColor>{props.label}</Text>
      )}
    </Text>
  )
}
