// コマンドの用途の見分けと、用途ごとの Clawd のアクション・金色のテスト。名前の R・T 番号は .scratch/work-pane/spec.md を指す。値はすべて架空のもの。
import { describe, expect, test } from 'claude-code/testing'

import type { MapNode } from '../hooks/map'
import { cellsOf } from '../hooks/model'
import type { Painted, View } from '../hooks/raster'
import { buildScene } from '../hooks/scene'
import { launch } from '../hooks/neon/burst'
import { BUGS, freeSpots, SPOTS, waveOf } from '../hooks/neon/foes'
import { gold, hexOf, INK, mix } from '../hooks/neon/color'
import { callingOf, endOf, finaleOf, foremost, isDetached, isRareAt, LEVEL, Stage, startOf } from '../hooks/neon/fx'
import type { Running, Shot } from '../hooks/neon/fx'
import { clawdArt } from '../hooks/neon/clawd'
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
  test('R204: 決めた長さだけ演じて足踏み（2 秒を過ぎていれば雲。R258）に戻る。節目（R284）のほかは 2 ドットより高く浮かず、文字も足さない', () => {
    const words = (p: Painted) => p.rows.map(r => r.map(x => x.text).join('')).join('\n').match(/[A-Za-z?]+/g)?.sort()
    const plain = words(draw(new Play()))
    const length: [FxKind, number][] = [['push', 3800], ['commit', 2200], ['pass', 1600], ['ask', 600], ['test', 1200], ['build', 1200], ['browse', 1100], ['plan', 1400]]
    for (const [kind, ms] of length) {
      const play = new Play().fire({ kind }).wait(ms - 50)
      expect(play.story().kind).toBe(kind)
      expect(play.wait(50).story().kind).toBe(ms >= 2000 ? 'think' : 'work')
      for (let at = 0; at < ms; at += 50) {
        const now = new Play().fire({ kind }).wait(at)
        expect(poseOf(now.story(), 0, 'stand').hop).toBeLessThanOrEqual(kind === 'commit' ? 5 : 2)
        if (at % 200 === 0) expect(words(draw(now))).toEqual(plain)
      }
    }
  })

  test('R205: 新しいアクションも、表の順位で優先する', () => {
    const order: FxKind[] = ['turn', 'task', 'push', 'commit', 'pass', 'spawn', 'ask', 'test', 'build', 'run', 'write', 'read', 'browse', 'plan', 'look']
    for (let i = 1; i < order.length; i += 1) expect(new Play().fire({ kind: order[i - 1]! }).fire({ kind: order[i]! }).wait(100).story().kind).toBe(order[i - 1]!)
  })

  test('R204: 小道具を Clawd の右（push の UFO は左）に描く。動きを減らす設定では描かない（R182）', () => {
    const seen: [FxKind, number, string][] = [
      ['commit', 300, hexOf([126, 70, 40])], // 宝箱
      ['push', 1000, hexOf([170, 90, 255])], // UFO
      ['build', 1150, hexOf([255, 60, 200])], // 2 つ目のブロック（1 つ目の水色は、タグの色と同じ）
      ['browse', 300, hexOf([110, 118, 150])], // 窓
      ['plan', 700, hexOf([80, 255, 150])], // 芽
    ]
    for (const [kind, ms, ink] of seen) {
      const play = new Play().fire({ kind }).wait(ms)
      expect([kind, (kind === 'push' ? inksOf : rightInks)(draw(play)).has(ink)]).toEqual([kind, true])
      expect([kind, inksOf(draw(play, null, true)).has(ink)]).toEqual([kind, false])
    }
    const lit = hexOf([187, 153, 51])
    expect(inksOf(draw(new Play().fire({ kind: 'ask' }).wait(300))).has(lit)).toBe(true)
  })

  test('R255・R289: 飛び去る UFO は、図の幅に関わらず止まらずに左へ進み、会話の余白が無ければ 0.7 秒で図の外へ出る', () => {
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
      const flight = [1500, 1600, 1700, 1800].map(leftAt)
      expect(flight.every((x, i) => x !== null && (i === 0 || x < flight[i - 1]!))).toBe(true)
      // 図の途中では消えず、左端まで見えている
      const seen = [1900, 1950, 2000, 2050, 2100, 2150].map(leftAt).filter(x => x !== null)
      expect(Math.min(...seen)).toBeLessThan(6)
      for (let ms = 2250; ms < 3800; ms += 100) expect([width, ms, leftAt(ms)]).toEqual([width, ms, null])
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
    expect(dotsOf(draw(play, 'test'), BUG_INKS).length).toBeGreaterThan(0)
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
    const bugs = (isTest: boolean) => dotsOf(draw(new Play().fire(isTest ? { kind: 'fail', isTest } : { kind: 'fail' }).wait(600)), BUG_INKS).length
    expect([bugs(true) > 0, bugs(false)]).toEqual([true, 0]) // テストの始まりを見ていなくても出る
    expect(new Play().fire({ kind: 'fail', isTest: true }).wait(100).story()).toMatchObject({ kind: 'fail', isTest: true })
  })
})

/** 虫ごとの、ほかに使わない色（まるい虫・てんとう虫・いも虫） */
const BUG_INKS = ([[255, 225, 60], [110, 118, 150], [80, 255, 150]] as const).map(c => hexOf([...c]))
/** 図の中で、その色が付いたドットの位置（main の中心から） */
function dotsOf(p: Painted, inks: readonly string[]): { x: number; y: number }[] {
  return p.rows.flatMap((runs, row) => {
    let x = -main.col
    return runs.flatMap(r =>
      [...r.text].flatMap(ch => {
        const at = x
        x += cellsOf(ch)
        const [up, down] = ch === '▀' ? [r.color, r.bg] : ch === '▄' ? [r.bg, r.color] : [undefined, undefined]
        return [up, down].flatMap((ink, d) => (ink !== undefined && inks.includes(ink) ? [{ x: at, y: (row - main.row) * 2 + d }] : []))
      }),
    )
  })
}
const agentOf = (id: string): MapNode => ({ id, mark: { kind: 'spin' }, label: 'Explore a1', touches: [], kind: 'agent', type: 'Explore', badge: { label: '調査中', color: 'suggestion' }, calls: [] })
/** 最初の組が n 匹になる、テストの時刻 */
const timeOf = (n: number) => Array.from({ length: 400 }, (_, at) => at).find(at => waveOf(new Play().fire({ kind: 'test', at }).shot.hero.huntSeed, 0, SPOTS).length === n)!

describe('テストの虫と、重なる順', () => {
  test('R256・R262: 種類は続けて同じにならず、4 回に 1 回だけ 2〜3 匹が別々の方向に出る', () => {
    for (const art of BUGS.flat()) expect([art.length <= 6, art.every(l => l.length === art[0].length && l.length <= 9)]).toEqual([true, true])
    const [sizes, kinds] = [[0, 0, 0, 0], [0, 0, 0]]
    for (let seed = 0; seed < 300; seed += 1) {
      let last = -1
      for (let k = 0; k < 10; k += 1) {
        const wave = waveOf(seed * 31, k, SPOTS)
        expect(new Set(wave.map(f => f.spot)).size).toBe(wave.length)
        expect(wave[0]!.bug).not.toBe(last)
        last = wave[0]!.bug
        sizes[wave.length]! += 1
        kinds[last]! += 1
      }
    }
    expect([sizes[1]! > 2100 && sizes[1]! < 2400, sizes[2]! > 280, sizes[3]! > 280]).toEqual([true, true, true])
    expect(kinds.every(n => n > 800 && n < 1200)).toBe(true)
    expect(waveOf(7, 0, SPOTS)).toEqual(waveOf(7, 0, SPOTS)) // 描き直しても同じ
  })

  test('R261: 空いている方向だけから選び、続けて同じ方向には出さない。空きが無ければ右に出す', () => {
    const free = [SPOTS[1]!, SPOTS[4]!, SPOTS[6]!]
    const seen = new Set<unknown>()
    for (let seed = 0; seed < 100; seed += 1) for (let k = 0; k < 6; k += 1) {
      const wave = waveOf(seed, k, free)
      wave.forEach(f => seen.add(f.spot))
      expect(wave.every(f => free.includes(f.spot))).toBe(true)
      expect(waveOf(seed, k + 1, free)[0]!.spot).not.toBe(wave[0]!.spot)
    }
    expect(seen.size).toBe(3)
    expect(waveOf(1, 0, []).map(f => f.spot)).toEqual([SPOTS[0]!])
    // 右の虫の足元と、左上の虫の頭が塞がっている。上に 7 行しか無い面では、真上の虫も入らない
    const p = { x: 40, y: 7 }
    const spots = freeSpots(p, { columns: 85, rows: 30 }, (x, y) => (x === 58 && y === 7) || (x === 23 && y === 0))
    expect(SPOTS.filter(s => !spots.includes(s))).toEqual([SPOTS[0]!, SPOTS[2]!, SPOTS[3]!])
    expect(freeSpots({ x: 40, y: 3 }, { columns: 85, rows: 6 }, () => false)).toEqual([SPOTS[0]!, SPOTS[4]!])
  })

  test('R260・R262: 虫は一発で倒れて消え、3 秒ごとに次の組が出る。2 匹目からは 0.35 秒おきに倒す', () => {
    const count = (n: number, ms: number) => dotsOf(draw(new Play().fire({ kind: 'test', at: timeOf(n) }).wait(ms, 'test'), 'test'), BUG_INKS).length
    expect([count(1, 500) > 5, count(1, 1500), count(1, 2900), count(1, 3500) > 5]).toEqual([true, 0, 0, true])
    expect(waveOf(new Play().fire({ kind: 'test', at: timeOf(3) }).shot.hero.huntSeed, 0, SPOTS).map(f => Math.round(f.hitAt * 100))).toEqual([95, 130, 165])
    expect([count(3, 1500) > 5, count(3, 2200)]).toEqual([true, 0])
  })

  test('R263・R243: 結果が出ると、最後の 1 匹が同じ種類と方向のまま、大爆発するか撃ち返す', () => {
    for (const [at, ms] of [[timeOf(1), 500], [timeOf(1), 2000], [timeOf(3), 1000], [timeOf(2), 4000]] as const) {
      const play = () => new Play().fire({ kind: 'test', at }).wait(ms, 'test')
      const { huntSeed } = play().shot.hero
      const foe = waveOf(huntSeed, Math.floor(ms / 3000), SPOTS).at(-1)!
      const near = (p: Painted, inks: readonly string[]) => dotsOf(p, inks).filter(d => Math.abs(d.x - foe.spot.x) <= 5 && Math.abs(d.y - foe.spot.y) <= 4).length
      const lost = draw(play().fire({ kind: 'fail', isTest: true }).wait(900))
      expect(near(lost, [BUG_INKS[foe.bug]!])).toBeGreaterThan(0)
      const flash = hexOf(mix(foe.bug === 1 ? [255, 50, 80] : foe.bug === 0 ? [255, 225, 60] : [80, 255, 150], [255, 255, 255], 0.7))
      expect(near(draw(play().fire({ kind: 'pass' }).wait(100)), [flash])).toBeGreaterThan(3)
      expect(dotsOf(draw(play().fire({ kind: 'pass' }).wait(700)), [hexOf([255, 255, 255])]).length).toBeGreaterThan(5)
    }
  })

  test('R257: 小道具はエージェントより手前、main の名前とファイル名より後ろに描く。光はほかのノードの後ろに描く', () => {
    const slots = new Map([['a1', 1]]) // push の UFO と重なる、main の左上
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
    expect(wanted.length).toBeGreaterThan(5)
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
    // 幅 85 桁では、ブロックと窓が右のファイル名に掛かる。それでも名前は欠けない
    const files = ['think.png', 'cloud-dock.png', 'cloud-band0.png', 'cloud-band1.png']
    const busy: MapNode = { ...MAIN_NODE, touches: files.map(f => ({ path: `/r/${f}`, kind: 'read' as const, at: 0 })) }
    const named = place(buildScene(busy, [], 85, 0, new Map(), null, 0), new Map(), { rows: 40, isFill: true })!
    for (const kind of ['build', 'browse', 'commit', 'push', 'test', 'pass'] as const)
      for (let ms = 300; ms < 1100; ms += 200) {
        const text = paintNeon(named, 85, VIEW, new Play().fire({ kind }).wait(ms).shot, { isSprite: true, isStill: false }).rows.map(r => r.map(x => x.text).join('')).join('\n')
        expect([kind, ms, files.filter(f => !text.includes(f))]).toEqual([kind, ms, []])
      }
  })
})

describe('タスクの花', () => {
  const FLOWER = hexOf([80, 255, 150])
  /** 緑の茎が立っている位置 */
  const stems = (play: Play) => [...new Set(dotsOf(draw(play), [FLOWER]).filter(d => d.y === 2).map(d => d.x))].sort((a, b) => a - b)
  const plant = (n: number, gap: number) => {
    const play = new Play().fire({ kind: 'plan' })
    for (let i = 1; i < n; i += 1) play.wait(gap).fire({ kind: 'plan' })
    return play.wait(700)
  }

  test('R264: 続けて作ると前の花を残して 1 輪ずつ増やし、最後の 1 輪からまとめて消す', () => {
    expect([1, 2, 3, 4].map(n => stems(plant(n, 800)))).toEqual([[10], [10, 15], [-10, 10, 15], [-15, -10, 10, 15]])
    expect(stems(plant(12, 800))).toEqual([-25, -20, -15, -10, 10, 15, 20, 25])
    expect(stems(plant(2, 1400))).toEqual([10]) // 間が空いたら 1 輪目から
    const play = plant(4, 800).wait(650)
    expect(play.story().kind).toBe('plan')
    expect(play.wait(50).story().kind).toBe('work')
    expect(stems(play)).toEqual([])
  })
})

test('R265: 小道具と雲は、虫と同じくらいの大きさで描く', () => {
  /** その色の絵の、幅と高さ */
  const sizeIn = (p: Painted, inks: readonly (readonly [number, number, number])[], left = 8) => {
    const dots = dotsOf(p, inks.map(c => hexOf([...c]))).filter(d => d.x >= left)
    const span = (at: readonly number[]) => Math.max(...at) - Math.min(...at) + 1
    return [span(dots.map(d => d.x)), span(dots.map(d => d.y))]
  }
  const after = (kind: FxKind, ms: number, running: Running | null = null) => draw(new Play().fire({ kind }).wait(ms, running), running)
  const [brown, violet, steel] = [[126, 70, 40], [170, 90, 255], [110, 118, 150]] as const
  expect(sizeIn(after('commit', 1900), [brown])).toEqual([7, 4])
  expect(sizeIn(after('push', 650), [violet], -30)[0]).toBe(9)
  expect(sizeIn(after('build', 2000, 'build'), [steel])).toEqual([10, 9])
  expect(sizeIn(after('browse', 300), [steel])).toEqual([11, 8])
  expect(sizeIn(draw(new Play().wait(5000)), [[205, 212, 230], [255, 255, 255]], 10)).toEqual([11, 6]) // Clawd との間の泡は、雲より左にある
})

describe('考えごとの雲', () => {
  const DOT = hexOf([40, 90, 170])
  /** 雲の白のマスの数。Clawd の右だけを数える */
  const cloudOf = (p: Painted) => {
    let white = 0
    for (const runs of p.rows.slice(0, main.row)) {
      let x = 0
      for (const r of runs) for (const ch of r.text) {
        if (x > main.col + 6 && x < main.col + 28 && (r.bg === '#ffffff' || (ch === '▀' && r.color === '#ffffff'))) white += 1
        x += cellsOf(ch)
      }
    }
    return { white }
  }

  test('R258: ターンの間に 2 秒静かなら雲を出す。ツールの実行中とターンの外では出さない', () => {
    expect([1950, 2000, 9950].map(ms => new Play().wait(ms).story().kind)).toEqual(['work', 'think', 'think'])
    expect(cloudOf(draw(new Play().wait(1950))).white).toBe(0)
    expect(cloudOf(draw(new Play().wait(2300))).white).toBeGreaterThan(0)
    expect(new Play().wait(5000, 'other').shot.hero.cloud).toBe(0)
    expect(new Play(false).wait(5000).shot.hero.cloud).toBe(0)
    expect(cloudOf(draw(new Play().wait(5000), null, true)).white).toBe(0) // R182
  })

  test('R276: 3 つの点を出したまま左から順に跳ねさせ、0.1 秒ごとにどれか 1 つを動かす', () => {
    const play = new Play().wait(2300)
    /** 左の点から順の、いちばん低い点からの高さ */
    const heights = () => {
      const dots = dotsOf(draw(play), [DOT]).filter(d => d.x > 8)
      const feet = [12, 15, 18].map(x => Math.max(...dots.filter(d => d.x === x).map(d => d.y)))
      expect(dots.length).toBe(3) // 1 ドットが 3 つ
      return feet.map(y => Math.max(...feet) - y).join('')
    }
    const seen = Array.from({ length: 19 }, () => {
      const now = heights()
      play.wait(100)
      return now
    })
    const lap = ['010', '020', '010', '001', '002', '001', '100', '200', '100']
    expect(seen).toEqual([...lap, ...lap, lap[0]!])
  })

  test('R277: 雲を出している間、Clawd は右を見たまま足踏みする', () => {
    const poses = [2000, 3500, 5000, 9900].map(ms => poseOf(new Play().wait(ms).story(), 0, 'left').art.join())
    expect(new Set(poses)).toEqual(new Set([clawdArt({ eyes: 'right', isMouthOpen: false, feet: 'left' }).join()]))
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
    expect([dotsIn([]), dotsIn([agent])]).toEqual([3, 3])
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
    for (const [kind, ink, ms] of [['push', [170, 90, 255], 900], ['commit', [126, 70, 40], 1300]] as const) {
      const [plain, rare] = [false, true].map(isRare => draw(new Play().fire({ kind, isRare }).wait(ms))) // 体が白く光っていないころ
      expect([inksOf(plain!).has(hexOf(ink)), inksOf(rare!).has(hexOf(ink))]).toEqual([true, false])
      expect(inksOf(rare!).has(hexOf(gold(ink)))).toBe(true)
      expect(inksOf(rare!).has(BODY)).toBe(true)
    }
    // 今あるアクションも同じ規則で金になる（光の柱の黄が、金の濃淡に替わる）
    const pillar = (isRare: boolean) => inksOf(draw(new Play().fire({ kind: 'task', isRare }).wait(1300)))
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

  test('R246: 節目の花火は、決まる瞬間に上げる', () => {
    expect([finaleOf('commit'), finaleOf('push'), finaleOf('task')]).toEqual([0.95, 1.5, 0.95])
    for (const kind of ['commit', 'push', 'task', 'turn'] as const) expect(new Play().fire({ kind }).shot.bursts[0]?.at).toBe(finaleOf(kind) * 1000)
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
