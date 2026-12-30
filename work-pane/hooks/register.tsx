// work-pane: チャットの横のペイン（狭い端末では入力欄の上の帯）に、このセッションの状況と、切り替えて見るタスク・エージェントの木と地図・差分を出す。
// 仕様は ~/git/dev/claude-mods/.scratch/work-pane/spec.md（コメントの R 番号はそこを指す）。
// 中身の組み立ては model.ts、ここは Claude Code のイベントと $.state をつなぐだけ。

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, RenderInput, Timer } from 'claude-code'

import type { AgentSnap, Counts, DiffBase, DiffState, LastWords, Now, PaneTab, PaneView, PatchState, Peer, Seat, Task, Touch, UsageNow } from '../types'
import { argOf, descOf, doingOf, EMPTY_NOW, firstSentence } from './doing'
import type { NodeState } from './doing'
import { herdrResult, nextPeers, sameTab, withAsking } from './herdr'
import type { HerdrResult } from './herdr'
import {
  activeTask,
  brief,
  carried,
  cellsOf,
  created,
  diffRows,
  fit,
  hideFinished,
  keepDropped,
  keptPin,
  isAsking,
  isAtRest,
  isFinished,
  isFresh,
  MAIN,
  newlyFinished,
  peerDoing,
  peerLook,
  ratioBar,
  relativeTo,
  shownFile,
  STILL,
  taskGlance,
  taskView,
  wholeHunks,
  tokens,
  tree,
  updated,
  costText,
  withPeers,
  ago,
  hms,
} from './model'
import type { Look, PeerRow } from './model'
import { addTouch, assignSlots, drawList, isHumanAsk, MAX_MAP_AGENTS, touchOf, TRUNK_MS } from './map'
import type { MapNode, Part } from './map'
import { BEAT } from './beat'
import { buildScene } from './scene'
import { callingOf, foremost } from './neon/fx'
import type { Running } from './neon/fx'
import { coverWith, FIGURE, figureCells, fitsRaster, installNeon, noteEnd, noteFx, noteStart, perform, recentFx, standAt } from './neon/layer'
import { parseShow, SHOW_HELP, SHOWS } from './neon/show'
import { litDigits, partsOf } from './neon/parts'
import { SpriteHold } from './neon/hold'
import { place } from './neon/place'
import { Revival } from './revive'
import { BAND_MIN_ROWS, BAND_SHARE, seatFromPane, seatOf } from './seat'
import { askingAfter, bodyOf, lastStepOf, lastToolOf, projectDirOf, scanTouches, toolUsesIn, Transcript } from './transcript'

const PANE = 'work-pane'
/** グラフの操作のヒント（R121）。キーは図をクリックしてから届き、Esc で入力欄に戻る（R116） */
const MAP_HINT = 'クリックで選択 · n/p 次・前 · hjkl/矢印 移動 · Esc 戻る'
/** グラフの下の一覧の、区切り線と見出しの行数（R215） */
const GLANCE_HEAD_ROWS = 2
const TITLE = '作業のいま'
const COMMAND = 'work'
/** エージェント一覧を読み直す間隔（R12） */
export const POLL_MS = 2000
/** 呼び出しが終わったら差分を取り直すツール（R16） */
const WRITERS = new Set(['Edit', 'Write', 'NotebookEdit', 'Bash'])

// 形を変えたら shape を上げる。古い形の値は読み込み時に捨てられる
const tasks = atom({ plugin: 'work-pane', key: 'tasks' } as const, [] as Task[], { shape: 'tasks-1' })
const tools = atom({ plugin: 'work-pane', key: 'tools' } as const, {} as Record<string, string>, { shape: 'tools-1' })
const agents = atom({ plugin: 'work-pane', key: 'agents' } as const, [] as AgentSnap[], { shape: 'agents-2' })
const hidden = atom({ plugin: 'work-pane', key: 'hidden' } as const, [] as string[], { shape: 'hidden-1' })
const base = atom({ plugin: 'work-pane', key: 'base' } as const, 'head' as DiffBase, { shape: 'base-1' })
const diff = atom({ plugin: 'work-pane', key: 'diff' } as const, { kind: 'pending' } as DiffState, { shape: 'diff-2' })
const isOpen = atom({ plugin: 'work-pane', key: 'isOpen' } as const, false, { shape: 'open-1' })
/** どこに描いているか。null はまだ決めていない（最初の描画で端末の幅を見て決める。R1） */
const seat = atom({ plugin: 'work-pane', key: 'seat' } as const, null as Seat | null, { shape: 'seat-1' })
const doneAt = atom({ plugin: 'work-pane', key: 'doneAt' } as const, {} as Record<string, number>, { shape: 'done-1' })
const usage = atom({ plugin: 'work-pane', key: 'usage' } as const, { usd: null, percent: null } as UsageNow, { shape: 'usage-1' })
const words = atom({ plugin: 'work-pane', key: 'words' } as const, {} as Record<string, LastWords>, { shape: 'words-1' })
const counts = atom({ plugin: 'work-pane', key: 'counts' } as const, {} as Record<string, Counts>, { shape: 'counts-1' })
const peers = atom({ plugin: 'work-pane', key: 'peers' } as const, [] as Peer[], { shape: 'peers-1' })
const touches = atom({ plugin: 'work-pane', key: 'touches' } as const, {} as Record<string, Touch[]>, { shape: 'touches-1' })
const paneView = atom({ plugin: 'work-pane', key: 'view' } as const, 'map' as PaneView, { shape: 'view-1' })
const tab = atom({ plugin: 'work-pane', key: 'tab' } as const, 'agents' as PaneTab, { shape: 'tab-1' }) // R87
const edited = atom({ plugin: 'work-pane', key: 'edited' } as const, null as string | null, { shape: 'edited-1' })
const pinned = atom({ plugin: 'work-pane', key: 'pinned' } as const, null as string | null, { shape: 'pinned-1' })
const nowOf = atom({ plugin: 'work-pane', key: 'now' } as const, {} as Record<string, Now>, { shape: 'now-1' }) // R124〜R126
const patch = atom({ plugin: 'work-pane', key: 'patch' } as const, { kind: 'none' } as PatchState, { shape: 'patch-1' })
const doing = atom({ plugin: 'work-pane', key: 'doing' } as const, {} as Record<string, string>, { shape: 'doing-1' })
const turnAt = atom({ plugin: 'work-pane', key: 'turnAt' } as const, null as number | null, { shape: 'turn-at-1' })

/** サブセッションのログが見つからなかったとき、探し直すまでの間（R56） */
const RETRY_MS = 30_000

/** 一覧を読み直すタイマー。再読み込みで消えるので、session.start で張り直す */
let polling: Timer | null = null
/** 移りたい席と、移している最中か。移している間に幅がまた変わったら、最後の席に合わせる（R153） */
let wantedSeat: Seat | null = null
let isMoving = false
/** エンジンのペインを開いているか。読み直しではエンジンがペインを閉じるので、false から始めてよい */
let isPaneOpen = false
/** ペインを開いてから一覧を読んだか。開いた時点ですでに終わっていたエージェントは「終わったばかり」に数えない（R27） */
let primed = false
/** 差分を取っている最中か、その間にもう一度頼まれたか */
let diffing = false
let diffAgain = false
/** 差分の中身を取っている最中か、その間にもう一度頼まれたか（R92） */
let patching = false
let patchAgain = false
/** このセッションの ID・herdr のペイン ID（herdr の外では null）・ログの置き場（projects の根）。始まったときと、会話が入れ替わったときに埋める */
let selfId: string | null = null
let selfPane: string | null = null
/** この mod を読み込んだ時刻。サブセッションのログのうち、これより前の呼び出しは光らせない（R66）。読み込むまでは全部を前とみなす */
let loadedAt = Number.POSITIVE_INFINITY
let logRoot: string | null = null
/** サブセッションのログ。見つからなかったものは探した時刻（R56） */
const peerLogs = new Map<string, Transcript | number>()
/** サブセッションの作業場所（herdr の cwd）。ログを探す近道に使う */
const peerCwd = new Map<string, string>()
/** ログで答えの無い AskUserQuestion が見えているサブセッションの ID（R131） */
const peerAsking = new Set<string>()
/** ノードごとの、直近のツールの呼び出しの時刻（R134）。鼓動の速さにだけ使うので、読み直しで消えてもよい */
const callTimes = new Map<string, number[]>()
/** main が実行中のツールが続けさせるもの（R204・R207・R209・R241）。同時に呼ばれた分だけ並ぶ */
let mainCalls: (Running | 'other')[] = []
/** グラフに Clawd を出しているか（R249）。clawd はドット絵、glyph は 1 文字の記号、hidden はほかの欄や表示。まだ描いていなければ null */
let stageKind: 'clawd' | 'glyph' | 'hidden' | null = null
/** 外れたグラフの出し直し（R266） */
const graphs = new Revival(['neon', 'graph'])
/** ドット絵へ戻すのを待つ（R269） */
const sprites = new SpriteHold()
/** 開いてから演じるまで（ms。R250）。描き始めたときの記録には反応しない（R180）ので、描き始めるのを待つ */
const OPENING_MS = 1000
/** サブセッションごとの、数えた tool_use の ID（R134）。ログを重ねて読み返すので、同じ呼び出しを 2 回数えない */
const peerCalls = new Map<string, string[]>()
/** 覚えておく ID の数。重ねて読み返す範囲より十分多ければよい */
const MAX_PEER_CALLS = 500

/** 呼び出しを 1 件記録し、数える時間より古いものを捨てる（R134） */
function noteCall(who: string, at: number) {
  callTimes.set(who, [...(callTimes.get(who) ?? []).filter(t => at - t < BEAT.windowMs), at])
}
/** ログを探す根。このセッションの根と、ほかの設定フォルダ（~/.claude*）の projects。初めて探すときに決める */
let logRoots: string[] | null = null
/** 人が依頼を送ってから、まだ main のターンが始まっていない（R65・R77） */
let asked = false
/** サブセッションごとに、記録した tool_use の id（R66: 同じ id は 1 回だけ数える） */
const peerSeen = new Map<string, Set<string>>()
/** サブセッションごとに、区切りに使った依頼の id（R67: ログを重ねて読み直しても区切り直さない） */
const peerPrompts = new Map<string, Set<string>>()
/** 地図のエージェントの置き場（R79）。描くたびに、いなくなったものを外し、新しいものに空きを当てる */
let mapSlots: ReadonlyMap<string, number> = new Map()
/** herdr を起動できなかった。再読み込みまで呼ばない（R55） */
let herdrGone = false
/** 読み取りが前の周期から続いているもの。重ねて走らせない */
const running = new Set<string>()

/** ネオンの演出を出すか（R159）。オフならフックも足さず、出来事も記録しない（R160） */
let isNeon = false

export const register: Register = (on, options) => {
  isNeon = options.neon !== false
  if (isNeon) installNeon(on)

  on('session.start', async ($, e, next) => {
    loadedAt = await $.clock.now()
    const started = await next(e)
    await $.command.register({ name: COMMAND, description: '作業のいま（状況・タスク・エージェント・差分）のペインを開閉する。名前を付けると、グラフの Clawd が演じる', argumentHint: `[${SHOWS.join('|')}] [gold]` })
    await learnSession($).catch(() => undefined) // 取れなくてもペインは開く（サブセッションが見えなくなるだけ）
    await show($) // R1: 置き場所は、最初の描画で端末の幅を見て決める
    return started
  })

  // 会話が入れ替わる（/clear・/resume・/branch など）と、エンジンは $.state だけを初期値に戻す。右のペインと、このファイルの変数は残る
  on('session.load', async ($, e, next) => {
    const from = selfId
    const putBack = await holdOver($)
    const isShown = polling !== null
    // 入れ替わりの途中で読み取ると、初期値に戻った isOpen を「/work で閉じられた」と取り違えて、ペインを閉じてしまう（settle）
    polling?.cancel()
    try {
      const result = await next(e)
      await learnSession($).catch(() => undefined)
      if (selfId !== from) await putBack() // R228: ID が同じ（/rewind・取りやめ）なら、$.state は残っている
      return result
    } finally {
      // このフックの中の read は入れ替わる前の値を返すので、終わってから読み始める
      if (isShown) $.clock.after(0, () => startPolling($))
    }
  }).catch(($, e, next) => next(e)) // R229: 引き継ぎに失敗しても、会話の入れ替えは止めない

  // R45: ステップの始まりを、エージェントごとに数える。流れ（text）には触らない
  // R124: ステップの始まりで、そのノードの発話とツールを空にし、終わったら発話の先頭 1 文を覚える（同じステップの発話だけを使う）
  on('turn.step', async function* ($, e, next) {
    const who = e.agentId ?? MAIN
    count($, who, 'steps')
    await update($, nowOf, all => ({ ...all, [who]: EMPTY_NOW }))
    const result = yield* next(e)
    const said = firstSentence(result.answer)
    if (said !== '') await update($, nowOf, all => ({ ...all, [who]: { ...(all[who] ?? EMPTY_NOW), said } }))
    return result
  })

  // R2
  on('command.run', { command: COMMAND }, async ($, e) => {
    const act = parseShow(e.args)
    if (act === 'unknown') return { text: SHOW_HELP } // R248
    if (act !== null) {
      if (!isNeon) return { text: excuseFor('hidden') }
      if (!(await read($, isOpen))) {
        await show($)
        if (seatOf(e.presentation) === 'dock') moveTo($, 'dock')
        $.clock.after(OPENING_MS, () => (stageKind === 'clawd' ? perform($, act) : $.ui.toast(excuseFor(stageKind)))) // R250
        return { text: `${TITLE}を開いて、${act.kind} を演じます` }
      }
      if (stageKind !== 'clawd') return { text: excuseFor(stageKind) } // R249
      perform($, act)
      return { text: `Clawd が ${act.kind} を演じます` }
    }
    if (await read($, isOpen)) {
      await $.ui.close({ id: PANE })
      await closed($)
      return { text: `${TITLE}を閉じました` }
    }
    await show($)
    // 人に頼まれた open として開く（頼まれていない open は、狭い端末でエンジンが待たせる）
    if (seatOf(e.presentation) === 'dock') moveTo($, 'dock')
    return { text: `${TITLE}を開きました` }
  }).catch(() => ({ text: `${TITLE}を開閉できませんでした` }))

  // 人がペインを閉じたとき（R3）。この mod が閉じるのは、帯へ移るとき（出したまま。R153）と /work（自分で closed を呼ぶ）
  on('ui.close', async ($, e, next) => {
    const result = await next(e)
    if (e.id !== PANE) return result
    isPaneOpen = false
    if (e.origin.kind !== 'plugin') await closed($)
    return result
  }).catch(($, e, next) => next(e)) // 記録に失敗しても閉じる操作は止めない

  on('tool.call', async ($, e, next) => {
    const who = e.agentId ?? MAIN
    const input = e as unknown as Readonly<Record<string, unknown>>
    const calling = callingOf(e.tool, input)
    if (who === MAIN) mainCalls = [...mainCalls, calling]
    await update($, tools, all => ({ ...all, [who]: brief(e.tool, input) })) // R11
    await update($, nowOf, all => ({ ...all, [who]: { ...(all[who] ?? EMPTY_NOW), ...stepOf(e.tool, input) } })) // R125・R126
    count($, who, 'calls') // R46
    noteCall(who, await $.clock.now()) // R134
    if (isNeon) noteStart($, who, { tool: e.tool, input })
    const ran = await next(e).finally(() => {
      const i = who === MAIN ? mainCalls.indexOf(calling) : -1
      if (i >= 0) mainCalls = mainCalls.filter((_, j) => j !== i)
    })
    const failed = ran.deny !== undefined || ran.isError === true // R8
    const touched = failed ? null : touchOf(e.tool, input) // R63・R64
    if (touched !== null) {
      const at = await $.clock.now()
      await update($, touches, all => ({ ...all, [who]: addTouch(all[who] ?? [], { ...touched, at }) }))
      if (touched.kind === 'write') await update($, edited, () => touched.path) // R93: 追従するファイル（S1）
    }
    if (!failed && e.tool === 'TaskCreate') {
      const task = (ran.result as { task?: { id?: unknown; subject?: unknown } } | undefined)?.task
      if (typeof task?.id === 'string') {
        const subject = typeof task.subject === 'string' ? task.subject : e.subject
        await update($, tasks, list => created(list, task.id as string, subject)) // R4
      }
    }
    if (!failed && e.tool === 'TaskUpdate') {
      const ok = (ran.result as { success?: unknown } | undefined)?.success !== false
      if (ok) {
        await update($, tasks, list => updated(list, { taskId: e.taskId, subject: e.subject, status: e.status })) // R5〜R7
      }
    }
    if (WRITERS.has(e.tool) && (await read($, isOpen))) refreshDiff($) // R16
    if (isNeon) noteEnd($, who, { tool: e.tool, input }, ran, touched)
    return ran
  }).catch(($, e, next) => next(e)) // 見ているだけなので、記録に失敗しても呼び出しはそのまま通す

  // R14・R65: 人が送った依頼を覚えておき、それで始まる main のターンで、終わったエージェントを外し地図の記録を区切る
  on('prompt.submit', async ($, e, next) => {
    if (isHumanAsk(e.origin.kind)) {
      asked = true
      if (isNeon) noteFx($, 'send', MAIN)
    }
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      mainCalls = []
      const at = await $.clock.now()
      await update($, turnAt, () => at) // R106・R111: main はターンの途中。動き出した時刻を覚える
    }
    // R14・R65・R77・R78: 人の依頼で始まった main のターンだけ、終わったエージェントを外し、main とサブエージェントの記録を消す。
    // サブエージェントの報告や通知で始まったターンでは残す（報告は main のターンを新しく始めるため、ここで外すと
    // 報告が届いた瞬間に、そのエージェントが触ったファイルごと見えなくなる）。サブセッションの記録は、そのログの依頼で区切る（R67）
    if (e.agentId === undefined && asked) {
      asked = false
      const now = await read($, agents)
      await update($, hidden, list => hideFinished(list, now))
      await update($, touches, all => Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith('peer:'))))
      // R95: 固定したファイルを解いて追従に戻す（S3・S7）
      if ((await read($, pinned)) !== null) {
        await update($, pinned, () => null)
        if (await read($, isOpen)) refreshPatch($)
      }
    }
    return next(e)
  })

  // R16: ターンが終わったら差分を取り直す
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    // 必殺技（R204）の前に入力待ちの姿が挟まらないように、ターンの終わりより先に記録する
    if (isNeon && e.agentId === undefined && e.reason === 'answer') noteFx($, 'turn', MAIN) // R163
    if (e.agentId === undefined) await update($, turnAt, () => null) // R107: 中断で終わったときも止める
    if (e.agentId === undefined && (await read($, isOpen))) refreshDiff($)
    return result
  })

  // R266・R267: 外れたグラフを、間を空けて出し直す
  on('ui.fault', async ($, e, next) => {
    const wait = graphs.fell(e.element, e.phase, await $.clock.now())
    if (wait !== null)
      $.clock.after(wait, () => {
        graphs.revive()
        $.ui.invalidate('ui.render')
      })
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    // R152: 右にいる間の viewport は会話の幅なので、全幅に戻して比べる
    if (e.surface === 'terminal' && (e.props.placement === 'dock' || e.props.placement === 'inline') && e.viewport !== undefined) {
      if (seatFromPane(e.props.placement, e.viewport, e.props.bodyColumns) === 'band') moveAfterDraw($, 'band') // R268
    }
    return draw($, e, e.props.bodyColumns)
  })

  // R151〜R155: 狭い端末では、入力欄のすぐ上の帯に出す。帯はペインが無くても描かれるので、広がったときに右へ戻すのもここ
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const now = await read($, seat)
    if (!(await read($, isOpen))) return next(e)
    if (now !== 'dock' && (e.surface === 'terminal' || now === null)) {
      const want = e.surface === 'terminal' ? seatOf(e.viewport) : 'dock'
      if (want !== now) moveAfterDraw($, want)
      if (want === 'dock') return next(e)
    }
    if (now === 'dock' || e.props.hasSurvey) return next(e)
    return e.props.maxRows < BAND_MIN_ROWS ? drawLine($, e, e.props.bodyColumns) : draw($, e, e.props.bodyColumns)
  })
}

/** 状況・切り替えのボタン・選んだ欄を描く。右のペインと帯で共用する */
async function draw($: EngineInterface, e: RenderInput<'Pane'> | RenderInput<'AbovePrompt'>, bodyColumns: number) {
  const isBand = e.component === 'AbovePrompt'
  const ui = $.ui.resolve(e)
  const { Box, Text, Button, Progress, Code } = ui
  // R31: Client を描けるのは端末とデスクトップだけ。vscode・mobile では空の箱になるので、画面の種類で決める
  const Client = (e.surface === 'terminal' || e.surface === 'desktop') && 'Client' in ui ? ui.Client : null
  const Raster = e.surface === 'terminal' && 'Raster' in ui ? ui.Raster : null
  const view = taskView(await read($, tasks))
  const allTools = await read($, tools)
  const rows = tree(await read($, agents), allTools, await read($, hidden))
  const agentById = new Map((await read($, agents)).map(a => [a.id, a]))
  const finishedAt = await read($, doneAt)
  const now = await $.clock.now()
  const which = await read($, base)
  const state = await read($, diff)
  const used = await read($, usage)
  const said = await read($, words)
  const tally = await read($, counts)
  const subs = await read($, peers)
  const shownView = await read($, paneView)
  const allTouches = await read($, touches)
  const shownTab = await read($, tab)
  const pin = await read($, pinned)
  const editedPath = await read($, edited)
  const content = await read($, patch)
  const peerTasks = await read($, doing)
  const width = Math.max(24, bodyColumns)
  /** カードの内側の幅（枠 2 と左右の余白 2 を引く） */
  const inner = width - 4
  const isBusy = (await read($, turnAt)) !== null
  /** ネオンの部品（R159）。オフの設定と、端末でない画面では null（R160・R193） */
  const glow = isNeon && e.surface === 'terminal' && 'Client' in ui ? partsOf(ui, width, isBusy, view.total === 0 ? 0 : view.done / view.total) : null
  // R249: Clawd を出す描画なら、大きさが決まるところで書く（途中で hidden にすると、描いている間の /work が断られる）
  const isStage = glow !== null && shownTab === 'agents' && shownView === 'map'
  if (!isStage) stageKind = 'hidden'
  coverWith(isBand ? 0 : width)
  const costOf = (usd: number | null) => glow?.cost(usd) ?? <Text dimColor>{costText(usd)}</Text>

  // R23・R26・R30・R31: 作業中の印。Client があれば回し、無ければ止まったコマ
  const spinner = (key: string) =>
    Client !== null ? (
      <Client key={key} module="./spinner.tsx" props={{ color: 'claude' }} />
    ) : (
      <Text color="claude">{STILL}</Text>
    )

  // R57: 経過の時計。Client があれば 1 秒ごとに進め、無ければ描いた時点の値
  // anchor は数え始めの時刻。経過は now - anchor
  const clock = (key: string, anchor: number, mode: 'elapsed' | 'ago', opts: { color?: string; isDim?: boolean; before?: string; after?: string } = {}) => {
    const ms = Math.max(0, now - anchor)
    return Client !== null ? (
      <Client key={key} module="./clock.tsx" props={{ anchor, ms, mode, ...opts }} />
    ) : (
      <Text color={opts.color} dimColor={opts.isDim}>
        {`${opts.before ?? ''}${mode === 'elapsed' ? hms(ms) : ago(ms)}${opts.after ?? ''}`}
      </Text>
    )
  }

  // 状態の印。スピナーか、止まった記号
  const markOf = (key: string, look: Look) => (look.isSpinning ? spinner(key) : <Text color={look.color}>{look.mark}</Text>)

  // R22: 角丸の枠と、見出しの右端の添え書き。R89: scroll はペインに収まらない分をスクロールさせる部分（描画全体で 1 つ）。
  // foot はスクロールの外の最下行（R121）
  const card = (title: string, aside: RenderElement | null, body: RenderElement | null, scroll: RenderElement | null = null, foot: RenderElement | null = null) => (
    // R187: ネオンの枠は余白に重ねる 4 辺で描くので、枠の 1 マスを余白に置き換える
    <Box flexDirection="column" {...(glow === null ? { borderStyle: 'round' as const, borderColor: 'subtle', paddingX: 1 } : { paddingX: 2, paddingY: 1 })}>
      {glow?.edges(title)}
      <Box flexDirection="row" justifyContent="space-between">
        {glow?.title(title) ?? <Text bold>{title}</Text>}
        {aside ?? <Text> </Text>}
      </Box>
      {body}
      {scroll === null || isBand ? (
        scroll // 帯では overflowY を使えない（ペイン専用）。収まらない分は、エンジンが帯ごとスクロールさせる（R154）
      ) : (
        <Box flexDirection="column" overflowY="scroll" key="scroll">
          {scroll}
        </Box>
      )}
      {foot}
    </Box>
  )

  // ---- 状況（R33・R38・R43）: このセッションの状態と一文はセッションの画面に出ているので、ここでは出さない ----
  const asking = subs.filter(isAsking).length
  const statusBody =
    asking > 0 ? (
      <Box flexDirection="row" key="asking">
        <Text color="permission">{`◆ サブ ${asking} 件 返事待ち`}</Text>
      </Box>
    ) : null

  // R189・R191: 右のペインだけ、タスクの進み具合を足す。タスクの欄を出しているときは、そちらのバーに任せる
  const bars =
    glow === null || isBand || view.total === 0 || shownTab === 'tasks' ? null : (
      <Box flexDirection="column" key="bars">
        {glow.bar('overall', view.done / view.total, Math.max(4, inner - 6 - cellsOf(`${view.done}/${view.total}`)), `${view.done}/${view.total}`)}
      </Box>
    )

  /** タスク 1 件の行（R9・R23）。isStill なら作業中の印を回さない（R217） */
  const taskRow = (t: Task, isStill = false) =>
    t.status === 'in_progress' ? (
      <Box flexDirection="row" key={`task-row:${t.id}`}>
        {isStill ? <Text color="claude">{STILL}</Text> : spinner(`task:${t.id}`)}
        <Text> {fit(t.subject, inner - 2)}</Text>
      </Box>
    ) : (
      <Text key={`task-row:${t.id}`}>
        <Text color={t.status === 'completed' ? 'success' : 'subtle'}>{t.status === 'completed' ? '✓' : '○'}</Text>
        <Text dimColor={t.status === 'completed'}> {fit(t.subject, inner - 2)}</Text>
      </Text>
    )

  // ---- タスク（R9・R10・R23・R25・R29）: 進捗バーを上に置き、全件の一覧をスクロールさせる ----
  let taskBody: RenderElement
  let taskList: RenderElement | null = null
  if (view.total === 0) taskBody = <Text dimColor>タスク一覧なし</Text>
  else {
    const ratio = view.done / view.total
    taskBody =
      glow !== null ? (
        glow.bar('progress', ratio, Math.max(4, inner - 5))
      ) : Client !== null ? (
        <Client key="progress" module="./bar.tsx" props={{ ratio, cells: Math.max(4, inner - 5) }} />
      ) : (
        <Progress label="完了" value={view.done} max={view.total} valueText={`${view.done}/${view.total}`} color="success" />
      )
    taskList = <Box flexDirection="column">{view.list.map(t => taskRow(t))}</Box>
  }

  // ---- エージェント（R12〜R14・R23・R28・R44・R47・R49〜R51） ----
  const indentOf = (depth: number) => (depth > 0 ? `${'  '.repeat(depth - 1)}└ ` : '')
  const peerRow = (r: PeerRow) => {
    const indent = indentOf(r.depth)
    const pl = peerLook(r.peer.status)
    const room = Math.max(4, inner - cellsOf(indent) - 2)
    const pw = said[r.peer.id]
    const line = pw === undefined ? null : isAtRest(r.peer.status) ? pw.first : pw.last // R41・R53
    const pad = ' '.repeat(cellsOf(indent) + 2)
    const head = `${pl.word} `
    const clockText = pl.clock === 'elapsed' ? hms(now - r.peer.since) : ago(now - r.peer.since)
    const left = room - cellsOf(head) - cellsOf(clockText) - 3
    // R99: 稼働中で作業中のタスクか直近のツールが読めれば「タスク · ツール · 経過」（T1〜T3）、無ければ状態の言葉の形（T4・T5）
    const now2 = peerDoing(r.peer.status, peerTasks[r.peer.id] ?? null, allTools[`peer:${r.peer.id}`] ?? null)
    if (now2 !== null) {
      const avail = room - cellsOf(clockText) - 3
      const task = now2.task === null ? null : fit(now2.task, Math.max(4, avail))
      const toolRoom = avail - (task === null ? 0 : cellsOf(task) + 3)
      const tool = now2.tool === null || toolRoom < 4 ? null : fit(now2.tool, toolRoom)
      return (
        <Box flexDirection="column" key={`row:${r.id}`}>
          <Box flexDirection="row">
            <Text>{indent}</Text>
            {markOf(`peer:${r.peer.id}`, pl)}
            <Text>
              {' '}
              <Text dimColor>セッション</Text> {fit(r.peer.title === '' ? r.peer.id.slice(0, 8) : r.peer.title, Math.max(4, room - 6))}
            </Text>
          </Box>
          <Box flexDirection="row">
            <Text>{pad}</Text>
            {task === null ? null : <Text>{task}</Text>}
            {tool === null ? null : <Text dimColor>{`${task === null ? '' : ' · '}${tool}`}</Text>}
            <Text dimColor> · </Text>
            {clock(`peer-clock:${r.peer.id}`, r.peer.since, 'elapsed', { isDim: true })}
          </Box>
        </Box>
      )
    }
    return (
      <Box flexDirection="column" key={`row:${r.id}`}>
        <Box flexDirection="row">
          <Text>{indent}</Text>
          {markOf(`peer:${r.peer.id}`, pl)}
          <Text>
            {' '}
            <Text dimColor>セッション</Text> {fit(r.peer.title === '' ? r.peer.id.slice(0, 8) : r.peer.title, Math.max(4, room - 6))}
          </Text>
        </Box>
        <Box flexDirection="row">
          <Text>{pad}</Text>
          <Text color={pl.color === 'subtle' ? undefined : pl.color} dimColor={pl.color === 'subtle'}>
            {head}
          </Text>
          {clock(`peer-clock:${r.peer.id}`, r.peer.since, pl.clock === 'elapsed' ? 'elapsed' : 'ago', { isDim: true })}
          {line !== null && left >= 4 ? <Text dimColor>{` · ${fit(line, left)}`}</Text> : null}
        </Box>
      </Box>
    )
  }
  const agentBody = (
    <Box flexDirection="column">
      {withPeers(rows, subs).map(r => {
        if ('peer' in r) return peerRow(r)
        const indent = indentOf(r.depth)
        // 印と空白の 2 マスを除いた幅に、件名、残りに直近のツールを収める
        const room = Math.max(4, inner - cellsOf(indent) - 2)
        const label = fit(r.label, room)
        if (r.depth === 0) {
          const left = room - cellsOf(label) - 2
          const tool = r.tool !== null && left >= 4 ? <Text dimColor>  {fit(r.tool, left)}</Text> : null
          return (
            <Text key="row:main">
              <Text color="claude">●</Text> {label}
              {tool}
            </Text>
          )
        }
        if (r.mark === '') {
          // R44: 動いているサブエージェントは 2 行。2 行目に経過・⟳・⚒・直近のツール・トークン
          const info = agentById.get(r.id)
          const c = tally[r.id] ?? { steps: 0, calls: 0 }
          const pad = ' '.repeat(cellsOf(indent) + 2)
          const startedAt = info === undefined || info.startTime === 0 ? null : info.startTime
          const tail = `⟳${c.steps} ⚒${c.calls}`
          const tok = info === undefined || info.tokenCount <= 0 ? '' : `  ${tokens(info.tokenCount)}` // 0 は「まだ読めていない」
          const toolRoom = room - 2 - 8 - cellsOf(tail) - cellsOf(tok) - 2
          const tool = r.tool !== null && toolRoom >= 4 ? `  ${fit(r.tool, toolRoom)}` : ''
          return (
            <Box flexDirection="column" key={`row:${r.id}`}>
              <Box flexDirection="row">
                <Text>{indent}</Text>
                {spinner(`agent:${r.id}`)}
                <Text> {label}</Text>
              </Box>
              <Box flexDirection="row">
                <Text>{pad}</Text>
                {startedAt === null ? null : clock(`agent-clock:${r.id}`, startedAt, 'elapsed', { isDim: true, after: ' ' })}
                <Text dimColor>{`${tail}${tool}${tok}`}</Text>
              </Box>
            </Box>
          )
        }
        const mark = r.mark
        return (
          <Box flexDirection="row" key={`row:${r.id}`}>
            <Text>{indent}</Text>
            {Client !== null ? (
              <Client
                key={`done:${r.id}`}
                module="./flash.tsx"
                props={{ mark, label, isFresh: isFresh(finishedAt[r.id], now) }}
              />
            ) : (
              <Text>
                <Text color={mark === '✓' ? 'success' : 'error'}>{mark}</Text> <Text dimColor>{label}</Text>
              </Text>
            )}
          </Box>
        )
      })}
    </Box>
  )

  // ---- 差分（R17〜R20・R24・R92〜R98）: ファイル一覧はスクロールさせず、1 ファイルの中身をスクロールさせる ----
  const shown = state.kind === 'files' ? shownFile(state.files, keptPin(pin, state.files), editedPath === null ? null : relativeTo(state.root, editedPath)) : null
  const isPinned = shown !== null && shown === pin
  let diffBody: RenderElement
  let diffScroll: RenderElement | null = null
  if (state.kind === 'pending') diffBody = <Text dimColor>差分を取得中…</Text>
  else if (state.kind === 'none') diffBody = <Text dimColor>差分なし（{state.reason}）</Text>
  else if (state.files.length === 0) diffBody = <Text dimColor>変更なし</Text>
  else {
    const { shown: rowsShown, rest } = diffRows(state.files, shown)
    diffBody = (
      <Box flexDirection="column">
        {rowsShown.map(f => {
          const bar = ratioBar(f.added, f.removed)
          const isShown = f.path === shown
          const tag = isShown && isPinned ? '（固定）' : ''
          // ボタンの中に Box を置くと、端末は左に 1 桁を取る（焦点の印の場所）。
          // カードのボタンは中身の幅に縮むので、行数を右端に寄せる空白は自分で数えて入れる
          const name = fit(f.path, Math.max(4, inner - 25 - cellsOf(tag)))
          const left = 2 + cellsOf(name) + cellsOf(tag) + (f.isUntracked ? 5 : 0) + (f.isBinary ? 9 : 0)
          const right = cellsOf(`+${f.added} -${f.removed} ${bar.plus}${bar.minus}${bar.empty}`)
          const gap = Math.max(1, inner - 1 - left - right)
          return (
            <Button
              key={`file:${f.path}`}
              label={f.path}
              onPress={async () => {
                await update($, pinned, () => f.path) // R94（S2・S6）
                refreshPatch($)
              }}
            >
              <Box flexDirection="row">
                <Text>
                  <Text color="claude">{isShown ? '▸ ' : '  '}</Text>
                  {name}
                  {tag === '' ? '' : <Text dimColor>{tag}</Text>}
                  {f.isUntracked ? <Text color="success"> 新規</Text> : ''}
                  {f.isBinary ? <Text dimColor> バイナリ</Text> : ''}
                </Text>
                <Text>{' '.repeat(gap)}</Text>
                <Text>
                  <Text color="diffAdded">+{f.added}</Text> <Text color="diffRemoved">-{f.removed}</Text>{' '}
                  <Text color="diffAdded">{bar.plus}</Text>
                  <Text color="diffRemoved">{bar.minus}</Text>
                  <Text color="subtle">{bar.empty}</Text>
                </Text>
              </Box>
            </Button>
          )
        })}
        {rest > 0 && <Text dimColor>… 他 {rest} 件</Text>}
      </Box>
    )
    if (shown !== null) {
      const isCurrent = content.kind !== 'none' && content.path === shown && content.base === which
      diffScroll =
        isCurrent && content.kind === 'text' ? (
          <Box flexDirection="column">
            <Code key="patch" source={content.text} format="diff" path={shown} wrap="truncate-end" />
            {content.isCut ? <Text dimColor>… 以降は省略</Text> : null}
          </Box>
        ) : isCurrent && content.kind === 'missing' ? (
          <Text dimColor>中身を出せません（{content.reason}）</Text>
        ) : (
          <Text dimColor>中身を取得中…</Text>
        )
    }
  }

  const toggle = (
    <Button
      key="base"
      hotkey="b"
      onPress={async () => {
        await update($, base, b => (b === 'head' ? 'default' : 'head')) // R17
        refreshDiff($)
      }}
    >
      {which === 'head' ? 'vs HEAD' : 'vs main'}
    </Button>
  )

  // ---- 地図（R60〜R75） ----
  // R60: 木（ツリー）と地図（グラフ）のボタンを並べ、出している方を強調する。キー m はもう一方に付け、押すたびに入れ替わるようにする
  const viewButton = (id: PaneView, label: string) => (
    <Button
      key={`view:${id}`}
      {...(id === shownView ? { variant: 'primary' as const } : { dimColor: true, hotkey: 'm' })}
      onPress={async () => void (await update($, paneView, () => id))}
    >
      {label}
    </Button>
  )
  const viewToggle = (
    <Box flexDirection="row" gap={1}>
      {viewButton('tree', 'ツリー')}
      {viewButton('map', 'グラフ')}
    </Box>
  )
  const startedTurn = await read($, turnAt)
  const allNow = await read($, nowOf)
  const mainTask = view.list.find(t => t.status === 'in_progress')?.subject
  const mainDoing = doingOf({ kind: 'main', state: startedTurn !== null ? 'running' : 'idle', now: allNow[MAIN] ?? EMPTY_NOW, ...(mainTask === undefined ? {} : { task: mainTask }) }) // R122・R130
  const mainNode: MapNode = {
    id: MAIN,
    mark: { kind: 'text', text: '●', color: 'claude' },
    label: 'main',
    kind: 'main',
    title: 'このセッション',
    doing: mainDoing,
    ...(startedTurn === null ? {} : { badge: mainDoing.phase, calls: callTimes.get(MAIN) ?? [] }), // R129・R132
    word: startedTurn !== null ? '稼働中' : '入力待ち',
    detail: rows[0]?.tool ?? '',
    isRunning: startedTurn !== null,
    ...(startedTurn === null ? {} : { since: startedTurn }),
    touches: allTouches[MAIN] ?? [],
  }
  const otherNodes: MapNode[] = withPeers(rows, subs).flatMap((r): MapNode[] => {
    if ('peer' in r) {
      const pl = peerLook(r.peer.status)
      const key = `peer:${r.peer.id}`
      const peerTask = peerTasks[r.peer.id]
      const doing = doingOf({ kind: 'session', state: peerState(r.peer.status), now: allNow[key] ?? EMPTY_NOW, ...(peerTask === undefined ? {} : { task: peerTask }) }) // R122・R130
      return [
        {
          id: key,
          mark: pl.isSpinning ? { kind: 'spin' } : { kind: 'text', text: pl.mark, color: pl.color },
          label: `セッション ${r.peer.title === '' ? r.peer.id.slice(0, 8) : r.peer.title}`,
          kind: 'session',
          title: r.peer.title === '' ? r.peer.id : r.peer.title,
          doing,
          ...(r.peer.status === 'working' || r.peer.status === 'blocked' ? { badge: doing.phase } : {}), // R129
          ...(r.peer.status === 'working' ? { calls: callTimes.get(key) ?? [] } : {}), // R132: 稼働中だけ鼓動させる（返事待ちは打たない）
          word: pl.word,
          detail: Object.values(peerDoing(r.peer.status, peerTasks[r.peer.id] ?? null, allTools[key] ?? null) ?? {})
            .filter(x => x !== null)
            .join(' · '),
          isDim: !pl.isSpinning && r.peer.status !== 'blocked', // R113: 止まったものは dim
          since: r.peer.since, // R106: 稼働中になったのを見つけた時刻（R52 の経過の起点）
          touches: allTouches[key] ?? [],
        },
      ]
    }
    if (r.depth === 0) return []
    const mark = r.mark
    const desc = descOf(r.label)
    // R130: 動いているサブエージェントは、起動時の説明をタスクの代わりにする
    const doing = doingOf({ kind: 'agent', state: mark === '' ? 'running' : mark === '✓' ? 'done' : 'failed', now: allNow[r.id] ?? EMPTY_NOW, desc, ...(mark === '' ? { task: desc } : {}) }) // R122
    return [
      {
        id: r.id,
        mark: mark === '' ? { kind: 'spin' } : { kind: 'text', text: mark, color: mark === '✓' ? 'success' : 'error' },
        label: r.label,
        kind: 'agent',
        type: r.label.split(' ')[0] ?? '',
        doing,
        word: mark === '' ? '稼働中' : mark === '✓' ? '完了' : '失敗',
        ...(mark === '' ? { badge: doing.phase, calls: callTimes.get(r.id) ?? [] } : {}), // R129・R132
        detail: r.tool ?? '',
        isDim: mark === '✓', // R113: 完了は dim。失敗は error の色で出す（R69）
        touches: allTouches[r.id] ?? [],
      },
    ]
  })
  // R79: 置き場は初めて見えた順で当て、木の並びが入れ替わっても動かさない
  mapSlots = assignSlots(
    mapSlots,
    otherNodes.slice(0, MAX_MAP_AGENTS).map(n => n.id),
  )
  // R68〜R73・R103〜R119: 点字の図は Client 1 つが描き、選択とマウスを受ける。Client の無い画面はファイルごとの 1 行（R74）
  const partOf = (p: Part, j: number) =>
    p.kind === 'spin' ? (
      spinner(p.key)
    ) : (
      <Text key={`t${j}`} color={p.color} dimColor={p.isDim}>
        {p.text}
      </Text>
    )
  // R104: 流し続ける点のコマは、描いた時刻のコマから数える
  const built = Client === null ? null : buildScene(mainNode, otherNodes, inner, now, mapSlots, state.kind === 'files' ? { root: state.root, files: state.files } : null, Math.floor(now / TRUNK_MS))
  const scene = built === null ? null : { ...built, isFigureOnly: isBand } // R270
  let mapBody: RenderElement
  /** 図の下に余る行数（R215） */
  let spare = 0
  if (scene !== null && Client !== null) {
    // R168・R169・R271: 図に使える行数は、ほかの行を引いた残り。どの席でも枠 2・見出し・ボタン・凡例の 5 行を使い、
    // ペインでは図の下（注記・区切り線・インスペクタ 3・ヒント）と状況の欄が加わる
    const taken = 5 + (isBand ? 0 : 5 + scene.notes.length + 3 + 1 + (asking > 0 ? 1 : 0) + (bars === null ? 0 : 1))
    const room = (e.component === 'AbovePrompt' ? e.props.maxRows - BAND_SHARE : e.props.scroll.bodyRows) - taken
    const fitted = glow === null ? null : place(scene, mapSlots, { rows: room, isFill: !isBand }) // R168・R274
    const { isSprite, wait } = glow === null ? { isSprite: false, wait: null } : sprites.look(e.component, fitted !== null, now) // R269
    if (wait !== null) $.clock.after(wait, () => $.ui.invalidate('ui.render'))
    const placed = isSprite ? fitted : null
    spare = room - (placed ?? scene).rows
    if (isStage) stageKind = placed === null ? 'glyph' : 'clawd'
    // R278: 図は Raster に描き、選択を受ける Client を上に重ねる。凡例の 1 行を空ける
    const { rows } = placed ?? scene
    const sheet =
      Raster === null || !fitsRaster(inner, rows) ? null : (
        <Box key="under" position="absolute" top={1} left={0}>
          <Raster key={FIGURE} columns={inner} rows={rows} cells={figureCells(inner, rows)} />
        </Box>
      )
    // R287: 図の上にあるのは、見出しの行・状況の欄 3・ボタン・枠・見出し・凡例と、返事待ち・進捗バーの行
    const hero = placed?.nodes.find(n => n.kind === 'main')
    const left = hero === undefined || isBand ? 0 : standAt(hero.col, hero.row, inner, 8 + (asking > 0 ? 1 : 0) + (bars === null ? 0 : 1))
    mapBody =
      glow === null ? (
        <Client key={graphs.keyOf('graph')} module="./graph.tsx" props={scene} />
      ) : (
        <Box key="stack" flexDirection="column">
          {sheet}
          <Client key={graphs.keyOf('neon')} module="./neon/graph.tsx" props={{ ...(placed ?? scene), isSprite: placed !== null, isBusy, calling: foremost(mainCalls), fx: await recentFx($), isRaster: sheet !== null, left }} />
        </Box>
      )
  } else
    mapBody = (
      <Box flexDirection="column">
        {drawList(mainNode, otherNodes, inner).map((parts, i) => (
          <Box flexDirection="row" key={`map:${i}`}>
            {parts.map(partOf)}
          </Box>
        ))}
      </Box>
    )

  // ---- グラフの下のタスク一覧（R214〜R222） ----
  // R220: 足すのは端末の右のペインだけ。入力欄の上（帯と inline のペイン）では、一覧の分だけ会話の行数が減る
  const isBeside = e.component === 'Pane' && e.surface === 'terminal' && e.props.placement !== 'inline'
  const glance = isBeside ? taskGlance(view, spare - GLANCE_HEAD_ROWS) : null
  const graphBody = (
    <Box flexDirection="column">
      {mapBody}
      {glance === null ? null : (
        <Box flexDirection="column" key="glance">
          <Text key="rule" dimColor>
            {'─'.repeat(inner)}
          </Text>
          {glow?.title('タスク') ?? <Text bold>タスク</Text>}
          {glance.folded === 0 ? null : (
            <Text key="folded">
              <Text color="success">✓</Text>
              <Text dimColor>{` 完了 ${glance.folded} 件`}</Text>
            </Text>
          )}
          {glance.list.map(t => taskRow(t, !isBusy))}
          {glance.rest === 0 ? null : <Text key="rest" dimColor>{`… 他 ${glance.rest} 件`}</Text>}
        </Box>
      )}
    </Box>
  )

  const others = rows.length - 1 + subs.length
  // ---- 欄の切り替え（R85〜R87・R90）: 選んだ欄のボタンを強調し、ほかは控えめにする ----
  const tabButton = (id: PaneTab, hotkey: string, label: string) => (
    <Button
      key={`tab:${id}`}
      hotkey={hotkey}
      {...(id === shownTab ? { variant: 'primary' as const } : { dimColor: true })}
      onPress={async () => {
        await update($, tab, () => id) // R86
        if (id === 'diff') refreshPatch($) // R92: 中身は差分の欄を出している間だけ取る
      }}
    >
      {label}
    </Button>
  )
  const tabs = (
    <Box flexDirection="row" gap={1} key="tabs">
      {tabButton('tasks', 't', view.total === 0 ? 'タスク' : `タスク ${view.done}/${view.total}`)}
      {tabButton('agents', 'a', `エージェント ${others} 体`)}
      {tabButton('diff', 'd', state.kind === 'files' ? `差分 ${state.files.length} 件` : '差分')}
    </Box>
  )
  const selected =
    shownTab === 'tasks'
      ? card('タスク', view.total === 0 ? null : <Text dimColor>{`${view.done}/${view.total}`}</Text>, taskBody, taskList)
      : shownTab === 'diff'
        ? card('差分', toggle, diffBody, diffScroll)
        : card(
            'エージェント',
            <Box flexDirection="row">
              {viewToggle}
              <Text dimColor>{` ${others} 体`}</Text>
            </Box>,
            null,
            shownView === 'map' ? graphBody : agentBody,
            // R121: キーとクリックを受けるのは Client だけなので、Client のある画面でだけ操作のヒントを出す。帯では出さない（R270）
            shownView === 'map' && Client !== null && !isBand ? (
              <Text key="hint" dimColor>
                {fit(MAP_HINT, inner)}
              </Text>
            ) : null,
          )
  // R154: 帯では会話の行数を減らさないよう、状況の欄を枠で囲まず、ボタンの行の右端に置く
  if (isBand)
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between">
          {tabs}
          <Box flexDirection="row" gap={1}>
            {statusBody}
            {costOf(used.usd)}
          </Box>
        </Box>
        {selected}
      </Box>
    )
  return (
    <Box flexDirection="column">
      {card('状況', costOf(used.usd), glow === null ? statusBody : <Box flexDirection="column">{[statusBody, bars]}</Box>)}
      {tabs}
      {selected}
    </Box>
  )
}

/** R155: 帯が低くて欄が入らないときの 1 行。返事待ち・作業中のタスク・件数・費用 */
async function drawLine($: EngineInterface, e: RenderInput<'AbovePrompt'>, bodyColumns: number) {
  stageKind = 'hidden' // R249
  const { Box, Text } = $.ui.resolve(e)
  const view = taskView(await read($, tasks))
  const subs = await read($, peers)
  const others = tree(await read($, agents), await read($, tools), await read($, hidden)).length - 1 + subs.length
  const state = await read($, diff)
  const asking = subs.filter(isAsking).length
  const current = view.list.find(t => t.status === 'in_progress')
  const alert = asking > 0 ? `◆ サブ ${asking} 件 返事待ち · ` : ''
  const rest = [
    ...(view.total === 0 ? [] : [`タスク ${view.done}/${view.total}`]),
    `エージェント ${others} 体`,
    ...(state.kind === 'files' ? [`差分 ${state.files.length} 件`] : []),
    costText((await read($, usage)).usd),
    ...(current === undefined ? [] : [current.subject]), // 長い件名で件数が切れないよう最後に置く
  ].join(' · ')
  const line = fit(rest, Math.max(4, bodyColumns - cellsOf(alert)))
  return (
    <Box flexDirection="row">
      {alert === '' ? null : <Text color="permission">{alert}</Text>}
      {!isNeon || e.surface !== 'terminal' ? (
        <Text dimColor>{line}</Text>
      ) : (
        <Text key="line">
          {litDigits(line).map((p, i) => (
            <Text key={String(i)} {...(p.color === undefined ? { dimColor: true } : { color: p.color, bold: true })}>
              {p.text}
            </Text>
          ))}
        </Text>
      )}
    </Box>
  )
}

/** /work <名前> で演じられない理由（R249） */
const excuseFor = (kind: typeof stageKind): string =>
  !isNeon
    ? '設定 neon がオフなので演じられません'
    : kind === 'glyph'
      ? '幅か高さが足りないか、入力欄の上の帯でエージェントが 3 体以上いて、Clawd を絵で出せないので演じられません'
      : 'エージェントの欄のグラフを出しているときだけ演じられます（a でエージェントの欄、m でグラフ）'

/** 出し始める。どこに描くかは、描画のフックか /work が決める */
async function show($: EngineInterface) {
  wantedSeat = null
  await update($, seat, () => null)
  await update($, isOpen, () => true)
  startPolling($)
}

/**
 * 会話の入れ替わりで持ち越すものを読み、入れ替わったあとに書き戻す関数を返す（R223〜R227）。
 * ここに無い記録（タスク・差分の固定・直近に編集したファイルなど）は、エンジンが戻した初期値から始まる
 */
async function holdOver($: EngineInterface): Promise<() => Promise<void>> {
  const kept = {
    isOpen: await read($, isOpen),
    seat: await read($, seat),
    tab: await read($, tab),
    view: await read($, paneView),
    base: await read($, base),
    agents: await read($, agents),
    peers: await read($, peers),
    words: await read($, words),
    doing: await read($, doing),
    tools: await read($, tools),
    counts: await read($, counts),
    now: await read($, nowOf),
    touches: await read($, touches),
  }
  return async () => {
    // 閉じている間は一覧を読んでいないので、いまの一覧で、終わったものと動いているものを分ける
    const list = await listAgentSnaps($).catch(() => kept.agents)
    const active = list.filter(a => !isFinished(a.status))
    const live = active.map(a => a.id)
    callTimes.delete(MAIN)
    await Promise.allSettled([
      update($, seat, () => kept.seat),
      update($, tab, () => kept.tab),
      update($, paneView, () => kept.view),
      update($, base, () => kept.base),
      update($, agents, () => active),
      update($, hidden, () => hideFinished([], list)),
      update($, peers, () => kept.peers),
      update($, words, () => kept.words),
      update($, doing, () => kept.doing),
      update($, tools, () => carried(kept.tools, live)),
      update($, counts, () => carried(kept.counts, live)),
      update($, nowOf, () => carried(kept.now, live)),
      update($, touches, () => carried(kept.touches, live)),
    ])
    // 最後に書く。席が決まる前に帯の描画が走ると、ペインの分だけ縮んだ幅を端末の幅と取り違えて、帯へ移ってしまう
    await update($, isOpen, () => kept.isOpen)
  }
}

/**
 * 席を移す（R153）。エンジンのペインを開くのは dock のときだけで、帯へ移るときは閉じる。
 * 出したまま移るので isOpen と読み取りは変えない
 */
function moveTo($: EngineInterface, to: Seat) {
  wantedSeat = to
  if (isMoving) return
  isMoving = true
  void settle($)
    .catch(() => undefined) // 失敗しても、次の読み取り（2 秒ごと）でまた移す（R158）
    .finally(() => {
      isMoving = false
    })
}

/** 描画のフックから席を移す。描画の処理中は $.state に書けない（エンジンが拒む）ので、終わってから移す */
function moveAfterDraw($: EngineInterface, to: Seat) {
  $.clock.after(0, () => moveTo($, to))
}

/**
 * 記録（seat）とエンジンのペインを、移りたい席に合わせる。先に記録を書く: 開閉するとすぐ描画が始まり、
 * その間の記録はエンジンが拒むため（帯へ移るときに実機で起きた）
 */
async function settle($: EngineInterface) {
  while (wantedSeat !== null) {
    if (!(await read($, isOpen))) {
      // 移す前や移している間に /work で閉じられた
      wantedSeat = null
      if (isPaneOpen) await $.ui.close({ id: PANE })
      isPaneOpen = false
      return
    }
    const to: Seat = wantedSeat
    const isSeated = (await read($, seat)) === to
    if (isSeated && isPaneOpen === (to === 'dock')) return
    if (!isSeated) await update($, seat, () => to)
    if (to === 'band') await $.ui.close({ id: PANE })
    else await $.ui.open({ id: PANE, title: TITLE })
    isPaneOpen = to === 'dock'
  }
}

async function closed($: EngineInterface) {
  stageKind = null
  sprites.reset()
  wantedSeat = null
  isPaneOpen = false
  await update($, isOpen, () => false)
  await update($, seat, () => null)
  polling?.cancel()
  polling = null
}

// R12・R16・R38・R48: 読み取りを始める。差分は出来事のたびに、ほかは開いている間だけ 2 秒ごとに読み直す（R58）
function startPolling($: EngineInterface) {
  polling?.cancel()
  primed = false
  const poll = () => {
    if (wantedSeat !== null) moveTo($, wantedSeat) // R158
    once('agents', () => pollAgents($))
    once('usage', () => pollUsage($))
    once('peers', () => pollPeers($))
  }
  poll()
  polling = $.clock.every(POLL_MS, poll)
  refreshDiff($)
}

/** 前の周期の読み取りが終わっていなければ、重ねて走らせない。失敗は次の周期で取り直す */
function once(name: string, work: () => Promise<unknown>) {
  if (running.has(name)) return
  running.add(name)
  work()
    .catch(() => undefined)
    .finally(() => running.delete(name))
}

/** いまのエージェント一覧から、木に要る項目だけを写す */
async function listAgentSnaps($: EngineInterface): Promise<AgentSnap[]> {
  const list = await $.agent.list()
  return list.map(a => ({
    id: a.id,
    type: a.type,
    description: a.description,
    status: a.status,
    parentId: a.parentId,
    startTime: typeof a.startTime === 'number' ? a.startTime : 0,
    tokenCount: typeof a.tokenCount === 'number' ? a.tokenCount : 0,
  }))
}

async function pollAgents($: EngineInterface) {
  const snap = await listAgentSnaps($) // R15: 読めなければ once が捨てるので、前回の木を出し続ける
  // R82・R83: 前回終わっていて一覧から消えたものは、外すまで残す
  const prev = await read($, agents)
  const merged = keepDropped(prev, snap, await read($, hidden))
  // R27: 強調の判定に使う時刻を、木を書き換える前に置く（先に木が変わると、強調なしで描かれてしまう）
  const fresh = primed ? newlyFinished(prev, merged) : []
  primed = true
  if (fresh.length > 0) {
    const at = await $.clock.now()
    await update($, doneAt, m => ({ ...m, ...Object.fromEntries(fresh.map(id => [id, at])) }))
  }
  await update($, agents, () => merged)
  if (isNeon) for (const id of fresh) noteFx($, merged.find(a => a.id === id)?.status === 'completed' ? 'done' : 'fail', id) // R165
}

// R38・R39: 費用とコンテキストの使用率。取れない値は null（— で出す）
async function pollUsage($: EngineInterface) {
  const u = await $.session.usage()
  const next: UsageNow = { usd: u.cost?.usd ?? null, percent: u.context.percent ?? null }
  const now = await read($, usage)
  if (now.usd !== next.usd || now.percent !== next.percent) await update($, usage, () => next)
}

/** ログの増えた分を読み、最後の言葉を更新する。読んだ本文と、読み込み直後の 1 回目だったかを返す */
async function readWords($: EngineInterface, key: string, log: Transcript): Promise<{ body: string; isFirst: boolean } | null> {
  const { size } = await $.fs.stat(log.path)
  const range = log.range(size)
  if (range === null) return null
  const isFirst = log.isFirst
  const { text, offset } = await readFrom($, log.path, range)
  const prev = (await read($, words))[key] ?? null
  const next = log.absorb(text, offset, size, prev)
  if (next !== null && (prev === null || next.messageId !== prev.messageId || next.last !== prev.last || next.at !== prev.at))
    await update($, words, m => ({ ...m, [key]: next }))
  return { body: bodyOf(text, offset), isFirst }
}

/** サブセッションのログの本文から、触ったファイルを記録する（R66・R67） */
async function takeTouches($: EngineInterface, peerId: string, body: string, isFirst: boolean) {
  const events = scanTouches(body)
  if (events.length === 0) return
  const key = `peer:${peerId}`
  const now = await $.clock.now()
  let last = 0
  /** 読み込んだあとの、最後の読み書き（R166） */
  let latest: { path: string; touch: Touch['kind'] } | null = null
  let seen = new Set(peerSeen.get(peerId) ?? [])
  const prompts = new Set(peerPrompts.get(peerId) ?? [])
  let list = (await read($, touches))[key] ?? []
  for (const ev of events) {
    if (ev.kind === 'prompt') {
      if (prompts.has(ev.id)) continue
      prompts.add(ev.id)
      list = []
      seen = new Set()
      continue
    }
    if (seen.has(ev.id)) continue
    seen.add(ev.id)
    // R66: 読み込み直後の 1 回目に見つけたもののうち、読み込む前の呼び出しはログの時刻で（光らない）、時刻が無ければ 0 で記録する
    const isBefore = isFirst && (ev.when === undefined || ev.when < loadedAt)
    const raw = isBefore ? (ev.when ?? 0) : now
    // R108: 1 回の読み取りで拾ったものは、ログに現れた順に 1 ms ずつずらし、最後に触ったファイルを決められるようにする
    const at = raw > 0 ? Math.max(raw, last + 1) : 0
    if (at > 0) last = at
    list = addTouch(list, { path: ev.path, kind: ev.touch, at })
    if (!isBefore) latest = { path: ev.path, touch: ev.touch }
  }
  peerSeen.set(peerId, seen)
  peerPrompts.set(peerId, prompts)
  await update($, touches, all => ({ ...all, [key]: list }))
  if (isNeon && latest !== null) noteFx($, latest.touch === 'write' ? 'peer-write' : 'peer-read', key, latest.path)
}

/**
 * 範囲を文字として読む。途中から読むと UTF-8 の 1 文字の途中に当たることがあり、読み手が厳しく
 * 解釈すると失敗するので、始まりを 1〜3 バイトずらして読み直す（どのみち最初の行は捨てる）
 */
async function readFrom($: EngineInterface, path: string, range: { offset: number; length: number }) {
  for (let shift = 0; ; shift += 1) {
    const offset = range.offset + shift
    try {
      return { text: String(await $.fs.read(path, { offset, length: range.length - shift })), offset }
    } catch (error) {
      if (range.offset === 0 || shift >= 3) throw error
    }
  }
}

// R48・R52〜R56: 同じ herdr タブのサブセッションと、その最後の言葉
async function pollPeers($: EngineInterface) {
  if (herdrGone) return
  const result = await listAgents($)
  if (result.kind === 'missing') herdrGone = true // R55
  const found = result.kind === 'ok' ? sameTab(result.agents, { paneId: selfPane, sessionId: selfId }) : null
  for (const a of found ?? []) peerCwd.set(a.sessionId, a.cwd)
  const prev = await read($, peers)
  const now = await $.clock.now()
  const next = found === null ? [] : nextPeers(prev, withAsking(found, peerAsking), now) // R54・R131
  if (JSON.stringify(next) !== JSON.stringify(prev)) await update($, peers, () => next)
  let isAskingChanged = false
  for (const peer of next) {
    const log = await peerLog($, peer.id, now)
    if (log === null) continue
    const got = await readWords($, peer.id, log).catch(() => null) // R56: 読めなければ状態と経過だけ
    if (got !== null) {
      // R131: 答えの無い AskUserQuestion を、ログを読み進めながら追う
      const wasAsking = peerAsking.has(peer.id)
      if (askingAfter(got.body, wasAsking) !== wasAsking) {
        if (wasAsking) peerAsking.delete(peer.id)
        else peerAsking.add(peer.id)
        isAskingChanged = true
      }
      // R134: サブセッションの呼び出しは、読み進めた断片の tool_use で数える。初めて読む断片は前からの分なので数えない
      const known = peerCalls.get(peer.id) ?? []
      const fresh = toolUsesIn(got.body).filter(id => !known.includes(id))
      peerCalls.set(peer.id, [...known, ...fresh].slice(-MAX_PEER_CALLS))
      if (!got.isFirst) for (const _ of fresh) noteCall(`peer:${peer.id}`, now)
      await takeTouches($, peer.id, got.body, got.isFirst)
      const last = lastToolOf(got.body) // R101
      if (last !== null) {
        const line = brief(last.name, last.input)
        if ((await read($, tools))[`peer:${peer.id}`] !== line) await update($, tools, all => ({ ...all, [`peer:${peer.id}`]: line }))
      }
      const step = lastStepOf(got.body) // R124〜R126: 最後のステップの発話とツール
      if (step !== null) {
        const next: Now = {
          said: firstSentence(step.text),
          tool: step.tool?.name ?? '',
          arg: step.tool === null ? '' : argOf(step.tool.name, step.tool.input),
        }
        const key = `peer:${peer.id}`
        if (JSON.stringify((await read($, nowOf))[key]) !== JSON.stringify(next)) await update($, nowOf, all => ({ ...all, [key]: next }))
      }
    }
    if (peer.status === 'working') {
      const task = await peerTask($, log.path, peer.id) // R100・R102
      const known = (await read($, doing))[peer.id] ?? null
      if (task !== known)
        await update($, doing, all => {
          const { [peer.id]: _, ...rest } = all
          return task === null ? rest : { ...rest, [peer.id]: task }
        })
    }
  }
  // R131: ログで返事待ちが分かった・解けたら、次の一覧を待たずに状態を直す
  if (isAskingChanged && found !== null) {
    const fixed = nextPeers(next, withAsking(found, peerAsking), now)
    if (JSON.stringify(fixed) !== JSON.stringify(next)) await update($, peers, () => fixed)
  }
}

/**
 * サブセッションの作業中のタスク（R100）。ログ（<設定フォルダ>/projects/<フォルダ>/<ID>.jsonl）と同じ設定フォルダの
 * tasks/<ID>/*.json を読む。Claude Code の保存形式なので、読めなければ無いものとする（R102）
 */
async function peerTask($: EngineInterface, logPath: string, id: string): Promise<string | null> {
  const cut = logPath.lastIndexOf('/projects/')
  if (cut < 0) return null
  const dir = `${logPath.slice(0, cut)}/tasks/${id}`
  try {
    const items: unknown[] = []
    for (const entry of await $.fs.list(dir)) {
      if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue
      try {
        items.push(JSON.parse(String(await $.fs.read(`${dir}/${entry.name}`))))
      } catch {
        // 書きかけのファイル。次の読み取りで拾う
      }
    }
    return activeTask(items)
  } catch {
    return null
  }
}

/** herdr agent list を実行する。起動できなければ missing（R55） */
async function listAgents($: EngineInterface): Promise<HerdrResult> {
  try {
    const ran = await $.process.run(['herdr', 'agent', 'list'], { timeoutMs: 5000 })
    return herdrResult(ran.exitCode, ran.stdout)
  } catch {
    return { kind: 'missing' }
  }
}

/**
 * ログを探す根（R53）。CLAUDE_CONFIG_DIR を変えて起動したセッションは、ログを別の設定フォルダに置くので、
 * このセッションの根に加えて、同じホームにある ~/.claude* の projects も探す
 */
async function rootsOf($: EngineInterface, own: string): Promise<string[]> {
  if (logRoots !== null) return logRoots
  const config = own.slice(0, own.lastIndexOf('/'))
  const home = config.slice(0, config.lastIndexOf('/'))
  const others: string[] = []
  try {
    for (const entry of await $.fs.list(home)) {
      const root = `${home}/${entry.name}/projects`
      if (entry.kind === 'dir' && entry.name.startsWith('.claude') && root !== own && (await $.fs.exists(root))) others.push(root)
    }
  } catch {
    // ホームを読めなければ、このセッションの根だけを探す
  }
  logRoots = [own, ...others.sort()]
  return logRoots
}

/** セッション ID のログを探す。作業場所から推したフォルダを先に見て、無ければ isScan のときだけ根の下を総当たりする（R53・R56・R109） */
async function findLog($: EngineInterface, roots: readonly string[], sessionId: string, cwd: string, isScan: boolean): Promise<string | null> {
  if (cwd !== '') {
    for (const root of roots) {
      const path = `${root}/${projectDirOf(cwd)}/${sessionId}.jsonl`
      if (await $.fs.exists(path)) return path
    }
  }
  if (!isScan) return null
  for (const root of roots) {
    for (const entry of await $.fs.list(root).catch(() => [])) {
      if (entry.kind !== 'dir') continue
      const path = `${root}/${entry.name}/${sessionId}.jsonl`
      if (await $.fs.exists(path)) return path
    }
  }
  return null
}

/**
 * サブセッションのログ。見つかるまでは、作業場所から推したフォルダを読み取りのたびに見て（exists が根の数だけ）、
 * 根の下の総当たりは RETRY_MS ごとにする（R109）。起動したばかりのセッションは、最初の依頼まではログが無い
 */
async function peerLog($: EngineInterface, id: string, now: number): Promise<Transcript | null> {
  const known = peerLogs.get(id)
  if (known instanceof Transcript) return known
  if (logRoot === null) return null
  const isScan = known === undefined || now - known >= RETRY_MS
  const path = await findLog($, await rootsOf($, logRoot), id, peerCwd.get(id) ?? '', isScan)
  if (path !== null) {
    const log = new Transcript(path)
    peerLogs.set(id, log)
    return log
  }
  if (isScan) peerLogs.set(id, now)
  return null
}

// R48・R53: このセッションの ID・herdr のペイン ID と、ログを置くフォルダ（サブセッションのログを探す起点）を覚える
async function learnSession($: EngineInterface) {
  selfId = await $.session.id()
  selfPane = (await $.env.get('HERDR_PANE_ID')) || null
  const info = await $.session.info()
  const path = info.transcriptPath
  const cut = path.lastIndexOf('/')
  logRoot = cut > 0 ? path.slice(0, path.lastIndexOf('/', cut - 1)) : null
}

/** サブセッションの herdr の状態を、一文の状態にする（R122） */
function peerState(status: string): NodeState {
  if (status === 'working') return 'running'
  if (status === 'blocked') return 'asking'
  if (status === 'done') return 'done'
  if (status === 'idle') return 'idle'
  return 'unknown'
}

/**
 * tool.call から、そのステップでしたことを作る（R125・R126）。サブエージェントが報告を送るツール（SubagentHandback）は、
 * ツールとしてではなく、報告の 1 文目を発話として覚える（R127: 終わったサブエージェントの一文）
 */
function stepOf(tool: string, input: Readonly<Record<string, unknown>>): Partial<Now> {
  if (tool === 'SubagentHandback') {
    // 報告の欄の名前は決まっていないので、id の欄と tool を除いた、いちばん長い文字列を報告とみなす
    const texts = Object.entries(input).flatMap(([k, v]) => (typeof v === 'string' && k !== 'tool' && !/id$/i.test(k) ? [v] : []))
    const report = texts.reduce((a, b) => (b.length > a.length ? b : a), '')
    const said = firstSentence(report)
    return said === '' ? {} : { said, tool: '', arg: '' }
  }
  return { tool, arg: argOf(tool, input) }
}

/** エージェントごとのステップ数・呼び出し数を 1 増やす（R45・R46）。数え損ねても本体の処理は止めない */
function count($: EngineInterface, who: string, kind: keyof Counts) {
  update($, counts, all => {
    const c = all[who] ?? { steps: 0, calls: 0 }
    return { ...all, [who]: { ...c, [kind]: c[kind] + 1 } }
  }).catch(() => undefined)
}

// R16・R17・R19: 作業コピーを特定し、ファイルごとの行数だけを取る。取っている間に頼まれたら、終わってからもう 1 回
function refreshDiff($: EngineInterface) {
  if (diffing) {
    diffAgain = true
    return
  }
  diffing = true
  takeDiff($)
    .then(
      async state => {
        await update($, diff, () => state)
        // R96: 固定したファイルが一覧から消えたら追従に戻す（S9）。R92: 一覧を取り直したら中身も取り直す
        if (state.kind === 'files') await update($, pinned, p => keptPin(p, state.files))
        refreshPatch($)
      },
      (error: unknown) => update($, diff, () => ({ kind: 'none', reason: String(error) }) as DiffState),
    )
    .catch(() => undefined) // 書き込みに失敗しても次の呼び出しで取り直す
    .finally(() => {
      diffing = false
      if (diffAgain) {
        diffAgain = false
        refreshDiff($)
      }
    })
}

async function takeDiff($: EngineInterface): Promise<DiffState> {
  const copy = await $.vcs.detect({ path: await $.session.cwd() })
  if (copy === null) return { kind: 'none', reason: 'Git の作業コピーではない' }
  const result = await $.vcs.diff({ path: copy.root, vcs: copy.vcs, base: await read($, base), isStatOnly: true })
  if (result.unknown !== undefined) return { kind: 'none', reason: result.unknown ?? '取得できない' }
  return {
    kind: 'files',
    root: copy.root,
    vcs: copy.vcs,
    files: result.files.map(f => ({
      path: f.path,
      added: f.added,
      removed: f.removed,
      isUntracked: f.isUntracked,
      isBinary: f.isBinary,
    })),
  }
}

// R92: 差分の欄を出している間だけ、中身を出すファイル（R93）の中身を取る。取っている間に頼まれたら、終わってからもう 1 回
function refreshPatch($: EngineInterface) {
  if (patching) {
    patchAgain = true
    return
  }
  patching = true
  takePatch($)
    .then(next => (next === null ? undefined : update($, patch, () => next)))
    .catch(() => undefined) // 書き込みに失敗しても次の呼び出しで取り直す
    .finally(() => {
      patching = false
      if (patchAgain) {
        patchAgain = false
        refreshPatch($)
      }
    })
}

/** 中身を取る。差分の欄を出していなければ null（取りに行かない。R88） */
async function takePatch($: EngineInterface): Promise<PatchState | null> {
  if ((await read($, tab)) !== 'diff' || !(await read($, isOpen))) return null
  const state = await read($, diff)
  if (state.kind !== 'files') return { kind: 'none' }
  const which = await read($, base)
  const editedPath = await read($, edited)
  const path = shownFile(state.files, keptPin(await read($, pinned), state.files), editedPath === null ? null : relativeTo(state.root, editedPath))
  if (path === null) return { kind: 'none' }
  const missing = (reason: string): PatchState => ({ kind: 'missing', path, base: which, reason })
  if (state.files.find(f => f.path === path)?.isBinary === true) return missing('バイナリ') // R97
  try {
    const result = await $.vcs.diff({ path: state.root, vcs: state.vcs, base: which, paths: [path], isStatOnly: false })
    if (result.unknown !== undefined) return missing(result.unknown ?? '取得できない')
    const raw = (result.files.find(f => f.path === path) ?? result.files[0])?.patch
    if (raw === undefined || raw === '') return missing('中身が無い')
    const { text, isCut } = wholeHunks(raw) // R98
    if (text === '') return missing('読めるまとまりが無い')
    return { kind: 'text', path, base: which, text, isCut }
  } catch (error) {
    return missing(String(error))
  }
}
