// 欄の枠の 1 辺（R187）。枠は 1 色しか指定できないので、4 辺を別々の Client で描いて色を変える。
// 欄の中のボタンと重ならないよう、枠全体を 1 枚にはしない。
import type { ClientSurface, RenderElement } from 'claude-code'

import { hexOf, tint } from './color'

/** columns は欄の幅、progress はタスクの進み具合（0〜1。R196） */
type Props = { side: 'top' | 'bottom' | 'left' | 'right'; columns: number; isBusy: boolean; progress: number }

const CORNERS = { top: ['┏', '┓'], bottom: ['┗', '┛'] } as const

export default function Edge(props: Props, surface: ClientSurface): RenderElement {
  const { Box, Text } = surface.elements
  /** x・y は枠の中の位置（0〜1）。左上から右下へ色を進めるので、角の色が隣の辺とつながる */
  const ink = (x: number, y: number): string => hexOf(tint((x + y) / 2, props.progress, props.isBusy ? 1 : 0.65))
  if (props.side === 'left' || props.side === 'right') {
    const x = props.side === 'left' ? 0 : 1
    // 上下の 1 行は角のある辺が描く
    const rows = Math.max(0, surface.rows)
    return (
      <Box flexDirection="column">
        {Array.from({ length: rows }, (_, y) => (
          <Text key={String(y)} color={ink(x, (y + 1) / (rows + 1))}>
            ┃
          </Text>
        ))}
      </Box>
    )
  }
  const [left, right] = CORNERS[props.side]
  const y = props.side === 'top' ? 0 : 1
  const width = Math.max(2, surface.columns > 0 ? surface.columns : props.columns)
  return (
    <Text>
      {Array.from({ length: width }, (_, x) => (
        <Text key={String(x)} color={ink(x / (width - 1), y)}>
          {x === 0 ? left : x === width - 1 ? right : '━'}
        </Text>
      ))}
    </Text>
  )
}
