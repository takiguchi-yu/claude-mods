// work-pane: チャットの横のペインに、このセッションの状況・タスク・エージェントの木・差分の要約を出す。
// 仕様は ~/git/dev/claude-mods/.scratch/work-pane/spec.md（コメントの R 番号はそこを指す）。
// 中身の組み立ては model.ts、ここは Claude Code のイベントと $.state をつなぐだけ。

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, Timer } from 'claude-code'

import type { AgentSnap, Counts, DiffBase, DiffState, LastWords, PaneView, Peer, SessionNow, Task, Touch, UsageNow } from '../types'
import { herdrResult, nextPeers, sameTab } from './herdr'
import type { HerdrResult } from './herdr'
import {
  brief,
  cellsOf,
  created,
  fit,
  hideFinished,
  isAsking,
  isAtRest,
  isFresh,
  MAIN,
  newlyFinished,
  peerLook,
  ratioBar,
  sessionLook,
  STILL,
  summarize,
  taskView,
  tokens,
  tree,
  updated,
  usageText,
  withPeers,
  ago,
  hms,
} from './model'
import type { Look, PeerRow } from './model'
import { addTouch, drawMap, isHumanAsk, touchOf } from './map'
import type { MapNode, Part } from './map'
import { bodyOf, projectDirOf, scanTouches, Transcript } from './transcript'

const PANE = 'work-pane'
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
const diff = atom({ plugin: 'work-pane', key: 'diff' } as const, { kind: 'pending' } as DiffState, { shape: 'diff-1' })
const isOpen = atom({ plugin: 'work-pane', key: 'isOpen' } as const, false, { shape: 'open-1' })
const doneAt = atom({ plugin: 'work-pane', key: 'doneAt' } as const, {} as Record<string, number>, { shape: 'done-1' })
const session = atom({ plugin: 'work-pane', key: 'session' } as const, { status: 'unknown', since: 0 } as SessionNow, { shape: 'session-1' })
const usage = atom({ plugin: 'work-pane', key: 'usage' } as const, { usd: null, percent: null } as UsageNow, { shape: 'usage-1' })
const words = atom({ plugin: 'work-pane', key: 'words' } as const, {} as Record<string, LastWords>, { shape: 'words-1' })
const counts = atom({ plugin: 'work-pane', key: 'counts' } as const, {} as Record<string, Counts>, { shape: 'counts-1' })
const peers = atom({ plugin: 'work-pane', key: 'peers' } as const, [] as Peer[], { shape: 'peers-1' })
const touches = atom({ plugin: 'work-pane', key: 'touches' } as const, {} as Record<string, Touch[]>, { shape: 'touches-1' })
const paneView = atom({ plugin: 'work-pane', key: 'view' } as const, 'tree' as PaneView, { shape: 'view-1' })

/** サブセッションのログが見つからなかったとき、探し直すまでの間（R56） */
const RETRY_MS = 30_000

/** 一覧を読み直すタイマー。再読み込みで消えるので、session.start で張り直す */
let polling: Timer | null = null
/** ペインを開いてから一覧を読んだか。開いた時点ですでに終わっていたエージェントは「終わったばかり」に数えない（R27） */
let primed = false
/** 差分を取っている最中か、その間にもう一度頼まれたか */
let diffing = false
let diffAgain = false
/** このセッションの ID と、ログの置き場（projects の根）。session.start で埋める */
let selfId: string | null = null
let logRoot: string | null = null
let mainLog: Transcript | null = null
/** サブセッションのログ。見つからなかったものは探した時刻（R56） */
const peerLogs = new Map<string, Transcript | number>()
/** サブセッションの作業場所（herdr の cwd）。ログを探す近道に使う */
const peerCwd = new Map<string, string>()
/** ログを探す根。このセッションの根と、ほかの設定フォルダ（~/.claude*）の projects。初めて探すときに決める */
let logRoots: string[] | null = null
/** 人が依頼を送ってから、まだ main のターンが始まっていない（R65・R77） */
let asked = false
/** サブセッションごとに、記録した tool_use の id（R66: 同じ id は 1 回だけ数える） */
const peerSeen = new Map<string, Set<string>>()
/** サブセッションごとに、区切りに使った依頼の id（R67: ログを重ねて読み直しても区切り直さない） */
const peerPrompts = new Map<string, Set<string>>()
/** herdr を起動できなかった。再読み込みまで呼ばない（R55） */
let herdrGone = false
/** 読み取りが前の周期から続いているもの。重ねて走らせない */
const running = new Set<string>()

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: COMMAND, description: '作業のいま（状況・タスク・エージェント・差分）のペインを開閉する' })
    await learnSession($).catch(() => undefined) // R35。取れなくてもペインは開く
    await openPane($) // R1
    return started
  })

  // R34: 状態が変わったら、状態・待っている種類・変わった時刻を記録する
  on('session.state', async ($, e, next) => {
    const result = await next(e)
    await setSession($, e.status, e.waitingFor)
    return result
  }).catch(($, e, next) => next(e)) // 見ているだけなので、記録に失敗しても状態の通知は止めない

  // R45: ステップの始まりを、エージェントごとに数える。流れ（text）には触らない
  on('turn.step', async function* ($, e, next) {
    count($, e.agentId ?? MAIN, 'steps')
    return yield* next(e)
  })

  // R2
  on('command.run', { command: COMMAND }, async $ => {
    if (await read($, isOpen)) {
      await $.ui.close({ id: PANE })
      await closed($)
      return { text: `${TITLE}を閉じました` }
    }
    await openPane($)
    return { text: `${TITLE}を開きました` }
  }).catch(() => ({ text: `${TITLE}を開閉できませんでした` }))

  // 人がペインを閉じたとき（R3）
  on('ui.close', async ($, e, next) => {
    const result = await next(e)
    if (e.id === PANE) await closed($)
    return result
  }).catch(($, e, next) => next(e)) // 記録に失敗しても閉じる操作は止めない

  on('tool.call', async ($, e, next) => {
    const who = e.agentId ?? MAIN
    const input = e as unknown as Readonly<Record<string, unknown>>
    await update($, tools, all => ({ ...all, [who]: brief(e.tool, input) })) // R11
    count($, who, 'calls') // R46
    const ran = await next(e)
    const failed = ran.deny !== undefined || ran.isError === true // R8
    const touched = failed ? null : touchOf(e.tool, input) // R63・R64
    if (touched !== null) {
      const at = await $.clock.now()
      await update($, touches, all => ({ ...all, [who]: addTouch(all[who] ?? [], { ...touched, at }) }))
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
    return ran
  }).catch(($, e, next) => next(e)) // 見ているだけなので、記録に失敗しても呼び出しはそのまま通す

  // R14・R65: 人が送った依頼を覚えておき、それで始まる main のターンで、終わったエージェントを外し地図の記録を区切る
  on('prompt.submit', async ($, e, next) => {
    if (isHumanAsk(e.origin.kind)) asked = true
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    // R14・R65・R77・R78: 人の依頼で始まった main のターンだけ、終わったエージェントを外し、main とサブエージェントの記録を消す。
    // サブエージェントの報告や通知で始まったターンでは残す（報告は main のターンを新しく始めるため、ここで外すと
    // 報告が届いた瞬間に、そのエージェントが触ったファイルごと見えなくなる）。サブセッションの記録は、そのログの依頼で区切る（R67）
    if (e.agentId === undefined && asked) {
      asked = false
      const now = await read($, agents)
      await update($, hidden, list => hideFinished(list, now))
      await update($, touches, all => Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith('peer:'))))
    }
    return next(e)
  })

  // R16: ターンが終わったら差分を取り直す
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && (await read($, isOpen))) refreshDiff($)
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text, Button, Progress } = ui
    // R31: Client を描けるのは端末とデスクトップだけ。vscode・mobile では空の箱になるので、画面の種類で決める
    const Client = (e.surface === 'terminal' || e.surface === 'desktop') && 'Client' in ui ? ui.Client : null
    const view = taskView(await read($, tasks))
    const allTools = await read($, tools)
    const rows = tree(await read($, agents), allTools, await read($, hidden))
    const agentById = new Map((await read($, agents)).map(a => [a.id, a]))
    const finishedAt = await read($, doneAt)
    const now = await $.clock.now()
    const which = await read($, base)
    const state = await read($, diff)
    const me = await read($, session)
    const used = await read($, usage)
    const said = await read($, words)
    const tally = await read($, counts)
    const subs = await read($, peers)
    const shownView = await read($, paneView)
    const allTouches = await read($, touches)
    const width = Math.max(24, e.props.bodyColumns)
    /** カードの内側の幅（枠 2 と左右の余白 2 を引く） */
    const inner = width - 4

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

    // R22: 角丸の枠と、見出しの右端の添え書き
    const card = (title: string, aside: RenderElement | null, body: RenderElement) => (
      <Box flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text bold>{title}</Text>
          {aside ?? <Text> </Text>}
        </Box>
        {body}
      </Box>
    )

    // ---- 状況（R33〜R43） ----
    const look = sessionLook(me)
    const asking = subs.filter(isAsking).length
    const mine = said[MAIN]
    const sentence = mine === undefined ? null : me.status === 'idle' ? mine.first : mine.last // R41
    const statusBody = (
      <Box flexDirection="column">
        <Box flexDirection="row" key="state">
          {markOf('status', look)}
          <Text color={look.color === 'subtle' ? undefined : look.color} bold={me.status === 'waiting'}>
            {' '}
            {look.word}{' '}
          </Text>
          {look.clock === 'none' ? null : clock('status-clock', me.since, look.clock, { isDim: true })}
          {asking > 0 ? <Text color="permission">{`  サブ ${asking} 件 返事待ち`}</Text> : null}
        </Box>
        {sentence !== null && mine !== undefined ? (
          <Box flexDirection="row" key="said">
            <Text dimColor>{fit(sentence, Math.max(4, inner - 12))}</Text>
            {clock('said-clock', mine.at, 'ago', { isDim: true, before: ' · ' })}
          </Box>
        ) : null}
      </Box>
    )

    // ---- タスク（R9・R10・R23・R25・R29） ----
    let taskBody: RenderElement
    if (view.total === 0) taskBody = <Text dimColor>タスク一覧なし</Text>
    else {
      const ratio = view.done / view.total
      const progress =
        Client !== null ? (
          <Client key="progress" module="./bar.tsx" props={{ ratio, cells: Math.max(4, inner - 5) }} />
        ) : (
          <Progress label="完了" value={view.done} max={view.total} valueText={`${view.done}/${view.total}`} color="success" />
        )
      taskBody = (
        <Box flexDirection="column">
          {view.now.map(t => (
            <Box flexDirection="row" key={`now:${t.id}`}>
              {spinner(`task:${t.id}`)}
              <Text> {fit(t.subject, inner - 2)}</Text>
            </Box>
          ))}
          {view.next !== null && (
            <Text>
              <Text color="subtle">○</Text> <Text dimColor>{fit(view.next.subject, inner - 2)}</Text>
            </Text>
          )}
          {progress}
        </Box>
      )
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

    // ---- 差分（R17〜R20・R24） ----
    let diffBody: RenderElement
    if (state.kind === 'pending') diffBody = <Text dimColor>差分を取得中…</Text>
    else if (state.kind === 'none') diffBody = <Text dimColor>差分なし（{state.reason}）</Text>
    else if (state.files.length === 0) diffBody = <Text dimColor>変更なし</Text>
    else {
      const { shown, rest } = summarize(state.files)
      diffBody = (
        <Box flexDirection="column">
          {shown.map(f => {
            const bar = ratioBar(f.added, f.removed)
            return (
              <Box flexDirection="row" justifyContent="space-between" key={`file:${f.path}`}>
                <Text>
                  {fit(f.path, inner - 22)}
                  {f.isUntracked ? <Text color="success"> 新規</Text> : ''}
                  {f.isBinary ? <Text dimColor> バイナリ</Text> : ''}
                </Text>
                <Text>
                  <Text color="diffAdded">+{f.added}</Text> <Text color="diffRemoved">-{f.removed}</Text>{' '}
                  <Text color="diffAdded">{bar.plus}</Text>
                  <Text color="diffRemoved">{bar.minus}</Text>
                  <Text color="subtle">{bar.empty}</Text>
                </Text>
              </Box>
            )
          })}
          {rest > 0 && <Text dimColor>… 他 {rest} 件</Text>}
        </Box>
      )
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
        {which === 'head' ? 'HEAD 比' : 'mainline 比'}
      </Button>
    )

    // ---- 地図（R60〜R75） ----
    const viewToggle = (
      <Button key="view" hotkey="m" onPress={async () => void (await update($, paneView, v => (v === 'tree' ? 'map' : 'tree')))}>
        {shownView === 'tree' ? '地図' : '木'}
      </Button>
    )
    const mainNode: MapNode = { id: MAIN, mark: { kind: 'text', text: '●', color: 'claude' }, label: 'main', touches: allTouches[MAIN] ?? [] }
    const otherNodes: MapNode[] = withPeers(rows, subs).flatMap((r): MapNode[] => {
      if ('peer' in r) {
        const pl = peerLook(r.peer.status)
        const key = `peer:${r.peer.id}`
        return [
          {
            id: key,
            mark: pl.isSpinning ? { kind: 'spin' } : { kind: 'text', text: pl.mark, color: pl.color },
            label: `セッション ${r.peer.title === '' ? r.peer.id.slice(0, 8) : r.peer.title}`,
            touches: allTouches[key] ?? [],
          },
        ]
      }
      if (r.depth === 0) return []
      const mark = r.mark
      return [
        {
          id: r.id,
          mark: mark === '' ? { kind: 'spin' } : { kind: 'text', text: mark, color: mark === '✓' ? 'success' : 'error' },
          label: r.label,
          isDim: mark !== '',
          touches: allTouches[r.id] ?? [],
        },
      ]
    })
    const partOf = (p: Part, j: number) => {
      if (p.kind === 'spin') return spinner(p.key)
      if (p.kind === 'edge')
        return Client !== null ? (
          <Client key={p.key} module="./glow.tsx" props={{ text: p.text, color: p.color, at: p.at, isFresh: p.isFresh }} />
        ) : (
          <Text key={`e${j}`} color={p.color}>
            {p.text}
          </Text>
        )
      return (
        <Text key={`t${j}`} color={p.color} dimColor={p.isDim}>
          {p.text}
        </Text>
      )
    }
    const mapBody = (
      <Box flexDirection="column">
        {drawMap(mainNode, otherNodes, inner, now).map((parts, i) => (
          <Box flexDirection="row" key={`map:${i}`}>
            {parts.map(partOf)}
          </Box>
        ))}
      </Box>
    )

    const others = rows.length - 1 + subs.length
    return (
      <Box flexDirection="column">
        {card('状況', <Text dimColor>{usageText(used.usd, used.percent)}</Text>, statusBody)}
        {card('タスク', view.total === 0 ? null : <Text dimColor>{`${view.done}/${view.total}`}</Text>, taskBody)}
        {card(
          'エージェント',
          <Box flexDirection="row">
            {viewToggle}
            <Text dimColor>{` ${others} 体`}</Text>
          </Box>,
          shownView === 'map' ? mapBody : agentBody,
        )}
        {card('差分', toggle, diffBody)}
      </Box>
    )
  })
}

async function openPane($: EngineInterface) {
  await update($, isOpen, () => true)
  void $.ui.open({ id: PANE, title: TITLE })
  startPolling($)
  refreshDiff($)
}

async function closed($: EngineInterface) {
  await update($, isOpen, () => false)
  polling?.cancel()
  polling = null
}

// R12・R38・R40・R48: 開いている間だけ、2 秒ごとに読み直す（R58）
function startPolling($: EngineInterface) {
  polling?.cancel()
  primed = false
  const poll = () => {
    once('agents', () => pollAgents($))
    once('usage', () => pollUsage($))
    once('words', () => pollWords($))
    once('peers', () => pollPeers($))
  }
  poll()
  polling = $.clock.every(POLL_MS, poll)
}

/** 前の周期の読み取りが終わっていなければ、重ねて走らせない。失敗は次の周期で取り直す */
function once(name: string, work: () => Promise<unknown>) {
  if (running.has(name)) return
  running.add(name)
  work()
    .catch(() => undefined)
    .finally(() => running.delete(name))
}

async function pollAgents($: EngineInterface) {
  let list: Awaited<ReturnType<EngineInterface['agent']['list']>>
  try {
    list = await $.agent.list()
  } catch {
    return // R15: 前回の木を出し続ける
  }
  const snap: AgentSnap[] = list.map(a => ({
    id: a.id,
    type: a.type,
    description: a.description,
    status: a.status,
    parentId: a.parentId,
    startTime: typeof a.startTime === 'number' ? a.startTime : 0,
    tokenCount: typeof a.tokenCount === 'number' ? a.tokenCount : 0,
  }))
  // R27: 強調の判定に使う時刻を、木を書き換える前に置く（先に木が変わると、強調なしで描かれてしまう）
  const fresh = primed ? newlyFinished(await read($, agents), snap) : []
  primed = true
  if (fresh.length > 0) {
    const at = await $.clock.now()
    await update($, doneAt, m => ({ ...m, ...Object.fromEntries(fresh.map(id => [id, at])) }))
  }
  await update($, agents, () => snap)
}

// R38・R39: 費用とコンテキストの使用率。取れない値は null（— で出す）
async function pollUsage($: EngineInterface) {
  const u = await $.session.usage()
  const next: UsageNow = { usd: u.cost?.usd ?? null, percent: u.context.percent ?? null }
  const now = await read($, usage)
  if (now.usd !== next.usd || now.percent !== next.percent) await update($, usage, () => next)
}

// R40〜R42: このセッションのログの増えた分から、最後の言葉を取る
async function pollWords($: EngineInterface) {
  if (mainLog === null) return
  await readWords($, MAIN, mainLog)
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
  const at = isFirst ? 0 : await $.clock.now() // 読み込み直後の 1 回目は光らせない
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
    list = addTouch(list, { path: ev.path, kind: ev.touch, at })
  }
  peerSeen.set(peerId, seen)
  peerPrompts.set(peerId, prompts)
  await update($, touches, all => ({ ...all, [key]: list }))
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
  if (herdrGone || selfId === null) return
  const result = await listAgents($)
  if (result.kind === 'missing') herdrGone = true // R55
  const found = result.kind === 'ok' ? sameTab(result.agents, selfId) : null
  for (const a of found ?? []) peerCwd.set(a.sessionId, a.cwd)
  const prev = await read($, peers)
  const now = await $.clock.now()
  const next = found === null ? [] : nextPeers(prev, found, now) // R54
  if (JSON.stringify(next) !== JSON.stringify(prev)) await update($, peers, () => next)
  for (const peer of next) {
    const log = await peerLog($, peer.id, now)
    if (log === null) continue
    const got = await readWords($, peer.id, log).catch(() => null) // R56: 読めなければ状態と経過だけ
    if (got !== null) await takeTouches($, peer.id, got.body, got.isFirst)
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

/** セッション ID のログを探す。作業場所から推したフォルダを先に見て、無ければ根の下を総当たりする（R53・R56） */
async function findLog($: EngineInterface, roots: readonly string[], sessionId: string, cwd: string): Promise<string | null> {
  if (cwd !== '') {
    for (const root of roots) {
      const path = `${root}/${projectDirOf(cwd)}/${sessionId}.jsonl`
      if (await $.fs.exists(path)) return path
    }
  }
  for (const root of roots) {
    for (const entry of await $.fs.list(root).catch(() => [])) {
      if (entry.kind !== 'dir') continue
      const path = `${root}/${entry.name}/${sessionId}.jsonl`
      if (await $.fs.exists(path)) return path
    }
  }
  return null
}

/** サブセッションのログ。見つからなければ RETRY_MS 経つまで探し直さない */
async function peerLog($: EngineInterface, id: string, now: number): Promise<Transcript | null> {
  const known = peerLogs.get(id)
  if (known instanceof Transcript) return known
  if (logRoot === null || (known !== undefined && now - known < RETRY_MS)) return null
  const path = await findLog($, await rootsOf($, logRoot), id, peerCwd.get(id) ?? '')
  peerLogs.set(id, path === null ? now : new Transcript(path))
  const found = peerLogs.get(id)
  return found instanceof Transcript ? found : null
}

// R35: このセッションの ID・ログの置き場・いまの状態を覚える
async function learnSession($: EngineInterface) {
  selfId = await $.session.id()
  const info = await $.session.info()
  const path = info.transcriptPath
  const cut = path.lastIndexOf('/')
  logRoot = cut > 0 ? path.slice(0, path.lastIndexOf('/', cut - 1)) : null
  mainLog = new Transcript(path)
  if (info.state !== undefined) await setSession($, info.state.status, info.state.waitingFor)
}

/** 状態と待っている種類が変わったときだけ、変わった時刻を書き換える（R34） */
async function setSession($: EngineInterface, status: SessionNow['status'], waitingFor: string | undefined) {
  const now = await read($, session)
  if (now.status === status && now.waitingFor === waitingFor) return
  const at = await $.clock.now()
  await update($, session, () => (waitingFor === undefined ? { status, since: at } : { status, waitingFor, since: at }))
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
      state => update($, diff, () => state),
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
    files: result.files.map(f => ({
      path: f.path,
      added: f.added,
      removed: f.removed,
      isUntracked: f.isUntracked,
      isBinary: f.isBinary,
    })),
  }
}
