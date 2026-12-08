import { expect, test } from 'claude-code/testing'

const TABLE = '| 項目 | 結果 |\n|---|---|\n| CDK | 対象（12 PR） |'
const REPLY = { plugin: 'colorful-body', component: 'AssistantMessage', viewport: { columns: 60, rows: 40 } } as const

test('a table is drawn with │ and ─── on the terminal', async $ => {
  const ui = await $.ui.mount({ ...REPLY, surface: 'terminal', props: { text: TABLE } as never })
  expect(await ui.find({ type: 'Markdown' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /│/ })).toBeDefined()
  await ui.unmount()
})

test('off the terminal a table is left to the surface Markdown, as written', async $ => {
  for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...REPLY, surface, props: { text: `前置き\n\n${TABLE}` } as never })
    const markdown = await ui.find({ type: 'Markdown' })
    expect(markdown?.props?.text).toBe(TABLE)
    expect(await ui.find({ type: 'Text', text: /│/ })).toBeUndefined()
    await ui.unmount()
  }
})
