// 欄のネオンの部品（R187〜R192・R196）: 枠・見出し・費用・進捗バーと、1 行の要約の数字の色。
// 欄に何を出すかは register.tsx が決め、ここは同じ行数・同じ内側の幅で見た目だけを替える。
import type { Elements, RenderElement } from 'claude-code'

import { hexOf, INK, tint } from './color'

type Ui = Pick<Elements['terminal'], 'Box' | 'Client' | 'Text'>

/** columns は欄の幅（枠を含む）、progress はタスクの進み具合（0〜1。タスクが無ければ 0。R196・R197） */
export function partsOf(ui: Ui, columns: number, isBusy: boolean, progress: number) {
  const { Box, Client, Text } = ui
  return {
    /** 枠の 4 辺。文字の 1 色の枠の代わりに、欄の余白の上に重ねる */
    edges: (id: string): RenderElement[] => [
      <Box key="top" position="absolute" top={0} left={0} right={0} height={1}>
        <Client key={`edge:${id}:top`} module="./edge.tsx" props={{ side: 'top', columns, isBusy, progress }} width="100%" height={1} />
      </Box>,
      <Box key="left" position="absolute" top={1} bottom={1} left={0} width={1}>
        <Client key={`edge:${id}:left`} module="./edge.tsx" props={{ side: 'left', columns, isBusy, progress }} width={1} height="100%" />
      </Box>,
      <Box key="right" position="absolute" top={1} bottom={1} right={0} width={1}>
        <Client key={`edge:${id}:right`} module="./edge.tsx" props={{ side: 'right', columns, isBusy, progress }} width={1} height="100%" />
      </Box>,
      <Box key="bottom" position="absolute" bottom={0} left={0} right={0} height={1}>
        <Client key={`edge:${id}:bottom`} module="./edge.tsx" props={{ side: 'bottom', columns, isBusy, progress }} width="100%" height={1} />
      </Box>,
    ],
    title: (text: string): RenderElement => (
      <Text key={`title:${text}`} bold color={hexOf(tint(0, 0))}>
        {text}
      </Text>
    ),
    cost: (usd: number | null): RenderElement => <Client key="cost" module="./cost.tsx" props={{ usd }} />,
    bar: (key: string, ratio: number, cells: number, label?: string): RenderElement => (
      <Client key={key} module="./bar.tsx" props={{ ratio, cells, ...(label === undefined ? {} : { label }) }} />
    ),
  }
}

/** 1 行の要約（R192）を、数字とそれ以外に分ける。数字には順に色を付ける */
export function litDigits(line: string): { text: string; color?: string }[] {
  const inks = [INK.cyan, INK.pink, INK.yellow, INK.green, INK.orange].map(hexOf)
  let n = 0
  return line.split(/(\$?\d[\d./]*)/).flatMap(text => (text === '' ? [] : /^\$?\d/.test(text) ? [{ text, color: inks[n++ % inks.length]! }] : [{ text }]))
}
