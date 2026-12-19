// 地図の純粋な関数のテスト。名前の R 番号は .scratch/work-pane/spec.md を指す。値はすべて架空のもの。
import { describe, expect, test } from 'claude-code/testing'

import { addTouch, assignSlots, drawList, GLOW_MS, isHumanAsk, liveOf, MAX_MAP_AGENTS, MAX_MAP_FILES, touchOf } from '../hooks/map'
import type { MapNode } from '../hooks/map'
import { cellsOf } from '../hooks/model'
import { hitAt, inspector, legend, neighbors, paint, STILL_AGENT_COLOR, stepFrom } from '../hooks/raster'
import type { Painted, View } from '../hooks/raster'
import { buildScene, tagLetter } from '../hooks/scene'
import type { Scene, SceneNode } from '../hooks/scene'
import { scanTouches } from '../hooks/transcript'
import type { Touch } from '../types'

const T = 1_000_000
const touch = (path: string, kind: Touch['kind'] = 'read', at = T - 5000): Touch => ({ path, kind, at })
const node = (id: string, label: string, touches: Touch[], mark: MapNode['mark'] = { kind: 'spin' }): MapNode => ({ id, mark, label, touches })
const MAIN_NODE = (touches: Touch[]) => node('main', 'main', touches, { kind: 'text', text: '●', color: 'claude' })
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

/** 描いた図の行を文字に戻す */
const textOfPaint = (p: Painted) => p.rows.map(r => r.map(x => x.text).join(''))
const view = (over: Partial<View> = {}): View => ({ focus: null, frame: 0, flashes: {}, isMotionReduced: false, ...over })
/** 描いた図で、その色の桁の数 */
const cellsIn = (p: Painted, color: string) => p.rows.flat().filter(r => r.color === color && /[\u2801-\u28ff]/.test(r.text)).reduce((n, r) => n + [...r.text].length, 0)

describe('地図の場面', () => {
  const main = MAIN_NODE([touch('/r/.scratch/spec.md'), touch('/r/hooks/model.ts'), touch('/r/hooks/register.tsx', 'write')])
  const explore = { ...node('a1', 'Explore 調査', [touch('/r/hooks/herdr.ts', 'write'), touch('/r/types/index.d.ts')]), kind: 'agent' as const, type: 'Explore' }
  const peer = { ...node('peer:s', 'セッション 下調べ役', [touch('/r/README.md')], { kind: 'text', text: '◆', color: 'permission' }), kind: 'session' as const, word: '返事待ち' }
  const done = { ...node('a2', 'Plan 設計', [], { kind: 'text', text: '✓', color: 'success' }), isDim: true, kind: 'agent' as const, type: 'Plan' }
  const scene = (m: MapNode, others: MapNode[], width = 60, slots = new Map<string, number>()) =>
    buildScene(m, others, width, T, assignSlots(slots, others.slice(0, MAX_MAP_AGENTS).map(n => n.id)), null, 0)
  const at = (sc: Scene, id: string) => sc.nodes.find(n => n.id === id) as SceneNode

  test('R68・R80・R81: main を中央に、置き場 0〜5 を右上・左下・左上・右下・真上・真下に置き、ファイルを外側に並べる', () => {
    const kids = Array.from({ length: 6 }, (_, i) => ({ ...node(`a${i}`, `A${i}`, [touch(`/r/k${i}.ts`)]), kind: 'agent' as const, type: 'A' }))
    const sc = scene(MAIN_NODE([touch('/r/m1.ts'), touch('/r/m2.ts')]), kids)
    const m = at(sc, 'main')
    const rel = (id: string) => ({ h: Math.sign(at(sc, id).col - m.col), v: Math.sign(at(sc, id).row - m.row) })
    expect(['a0', 'a1', 'a2', 'a3', 'a4', 'a5'].map(rel)).toEqual([
      { h: 1, v: -1 },
      { h: -1, v: 1 },
      { h: -1, v: -1 },
      { h: 1, v: 1 },
      { h: 0, v: -1 },
      { h: 0, v: 1 },
    ])
    // 真上・真下は斜めの置き場より外（R81）
    expect(at(sc, 'a4').row).toBeLessThan(at(sc, 'a0').row - 2)
    expect(at(sc, 'a5').row).toBeGreaterThan(at(sc, 'a3').row + 2)
    // ファイルは外側（R80）: 右上のエージェントのファイルはさらに右、main のファイルは左右に交互
    expect(at(sc, 'f:a0:/r/k0.ts').col).toBeGreaterThan(at(sc, 'a0').col)
    expect(at(sc, 'f:a1:/r/k1.ts').col).toBeLessThan(at(sc, 'a1').col)
    expect(Math.sign(at(sc, 'f:main:/r/m1.ts').col - m.col)).toBe(-1)
    expect(Math.sign(at(sc, 'f:main:/r/m2.ts').col - m.col)).toBe(1)
    // どの円も欄の中にあり、行は 0 から始まる
    expect(sc.nodes.every(n => n.col >= 1 && n.col <= 58 && n.row >= 0 && n.row < sc.rows)).toBe(true)
  })

  test('R69・R113: 種類と、円の大きさ。止まったものは小さく dim、いま扱っているファイルは大きく', () => {
    const sc = scene({ ...main, isRunning: true }, [explore, peer, done])
    expect(sc.nodes.filter(n => n.kind !== 'file').map(n => [n.id, n.kind, n.radius, n.isDim])).toEqual([
      ['main', 'main', 3.2, false],
      ['a1', 'agent', 2.2, false],
      ['peer:s', 'session', 2.2, false],
      ['a2', 'agent', 1.6, true],
    ])
    // main がいま扱っているのは時刻がいちばん新しい（同じなら後ろの）register.tsx
    expect(at(sc, 'f:main:/r/hooks/register.tsx').radius).toBe(1.6)
    expect(at(sc, 'f:main:/r/hooks/model.ts').radius).toBe(1)
  })

  test('R70: タグは main・S と番号・種類の頭文字と番号・ファイル名。同じ名前のファイルには親フォルダを付ける', () => {
    const custom = { ...node('a3', 'my:ct-researcher 調査', []), kind: 'agent' as const, type: 'my:ct-researcher' }
    const plan2 = { ...node('a4', 'Plan 2', []), kind: 'agent' as const, type: 'Plan' }
    const sc = scene(MAIN_NODE([touch('/r/a/index.ts'), touch('/r/b/index.ts'), touch('/r/c.ts')]), [explore, peer, done, custom, plan2])
    expect(sc.nodes.filter(n => n.kind !== 'file').map(n => n.tag)).toEqual(['main', 'E1', 'S1', 'P1', 'C1', 'P2'])
    expect(sc.nodes.filter(n => n.id.startsWith('f:main:')).map(n => n.tag)).toEqual(['a/index.ts', 'b/index.ts', 'c.ts'])
    expect(tagLetter('general-purpose')).toBe('G')
    expect(tagLetter('my:123')).toBe('A')
  })

  test('R71: ノードが 1 つなら、ファイルは新しい順に 12 個、エージェントは 6 体まで出し、残りを数でまとめる', () => {
    const files = Array.from({ length: MAX_MAP_FILES + 2 }, (_, i) => touch(`/r/f${String(i).padStart(2, '0')}.ts`, 'read', T - 100_000 + i))
    const kids = Array.from({ length: MAX_MAP_AGENTS + 1 }, (_, i) => node(`a${i}`, `A${i}`, []))
    const sc = scene(MAIN_NODE(files), kids)
    expect(sc.nodes.filter(n => n.kind === 'file')).toHaveLength(MAX_MAP_FILES)
    expect(sc.nodes.some(n => n.tag === 'f00.ts' || n.tag === 'f01.ts')).toBe(false) // いちばん古い 2 つは出ない
    expect(sc.nodes.some(n => n.id === 'a6')).toBe(false)
    expect(sc.notes).toEqual(['… 他 2 ファイル・1 体'])
  })

  test('R71: ファイルは各ノードから新しい順に 1 個ずつ巡回して選び、忙しいノードがほかの並びを押し出さない', () => {
    const busy = Array.from({ length: 20 }, (_, i) => touch(`/r/busy${String(i).padStart(2, '0')}.ts`, 'read', T - 1000 + i))
    const kids = [
      node('a0', 'A0', busy),
      node('a1', 'A1', [touch('/r/x1.ts', 'read', T - 9000), touch('/r/x2.ts', 'read', T - 8000), touch('/r/x3.ts', 'read', T - 7000)]),
      node('a2', 'A2', [touch('/r/y1.ts', 'read', T - 9500), touch('/r/y2.ts', 'read', T - 6000)]),
    ]
    const sc = scene(MAIN_NODE([touch('/r/m.ts', 'read', T - 20_000)]), kids)
    const count = (id: string) => sc.nodes.filter(n => n.id.startsWith(`f:${id}:`)).length
    // 1 巡目で 4、2 巡目で 3（main は 1 個しかない）、3 巡目で 2（a2 は 2 個）、残り 3 は a0 だけ
    expect([count('main'), count('a0'), count('a1'), count('a2')]).toEqual([1, 6, 3, 2])
    expect(sc.nodes.some(n => n.tag === 'busy19.ts')).toBe(true)
    expect(sc.nodes.some(n => n.tag === 'busy13.ts')).toBe(false)
    expect(sc.notes).toEqual(['… 他 14 ファイル'])
  })

  test('R71: 1 巡で全部は取れないときは、時刻の新しいものから取る', () => {
    const kids = Array.from({ length: 6 }, (_, i) => node(`a${i}`, `A${i}`, [touch(`/r/k${i}a.ts`, 'read', T - 100 + i), touch(`/r/k${i}b.ts`, 'read', T - 200 + i), touch(`/r/k${i}c.ts`, 'read', T - 300 + i)]))
    const sc = scene(MAIN_NODE([touch('/r/m.ts', 'read', T - 50)]), kids)
    expect(sc.nodes.filter(n => n.kind === 'file')).toHaveLength(MAX_MAP_FILES)
    expect(sc.nodes.some(n => n.tag === 'k0b.ts')).toBe(false)
    expect(sc.nodes.some(n => n.tag === 'k1b.ts')).toBe(true)
  })

  test('R72・R73: 記録から 1 秒以内だけ光らせる対象にし、時刻 0 は光らせない。ファイルが無ければ断り書き', () => {
    const sc = scene(MAIN_NODE([touch('/r/new.ts', 'write', T - (GLOW_MS - 1)), touch('/r/old.ts', 'read', T - GLOW_MS), touch('/r/zero.ts', 'read', 0)]), [])
    expect(Object.fromEntries(sc.edges.map(e => [e.id, e.isFresh]))).toEqual({ 'e:main:/r/new.ts': true, 'e:main:/r/old.ts': false, 'e:main:/r/zero.ts': false })
    expect(scene(MAIN_NODE([]), [node('a1', 'A1', [])]).notes).toEqual(['このターンに触ったファイルはまだありません'])
  })

  test('R104・R106: 動いているエージェントへの線だけ流し続け、いま扱っているファイルの線は isLive。読んだら in、書いたら out', () => {
    const sc = scene({ ...main, isRunning: true }, [explore, done])
    expect(sc.edges.filter(e => e.kind === 'trunk').map(e => [e.to, e.isFlowing])).toEqual([
      ['a1', true],
      ['a2', false],
    ])
    expect(sc.edges.filter(e => e.isLive).map(e => e.id)).toEqual(['e:main:/r/hooks/register.tsx', 'e:a1:/r/types/index.d.ts'])
    expect(sc.edges.find(e => e.id === 'e:a1:/r/hooks/herdr.ts')?.flow).toBe('out')
    expect(sc.edges.find(e => e.id === 'e:a1:/r/types/index.d.ts')?.flow).toBe('in')
  })

  test('R115: インスペクタの文。ファイルは根からの相対パスと差分の行数、ほかは Write と Read に分けた触ったファイル', () => {
    const diff = { root: '/r', files: [{ path: 'hooks/herdr.ts', added: 14, removed: 21, isUntracked: false, isBinary: false }] }
    const sc = buildScene(MAIN_NODE([]), [{ ...explore, word: '稼働中', detail: 'Read index.d.ts' }], 60, T, new Map([['a1', 0]]), diff, 0)
    expect(at(sc, 'a1')).toMatchObject({ title: 'Explore 調査', word: '稼働中', info: 'Write herdr.ts · Read index.d.ts', detail: 'Read index.d.ts' })
    expect(at(sc, 'f:a1:/r/hooks/herdr.ts')).toMatchObject({ phase: { label: '編集済' }, title: 'E1 が編集', word: 'Write', info: 'hooks/herdr.ts', detail: 'Write · E1 · +14 −21' }) // R128
    expect(at(sc, 'f:a1:/r/types/index.d.ts')).toMatchObject({ info: 'types/index.d.ts', detail: 'Read · E1' })
    expect(at(sc, 'main').info).toBe('ファイルはまだありません')
  })

  test('R106: 動いているノードの、時刻がいちばん新しいファイルを流し続ける線にする。時刻 0 は除き、同じ時刻なら記録の後ろのもの', () => {
    const files = [touch('/r/a.ts', 'read', T - 300), touch('/r/b.ts', 'write', T - 100), touch('/r/c.ts', 'read', T - 200)]
    expect(liveOf(node('a1', 'A1', files))).toBe('/r/b.ts')
    expect(liveOf(node('a1', 'A1', files, { kind: 'text', text: '✓', color: 'success' }))).toBeNull() // 止まっている
    expect(liveOf(node('a1', 'A1', [touch('/r/a.ts', 'read', 0)]))).toBeNull()
    expect(liveOf(node('a1', 'A1', [touch('/r/a.ts', 'read', T), touch('/r/b.ts', 'read', T)]))).toBe('/r/b.ts')
    // main は印が動かないので、ターンの途中かどうか（isRunning）で決める
    expect(liveOf(MAIN_NODE(files))).toBeNull()
    expect(liveOf({ ...MAIN_NODE(files), isRunning: true })).toBe('/r/b.ts')
    expect(liveOf({ ...node('a1', 'A1', files), isRunning: false })).toBeNull()
  })

  test('R106・R111: 今回動き出した時刻（since）より前の記録は数えず、動き出してから触っていなければどの線も流し続けない', () => {
    const files = [touch('/r/a.ts', 'read', T - 300), touch('/r/b.ts', 'write', T - 100)]
    expect(liveOf({ ...node('a1', 'A1', files), since: T - 200 })).toBe('/r/b.ts')
    expect(liveOf({ ...node('a1', 'A1', files), since: T - 50 })).toBeNull()
    expect(liveOf({ ...MAIN_NODE(files), isRunning: true, since: T - 100 })).toBe('/r/b.ts') // 動き出した時刻ちょうどは含む
  })

  test('R79: 置き場は前に当てたものを保ち、新しいエージェントには空いている一番若い番号を当てる', () => {
    expect([...assignSlots(new Map(), ['a', 'b', 'c'])]).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2],
    ])
    expect([...assignSlots(new Map([['a', 0], ['b', 1], ['c', 2]]), ['c', 'd', 'b'])].sort()).toEqual([
      ['b', 1],
      ['c', 2],
      ['d', 0],
    ])
  })

  test('R79: 木の並び（R51）が入れ替わっても、置き場を渡せば地図は動かない', () => {
    const first = assignSlots(new Map(), ['a1', 'a2'])
    const before = scene(main, [explore, done], 60, first)
    const after = scene(main, [peer, explore, done], 60, first)
    expect(at(after, 'a1')).toMatchObject({ col: at(before, 'a1').col })
    expect(at(after, 'a2')).toMatchObject({ col: at(before, 'a2').col })
  })

  test('R74: Client の無い画面では、ファイルごとに 1 行で出す', () => {
    const rows = drawList(main, [explore], 49).map(r => r.map(p => (p.kind === 'spin' ? '⠋' : p.text)).join(''))
    expect(rows).toEqual([
      'spec.md      ── ● main',
      'model.ts     ── ● main',
      'register.tsx ━━ ● main',
      'herdr.ts     ━━ ⠋ Explore 調査',
      'index.d.ts   ── ⠋ Explore 調査',
    ])
  })
})

describe('地図の点字', () => {
  const main = { ...MAIN_NODE([touch('/r/model.ts'), touch('/r/register.tsx', 'write')]), isRunning: true }
  const explore = { ...node('a1', 'Explore 調査', [touch('/r/herdr.ts', 'write', T - 100), touch('/r/index.d.ts', 'read', T - 50)]), kind: 'agent' as const, type: 'Explore' }
  const sc = buildScene(main, [explore], 50, T, new Map([['a1', 0]]), null, 0)

  test('R68・R69・R113: 点字で描き、どの行も欄の幅。円は種類の色、書いた線は warning、読んだ線は inactive', () => {
    const p = paint(sc, 50, view())
    const rows = textOfPaint(p)
    expect(rows).toHaveLength(sc.rows)
    expect(rows.every(r => cellsOf(r) === 50)).toBe(true)
    expect(rows.join('')).toMatch(/[\u2801-\u28ff]/)
    expect(cellsIn(p, 'claude')).toBeGreaterThan(cellsIn(p, 'merged')) // main の円は Agent より大きい
    expect(cellsIn(p, 'merged')).toBeGreaterThan(0)
    expect(cellsIn(p, 'suggestion')).toBeGreaterThan(0)
    expect(cellsIn(p, 'warning')).toBeGreaterThan(0)
    expect(cellsIn(p, 'inactive')).toBeGreaterThan(0)
  })

  test('R69・R115: 返事待ちのサブセッションは permission、失敗したサブエージェントは error で、円とタグとインスペクタの状態を塗る', () => {
    const waiting = { ...node('peer:2', 'セッション 下調べ役', [], { kind: 'text', text: '◆', color: 'permission' }), kind: 'session' as const, word: '返事待ち' }
    const failed = { ...node('a2', 'Plan 設計', [], { kind: 'text', text: '✕', color: 'error' }), kind: 'agent' as const, type: 'Plan', word: '失敗' }
    const done = { ...node('a3', 'Explore 調査', [], { kind: 'text', text: '✓', color: 'success' }), kind: 'agent' as const, type: 'Explore', word: '完了', isDim: true }
    const scene = buildScene(MAIN_NODE([]), [waiting, failed, done], 60, T, new Map([['peer:2', 0], ['a2', 1], ['a3', 2]]), null, 0)
    const p = paint(scene, 60, view())
    expect(cellsIn(p, 'permission')).toBeGreaterThan(0)
    expect(cellsIn(p, 'error')).toBeGreaterThan(0)
    expect(p.rows.flat().some(r => r.color === 'error' && r.isDim === true)).toBe(false) // 失敗は dim にしない
    // R113: 完了は灰色（dimColor）ではなく暗めの紫で、dimColor にしない
    expect(p.rows.flat().some(r => r.color === STILL_AGENT_COLOR && r.isDim !== true)).toBe(true)
    expect(p.rows.flat().some(r => r.color === 'merged')).toBe(false)
    expect(inspector(scene.nodes.find(n => n.id === 'a3')!, 60)[0]![1]).toMatchObject({ text: 'E1', color: STILL_AGENT_COLOR })
    // R118: 強調から外れたときは、完了したものも dim（灰色）
    const away = paint(scene, 60, view({ focus: 'peer:2' }))
    expect(away.rows.flat().some(r => r.color === STILL_AGENT_COLOR && r.isDim === true)).toBe(true)
    expect(scene.nodes.find(n => n.id === 'peer:2')?.radius).toBe(2.2) // 返事待ちは動いているものと同じ大きさ
    const head = inspector(scene.nodes.find(n => n.id === 'peer:2')!, 60)[0]!
    expect(head.find(r => r.text.includes('返事待ち'))?.color).toBe('permission')
    expect(head[1]).toMatchObject({ text: 'S1', color: 'permission' })
  })

  test('R70・R114: タグを円の横に出し、円とタグに重ねない。入りきらないファイルのタグは 5 桁まで縮める', () => {
    const rows = textOfPaint(paint(sc, 50, view()))
    const all = rows.join('\n')
    expect(all).toContain('main')
    expect(all).toContain('E1')
    expect(all).toContain('model.ts')
    // 狭い欄では、外側のファイルのタグを … で縮めるか出さない
    const narrow = textOfPaint(paint(buildScene(main, [explore], 30, T, new Map([['a1', 0]]), null, 0), 30, view())).join('\n')
    expect(narrow).toContain('main')
    expect(narrow).toMatch(/inde…|index\.d\.ts|regi…/)
  })

  test('R114: タグは円に重ねない。外側に入りきらなければ反対側に置く', () => {
    const file = (id: string, col: number, tag: string): SceneNode => ({ id, kind: 'file', col, row: 1, radius: 1, tag, side: 1, isDim: false, phase: null, title: tag, word: '', info: '', detail: '' })
    // a の外側（右）は 2 桁先に b の円があり、5 桁に足りないので左に置く
    const tight: Scene = { columns: 30, rows: 3, nodes: [file('a', 12, 'abcdefg'), file('b', 15, 'b')], edges: [], notes: [], frame: 0 }
    const rows = textOfPaint(paint(tight, 30, view()))
    expect(rows[1]?.[15]).toMatch(/[\u2801-\u28ff]/) // b の円が残る
    expect(rows[1]).toContain('abcdefg')
    expect(rows[1]?.indexOf('abcdefg')).toBeLessThan(12)
  })

  test('R114: ファイル名は円から左右とも 1 桁空け、エージェントのタグは円に付けて置く', () => {
    const file = (id: string, col: number, tag: string, side: -1 | 1): SceneNode => ({ id, kind: 'file', col, row: 1, radius: 1, tag, side, isDim: false, phase: null, title: tag, word: '', info: '', detail: '' })
    const agent: SceneNode = { id: 'a1', kind: 'agent', col: 20, row: 1, radius: 2.2, tag: 'E1', side: 1, isDim: false, phase: null, title: 'E1', word: '', info: '', detail: '' }
    const scene: Scene = { columns: 40, rows: 3, nodes: [file('r', 30, 'db.ts', 1), file('l', 8, 'api.ts', -1), agent], edges: [], notes: [], frame: 0 }
    const row = textOfPaint(paint(scene, 40, view()))[1] ?? ''
    expect(row).toContain('⠶ db.ts')
    expect(row).toContain('api.ts ⠶')
    expect(row).toMatch(/E1[\u2801-\u28ff]/) // 右に置いたエージェントのタグは内側（左）に、円に付けて置く
    // 右端に寄ったファイルは、空けた 1 桁のぶん名前を縮めて欄に収める
    const edge = textOfPaint(paint({ ...scene, nodes: [file('r', 32, 'register.tsx', 1)] }, 40, view()))[1] ?? ''
    expect(cellsOf(edge)).toBe(40)
    expect(edge).toMatch(/⠶ regis…$/)
  })

  test('R129: タスクはタグの真下に薄い灰色で添え、20 桁を超えれば … で切る。置き場が無ければ添えない', () => {
    const agent = (over: Partial<SceneNode>): SceneNode => ({ id: 'a1', kind: 'agent', col: 20, row: 1, radius: 2.2, tag: 'S1', side: 1, isDim: false, phase: null, title: 'S1', word: '', info: '', detail: '', ...over })
    const scene = (n: SceneNode, rows = 4, columns = 40): Scene => ({ columns, rows, nodes: [n], edges: [], notes: [], frame: 0 })
    const painted = paint(scene(agent({ task: 'README を作成中' })), 40, view())
    const rows = textOfPaint(painted)
    const tagRow = rows.findIndex(r => r.includes('S1'))
    expect(rows[tagRow + 1]?.indexOf('README を作成中')).toBe(rows[tagRow]?.indexOf('S1')) // タグの左端に揃える
    const run = painted.rows[tagRow + 1]!.find(r => r.text.includes('README'))
    expect(run).toMatchObject({ color: 'inactive', isDim: true })
    expect(painted.owner[tagRow + 1]?.[rows[tagRow]!.indexOf('S1')]).toBe('a1') // 押すとそのノードを選ぶ
    // 20 桁を超えるタスクは … で切る
    const long = textOfPaint(paint(scene(agent({ task: 'とても長いタスクの名前で二十桁を超えるもの' })), 40, view()))
    const cut = long.find(r => r.includes('…')) ?? ''
    expect(cellsOf(cut.trim())).toBeLessThanOrEqual(20) // 全角は 2 桁なので、20 桁に届かずに切れることがある
    expect(cellsOf(cut.trim())).toBeGreaterThanOrEqual(19)
    // タスクが無ければ添えない
    const none = textOfPaint(paint(scene(agent({})), 40, view()))
    expect(none.filter(r => r.trim() !== '' && !/^[\u2800-\u28ff ]*S1?[\u2800-\u28ff ]*$/.test(r))).toEqual([])
  })

  test('R129: タスクの行はファイル名のタグより後に置き、ファイル名のタグを押しのけない', () => {
    // E1 の真下の行に、ファイル db.ts のタグ（外側＝左）が来る並び。タスクを先に置くと db.ts が外側に置けなくなる
    const file: SceneNode = { id: 'f', kind: 'file', col: 24, row: 2, radius: 1, tag: 'db.ts', side: -1, isDim: false, phase: null, title: 'db.ts', word: '', info: '', detail: '' }
    const agent: SceneNode = { id: 'a1', kind: 'agent', col: 10, row: 1, radius: 2.2, tag: 'E1', side: -1, isDim: false, phase: null, title: 'E1', word: '', info: '', detail: '', task: 'README を作成中' }
    const rows = textOfPaint(paint({ columns: 40, rows: 4, nodes: [agent, file], edges: [], notes: [], frame: 0 }, 40, view()))
    expect(rows[2]).toContain('db.ts ⠶') // ファイル名は外側（左）のまま
    expect(rows[2]).not.toContain('READM') // 1 桁空けて 6 桁も置けなければ添えない
  })

  test('R114: 線の通らない場所があれば、線の上にはタグを置かない', () => {
    const at = (id: string, kind: 'main' | 'agent', col: number, tag: string, side: -1 | 0 | 1): SceneNode => ({ id, kind, col, row: 2, radius: kind === 'main' ? 3.2 : 2.2, tag, side, isDim: false, phase: null, title: tag, word: '', info: '', detail: '' })
    // main から左の a1 へ横の線。a1 の内側（右）は線が通るので、タグは下に回る
    const scene: Scene = {
      columns: 40,
      rows: 5,
      nodes: [at('main', 'main', 30, 'main', 0), at('a1', 'agent', 6, 'E1', -1)],
      edges: [{ id: 't:a1', from: 'main', to: 'a1', kind: 'trunk', at: 0, isFresh: false, isLive: false, isFlowing: false, flow: 'out' }],
      notes: [],
      frame: 0,
    }
    const rows = textOfPaint(paint(scene, 40, view()))
    expect(rows[2]).not.toContain('E1')
    expect(rows[3]).toContain('E1')
    expect(rows[2]?.slice(9, 24)).toMatch(/^[\u2800-\u28ff]+$/) // 線は途切れない
  })

  test('R118: 強調したノードにつながる線と隣のノードだけを元の色で、ほかを dim にする', () => {
    const p = paint(sc, 50, view({ focus: 'a1' }))
    const dimColors = new Set(p.rows.flat().filter(r => r.isDim === true && r.text.trim() !== '').map(r => r.color))
    const brightColors = new Set(p.rows.flat().filter(r => r.isDim !== true && r.text.trim() !== '').map(r => r.color))
    expect(brightColors.has('merged')).toBe(true) // a1 自身
    expect(dimColors.has('warning')).toBe(true) // main が書いた register.tsx への線
    expect(p.rows.flat().some(r => r.isBold === true && r.text === 'E1')).toBe(true)
    expect(neighbors(sc, 'a1')?.nodes).toEqual(new Set(['a1', 'main', 'f:a1:/r/herdr.ts', 'f:a1:/r/index.d.ts']))
  })

  test('R72・R103: 光らせている線は claude の色になり、点は経過に合わせて端から端へ進む', () => {
    const still = paint(sc, 50, view({ isMotionReduced: true }))
    const start = paint(sc, 50, view({ flashes: { 'e:a1:/r/herdr.ts': 0 }, isMotionReduced: true }))
    expect(cellsIn(start, 'claude')).toBe(cellsIn(still, 'claude')) // R105: 動きを減らす設定では光らない
    const a = paint(sc, 50, view({ flashes: { 'e:a1:/r/herdr.ts': 0 } }))
    const b = paint(sc, 50, view({ flashes: { 'e:a1:/r/herdr.ts': 0.99 } }))
    expect(cellsIn(a, 'claude')).toBeGreaterThan(cellsIn(paint(sc, 50, view()), 'claude'))
    expect(cellsIn(a, 'warning')).toBeLessThan(cellsIn(paint(sc, 50, view()), 'warning')) // 書いた線が claude の色になる
    expect(textOfPaint(a)).not.toEqual(textOfPaint(b))
  })

  test('R104・R106・R105: 流し続ける線の点は 4 桁おきで、コマごとに進む。動きを減らす設定では流さない', () => {
    const f0 = textOfPaint(paint(sc, 50, view({ frame: 0 })))
    const f1 = textOfPaint(paint(sc, 50, view({ frame: 1 })))
    const f4 = textOfPaint(paint(sc, 50, view({ frame: 4 })))
    expect(f0).not.toEqual(f1)
    expect(f0).toEqual(f4) // 4 桁おきなので 4 コマで元の形
    const still = paint(sc, 50, view({ frame: 0, isMotionReduced: true }))
    expect(textOfPaint(paint(sc, 50, view({ frame: 1, isMotionReduced: true })))).toEqual(textOfPaint(still))
  })

  test('R116: n・p は場面の並び順で巡り、方向はその向きにいちばん近いノード。選んでいなければ main から', () => {
    const ids = sc.nodes.map(n => n.id)
    expect(stepFrom(sc, null, 'next')).toBe('main')
    expect(stepFrom(sc, 'main', 'next')).toBe(ids[1])
    expect(stepFrom(sc, 'main', 'prev')).toBe(ids.at(-1))
    expect(stepFrom(sc, 'main', 'up')).toBe('a1') // a1 は右上
    expect(stepFrom(sc, 'a1', 'down')).not.toBe('a1')
    const right = stepFrom(sc, 'a1', 'right')
    expect(sc.nodes.find(n => n.id === right)?.col).toBeGreaterThan(sc.nodes.find(n => n.id === 'a1')!.col)
  })

  test('R117: 円とタグの桁はそのノード、何も無い桁は null', () => {
    const p = paint(sc, 50, view())
    const m = sc.nodes.find(n => n.id === 'main')!
    expect(hitAt(p, m.col, m.row)).toBe('main')
    const rows = textOfPaint(p)
    const r = rows.findIndex(x => x.includes('E1'))
    expect(hitAt(p, cellsOf((rows[r] ?? '').slice(0, (rows[r] ?? '').indexOf('E1'))), r)).toBe('a1')
    expect(hitAt(p, 0, 0)).toBeNull()
  })

  test('R112・R115・R75: 凡例と、インスペクタの 3 行。収まらない件名は … で切り、状態は右端', () => {
    const text = (w: number, isMotionReduced = false) => legend(w, isMotionReduced).map(r => r.text).join('')
    expect(text(61)).toBe('● main  ● Session  ● Agent  ● File  ⠤⠤ Write  ⠤⠤ Read  • Live')
    expect(text(60)).toBe('● main ● Session ● Agent ● File ⠤⠤ Write ⠤⠤ Read • Live') // 入らなければ空白を詰める
    expect(text(54)).toBe('● main  ● Session  ● Agent  ● File') // それでも入らなければ線の部分を省く
    expect(text(33)).toBe('● main ● Session ● Agent ● File')
    expect(text(20)).toBe('● main ● Session ● Agent ● File') // どれも入らなければ、いちばん短い形
    expect(text(61, true)).toBe('● main  ● Session  ● Agent  ● File  ⠤⠤ Write  ⠤⠤ Read') // R105: 点を流さないので Live を出さない
    const colors = legend(61).filter(r => r.text === '⠤⠤' || r.text === '•').map(r => r.color)
    expect(colors).toEqual(['warning', 'inactive', 'claude']) // 記号は線と同じ色
    const node = { ...sc.nodes.find(n => n.id === 'a1')!, title: 'Explore とても長い説明のサブエージェント', word: '稼働中' }
    const lines = inspector(node, 30).map(l => l.map(r => r.text).join(''))
    expect(cellsOf(lines[0] ?? '')).toBe(30)
    expect(lines[0]).toMatch(/^ {9}E1 {2}Explore .*… +稼働中$/) // フェーズが無ければタグの欄を空けて、ノード名の位置を揃える（R123）
    expect(lines[1]).toBe('Write herdr.ts · Read index.d…')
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

  test('R66: 行の時刻（timestamp）を拾い、無ければ持たない', () => {
    const at = Date.parse('2026-01-01T00:00:01.000Z')
    const chunk = [
      JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T00:00:01.000Z', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/r/a.ts' } }] } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/r/b.ts' } }] } }),
    ].join('\n')
    expect(scanTouches(chunk)).toEqual([
      { kind: 'touch', id: 't1', path: '/r/a.ts', touch: 'read', when: at },
      { kind: 'touch', id: 't2', path: '/r/b.ts', touch: 'read' },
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
