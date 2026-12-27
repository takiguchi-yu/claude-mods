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
  /** 始まった時刻（ミリ秒）。R44 */
  startTime: number
  /** 使ったトークン。R44 */
  tokenCount: number
}

/** 費用とコンテキストの使用率（R38・R39）。取れなければ null */
export type UsageNow = { usd: number | null; percent: number | null }

/** サブセッションのログから取った、最後の assistant の言葉（R40〜R42） */
export type LastWords = {
  /** 最後の text が属するメッセージの id */
  messageId: string
  /** そのメッセージの最初の行（入力待ちのときに出す） */
  first: string
  /** 最後の text の最後の行（それ以外のときに出す） */
  last: string
  /** 最後の text が書かれた時刻（ミリ秒） */
  at: number
}

/** エージェントごとのステップ数と呼び出し数（R45・R46） */
export type Counts = { steps: number; calls: number }

/** 同じ herdr タブで動くサブセッション（R48〜R52） */
/** 地図の材料: エージェントが触ったファイル（R63・R66）。at は記録した時刻（0 は光らせない） */
export type Touch = { path: string; kind: 'read' | 'write'; at: number }

/** ノードが直近のステップでしたこと（R124〜R126）。said はそのステップの発話の先頭 1 文、tool・arg はそのステップで呼んだツールと一文に使う引数 */
export type Now = { said: string; tool: string; arg: string }

/** ネオンの演出が反応する出来事の種類（R161 の表） */
export type FxKind = 'read' | 'look' | 'browse' | 'write' | 'run' | 'test' | 'build' | 'pass' | 'commit' | 'push' | 'ask' | 'plan' | 'think' | 'peer-read' | 'peer-write' | 'send' | 'press' | 'spawn' | 'done' | 'task' | 'turn' | 'fail'

/**
 * 起きた出来事 1 件（R161）。seq は 1 から増える番号、who は起こしたノードの id、file は触ったファイルの絶対パス、at は時刻。
 * isRare は金色の当たり（R244）、isTest はテストの失敗（R243）、holdMs は /work で演じさせる長さ（R247）
 */
export type Fx = { seq: number; kind: FxKind; who: string; file?: string; at: number; isRare?: boolean; isTest?: boolean; holdMs?: number }

/** エージェントの欄に出すもの（R60） */
export type PaneView = 'tree' | 'map'

/** 描く場所。dock は右のペイン（全画面でない端末では、エンジンが入力欄の上に置くペイン）、band は入力欄のすぐ上の帯。R151 */
export type Seat = 'dock' | 'band'

/** 出している欄（R85〜R87） */
export type PaneTab = 'tasks' | 'agents' | 'diff'

/** 差分の中身（R92〜R98）。path はリポジトリの根からの相対パス、base は取ったときの比較の基準 */
export type PatchState =
  | { kind: 'none' }
  | { kind: 'text'; path: string; base: DiffBase; text: string; isCut: boolean }
  | { kind: 'missing'; path: string; base: DiffBase; reason: string }

export type Peer = {
  /** Claude のセッション ID */
  id: string
  title: string
  /** herdr の agent_status（working・blocked・done・idle・unknown） */
  status: string
  /** 初めて見つけた、または状態が変わった時刻（ミリ秒） */
  since: number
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
  | { kind: 'files'; root: string; vcs: string; files: DiffFile[] }

export type DiffBase = 'head' | 'default'

declare module 'claude-code' {
  interface PluginState {
    'work-pane': {
      tasks: Shaped<Task[]>
      /** エージェント id（main は 'main'、サブセッションは 'peer:<セッション ID>'）ごとの直近のツール。R11・R101 */
      tools: Shaped<Record<string, string>>
      agents: Shaped<AgentSnap[]>
      /** main の新しいターンで木から外した、終わったエージェントの id */
      hidden: Shaped<string[]>
      base: Shaped<DiffBase>
      diff: Shaped<DiffState>
      /** 右のペインか帯のどちらかに出しているか */
      isOpen: Shaped<boolean>
      seat: Shaped<Seat | null>
      /** エージェントが終わったのを見つけた時刻（ミリ秒）。R27 */
      doneAt: Shaped<Record<string, number>>
      usage: Shaped<UsageNow>
      /** サブセッションの ID ごとの最後の言葉 */
      words: Shaped<Record<string, LastWords>>
      /** エージェント id ごとのステップ数と呼び出し数 */
      counts: Shaped<Record<string, Counts>>
      peers: Shaped<Peer[]>
      /** 触ったファイル。キーはエージェント id（main は 'main'）か 'peer:<セッション ID>' */
      touches: Shaped<Record<string, Touch[]>>
      view: Shaped<PaneView>
      tab: Shaped<PaneTab>
      /** 直近に Edit・Write・NotebookEdit が成功したファイル（絶対パス）。R93 */
      edited: Shaped<string | null>
      /** 人が押して固定したファイル（リポジトリの根からの相対パス）。R94〜R96 */
      pinned: Shaped<string | null>
      patch: Shaped<PatchState>
      /** サブセッションの ID ごとの作業中のタスク（activeForm か subject）。R100 */
      doing: Shaped<Record<string, string>>
      /** エージェント id（main は 'main'、サブセッションは 'peer:<セッション ID>'）ごとの、直近のステップの発話とツール。R124〜R126 */
      now: Shaped<Record<string, Now>>
      /** main のターンが始まった時刻（ミリ秒）。ターンの途中でなければ null。R106・R111 */
      turnAt: Shaped<number | null>
      /** ネオンの演出が反応する出来事の、直近の 16 件（R161）。seq は最後に振った番号 */
      fx: Shaped<{ seq: number; list: Fx[] }>
    }
  }
}
