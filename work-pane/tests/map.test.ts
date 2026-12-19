// 地図の純粋な関数のテスト。名前の R 番号は .scratch/work-pane/spec.md を指す。値はすべて架空のもの。
import { describe, expect, test } from 'claude-code/testing'

import { addTouch, assignSlots, drawMap, GLOW_MS, isHumanAsk, liveOf, MAX_MAP_AGENTS, MAX_MAP_FILES, touchOf, TRUNK_GAP } from '../hooks/map'
import { dotAt, liveDotAt } from '../hooks/glow'
import { isDotAt } from '../hooks/trunk'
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

/** 同じ線の部品を行の順につなげた文字（斜めの部分は別の行にある） */
const edgeText = (rows: Part[][], key: string) =>
  edges(rows)
    .filter(p => p.key === key || p.key.startsWith(`${key}~`))
    .map(p => p.text)
    .join('')
const edgeKeys = (rows: Part[][]) => [...new Set(edges(rows).map(e => e.key.split('~')[0]))]
/** 文字の図で、その文字列が何行目・何桁目にあるか（全角は 2 桁） */
function where(rows: string[], text: string): { row: number; col: number } {
  const row = rows.findIndex(r => r.includes(text))
  const line = rows[row] ?? ''
  return { row, col: cellsOf(line.slice(0, line.indexOf(text))) }
}

describe('地図の並べ方', () => {
  const main = MAIN_NODE([touch('/r/.scratch/spec.md'), touch('/r/hooks/model.ts'), touch('/r/hooks/register.tsx', 'write')])
  const explore = node('a1', 'Explore 調査', [touch('/r/hooks/herdr.ts', 'write'), touch('/r/types/index.d.ts')])
  const peer = node('peer:s', 'セッション 下調べ役', [touch('/r/README.md')], { kind: 'text', text: '◆', color: 'permission' })
  const done = { ...node('a2', 'Plan 設計', [], { kind: 'text', text: '✓', color: 'success' }), isDim: true }

  test('R68・R80・R81: main を中央に、エージェントを斜め上下に置き、ファイルを各ノードの外側に扇の形で並べる', () => {
    expect(textOf(drawMap(main, [explore, peer, done], 86, T))).toEqual([
      '                                                             ╱────○ index.d.ts',
      '                              ✓ Plan 設計     ⠋ Explore 調査 ━━━━━○ herdr.ts',
      '                                        │     │',
      '                                         ╲   ╱',
      '                    register.tsx ○━━━━╲   ╲ ╱',
      '                         spec.md ○───── ● main ───○ model.ts',
      '                                          ╱',
      '                                         ╱',
      '                                        │',
      '     README.md ○─── ◆ セッション 下調べ役',
    ])
  })

  test('R80: エージェントがいなければ、main とそのファイルだけを出す。ファイルは左右に交互に分け、上下に広げる', () => {
    expect(textOf(drawMap(main, [], 86, T))).toEqual([
      '                    register.tsx ○━━━━╲',
      '                         spec.md ○───── ● main ───○ model.ts',
    ])
    const many = MAIN_NODE(Array.from({ length: 12 }, (_, i) => touch(`/r/file-${i}.ts`)))
    expect(textOf(drawMap(many, [], 86, T))).toEqual([
      '                  file-10.ts ○──────╲            ╱──────○ file-11.ts',
      '                   file-6.ts ○─────╲ ╲          ╱ ╱─────○ file-7.ts',
      '                   file-2.ts ○────╲ ╲ ╲        ╱ ╱ ╱────○ file-3.ts',
      '                   file-0.ts ○───────── ● main ─────────○ file-1.ts',
      '                   file-4.ts ○──────╱ ╱        ╲ ╲──────○ file-5.ts',
      '                   file-8.ts ○───────╱          ╲───────○ file-9.ts',
    ])
  })

  test('R68・R81: 6 か所の置き場は、右上・左下・左上・右下・真上・真下の順。真上・真下は斜めの段の外に積む', () => {
    const kids = Array.from({ length: 6 }, (_, i) => node(`a${i}`, `A${i}`, []))
    const rows = textOf(drawMap(MAIN_NODE([]), kids, 60, T))
    const m = where(rows, '● main')
    const at = (i: number) => {
      const w = where(rows, `⠋ A${i}`)
      return [Math.sign(w.row - m.row), Math.sign(w.col - (m.col + 3))]
    }
    expect([0, 1, 2, 3, 4, 5].map(at)).toEqual([
      [-1, 1],
      [1, -1],
      [-1, -1],
      [1, 1],
      [-1, 0],
      [1, 0],
    ])
    expect(rows.slice(4, 9)).toEqual(['                            ╲ │ ╱', '                             ╲│╱', '                           ● main', '                             ╱│╲', '                            ╱ │ ╲'])
  })

  test('R69: 書いた線は diffAdded で横を ━、読んだだけの線は subtle で横を ─、斜めは ╱╲ で同じ色。main とエージェントの線は subtle', () => {
    const rows = drawMap(main, [explore], 86, T)
    expect(edgeText(rows, 'edge:main:/r/hooks/register.tsx')).toBe('○━━━━╲')
    expect(edges(rows).filter(e => e.key === 'edge:main:/r/hooks/register.tsx').every(e => e.color === 'diffAdded')).toBe(true)
    expect(edgeText(rows, 'edge:main:/r/hooks/model.ts')).toBe('───○')
    expect(edges(rows).find(e => e.key === 'edge:main:/r/hooks/model.ts')?.color).toBe('subtle')
    expect(edgeText(rows, 'edge:a1:/r/types/index.d.ts')).toBe('╱────○')
    // 終わったエージェントへの線は subtle の文字（動いているものへの線は R104 の幹）
    const still = drawMap(main, [done], 86, T)
    const spokes = still.flat().filter(p => p.kind === 'text' && /[╱╲│]/.test(p.text))
    expect(spokes.length).toBeGreaterThan(0)
    expect(spokes.every(p => p.kind === 'text' && p.color === 'subtle')).toBe(true)
  })

  test('R70: エージェントは印と件名、動いているものはスピナー、終わったものは薄く出す', () => {
    const rows = drawMap(main, [explore, done], 86, T).flat()
    expect(rows).toContainEqual({ kind: 'spin', key: 'map-spin:a1' })
    expect(rows).toContainEqual({ kind: 'text', text: '✓', color: 'success' })
    expect(rows.some(p => p.kind === 'text' && p.text.startsWith('Plan 設計') && p.isDim === true)).toBe(true)
  })

  test('R70: 同じ名前のファイルが 2 つ以上あれば、親フォルダを付ける', () => {
    const a = MAIN_NODE([touch('/r/hooks/index.ts'), touch('/r/types/index.ts'), touch('/r/README.md')])
    const shown = textOf(drawMap(a, [], 86, T)).join('\n')
    expect(shown).toContain('hooks/index.ts')
    expect(shown).toContain('types/index.ts')
    expect(shown).toContain(' README.md')
  })

  test('R71: ノードが 1 つなら、ファイルは新しい順に 12 個、エージェントは 6 体まで出し、残りを数でまとめる', () => {
    const files = Array.from({ length: MAX_MAP_FILES + 2 }, (_, i) => touch(`/r/f${String(i).padStart(2, '0')}.ts`, 'read', T - 100_000 + i))
    const kids = Array.from({ length: MAX_MAP_AGENTS + 1 }, (_, i) => node(`a${i}`, `A${i}`, []))
    const rows = drawMap(MAIN_NODE(files), kids, 86, T)
    const shown = textOf(rows)
    expect(edgeKeys(rows)).toHaveLength(MAX_MAP_FILES)
    expect(shown.join('\n')).not.toContain('f00.ts') // いちばん古い 2 つは出ない
    expect(shown.join('\n')).not.toContain('f01.ts')
    expect(shown.join('\n')).not.toContain(' A6')
    expect(shown.at(-1)).toBe('… 他 2 ファイル・1 体')
  })

  test('R71: ファイルは各ノードから新しい順に 1 個ずつ巡回して選び、忙しいノードがほかの扇を押し出さない', () => {
    // a0 が新しいファイルを 20 個、a1 が古いファイルを 3 個、a2 が 2 個、main が 1 個触った（デモで見た形）
    const busy = Array.from({ length: 20 }, (_, i) => touch(`/r/busy${String(i).padStart(2, '0')}.ts`, 'read', T - 1000 + i))
    const kids = [
      node('a0', 'A0', busy),
      node('a1', 'A1', [touch('/r/x1.ts', 'read', T - 9000), touch('/r/x2.ts', 'read', T - 8000), touch('/r/x3.ts', 'read', T - 7000)]),
      node('a2', 'A2', [touch('/r/y1.ts', 'read', T - 9500), touch('/r/y2.ts', 'read', T - 6000)]),
    ]
    const rows = drawMap(MAIN_NODE([touch('/r/m.ts', 'read', T - 20_000)]), kids, 86, T, new Map())
    const count = (id: string) => edgeKeys(rows).filter(k => (k ?? '').startsWith(`edge:${id}:`)).length
    // 1 巡目で 4、2 巡目で 3（main は 1 個しかない）、3 巡目で 2（a2 は 2 個）、残り 3 は a0 だけ
    expect([count('main'), count('a0'), count('a1'), count('a2')]).toEqual([1, 6, 3, 2])
    expect(edgeKeys(rows)).toHaveLength(MAX_MAP_FILES)
    expect(textOf(rows).join('\n')).toContain('busy19.ts') // a0 は新しい方から出す
    expect(textOf(rows).join('\n')).not.toContain('busy13.ts')
    expect(textOf(rows).at(-1)).toBe('… 他 14 ファイル')
  })

  test('R71: 1 巡で全部は取れないときは、時刻の新しいものから取る', () => {
    const kids = Array.from({ length: 6 }, (_, i) => node(`a${i}`, `A${i}`, [touch(`/r/k${i}a.ts`, 'read', T - 100 + i), touch(`/r/k${i}b.ts`, 'read', T - 200 + i), touch(`/r/k${i}c.ts`, 'read', T - 300 + i)]))
    const rows = drawMap(MAIN_NODE([touch('/r/m.ts', 'read', T - 50)]), kids, 86, T, new Map())
    // 1 巡目 7 個、2 巡目は 6 個のうち 5 個まで。2 巡目でいちばん古い a0 の 2 個目（k0b.ts）が落ちる
    expect(edgeKeys(rows)).toHaveLength(MAX_MAP_FILES)
    expect(textOf(rows).join('\n')).not.toContain('k0b.ts')
    expect(textOf(rows).join('\n')).toContain('k1b.ts')
  })

  test('R72: 記録から 1 秒以内だけ光らせる対象にし、時刻 0 は光らせない', () => {
    const a = MAIN_NODE([touch('/r/new.ts', 'write', T - (GLOW_MS - 1)), touch('/r/old.ts', 'read', T - GLOW_MS), touch('/r/zero.ts', 'read', 0)])
    const fresh = Object.fromEntries(edges(drawMap(a, [], 86, T)).map(e => [e.key, e.isFresh]))
    expect(fresh).toEqual({ 'edge:main:/r/new.ts': true, 'edge:main:/r/old.ts': false, 'edge:main:/r/zero.ts': false })
  })

  test('R73: 出すファイルが無ければ、ノードの下に断り書きを出す', () => {
    expect(textOf(drawMap(MAIN_NODE([]), [node('a1', 'Explore 調査', [])], 86, T))).toEqual([
      '                                              ⠋ Explore 調査',
      '                                              │',
      '                                             ╱',
      '                                            ╱',
      '                                        ● main',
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
    // エージェント 6 体とファイル 12 個でも、どの行も幅を超えない
    const kids = Array.from({ length: 6 }, (_, i) => node(`a${i}`, `Explore とても長い調査の説明 ${i}`, [touch(`/r/x${i}-long-name.ts`), touch(`/r/y${i}.ts`, 'write')]))
    for (const width of [50, 60, 86]) {
      const rows = textOf(drawMap(main, kids, width, T))
      expect(rows.every(r => cellsOf(r) <= width)).toBe(true)
    }
    // 全角の途中で切った件名でも、線との間は 1 桁（どの幅でも）
    // 6 か所すべてで、ファイルを左右（真上・真下は両側）に置く
    const wide = Array.from({ length: 6 }, (_, i) => node(`a${i}`, '調査調査調査調査調査調査調査調査', [touch(`/r/x${i}.ts`), touch(`/r/y${i}.ts`)]))
    for (let width = 50; width <= 70; width += 1) expect(textOf(drawMap(MAIN_NODE([]), wide, width, T)).filter(r => /… {2,}[─━]/.test(r))).toEqual([])
  })

  test('R72: 線と印の部品の key は、地図全体で重ならない（画面は同じ key の Client を 2 度描けない）', () => {
    // main の左右に 5 つずつ置くと、上下 2 段目の斜めが 2 行にまたがる
    const many = MAIN_NODE(Array.from({ length: 10 }, (_, i) => touch(`/r/m${i}.ts`)))
    const kids = [node('a0', 'A0', [touch('/r/x.ts'), touch('/r/y.ts', 'write')]), node('a1', 'A1', [])]
    const keys = drawMap(many, kids, 86, T, new Map())
      .flat()
      .flatMap(p => (p.kind === 'text' ? [] : [p.key]))
    expect(keys.some(k => k.includes('~'))).toBe(true)
    expect(keys.filter(k => k.startsWith('trunk:')).length).toBeGreaterThan(0) // R104 の幹も含めて
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('R103: ファイルへの線の各升目に、ノードの側を 0 とする番号を 1 つずつ振り、○ が最後。書いたら out、読んだら in', () => {
    const rows = drawMap(MAIN_NODE(Array.from({ length: 10 }, (_, i) => touch(`/r/m${i}.ts`, i % 2 === 0 ? 'write' : 'read'))), [explore], 86, T, new Map())
    const byLine = new Map<string, { ch: string; idx: number; length: number; flow: string }[]>()
    for (const e of edges(rows)) {
      const base = e.key.split('~')[0] as string
      const cells = byLine.get(base) ?? []
      Array.from(e.text).forEach((ch, i) => cells.push({ ch, idx: e.idx[i] as number, length: e.length, flow: e.flow }))
      byLine.set(base, cells)
    }
    expect(byLine.size).toBe(12)
    for (const [key, cells] of byLine) {
      const length = cells[0]?.length as number
      expect(cells.every(c => c.length === length)).toBe(true)
      expect(cells.map(c => c.idx).sort((a, b) => a - b)).toEqual(Array.from({ length }, (_, i) => i))
      expect(cells.find(c => c.idx === length - 1)?.ch).toBe('○')
      expect(cells.every(c => c.flow === (/[━]/.test(cells.map(x => x.ch).join('')) ? 'out' : 'in'))).toBe(true)
      expect(key.startsWith('edge:')).toBe(true)
    }
    // 狭いときの形（R74）は、ファイル側が 1、ノード側が 0 の 2 マス
    expect(edges(drawMap(main, [], 49, T)).map(e => [e.idx, e.length])).toEqual([
      [[1, 0], 2],
      [[1, 0], 2],
      [[1, 0], 2],
    ])
  })

  test('R103: 点は GLOW_MS の間に、書いたらノードから ○ へ、読んだら ○ からノードへ 1 回進む', () => {
    const ticks = Array.from({ length: GLOW_MS / 50 }, (_, t) => t)
    expect(ticks.map(t => dotAt(t, 4, 'out'))).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3])
    expect(dotAt(0, 4, 'in')).toBe(3)
    expect(dotAt(19, 4, 'in')).toBe(0)
    expect(dotAt(25, 4, 'out')).toBe(3) // 時間を過ぎても線の外に出ない
  })

  test('R104: 動いているノードへの線だけを、main の側を 0 とする番号付きの 1 マスずつの幹にする', () => {
    const rows = drawMap(main, [explore, done], 86, T, new Map())
    const trunks = rows.flat().filter((p): p is Extract<Part, { kind: 'trunk' }> => p.kind === 'trunk')
    expect(trunks.length).toBeGreaterThan(0)
    expect(trunks.every(p => p.key === `trunk:a1~${p.idx}` && p.text.length === 1)).toBe(true)
    expect(trunks.map(p => p.idx).sort((a, b) => a - b)).toEqual(Array.from({ length: trunks.length }, (_, i) => i))
    expect(trunks.some(p => p.key.startsWith('trunk:a2'))).toBe(false)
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

  test('R106・R107: 流し続ける線の升目だけが isLive になり、別のファイルに触ると移る', () => {
    const before = [touch('/r/a.ts', 'read', T - 3000), touch('/r/b.ts', 'read', T - 2000)]
    const liveKeys = (rows: Part[][]) => [...new Set(edges(rows).filter(e => e.isLive).map(e => e.key.split('~')[0]))]
    let rows = drawMap(MAIN_NODE([]), [node('a1', 'A1', before)], 86, T)
    expect(liveKeys(rows)).toEqual(['edge:a1:/r/b.ts'])
    expect(edges(rows).filter(e => e.key.startsWith('edge:a1:/r/a.ts')).every(e => !e.isLive)).toBe(true)
    rows = drawMap(MAIN_NODE([]), [node('a1', 'A1', addTouch(before, touch('/r/a.ts', 'read', T - 500)))], 86, T)
    expect(liveKeys(rows)).toEqual(['edge:a1:/r/a.ts'])
    // 止まったら、どの線も流し続けない
    rows = drawMap(MAIN_NODE([]), [node('a1', 'A1', before, { kind: 'text', text: '✓', color: 'success' })], 86, T)
    expect(liveKeys(rows)).toEqual([])
    // 狭い形（R74）でも同じ
    rows = drawMap(MAIN_NODE([]), [node('a1', 'A1', before)], 40, T)
    expect(liveKeys(rows)).toEqual(['edge:a1:/r/b.ts'])
  })

  test('R106: 流し続ける点は 4 マスおき。書いた線はノードから ○ へ、読んだ線は ○ からノードへ、コマごとに 1 マス進む', () => {
    const cells = [0, 1, 2, 3, 4, 5, 6]
    expect(cells.filter(i => liveDotAt(i, 7, 'out', 0))).toEqual([0, 4])
    expect(cells.filter(i => liveDotAt(i, 7, 'out', 1))).toEqual([1, 5])
    // 読んだ線は ○（番号 6）の側から数える
    expect(cells.filter(i => liveDotAt(i, 7, 'in', 0))).toEqual([2, 6])
    expect(cells.filter(i => liveDotAt(i, 7, 'in', 1))).toEqual([1, 5])
  })

  test('R104: 点は 4 マスおきに置き、コマが進むと main からノードへ 1 マス進む', () => {
    expect(TRUNK_GAP).toBe(4)
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].filter(i => isDotAt(i, 0))).toEqual([0, 4, 8])
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].filter(i => isDotAt(i, 1))).toEqual([1, 5])
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].filter(i => isDotAt(i, 7))).toEqual([3, 7])
  })

  test('R79: 置き場は前に当てたものを保ち、新しいエージェントには空いている一番若い番号を当てる', () => {
    expect([...assignSlots(new Map(), ['a', 'b', 'c'])]).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2],
    ])
    // a が消え、b・c は前の置き場のまま、新しい d は空いた 0 に入る
    expect([...assignSlots(new Map([['a', 0], ['b', 1], ['c', 2]]), ['c', 'd', 'b'])].sort()).toEqual([
      ['b', 1],
      ['c', 2],
      ['d', 0],
    ])
  })

  test('R79: 木の並び（R51）が入れ替わっても、置き場を渡せば地図は動かない', () => {
    const first = assignSlots(new Map(), [explore.id, done.id])
    const before = textOf(drawMap(main, [explore, done], 86, T, first))
    // 返事待ちのサブセッションが現れて先頭に来ても、前からいる 2 体の置き場は変わらない
    const slots = assignSlots(first, [peer.id, explore.id, done.id])
    const after = textOf(drawMap(main, [peer, explore, done], 86, T, slots))
    const side = (rows: string[], text: string) => {
      const m = where(rows, '● main')
      const w = where(rows, text)
      return [Math.sign(w.row - m.row), Math.sign(w.col - (m.col + 3))]
    }
    expect(side(after, 'Explore 調査')).toEqual(side(before, 'Explore 調査'))
    expect(side(after, 'Plan 設計')).toEqual(side(before, 'Plan 設計'))
    expect(side(after, 'セッション')).toEqual([-1, -1]) // 空いていた 2（左上）に入る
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
