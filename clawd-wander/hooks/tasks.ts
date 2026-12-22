// 開いているタスクの一覧。タスクのツールの結果から、終わったのが 1 件だけか、それで全部終わったかを見分ける。
// 一覧はこのセッションで見た呼び出しから作るので、途中から見始めたときは知らないタスクがありうる。
// 知らないタスクが終わっても「全部終わった」とは言わない。TaskList の結果が来たら、一覧をそれに置き換える。
// 仕様は .scratch/cheer/spec.md（R6〜R13）。顔ぶれも描画も Claude Code の API も知らない。

/** 開いているタスクの id（まだ終わっておらず、消されてもいないもの） */
export type OpenTasks = readonly string[]

/** 喜び方。1 件終わった（one）か、それで全部終わった（all）か */
export type Joy = 'one' | 'all'

/** タスクのツールの呼び出しで起きたこと */
export type TaskNews =
  | { readonly kind: 'opened'; readonly id: string }
  | { readonly kind: 'finished'; readonly id: string }
  | { readonly kind: 'dropped'; readonly id: string }
  | { readonly kind: 'listed'; readonly open: OpenTasks }

/** 値がオブジェクトなら、その項目 `key`。オブジェクトでなければ undefined */
const pick = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined

/**
 * 成功した呼び出しの結果 `result` から、起きたことを読む。タスクの開け閉めに関わらなければ null。
 * 入力の status ではなく結果の statusChange を見る（終わっているタスクをもう一度終わらせても、変化は無い）
 */
export function newsOf(tool: string, result: unknown): TaskNews | null {
  switch (tool) {
    case 'TaskCreate': {
      const id = pick(pick(result, 'task'), 'id')
      return typeof id === 'string' ? { kind: 'opened', id } : null
    }
    case 'TaskUpdate': {
      const id = pick(result, 'taskId')
      const from = pick(pick(result, 'statusChange'), 'from')
      const to = pick(pick(result, 'statusChange'), 'to')
      if (typeof id !== 'string' || pick(result, 'success') === false || from === to) return null
      if (to === 'completed') return { kind: 'finished', id }
      if (to === 'deleted') return { kind: 'dropped', id }
      // 終わったタスクをやり直すときだけ開き直す。知らないタスクを始めただけでは、一覧に足さない
      return from === 'completed' ? { kind: 'opened', id } : null
    }
    case 'TaskList': {
      const tasks = pick(result, 'tasks')
      if (!Array.isArray(tasks)) return null
      const open = tasks.filter(task => pick(task, 'status') !== 'completed').map(task => pick(task, 'id'))
      return { kind: 'listed', open: open.filter(id => typeof id === 'string') }
    }
    default:
      return null
  }
}

/** 起きたことを一覧に反映し、喜び方を決める。タスクが終わったのでなければ joy は null */
export function follow(open: OpenTasks, news: TaskNews): { open: OpenTasks; joy: Joy | null } {
  if (news.kind === 'listed') return { open: news.open, joy: null }
  const others = open.filter(id => id !== news.id)
  if (news.kind === 'opened') return { open: [...others, news.id], joy: null }
  if (news.kind === 'dropped') return { open: others, joy: null }
  return { open: others, joy: open.includes(news.id) && others.length === 0 ? 'all' : 'one' }
}
