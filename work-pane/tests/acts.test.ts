// コマンドの用途の見分けと、用途ごとの Clawd のアクション・金色のテスト。名前の R・T 番号は .scratch/work-pane/spec.md を指す。値はすべて架空のもの。
import { describe, expect, test } from 'claude-code/testing'

import type { MapNode } from '../hooks/map'
import { cellsOf } from '../hooks/model'
import type { Painted, View } from '../hooks/raster'
import { buildScene } from '../hooks/scene'
import { launch } from '../hooks/neon/burst'
import { BUGS, bugOf } from '../hooks/neon/gear'
import { gold, hexOf, INK, mix } from '../hooks/neon/color'
import { callingOf, endOf, finaleOf, foremost, isDetached, isRareAt, LEVEL, Stage, startOf } from '../hooks/neon/fx'
import type { Running, Shot } from '../hooks/neon/fx'
import { poseOf, scenarioOf } from '../hooks/neon/hero'
import { sizeOf } from '../hooks/neon/canvas'
import { MAX_CHARS, paintNeon } from '../hooks/neon/paint'
import { place } from '../hooks/neon/place'
import { usesOf } from '../hooks/neon/shell'
import { parseShow, SHOW_HELP, SHOWS } from '../hooks/neon/show'
import type { Fx, FxKind } from '../types'

const BODY = '#dd7755' // #d97757 を 16 段に丸めた色
const VIEW: View = { focus: null, frame: 0, flashes: {}, beats: {}, grows: {}, ghosts: [], isMotionReduced: false }
const MAIN_NODE: MapNode = { id: 'main', mark: { kind: 'text', text: '●', color: 'claude' }, label: 'main', touches: [], badge: { label: '編集中', color: 'warning' }, calls: [] }
const scene = place(buildScene(MAIN_NODE, [], 85, 0, new Map(), null, 0), new Map(), { rows: 40, isFill: true })!
const main = scene.nodes.find(n => n.id === 'main')!

type Ev = Omit<Fx, 'seq' | 'at' | 'who'> & { who?: string; at?: number }
/** 時計を 50 ms ずつ進めながら出来事を起こす */
class Play {
  readonly stage = new Stage()
  private readonly list: Fx[] = []
  ms = 0
  constructor(public isBusy = true) {
    this.stage.absorb([], 0)
    this.stage.advance(0, isBusy)
  }
  fire(ev: Ev): this {
    this.list.push({ who: 'main', at: 0, ...ev, seq: this.list.length + 1 })
    this.stage.absorb(this.list, this.ms)
    return this
  }
  wait(ms: number, calling: Running | 'other' | null = null): this {
    for (const end = this.ms + ms; this.ms < end; ) this.stage.advance((this.ms += 50), this.isBusy, calling)
    return this
  }
  get shot(): Shot {
    return this.stage.at(this.ms)
  }
  story(running: Running | null = null) {
    return scenarioOf(this.shot, 'main', { isInTurn: this.isBusy, running })
  }
}
const draw = (play: Play, running: Running | null = null, isStill = false) => paintNeon(scene, 85, VIEW, play.shot, { isSprite: true, isStill, running })
/** 図に出ている色 */
const inksOf = (p: Painted) => new Set(p.rows.flat().flatMap(r => [r.color, r.bg]))
/** main の右（10〜30 桁）に描かれた色 */
function rightInks(p: Painted): Set<string | undefined> {
  const seen = new Set<string | undefined>()
  for (const runs of p.rows.slice(main.row - 9, main.row + 3)) {
    let x = 0
    for (const r of runs) {
      const w = cellsOf(r.text)
      if (x + w > main.col + 10 && x < main.col + 30) seen.add(r.color).add(r.bg)
      x += w
    }
  }
  return seen
}
const bash = (command: string) => ({ start: startOf('Bash', { command }), end: endOf('Bash', { command }, null) })

describe('コマンドの用途', () => {
  test('R237: テスト・検査、インストール・ビルド、commit、push を見分ける', () => {
    const cases: [string, string[]][] = [
      ['npx vitest run', ['test']],
      ['node_modules/.bin/jest@29 --ci', ['test']],
      ['CI=1 npm run test:unit', ['test']],
      ['npm run lint', ['test']],
      ['cargo check', ['test']],
      ['./node_modules/.bin/tsc -p app', ['test']],
      ['scripts/check.sh work-pane 2>&1 | tail -8', ['test']],
      ['npm install vitest', ['build']],
      ['pnpm i', ['build']],
      ['npm ci', ['build']],
      ['uv sync', ['build']],
      ['npm run build', ['build']],
      ['docker build .', ['build']],
      ['make', ['build']],
      ['make test', ['test']],
      ['git commit -m "x"', ['commit']],
      ['git -C /repo -c user.name=a commit -F -', ['commit']],
      ['rtk git push origin main', ['push']],
      ['npm test && git add . && git commit -m "x" && git push', ['test', 'commit', 'push']],
      ['(cd app; git push)', ['push']],
    ]
    for (const [command, uses] of cases) expect([command, [...usesOf(command)]]).toEqual([command, uses])
  })

  test('R237: 名前が出てくるだけのもの・引用や heredoc の中・dry-run は数えない', () => {
    for (const command of [
      'ls',
      'git status',
      'git log --grep push',
      'git stash push',
      'git push --dry-run',
      'git checkout -b test',
      'grep -rn test src',
      'cat build/out.txt',
      'echo "git push && npm test"',
      "echo 'x'; rg 'vitest' .",
      'node -e "run(); npm test && git push"',
      "cat <<'EOF' > a.md\nnpm test\ngit push\nEOF",
      'if test -f a; then ls; fi',
      'npm uninstall vitest',
      'gh pr checks 1',
      '',
    ])
      expect([command, [...usesOf(command)]]).toEqual([command, []])
    expect([...usesOf('git commit -F - <<EOF\ngit push\nEOF')]).toEqual(['commit'])
  })

  test('R238・R239・T1〜T5: 始めたときと成功したときに、用途に当たる出来事を 1 つずつ決める', () => {
    const [t, b, c, p] = ['npm test', 'npm run build', 'git commit -m x', 'git push']
    const table: [string, FxKind, FxKind | null][] = [
      [`${t} && ${p}`, 'test', 'push'], // T1
      [`${b} && ${t} && ${c} && ${p}`, 'test', 'push'], // T1
      [`${t} && ${c}`, 'test', 'commit'], // T2
      [t, 'test', 'pass'], // T3
      [`${b} && ${t}`, 'test', 'pass'], // T3
      [b, 'build', null], // T4
      [`${b} && ${c}`, 'build', 'commit'], // T4
      [`${b} && ${c} && ${p}`, 'build', 'push'], // T4
      ['ls', 'run', null], // T5
      [c, 'run', 'commit'], // T5
      [`${c} && ${p}`, 'run', 'push'], // T5
    ]
    for (const [command, start, end] of table) expect([command, bash(command)]).toEqual([command, { start, end }])
  })

  test('R161: ブラウザ操作・質問・タスクの作成にも、専用の出来事がある', () => {
    for (const tool of ['mcp__playwright__browser_click', 'mcp__claude-in-chrome__navigate', 'mcp__plugin_playwright_playwright__browser_click']) expect(endOf(tool, {}, null)).toBe('browse')
    expect(endOf('mcp__docs__search', {}, null)).toBe('look')
    expect([startOf('AskUserQuestion', {}), endOf('AskUserQuestion', {}, null)]).toEqual(['ask', null])
    expect([startOf('TaskCreate', {}), endOf('TaskCreate', {}, null)]).toEqual([null, 'plan'])
    expect((['pass', 'test', 'build', 'commit', 'push', 'ask', 'browse', 'plan'] as const).map(k => LEVEL[k])).toEqual(['medium', 'medium', 'medium', 'large', 'large', 'small', 'small', 'small'])
  })

  test('R240: 頼んだものも、時間切れで回ったものも、バックグラウンドとみなす', () => {
    expect(isDetached({ run_in_background: true }, {})).toBe(true)
    expect(isDetached({}, { stdout: '', backgroundTaskId: 'b1' })).toBe(true)
    for (const result of [{ stdout: '' }, undefined, null, 'x']) expect(isDetached({}, result)).toBe(false)
  })
})

describe('用途ごとのアクション', () => {
  test('R204: 決めた長さだけ演じて足踏み（2 秒を過ぎていれば雲。R258）に戻る。2 ドットより高く浮かず、文字も足さない', () => {
    const words = (p: Painted) => p.rows.map(r => r.map(x => x.text).join('')).join('\n').match(/[A-Za-z?]+/g)?.sort()
    const plain = words(draw(new Play()))
    const length: [FxKind, number][] = [['push', 2800], ['commit', 2000], ['pass', 1600], ['ask', 600], ['test', 1200], ['build', 1200], ['browse', 1100], ['plan', 1400]]
    for (const [kind, ms] of length) {
      const play = new Play().fire({ kind }).wait(ms - 50)
      expect(play.story().kind).toBe(kind)
      expect(play.wait(50).story().kind).toBe(ms >= 2000 ? 'think' : 'work')
      for (let at = 0; at < ms; at += 50) {
        const now = new Play().fire({ kind }).wait(at)
        expect(poseOf(now.story(), 0, 'stand').hop).toBeLessThanOrEqual(2)
        if (at % 200 === 0) expect(words(draw(now))).toEqual(plain)
      }
    }
  })

  test('R205: 新しいアクションも、表の順位で優先する', () => {
    const order: FxKind[] = ['turn', 'task', 'push', 'commit', 'pass', 'spawn', 'ask', 'test', 'build', 'run', 'write', 'read', 'browse', 'plan', 'look']
    for (let i = 1; i < order.length; i += 1) expect(new Play().fire({ kind: order[i - 1]! }).fire({ kind: order[i]! }).wait(100).story().kind).toBe(order[i - 1]!)
  })

  test('R204: 小道具を Clawd の右に描く。動きを減らす設定では描かない（R182）', () => {
    const seen: [FxKind, number, string][] = [
      ['pass', 100, hexOf(mix([255, 225, 60], INK.white, 0.7))], // 爆発する前の、白く光った虫
      ['commit', 300, hexOf([126, 70, 40])], // 宝箱
      ['push', 1000, hexOf([170, 90, 255])], // UFO
      ['build', 900, hexOf([255, 225, 60])], // 2 つ目のブロック（1 つ目の水色は、タグの色と同じ）
      ['browse', 300, hexOf([110, 118, 150])], // 窓
      ['plan', 700, hexOf([80, 255, 150])], // 芽
    ]
    for (const [kind, ms, ink] of seen) {
      const play = new Play().fire({ kind }).wait(ms)
      expect([kind, rightInks(draw(play)).has(ink)]).toEqual([kind, true])
      expect([kind, inksOf(draw(play, null, true)).has(ink)]).toEqual([kind, false])
    }
    const lit = hexOf([187, 153, 51])
    expect(inksOf(draw(new Play().fire({ kind: 'ask' }).wait(300))).has(lit)).toBe(true)
  })

  test('R255: 飛び去る UFO は、図の幅に関わらず止まらずに進み、0.7 秒で図の外へ出る', () => {
    for (const width of [85, 140]) {
      const wide = place(buildScene(MAIN_NODE, [], width, 0, new Map(), null, 0), new Map(), { rows: 40, isFill: true })!
      /** UFO の本体の、いちばん左の桁。見えなければ null */
      const leftAt = (ms: number): number | null => {
        const painted = paintNeon(wide, width, VIEW, new Play().fire({ kind: 'push' }).wait(ms).shot, { isSprite: true, isStill: false })
        const lefts = painted.rows.flatMap(runs => {
          let x = 0
          return runs.flatMap(r => {
            const at = x
            x += cellsOf(r.text)
            return [r.color, r.bg].includes(hexOf([170, 90, 255])) ? [at] : []
          })
        })
        return lefts.length === 0 ? null : Math.min(...lefts)
      }
      const flight = [1700, 1800, 1900, 2000, 2050].map(leftAt)
      expect(flight.every((x, i) => x !== null && (i === 0 || x > flight[i - 1]!))).toBe(true)
      // 図の途中では消えず、右端の近くまで見えている
      const seen = [2050, 2100, 2150, 2200].map(leftAt).filter(x => x !== null)
      expect(Math.max(...seen)).toBeGreaterThan(width - 16)
      for (let ms = 2200; ms < 2800; ms += 100) expect([width, ms, leftAt(ms)]).toEqual([width, ms, null])
    }
  })

  test('R241: 同時に動いているツールからは、質問・テスト・ビルド・ほかのコマンドの順で選ぶ', () => {
    expect(foremost([])).toBeNull()
    expect(foremost(['other'])).toBe('other')
    expect(foremost(['other', 'run', 'build'])).toBe('build')
    expect(foremost(['run', 'test', 'build'])).toBe('test')
    expect(foremost(['test', 'ask'])).toBe('ask')
    expect([callingOf('Bash', { command: 'npm test' }), callingOf('Agent', {}), callingOf('Read', {})]).toEqual(['test', 'other', 'other'])
  })

  test('R242: 実行中は続け、出来事の長さを過ぎても動きが飛ばない。終わればやめる', () => {
    for (const kind of ['ask', 'test', 'build'] as const) {
      const play = new Play().wait(3350).fire({ kind })
      for (let ms = 50; ms <= 5000; ms += 50) {
        const now = play.wait(50, kind).story(kind)
        expect(now.kind).toBe(kind)
        expect(Math.abs((now as { t: number }).t - ms / 1000)).toBeLessThan(0.001)
      }
      expect(play.story().kind).toBe('work')
      expect(new Play().wait(500).story(kind).kind).toBe(kind) // 途中から描き始めた図でも演じる
    }
  })

  test('R252・R253: 光は 0.3 秒でつき、質問の間は続き、終わると 0.8 秒で一方向に薄れる', () => {
    const play = new Play().fire({ kind: 'ask' })
    const next = (calling: Running | null) => play.wait(50, calling).shot.hero.light
    const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.001)
    for (let ms = 50; ms <= 300; ms += 50) near(next('ask'), ms / 300)
    for (let ms = 0; ms < 5000; ms += 50) near(next('ask'), 1)
    expect(play.stage.isActive()).toBe(false) // ついたままの間は、毎回は描き直さない
    for (let ms = 50; ms <= 800; ms += 50) {
      near(next(null), 1 - ms / 800)
      expect(play.stage.isActive()).toBe(ms < 800)
    }
    // 消える途中でまた質問が出たら、今の明るさから続ける
    play.fire({ kind: 'ask' }).wait(600, 'ask').wait(400)
    near(next('ask'), 0.5 + 50 / 300)
  })

  test('R253: 次のアクションを待たせず、光はそのうしろで薄れる', () => {
    const play = new Play().fire({ kind: 'ask' }).wait(1000, 'ask').fire({ kind: 'test' }).wait(100, 'test')
    expect(play.story('test').kind).toBe('test')
    expect(play.shot.hero.light).toBeGreaterThan(0.5)
    expect(BUG_INKS.some(ink => rightInks(draw(play, 'test')).has(ink))).toBe(true)
    // 光だけの色の数が、薄れるほど減り、最後は 0 になる
    const beam = (p: Painted) => p.rows.slice(0, main.row - 4).flat().filter(r => /[░▒]/.test(r.text)).length
    expect(beam(draw(play, 'test'))).toBeGreaterThan(0)
    expect(beam(draw(play.wait(800, 'test'), 'test'))).toBe(0)
  })

  test('R254: 光は足の行で止まり、タグの行には何も足さない', () => {
    const lit = draw(new Play().fire({ kind: 'ask' }).wait(500, 'ask'), 'ask')
    const text = (row: number) => lit.rows[row]!.map(r => r.text).join('')
    const tag = lit.rows.findIndex(r => r.some(x => x.text.includes('main')))
    expect(/[░▒▓]/.test(text(tag - 1))).toBe(true)
    for (let row = tag; row < lit.rows.length; row += 1) expect(/[░▒▓]/.test(text(row))).toBe(false)
  })

  test('R243: テストの失敗だけ、虫に撃たれてから黒焦げになる', () => {
    const bug = hexOf(INK.yellow) // テストの始まりを見ていないときは、まるい虫
    expect(rightInks(draw(new Play().fire({ kind: 'fail', isTest: true }).wait(100))).has(bug)).toBe(true)
    expect(rightInks(draw(new Play().fire({ kind: 'fail' }).wait(100))).has(bug)).toBe(false)
    expect(new Play().fire({ kind: 'fail', isTest: true }).wait(100).story()).toMatchObject({ kind: 'fail', isTest: true })
  })
})

/** 虫ごとの、ほかに使わない色（まるい虫・てんとう虫・いも虫） */
const BUG_INKS = ([[255, 225, 60], [110, 118, 150], [80, 255, 150]] as const).map(c => hexOf([...c]))
/** その虫が出る、出来事の時刻 */
const timeOf = (bug: number) => Array.from({ length: 200 }, (_, at) => at).find(at => new Play().fire({ kind: 'test', at }).shot.hero.bug === bug)!

describe('テストの虫と、重なる順', () => {
  test('R256: 3 種類の小さな虫から 1 匹を選び、通っても落ちても同じ虫が演じる', () => {
    expect([0, 0.34, 0.67, 0.999].map(bugOf)).toEqual([0, 1, 2, 2])
    for (const art of BUGS.flat()) expect([art.length <= 6, art.every(l => l.length === art[0].length && l.length <= 9)]).toEqual([true, true])
    const counts = [0, 0, 0]
    for (let at = 0; at < 3000; at += 1) counts[new Play().fire({ kind: 'test', at: 1_790_000_000_000 + at * 7919 }).shot.hero.bug]! += 1
    expect(counts.every(n => n > 800 && n < 1200)).toBe(true) // どれも同じくらい出る
    for (const bug of [0, 1, 2]) {
      const only = (p: Painted) => BUG_INKS.map(ink => rightInks(p).has(ink))
      const want = [0, 1, 2].map(i => i === bug)
      const play = new Play().fire({ kind: 'test', at: timeOf(bug) }).wait(1500, 'test')
      expect(only(draw(play, 'test'))).toEqual(want)
      expect(play.fire({ kind: 'pass' }).shot.hero.bug).toBe(bug)
      const failed = new Play().fire({ kind: 'test', at: timeOf(bug) }).wait(1500, 'test').fire({ kind: 'fail', isTest: true }).wait(900)
      expect(only(draw(failed))).toEqual(want)
    }
  })

  test('R257: 小道具はほかのノードより手前、main の名前より後ろに描く。光はほかのノードの後ろに描く', () => {
    const agentOf = (id: string): MapNode => ({ id, mark: { kind: 'spin' }, label: 'Explore a1', touches: [], kind: 'agent', type: 'Explore', badge: { label: '調査中', color: 'suggestion' }, calls: [] })
    const slots = new Map([['a1', 0]])
    const crowded = place(buildScene(MAIN_NODE, [agentOf('a1')], 85, 0, slots, null, 0), slots, { rows: 24, isFill: false })!
    const alone = place(buildScene(MAIN_NODE, [], 85, 0, new Map(), null, 0), new Map(), { rows: 40, isFill: true })!
    /** 指定の色のあるマス。main からの位置で返す */
    const cells = (s: typeof crowded, play: Play, ink: string) => {
      const at = s.nodes.find(n => n.id === 'main')!
      const found = new Set<string>()
      paintNeon(s, 85, VIEW, play.shot, { isSprite: true, isStill: false }).rows.forEach((runs, y) => {
        let x = 0
        for (const r of runs) for (const ch of r.text) {
          if (r.bg === ink || (r.color === ink && ch !== ' ')) found.add(`${x - at.col},${y - at.row}`)
          x += cellsOf(ch)
        }
      })
      return found
    }
    const [ufo, body] = [hexOf([170, 90, 255]), hexOf([255, 60, 200])]
    const push = () => new Play().fire({ kind: 'push' }).wait(1200)
    const seen = cells(crowded, push(), ufo)
    const wanted = [...cells(alone, push(), ufo)]
    expect(wanted.length).toBeGreaterThan(10)
    expect(wanted.filter(c => !seen.has(c))).toEqual([])
    // エージェントは UFO の分だけ隠れ、質問の光では隠れない
    expect(cells(crowded, push(), body).size).toBeLessThan(cells(crowded, new Play().wait(1200), body).size)
    // 5 体目は main の真上に来て、光と重なる
    const five = new Map(['a1', 'a2', 'a3', 'a4', 'a5'].map((id, i) => [id, i]))
    const full = place(buildScene(MAIN_NODE, [...five.keys()].map(agentOf), 85, 0, five, null, 0), five, { rows: 40, isFill: true })!
    const lit = cells(full, new Play().fire({ kind: 'ask' }).wait(2500, 'ask'), body)
    expect([...cells(full, new Play().wait(2500), body)].filter(c => !lit.has(c))).toEqual([])
    for (const kind of ['push', 'commit', 'build', 'pass', 'test', 'browse', 'plan'] as const)
      for (let ms = 100; ms < 1000; ms += 200) expect([kind, draw(new Play().fire({ kind }).wait(ms)).rows.some(r => r.some(x => x.text.includes('main')))]).toEqual([kind, true])
  })
})

describe('考えごとの雲', () => {
  const DOT = hexOf([40, 90, 170])
  /** 雲の白のマスの数と、点のドットの数。Clawd の右だけを数える */
  const cloudOf = (p: Painted) => {
    let [white, dots] = [0, 0]
    for (const runs of p.rows.slice(0, main.row)) {
      let x = 0
      for (const r of runs) for (const ch of r.text) {
        if (x > main.col + 6 && x < main.col + 28 && (r.bg === '#ffffff' || (ch === '▀' && r.color === '#ffffff'))) white += 1
        dots += (r.bg === DOT ? 1 : 0) + (r.color === DOT && ch !== ' ' ? 1 : 0) // 1 マスに上下 2 ドット
        x += cellsOf(ch)
      }
    }
    return { white, dots }
  }

  test('R258: ターンの間に 2 秒静かなら雲を出し、点を 1 つずつ増やす。ツールの実行中とターンの外では出さない', () => {
    expect([1950, 2000, 9950].map(ms => new Play().wait(ms).story().kind)).toEqual(['work', 'think', 'think'])
    expect(cloudOf(draw(new Play().wait(1950))).white).toBe(0)
    const dots = [2300, 2600, 3100, 3600, 4100].map(ms => cloudOf(draw(new Play().wait(ms))).dots)
    expect(dots).toEqual([0, 4, 8, 12, 0])
    expect(new Play().wait(5000, 'other').shot.hero.cloud).toBe(0)
    expect(new Play(false).wait(5000).shot.hero.cloud).toBe(0)
    expect(cloudOf(draw(new Play().wait(5000), null, true)).white).toBe(0) // R182
  })

  test('R259: 0.3 秒でふくらみ、次のアクションを待たせずに 0.3 秒でしぼむ', () => {
    const grown = [2100, 2200, 2300].map(ms => cloudOf(draw(new Play().wait(ms))).white)
    expect(grown[0]).toBeGreaterThan(0)
    expect([grown[1]! > grown[0]!, grown[2]! > grown[1]!]).toEqual([true, true])
    const play = new Play().wait(5000).fire({ kind: 'read' })
    expect(play.story().kind).toBe('read')
    const sizes = [100, 100, 100].map(ms => play.wait(ms).shot.hero.cloud)
    expect(sizes[0]).toBeGreaterThan(sizes[1]!)
    expect([sizes[1]! > 0, sizes[2]! < 1e-9]).toEqual([true, true])
    // しぼみ切るまでは毎回描き直し、出たままの間は求めない（R211）
    expect([new Play().wait(2100), new Play().wait(5000), new Play().wait(5000).wait(100, 'other')].map(p => p.stage.isActive())).toEqual([true, false, true])
    expect(new Play().wait(10_300).shot.hero.cloud).toBeLessThan(1e-9) // 遊びに移ってもしぼむ
  })

  test('R258: 雲はエージェントの絵と名前より手前に描く。main だけの低い帯でも欠けない', () => {
    const agent: MapNode = { id: 'a1', mark: { kind: 'spin' }, label: 'Explore a1', touches: [], kind: 'agent', type: 'Explore', badge: { label: '調査中', color: 'suggestion' }, calls: [] }
    const dotsIn = (nodes: MapNode[]) => {
      const slots = new Map(nodes.map((n, i) => [n.id, i]))
      const band = place(buildScene(MAIN_NODE, nodes, 85, 0, slots, null, 0), slots, { rows: 24, isFill: false })!
      const shades = paintNeon(band, 85, VIEW, new Play().wait(3600).shot, { isSprite: true, isStill: false }).rows.flat()
      return shades.reduce((n, r) => n + cellsOf(r.text) * ((r.bg === DOT ? 1 : 0) + (r.color === DOT && r.text.trim() !== '' ? 1 : 0)), 0)
    }
    expect([dotsIn([]), dotsIn([agent])]).toEqual([12, 12])
  })

  test('R247・R258: /work think は、ターンの外でも雲を出して、終わるとしぼむ', () => {
    const play = new Play(false).fire({ kind: 'think', holdMs: 5000 }).wait(1000)
    expect([play.story().kind, play.shot.hero.cloud]).toEqual(['think', 1])
    expect(play.wait(4000).story().kind).toBe('sleep')
    expect(play.wait(300).shot.hero.cloud).toBeLessThan(1e-9)
  })
})

describe('金色の当たり', () => {
  test('R244: 大の出来事だけが 5% で当たる', () => {
    expect([0, 0.0499, 0.05, 0.99].map(n => isRareAt('push', n))).toEqual([true, true, false, false])
    for (const kind of Object.keys(LEVEL) as FxKind[]) expect([kind, isRareAt(kind, 0)]).toEqual([kind, LEVEL[kind] === 'large'])
  })

  test('R245: 小道具・火花・花火が金色になり、体の色と花火の数・間隔は変わらない', () => {
    for (const [kind, ink] of [['push', [170, 90, 255]], ['commit', [126, 70, 40]]] as const) {
      const [plain, rare] = [false, true].map(isRare => draw(new Play().fire({ kind, isRare }).wait(900))) // 出来事の白い光が、体から消えたころ
      expect([rightInks(plain!).has(hexOf(ink)), rightInks(rare!).has(hexOf(ink))]).toEqual([true, false])
      expect(rightInks(rare!).has(hexOf(gold(ink)))).toBe(true)
      expect(inksOf(rare!).has(BODY)).toBe(true)
    }
    // 今あるアクションも同じ規則で金になる（光の柱の黄が、金の濃淡に替わる）
    const pillar = (isRare: boolean) => inksOf(draw(new Play().fire({ kind: 'task', isRare }).wait(300)))
    expect(pillar(true)).not.toEqual(pillar(false))
    const [a, b] = [launch([], 3, 4, 0), launch([], 3, 4, 0, { isRare: true })]
    expect(b.map(x => x.at)).toEqual(a.map(x => x.at))
    expect(b.every(x => x.isRare === true && x.reach === 1)).toBe(true)
    const [r, g, bl] = gold(INK.violet)
    expect(r > g && g > bl).toBe(true)
  })

  test('R183: 新しいアクションが、金色とオーラに重なっても、1 回の描画は 9 万字に収まる', () => {
    for (const kind of ['push', 'commit', 'pass', 'test', 'build', 'ask', 'browse', 'plan'] as const) {
      for (const ms of [300, 1200, 2000]) {
        const play = new Play()
        for (let i = 0; i < 30; i += 1) play.fire({ kind: 'look' })
        expect(sizeOf(draw(play.fire({ kind, isRare: true, holdMs: 2800 }).wait(ms)).rows)).toBeLessThanOrEqual(MAX_CHARS)
      }
    }
  })

  test('R246: commit と push の花火と火花は、ふたが閉まるとき・飛び去るときに出す', () => {
    expect([finaleOf('commit'), finaleOf('push'), finaleOf('task')]).toEqual([0.95, 1.5, 0])
    for (const kind of ['commit', 'push'] as const) expect(new Play().fire({ kind }).shot.bursts[0]?.at).toBe(finaleOf(kind) * 1000)
    // 前の出来事の、まだ開いている花火を早く消さない
    expect(launch(launch([], 1, 1, 0), 2, 1, 1000, { delay: 1500 }).map(x => x.at)).toEqual([0, 2500])
  })
})

describe('/work で演じる', () => {
  test('R247・R248: 名前と gold を読む。形の違うものは読めないと返す', () => {
    expect([parseShow(''), parseShow('  ')]).toEqual([null, null])
    expect(parseShow(' Push ')).toEqual({ kind: 'push', isRare: false })
    expect(parseShow('push GOLD')).toEqual({ kind: 'push', isRare: true })
    for (const args of ['x', 'push silver', 'test gold', 'push gold now', 'fail']) expect([args, parseShow(args)]).toEqual([args, 'unknown'])
    for (const name of SHOWS) expect(SHOW_HELP).toContain(name)
  })

  test('R247: 続けるアクションは、頼まれた長さだけ演じる。ターンの外でも演じる', () => {
    const play = new Play(false).fire({ kind: 'test', holdMs: 3600 }).wait(3550)
    expect([play.story().kind, play.stage.isActive()]).toEqual(['test', true])
    expect(play.wait(50).story().kind).toBe('sleep')
  })
})
