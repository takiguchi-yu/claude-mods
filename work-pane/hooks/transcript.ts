// セッションのログ（JSONL）から、最後の assistant の言葉（R40〜R42・R53）と、触ったファイル（R66・R67）と、最後のツール呼び出し（R101）を取る。
// ログは 1 行に 1 つの content ブロックで書かれ、同じメッセージの行は message.id が同じ。
// 末尾 128 KB に text が 1 つも無いことがある（ツールの出力が大きいとき）ので、初回は 1 MiB 読む。

import type { LastWords } from '../types'
import { touchOf } from './map'

/** 初めて読むときに末尾から読む大きさ */
export const FIRST_READ = 1 << 20
/** 2 回目以降、前回の終わりより前から読み直す大きさ。前回は書きかけだった行を拾うため */
export const OVERLAP = 64 << 10

/** 行頭の見出し・引用・箇条の記号と、強調・コードの印を外す（R41） */
export function cleanLine(line: string): string {
  return line
    .replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/, '')
    .replace(/\*\*|`/g, '')
    .trim()
}

/** text の中の、出してよい行。空の行・コードの囲みの中・区切り線は飛ばす */
export function linesOf(text: string): string[] {
  const out: string[] = []
  let inCode = false
  for (const raw of text.split('\n')) {
    if (/^\s*```/.test(raw)) {
      inCode = !inCode
      continue
    }
    if (inCode) continue
    const line = cleanLine(raw)
    if (line === '' || /^[-─=|: ]+$/.test(line)) continue
    out.push(line)
  }
  return out
}

/** JSONL の断片を前から読み、最後の言葉を更新する。text が無ければ prev のまま（R42） */
export function scan(chunk: string, prev: LastWords | null): LastWords | null {
  let words = prev
  for (const raw of chunk.split('\n')) {
    if (!raw.includes('"assistant"')) continue
    let row: unknown
    try {
      row = JSON.parse(raw)
    } catch {
      continue // 書きかけの行。次の読み取りで拾う
    }
    const o = row as { type?: unknown; isSidechain?: unknown; timestamp?: unknown; message?: { id?: unknown; content?: unknown } }
    if (o.type !== 'assistant' || o.isSidechain === true || !Array.isArray(o.message?.content)) continue
    const id = typeof o.message?.id === 'string' ? o.message.id : ''
    const at = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN
    for (const block of o.message.content as unknown[]) {
      const b = block as { type?: unknown; text?: unknown }
      if (b.type !== 'text' || typeof b.text !== 'string') continue
      const lines = linesOf(b.text)
      if (lines.length === 0) continue
      const when = Number.isNaN(at) ? (words?.at ?? 0) : at
      const last = lines[lines.length - 1] as string
      words =
        words !== null && words.messageId === id
          ? { ...words, last, at: when }
          : { messageId: id, first: lines[0] as string, last, at: when }
    }
  }
  return words
}

/** 1 本のログの読み進め方。読んだ大きさだけを覚える。読み取り（I/O）は呼び出し側がする */
export class Transcript {
  private seen = -1

  constructor(readonly path: string) {}

  /** いまの大きさ size のとき、次に読む範囲。増えていなければ null */
  range(size: number): { offset: number; length: number } | null {
    if (size === this.seen) return null
    const back = this.seen < 0 || size < this.seen ? FIRST_READ : Math.min(FIRST_READ, size - this.seen + OVERLAP)
    const offset = Math.max(0, size - back)
    return { offset, length: size - offset }
  }

  /** まだ一度も読んでいない（読み込み直後の 1 回目）か */
  get isFirst(): boolean {
    return this.seen < 0
  }

  /** range で読んだ text を取り込み、prev を更新した言葉を返す */
  absorb(text: string, offset: number, size: number, prev: LastWords | null): LastWords | null {
    this.seen = size
    return scan(bodyOf(text, offset), prev)
  }
}

/** 途中から読んだ text の、欠けた最初の行を捨てる */
export function bodyOf(text: string, offset: number): string {
  return offset > 0 ? text.slice(text.indexOf('\n') + 1) : text
}

/** ログに現れた出来事: 人の依頼（R67）か、ファイルに触ったツール呼び出し（R66） */
/** when はログの行の時刻（ミリ秒）。行に時刻が無ければ持たない（R66） */
export type LogEvent = { kind: 'prompt'; id: string } | { kind: 'touch'; id: string; path: string; touch: 'read' | 'write'; when?: number }

/** JSONL の断片から、人の依頼とファイルに触ったツール呼び出しを、現れた順に拾う */
export function scanTouches(chunk: string): LogEvent[] {
  const events: LogEvent[] = []
  for (const raw of chunk.split('\n')) {
    if (!raw.includes('"tool_use"') && !raw.includes('"user"')) continue
    let row: unknown
    try {
      row = JSON.parse(raw)
    } catch {
      continue // 書きかけの行。次の読み取りで拾う
    }
    const o = row as { type?: unknown; uuid?: unknown; timestamp?: unknown; isSidechain?: unknown; isMeta?: unknown; origin?: unknown; message?: { content?: unknown } }
    if (o.isSidechain === true) continue
    if (o.type === 'user') {
      if (o.isMeta === true) continue
      const kind = typeof o.origin === 'object' && o.origin !== null ? (o.origin as { kind?: unknown }).kind : undefined
      // 古い版のログは origin が無く、人の依頼は content が文字列
      // 重ねて読み直したときに同じ依頼で区切り直さないよう、行の uuid（無ければ行そのもの）で見分ける
      if (kind === 'human' || (o.origin === undefined && typeof o.message?.content === 'string'))
        events.push({ kind: 'prompt', id: typeof o.uuid === 'string' ? o.uuid : raw })
      continue
    }
    if (o.type !== 'assistant' || !Array.isArray(o.message?.content)) continue
    const when = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN
    for (const block of o.message.content as unknown[]) {
      const b = block as { type?: unknown; id?: unknown; name?: unknown; input?: unknown }
      if (b.type !== 'tool_use' || typeof b.name !== 'string' || typeof b.input !== 'object' || b.input === null) continue
      const t = touchOf(b.name, b.input as Record<string, unknown>)
      if (t === null) continue
      const id = typeof b.id === 'string' ? b.id : `${b.name}:${t.path}`
      events.push({ kind: 'touch', id, path: t.path, touch: t.kind, ...(Number.isFinite(when) ? { when } : {}) })
    }
  }
  return events
}

/** JSONL の断片の、最後の tool_use（R101）。サブエージェントの行（isSidechain）は飛ばす。無ければ null */
export function lastToolOf(chunk: string): { name: string; input: Record<string, unknown> } | null {
  const lines = chunk.split('\n')
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const raw = lines[i] as string
    if (!raw.includes('"tool_use"')) continue
    let row: unknown
    try {
      row = JSON.parse(raw)
    } catch {
      continue // 書きかけの行
    }
    const o = row as { type?: unknown; isSidechain?: unknown; message?: { content?: unknown } }
    if (o.type !== 'assistant' || o.isSidechain === true || !Array.isArray(o.message?.content)) continue
    const blocks = o.message.content as unknown[]
    for (let j = blocks.length - 1; j >= 0; j -= 1) {
      const b = blocks[j] as { type?: unknown; name?: unknown; input?: unknown }
      if (b.type === 'tool_use' && typeof b.name === 'string' && typeof b.input === 'object' && b.input !== null)
        return { name: b.name, input: b.input as Record<string, unknown> }
    }
  }
  return null
}

/**
 * JSONL の断片の、最後の assistant のメッセージ（同じ message.id の行の集まり＝1 ステップ）の発話とツール（R124〜R126）。
 * text は発話をつないだもの、tool はそのステップで最後に呼んだツール。断片に assistant の行が無ければ null
 */
export function lastStepOf(chunk: string): { text: string; tool: { name: string; input: Record<string, unknown> } | null } | null {
  const rows: { id: string; content: unknown[] }[] = []
  for (const raw of chunk.split('\n')) {
    if (!raw.includes('"assistant"')) continue
    let row: unknown
    try {
      row = JSON.parse(raw)
    } catch {
      continue // 書きかけの行
    }
    const o = row as { type?: unknown; isSidechain?: unknown; message?: { id?: unknown; content?: unknown } }
    if (o.type !== 'assistant' || o.isSidechain === true || !Array.isArray(o.message?.content)) continue
    rows.push({ id: typeof o.message.id === 'string' ? o.message.id : '', content: o.message.content as unknown[] })
  }
  const last = rows[rows.length - 1]
  if (last === undefined) return null
  const texts: string[] = []
  let tool: { name: string; input: Record<string, unknown> } | null = null
  for (const r of rows.filter(r => r.id === last.id && (r.id !== '' || r === last))) {
    for (const b of r.content as { type?: unknown; text?: unknown; name?: unknown; input?: unknown }[]) {
      if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text)
      if (b.type === 'tool_use' && typeof b.name === 'string' && typeof b.input === 'object' && b.input !== null)
        tool = { name: b.name, input: b.input as Record<string, unknown> }
    }
  }
  return { text: texts.join('\n'), tool }
}

/**
 * ログの断片の、本流（サブエージェントの行を除く）の tool_use の ID（R134）。書きかけの行は飛ばす。
 * ログは重ねて読み返すので、数えるときは ID で 1 回にする
 */
export function toolUsesIn(chunk: string): string[] {
  const ids: string[] = []
  for (const raw of chunk.split('\n')) {
    if (!raw.includes('"tool_use"')) continue
    let row: unknown
    try {
      row = JSON.parse(raw)
    } catch {
      continue
    }
    const o = row as { type?: unknown; isSidechain?: unknown; message?: { content?: unknown } }
    if (o.type !== 'assistant' || o.isSidechain === true || !Array.isArray(o.message?.content)) continue
    for (const b of o.message.content as { type?: unknown; id?: unknown }[]) if (b.type === 'tool_use' && typeof b.id === 'string') ids.push(b.id)
  }
  return ids
}

/**
 * ログの断片を読み進めて、答えの無い AskUserQuestion があるか（R131）。prev は前の断片を読み終えたときの値。
 * 本流の assistant が AskUserQuestion を呼んだら true、本流の user の行に tool_result が来たら（答えた・取り消した）false、
 * 本流の assistant がほかのことを始めたら false にする。書きかけの行とサブエージェントの行は飛ばす
 */
export function askingAfter(chunk: string, prev: boolean): boolean {
  let asking = prev
  for (const raw of chunk.split('\n')) {
    if (!raw.includes('"assistant"') && !raw.includes('"user"')) continue
    let row: unknown
    try {
      row = JSON.parse(raw)
    } catch {
      continue
    }
    const o = row as { type?: unknown; isSidechain?: unknown; message?: { content?: unknown } }
    if (o.isSidechain === true || !Array.isArray(o.message?.content)) continue
    const blocks = o.message.content as { type?: unknown; name?: unknown }[]
    if (o.type === 'assistant') {
      if (blocks.some(b => b.type === 'tool_use' && b.name === 'AskUserQuestion')) asking = true
      else if (blocks.some(b => b.type === 'tool_use' || (b.type === 'text'))) asking = false
    }
    if (o.type === 'user' && blocks.some(b => b.type === 'tool_result')) asking = false
  }
  return asking
}

/**
 * 作業場所から、ログを置くフォルダの名前を推す（英数字以外を - にする）。
 * 外れても総当たりで探すので、近道に使うだけ
 */
export function projectDirOf(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-')
}
