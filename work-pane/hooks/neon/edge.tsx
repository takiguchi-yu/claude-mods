// 欄の枠の 1 辺（R187）。枠は 1 色しか指定できないので、4 辺を別々の Client で描いて虹色を流す。
// 欄の中のボタンと重ならないよう、枠全体を 1 枚にはしない。
import type { ClientSurface, RenderElement } from 'claude-code'

import { hexOf, rainbow } from './color'
import type { Rgb } from './color'
import { flowSeconds } from './flow'
import type { Flow } from './flow'

/** columns は欄の幅。角の色が隣の辺とつながるように、右の辺の色もここから数える */
type Props = { side: 'top' | 'bottom' | 'left' | 'right'; columns: number; isBusy: boolean }

const CORNERS = { top: ['┏', '┓'], bottom: ['┗', '┛'] } as const

export default function Edge(props: Props, surface: ClientSurface<Flow>): RenderElement {
  const { Box, Text } = surface.elements
  const sec = flowSeconds(surface, props.isBusy)
  const ink = (x: number, y: number): string => {
    const c: Rgb = rainbow(x, y, sec, props.isBusy ? 1 : 0.65)
    return hexOf(c)
  }
  if (props.side === 'left' || props.side === 'right') {
    const x = props.side === 'left' ? 0 : props.columns - 1
    // 上下の 1 行は角のある辺が描く
    return (
      <Box flexDirection="column">
        {Array.from({ length: Math.max(0, surface.rows) }, (_, y) => (
          <Text key={String(y)} color={ink(x, y + 1)}>
            ┃
          </Text>
        ))}
      </Box>
    )
  }
  const [left, right] = CORNERS[props.side]
  const width = Math.max(2, surface.columns > 0 ? surface.columns : props.columns)
  return (
    <Text>
      {Array.from({ length: width }, (_, x) => (
        <Text key={String(x)} color={ink(x, 0)}>
          {x === 0 ? left : x === width - 1 ? right : '━'}
        </Text>
      ))}
    </Text>
  )
}
