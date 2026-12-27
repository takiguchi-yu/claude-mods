// `/work <名前> [gold]` の解釈（R247・R248）。何を演じるかだけを決め、出来事の記録は layer.ts がする。
import type { FxKind } from '../../types'
import { LEVEL } from './fx'

/** 演じさせられるアクション。ファイルやほかのノードが相手のもの（read・write など）は、相手がいないと絵にならないので入れない */
export const SHOWS = ['test', 'commit', 'push', 'build', 'browse', 'ask', 'plan', 'turn', 'task', 'done', 'spawn', 'think'] as const satisfies readonly FxKind[]
export type Show = { kind: (typeof SHOWS)[number]; isRare: boolean }

/** 引数の無い /work は null（開閉）、読めない引数は 'unknown' */
export function parseShow(args: string): Show | null | 'unknown' {
  const [name, tail, ...more] = args.trim().toLowerCase().split(/\s+/)
  if (name === undefined || name === '') return null
  const kind = SHOWS.find(k => k === name)
  if (kind === undefined || more.length > 0 || (tail !== undefined && (tail !== 'gold' || LEVEL[kind] !== 'large'))) return 'unknown'
  return { kind, isRare: tail === 'gold' }
}

export const SHOW_HELP = `使い方: /work [名前] [gold]\n名前: ${SHOWS.join(', ')}\ngold を付けられるもの: ${SHOWS.filter(k => LEVEL[k] === 'large').join(', ')}`
