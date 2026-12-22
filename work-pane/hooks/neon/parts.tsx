// 欄のネオンの部品（R187〜R192）: 虹色の枠・見出し・費用・進捗バー・ゲージと、1 行の要約の数字の色。
// 欄に何を出すかは register.tsx が決め、ここは同じ行数・同じ内側の幅で見た目だけを替える。
import type { Elements, RenderElement } from 'claude-code'

import { hexOf, INK } from './color'

type Ui = Pick<Elements['terminal'], 'Box' | 'Client'>

/** columns は欄の幅（枠を含む） */
export function partsOf(ui: Ui, columns: number, isBusy: boolean) {
  const { Box, Client } = ui
  return {
    /** 枠の 4 辺。文字の 1 色の枠の代わりに、欄の余白の上に重ねる */
    edges: (id: string): RenderElement[] => [
      <Box key="top" position="absolute" top={0} left={0} right={0} height={1}>
        <Client key={`edge:${id}:top`} module="./edge.tsx" props={{ side: 'top', columns, isBusy }} width="100%" height={1} />
      </Box>,
      <Box key="left" position="absolute" top={1} bottom={1} left={0} width={1}>
        <Client key={`edge:${id}:left`} module="./edge.tsx" props={{ side: 'left', columns, isBusy }} width={1} height="100%" />
      </Box>,
      <Box key="right" position="absolute" top={1} bottom={1} right={0} width={1}>
        <Client key={`edge:${id}:right`} module="./edge.tsx" props={{ side: 'right', columns, isBusy }} width={1} height="100%" />
      </Box>,
      <Box key="bottom" position="absolute" bottom={0} left={0} right={0} height={1}>
        <Client key={`edge:${id}:bottom`} module="./edge.tsx" props={{ side: 'bottom', columns, isBusy }} width="100%" height={1} />
      </Box>,
    ],
    title: (id: string, text: string): RenderElement => <Client key={`title:${id}`} module="./title.tsx" props={{ text, isBusy }} />,
    cost: (usd: number | null): RenderElement => <Client key="cost" module="./cost.tsx" props={{ usd, isBusy }} />,
    bar: (key: string, ratio: number, cells: number, label?: string): RenderElement => (
      <Client key={key} module="./bar.tsx" props={{ ratio, cells, isBusy, ...(label === undefined ? {} : { label }) }} />
    ),
    gauge: (cells: number): RenderElement => <Client key="gauge" module="./gauge.tsx" props={{ cells, isBusy }} />,
  }
}

/** 1 行の要約（R192）を、数字とそれ以外に分ける。数字には順に色を付ける */
export function litDigits(line: string): { text: string; color?: string }[] {
  const inks = [INK.cyan, INK.pink, INK.yellow, INK.green, INK.orange].map(hexOf)
  let n = 0
  return line.split(/(\$?\d[\d./]*)/).flatMap(text => (text === '' ? [] : /^\$?\d/.test(text) ? [{ text, color: inks[n++ % inks.length]! }] : [{ text }]))
}
