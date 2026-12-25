// 同じ herdr タブで動くサブセッションを見つける（R48・R52・R54・R55・R230）。
// herdr agent list の JSON から、このセッションと同じ tab_id にいる、ほかのエージェントを拾う。

import type { Peer } from '../types'

/** herdr の一覧の 1 件から、要る項目だけを写したもの */
export type HerdrAgent = { paneId: string; sessionId: string; tabId: string; status: string; title: string; cwd: string }

/** herdr agent list の出力を読む。形が違えば null */
export function parseAgents(json: string): HerdrAgent[] | null {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    return null
  }
  const agents = (data as { result?: { agents?: unknown } } | null)?.result?.agents
  if (!Array.isArray(agents)) return null
  return agents.flatMap(raw => {
    const a = raw as {
      pane_id?: unknown
      agent_session?: { value?: unknown }
      tab_id?: unknown
      agent_status?: unknown
      terminal_title_stripped?: unknown
      cwd?: unknown
    }
    const sessionId = a.agent_session?.value
    if (typeof sessionId !== 'string' || typeof a.tab_id !== 'string') return []
    return [
      {
        paneId: typeof a.pane_id === 'string' ? a.pane_id : '',
        sessionId,
        tabId: a.tab_id,
        status: typeof a.agent_status === 'string' ? a.agent_status : 'unknown',
        title: typeof a.terminal_title_stripped === 'string' ? a.terminal_title_stripped : '',
        cwd: typeof a.cwd === 'string' ? a.cwd : '',
      },
    ]
  })
}

/**
 * このセッションと同じタブにいる、ほかのエージェント。このセッションの行が一覧に無ければ null（R48・R54）。
 * 自分の行はペイン ID で探し、見つからないときだけセッション ID で探す（R230）。herdr が答えるセッション ID は、
 * /branch で会話が入れ替わったあとも古いままになるため
 */
export function sameTab(agents: readonly HerdrAgent[], self: { paneId: string | null; sessionId: string | null }): HerdrAgent[] | null {
  const own = agents.find(a => a.paneId === self.paneId) ?? agents.find(a => a.sessionId === self.sessionId)
  if (own === undefined) return null
  return agents.filter(a => a.tabId === own.tabId && a !== own)
}

/**
 * ログで答えの無い AskUserQuestion が見えているサブセッションを、返事待ち（blocked）として扱う（R131）。
 * herdr は AskUserQuestion の画面を入力待ち（idle・done）と報告することがあるため。それ以外の状態はそのまま
 */
export function withAsking(found: readonly HerdrAgent[], asking: ReadonlySet<string>): HerdrAgent[] {
  return found.map(a => (asking.has(a.sessionId) && (a.status === 'idle' || a.status === 'done') ? { ...a, status: 'blocked' } : a))
}

/** 前回の一覧と比べて、初めて見つけたものと状態が変わったものの起点を now にする（R52） */
export function nextPeers(prev: readonly Peer[], found: readonly HerdrAgent[], now: number): Peer[] {
  const before = new Map(prev.map(p => [p.id, p]))
  return found.map(a => {
    const old = before.get(a.sessionId)
    const since = old !== undefined && old.status === a.status ? old.since : now
    return { id: a.sessionId, title: a.title, status: a.status, since }
  })
}

/** herdr を呼んだ結果。missing は起動できなかった（R55）、failed はそれ以外の失敗（R54） */
export type HerdrResult = { kind: 'ok'; agents: HerdrAgent[] } | { kind: 'missing' } | { kind: 'failed' }

/** herdr の終了コードと出力から、結果を決める */
export function herdrResult(exitCode: number, stdout: string): HerdrResult {
  if (exitCode !== 0) return { kind: 'failed' }
  const agents = parseAgents(stdout)
  return agents === null ? { kind: 'failed' } : { kind: 'ok', agents }
}
