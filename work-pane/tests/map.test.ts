// 地図の純粋な関数のテスト。名前の R 番号は .scratch/work-pane/spec.md を指す。値はすべて架空のもの。
import { describe, expect, test } from 'claude-code/testing'

import { addTouch, drawMap, GLOW_MS, isHumanAsk, junction, MAX_MAP_AGENTS, MAX_MAP_FILES, touchOf } from '../hooks/map'
import type { MapNode, Part } from '../hooks/map'
import { cellsOf } from '../hooks/model'
import { scanTouches } from '../hooks/transcript'
import type { Touch } from '../types'

const T = 1_000_000
const touch = (path: string, kind: Touch['kind'] = 'read', at = T - 5000): Touch => ({ path, kind, at })
const node = (id: string, label: string, touches: Touch[], mark: MapNode['mark'] = { kind: 'spin' }): MapNode => ({ id, mark, label, touches })
const MAIN_NODE = (touches: Touch[]) => node('main', 'main', touches, { kind: 'text', text: '●', color: 'claude' })
/** 部品を文字に戻す（スピナーは ⠋ で表す） */
const textOf = (rows: Part[][]) => rows.map(r => r.map(p => (p.kind === 'spin' ? '⠋' : p.text)).join(''))
const edges = (rows: Part[][]) => rows.flat().filter((p): p is Extract<Part, { kind: 'edge' }> => p.kind === 'edge')
const line = (id: string, value: object) => JSON.stringify({ ...value, uuid: id })

describe('触ったファイルの記録', () => {
  test('R63: Read・Grep は読んだ、Edit・Write・NotebookEdit は書いた。それ以外は記録しない', () => {
    expect(touchOf('Read', { file_path: '/r/a.ts' })).toEqual({ path: '/r/a.ts', kind: 'read' })
    expect(touchOf('Edit', { file_path: '/r/a.ts' })).toEqual({ path: '/r/a.ts', kind: 'write' })
    expect(touchOf('Write', { file_path: '/r/b.md' })).toEqual({ path: '/r/b.md', kind: 'write' })
    expect(touchOf('NotebookEdit', { notebook_path: '/r/n.ipynb' })).toEqual({ path: '/r/n.ipynb', kind: 'write' })
    expect(touchOf('Grep', { pattern: 'x', path: '/r/a.ts' })).toEqual({ path: '/r/a.ts', kind: 'read' })
    expect(touchOf('Grep', { pattern: 'x', path: '/r/hooks' })).toBeNull()
    expect(touchOf('Glob', { pattern: '**/*.ts' })).toBeNull()
    expect(touchOf('Bash', { command: 'cat a.ts' })).toBeNull()
    expect(touchOf('Read', {})).toBeNull()
  })

  test('R65・R77: 人が端末・スマホ・Slack から送った依頼だけで記録を区切り、報告・通知・プラグインの依頼では区切らない', () => {
    expect(['composer', 'bridge', 'slack-ping'].map(isHumanAsk)).toEqual([true, true, true])
    expect(['peer', 'task-notification', 'plugin', 'unclassified', 'auto-continuation', 'scheduled-trigger'].map(isHumanAsk)).toEqual([false, false, false, false, false, false])
  })

  test('R63: 同じパスは初めて触った位置のまま時刻を更新し、一度書いたら書いたままにする', () => {
    let list = addTouch([], touch('/a', 'write', 1))
    list = addTouch(list, touch('/b', 'read', 2))
    list = addTouch(list, touch('/a', 'read', 3))
    expect(list).toEqual([touch('/a', 'write', 3), touch('/b', 'read', 2)])
  })
})

describe('地図の並べ方', () => {
  const main = MAIN_NODE([touch('/r/.scratch/spec.md'), touch('/r/hooks/model.ts'), touch('/r/hooks/register.tsx', 'write')])
  const explore = node('a1', 'Explore 調査', [touch('/r/hooks/herdr.ts', 'write'), touch('/r/types/index.d.ts')])
  const peer = node('peer:s', 'セッション 下調べ役', [touch('/r/README.md')], { kind: 'text', text: '◆', color: 'permission' })
  const done = { ...node('a2', 'Plan 設計', [], { kind: 'text', text: '✓', color: 'success' }), isDim: true }

  test('R68: main を中心に、左に main のファイル、右にエージェントとそのファイルを並べ、main を真ん中のエージェントに揃える', () => {
    expect(textOf(drawMap(main, [explore, peer, done], 86, T))).toEqual([
      '                            ┌── ⠋ Explore 調査        ──┬━━ herdr.ts',
      '     spec.md ──┐            │                           └── index.d.ts',
      '    model.ts ──┼── ● main ──┼── ◆ セッション 下調べ役 ───── README.md',
      'register.tsx ━━┘            └── ✓ Plan 設計',
    ])
  })

  test('R68: エージェントがいなければ main とそのファイルだけを出す', () => {
    expect(textOf(drawMap(main, [], 86, T))).toEqual(['     spec.md ──┐', '    model.ts ──┼── ● main', 'register.tsx ━━┘'])
  })

  test('R69: 書いた線は diffAdded の ━━、読んだだけの線は subtle の ──、つなぎは subtle', () => {
    const rows = drawMap(main, [explore], 86, T)
    const byKey = new Map(edges(rows).map(e => [e.key, e]))
    expect(byKey.get('edge:main:/r/hooks/register.tsx')).toMatchObject({ text: '━━', color: 'diffAdded' })
    expect(byKey.get('edge:main:/r/hooks/model.ts')).toMatchObject({ text: '──', color: 'subtle' })
    expect(byKey.get('edge:a1:/r/hooks/herdr.ts')).toMatchObject({ text: '━━', color: 'diffAdded' })
    const joints = rows.flat().filter(p => p.kind === 'text' && /[┌┐└┘├┤┬┴┼│]/.test(p.text))
    expect(joints.length).toBeGreaterThan(0)
    expect(joints.every(p => p.kind === 'text' && p.color === 'subtle')).toBe(true)
  })

  test('R70: エージェントは印と件名、動いているものはスピナー、終わったものは薄く出す', () => {
    const rows = drawMap(main, [explore, done], 86, T).flat()
    expect(rows).toContainEqual({ kind: 'spin', key: 'map-spin:a1' })
    expect(rows).toContainEqual({ kind: 'text', text: '✓', color: 'success' })
    expect(rows.some(p => p.kind === 'text' && p.text.startsWith(' Plan 設計') && p.isDim === true)).toBe(true)
  })

  test('R70: 同じ名前のファイルが 2 つ以上あれば、親フォルダを付ける', () => {
    const a = MAIN_NODE([touch('/r/hooks/index.ts'), touch('/r/types/index.ts'), touch('/r/README.md')])
    const shown = textOf(drawMap(a, [], 86, T)).join('\n')
    expect(shown).toContain('hooks/index.ts')
    expect(shown).toContain('types/index.ts')
    expect(shown).toContain(' README.md')
  })

  test('R71: ファイルは新しい順に全体で 12 個、エージェントは 6 体まで出し、残りを数でまとめる', () => {
    const files = Array.from({ length: MAX_MAP_FILES + 2 }, (_, i) => touch(`/r/f${String(i).padStart(2, '0')}.ts`, 'read', T - 100_000 + i))
    const kids = Array.from({ length: MAX_MAP_AGENTS + 1 }, (_, i) => node(`a${i}`, `A${i}`, []))
    const rows = drawMap(MAIN_NODE(files), kids, 86, T)
    const shown = textOf(rows)
    expect(edges(rows)).toHaveLength(MAX_MAP_FILES)
    expect(shown.join('\n')).not.toContain('f00.ts') // いちばん古い 2 つは出ない
    expect(shown.join('\n')).not.toContain('f01.ts')
    expect(shown.join('\n')).not.toContain(' A6')
    expect(shown.at(-1)).toBe('… 他 ファイル 2・エージェント 1')
  })

  test('R72: 記録から 1 秒以内だけ光らせる対象にし、時刻 0 は光らせない', () => {
    const a = MAIN_NODE([touch('/r/new.ts', 'write', T - (GLOW_MS - 1)), touch('/r/old.ts', 'read', T - GLOW_MS), touch('/r/zero.ts', 'read', 0)])
    const fresh = Object.fromEntries(edges(drawMap(a, [], 86, T)).map(e => [e.key, e.isFresh]))
    expect(fresh).toEqual({ 'edge:main:/r/new.ts': true, 'edge:main:/r/old.ts': false, 'edge:main:/r/zero.ts': false })
  })

  test('R73: 出すファイルが無ければ、ノードの下に断り書きを出す', () => {
    expect(textOf(drawMap(MAIN_NODE([]), [node('a1', 'Explore 調査', [])], 86, T))).toEqual([
      '● main ───── ⠋ Explore 調査',
      'このターンに触ったファイルはまだありません',
    ])
  })

  test('R74: 内側が 50 桁に満たなければ、ファイルごとに 1 行で出す', () => {
    expect(textOf(drawMap(main, [explore], 49, T)).map(s => s.trimEnd())).toEqual([
      'spec.md      ── ● main',
      'model.ts     ── ● main',
      'register.tsx ━━ ● main',
      'herdr.ts     ━━ ⠋ Explore 調査',
      'index.d.ts   ── ⠋ Explore 調査',
    ])
  })

  test('R75: 収まらない名前は全角を 2 桁として切り、どの行も幅を超えない', () => {
    const long = node('a1', 'とても長い説明の付いたサブエージェントの件名', [touch('/r/とても長い名前のファイル名がここに.md')])
    for (const width of [50, 60, 86]) {
      const rows = textOf(drawMap(main, [long, peer], width, T))
      expect(rows.every(r => cellsOf(r) <= width)).toBe(true)
      expect(rows.some(r => r.includes('…'))).toBe(true)
    }
  })

  test('R68: 罫線のつなぎ目は、上下左右の線の有無で決まる', () => {
    expect([junction(false, true, false, true), junction(true, true, true, true), junction(true, false, true, false), junction(false, false, true, true)]).toEqual(['┌', '┼', '┘', '─'])
  })
})

describe('サブセッションのログ', () => {
  test('R66: assistant の tool_use から、ファイルに触ったものだけを id 付きで拾う', () => {
    const chunk = [
      line('1', { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: '/r/a.ts' } }] } }),
      line('2', { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: 'ls' } }] } }),
      line('3', { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu3', name: 'Edit', input: { file_path: '/r/b.ts' } }] } }),
      line('4', { type: 'assistant', isSidechain: true, message: { content: [{ type: 'tool_use', id: 'tu4', name: 'Read', input: { file_path: '/r/c.ts' } }] } }),
    ].join('\n')
    expect(scanTouches(chunk)).toEqual([
      { kind: 'touch', id: 'tu1', path: '/r/a.ts', touch: 'read' },
      { kind: 'touch', id: 'tu3', path: '/r/b.ts', touch: 'write' },
    ])
  })

  test('R67: 人の依頼（origin が human、または origin が無く文字列）を区切りとして拾い、ツールの結果・通知・メタは拾わない', () => {
    const chunk = [
      line('1', { type: 'user', origin: { kind: 'human' }, message: { content: '調べて' } }),
      line('2', { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1' }] } }),
      line('3', { type: 'user', origin: { kind: 'task-notification' }, message: { content: '終わった' } }),
      line('4', { type: 'user', isMeta: true, message: { content: '前置き' } }),
      line('5', { type: 'user', message: { content: '古い版の依頼' } }),
    ].join('\n')
    expect(scanTouches(chunk)).toEqual([
      { kind: 'prompt', id: '1' },
      { kind: 'prompt', id: '5' },
    ])
  })
})
