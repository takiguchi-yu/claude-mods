import { expect, test } from 'claude-code/testing'

import { splitBlocks, splitSpans } from './blocks'
import { layoutTable, textWidth } from './table'

test('blocks: headings, items, tables split out; fences stay markdown; blanks normalized', async () => {
  const blocks = splitBlocks('# T\ntext **b** `c`\n- a\n  - nested\n1. one\n| A | B |\n|---|---|\n| x | `y` |\n```\n# not heading\n```')
  expect(blocks.map(b => b.kind)).toEqual([
    'heading', 'blank', 'plain', 'blank', 'item', 'item', 'item', 'blank', 'table', 'blank', 'markdown',
  ])
  expect(blocks[5]).toEqual({ kind: 'item', indent: 2, marker: '-', text: 'nested' })
  expect(blocks[8]).toEqual({ kind: 'table', rows: [['A', 'B'], ['x', '`y`']], source: '| A | B |\n|---|---|\n| x | `y` |' })
})

test('an indented table loses its common indent in source', async () => {
  expect(splitBlocks('    | A | B |\n    |---|---|\n    | x | y |')[0]).toMatchObject({ kind: 'table', source: '| A | B |\n|---|---|\n| x | y |' })
})

test('a pipe line without a separator row stays markdown', async () => {
  expect(splitBlocks('| a | b |\n| c | d |').map(b => b.kind)).toEqual(['markdown'])
})

test('spans: bold may hold code; unclosed markers stay literal', async () => {
  const kinds = (t: string) => splitSpans(t).map(s => `${s.kind}${s.bold ? '+b' : ''}`)
  expect(kinds('a **b** `c` d')).toEqual(['text', 'text+b', 'text', 'code', 'text'])
  expect(kinds('**冒頭の `●`:**')).toEqual(['text+b', 'code+b', 'text+b'])
  expect(kinds('**')).toEqual(['text'])
})

test('table: wide characters count 2, header rule runs unbroken, body rule joins columns, narrow width wraps', async () => {
  expect(textWidth('日本a')).toBe(5)
  const text = (rows: string[][], width: number) =>
    layoutTable(rows, width).map(line => line.map(p => p.text).join(''))
  const wide = text([['タイミング', '内容'], ['x', 'y'], ['z', 'w']], 80)
  expect(wide[0]).toBe(' タイミング │ 内容')
  expect(wide[1]).toBe('──────────────────')
  expect(wide[3]).toBe('────────────┼─────')
  // the ┼ sits under the │ of the row above
  const cellsBefore = (line: string | undefined, mark: string) =>
    textWidth((line ?? '').slice(0, (line ?? '').indexOf(mark)))
  expect(cellsBefore(wide[3], '┼')).toBe(cellsBefore(wide[0], '│'))
  const narrow = text([['a', 'one two three four five six']], 16)
  expect(narrow.length).toBeGreaterThan(1)
  expect(narrow.every(l => textWidth(l) <= 16)).toBe(true)
})

test('table: body rows are parted by a rule, none after the last row; only the header rule is in the text color', async () => {
  const lines = layoutTable([['h1', 'h2'], ['a', 'b'], ['c', 'd'], ['e', 'f']], 80)
  const text = lines.map(line => line.map(p => p.text).join(''))
  expect(text).toEqual([' h1 │ h2', '────────', ' a  │ b ', '────┼───', ' c  │ d ', '────┼───', ' e  │ f '])
  const ruled = lines.map(line => line.filter(p => p.rule === true).map(p => p.text).join(''))
  expect(ruled).toEqual([' │ ', '', ' │ ', '────┼───', ' │ ', '────┼───', ' │ '])
})

// The second column's lines of a one-row table, whose width is `width`.
const wrapped = (cell: string, width: number) =>
  layoutTable([['a', cell]], width + 5)
    .slice(0, -1)
    .map(line => line.map(p => p.text).join('').split(' │ ')[1] ?? '')

test('R7: wide text breaks between characters, filling the column', async () => {
  const lines = wrapped('Ghostty では濃さがほとんど変わらず、ヘッダの下の線と区別がつかなかった', 20)
  expect(lines[0]).toBe('Ghostty では濃さがほ')
  expect(lines.map(l => l.trimEnd()).join('')).toBe('Ghostty では濃さがほとんど変わらず、ヘッダの下の線と区別がつかなかった')
  expect(wrapped('日本語のabcdef', 10).map(l => l.trimEnd())).toEqual(['日本語の', 'abcdef'])
})

test('R8: no line opens with a closing mark or closes with an opening one', async () => {
  expect(wrapped('あいうえ、かき', 8).map(l => l.trimEnd())).toEqual(['あいう', 'え、かき'])
  expect(wrapped('あいう「かき」', 8).map(l => l.trimEnd())).toEqual(['あいう', '「かき」'])
  expect(wrapped('対象 `ab`）です', 10).every(l => !l.startsWith('）'))).toBe(true)
})

test('R9, R10: with nowhere to break, cuts at the width; no line runs over it', async () => {
  expect(wrapped('abcdefghij', 4).map(l => l.trimEnd())).toEqual(['abcd', 'efgh', 'ij'])
  const samples = ['a「日本」、、、、。', '、、、、、、、', 'a日、b日、c「「「「d', '👩‍👩‍👧日本👍🏽語', 'か\u3099き\u3099く\u3099け\u3099', '`src/a.ts` を（`x`）で「y」']
  for (const text of samples) {
    for (let width = 4; width <= 12; width++) {
      for (const line of wrapped(text, width)) expect(textWidth(line)).toBeLessThanOrEqual(width)
    }
  }
})

test('R11: narrow text still breaks at spaces only', async () => {
  expect(wrapped('one two (three) four.', 9).map(l => l.trimEnd())).toEqual(['one two', '(three)', 'four.'])
})
