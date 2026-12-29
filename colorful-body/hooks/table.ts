import { splitSpans } from './blocks'
import { linkify } from './links'
import type { LinkContext } from './links'

// A table drawn as glow draws it: header, a ─── rule, rows split by │, cells
// wrapped to column widths counted in terminal cells (wide characters = 2).
// Body rows are parted by a ─┼─ rule; that rule and the │ are drawn in the
// rule color (`rule`), the header rule in the text color.
export type Piece = { text: string; kind: 'text' | 'code'; bold: boolean; href?: string; rule?: boolean }
export type Line = Piece[]

export const cellWidth = (ch: string): number => {
  const c = ch.codePointAt(0) ?? 0
  if (c === 0 || (c >= 0x300 && c <= 0x36f) || c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f)) return 0
  const isWide =
    (c >= 0x1100 && c <= 0x115f) ||
    (c >= 0x2e80 && c <= 0xa4cf) ||
    (c >= 0xac00 && c <= 0xd7a3) ||
    (c >= 0xf900 && c <= 0xfaff) ||
    (c >= 0xfe30 && c <= 0xfe6f) ||
    (c >= 0xff00 && c <= 0xff60) ||
    (c >= 0xffe0 && c <= 0xffe6) ||
    (c >= 0x1f300 && c <= 0x1faff) ||
    (c >= 0x20000 && c <= 0x3fffd) ||
    c === 0x2705 || c === 0x274c
  return isWide ? 2 : 1
}

export const textWidth = (text: string): number => {
  let width = 0
  for (const ch of text) width += cellWidth(ch)
  return width
}

const lineWidth = (line: Line) => line.reduce((sum, piece) => sum + textWidth(piece.text), 0)

const piecesOf = (cell: string, ctx: LinkContext | undefined): Piece[] =>
  (ctx === undefined ? splitSpans(cell) : linkify(splitSpans(cell), ctx)).map(span => ({
    kind: span.kind,
    bold: span.bold,
    text: span.kind === 'code' ? ` ${span.text} ` : span.text,
    ...(span.href === undefined ? {} : { href: span.href }),
  }))

// Wide characters that may not open a line, nor (NO_END) close one: Japanese line-breaking rules (kinsoku).
const NO_START = '、。，．・：；？！）］｝」』】〉》〕ーァィゥェォッャュョヮヵヶぁぃぅぇぉっゃゅょゎ々ゝゞヽヾ'
const NO_END = '（［｛「『【〈《〔'
// Narrow ones count only right against a wide character; between narrow text, spaces alone decide.
const NO_START_NARROW = ')]},.:;!?…‥'
const NO_END_NARROW = '([{'

const canBreak = (before: string, after: string): boolean => {
  if (NO_START.includes(after) || NO_END.includes(before)) return false
  if (before === ' ' || after === ' ') return true
  // A combining mark or joiner stays with the character it modifies.
  if (cellWidth(after) === 0 || before === '\u200d') return false
  if (NO_START_NARROW.includes(after) || NO_END_NARROW.includes(before)) return false
  return cellWidth(before) === 2 || cellWidth(after) === 2
}

type Entry = { ch: string; piece: Piece }
const entriesWidth = (entries: Entry[]) => entries.reduce((sum, e) => sum + cellWidth(e.ch), 0)

// Splits an overfull row at its last break that leaves both parts within the
// width, dropping the space broken at; with no such break, before the last character.
const breakRow = (row: Entry[], width: number): [Entry[], Entry[]] => {
  for (let k = row.length - 1; k > 0; k--) {
    if (!canBreak(row[k - 1]?.ch ?? '', row[k]?.ch ?? '')) continue
    const head = row.slice(0, row[k - 1]?.ch === ' ' ? k - 1 : k)
    const rest = row.slice(row[k]?.ch === ' ' ? k + 1 : k)
    // Dropping the space can bring a mark to the line's edge.
    if (NO_START.includes(rest[0]?.ch ?? ' ') || NO_END.includes(head[head.length - 1]?.ch ?? ' ')) continue
    if (entriesWidth(head) > 0 && entriesWidth(rest) <= width) return [head, rest]
  }
  return [row.slice(0, -1), row.slice(-1)]
}

// Greedy wrap over characters.
const wrapCell = (cell: string, width: number, ctx: LinkContext | undefined): Line[] => {
  const rows: Entry[][] = []
  let row: Entry[] = []
  for (const piece of piecesOf(cell, ctx)) {
    for (const ch of piece.text) {
      row.push({ ch, piece })
      if (row.length > 1 && entriesWidth(row) > width) {
        const [head, rest] = breakRow(row, width)
        rows.push(head)
        row = rest
      }
    }
  }
  rows.push(row)

  return rows.map(r => {
    const line: Line = []
    for (const { ch, piece } of r) {
      const last = line[line.length - 1]
      if (last !== undefined && last.kind === piece.kind && last.bold === piece.bold && last.href === piece.href) last.text += ch
      else line.push({ kind: piece.kind, bold: piece.bold, text: ch, ...(piece.href === undefined ? {} : { href: piece.href }) })
    }
    return line
  })
}

const plain = (text: string): Piece => ({ text, kind: 'text', bold: false })

// ctx undefined: links off (no bare URL or path detection).
export const layoutTable = (rows: string[][], available: number, ctx?: LinkContext): Line[] => {
  const columns = Math.max(...rows.map(r => r.length))
  const natural = Array.from({ length: columns }, (_, c) =>
    Math.max(1, ...rows.map(r => lineWidth(piecesOf(r[c] ?? '', ctx)))),
  )
  const widths = [...natural]
  const free = available - 1 - 3 * (columns - 1)
  while (widths.reduce((a, b) => a + b, 0) > free) {
    const widest = widths.indexOf(Math.max(...widths))
    if ((widths[widest] ?? 0) <= 4) break
    widths[widest] = (widths[widest] ?? 0) - 1
  }

  const segments = widths.map((w, c) => '─'.repeat(w + (c === columns - 1 && columns > 1 ? 1 : 2)))
  // The header rule runs unbroken over the gray │; a ┼ there mixes the two colors.
  const headerRule = segments.join('─')
  const rule = segments.join('┼')
  const out: Line[] = []
  rows.forEach((row, rowIndex) => {
    const cells = widths.map((w, c) => wrapCell(row[c] ?? '', w, ctx))
    const height = Math.max(...cells.map(c => c.length))
    for (let l = 0; l < height; l++) {
      const line: Line = [plain(' ')]
      cells.forEach((cell, c) => {
        const part = cell[l] ?? []
        line.push(...part, plain(' '.repeat(Math.max(0, (widths[c] ?? 0) - lineWidth(part)))))
        if (c < columns - 1) line.push({ ...plain(' │ '), rule: true })
      })
      out.push(line)
    }
    if (rowIndex === 0) out.push([plain(headerRule)])
    else if (rowIndex < rows.length - 1) out.push([{ ...plain(rule), rule: true }])
  })
  return out
}
