// 線が生える・縮む（R139〜R150）の純粋な関数と描き方のテスト。名前の R 番号は .scratch/work-pane/spec.md を指す。値はすべて架空のもの。
import { describe, expect, test } from 'claude-code/testing'

import { beatingOf } from '../hooks/beat'
import { diffScenes, ghostsAt, GROW_MS, growKey, growsAt, hiddenOf, NO_GROWTH, settle } from '../hooks/grow'
import type { Growth } from '../hooks/grow'
import type { MapNode } from '../hooks/map'
import { paint } from '../hooks/raster'
import type { Painted, View } from '../hooks/raster'
import { buildScene } from '../hooks/scene'
import type { Touch } from '../types'

const T = 1_000_000
const touch = (path: string, kind: Touch['kind'], at = T - 60_000): Touch => ({ path, kind, at })
const main: MapNode = { id: 'main', mark: { kind: 'text', text: '●', color: 'claude' }, label: 'main', kind: 'main', word: '入力待ち', touches: [touch('/r/a.ts', 'write')] }
// 止まっているサブエージェント。点を流し続けない（R104・R106）ので、伸ばす線と縮める線の点だけを比べられる
const agent = (touches: Touch[] = []): MapNode => ({ id: 'a1', mark: { kind: 'text', text: '✓', color: 'success' }, label: 'Explore 調査', kind: 'agent', type: 'Explore', word: '完了', touches })
const scene = (m: MapNode, others: MapNode[], width = 60) => buildScene(m, others, width, T, new Map([['a1', 0]]), null, 0)
const base = scene(main, [])
const withAgent = scene(main, [agent()])
const withFile = scene(main, [agent([touch('/r/b.ts', 'read')])])
const view = (over: Partial<View> = {}): View => ({ focus: null, frame: 0, flashes: {}, beats: {}, grows: {}, ghosts: [], isMotionReduced: false, ...over })

/** その色の点字の桁の数 */
const cellsIn = (p: Painted, color: string) =>
  p.rows.flat().filter(r => r.color === color && /[\u2801-\u28ff]/.test(r.text)).reduce((n, r) => n + [...r.text].length, 0)
/** 点字以外の文字（タグ・フェーズ）を、行ごとに桁をそろえて取り出す */
const lettersOf = (p: Painted) => p.rows.map(runs => runs.map(r => r.text).join('').replace(/[\u2800-\u28ff]/g, ' '))
const owners = (p: Painted) => new Set(p.owner.flat().filter(x => x !== null))
/** 桁ごとの文字（全角は 2 桁目を '' に、点字は空白にする） */
const columnsOf = (p: Painted) =>
  p.rows.map(runs => [...runs.map(r => r.text).join('')].flatMap(ch => (/[\u2800-\u28ff]/.test(ch) ? [' '] : /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? [ch, ''] : [ch])))
/** hidden のもの以外のタグとフェーズが、伸びきった図と同じ桁に同じ文字で出ているか（R146） */
const tagsStay = (full: Painted, growing: Painted, hidden: string) => {
  const f = columnsOf(full)
  const g = columnsOf(growing)
  return f.every((row, r) => row.every((ch, c) => full.owner[r]![c] === hidden || ch === g[r]![c])) && g.every((row, r) => row.every((ch, c) => ch === ' ' || ch === f[r]![c]))
}
/** 動いていて、フェーズを添えたノードが混み合う場面（R146 の置き場所が効く） */
function crowded(width: number, files: number, others: number, from = 0) {
  const busy = (id: string, kind: 'agent' | 'session', n: number, prefix: string): MapNode => ({
    id,
    mark: { kind: 'spin' },
    label: 'Explore 調査',
    kind,
    type: 'Explore',
    word: '稼働中',
    badge: { label: kind === 'agent' ? '調査中' : '返事待ち', color: 'warning' },
    touches: Array.from({ length: n }, (_, i) => touch(`/r/${prefix}${i}.ts`, 'write', T - 50_000 + i)),
  })
  const first = busy('a1', 'agent', files, 'a0x')
  const nodes = [{ ...first, touches: first.touches.slice(from) }, ...Array.from({ length: others }, (_, a) => busy(`a${a + 2}`, a % 2 === 0 ? 'session' : 'agent', 2, `a${a + 1}x`))]
  const m: MapNode = { ...main, mark: { kind: 'spin' }, badge: { label: '編集中', color: 'warning' }, touches: [] }
  return buildScene(m, nodes, width, T, new Map(nodes.map((n, i) => [n.id, i])), null, 0)
}
/** 桁ごとの点（点字の bit）と色 */
function dotsOf(p: Painted): Map<string, { bits: number; color: string | undefined }> {
  const out = new Map<string, { bits: number; color: string | undefined }>()
  p.rows.forEach((runs, r) => {
    let c = 0
    for (const run of runs)
      for (const ch of run.text) {
        const bits = ch.codePointAt(0)! - 0x2800
        if (bits > 0 && bits < 256) out.set(`${r},${c}`, { bits, color: run.color })
        c += 1
      }
  })
  return out
}
/** a の点のうち、b の同じ桁に無い点がある桁 */
const extra = (a: Painted, b: Painted) => {
  const other = dotsOf(b)
  return [...dotsOf(a)].filter(([k, d]) => (d.bits & ~(other.get(k)?.bits ?? 0)) !== 0)
}

describe('伸ばす線と縮める線を決める', () => {
  test('R139: 新しく出た線は、出た時計から 0.5 秒かけて伸ばし、伸びきるまで先のノードを隠す', () => {
    const g = diffScenes(base, withAgent, 1000, NO_GROWTH)
    expect([...g.born]).toEqual([['t:a1', 1000]])
    expect(growsAt(g, 1000)).toEqual({ 't:a1': 0 })
    expect(growsAt(g, 1250)).toEqual({ 't:a1': 0.5 })
    expect([...hiddenOf(withAgent, growsAt(g, 1250))]).toEqual(['a1'])
    expect([...hiddenOf(withAgent, growsAt(g, 1500))]).toEqual([])
  })

  test('R141・R147: 同じ線が続けて出ているだけなら、位置が変わっても伸ばしも縮めもしない', () => {
    expect(diffScenes(withAgent, withAgent, 1000, NO_GROWTH)).toEqual({ born: new Map(), ghosts: [] })
    expect(diffScenes(withAgent, scene(main, [agent()], 90), 1000, NO_GROWTH)).toEqual({ born: new Map(), ghosts: [] }) // 置き場所がずれたものはその場で移す
  })

  test('R144: 新しいノードとそのファイルが同時に出たら、ファイルへの線はノードへの線が伸びきってから伸ばす', () => {
    const g = diffScenes(base, withFile, 1000, NO_GROWTH)
    expect(g.born.get('t:a1')).toBe(1000)
    expect(g.born.get('e:a1:/r/b.ts')).toBe(1000 + GROW_MS)
    expect(growsAt(g, 1250)['e:a1:/r/b.ts']).toBe(0)
    expect([...hiddenOf(withFile, growsAt(g, 1250))].sort()).toEqual(['a1', 'f:a1:/r/b.ts'])
    expect(diffScenes(base, { ...withFile, edges: [...withFile.edges].reverse() }, 1000, NO_GROWTH).born.get('e:a1:/r/b.ts')).toBe(1500) // 線の並び順によらない
    expect(diffScenes(withAgent, withFile, 1000, NO_GROWTH).born.get('e:a1:/r/b.ts')).toBe(1000) // 親がもう出ていれば待たない
  })

  test('R142: 消えた線は消える前の位置のまま残し、0.5 秒かけて縮める。親と子は同時に縮め始める', () => {
    const g = diffScenes(withFile, base, 2000, NO_GROWTH)
    const a1 = withFile.nodes.find(n => n.id === 'a1')!
    const m = withFile.nodes.find(n => n.id === 'main')!
    expect(g.ghosts.map(x => [x.id, x.start, x.length])).toEqual([
      ['t:a1', 2000, 1],
      ['e:a1:/r/b.ts', 2000, 1],
    ])
    // 右上の E1 が消えると全体が上がるので、main と同じだけずらす（main からの線のまま縮める）
    const now = base.nodes.find(n => n.id === 'main')!
    const dr = now.row - m.row
    expect(dr).toBeLessThan(0)
    expect(g.ghosts[0]).toMatchObject({ kind: 'trunk', from: { col: now.col, row: now.row }, to: { col: a1.col, row: a1.row + dr } })
    // 縮めている間に場面がまた変わって main がずれたら、縮めている線も同じだけずらす
    const other = buildScene(main, [{ ...agent(), id: 'a2' }], 60, T, new Map([['a2', 0]]), null, 0)
    const again = diffScenes(base, other, 2100, g).ghosts.find(x => x.id === 't:a1')!
    const moved = other.nodes.find(n => n.id === 'main')!
    expect(again.from).toMatchObject({ col: moved.col, row: moved.row })
    expect(again.to).toMatchObject({ col: a1.col, row: a1.row + dr + (moved.row - now.row) })
    expect(ghostsAt(g, 2250).map(x => x.remain)).toEqual([0.5, 0.5])
    expect(ghostsAt(g, 2000 + GROW_MS)).toEqual([])
    // 伸ばしている途中で消えたら、そこまでの長さから縮める
    const half = diffScenes(withAgent, base, 1250, diffScenes(base, withAgent, 1000, NO_GROWTH))
    expect(half.ghosts.map(x => x.length)).toEqual([0.5])
    expect(half.born.size).toBe(0)
  })

  test('R145: 縮めている線のノードがまた出たら、縮めるのをやめて伸ばし直す', () => {
    const gone = diffScenes(withAgent, base, 2000, NO_GROWTH)
    const back = diffScenes(base, withAgent, 2100, gone)
    expect(back.ghosts).toEqual([])
    expect(back.born.get('t:a1')).toBe(2100)
  })

  test('R140・R142: 伸ばした線は光らせる 1 秒の間覚え、縮める線は 0.5 秒で捨てる', () => {
    const g: Growth = { born: new Map([['t:a1', 1000]]), ghosts: diffScenes(withAgent, base, 1000, NO_GROWTH).ghosts }
    expect(settle(g, 1400)).toBe(g)
    expect(settle(g, 1500)).toEqual({ born: new Map([['t:a1', 1000]]), ghosts: [] })
    expect(settle(g, 2000)).toEqual({ born: new Map(), ghosts: [] })
  })

  test('R150: 描く点が変わらない程度の違いでは、比べる鍵を変えない', () => {
    expect(growKey({ e: 0.5 }, [])).toBe(growKey({ e: 0.505 }, []))
    expect(growKey({ e: 0.5 }, [])).not.toBe(growKey({ e: 0.6 }, []))
    const ghost = ghostsAt(diffScenes(withAgent, base, 0, NO_GROWTH), 100)
    expect(growKey({}, ghost)).not.toBe(growKey({}, ghostsAt(diffScenes(withAgent, base, 0, NO_GROWTH), 200)))
    expect(growKey({}, ghost)).not.toBe(growKey({}, []))
  })

  test('R143: 線が伸びきっていないノードは鼓動させない', () => {
    const nodes = [
      { id: 'main', beat: [] },
      { id: 'a1', beat: [100] },
    ]
    expect(beatingOf(nodes, 0, new Set(['a1']))).toEqual([{ id: 'main', bpm: 50 }])
    expect(beatingOf(nodes, 0, new Set()).map(b => b.id)).toEqual(['main', 'a1'])
  })
})

describe('伸ばす線と縮める線の描き方', () => {
  test('R139・R146: 伸ばしている線は親の側から途中まで描き、先のノードの円・タグは描かず選べない。ほかのタグは伸びきった図の位置のまま', () => {
    const full = paint(withAgent, 60, view())
    const half = paint(withAgent, 60, view({ grows: { 't:a1': 0.5 } }))
    const none = paint(withAgent, 60, view({ grows: { 't:a1': 0 } }))
    expect(cellsIn(half, 'merged')).toBe(0) // サブエージェントの円が無い
    expect(cellsIn(full, 'merged')).toBeGreaterThan(0)
    expect(cellsIn(none, 'inactive')).toBe(0)
    expect(cellsIn(half, 'inactive')).toBeGreaterThan(0)
    expect(cellsIn(half, 'inactive')).toBeLessThan(cellsIn(full, 'inactive'))
    expect(owners(half).has('a1')).toBe(false)
    expect(owners(full).has('a1')).toBe(true)
    expect(lettersOf(half)).toEqual(lettersOf(full).map(r => r.replace(/E1/, '  ')))
    expect(lettersOf(full).some(r => r.includes('E1'))).toBe(true)
    // フェーズも、伸びきるまで描かない
    const busy = scene(main, [{ ...agent(), mark: { kind: 'spin' }, badge: { label: '編集中', color: 'warning' } }])
    expect(lettersOf(paint(busy, 60, view())).some(r => r.includes('編集中'))).toBe(true)
    expect(lettersOf(paint(busy, 60, view({ grows: { 't:a1': 0.5 } }))).some(r => r.includes('編集中'))).toBe(false)
  })

  test('R146: 混み合っていても、伸ばしている・縮めている間のタグは、伸びきった・縮めきった図の位置のまま', () => {
    // 円の置き場所を空けておかないと、隠したファイルの円の桁にほかのタグが入る
    const a = crowded(30, 4, 0)
    expect(tagsStay(paint(a, 30, view()), paint(a, 30, view({ grows: { 'e:a1:/r/a0x1.ts': 0.5 } })), 'f:a1:/r/a0x1.ts')).toBe(true)
    // まだ伸びていない先を線として避けないと、そこにほかのタグが入る
    const b = crowded(30, 4, 3)
    expect(tagsStay(paint(b, 30, view()), paint(b, 30, view({ grows: { 't:a1': 0.5 } })), 'a1')).toBe(true)
    // 縮めている線を避けると、縮めきったときにタグが動く
    const after = crowded(30, 2, 0, 1)
    const ghosts = ghostsAt(diffScenes(crowded(30, 2, 0), after, 0, NO_GROWTH), 100)
    expect(ghosts.map(g => g.id)).toEqual(['e:a1:/r/a0x0.ts'])
    expect(lettersOf(paint(after, 30, view({ ghosts })))).toEqual(lettersOf(paint(after, 30, view())))
  })

  test('R140: 伸ばしているファイルへの線は claude の色で先端に点を置き、main からの線は元の色のまま点を置かない', () => {
    const growing = paint(withFile, 60, view({ grows: { 'e:a1:/r/b.ts': 0.5 } }))
    const grown = paint(withFile, 60, view({ grows: { 'e:a1:/r/b.ts': 1 }, flashes: { 'e:a1:/r/b.ts': 0 } })) // 光っていて点の無い、伸びきった線
    expect(cellsIn(growing, 'claude')).toBeGreaterThan(cellsIn(paint(withFile, 60, view()), 'claude'))
    expect(cellsIn(growing, 'inactive')).toBe(cellsIn(paint(withFile, 60, view({ grows: { 'e:a1:/r/b.ts': 0 } })), 'inactive')) // 伸びた分は元の色にしない
    expect(cellsIn(growing, 'suggestion')).toBeLessThan(cellsIn(grown, 'suggestion')) // b.ts の円はまだ描かない（main の a.ts は描く）
    expect(owners(growing).has('f:a1:/r/b.ts')).toBe(false)
    const tip = extra(growing, grown) // 先端の点は、1 点の太さの線の外にもはみ出す
    expect(tip.length).toBeGreaterThan(0)
    expect(tip.every(([, d]) => d.color === 'claude')).toBe(true)
    const trunk = paint(withAgent, 60, view({ grows: { 't:a1': 0.5 } }))
    expect(extra(trunk, paint(withAgent, 60, view()))).toEqual([]) // 伸びきった線の点の中に収まる（先端の点が無い）
    expect(cellsIn(trunk, 'claude')).toBe(cellsIn(paint(base, 60, view()), 'claude')) // 光らせない（claude の色は main の円の分だけ）
  })

  test('R140・R148: 伸ばして出した記録では R103 の点を流さず光らせるだけ。出ていたファイルにまた触れたときは今どおり点を流す', () => {
    const lit = (grows: Record<string, number>, at: number) => paint(withFile, 60, view({ grows, flashes: { 'e:a1:/r/b.ts': at } }))
    expect(lit({ 'e:a1:/r/b.ts': 1 }, 0.2)).toEqual(lit({ 'e:a1:/r/b.ts': 1 }, 0.7)) // 点が無いので経過で変わらない
    expect(cellsIn(lit({ 'e:a1:/r/b.ts': 1 }, 0.2), 'claude')).toBeGreaterThan(cellsIn(paint(withFile, 60, view()), 'claude')) // 光ってはいる
    expect(lit({}, 0.2)).not.toEqual(lit({}, 0.7)) // また触れたとき: 点が進む
  })

  test('R142: 縮めている線は消える前の位置に残りの長さだけ描き、選べない', () => {
    const g = diffScenes(withFile, base, 0, NO_GROWTH)
    const plain = paint(base, 60, view())
    const half = paint(base, 60, view({ ghosts: ghostsAt(g, GROW_MS / 2) }))
    const most = paint(base, 60, view({ ghosts: ghostsAt(g, GROW_MS / 10) }))
    expect(cellsIn(half, 'inactive')).toBeGreaterThan(cellsIn(plain, 'inactive'))
    expect(cellsIn(most, 'inactive')).toBeGreaterThan(cellsIn(half, 'inactive'))
    expect(cellsIn(half, 'merged')).toBe(0) // 円は描かない
    expect(half.owner).toEqual(plain.owner)
    expect(lettersOf(half)).toEqual(lettersOf(plain))
  })

  test('R143: 伸ばしている線には R104・R106 の点を流さない', () => {
    const running = scene(main, [{ ...agent(), mark: { kind: 'spin' } }]) // 動いているので、main からの線に点を流し続ける
    const at = (frame: number, grows: Record<string, number>) => paint(running, 60, view({ frame, grows }))
    expect(at(0, { 't:a1': 0.9 })).toEqual(at(1, { 't:a1': 0.9 }))
    expect(at(0, {})).not.toEqual(at(1, {}))
  })

  test('R149: 動きを減らす設定では、伸ばしも縮めもせずに今の場面のとおり描く', () => {
    const g = diffScenes(withFile, withAgent, 0, NO_GROWTH)
    const reduced = (over: Partial<View>) => paint(withAgent, 60, view({ isMotionReduced: true, ...over }))
    expect(reduced({ grows: { 't:a1': 0.3 }, ghosts: ghostsAt(g, 100) })).toEqual(reduced({}))
  })
})
