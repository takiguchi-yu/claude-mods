// 出来事（R161〜R166・R175〜R181）: 何が起きたかの記録と、それを受けて動いている演出の時計。
// 記録は register 側が $.state に置き、描く側（グラフの Client）は Stage が受け取って自分の時計に写す。
import type { Fx, FxKind } from '../../types'
import { GLOW_MS } from '../map'
import { MAIN } from '../model'
import { BURST_MS, GAP_MS, launch } from './burst'
import type { Burst } from './burst'
import { clamp, hash } from './color'
import { duskAt, isFinale, isGathered, isHeldAt, lengthOf, quakeAt, strikeOf } from './finale'
import type { FinaleKind } from './finale'
import { SPROUT_S } from './gear'
import { ASK_MS, PLAY_CYCLE_MS, QUIET_MS, scenarioOf } from './hero'
import { usesOf } from './shell'

export type Level = 'small' | 'medium' | 'large' | 'failure'

/** 出来事の段階（R161 の表） */
export const LEVEL: Readonly<Record<FxKind, Level>> = {
  read: 'small',
  look: 'small',
  browse: 'small',
  ask: 'small',
  plan: 'small',
  think: 'small',
  write: 'medium',
  run: 'medium',
  test: 'medium',
  build: 'medium',
  pass: 'medium',
  'peer-read': 'medium',
  'peer-write': 'medium',
  send: 'medium',
  press: 'medium',
  commit: 'large',
  push: 'large',
  spawn: 'large',
  done: 'large',
  task: 'large',
  turn: 'large',
  fail: 'failure',
}

/** 記録に残す件数（R161） */
const MAX_FX = 16

export type FxLog = { seq: number; list: Fx[] }

/** 出来事を 1 つ足す。seq は 1 から増え続ける番号で、描く側はこれで新しいものを見分ける */
export function push(log: FxLog, ev: Omit<Fx, 'seq'>): FxLog {
  const seq = log.seq + 1
  return { seq, list: [...log.list, { ...ev, seq }].slice(-MAX_FX) }
}

/** 大の出来事で上げる花火の数（R177） */
export const burstsFor = (kind: FxKind): number => (LEVEL[kind] !== 'large' ? 0 : kind === 'turn' ? 7 : 4)

/** 金色になる確率（R244） */
export const RARE_RATE = 0.05
/** この出来事を金色にするか。random は 0 以上 1 未満 */
export const isRareAt = (kind: FxKind, random: number): boolean => LEVEL[kind] === 'large' && random < RARE_RATE

/** 火花と花火を出すまでの遅れ（秒。R246） */
export const finaleOf = (kind: FxKind): number => (isFinale(kind) ? strikeOf(kind) : 0)

type Input = Readonly<Record<string, unknown>>
const commandOf = (input: Input): string => (typeof input['command'] === 'string' ? input['command'] : '')
/** playwright と claude-in-chrome のツール。プラグインが持つサーバーは、名前の前にプラグイン名が付く */
const BROWSER = /^mcp__(?:plugin_.+_)?(?:playwright|claude-in-chrome)__/

/** ツールの呼び出しが始まったときの出来事（R161・R238）。無ければ null */
export function startOf(tool: string, input: Input): FxKind | null {
  if (tool === 'Agent') return 'spawn'
  if (tool === 'AskUserQuestion') return 'ask'
  if (tool !== 'Bash') return null
  const uses = usesOf(commandOf(input))
  return uses.has('test') ? 'test' : uses.has('build') ? 'build' : 'run'
}

/** ツールが成功したときの出来事（R161・R239）。始めたときに出して、結果で言うことが無いものは null */
export function endOf(tool: string, input: Input, touch: 'read' | 'write' | null): FxKind | null {
  if (tool === 'Bash') {
    const uses = usesOf(commandOf(input))
    return uses.has('push') ? 'push' : uses.has('commit') ? 'commit' : uses.has('test') ? 'pass' : null
  }
  if (startOf(tool, input) !== null) return null
  if (tool === 'TaskUpdate' && input['status'] === 'completed') return 'task'
  if (tool === 'TaskCreate') return 'plan'
  return touch ?? (BROWSER.test(tool) ? 'browse' : 'look')
}

/** Bash がバックグラウンドに回ったか（R240）。時間切れで回ったものは、頼んでいなくても結果に ID が付く */
export const isDetached = (input: Input, result: unknown): boolean =>
  input['run_in_background'] === true || (typeof result === 'object' && result !== null && 'backgroundTaskId' in result && result.backgroundTaskId !== undefined)

/** 実行中ずっと続けるアクション。順位の高い順（R204・R241） */
export const RUNNING = ['ask', 'test', 'build', 'run'] as const
export type Running = (typeof RUNNING)[number]
/** 実行中のツール 1 つが続けさせるもの。続けるアクションが無ければ other */
export const callingOf = (tool: string, input: Input): Running | 'other' => {
  const kind = startOf(tool, input)
  return RUNNING.find(k => k === kind) ?? 'other'
}
/** 同時に動いているものから、演じる 1 つ（R241） */
export const foremost = (calls: readonly (Running | 'other')[]): Running | 'other' | null => RUNNING.find(k => calls.includes(k)) ?? (calls.length > 0 ? 'other' : null)

/** 揺れの長さと、次に揺らすまでの間（R176・R181） */
const SHAKE_MS = 200
const SHAKE_GAP_MS = 500
/** 失敗の赤い表示の長さ（R178） */
export const FAIL_MS = 1300
/** 1 つの出来事に反応している長さ。いちばん長いもの（main が書いたときの火花。ため 0.2 + 遅れ 0.45 + 1.1 秒）に合わせる */
const HIT_MS = 1800
/** 出来事に反応している長さ。長いアクションと、/work で演じさせたもの（R247）は、終わるまで残す */
const lifeOf = (h: Fx): number => Math.max(HIT_MS, isFinale(h.kind) ? lengthOf(h.kind) * 1000 : 0, h.holdMs ?? 0)

/** isEcho は、前の見せ場を溜めている間に起きた節目。演じ直さず、花火だけを上げる（R286） */
export type Hit = Fx & { level: Level; start: number; isEcho?: boolean }
/** いま演じている見せ場（R283）。t は始まってからの秒、dusk はまわりの暗さ、isHeld は止めている間か */
export type Finale = { hit: Hit; kind: FinaleKind; t: number; dusk: number; isHeld: boolean }

/** スポットライトがつくまでと、消えるまで（ms。R252・R253） */
const LIGHT_UP_MS = 300
const LIGHT_DOWN_MS = 800
/** 考えごとの雲がふくらむまでと、しぼむまで（ms。R259） */
const CLOUD_MS = 300

/** ツールの呼び出しとして数える出来事（R206） */
const CALLS: ReadonlySet<FxKind> = new Set<FxKind>(['read', 'look', 'browse', 'write', 'run', 'test', 'build', 'ask', 'plan', 'spawn', 'task'])

/**
 * main の Clawd の時計（R204〜R210）。combo は続いた呼び出しの回数、quietMs はターンの間にツールを使っていない長さ、
 * plays はこれまでに遊んだ数（次の遊びの順番）、wokeAt はターンの外から依頼を受けた時計、
 * begunAt は続けるアクション（R242）が始まった時計、light はスポットライトの明るさ（0〜1。R252・R253）、
 * planted は続けて作ったタスクの芽を植えた時計（R264）、huntSeed は今回のテストに出る虫を決める数、huntFrom はそのテストが始まった時計（R256・R260〜R263）、cloud は考えごとの雲の大きさ（0〜1）、cloudMs は雲が出てからの長さ（R258・R259）
 */
export type HeroClock = { combo: number; quietMs: number; plays: number; wokeAt: number; begunAt: number; light: number; planted: readonly number[]; huntSeed: number; huntFrom: number; cloud: number; cloudMs: number }

/** ある時点の演出（R175〜R181）。時計はどれも ms */
export type Shot = {
  ms: number
  /** 方眼が流れた時間。ターンの間だけ進む（R200） */
  flow: number
  hits: readonly Hit[]
  bursts: readonly Burst[]
  /** ノードごとの、赤くし始めた時計と終わり（R178） */
  fails: ReadonlyMap<string, { from: number; until: number }>
  /** ノードごとの、最後に白く光らせた時計（R181） */
  whites: ReadonlyMap<string, number>
  /** 図を左右にずらす桁数 */
  shift: number
  finale: Finale | null
  hero: HeroClock
}

/** 動く演出の無い時点。動きを減らす設定で使う（R182） */
export const STILL_SHOT: Shot = { ms: 0, flow: 0, hits: [], bursts: [], fails: new Map(), whites: new Map(), shift: 0, finale: null, hero: { combo: 0, quietMs: 0, plays: 0, wokeAt: Number.NEGATIVE_INFINITY, begunAt: Number.NEGATIVE_INFINITY, light: 0, planted: [], huntSeed: 0, huntFrom: Number.NEGATIVE_INFINITY, cloud: 0, cloudMs: 0 } }

/** 1 つの図が覚えておく演出の時計。図を描き始めるたびに作り直す（R180） */
export class Stage {
  private seen: number | null = null
  private hits: Hit[] = []
  private bursts: Burst[] = []
  private readonly fails = new Map<string, { from: number; until: number }>()
  private readonly whites = new Map<string, number>()
  private shakeAt = Number.NEGATIVE_INFINITY
  private flow = 0
  private last = 0
  private isBusy = false
  private combo = 0
  /** 最後にツールを使っていた時計と、ターンの間の静かな時間を数え始めた時計 */
  private calledAt = Number.NEGATIVE_INFINITY
  private quietFrom = 0
  private plays = 0
  private wokeAt = Number.NEGATIVE_INFINITY
  private begunAt = Number.NEGATIVE_INFINITY
  private light = 0
  private planted: readonly number[] = []
  private huntSeed = 0
  private huntFrom = Number.NEGATIVE_INFINITY
  private cloud = 0
  private cloudFrom = 0

  /** 記録のうち、まだ見ていないものを時計 ms で始める。初めて受け取った記録には反応しない（R180） */
  absorb(list: readonly Fx[], ms: number): void {
    const newest = list[list.length - 1]?.seq ?? 0
    // 記録が作り直されて番号が戻ったときも、そこから数え直す
    if (this.seen === null || newest < this.seen) {
      this.seen = newest
      return
    }
    for (const ev of list) if (ev.seq > this.seen) this.begin(ev, ms)
    this.seen = newest
  }

  /** 見たことにするだけで、始めない（動きを減らす設定。R182） */
  skip(list: readonly Fx[]): void {
    this.seen = list[list.length - 1]?.seq ?? 0
  }

  private begin(ev: Fx, ms: number): void {
    const level = LEVEL[ev.kind]
    if (ev.who === MAIN) this.beginMain(ev.kind, ms)
    if (ev.who === MAIN && ev.kind === 'test') {
      // R256: 乱数の代わりに出来事の時刻から決め、描き直しても同じ虫にする
      this.huntSeed = Math.floor(hash(ev.at % 100_000, ev.seq) * 10_000)
      this.huntFrom = ms
    }
    const playing = this.finaleAt(ms)
    const isStage = ev.who === MAIN && isFinale(ev.kind)
    // R286: 溜めている間と、決まった直後（明滅の間隔。R181）は、始めからやり直さない
    const isEcho = isStage && playing !== null && playing.t < strikeOf(playing.kind) + GAP_MS / 1000
    this.hits.push({ ...ev, level, start: ms, ...(isEcho ? { isEcho } : {}) })
    if (ms - (this.whites.get(ev.who) ?? Number.NEGATIVE_INFINITY) >= GAP_MS) this.whites.set(ev.who, ms)
    if (level === 'failure') {
      const now = this.fails.get(ev.who)
      this.fails.set(ev.who, { from: now !== undefined && now.until > ms ? now.from : ms, until: ms + FAIL_MS })
    }
    if (!isStage && level !== 'small' && ms - this.shakeAt >= SHAKE_GAP_MS) this.shakeAt = ms
    const count = burstsFor(ev.kind)
    if (count > 0) this.bursts = launch(this.bursts, ev.seq, count, ms, { delay: finaleOf(ev.kind) * 1000, isRare: ev.isRare === true })
  }

  private beginMain(kind: FxKind, ms: number): void {
    if (kind === 'fail') this.combo = 0
    if (kind === 'send' && !this.isBusy) this.wokeAt = ms
    if (kind === 'ask' || kind === 'test' || kind === 'build') this.begunAt = ms
    if (kind === 'plan') this.planted = [...(ms - (this.planted.at(-1) ?? Number.NEGATIVE_INFINITY) < SPROUT_S * 1000 ? this.planted : []), ms]
    if (!CALLS.has(kind)) return
    this.combo = this.comboAt(ms) + 1
    this.touch(ms)
  }

  /** ツールを使った。静かだった間に始めた遊びの数を、次の遊びの順番に足す（R210） */
  private touch(ms: number): void {
    this.calledAt = ms
    this.settle(ms)
  }

  private settle(ms: number): void {
    const played = ms - this.quietFrom - QUIET_MS
    if (played >= 0) this.plays += Math.floor(played / PLAY_CYCLE_MS) + 1
    this.quietFrom = ms
  }

  private comboAt(ms: number): number {
    return ms - this.calledAt <= QUIET_MS ? this.combo : 0
  }

  /** 時計を進め、終わった演出を捨てる。方眼はターンの間だけ流す（R200）。calling は main の実行中のツール（R207・R209・R252） */
  advance(ms: number, isBusy: boolean, calling: Running | 'other' | null = null): void {
    if (calling !== null) this.touch(ms)
    else if (!isBusy) this.settle(ms)
    this.isBusy = isBusy
    const passed = ms - this.last
    if (isBusy) this.flow += passed
    this.shine(ms, calling === 'ask')
    this.last = ms
    this.hits = this.hits.filter(h => ms - h.start < lifeOf(h))
    this.bursts = this.bursts.filter(b => ms - b.at < BURST_MS)
    for (const [who, f] of this.fails) if (ms >= f.until) this.fails.delete(who)
    for (const [who, at] of this.whites) if (ms - at > GLOW_MS) this.whites.delete(who)
    this.muse(ms, passed, calling)
  }

  /** 雲を、考えている間は 1 へふくらませ、ほかのアクションに移れば 0 へしぼませる（R259） */
  private muse(ms: number, passed: number, calling: Running | 'other' | null): void {
    const { kind } = scenarioOf(this.at(ms), MAIN, { isInTurn: this.isBusy, running: calling === 'other' ? null : calling })
    if (kind === 'think' && this.cloud === 0) this.cloudFrom = ms
    this.cloud = clamp(this.cloud + (kind === 'think' ? passed : -passed) / CLOUD_MS, 0, 1)
  }

  /** 明るさを、質問が出ている間は 1 へ、終われば 0 へ動かす。途中で向きが変わっても、今の明るさから続ける */
  private shine(ms: number, isAsking: boolean): void {
    const isLit = isAsking || this.hits.some(h => h.kind === 'ask' && h.who === MAIN && ms - h.start < (h.holdMs ?? ASK_MS))
    const passed = ms - this.last
    this.light = isLit ? Math.min(1, this.light + passed / LIGHT_UP_MS) : Math.max(0, this.light - passed / LIGHT_DOWN_MS)
  }

  /** いま演じている見せ場。main の、いちばん新しい節目 */
  private finaleAt(ms: number): Finale | null {
    const hit = this.hits.findLast(h => h.who === MAIN && isFinale(h.kind) && h.isEcho !== true)
    if (hit === undefined || !isFinale(hit.kind)) return null
    const { kind } = hit
    const t = (ms - hit.start) / 1000
    return t >= lengthOf(kind) ? null : { hit, kind, t, dusk: duskAt(kind, t), isHeld: isHeldAt(kind, t) }
  }

  /** 決まる直前の静止（R283）で、もう止まった絵を描いてあるか */
  isFrozen(ms: number, step: number): boolean {
    return this.finaleAt(ms)?.isHeld === true && this.finaleAt(ms - step)?.isHeld === true
  }

  /** 花火だけが残っているか。ゆっくり広がるので、毎回は描き直さない（R292） */
  isFading(): boolean {
    return this.bursts.length > 0
  }

  /** 毎回描き直すほど速く動くものがあるか */
  isActive(): boolean {
    return this.hits.length > 0 || this.fails.size > 0 || (this.light > 0 && this.light < 1) || (this.cloud > 0 && this.cloud < 1)
  }

  at(ms: number): Shot {
    const age = ms - this.shakeAt
    const finale = this.finaleAt(ms)
    const quake = finale === null ? 0 : quakeAt(finale.t - strikeOf(finale.kind), finale.kind !== 'push') // R284
    const shift = quake !== 0 ? quake : age >= 0 && age < SHAKE_MS ? ([1, -1, 1, -1][Math.floor(age / (SHAKE_MS / 4))] ?? 0) : 0
    return { ms, flow: this.flow, hits: this.hits, bursts: this.bursts, fails: this.fails, whites: this.whites, shift, finale, hero: { combo: this.comboAt(ms), quietMs: ms - this.quietFrom, plays: this.plays, wokeAt: this.wokeAt, begunAt: this.begunAt, light: this.light, planted: this.planted, huntSeed: this.huntSeed, huntFrom: this.huntFrom, cloud: this.cloud, cloudMs: ms - this.cloudFrom } }
  }
}
