// clawd-wander が $.state に持つ値（.scratch/reload-fanfare/spec.md）

/** このセッションで session.start を受けた回数（読み込みの回数）。2 回目からは読み直し */
export type Loads = number

declare module 'claude-code' {
  interface PluginState {
    'clawd-wander': { loads: Loads }
  }
}
