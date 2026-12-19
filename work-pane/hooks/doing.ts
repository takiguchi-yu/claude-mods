// インスペクタの一文（R122〜R128）: ノードがいま何をしているかを、フェーズのタグと一文にする。
// 材料は手元の記録だけ（モデルの発話・直近のツールと引数・サブエージェントの説明）。要約のためにモデルを呼ばない。

import type { Color } from 'claude-code'

import type { Now } from '../types'

export type { Now }

export const EMPTY_NOW: Now = { said: '', tool: '', arg: '' }

/** フェーズのタグ（R123）。label は括弧の中 */
export type Phase = { label: string; color: Color }

/** タグの桁数（R123）。[確認中] の幅に揃える */
export const PHASE_CELLS = 8

/** ノードの状態。running は動いている、asking は人の返事待ち、idle は入力待ち */
export type NodeState = 'running' | 'asking' | 'idle' | 'done' | 'failed' | 'unknown'

const P = {
  read: { label: '確認中', color: 'suggestion' },
  edit: { label: '編集中', color: 'warning' },
  search: { label: '検索中', color: 'suggestion' },
  run: { label: '実行中', color: 'claude' },
  web: { label: '調査中', color: 'suggestion' },
  delegate: { label: '委任中', color: 'merged' },
  plan: { label: '計画中', color: 'suggestion' },
  think: { label: '思考中', color: 'text' },
  ask: { label: '待機', color: 'permission' },
  idle: { label: '待機', color: 'inactive' },
  done: { label: '完了', color: 'success' },
  failed: { label: '失敗', color: 'error' },
  unknown: { label: '不明', color: 'inactive' },
} as const satisfies Record<string, Phase>

/** ツールの引数のうち、一文に使うもの（R125）。ファイルは名前だけにする */
export function argOf(tool: string, input: Readonly<Record<string, unknown>>): string {
  const str = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '')
  if (tool === 'Read' || tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit') return baseName(str('file_path'))
  if (tool === 'NotebookEdit') return baseName(str('notebook_path'))
  if (tool === 'Bash') return str('command')
  if (tool === 'Agent' || tool === 'Task') return str('description')
  if (tool === 'Skill') return str('skill')
  return ''
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** Bash のコマンドの種類（R125）。テスト・ビルド・Git の順に見る */
function bashSentence(command: string): string {
  if (/\btest\b|\bvitest\b|\bjest\b|\bpytest\b/.test(command)) return 'テストを実行中'
  if (/\bbuild\b|\btsc\b/.test(command)) return 'ビルドを実行中'
  if (/(^|[\s;&|(])git\s/.test(command)) return 'Git操作を実行中'
  return 'コマンドを実行中'
}

/** ツールと引数から、フェーズと一文を作る（R125） */
export function fromTool(tool: string, arg: string): { phase: Phase; text: string } {
  const named = (what: string, fallback: string) => (arg === '' ? fallback : `${arg} を${what}`)
  if (tool === 'Read') return { phase: P.read, text: named('読み込み中', 'ファイルを読み込み中') }
  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit' || tool === 'NotebookEdit')
    return { phase: P.edit, text: named('編集中', 'ファイルを編集中') }
  if (tool === 'Grep' || tool === 'Glob') return { phase: P.search, text: 'コードベース内を検索中' }
  if (tool === 'Bash') return { phase: P.run, text: bashSentence(arg) }
  if (tool === 'WebSearch' || tool === 'WebFetch') return { phase: P.web, text: 'Web情報を調査中' }
  if (tool === 'Agent' || tool === 'Task') return { phase: P.delegate, text: arg === '' ? 'サブエージェントに依頼中' : `${arg} を依頼中` }
  if (tool === 'TaskCreate' || tool === 'TaskUpdate' || tool === 'TaskList' || tool === 'TaskGet') return { phase: P.plan, text: 'タスクを整理中' }
  if (tool === 'Skill') return { phase: P.read, text: arg === '' ? 'スキルを読み込み中' : `スキル ${arg} を読み込み中` }
  if (tool === 'AskUserQuestion') return { phase: P.ask, text: 'あなたの返事を待機中' }
  return { phase: P.run, text: `${tool} を実行中` }
}

/**
 * 発話の先頭 1 文（R124）。コードの塊・表を除き、Markdown の記号（見出し・箇条・強調・コード・リンク）を外して、
 * 最初の空でない行の、最初の句点（。！？ か、空白や行末の前の . ! ?）までを取る。末尾の句点とコロンは落とす
 */
export function firstSentence(text: string): string {
  const lines = text
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l !== '' && !l.startsWith('|') && !/^[-─=*_]{3,}$/.test(l))
  const line = lines[0]
  if (line === undefined) return ''
  const plain = line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^(?:[-*+]|\d+[.)])\s+/, '')
    .replace(/^>\s*/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/(^|\s)[*_](\S)/g, '$1$2')
    .trim()
  const cut = plain.search(/[。！？]|[.!?](\s|$)/)
  const head = cut < 0 ? plain : plain.slice(0, cut + 1)
  return head.replace(/[。．.:：!！?？]+$/, '').trim()
}

/** サブエージェントの説明（「種別 説明」の後ろ）。空なら種別 */
export function descOf(label: string): string {
  const cut = label.indexOf(' ')
  return cut < 0 ? label : label.slice(cut + 1).trim() || label.slice(0, cut)
}

/**
 * ノードのフェーズと一文（R122〜R127・R130）。
 * 動いている間は、作業中のタスク（サブエージェントは説明）を最優先にし、無ければそのステップの発話、無ければツールから作る。
 * どれも無ければ一文は空にする（中身の無い決まり文句は出さない）。フェーズはツールから決め、ツールが無ければ思考中とする。
 * 終わったサブエージェントは最後の報告の 1 文目、無ければ説明に「を完了」を付ける
 */
export function doingOf(o: { kind: 'main' | 'session' | 'agent'; state: NodeState; now: Now; desc?: string; task?: string }): { phase: Phase; text: string } {
  const { now } = o
  const desc = o.desc ?? ''
  const task = (o.task ?? '').trim()
  if (o.state === 'asking') return { phase: P.ask, text: 'あなたの返事を待機中' }
  if (o.state === 'failed') return { phase: P.failed, text: desc === '' ? '作業に失敗' : `${desc} に失敗` }
  if (o.state === 'done') {
    if (now.said !== '') return { phase: P.done, text: now.said }
    return { phase: P.done, text: desc === '' ? '作業を完了' : `${desc} を完了` }
  }
  if (o.state === 'idle') return { phase: P.idle, text: '指示を待機中' }
  if (o.state === 'unknown') return { phase: P.unknown, text: '状態が分からない' }
  const tool = now.tool === '' ? null : fromTool(now.tool, now.arg)
  if (tool?.phase === P.ask) return tool
  const phase = tool?.phase ?? P.think
  if (task !== '') return { phase, text: task }
  if (now.said !== '') return { phase, text: now.said }
  if (tool !== null) return tool
  return { phase, text: '' }
}

/** ファイルを触ったノード（R128）。tag はノードのタグ、isLive はそのノードがいま扱っているか */
export type Toucher = { tag: string; kind: 'read' | 'write'; isLive: boolean }

/** ファイルのフェーズと一文（R128）: 「S1 が編集・E1 が参照中」。いま扱っているノードがあれば「中」のタグにする */
export function fileDoing(touchers: readonly Toucher[]): { phase: Phase; text: string } {
  const text = touchers.map(t => `${t.tag} が${t.kind === 'write' ? '編集' : '参照'}${t.isLive ? '中' : ''}`).join('・')
  const live = touchers.find(t => t.isLive)
  const anyWrite = touchers.some(t => t.kind === 'write')
  if (live !== undefined) return { phase: live.kind === 'write' ? P.edit : { label: '参照中', color: 'suggestion' }, text }
  return { phase: anyWrite ? { label: '編集済', color: 'warning' } : { label: '参照済', color: 'inactive' }, text }
}
