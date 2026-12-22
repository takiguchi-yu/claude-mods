// 出来事（R161〜R166・R175〜R181）: 何が起きたかの記録と、それを受けて動いている演出の時計。
// 記録は register 側が $.state に置き、描く側（グラフの Client）は Stage が受け取って自分の時計に写す。
import type { Fx, FxKind } from '../../types'
import { GLOW_MS } from '../map'
import { BURST_MS, GAP_MS, launch } from './burst'
import type { Burst } from './burst'

export type Level = 'small' | 'medium' | 'large' | 'failure'

/** 出来事の段階（R161 の表） */
export const LEVEL: Readonly<Record<FxKind, Level>> = {
  read: 'small',
  look: 'small',
  write: 'medium',
  run: 'medium',
  'peer-read': 'medium',
  'peer-write': 'medium',
  send: 'medium',
  press: 'medium',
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

/** ツールの呼び出しが始まったときの出来事（R161）。無ければ null */
export const startOf = (tool: string): FxKind | null => (tool === 'Bash' ? 'run' : tool === 'Agent' ? 'spawn' : null)

/** ツールが成功したときの出来事（R161）。始めたときに出したものは null */
export function endOf(tool: string, input: Readonly<Record<string, unknown>>, touch: 'read' | 'write' | null): FxKind | null {
  if (startOf(tool) !== null) return null
  if (tool === 'TaskUpdate' && input['status'] === 'completed') return 'task'
  return touch ?? 'look'
}

/** 揺れの長さと、次に揺らすまでの間（R176・R181） */
const SHAKE_MS = 200
const SHAKE_GAP_MS = 500
/** 失敗の赤い表示の長さ（R178） */
export const FAIL_MS = 1300
/** 1 つの出来事に反応している長さ。いちばん長いもの（遅れて出す火花 0.45 + 1.1 秒と、線の光 1.6 秒）に合わせる */
const HIT_MS = 1700

export type Hit = Fx & { level: Level; start: number }

/** ある時点の演出（R175〜R181）。時計はどれも ms */
export type Shot = {
  ms: number
  drift: number
  hits: readonly Hit[]
  bursts: readonly Burst[]
  /** ノードごとの、赤くし始めた時計と終わり（R178） */
  fails: ReadonlyMap<string, { from: number; until: number }>
  /** ノードごとの、最後に白く光らせた時計（R181） */
  whites: ReadonlyMap<string, number>
  /** 図を左右にずらす桁数 */
  shift: number
}

/** 動く演出の無い時点。動きを減らす設定で使う（R182） */
export const STILL_SHOT: Shot = { ms: 0, drift: 0, hits: [], bursts: [], fails: new Map(), whites: new Map(), shift: 0 }

/** 1 つの図が覚えておく演出の時計。図を描き始めるたびに作り直す（R180） */
export class Stage {
  private seen: number | null = null
  private hits: Hit[] = []
  private bursts: Burst[] = []
  private readonly fails = new Map<string, { from: number; until: number }>()
  private readonly whites = new Map<string, number>()
  private shakeAt = Number.NEGATIVE_INFINITY
  private drift = 0
  private last = 0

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
    this.hits.push({ ...ev, level, start: ms })
    if (ms - (this.whites.get(ev.who) ?? Number.NEGATIVE_INFINITY) >= GAP_MS) this.whites.set(ev.who, ms)
    if (level === 'failure') {
      const now = this.fails.get(ev.who)
      this.fails.set(ev.who, { from: now !== undefined && now.until > ms ? now.from : ms, until: ms + FAIL_MS })
    }
    if (level !== 'small' && ms - this.shakeAt >= SHAKE_GAP_MS) this.shakeAt = ms
    const count = burstsFor(ev.kind)
    if (count > 0) this.bursts = launch(this.bursts, ev.seq, count, ms)
  }

  /** 時計を進め、終わった演出を捨てる。方眼はターンの間だけ速く流す（R184） */
  advance(ms: number, isBusy: boolean): void {
    this.drift += ((ms - this.last) / 1000) * driftSpeed(isBusy)
    this.last = ms
    this.hits = this.hits.filter(h => ms - h.start < HIT_MS)
    this.bursts = this.bursts.filter(b => ms - b.at < BURST_MS)
    for (const [who, f] of this.fails) if (ms >= f.until) this.fails.delete(who)
    for (const [who, at] of this.whites) if (ms - at > GLOW_MS) this.whites.delete(who)
  }

  /** 毎回描き直すほど速く動くものがあるか */
  isActive(): boolean {
    return this.hits.length > 0 || this.bursts.length > 0 || this.fails.size > 0
  }

  at(ms: number): Shot {
    const age = ms - this.shakeAt
    const shift = age >= 0 && age < SHAKE_MS ? ([1, -1, 1, -1][Math.floor(age / (SHAKE_MS / 4))] ?? 0) : 0
    return { ms, drift: this.drift, hits: this.hits, bursts: this.bursts, fails: this.fails, whites: this.whites, shift }
  }
}

/** 方眼の流れる速さ（1 秒あたりの行数。R184） */
export const driftSpeed = (isBusy: boolean): number => (isBusy ? 3.2 : 1.1)
