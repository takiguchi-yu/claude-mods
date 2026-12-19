// work-pane: チャットの横のペインに、このセッションのタスク・エージェントの木・差分の要約を出す。
// 仕様は ~/git/dev/claude-mods/.scratch/work-pane/spec.md（コメントの R 番号はそこを指す）。
// 中身の組み立ては model.ts、ここは Claude Code のイベントと $.state をつなぐだけ。

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { AgentSnap, DiffBase, DiffState, Task } from '../types'
import { brief, created, hideFinished, MAIN, summarize, taskView, tree, updated } from './model'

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

/** 一覧を読み直すタイマー。再読み込みで消えるので、session.start で張り直す */
let polling: Timer | null = null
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
    const { Box, Text, Button } = $.ui.resolve(e)
    const view = taskView(await read($, tasks))
    const rows = tree(await read($, agents), await read($, tools), await read($, hidden))
    const which = await read($, base)
    const state = await read($, diff)

    const taskPart =
      view.total === 0 ? (
        <Text dimColor>タスク一覧なし</Text>
      ) : (
        <Box flexDirection="column">
          {view.now.map(t => (
            <Text>▶ 今: {t.subject}</Text>
          ))}
          {view.next !== null && <Text>· 次: {view.next.subject}</Text>}
          <Text dimColor>
            ✓ {view.done}/{view.total}
          </Text>
        </Box>
      )

    const agentPart = (
      <Box flexDirection="column">
        {rows.map(r => (
          <Text dimColor={r.mark !== ''}>
            {'  '.repeat(r.depth)}
            {r.depth > 0 ? '└ ' : ''}
            {r.label}
            {r.mark !== '' ? ` ${r.mark}` : ''}
            {r.tool !== null && r.mark === '' ? `  ${r.tool}` : ''}
          </Text>
        ))}
      </Box>
    )

    const toggle = (
      <Button
        key="base"
        hotkey="b"
        onPress={async () => {
          await update($, base, b => (b === 'head' ? 'default' : 'head')) // R17
          refreshDiff($)
        }}
      >
        {which === 'head' ? 'mainline 比にする' : 'HEAD 比にする'}
      </Button>
    )

    let diffPart
    if (state.kind === 'pending') diffPart = <Text dimColor>差分を取得中…</Text>
    else if (state.kind === 'none') diffPart = <Text dimColor>差分なし（{state.reason}）</Text> // R19
    else if (state.files.length === 0) diffPart = <Text dimColor>変更なし</Text> // R20
    else {
      const { shown, rest } = summarize(state.files) // R18
      diffPart = (
        <Box flexDirection="column">
          {shown.map(f => (
            <Text>
              {f.path}
              {f.isBinary ? '  (バイナリ)' : `  +${f.added} -${f.removed}`}
              {f.isUntracked ? '  (新規)' : ''}
            </Text>
          ))}
          {rest > 0 && <Text dimColor>… 他 {rest} 件</Text>}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text bold>タスク</Text>
          {taskPart}
        </Box>
        <Box flexDirection="column">
          <Text bold>エージェント</Text>
          {agentPart}
        </Box>
        <Box flexDirection="column">
          <Box flexDirection="row" gap={2}>
            <Text bold>差分（{which === 'head' ? 'HEAD 比' : 'mainline 比'}）</Text>
            {toggle}
          </Box>
          {diffPart}
        </Box>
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
  const poll = () => {
    $.agent.list().then(
      list =>
        update($, agents, () =>
          list.map(a => ({ id: a.id, type: a.type, description: a.description, status: a.status, parentId: a.parentId })),
        ),
      () => undefined, // R15: 前回の木を出し続ける
    ).catch(() => undefined) // 書き込みに失敗しても次の周期で取り直す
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
