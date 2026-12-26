// Clawd Wander: Claude が作業している間、プロンプトのすぐ上の帯で Clawd がうろうろする。
// サブエージェントが動いている間は、1 体ごとに色も種類も違う仲間が増える。
//
// ui.render (AbovePrompt): 本体が作業中（isWorking）か、サブエージェントが動いているか、
//   誰かが消えかけている間だけ、帯の最下行に Raster を 1 つ描く。
//   ほかの mod が帯に描いたものは next(e) で受け取り、上に残す。
// agent.spawn: サブエージェントが起動したら、帯のランダムな位置に仲間を 1 体増やす。
// タイマー: 描いている間 TICK_MS ごとに全員を 1 コマ進め、$.ui.blit で Raster だけを書き換える。
//   POLL_TICKS コマごとに $.agent.list() で顔ぶれを揃え、終わったエージェントを消し始める。
//   全員が消えきったら帯を描き直させ、描くものが無ければ次のコマで止まる。
//   止めるのは帯が「描くものなし」と言ったときだけ。blit が通らない状態が続いたら
//   止めずに帯を描き直させ、作り直された帯で続ける。
// 見張り（keepAlive）: タイマーは黙って終わることがある（$.clock.every は 1 回拒否されると終わる）。
//   タイマーは 1 秒ごとに鼓動（lastBeat）を残す。帯の描き直しとツール呼び出しのたびに、
//   鼓動が STALL_MS 途絶えていればタイマーを張り直す。
// tool.call: 呼び出し元の 1 体に活動を知らせる（居眠りから起き、失敗なら驚き、テストが通れば紙吹雪、タスクが終われば跳ねて紙吹雪。呼び出しが動いている間は眠らない）。
//   編集系のツールならハンマー、調べる系なら虫めがね、Write は鉛筆、Agent は旗、待ちを始めるツールは砂時計、
//   テストを走らせる Bash はフラスコを、使っている間と使い終えてから 10 秒（/config で変えられる）持たせる。
//   道具は持っている間ずっと動く。持ち替えてから 1.5 秒は次の道具に替えない（.scratch/props/spec.md）。
//   紙吹雪とタスクの終わりは .scratch/cheer/spec.md。開いているタスクの一覧は、読み直しでも消えない $.state に持つ。
// session.compact: 会話の圧縮の間、そのループのマスコットをぺしゃんこにする（.scratch/squash/spec.md）。
// 行列: タイマーの 1 コマごとに、ときどき仲間が本体のあとを一列についていく（.scratch/parade/spec.md）。
// ひとり遊び: 本体がひとりのときは、ときどき波乗りか蝶々を追いかける遊びをする（.scratch/play/spec.md）。
// 飾り: 本体が作業中にたまに、ふわっと消えて、王冠・サングラス・ヘッドフォン・小鳥のどれかを付けた姿で現れ直し、数秒したらまた消えて飾りなしで戻る（.scratch/outfits/spec.md・.scratch/outfit-fade/spec.md）。
// /clawd <演目>: 偶然を待たずに演目（波乗り・蝶々・飾り・紙吹雪・驚き・居眠り・ぺしゃんこ・道具の動き・タスクが終わった喜び）を演じさせる。出番の間は作業中でなくても本体を出す
//   （出番の進め方は tricks.ts。.scratch/tricks/spec.md）。
// session.start: /clawd を登録する。このセッションで 2 回目以降の読み込み（読み直し）なら、紙吹雪の出番と回数のトーストで知らせる
//   （.scratch/reload-fanfare/spec.md。回数は読み直しでも消えない $.state に持つ）。
// 狭い会話欄: min_columns（/config。既定 100 桁）より狭ければ、本体も仲間も出さず、/clawd は断る（.scratch/narrow/spec.md）。
// Raster はターミナルにしかないので、ほかの画面では何も描かない。
//
// エンジンは on(...) と $.noun.method(...) をソースから読むので、$ を受け取る
// ヘルパーはファイルの最上位に関数宣言で置く。

import { atom, update } from 'claude-code'
import type { AgentInfo, AgentStatus, EngineInterface, Register } from 'claude-code'

import {
  actors,
  advance,
  assemble,
  celebrate,
  type Crew,
  disengage,
  beginSwap,
  engage,
  isVisible,
  join,
  lineUp,
  MAIN,
  poke,
  rejoice,
  release,
  setMain,
  settleAway,
  squeeze,
  startPlay,
  sync,
  type Timing,
  timingOf,
  unsqueeze,
  wantsMain,
  wield,
} from './crew'
import { propFor } from './props'
import { follow, type Joy, newsOf, type OpenTasks } from './tasks'
import { cue, cutShort, parseTrick, perform, type Show, type TrickId, TRICKS } from './tricks'
import { FLOOR_COLUMNS, minColumnsOf } from './room'
import { paint, SPRITE_ROWS } from './sprite'

const KEY = 'clawd'
/** 演目を演じさせるスラッシュコマンド（.scratch/tricks/spec.md） */
const COMMAND = 'clawd'
/** このセッションで session.start を受けた回数（.scratch/reload-fanfare/spec.md の R3） */
const LOADS = atom({ plugin: 'clawd-wander', key: 'loads' } as const, 0)
/** 開いているタスクの一覧（.scratch/cheer/spec.md の R7） */
const OPEN_TASKS = atom({ plugin: 'clawd-wander', key: 'openTasks' } as const, [] as OpenTasks)
const TICK_MS = 100
/** 何コマごとにエージェントの一覧を見直すか（10 コマ = 1 秒） */
const POLL_TICKS = 10
/** blit がこの回数続けて通らなければ、帯が作り直されたとみなして描き直させる */
const MAX_MISSES = 10
/** 鼓動がこの時間途絶えたら、タイマーが終わったとみなして張り直す */
const STALL_MS = 2000
/** 「動いている」とみなすエージェントの状態。idle と終了済みは数えない */
const ACTIVE: ReadonlySet<AgentStatus> = new Set(['pending', 'running', 'waiting'])

/** いま Clawd を描いている帯。描いていなければ null */
type Stage = { requestId: string; columns: number }

let crew: Crew = assemble()
let stage: Stage | null = null
let timer: { cancel: () => void } | null = null
let misses = 0
let ticks = 0
/** タイマーが最後に鼓動した時刻（POLL_TICKS コマごとに残す） */
let lastBeat = 0
/** 最後に受け取った「Claude が作業中か」。仲間の一覧を見直したときに本体の出入りを決めるのに使う */
let lastWorking = false
/** 最後に描いた帯の幅（ピクセル）。新しい仲間の出現位置を決めるのに使う */
let lastCanvas = 0
/** /config で決めた居眠り・道具の時間（.scratch/config/spec.md）。設定が変わるとモジュールごと読み直される */
let timing: Timing = timingOf({})
/** /config でひとり遊びを止めていなければ true（.scratch/play/spec.md の R5） */
let plays = true
/** /config で飾りを止めていなければ true（.scratch/outfit-fade/spec.md の R7） */
let dresses = true
/** /clawd で頼まれた演目の出番。出番が無ければ null（.scratch/tricks/spec.md） */
let show: Show | null = null
/** 出すのに要る会話欄の桁数（/config。.scratch/narrow/spec.md） */
let minColumns = minColumnsOf({})
/** 会話欄が狭くて隠れている間は、その桁数。隠れていなければ null */
let cramped: number | null = null

export const register: Register = (on, options) => {
  timing = timingOf(options)
  plays = options.play !== false
  dresses = options.outfits !== false
  minColumns = minColumnsOf(options)
  // tricks の R13: 作業中にも打て、ターンの終わりを待たずにすぐ効く
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Clawd に演目をすぐ演じさせる（引数なしならランダム）',
      argumentHint: `[${TRICKS.join('|')}]`,
      immediate: true,
    })
    // reload-fanfare の R1・R2: 2 回目以降の読み込みは読み直し
    const loads = await update($, LOADS, n => n + 1)
    if (loads >= 2) {
      summon($, 'confetti')
      $.ui.toast(`clawd-wander を読み直しました（#${loads - 1}）`)
    }
    return next(e)
  })

  // tricks の R1〜R3・R7・R8: 演目を待ち始め、本体を呼び出す。知らない演目なら一覧を返す
  on('command.run', { command: COMMAND }, async ($, e) => {
    const trick = parseTrick(e.args, Math.random)
    if (trick === null) return { text: `知らない演目です: ${e.args.trim()}\n演目: ${TRICKS.join(', ')}` }
    // narrow の R3
    if (cramped !== null) return { text: `会話欄が狭いので、Clawd は出せません（いま ${cramped} 桁。${minColumns} 桁以上で出ます）` }
    summon($, trick)
    return { text: `Clawd が ${trick} を演じます` }
  })

  on('agent.spawn', async ($, e, next) => {
    const result = await next(e)
    if (result.agentId !== undefined) {
      crew = join(crew, result.agentId, Math.random, lastCanvas, timing)
      $.ui.invalidate('ui.render')
    }
    return result
  })

  // 見張りのきっかけと、呼び出し元への活動の知らせ。ツールの呼び出しそのものには手を出さない
  on('tool.call', async ($, e, next) => {
    keepAlive($).catch(() => undefined)
    const id = e.agentId ?? MAIN
    // Bash はコマンドの中身で道具を決める（テストを走らせるならフラスコ。props の R20）
    const command = e.tool === 'Bash' ? e.command : undefined
    crew = engage(wield(poke(crew, id, false), id, e.tool, command, timing), id)
    // 1 つの呼び出しは 1 回だけ使い終える。中断されたらその時点で（props の R16）、例外で抜けても（R13）
    let ended = false
    const end = () => {
      if (ended) return
      ended = true
      crew = disengage(release(crew, id, e.tool, command, timing), id)
    }
    next.signal.addEventListener('abort', end, { once: true })
    // 付けた時点で中断済みなら、abort はもう届かない
    if (next.signal.aborted) end()
    try {
      const result = await next(e)
      const failed = result.deny !== undefined || result.isError === true
      crew = poke(crew, id, failed)
      // cheer の R1・R3: テストを走らせる Bash が成功したら、紙吹雪を降らせる
      if (!failed && propFor(e.tool, command) === 'flask') crew = celebrate(crew, id)
      // cheer の R13: 結果を返すのを待たせず、記録に失敗しても呼び出しはそのまま通す
      if (!failed) followTasks($, id, e.tool, result.result).catch(() => undefined)
      return result
    } finally {
      end()
    }
  })

  // squash の R1・R3: 会話の圧縮の間、そのループのマスコットを押しつぶし、終わったら（取りやめ・例外でも）戻す。
  // precompute は前もって計算するだけで会話は変わらないので、何もしない
  on('session.compact', async ($, e, next) => {
    if (e.trigger === 'precompute') return next(e)
    const id = e.agentId ?? MAIN
    crew = squeeze(crew, id)
    try {
      return await next(e)
    } finally {
      crew = unsqueeze(crew, id)
    }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const ui = $.ui.resolve(e)
    const { isWorking, hasSurvey, bodyColumns } = e.props
    lastWorking = isWorking
    const wasCramped = cramped !== null
    // 境目は会話欄の幅と比べる。帯の幅（bodyColumns）は右端の [-] の分だけ狭く、端末の桁数と合わない
    const width = e.viewport?.columns ?? bodyColumns
    cramped = width < minColumns || bodyColumns < FLOOR_COLUMNS ? width : null
    if (cramped !== null) {
      // narrow の R4: 演じている途中で狭まったら、後始末をして打ち切る
      crew = cutShort(crew, show)
      show = null
      lastCanvas = bodyColumns * 2
    } else if (wasCramped) {
      await rollCall($, bodyColumns * 2)
    }
    // 本体は、Claude が作業中か、サブエージェントが動いているか、圧縮でつぶれている・戻っている間だけ出す（.scratch/always/spec.md・.scratch/squash/spec.md の R7）
    // tricks の R4: 出番の間は作業中でなくても出す
    crew = setMain(crew, wantsMain(crew, isWorking || show !== null))
    // narrow の R8: 隠れている間は消える途中を進められないので、隠れるときも、また出るときも、その場で消えきらせる
    if (cramped !== null || wasCramped) crew = settleAway(crew)
    if (!isVisible(crew) || hasSurvey || !('Raster' in ui) || cramped !== null) {
      stage = null
      return next(e)
    }

    stage = { requestId: e.requestId, columns: bodyColumns }
    lastCanvas = bodyColumns * 2
    await keepAlive($)

    const { Box, Raster } = ui
    // 帯の最下行に置く。帯と入力欄の間の空き行は帯の外で、absolute でずらしても切り取られる（2026-10-06 に実測）
    const clawd = Raster({ key: KEY, columns: bodyColumns, rows: SPRITE_ROWS, cells: frame(stage) })
    const theirs = await next(e)
    return Box({ flexDirection: 'column', children: theirs ? [theirs, clawd] : [clawd] })
  })
}

function tick($: EngineInterface) {
  if (stage === null) {
    stop()
    return
  }
  ticks += 1
  if (ticks % POLL_TICKS === 0) {
    $.clock.now().then(
      now => {
        lastBeat = now
      },
      () => undefined,
    )
    $.agent.list().then(
      list => refresh($, list),
      () => undefined,
    )
  }
  const canvas = stage.columns * 2
  stageTrick($, canvas)
  // tricks の R10: 出番の間は、ひとりでに行列・ひとり遊び・飾りの入れ替えを始めない
  const free = show === null
  const lined = free ? lineUp(crew, Math.random, canvas, timing) : crew
  const played = free && plays ? startPlay(lined, Math.random, canvas, timing) : lined
  crew = advance(free && dresses ? beginSwap(played, Math.random, timing) : played, canvas, Math.random, timing)
  if (!isVisible(crew)) {
    // 最後の 1 体が消えきった。帯を描き直させ、描くものが無ければ次のコマで止まる
    $.ui.invalidate('ui.render')
  }
  $.ui
    .blit({
      requestId: stage.requestId,
      key: KEY,
      columns: stage.columns,
      rows: SPRITE_ROWS,
      cells: frame(stage),
    })
    .then(
      result => missed($, result.deny !== undefined),
      () => missed($, true),
    )
}

/** タスクのツールの結果を一覧に反映し、タスクが終わったら喜ばせる。1 件なら終わらせた 1 体、全部なら全員（cheer の R6・R7） */
async function followTasks($: EngineInterface, id: string, tool: string, result: unknown) {
  const news = newsOf(tool, result)
  if (news === null) return
  let joy: Joy | null = null
  await update($, OPEN_TASKS, open => {
    const next = follow(open, news)
    joy = next.joy
    return next.open
  })
  if (joy !== null) crew = rejoice(crew, joy === 'all' ? null : id)
}

/** 演目 `trick` の出番を始め、本体を呼び出して帯を描き直させる（tricks の R1・R7・R8） */
function summon($: EngineInterface, trick: TrickId) {
  ;({ crew, show } = cue(crew, show, trick))
  crew = setMain(crew, true)
  $.ui.invalidate('ui.render')
}

/**
 * 出番を 1 コマ進める（tricks の状態遷移表）。始められずにやめたら理由をトーストで知らせ（R6）、
 * 出番が終わったら、作業中でなければ本体を消し始める（R5）
 */
function stageTrick($: EngineInterface, canvas: number) {
  if (show === null) return
  const next = perform(crew, show, canvas, Math.random, timing)
  crew = next.crew
  show = next.show
  if (next.excuse !== undefined) $.ui.toast(next.excuse)
  if (show === null) crew = setMain(crew, wantsMain(crew, lastWorking))
}

/**
 * タイマーが生きているか確かめ、終わっていたら張り直す。描くものが無ければ何もしない。
 * 鼓動が STALL_MS 途絶えていたら、終わったとみなす。
 */
async function keepAlive($: EngineInterface) {
  if (stage === null) return
  const now = await $.clock.now()
  if (timer !== null && now - lastBeat >= STALL_MS) {
    timer.cancel()
    timer = null
  }
  if (timer === null) {
    lastBeat = now
    timer = $.clock.every(TICK_MS, () => tick($))
  }
}

/** エージェントの一覧に顔ぶれを揃える。描く・描かないが変わるなら帯を描き直す */
function refresh($: EngineInterface, list: readonly AgentInfo[]) {
  const wasVisible = isVisible(crew)
  crew = sync(crew, activeIds(list), Math.random, lastCanvas, timing)
  // 仲間がいなくなって Claude も作業しておらず、つぶれても戻ってもいなければ、本体も消え始める
  crew = setMain(crew, wantsMain(crew, lastWorking || show !== null))
  if (isVisible(crew) !== wasVisible) {
    $.ui.invalidate('ui.render')
  }
}

const activeIds = (list: readonly AgentInfo[]) => list.filter(agent => ACTIVE.has(agent.status)).map(agent => agent.id)

/**
 * 隠れていた帯がまた出る前に、隠れている間に終わったエージェントの仲間を外す（narrow の R8）。
 * 一覧を読めなければ顔ぶれはそのまま（次の見直しで揃う）
 */
async function rollCall($: EngineInterface, canvas: number) {
  const list = await $.agent.list().catch(() => null)
  if (list !== null) crew = sync(crew, activeIds(list), Math.random, canvas, timing)
}

function frame(at: Stage) {
  return paint(actors(crew, timing), at.columns)
}

/** blit が通らない状態が続いたら、止めずに帯を描き直させる（作り直された帯に新しく描く） */
function missed($: EngineInterface, isMiss: boolean) {
  misses = isMiss ? misses + 1 : 0
  if (misses >= MAX_MISSES) {
    misses = 0
    $.ui.invalidate('ui.render')
  }
}

function stop() {
  timer?.cancel()
  timer = null
  stage = null
  misses = 0
}
