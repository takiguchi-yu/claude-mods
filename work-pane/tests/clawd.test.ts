// main の Clawd の絵とアクションのテスト。名前の R 番号は .scratch/work-pane/spec.md を指す。値はすべて架空のもの。
import { describe, expect, test } from 'claude-code/testing'

import type { MapNode } from '../hooks/map'
import { assignSlots } from '../hooks/map'
import { cellsOf } from '../hooks/model'
import type { Painted, View } from '../hooks/raster'
import { buildScene } from '../hooks/scene'
import type { Scene } from '../hooks/scene'
import { sizeOf } from '../hooks/neon/canvas'
import { clawdArt } from '../hooks/neon/clawd'
import type { Eyes } from '../hooks/neon/clawd'
import { dim, hexOf } from '../hooks/neon/color'
import type { Rgb } from '../hooks/neon/color'
import { Stage } from '../hooks/neon/fx'
import type { Shot } from '../hooks/neon/fx'
import { AURA_INK, auraOf, poseOf, scenarioOf } from '../hooks/neon/hero'
import { legendOf, MAX_CHARS, paintNeon } from '../hooks/neon/paint'
import { place } from '../hooks/neon/place'
import { GLYPHS } from '../hooks/neon/sprites'
import type { Fx, FxKind } from '../types'

const T = 1_000_000
const WIDTH = 85
const BODY: Rgb = [0xd9, 0x77, 0x57]
const agent: MapNode = { id: 'a1', mark: { kind: 'spin' }, label: 'Explore a1', touches: [], kind: 'agent', type: 'Explore', badge: { label: '調査中', color: 'suggestion' }, calls: [] }

/** isBusy は main のターンの間か */
function build(isBusy: boolean, others: MapNode[] = [agent], rows = 40, isFill = true): Scene {
  const main: MapNode = {
    id: 'main',
    mark: { kind: 'text', text: '●', color: 'claude' },
    label: 'main',
    touches: [{ path: '/r/design.md', kind: 'read', at: T - 5000 }, { path: '/r/api.ts', kind: 'write', at: T - 5000 }],
    ...(isBusy ? { badge: { label: '編集中', color: 'warning' } as const, calls: [] } : {}),
  }
  const slots = assignSlots(new Map(), others.map(n => n.id))
  return place(buildScene(main, others, WIDTH, T, slots, null, 0), slots, { rows, isFill })!
}
const VIEW: View = { focus: null, frame: 0, flashes: {}, beats: {}, grows: {}, ghosts: [], isMotionReduced: false }
const draw = (scene: Scene, shot: Shot, isStill = false) => paintNeon(scene, WIDTH, VIEW, shot, { isSprite: true, isStill })
const textOf = (p: Painted) => p.rows.map(r => r.map(x => x.text).join('')).join('\n')

type Ev = { kind: FxKind; who?: string; file?: string }
/** 時計を 50 ms ずつ進めながら出来事を起こす、グラフの演出の時計 */
class Play {
  readonly stage = new Stage()
  private readonly list: Fx[] = []
  ms = 0
  constructor(public isBusy = true) {
    this.stage.absorb([], 0)
    this.stage.advance(0, isBusy)
  }
  fire(...evs: Ev[]): this {
    for (const e of evs) this.list.push({ who: 'main', ...e, seq: this.list.length + 1, at: T })
    this.stage.absorb(this.list, this.ms)
    return this
  }
  wait(ms: number, isCalling = false): this {
    for (const end = this.ms + ms; this.ms < end; ) this.stage.advance((this.ms += 50), this.isBusy, isCalling)
    return this
  }
  get shot(): Shot {
    return this.stage.at(this.ms)
  }
  story(isRunning = false) {
    return scenarioOf(this.shot, 'main', { isInTurn: this.isBusy, isRunning })
  }
}
/** main の中心から dx 桁・dy ドットの色を引く関数。何も描いていなければ undefined */
function pixelsOf(p: Painted, main: { col: number; row: number }): (dx: number, dy: number) => string | undefined {
  const inks = new Map<string, string | undefined>()
  p.rows.forEach((runs, row) => {
    let x = 0
    for (const r of runs) for (const ch of r.text) {
      if (ch === '▀' || ch === '▄') {
        inks.set(`${x},${row * 2}`, ch === '▀' ? r.color : r.bg)
        inks.set(`${x},${row * 2 + 1}`, ch === '▀' ? r.bg : r.color)
      }
      x += cellsOf(ch)
    }
  })
  return (dx, dy) => inks.get(`${main.col + dx},${main.row * 2 + dy}`)
}
const calls = (n: number): Ev[] => Array.from({ length: n }, () => ({ kind: 'look' }))

describe('main の Clawd', () => {
  test('R201: 13×8 ドットの Clawd を #d97757 で描き、どのコマでも体と手足の大きさが変わらない。凡例と ◈ も同じ色', () => {
    const eyes: Eyes[] = ['front', 'left', 'right', 'back', 'shut']
    for (const e of eyes) {
      for (const isMouthOpen of [false, true]) {
        for (const feet of ['stand', 'left', 'right'] as const) {
          const art = clawdArt({ eyes: e, isMouthOpen, feet })
          expect([art.length, ...new Set(art.map(l => l.length))]).toEqual([8, 13])
          // 目と口は体の中の穴なので、輪郭（空きでないドットの数）は同じ
          expect(art.slice(0, 7).map(l => [...l].filter(c => c !== '.').length)).toEqual([9, 9, 9, 13, 13, 9, 4])
        }
      }
    }
    // 足踏みは 2 本ずつ交互に上げるだけで、足を左右に動かさない
    const legs = (feet: 'stand' | 'left' | 'right') => clawdArt({ eyes: 'front', isMouthOpen: false, feet }).slice(6)
    expect([legs('stand'), legs('left'), legs('right')]).toEqual([['..B.B...B.B..', '..B.B...B.B..'], ['..B.B...B.B..', '....B.....B..'], ['..B.B...B.B..', '..B.....B....']])
    const scene = build(true)
    const inks = draw(scene, new Play().wait(500).shot).rows.flatMap(r => r.filter(x => /[▀▄]/.test(x.text)).map(x => x.color))
    expect(inks).toContain(hexOf(BODY))
    for (const isSprite of [true, false]) expect(legendOf(WIDTH, { isSprite, isStill: false })[0]?.color).toBe(hexOf(BODY))
    const glyph = (isBusy: boolean) => paintNeon(build(isBusy), WIDTH, VIEW, new Play(isBusy).shot, { isSprite: false, isStill: false }).rows.flat().find(x => x.text.includes(GLYPHS.main))
    expect(glyph(true)?.color).toBe(hexOf(BODY))
    expect(glyph(false)?.color).toBe(hexOf(dim(BODY, 0.72))) // ターンの外では、今までどおり暗くする
  })

  test('R173・R201: 鼓動の前半と後半で、上げる足が入れ替わる。動きを減らす設定では 4 本とも着ける', () => {
    const scene = build(true)
    const main = scene.nodes.find(n => n.id === 'main')!
    const soles = (ripple: number | null, isStill = false) => {
      const at = pixelsOf(paintNeon(scene, WIDTH, { ...VIEW, beats: { main: { swell: 0, ripple } } }, new Play().wait(500).shot, { isSprite: true, isStill }), main)
      return [-4, -3, -2, -1, 0, 1, 2, 3, 4].filter(x => at(x, 3) !== undefined)
    }
    expect([soles(0.2), soles(null)]).toEqual([[-2, 4], [-4, 2]])
    expect(soles(0.2, true)).toEqual([-4, -2, 2, 4])
  })

  test('R202: ターンの外では目を閉じて暗くなり、文字は足さない。時間が経っても変わらない', () => {
    const idle = new Play(false).wait(500)
    expect(idle.story()).toEqual({ kind: 'sleep' })
    expect(poseOf(idle.story(), 0, 'stand').art).toEqual(clawdArt({ eyes: 'shut', isMouthOpen: false, feet: 'stand' }))
    const still = build(false, [])
    for (const isStill of [false, true]) expect(textOf(draw(still, idle.shot, isStill)).match(/[A-Za-z]+/g)?.sort()).toEqual(['api', 'design', 'main', 'md', 'ts'])
    expect(poseOf(idle.story(), 0, 'stand').tone(BODY)).toEqual(dim(BODY, 0.45))
    expect(draw(still, new Play(false).wait(30_000).shot).rows).toEqual(draw(still, idle.shot).rows)
    expect(idle.stage.isActive()).toBe(false)
  })

  test('R204: 出来事ごとに違うアクションをし、終わると足踏みに戻る。ターンの終わりは、ターンの外でも最後まで演じる', () => {
    const length: [Ev, number][] = [
      [{ kind: 'task' }, 1200],
      [{ kind: 'done', who: 'a1' }, 1200],
      [{ kind: 'spawn' }, 1500],
      [{ kind: 'run' }, 1000],
      [{ kind: 'write', file: '/r/api.ts' }, 1100],
      [{ kind: 'read', file: '/r/design.md' }, 1000],
      [{ kind: 'look' }, 600],
    ]
    for (const [ev, ms] of length) {
      const play = new Play().fire(ev).wait(ms - 50)
      expect(play.story().kind).toBe(ev.kind)
      expect(play.wait(50).story().kind).toBe('work')
    }
    const end = new Play(false).fire({ kind: 'turn' }).wait(1550)
    expect([end.story().kind, end.stage.isActive()]).toEqual(['turn', true])
    expect(end.wait(50).story().kind).toBe('sleep')
    // 上のエージェントのタグに届かないよう、2 ドットより高く浮かない
    for (const [ev] of length) for (let ms = 0; ms < 1500; ms += 50) expect(poseOf(new Play().fire(ev).wait(ms).story(), 1, 'stand').hop).toBeLessThanOrEqual(2)
    // どのアクションも文字を足さない
    const words = (p: Painted) => textOf(p).match(/[A-Za-z]{3,}/g)?.sort()
    for (const [ev] of length) expect(words(draw(build(true), new Play().fire(ev).wait(400).shot))).toEqual(words(draw(build(true), new Play().shot)))
  })

  test('R204: 読むとファイルの側を向いて口を動かし、書くと 0.2 秒ためてから弾を撃つ', () => {
    const scene = build(true)
    const [main, read, written] = ['main', 'f:main:/r/design.md', 'f:main:/r/api.ts'].map(id => scene.nodes.find(n => n.id === id)!)
    const side = (n: typeof read) => Math.sign(n!.col - main!.col) as -1 | 1
    const mouths = [250, 350, 500, 650].map(ms => poseOf(new Play().fire({ kind: 'read', file: '/r/design.md' }).wait(ms).story(), side(read), 'stand').art)
    expect(new Set(mouths.map(a => a.join())).size).toBe(2)
    // main の行の、弾の先頭（白い █）
    const shell = (ms: number) => {
      let x = 0
      const at: number[] = []
      for (const r of draw(scene, new Play().fire({ kind: 'write', file: '/r/api.ts' }).wait(ms).shot).rows[main!.row]!) {
        if (r.text.includes('█') && r.color === '#ffffff') at.push(x)
        x += cellsOf(r.text)
      }
      return at.map(c => Math.abs(c - main!.col)).filter(d => d > 7)
    }
    expect(shell(150)).toEqual([])
    expect(Math.max(...shell(400))).toBeLessThan(Math.max(...shell(550)))
    expect(side(written)).not.toBe(0)
  })

  test('R204: 依頼のコインは、ターンの外から始まったときだけ落ちる。コマンドの実行中はロケットに乗り続ける', () => {
    expect(new Play(false).fire({ kind: 'send' }).wait(300).story().kind).toBe('send')
    expect(new Play(true).fire({ kind: 'send' }).wait(300).story().kind).toBe('work')
    const long = new Play().fire({ kind: 'run' }).wait(60_000, true)
    expect(long.story(true).kind).toBe('run')
    // 相手がどちら側にいても、ロケットの進む右を見る
    for (const side of [-1, 0, 1] as const) expect(poseOf(long.story(true), side, 'stand').art).toEqual(clawdArt({ eyes: 'right', isMouthOpen: false, feet: 'stand' }))
    expect(long.story(false).kind).toBe('work')
  })

  test('R205: 重なったら順位の高いものを、同じ順位なら新しいものを演じる。ボタンでは何もしない', () => {
    const order: FxKind[] = ['fail', 'turn', 'task', 'spawn', 'run', 'write', 'read', 'look']
    for (let i = 0; i < order.length; i += 1) expect(new Play().fire(...order.slice(i).map(kind => ({ kind }))).wait(200).story().kind).toBe(order[i])
    const two = new Play().fire({ kind: 'read', file: '/r/a' }).wait(200).fire({ kind: 'read', file: '/r/b' }).wait(100)
    expect(two.story()).toMatchObject({ kind: 'read', t: 0.1, hit: { file: '/r/b' } })
    expect(new Play().fire({ kind: 'press' }).wait(100).story().kind).toBe('work')
    // ほかのエージェントのツールと失敗では動かない
    expect(new Play().fire({ kind: 'read', who: 'a1' }, { kind: 'fail', who: 'a1' }).wait(100).story().kind).toBe('work')
  })

  test('R206: 続けて 5・15・30 回呼ぶと、オーラが青・橙・金になる。数字は出さない', () => {
    const scene = build(true)
    const levels = [4, 5, 14, 15, 29, 30].map(n => auraOf(new Play().fire(...calls(n)).shot.hero.combo))
    expect(levels).toEqual([0, 1, 1, 2, 2, 3])
    for (const [n, level] of [[4, 0], [5, 1], [15, 2], [30, 3]] as const) {
      const p = draw(scene, new Play().fire(...calls(n)).wait(3000).shot)
      const seen = new Set(p.rows.flat().filter(r => /[▀▄]/.test(r.text)).flatMap(r => [r.color, r.bg]))
      expect([1, 2, 3].filter(l => seen.has(hexOf(AURA_INK[l]![0])))).toEqual(level === 0 ? [] : [level])
      expect(textOf(p)).not.toMatch(/\d{1,2}\s*(COMBO|x)/i)
    }
    // オーラの間だけ、体の色が替わって脈打つ
    const main = scene.nodes.find(n => n.id === 'main')!
    const bodies = (n: number) => {
      const seen = new Set<string | undefined>()
      for (let ms = 2000; ms < 3500; ms += 100) {
        let x = 0
        for (const r of draw(scene, new Play().fire(...calls(n)).wait(ms).shot).rows[main.row - 2]!) {
          if (x <= main.col && main.col < x + cellsOf(r.text)) seen.add(r.color)
          x += cellsOf(r.text)
        }
      }
      return seen
    }
    expect([...bodies(4)]).toEqual([hexOf(BODY)])
    for (const n of [5, 15, 30]) {
      expect(bodies(n).size).toBeGreaterThan(1)
      expect(bodies(n).has(hexOf(BODY))).toBe(false) // 体全体が段階の色になる
    }
    // 記録は 16 件までしか残らなくても、30 回まで数える
    const long = new Play()
    for (let i = 0; i < 30; i += 1) long.fire({ kind: 'look' }).wait(500)
    expect(long.shot.hero.combo).toBe(30)
  })

  test('R204・R213: コマンドの実行中は足元のロケットに乗る。オーラの粒は体から離し、足の下にも描かない', () => {
    const scene = build(true)
    const main = scene.nodes.find(n => n.id === 'main')!
    const legs = [-4, -2, 2, 4]
    for (let ms = 1000; ms < 3000; ms += 100) {
      for (const n of [0, 30]) {
        const ride = paintNeon(scene, WIDTH, VIEW, new Play().fire(...calls(n), { kind: 'run' }).wait(ms, true).shot, { isSprite: true, isStill: false, isRunning: true })
        const at = pixelsOf(ride, main)
        // 足は体と同じ色で 2 ドットだけ。その下は、体と似ない白と灰の胴。先は右、炎は左の後ろ
        for (const x of legs) expect([0, 1].map(y => at(x, y))).toEqual([at(0, -6), at(0, -6)])
        for (const x of legs) expect([at(x, 2), at(x, 3)]).toEqual([hexOf([230, 235, 245]), hexOf([154, 165, 190])])
        expect([at(8, 2), at(-10, 2)]).toEqual([hexOf([240, 70, 90]), hexOf([255, 250, 220])])
      }
    }
    const all = Array.from({ length: 41 }, (_, i) => i - 20).flatMap(x => Array.from({ length: 30 }, (_, i) => [x, i - 22] as const))
    const total = [5, 15, 30].map(n => {
      let count = 0
      for (let ms = 1000; ms < 5000; ms += 100) {
        const aura = draw(scene, new Play().fire(...calls(n)).wait(ms).shot)
        const at = pixelsOf(aura, main)
        const lit = all.filter(([x, y]) => at(x, y) !== undefined && !(Math.abs(x) <= 6 && y >= -4 && y <= 3))
        // 体から 1 ドット以上離し、足の下にも描かない
        expect(lit.some(([x, y]) => (Math.abs(x) <= 7 && y >= -7) || y > 3)).toBe(false)
        count += lit.length
      }
      return count
    })
    expect(total[0]).toBeGreaterThan(0)
    expect(total[1]).toBeGreaterThan(total[0]!)
    expect(total[2]).toBeGreaterThan(total[1]!)
  })

  test('R207: 10 秒を超えて空くか、main が失敗すると 0 に戻る。実行中の時間は空きに数えない', () => {
    const five = () => new Play().fire(...calls(5))
    expect(five().wait(10_000).shot.hero.combo).toBe(5)
    expect(five().wait(10_050).shot.hero.combo).toBe(0)
    expect(five().wait(10_050).fire({ kind: 'look' }).shot.hero.combo).toBe(1)
    expect(five().wait(60_000, true).wait(5000).shot.hero.combo).toBe(5)
    expect(five().fire({ kind: 'fail' }).shot.hero.combo).toBe(0)
    expect(five().fire({ kind: 'fail', who: 'a1' }).shot.hero.combo).toBe(5)
    expect(new Play().shot.hero.combo).toBe(0)
  })

  test('R208: 失敗すると 0.3 秒赤くずれてから黒焦げになり、0.34 秒以上空けて点滅して戻る', () => {
    const lookAt = (ms: number) => {
      const pose = poseOf(new Play().fire({ kind: 'fail' }).wait(ms).story(), 0, 'stand')
      const [r, g, b] = pose.tone(BODY)
      return pose.isRed ? 'red' : Math.max(r, g, b) < 60 ? 'char' : 'plain'
    }
    const seen: [string, number][] = []
    for (let ms = 0; ms <= 1300; ms += 50) {
      const now = lookAt(ms)
      if (seen[seen.length - 1]?.[0] !== now) seen.push([now, ms])
    }
    expect(seen.map(s => s[0])).toEqual(['red', 'char', 'plain', 'char', 'plain'])
    expect(seen[1]?.[1]).toBe(300)
    // 元の色と 2 回目の黒焦げが、それぞれ 0.34 秒続く（時計は 50 ms 刻み）
    for (const i of [2, 3]) expect(Math.abs(seen[i + 1]![1] - seen[i]![1] - 340)).toBeLessThan(50)
  })

  test('R209: ターンの間に 10 秒静かなら、3 つの遊びを 6 秒ずつ、2 秒空けて順番に演じる', () => {
    const at = (ms: number) => new Play().wait(ms).story().kind
    expect([9950, 10_000, 15_950, 16_000, 17_950, 18_000, 26_000, 34_000].map(at)).toEqual(['work', 'eat', 'eat', 'work', 'work', 'jump', 'shoot', 'eat'])
    expect(new Play().wait(60_000, true).story().kind).toBe('work') // ツールの実行中は遊ばない
    expect(new Play(false).wait(12_000).story().kind).toBe('sleep')
    // 障害物が体の下（左右 6 桁）を通る間は、浮いている
    for (let ms = 18_000; ms < 24_000; ms += 50) {
      const play = new Play().wait(ms)
      const rows = draw(build(true), play.shot).rows
      const main = build(true).nodes.find(n => n.id === 'main')!
      let x = 0
      for (const r of rows[main.row + 1]!) {
        const isUnder = r.text.includes('█') && Math.abs(x - main.col) <= 5
        if (isUnder) expect(poseOf(play.story(), 0, 'stand').hop).toBe(2)
        x += cellsOf(r.text)
      }
    }
  })

  test('R210: ツールを使うとすぐ遊びをやめ、次は続きの順番から遊ぶ', () => {
    const play = new Play().wait(12_000)
    expect(play.story().kind).toBe('eat')
    expect(play.fire({ kind: 'run' }).story().kind).toBe('run')
    expect(play.wait(10_000).story().kind).toBe('jump')
    expect(play.wait(50, true).story().kind).toBe('work') // 記録が残る前でも、呼び出しが始まればやめる
    expect(play.wait(10_000).story().kind).toBe('shoot')
  })

  test('R211: オーラ・遊び・続いているロケットの間は、毎回の描き直しを求めない', () => {
    for (const play of [new Play().fire(...calls(30)).wait(3000), new Play().wait(12_000), new Play().fire({ kind: 'run' }).wait(5000, true)]) expect(play.stage.isActive()).toBe(false)
  })

  test('R212: サブエージェントの絵は、main のアクションの間も変わらない', () => {
    const scene = build(true)
    const a1 = scene.nodes.find(n => n.id === 'a1')!
    const inks = (shot: Shot) =>
      draw(scene, shot).rows.slice(a1.row - 2, a1.row + 2).flatMap(r => r.filter(x => /[▀▄]/.test(x.text)).map(x => `${x.text}${x.color}${x.bg}`)).filter(s => !s.includes(hexOf(BODY)))
    expect(inks(new Play().fire(...calls(30)).wait(3000).shot)).toEqual(inks(new Play().wait(3000).shot))
    expect(inks(new Play().shot).length).toBeGreaterThan(0)
  })

  test('R183: main のアクションとオーラが重なっても、1 回の描画は 9 万字に収まる', () => {
    const scene = build(true)
    for (const kind of ['turn', 'task', 'fail', 'spawn', 'write'] as const)
      for (let ms = 100; ms < 1700; ms += 200) expect(sizeOf(draw(scene, new Play().fire(...calls(30), { kind, file: '/r/api.ts' }).wait(ms).shot).rows)).toBeLessThanOrEqual(MAX_CHARS)
  })
})
