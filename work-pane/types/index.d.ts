// work-pane の $.state の契約。値の形を変えたら register.tsx の shape も上げる。

export type TaskStatus = 'pending' | 'in_progress' | 'completed'

export type Task = { id: string; subject: string; status: TaskStatus }

/** $.agent.list() の 1 件から、木に要る項目だけを写したもの */
export type AgentSnap = {
  id: string
  type: string
  description: string
  status: string
  parentId?: string
}

export type DiffFile = {
  path: string
  added: number
  removed: number
  isUntracked: boolean
  isBinary: boolean
}

/** 差分の欄の中身。まだ取っていない / 取れなかった（理由つき）/ 取れた */
export type DiffState =
  | { kind: 'pending' }
  | { kind: 'none'; reason: string }
  | { kind: 'files'; files: DiffFile[] }

export type DiffBase = 'head' | 'default'

declare module 'claude-code' {
  interface PluginState {
    'work-pane': {
      tasks: Shaped<Task[]>
      /** エージェント id（main は 'main'）ごとの直近のツール */
      tools: Shaped<Record<string, string>>
      agents: Shaped<AgentSnap[]>
      /** main の新しいターンで木から外した、終わったエージェントの id */
      hidden: Shaped<string[]>
      base: Shaped<DiffBase>
      diff: Shaped<DiffState>
      isOpen: Shaped<boolean>
      /** エージェントが終わったのを見つけた時刻（ミリ秒）。R27 */
      doneAt: Shaped<Record<string, number>>
    }
  }
}
