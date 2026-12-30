// ネオンの演出の入口（R159〜R166・R177・R184〜R186）: 出来事の記録と、会話の余白の背景。
// エンジンは同じイベントのフックを 2 つ登録させないので、ツール・送信・ターンの出来事は register.tsx のフックが note〜 を呼んで知らせる。
// on と $ をオブジェクトのメソッドに渡すのも拒むので、クラスにせず、状態をこのファイルの変数に持つ。
import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { Fx, FxKind } from '../../types'
import type { Post } from '../graph'
import { MAIN } from '../model'
import { EDGE, paintSky } from './backdrop'
import type { Act } from './backdrop'
import { GAP_MS, launch } from './burst'
import type { Burst } from './burst'
import { encode, filled } from './cells'
import { NIGHT } from './color'
import { burstsFor, endOf, finaleOf, isDetached, isRareAt, push, startOf } from './fx'
import type { FxLog } from './fx'
import { isFinale, lengthOf, strikeOf } from './finale'
import { STACK_S } from './gear'
import { COLUMN_MS } from './grid'
import type { Show } from './show'

/** 背景の Raster の key */
const SKY = 'sky'
/** 背景を描き直す間隔（ms）。UFO が横切る間・花火の間・ターンの間・書き換えられないとき（R186・R194・R199・R292） */
const PACE = { flight: 66, burst: 100, busy: COLUMN_MS, denied: 1000 } as const
/** 時計がこれより長く止まっていたら、終わったものとみなして始め直す */
const STALL_MS = 3000

const fx = atom({ plugin: 'work-pane', key: 'fx' } as const, { seq: 0, list: [] } as FxLog, { shape: 'fx-2' })
// register.tsx が書く値。ここでは読むだけだが、エンジンは読む値の宣言が同じファイルにあることを求めるので、
// 同じ宣言をここにも置く（shape を上げるときは両方を上げる）
const isOpen = atom({ plugin: 'work-pane', key: 'isOpen' } as const, false, { shape: 'open-1' })
const turnAt = atom({ plugin: 'work-pane', key: 'turnAt' } as const, null as number | null, { shape: 'turn-at-1' })

/** 図の Raster の key と、1 度に渡せる文字数（surface.post は 10 万字まで） */
export const FIGURE = 'figure'
const MAX_POST = 99_000
/** 図の最後の 1 コマ。ペインを描き直すたびに、ここから出し直す（R279） */
let figure: Omit<Post, 'isStill'> | null = null
/** 書き換えを拒まれて、出し直しを待っているか */
let isRetrying = false

/** 図を Raster で描ける大きさか（R278）。1 マスは base64 で 16 文字。Raster は 512×256 桁まで */
export const fitsRaster = (columns: number, rows: number): boolean => columns > 0 && columns <= 512 && rows <= 256 && columns * rows * 16 <= MAX_POST

/** 図の最後のコマ。大きさが違えば、下地だけ */
export const figureCells = (columns: number, rows: number): string =>
  figure !== null && figure.columns === columns && figure.rows === rows ? figure.cells : encode(filled(columns * rows, 0xffffff, Number.parseInt(NIGHT.slice(1), 16)))

/** 図のコマを受け取って書き換える（R278）。拒まれている間は、最後のコマを 1 秒ごとに試す（R279） */
async function showFigure($: EngineInterface, requestId: string): Promise<void> {
  if (figure === null) return
  const isDenied = await $.ui.blit({ requestId, key: FIGURE, ...figure }).then(
    out => out.deny !== undefined,
    () => true,
  )
  if (!isDenied || isRetrying || !(await read($, isOpen))) return
  isRetrying = true
  $.clock.after(PACE.denied, () => {
    isRetrying = false
    void showFigure($, requestId).catch(() => undefined)
  })
}

const isPost = (data: unknown): data is Post => typeof data === 'object' && data !== null && 'cells' in data && typeof data.cells === 'string' && 'columns' in data && typeof data.columns === 'number' && 'rows' in data && typeof data.rows === 'number' && 'isStill' in data && typeof data.isStill === 'boolean'

/** 背景を描く場所。出していなければ null */
type Stand = { requestId: string; columns: number; rows: number; isBusy: boolean }
let stand: Stand | null = null
/** 花火の時計（ms）と、方眼が流れた時間（ms。ターンの間だけ進む。R200）、上げている花火 */
let ms = 0
let flow = 0
let bursts: Burst[] = []
/** 会話の側に続きを出している見せ場（R285・R287）と、始まった時計（ms） */
let act: Omit<Act, 't'> & { from: number } | null = null
/** 最後に背景を描いた時刻と、いま動いている時計の番号。番号が変わったら、前の時計は次の回で終わる */
let beat = Number.NEGATIVE_INFINITY
let loop = 0
/** 右のペインの幅。ペインの下の背景は見えないので、花火を会話の側に上げるために覚える */
let paneColumns = 0
/** 画面の中の、図の左上と Clawd のマス。右のペインに Clawd を出していなければ null */
let home: Pick<Act, 'home' | 'top' | 'left'> | null = null
/** 動きを減らす設定か。グラフの Client が知らせる（R182） */
let isCalm = false

/** 出来事を記録する（R161）。呼び出し元を待たせず、失敗しても投げない（R162） */
export function noteFx($: EngineInterface, kind: FxKind, who: string, file?: string, more: Pick<Fx, 'isRare' | 'isTest' | 'holdMs'> = {}): void {
  void record($, { isRare: isRareAt(kind, Math.random()), kind, who, ...(file === undefined ? {} : { file }), ...more }).catch(() => undefined)
}

/** ツールの呼び出しが始まった（R161） */
export function noteStart($: EngineInterface, who: string, call: { tool: string; input: Readonly<Record<string, unknown>> }): void {
  const kind = startOf(call.tool, call.input)
  if (kind !== null) noteFx($, kind, who)
}

/** ツールの呼び出しが終わった（R161・R163）。touched は触ったファイル（ファイルのツールでなければ null） */
export function noteEnd(
  $: EngineInterface,
  who: string,
  call: { tool: string; input: Readonly<Record<string, unknown>> },
  ran: { deny?: unknown; isError?: boolean; result?: unknown },
  touched: { path: string; kind: 'read' | 'write' } | null,
): void {
  if (ran.deny !== undefined) return
  if (ran.isError === true) return noteFx($, 'fail', who, touched?.path, startOf(call.tool, call.input) === 'test' ? { isTest: true } : {}) // R243
  if (call.tool === 'Bash' && isDetached(call.input, ran.result)) return // R240
  const kind = endOf(call.tool, call.input, touched?.kind ?? null)
  if (kind !== null) noteFx($, kind, who, touched?.path)
}

/** 実行中ずっと続けるアクションを、/work で演じさせる長さ（ms） */
const HOLD_MS: Partial<Record<Show['kind'], number>> = { test: 3600, build: STACK_S * 1000, ask: 4000, think: 5000 }

/** 頼まれたアクションを 1 回演じさせる（R247）。done はサブエージェントの出来事なので、図に居ない id で起こす */
export function perform($: EngineInterface, show: Show): void {
  const holdMs = HOLD_MS[show.kind]
  noteFx($, show.kind, show.kind === 'done' ? 'show' : MAIN, undefined, { isRare: show.isRare, ...(holdMs === undefined ? {} : { holdMs }) })
  if (show.kind === 'test') $.clock.after(holdMs ?? 0, () => noteFx($, 'pass', MAIN))
}

async function record($: EngineInterface, ev: Omit<Fx, 'seq' | 'at'>): Promise<void> {
  if (!(await read($, isOpen))) return // R164
  const at = await $.clock.now()
  const log = await update($, fx, prev => push(prev, { ...ev, at }))
  const count = burstsFor(ev.kind)
  if (count === 0 || stand === null) return
  stage(ev)
  bursts = launch(bursts, log.seq, count, ms, { delay: finaleOf(ev.kind) * 1000, isRare: ev.isRare === true })
  await wake($) // ターンの外では時計が止まっている（R200）
}

/** 直近の出来事。描画のフックから読む */
export async function recentFx($: EngineInterface): Promise<Fx[]> {
  return (await read($, fx)).list
}

/** 右のペインの幅を覚える。帯に出しているときは 0 */
export function coverWith(columns: number): void {
  paneColumns = columns
  home = null
}

/** 右のペインに Clawd を出したことを覚え、図の左にある会話の余白の桁数を返す（R287）。x・y は図の中のマス、columns は図の幅、top は図の上にある行数 */
export function standAt(x: number, y: number, columns: number, top: number): number {
  if (stand === null || paneColumns === 0) return 0
  const left = Math.max(0, stand.columns - columns - 2)
  home = { home: { x: left + x, y: top + y }, top, left }
  return left
}

/** 見せ場を会話の側にも始める。グラフと同じく、溜めている間は始めからやり直さない（R286） */
function stage(ev: Omit<Fx, 'seq' | 'at'>): void {
  if (ev.who !== MAIN || !isFinale(ev.kind) || home === null || isCalm) return
  if (act !== null && ms - act.from < strikeOf(act.kind) * 1000 + GAP_MS) return
  act = { ...home, kind: ev.kind, isRare: ev.isRare === true, from: ms }
}

/** いま動いているものに合わせた、次に描くまでの間。動くものが無ければ null。まだ上がっていない花火は待つ */
function paceOf(isBusy: boolean): number | null {
  if (act?.kind === 'push' && ms - act.from >= strikeOf('push') * 1000 - PACE.burst) return PACE.flight
  if (bursts.some(b => b.at <= ms + PACE.burst)) return PACE.burst
  return isBusy || bursts.length > 0 || act !== null ? PACE.busy : null
}

/** 背景の時計が止まっていたら始める */
async function wake($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  if (now - beat < STALL_MS) return
  beat = now
  loop += 1
  schedule($, loop, paceOf(true) ?? PACE.busy)
}

function schedule($: EngineInterface, mine: number, wait: number): void {
  $.clock.after(wait, () => {
    void tick($, mine, wait).catch(() => undefined)
  })
}

async function tick($: EngineInterface, mine: number, waited: number): Promise<void> {
  const at = stand
  if (mine !== loop || at === null) return
  beat = await $.clock.now()
  ms += waited
  if (at.isBusy) flow += waited
  bursts = launch(bursts, 0, 0, ms) // 終わった花火を捨てる
  if (act !== null && ms - act.from >= lengthOf(act.kind) * 1000) act = null
  const isDenied = await $.ui.blit({ requestId: at.requestId, key: SKY, columns: at.columns, rows: at.rows, cells: cellsAt(at) }).then(
    out => out.deny !== undefined,
    () => true,
  )
  // 書き換えを待つ間に、ターンや花火が始まったり、背景を下げたりしていることがあるので、いまの値で決める
  if (mine !== loop) return
  const wait = isDenied ? PACE.denied : paceOf(stand?.isBusy === true)
  if (wait === null) beat = Number.NEGATIVE_INFINITY // R200: 動くものが無ければ時計を止める。次は wake が始める
  else schedule($, mine, wait)
}

function cellsAt(at: Stand): string {
  const visible = Math.max(20, at.columns - (paneColumns === 0 ? 0 : paneColumns + EDGE))
  return encode(paintSky({ columns: at.columns, rows: at.rows, visible, ms, flow, bursts, act: act === null ? null : { ...act, t: (ms - act.from) / 1000 } }))
}

/** 背景を下げる。動いている時計は番号が合わずに終わる */
function lower(): void {
  stand = null
  loop += 1
  beat = Number.NEGATIVE_INFINITY
  bursts = []
  act = null
}

/** 演出のフックを登録する。設定がオンのときだけ呼ぶ（R160） */
export function installNeon(on: On): void {
  on('ui.message', async ($, e, next) => {
    if (e.module.endsWith('neon/graph.tsx') && isPost(e.data)) {
      figure = { columns: e.data.columns, rows: e.data.rows, cells: e.data.cells }
      isCalm = e.data.isStill
      await showFigure($, e.requestId)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.press', { plugin: 'work-pane' }, async ($, e, next) => {
    noteFx($, 'press', MAIN)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Underlay' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || !(await read($, isOpen))) {
      lower() // R164: 閉じると isOpen が変わって描き直されるので、時計もここで止まる
      return next(e)
    }
    const { Raster } = $.ui.resolve(e)
    const { columns, rows } = e.props
    stand = { requestId: e.requestId, columns, rows, isBusy: (await read($, turnAt)) !== null }
    await wake($)
    return Raster({ key: SKY, columns, rows, cells: cellsAt(stand) })
  }).catch(($, e, next) => next(e))
}
