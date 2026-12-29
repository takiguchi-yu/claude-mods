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

const PROMPT = { plugin: 'colorful-body', component: 'UserMessage', viewport: { columns: 60, rows: 40 } } as const
const BAR = '#5eead4'

test('R1, R2, R3: the person\'s own prompt has a filled bar and a background on the terminal', async $ => {
  for (const kind of ['composer', 'bridge'] as const) {
    const ui = await $.ui.mount({ ...PROMPT, surface: 'terminal', props: { text: '見て\n直して', origin: { kind }, isExpanded: false } as never })
    const boxes = (await ui.findAll({ type: 'Box' })).map(box => box.props?.backgroundColor)
    expect(boxes).toContain(BAR)
    expect(boxes).toContain('#3a2f7a')
    expect((await ui.find({ type: 'Text', text: /直して/ }))?.props?.color).toBe('#ffffff')
    await ui.unmount()
  }
})

test('R4, R5: other senders and other surfaces keep the engine drawing', async $ => {
  const others = [
    { surface: 'terminal', kind: 'task-notification' },
    { surface: 'terminal', kind: 'peer' },
    { surface: 'desktop', kind: 'composer' },
    { surface: 'vscode', kind: 'composer' },
    { surface: 'mobile', kind: 'bridge' },
  ] as const
  for (const { surface, kind } of others) {
    const ui = await $.ui.mount({ ...PROMPT, surface, props: { text: '見て', origin: { kind }, isExpanded: false } as never })
    const boxes = (await ui.findAll({ type: 'Box' })).map(box => box.props?.backgroundColor)
    expect(boxes).not.toContain(BAR)
    await ui.unmount()
  }
})

test('R6: a long # heading keeps its badge', async $ => {
  const ui = await $.ui.mount({ ...REPLY, surface: 'terminal', props: { text: `# ${'長い見出し'.repeat(20)}` } as never })
  expect((await ui.find({ type: 'Text', text: /長い見出し/ }))?.props?.backgroundColor).toBe('#5f5fff')
  await ui.unmount()
})
