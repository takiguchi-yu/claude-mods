// clawd-wander が $.state に持つ値（.scratch/reload-fanfare/spec.md・.scratch/cheer/spec.md）

/** このセッションで session.start を受けた回数（読み込みの回数）。2 回目からは読み直し */
export type Loads = number
/** 開いているタスクの id（hooks/tasks.ts の OpenTasks） */
export type OpenTasks = readonly string[]

declare module 'claude-code' {
  interface PluginState {
    'clawd-wander': { loads: Loads; openTasks: OpenTasks }
  }
}
