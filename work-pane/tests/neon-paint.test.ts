// ネオンの演出の、図と時計の計算のテスト。名前の R 番号は .scratch/work-pane/spec.md を指す。値はすべて架空のもの。
import { describe, expect, test } from 'claude-code/testing'

import { assignSlots, MAX_MAP_AGENTS } from '../hooks/map'
import type { MapNode } from '../hooks/map'
import { cellsOf } from '../hooks/model'
import { hitAt } from '../hooks/raster'
import type { Painted, View } from '../hooks/raster'
import { buildScene } from '../hooks/scene'
import type { Scene, SceneNode } from '../hooks/scene'
import { paintSky } from '../hooks/neon/backdrop'
import { launch } from '../hooks/neon/burst'
import { hexOf, INK, tint } from '../hooks/neon/color'
import { Stage, STILL_SHOT } from '../hooks/neon/fx'
import type { Shot } from '../hooks/neon/fx'
import { sizeOf } from '../hooks/neon/canvas'
import { legendOf, MAX_CHARS, paintNeon } from '../hooks/neon/paint'
import { poseOf, scenarioOf } from '../hooks/neon/hero'
import { litDigits } from '../hooks/neon/parts'
import { place } from '../hooks/neon/place'
import { tween } from '../hooks/neon/tween'
import type { Fx, FxKind, Touch } from '../types'

const T = 1_000_000
const WIDTH = 85
const touch = (path: string, kind: Touch['kind'] = 'read'): Touch => ({ path, kind, at: T - 5000 })
const MAIN: MapNode = { id: 'main', mark: { kind: 'text', text: '●', color: 'claude' }, label: 'main', touches: [touch('/r/design.md'), touch('/r/api.ts', 'write')], badge: { label: '編集中', color: 'warning' }, calls: [] }
const agent = (id: string, over: Partial<MapNode> = {}): MapNode => ({ id, mark: { kind: 'spin' }, label: `Explore ${id}`, touches: [], kind: 'agent', type: 'Explore', badge: { label: '調査中', color: 'suggestion' }, calls: [], ...over })
const peer = (over: Partial<MapNode> = {}): MapNode => ({ id: 'peer:s1', mark: { kind: 'text', text: '●', color: 'claude' }, label: 'セッション 下調べ', touches: [touch('/r/db.ts')], kind: 'session', ...over })

function build(others: MapNode[], room = { rows: 40, isFill: true }, width = WIDTH): { scene: Scene; isSprite: boolean } {
  const slots = assignSlots(new Map(), others.slice(0, MAX_MAP_AGENTS).map(n => n.id))
  const scene = buildScene(MAIN, others, width, T, slots, null, 0)
  const placed = place(scene, slots, room)
  return { scene: placed ?? scene, isSprite: placed !== null }
}
const view = (over: Partial<View> = {}): View => ({ focus: null, frame: 0, flashes: {}, beats: {}, grows: {}, ghosts: [], isMotionReduced: false, ...over })
const draw = (at: { scene: Scene; isSprite: boolean }, over: Partial<View> = {}, shot: Shot = STILL_SHOT, isStill = false) =>
  paintNeon(at.scene, WIDTH, view(over), shot, { isSprite: at.isSprite, isStill })
const linesOf = (p: Painted) => p.rows.map(r => r.map(x => x.text).join(''))
const nodeOf = (s: Scene, id: string) => s.nodes.find(n => n.id === id) as SceneNode

/** 図のマスごとの文字と色 */
function cellsIn(p: Painted): { x: number; y: number; ch: string; color: string; bg: string | undefined }[] {
  return p.rows.flatMap((runs, y) => {
    let x = 0
    return runs.flatMap(r =>
      [...r.text].map(ch => {
        const cell = { x, y, ch, color: r.color ?? '', bg: r.bg }
        x += cellsOf(ch)
        return cell
      }),
    )
  })
}
/** ノードのまわり（ドット絵の大きさ）の、塗られているマスの色 */
function spriteInks(p: Painted, n: SceneNode): [number, number, number][] {
  return cellsIn(p)
    .filter(c => Math.abs(c.x - n.col) <= 6 && c.y >= n.row - 2 && c.y < n.row + 2 && /[▀▄█]/.test(c.ch))
    .flatMap(c => [c.color, ...(c.bg === undefined ? [] : [c.bg])])
    .map(h => [1, 3, 5].map(i => Number.parseInt(h.slice(i, i + 2), 16)) as [number, number, number])
}
const charsOf = (p: Painted, pattern: RegExp) => cellsIn(p).filter(c => pattern.test(c.ch))

/** 出来事を起こして、after ms 進めた時点 */
function shotAfter(events: { kind: FxKind; who: string; file?: string }[], after: number, stage = new Stage()): Shot {
  stage.absorb([], 0)
  stage.absorb(events.map((e, i): Fx => ({ ...e, seq: i + 1, at: T })), 0)
  stage.advance(after, true)
  return stage.at(after)
}

describe('ネオンのグラフ', () => {
  test('R167: main・サブセッション・サブエージェントを違うドット絵で、ファイルを ◆ で描く。書いたファイルは橙、読んだファイルは水色', () => {
    const at = build([agent('a1'), peer()])
    const p = draw(at)
    expect(at.isSprite).toBe(true)
    const shapeOf = (id: string) => {
      const n = nodeOf(at.scene, id)
      return cellsIn(p).filter(c => Math.abs(c.x - n.col) <= 6 && c.y >= n.row - 2 && c.y < n.row + 2 && /[▀▄█]/.test(c.ch)).map(c => `${c.x - n.col},${c.y - n.row}${c.ch}`).join(' ')
    }
    const shapes = ['main', 'a1', 'peer:s1'].map(shapeOf)
    expect(shapes.every(s => s.length > 0)).toBe(true)
    expect(new Set(shapes).size).toBe(3)
    const fileInk = (path: string) => {
      const f = nodeOf(at.scene, `f:main:${path}`)
      return cellsIn(p).find(c => c.x === f.col && c.y === f.row)
    }
    expect(fileInk('/r/api.ts')).toMatchObject({ ch: '◆', color: hexOf(INK.orange) })
    expect(fileInk('/r/design.md')).toMatchObject({ ch: '◆', color: hexOf(INK.cyan) })
    expect(linesOf(p).join('\n')).toContain('main 編集中')
    expect(linesOf(p).join('\n')).toContain('E1 調査中')
  })

  test('R169: 右のペインでは 40 行まで埋めて main を中央の行に置き、エージェントが増えても動かさない。帯では要る行数だけ使う', () => {
    const many = ['a1', 'a2', 'a3', 'a4'].map(id => agent(id))
    const [one, four] = [build([agent('a1')]), build(many)]
    expect([one.scene.rows, four.scene.rows]).toEqual([40, 40])
    expect(build(many, { rows: 85, isFill: true }).scene.rows).toBe(40)
    expect(nodeOf(four.scene, 'main')).toMatchObject({ row: 19, col: nodeOf(one.scene, 'main').col })
    expect(nodeOf(one.scene, 'main').row).toBe(19)
    // R79 の向き: 1 体目は右上、2 体目は左下
    const main = nodeOf(four.scene, 'main')
    expect([nodeOf(four.scene, 'a1').col > main.col, nodeOf(four.scene, 'a1').row < main.row]).toEqual([true, true])
    expect([nodeOf(four.scene, 'a2').col < main.col, nodeOf(four.scene, 'a2').row > main.row]).toEqual([true, true])
    const band = build(many.slice(0, 2), { rows: 40, isFill: false })
    expect([band.isSprite, band.scene.rows]).toEqual([true, 12])
    // 絵 4 行とタグ 1 行が、縦に重ならない
    const rows = [...new Set(band.scene.nodes.filter(n => n.kind !== 'file').map(n => n.row))].sort((a, b) => a - b)
    expect(rows.every((r, i) => i === 0 || r - rows[i - 1]! >= 5)).toBe(true)
  })

  test('R168: 64 桁未満か行数が足りなければ、元の置き場のまま ◈・◉・▲ で描く', () => {
    expect(build([agent('a1')], { rows: 40, isFill: true }, 63).isSprite).toBe(false)
    expect(build([agent('a1')], { rows: 40, isFill: true }, 64).isSprite).toBe(true)
    const low = build([agent('a1'), peer()], { rows: 8, isFill: true })
    expect(low.isSprite).toBe(false)
    const plain = buildScene(MAIN, [agent('a1'), peer()], WIDTH, T, assignSlots(new Map(), ['a1', 'peer:s1']), null, 0)
    expect(low.scene.nodes).toEqual(plain.nodes)
    const cells = cellsIn(draw(low))
    for (const [id, mark] of [['main', '◈'], ['peer:s1', '◉'], ['a1', '▲']] as const) {
      const n = nodeOf(low.scene, id)
      expect(cells.find(c => c.x === n.col && c.y === n.row)?.ch).toBe(mark)
    }
  })

  test('R170: ドット絵の桁とタグの桁は、そのノードのものになる', () => {
    const at = build([agent('a1')])
    const p = draw(at)
    const n = nodeOf(at.scene, 'a1')
    expect([hitAt(p, n.col - 5, n.row - 2), hitAt(p, n.col + 5, n.row + 1), hitAt(p, n.col, n.row + 2)]).toEqual(['a1', 'a1', 'a1'])
    expect(hitAt(p, 1, 1)).toBeNull()
  })

  test('R171: 強調している間は、つながらないノードと線を暗くする', () => {
    const at = build([agent('a1'), peer()])
    const bright = (p: Painted, id: string) => Math.max(...spriteInks(p, nodeOf(at.scene, id)).map(c => Math.max(...c)))
    const [plain, focused] = [draw(at), draw(at, { focus: 'a1' })]
    expect(bright(focused, 'a1')).toBe(bright(plain, 'a1'))
    expect(bright(focused, 'main')).toBe(bright(plain, 'main')) // main は a1 とつながっている
    expect(bright(focused, 'peer:s1')).toBeLessThan(bright(plain, 'peer:s1') / 2)
  })

  test('R172: 返事待ちは黄、失敗は赤、完了・停止は暗い紫で塗る', () => {
    const inksOf = (n: MapNode) => {
      const at = build([n])
      return spriteInks(draw(at), nodeOf(at.scene, n.id))
    }
    const waiting = inksOf(peer({ word: '返事待ち', mark: { kind: 'text', text: '◆', color: 'permission' } }))
    expect(waiting.length > 0 && waiting.every(([r, g, b]) => r > b && g > b)).toBe(true)
    const failed = inksOf(agent('a1', { mark: { kind: 'text', text: '✗', color: 'error' }, word: '失敗' }))
    expect(failed.length > 0 && failed.every(([r, g, b]) => r > g && r > b)).toBe(true)
    const done = inksOf(agent('a1', { mark: { kind: 'text', text: '✓', color: 'success' }, isDim: true }))
    expect(done.length > 0 && done.every(([r, g, b]) => Math.max(r, g, b) < 170 && b >= g)).toBe(true)
  })

  test('R173: 流し続ける線に ✦ を 8 桁おきに流し、鼓動の前半と後半でドット絵のコマを替える', () => {
    const at = build([agent('a1')])
    const e = at.scene.edges.find(x => x.to === 'a1')!
    expect(e.isFlowing).toBe(true)
    const stars = (ms: number) => charsOf(draw(at, {}, { ...STILL_SHOT, ms }), /✦/).map(c => `${c.x},${c.y}`)
    expect(stars(0).length).toBeGreaterThan(1)
    expect(stars(100)).not.toEqual(stars(0))
    expect(stars(800)).toEqual(stars(0)) // 1 桁を 0.1 秒で進むので、8 桁で元の形に戻る
    const shape = (ripple: number | null) => linesOf(draw(at, { beats: { a1: { swell: 0, ripple } } }))
    expect(shape(0.1)).not.toEqual(shape(0.9))
  })

  test('R174: 凡例は 1 行で、幅に入らなければ空白を詰め、それでも入らなければ線の記号を省く', () => {
    const text = (width: number, isStill = false) => legendOf(width, { isSprite: true, isStill }).map(r => r.text).join('')
    for (const word of ['main', 'Session', 'Agent', 'File', '▓▒░ Write', '░▒▓ Read', '✦ Live']) expect(text(85)).toContain(word)
    expect(text(66)).toContain('Live')
    expect(cellsOf(text(66))).toBeLessThanOrEqual(66)
    expect(text(45)).not.toContain('Write')
    expect(text(45)).toContain('File')
    expect(text(85, true)).not.toContain('Live')
  })

  test('R179: 新しいノードの絵は点から集まり、線は親から伸びる', () => {
    const at = build([agent('a1')])
    const e = at.scene.edges.find(x => x.to === 'a1')!
    const n = nodeOf(at.scene, 'a1')
    const filled = (grow: number) => spriteInks(draw(at, { grows: { [e.id]: grow } }), n).length
    const [none, half, full] = [filled(0), filled(0.5), filled(1)]
    expect(none).toBe(0)
    expect(half).toBeGreaterThan(0)
    expect(half).toBeLessThan(full)
    const dots = (grow: number) => charsOf(draw(at, { grows: { [e.id]: grow } }), /[\u2801-\u28ff]/).length
    expect(dots(0.3)).toBeLessThan(dots(1))
  })
})

describe('出来事への反応', () => {
  const at = build([agent('a1')])

  test('R175: 小の出来事は波紋と線の光だけで、火花・揺れ・花火を出さない。光は読むとノードへ、書くとファイルへ走る', () => {
    const small = shotAfter([{ kind: 'read', who: 'main', file: '/r/design.md' }], 100)
    expect([small.shift, small.bursts.length]).toEqual([0, 0])
    const before = charsOf(draw(at, {}, { ...STILL_SHOT, ms: 100 }), /[\u2801-\u28ff]/).length
    expect(charsOf(draw(at, {}, small), /[\u2801-\u28ff]/).length).toBeGreaterThan(before) // 波紋
    const main = nodeOf(at.scene, 'main')
    /** 線の光の先頭（いちばん明るい █）と main との距離 */
    const headAt = (kind: 'read' | 'write', file: string, ms: number) => {
      const f = nodeOf(at.scene, `f:main:${file}`)
      const xs = charsOf(draw(at, {}, shotAfter([{ kind, who: 'main', file }], ms)), /█/).filter(c => c.y === main.row && c.color === '#ffffff' && Math.abs(c.x - main.col) > 7 && Math.sign(c.x - main.col) === Math.sign(f.col - main.col))
      return Math.max(...xs.map(c => Math.abs(c.x - main.col)))
    }
    expect(headAt('read', '/r/design.md', 100)).toBeGreaterThan(headAt('read', '/r/design.md', 250))
    // main は 0.2 秒ためてから撃つ（R204）
    expect(headAt('write', '/r/api.ts', 400)).toBeLessThan(headAt('write', '/r/api.ts', 550))
  })

  test('R176: 中の出来事は火花を散らし、図を左右に 1 桁だけ 0.2 秒揺らす。当たり判定は揺らさない', () => {
    const shot = shotAfter([{ kind: 'run', who: 'main' }], 60)
    expect(Math.abs(shot.shift)).toBe(1)
    expect(draw(at, {}, shot).owner).toEqual(draw(at).owner)
    const sparks = (s: Shot) => charsOf(draw(at, {}, s), /[✦◆*+·]/).length
    expect(sparks(shotAfter([{ kind: 'run', who: 'main' }], 300))).toBeGreaterThan(sparks({ ...STILL_SHOT, ms: 300 }) + 5)
    expect(shotAfter([{ kind: 'run', who: 'main' }], 200).shift).toBe(0)
    expect(shot.bursts.length).toBe(0)
  })

  test('R177: 大の出来事は花火を上げる。ターンの終わりは 7 発、ほかは 4 発', () => {
    for (const kind of ['spawn', 'done', 'task'] as const) expect(shotAfter([{ kind, who: 'main' }], 0).bursts.length).toBe(4)
    const turn = shotAfter([{ kind: 'turn', who: 'main' }], 0)
    expect(turn.bursts.length).toBe(7)
    expect(charsOf(draw(at, {}, { ...turn, ms: 2650 }), /[✦*]/).length).toBeGreaterThan(20)
  })

  test('R178: 失敗はノードを赤くして、まわりに赤いノイズとヒビを 1.3 秒出す。花火は上げない', () => {
    const shot = shotAfter([{ kind: 'fail', who: 'a1' }], 300)
    expect(shot.bursts.length).toBe(0)
    const p = draw(at, {}, shot)
    expect(charsOf(p, /[╲╱]/).length).toBeGreaterThan(3)
    expect(charsOf(p, /[░▒▓]/).length).toBeGreaterThan(10)
    expect(spriteInks(p, nodeOf(at.scene, 'a1')).every(([r, g, b]) => r > g && r > b)).toBe(true)
    expect(shotAfter([{ kind: 'fail', who: 'a1' }], 1300).fails.size).toBe(0)
  })

  test('R181: 白い光・花火・揺れの間を空け、続いた失敗は消さずに延ばす', () => {
    const stage = new Stage()
    stage.absorb([], 0)
    const list: Fx[] = []
    const flashes = new Set<number>()
    const shakes = new Set<number>()
    // 0.1 秒おきに大の出来事を 20 回
    for (let i = 0; i < 20; i += 1) {
      const ms = i * 100
      list.push({ seq: i + 1, kind: 'task', who: 'main', at: T })
      stage.absorb(list, ms)
      stage.advance(ms, true)
      flashes.add(stage.at(ms).whites.get('main')!)
      if (stage.at(ms).shift !== 0) shakes.add(Math.floor(ms / 100))
    }
    const gaps = (xs: number[]) => xs.slice(1).map((x, i) => x - xs[i]!)
    expect(Math.min(...gaps([...flashes].sort((a, b) => a - b)))).toBeGreaterThanOrEqual(340)
    expect(shakes.size).toBeLessThanOrEqual(2 * 4)
    const bursts = stage.at(1900).bursts
    expect(Math.min(...gaps(bursts.map(b => b.at)))).toBeGreaterThanOrEqual(340)
    // 上がり切らない分は捨て、予定を 3 秒より先まで詰めない
    expect(Math.max(...launch(bursts, 99, 50, 1900).map(b => b.at))).toBeLessThanOrEqual(1900 + 950 + 3000)

    const failing = new Stage()
    failing.absorb([], 0)
    failing.absorb([{ seq: 1, kind: 'fail', who: 'a1', at: T }], 0)
    failing.absorb([1, 2].map((seq): Fx => ({ seq, kind: 'fail', who: 'a1', at: T })), 800)
    failing.advance(1500, true)
    expect(failing.at(1500).fails.get('a1')).toEqual({ from: 0, until: 2100 })
  })
})

describe('会話の余白に出す節目の続き', () => {
  const sky = { columns: 200, rows: 60, visible: 130, ms: 0, flow: 0, bursts: [] }
  const act = (kind: 'commit' | 'push', t: number) => ({ kind, t, isRare: false, home: { x: 165, y: 25 }, top: 10, left: 130 })
  /** 塗ったドットのある桁 */
  const columnsOf = (w: Uint32Array) => Array.from({ length: w.length / 3 }, (_, i) => i).filter(i => w[i * 3] === 0x2580 || w[i * 3] === 0x2584).map(i => i % 200)
  const violet = Number.parseInt(hexOf([170, 90, 255]).slice(1), 16)
  const ufoAt = (t: number) => {
    const w = paintSky({ ...sky, act: act('push', t) })
    return Math.min(...Array.from({ length: w.length / 3 }, (_, i) => i).filter(i => w[i * 3 + 1] === violet || w[i * 3 + 2] === violet).map(i => i % 200))
  }

  test('R285: グラフを暗くしている間は、方眼も暗くし、決まったら戻す', () => {
    const light = (t: number) => {
      const w = paintSky({ ...sky, act: act('commit', t) })
      return Array.from({ length: w.length / 3 }, (_, i) => (w[i * 3] === 32 ? 0 : w[i * 3 + 1]! & 255)).reduce((a, b) => a + b, 0)
    }
    expect(light(0.7)).toBeLessThan(light(0) * 0.7)
    expect(light(0.9)).toBeLessThan(light(0.7))
    expect(light(1.4)).toBe(light(0))
  })

  test('R287: push の UFO は、会話の余白を右から左の外まで止まらずに横切る', () => {
    expect(columnsOf(paintSky({ ...sky, act: act('push', 1.4) }))).toEqual([])
    const flight = [2.4, 2.6, 2.8, 3.0, 3.2].map(ufoAt)
    expect(flight.every((x, i) => x < 134 && (i === 0 || x < flight[i - 1]!))).toBe(true)
    expect(Math.min(...columnsOf(paintSky({ ...sky, act: act('push', 3.79) })), 200)).toBe(200)
  })

  test('R288: push の輪は、会話の余白を左へ広がる', () => {
    const edge = (t: number) => Math.min(...columnsOf(paintSky({ ...sky, act: act('push', t) })))
    expect(edge(2.0)).toBeLessThan(125)
    expect(edge(2.4)).toBeLessThan(edge(2.0) - 30)
  })
})

describe('節目の見せ場', () => {
  const at = build([agent('a1')])
  const after = (kind: FxKind, ms: number) => {
    const stage = new Stage()
    stage.absorb([], 0)
    stage.absorb([{ seq: 1, kind, who: 'main', at: T }], 0)
    for (let t = 50; t <= ms; t += 50) stage.advance(t, true)
    return { stage, shot: stage.at(ms) }
  }
  const lightOf = (p: Painted, id: string) => spriteInks(p, nodeOf(at.scene, id)).reduce((a, [r, g, b]) => Math.max(a, r + g + b), 0)
  /** main から遠いところに塗ったドットの、いちばん遠い距離（桁） */
  const reachOf = (p: Painted) => {
    const main = nodeOf(at.scene, 'main')
    return Math.max(0, ...cellsIn(p).filter(c => /[▀▄█]/.test(c.ch) && Math.abs(c.y - main.row) <= 1).map(c => Math.abs(c.x - main.col)))
  }

  test('R283・R292: 決まるまでまわりを暗くし、直前は Clawd を白くして止め、描き直さない', () => {
    for (const kind of ['commit', 'task'] as const) {
      const [start, gather, held, after2] = [100, 750, 850, 1500].map(ms => after(kind, ms))
      const light = [start, gather, held, after2].map(x => lightOf(draw(at, {}, x!.shot), 'a1'))
      expect(light[1]!).toBeLessThan(light[0]!)
      expect(light[2]!).toBeLessThan(light[1]! * 0.7)
      expect(light[3]!).toBeGreaterThan(light[1]!)
      expect(lightOf(draw(at, {}, gather!.shot), 'main')).toBeGreaterThan(light[1]!)
      const inks = spriteInks(draw(at, {}, held!.shot), nodeOf(at.scene, 'main'))
      expect(inks.filter(([r, g, b]) => r === 255 && g === 255 && b === 255).length).toBeGreaterThan(20)
      // 止めた最初のコマは描き、次からは描かない
      expect([800, 850, 900, 950].map(ms => after(kind, ms).stage.isFrozen(ms, 50))).toEqual([false, true, true, false])
    }
  })

  test('R284: 決まったら 2 桁まで揺れ、輪が広がり、Clawd が 5 ドットまで跳ぶ', () => {
    for (const [kind, strike] of [['commit', 950], ['task', 950], ['turn', 1750]] as const) {
      const shifts = Array.from({ length: 8 }, (_, i) => after(kind, strike + i * 50).shot.shift)
      expect(shifts).toEqual([2, -2, 2, -1, 1, -1, 0, 0])
      const reach = [100, 200, 300].map(ms => reachOf(draw(at, {}, after(kind, strike + ms).shot)))
      expect(reach[0]!).toBeGreaterThan(8)
      expect(reach[2]!).toBeGreaterThan(reach[0]!)
      const hops = Array.from({ length: 14 }, (_, i) => poseOf(scenarioOf(after(kind, strike + i * 50).shot, 'main', { isInTurn: true, running: null }), 0, 'stand').hop)
      expect(Math.max(...hops)).toBe(5)
    }
  })

  test('R286: 決まる前か直後に次の節目が来ても、始めからやり直さず、花火だけを足す', () => {
    const run = (second: number) => {
      const stage = new Stage()
      stage.absorb([], 0)
      const list: Fx[] = [{ seq: 1, kind: 'commit', who: 'main', at: T }]
      stage.absorb(list, 0)
      const count = stage.at(0).bursts.length
      for (let t = 50; t <= second; t += 50) stage.advance(t, true)
      stage.absorb([...list, { seq: 2, kind: 'commit', who: 'main', at: T }], second)
      return { t: stage.at(second).finale?.t, more: stage.at(second).bursts.length > count }
    }
    expect(run(500)).toEqual({ t: 0.5, more: true })
    expect(run(1250)).toEqual({ t: 1.25, more: true })
    expect(run(1300).t).toBe(0)
  })

  test('R290: ターンの終わりは、触ったファイルへ順に火が走って弾け、最後に main が弾ける', () => {
    const plain = (ms: number) => draw(at, {}, { ...after('turn', ms).shot, finale: null })
    /** その時刻に、ファイルの上下（火の走る線から離れた所）へ見せ場が足したマスの数 */
    const added = (ms: number) => {
      const [now, was] = [cellsIn(draw(at, {}, after('turn', ms).shot)), new Map(cellsIn(plain(ms)).map(c => [`${c.x},${c.y}`, `${c.ch}${c.color}${c.bg}`]))]
      const files = at.scene.nodes.filter(n => n.kind === 'file')
      return files.map(f => now.filter(c => Math.abs(c.x - f.col) <= 8 && Math.abs(c.y - f.row) >= 2 && Math.abs(c.y - f.row) <= 4 && was.get(`${c.x},${c.y}`) !== `${c.ch}${c.color}${c.bg}`).length)
    }
    expect(at.scene.nodes.filter(n => n.kind === 'file').length).toBe(2)
    expect(added(100)).toEqual([0, 0])
    expect(added(950).filter(n => n > 3).length).toBe(1) // 1 つ目だけ
    expect(added(1150).filter(n => n > 3).length).toBe(2)
  })

  test('R291: 触ったファイルが無ければ、導火線の代わりに光を集める。まわりは暗くしない', () => {
    const scene = place(buildScene({ ...MAIN, touches: [] }, [], WIDTH, T, new Map(), null, 0), new Map(), { rows: 40, isFill: true })!
    const bare = { scene, isSprite: true }
    const shot = after('turn', 800).shot
    expect(shot.finale?.dusk).toBe(0)
    const inks = (s: Shot) => cellsIn(draw(bare, {}, s)).filter(c => /[▀▄]/.test(c.ch)).length
    expect(inks(shot)).toBeGreaterThan(inks({ ...shot, finale: null }) + 10)
  })

  test('R182: 動きを減らす設定では、見せ場を出さない', () => {
    for (const kind of ['commit', 'task', 'push', 'turn'] as const)
      for (const ms of [850, 1200, 1900]) {
        const { shot } = after(kind, ms)
        expect(draw(at, {}, shot, true)).toEqual(draw(at, {}, { ...shot, finale: null }, true))
      }
  })
})

/** Raster のコマを、マスごとの文字と文字色にする */
function wordsIn(cells: string): { ch: string; color: string }[] {
  const words = new Uint32Array(Uint8Array.from(atob(cells), c => c.charCodeAt(0)).buffer)
  return Array.from({ length: words.length / 3 }, (_, i) => ({ ch: String.fromCodePoint(words[i * 3]!), color: `#${words[i * 3 + 1]!.toString(16).padStart(6, '0')}` }))
}

test('R278: Raster のコマは、文字の行で描いた図と同じマス・同じ色になる。全角と幅の決まらない文字は、図に入れずに重ねる', () => {
  const names = ['設計メモ.md', 'café.ts', '🍣.txt', '한글.md']
  const at = build([agent('a1', { touches: names.map(n => touch(`/r/${n}`)) })])
  for (const shift of [-1, 0, 1]) {
    const shot = { ...STILL_SHOT, ms: 900, flow: 700, shift, bursts: launch([], 1, 2, 0) }
    const look = { isSprite: at.isSprite, isStill: false }
    const { frame, owner } = paintNeon(at.scene, WIDTH, view(), shot, { ...look, isRaster: true })
    const text = paintNeon(at.scene, WIDTH, view(), shot, look)
    expect(owner).toEqual(text.owner)
    const words = wordsIn(frame!.cells)
    expect(words.length).toBe(WIDTH * at.scene.rows)
    for (const c of cellsIn(text)) {
      if (cellsOf(c.ch) === 2 || c.ch === ' ' || c.ch === 'é' || c.ch === '…') continue
      expect(words[c.y * WIDTH + c.x]).toEqual({ ch: c.ch, color: c.color })
    }
    expect(words.filter(w => cellsOf(w.ch) !== 1 || /[^\x20-\x7e·•★✦─-◿⠀-⣿]/u.test(w.ch))).toEqual([])
    const over = frame!.wides.map(w => w.text)
    expect(over).toContain('設計メモ')
    expect(over).toContain('調査中')
    for (const w of frame!.wides) expect(linesOf(text)[w.y]).toContain(w.text)
  }
})

test('R183: 9 万字を超えるときは、方眼を先に省き、それでも超えれば火花と花火を省く。絵とタグは残す', () => {
  const wide = build([agent('a1')], { rows: 40, isFill: true }, 300)
  const at = (width: number, shot: Shot) => paintNeon(wide.scene, width, view(), shot, { isSprite: true, isStill: false })
  const hasGrid = (p: Painted) => linesOf(p).join('').includes('┼')
  const calm = at(300, { ...STILL_SHOT, ms: 900 })
  expect(hasGrid(calm)).toBe(true)
  // 花火を 1 発ずつ増やし、方眼・花火の順に消えることを見る
  const seen: string[] = []
  for (let n = 0; n <= 60; n += 4) {
    const bursts = Array.from({ length: n }, (_, i) => ({ at: 0, x: (i % 10) / 10 + 0.05, y: 0.5, hue: i / 7, reach: 1, seed: i }))
    const p = at(300, { ...STILL_SHOT, ms: 900, bursts })
    expect(sizeOf(p.rows)).toBeLessThanOrEqual(MAX_CHARS)
    expect(linesOf(p).join('')).toContain('E1 調査中')
    const state = hasGrid(p) ? '方眼と花火' : charsOf(p, /\*/).length > 0 ? '花火' : 'どちらも無し'
    if (seen[seen.length - 1] !== state) seen.push(state)
  }
  expect(seen).toEqual(['方眼と花火', '花火', 'どちらも無し'])
})

describe('背景', () => {
  const sky = { columns: 120, rows: 30, visible: 120, ms: 0, flow: 0, bursts: [] }
  const charAt = (w: Uint32Array, i: number) => String.fromCharCode(w[i * 3]!)

  test('R184: 方眼は 10 桁・5 行おきで、流れると動く', () => {
    const still = paintSky(sky)
    expect(still.length).toBe(120 * 30 * 3)
    const row = Array.from({ length: 120 }, (_, x) => charAt(still, 120 * 2 + x)).join('')
    expect(row.replace(/ /g, '').length).toBe(12)
    expect(row).toMatch(/^( {0,9}│ {0,9})+$/)
    expect([...paintSky({ ...sky, flow: 1000 })]).not.toEqual([...still])
    // 花火のために時計だけが進んでも、方眼と光の帯は動かない（R200）
    expect([...paintSky({ ...sky, ms: 5000 })]).toEqual([...still])
  })

  test('R195・R200: 描き直しの間隔にかかわらず、方眼が 1 秒に進む量は同じ。ターンの外では進まない', () => {
    for (const step of [50, 200, 250]) {
      const stage = new Stage()
      for (let ms = step; ms <= 1000; ms += step) stage.advance(ms, true)
      expect(stage.at(1000).flow).toBe(1000)
      for (let ms = 1000 + step; ms <= 3000; ms += step) stage.advance(ms, false)
      expect(stage.at(3000).flow).toBe(1000)
    }
  })

  test('R185: 花火は背景と同じマスに描き、右のペインに隠れる側には開かせない。背景色は塗らない', () => {
    const bursts = launch([], 3, 4, 0)
    const litIn = (cells: Uint32Array) => Array.from({ length: 120 * 30 }, (_, i) => i).filter(i => /[✦*\u2801-\u28ff]/.test(charAt(cells, i)))
    // 開いた直後の 1 発目は、開く場所のすぐ近くにだけ粒がある
    const early = (visible: number) => litIn(paintSky({ ...sky, visible, ms: 40, bursts })).map(i => i % 120)
    expect(early(120).length).toBeGreaterThan(0)
    expect(Math.max(...early(30))).toBeLessThan(45)
    expect(Math.min(...early(120))).toBeGreaterThan(Math.min(...early(30)))
    const w = paintSky({ ...sky, visible: 60, ms: 900, bursts })
    expect(litIn(w).length).toBeGreaterThan(20)
    expect(Array.from({ length: 120 * 30 }, (_, i) => w[i * 3 + 2]).every(bg => bg === 0x01000000)).toBe(true)
  })

  test('R185: Raster が受け取れる色の組（1024）を超えない', () => {
    const bursts = launch([], 5, 7, 0)
    for (let ms = 0; ms < 4000; ms += 200) {
      const w = paintSky({ ...sky, columns: 400, rows: 100, visible: 400, ms, bursts })
      expect(new Set(Array.from({ length: 400 * 100 }, (_, i) => w[i * 3 + 1])).size).toBeLessThanOrEqual(1024)
    }
  })
})

test('R196: 進み具合の色は、0% で青 1 色、進むほど色相の幅が広がって濃くなり、100% で虹色を 1 周する', () => {
  const shares = Array.from({ length: 12 }, (_, i) => i / 12)
  const kinds = (progress: number) => new Set(shares.map(s => hexOf(tint(s, progress)))).size
  /** 色の濃さ。いちばん強い成分に対する、いちばん弱い成分の少なさ */
  const depth = (progress: number) => 1 - Math.min(...tint(0, progress)) / Math.max(...tint(0, progress))
  expect(kinds(0)).toBe(1)
  const [r, g, b] = tint(0, 0)
  expect(b > g && g > r).toBe(true) // 青
  expect(depth(0.5)).toBeGreaterThan(depth(0))
  expect(depth(1)).toBeGreaterThan(depth(0.5))
  // 半分では青から赤までで、緑はまだ出ない。全部済むと、赤・緑・青のそれぞれがいちばん強い所がある
  const strongest = (progress: number) => new Set(shares.map(s => tint(s, progress)).map(c => c.indexOf(Math.max(...c))))
  expect([...strongest(0.5)].sort()).toEqual([0, 2])
  expect([...strongest(1)].sort()).toEqual([0, 1, 2])
})

test('R194: 費用とバーの時計は、値が変わったときだけ動き、新しい値に着いたら止まる', () => {
  let tick: (() => void) | null = null
  const surface = {
    state: undefined as unknown,
    isMotionReduced: false,
    setState(s: unknown) {
      this.state = s
    },
    every(_: number, f: () => void) {
      tick = f
      return () => (tick = null)
    },
  }
  const shown = (to: number) => tween(surface as never, to, 100)!
  const step = () => tick?.()
  expect(shown(1)).toBe(1) // 最初に描いたときは動かさない
  expect(tick).toBeNull()
  for (const to of [3, 5]) {
    expect(shown(to)).toBe(to - 2)
    expect(tick).not.toBeNull()
    step()
    expect(shown(to) > to - 2 && shown(to) < to).toBe(true)
    step()
    expect(shown(to)).toBe(to)
    expect(tick).toBeNull()
  }
})

test('R192: 1 行の要約は、数字だけに色を付け、文字は変えない', () => {
  const line = '返事待ち 1 件 · タスク 2/5 · エージェント 3 体 · $1.25'
  const parts = litDigits(line)
  expect(parts.map(p => p.text).join('')).toBe(line)
  expect(parts.filter(p => p.color !== undefined).map(p => p.text)).toEqual(['1', '2/5', '3', '$1.25'])
})
