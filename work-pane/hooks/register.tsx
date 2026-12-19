// work-pane: チャットの横のペインに、このセッションのタスク・エージェントの木・差分の要約を出す。
// 仕様は ~/git/dev/claude-mods/.scratch/work-pane/spec.md（コメントの R 番号はそこを指す）。
// 中身の組み立ては model.ts、ここは Claude Code のイベントと $.state をつなぐだけ。

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, Timer } from 'claude-code'

import type { AgentSnap, DiffBase, DiffState, Task } from '../types'
import { brief, cellsOf, created, fit, hideFinished, isFresh, MAIN, newlyFinished, ratioBar, STILL, summarize, taskView, tree, updated } from './model'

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
const agents = atom({ plugin: 'work-pane', key: 'agents' } as const, [] as AgentSnap[], { shape: 'agents-1' })
const hidden = atom({ plugin: 'work-pane', key: 'hidden' } as const, [] as string[], { shape: 'hidden-1' })
const base = atom({ plugin: 'work-pane', key: 'base' } as const, 'head' as DiffBase, { shape: 'base-1' })
const diff = atom({ plugin: 'work-pane', key: 'diff' } as const, { kind: 'pending' } as DiffState, { shape: 'diff-1' })
const isOpen = atom({ plugin: 'work-pane', key: 'isOpen' } as const, false, { shape: 'open-1' })
const doneAt = atom({ plugin: 'work-pane', key: 'doneAt' } as const, {} as Record<string, number>, { shape: 'done-1' })

/** 一覧を読み直すタイマー。再読み込みで消えるので、session.start で張り直す */
let polling: Timer | null = null
/** ペインを開いてから一覧を読んだか。開いた時点ですでに終わっていたエージェントは「終わったばかり」に数えない（R27） */
let primed = false
/** 差分を取っている最中か、その間にもう一度頼まれたか */
let diffing = false
let diffAgain = false

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: COMMAND, description: '作業のいま（タスク・エージェント・差分）のペインを開閉する' })
    await openPane($) // R1
    return started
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
    const ran = await next(e)
    const failed = ran.deny !== undefined || ran.isError === true // R8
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

  // R14: main の新しいターンで、終わったエージェントを木から外す
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      const now = await read($, agents)
      await update($, hidden, list => hideFinished(list, now))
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
    const rows = tree(await read($, agents), await read($, tools), await read($, hidden))
    const finishedAt = await read($, doneAt)
    const now = await $.clock.now()
    const which = await read($, base)
    const state = await read($, diff)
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

    // ---- エージェント（R12〜R14・R23・R28） ----
    const agentBody = (
      <Box flexDirection="column">
        {rows.map(r => {
          const indent = r.depth > 0 ? `${'  '.repeat(r.depth - 1)}└ ` : ''
          // 印と空白の 2 マスを除いた幅に、件名、残りに直近のツールを収める
          const room = Math.max(4, inner - cellsOf(indent) - 2)
          const label = fit(r.label, room)
          const left = room - cellsOf(label) - 2
          const tool = r.tool !== null && r.mark === '' && left >= 4 ? <Text dimColor>  {fit(r.tool, left)}</Text> : null
          if (r.depth === 0)
            return (
              <Text>
                <Text color="claude">●</Text> {label}
                {tool}
              </Text>
            )
          if (r.mark === '')
            return (
              <Box flexDirection="row" key={`row:${r.id}`}>
                <Text>{indent}</Text>
                {spinner(`agent:${r.id}`)}
                <Text>
                  {' '}
                  {label}
                  {tool}
                </Text>
              </Box>
            )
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

    return (
      <Box flexDirection="column">
        {card('タスク', view.total === 0 ? null : <Text dimColor>{`${view.done}/${view.total}`}</Text>, taskBody)}
        {card('エージェント', <Text dimColor>{`${rows.length - 1} 体`}</Text>, agentBody)}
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

// R12: 開いている間だけ一覧を読み直す
function startPolling($: EngineInterface) {
  polling?.cancel()
  primed = false
  const poll = () => {
    $.agent.list()
      .then(
        async list => {
          const snap = list.map(a => ({ id: a.id, type: a.type, description: a.description, status: a.status, parentId: a.parentId }))
          // R27: 強調の判定に使う時刻を、木を書き換える前に置く（先に木が変わると、強調なしで描かれてしまう）
          const fresh = primed ? newlyFinished(await read($, agents), snap) : []
          primed = true
          if (fresh.length > 0) {
            const at = await $.clock.now()
            await update($, doneAt, m => ({ ...m, ...Object.fromEntries(fresh.map(id => [id, at])) }))
          }
          await update($, agents, () => snap)
        },
        () => undefined, // R15: 前回の木を出し続ける
      )
      .catch(() => undefined) // 書き込みに失敗しても次の周期で取り直す
  }
  poll()
  polling = $.clock.every(POLL_MS, poll)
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
