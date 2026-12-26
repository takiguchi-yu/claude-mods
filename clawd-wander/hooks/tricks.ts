// /clawd <演目> で、波乗り・蝶々・飾り・紙吹雪・驚き・居眠り・ぺしゃんこ・道具の動き・タスクが終わった喜びを、偶然を待たずにその場で演じさせる。
// 「出番」は 待つ → 演じる → お辞儀 の 3 つの状態で、タイマーの 1 コマごとに perform で進める。
// 演目ごとの始め方・続いている間・HOLD 後の後始末は ACTS（デシジョンテーブル T1）が持つ。
// 出番の間は作業中でなくても本体を出す（それを決めるのは register.ts）。
// 仕様は .scratch/tricks/spec.md。描画も Claude Code の API も知らない。

import {
  beginPlay,
  canDress,
  canFlourish,
  canPlay,
  celebrate,
  type Crew,
  DEFAULT_TIMING,
  dress,
  flourish,
  FLOURISH_FRAMES,
  MAIN,
  type Member,
  nap,
  poke,
  rejoice,
  squeeze,
  type Timing,
  unsqueeze,
} from './crew'
import { MASCOTS } from './mascots'
import type { OutfitId } from './outfits'
import { playable } from './play'
import type { PropId } from './props'

export const TRICKS = [
  'surf', 'butterfly', 'crown', 'shades', 'headphones', 'bird', 'confetti', 'startle', 'doze', 'squash',
  'hammer', 'magnifier', 'pencil', 'flag', 'hourglass', 'flask', 'cheer',
] as const
export type TrickId = (typeof TRICKS)[number]

/** 始められるまで待つコマ数（R1・R6。10 秒） */
export const WAIT_FRAMES = 100
/** 演じ始めてから後始末（起こす・戻す）をするまでのコマ数（T1。2 秒） */
export const HOLD_FRAMES = 20
/** 演目が終わってから出番を終えるまでのコマ数（R5。1 秒） */
export const BOW_FRAMES = 10
/** 演じ始めてからこのコマ数たっても終わらなければ、お辞儀に移る（R11。60 秒） */
export const PERFORM_CAP = 600

/** 出番（状態遷移表の S2〜S4）。出番なし（S1）は null で表す */
export type Show =
  | { readonly trick: TrickId; readonly phase: 'waiting'; readonly left: number }
  | { readonly trick: TrickId; readonly phase: 'performing'; readonly age: number }
  | { readonly trick: TrickId; readonly phase: 'bowing'; readonly left: number }

/** 1 つの演目の始め方と終わり方（T1） */
type Act = {
  readonly ready: (crew: Crew, canvas: number, timing: Timing) => boolean
  readonly start: (crew: Crew, canvas: number, random: () => number, timing: Timing) => Crew
  readonly running: (main: Member, timing: Timing) => boolean
  /** HOLD_FRAMES たったら（その前に替えるときも）する後始末。無ければ null */
  readonly finish: ((crew: Crew) => Crew) | null
}

const isHere = (crew: Crew) => crew[0]?.presence.kind === 'here'

const play = (kind: 'surf' | 'butterfly'): Act => ({
  ready: (crew, canvas, timing) => canPlay(crew, canvas, timing).includes(kind),
  start: (crew, canvas, random) => beginPlay(crew, kind, canvas, random),
  running: main => main.play !== null,
  finish: null,
})

const outfit = (to: OutfitId): Act => ({
  ready: (crew, _canvas, timing) => canDress(crew, timing),
  start: (crew, _canvas, random) => dress(crew, to, random),
  running: main => main.outfit !== null || main.outfitSwap !== null,
  finish: null,
})

const tool = (kind: PropId): Act => ({
  ready: (crew, _canvas, timing) => canFlourish(crew, kind, timing),
  start: (crew, _canvas, _random, timing) => flourish(crew, kind, timing),
  running: main => main.prop?.kind === kind && main.prop.held < FLOURISH_FRAMES,
  finish: null,
})

const ACTS: Readonly<Record<TrickId, Act>> = {
  surf: play('surf'),
  butterfly: play('butterfly'),
  crown: outfit('crown'),
  shades: outfit('shades'),
  headphones: outfit('headphones'),
  bird: outfit('bird'),
  confetti: { ready: isHere, start: crew => celebrate(crew, MAIN), running: main => main.cheer > 0, finish: null },
  startle: { ready: isHere, start: crew => poke(crew, MAIN, true), running: main => main.startle > 0, finish: null },
  doze: {
    ready: isHere,
    start: (crew, _canvas, _random, timing) => nap(crew, MAIN, timing),
    running: (main, timing) => main.idle >= timing.dozeFrames,
    finish: crew => poke(crew, MAIN, false),
  },
  squash: {
    ready: crew => isHere(crew) && crew[0]!.squash === null,
    start: crew => squeeze(crew, MAIN),
    running: main => main.squash !== null,
    finish: crew => unsqueeze(crew, MAIN),
  },
  hammer: tool('hammer'),
  magnifier: tool('magnifier'),
  pencil: tool('pencil'),
  flag: tool('flag'),
  hourglass: tool('hourglass'),
  flask: tool('flask'),
  cheer: { ready: isHere, start: crew => rejoice(crew, null), running: main => main.cheer > 0, finish: null },
}

/** `/clawd` の引数から演目を決める（R2・R3）。空なら乱数で 1 つ選び、知らない名前なら null */
export function parseTrick(args: string, random: () => number): TrickId | null {
  const name = args.trim().toLowerCase()
  if (name === '') return TRICKS[Math.min(TRICKS.length - 1, Math.floor(random() * TRICKS.length))]!
  return TRICKS.find(trick => trick === name) ?? null
}

/** 演目 `trick` の出番を始める（R1・R7・R8）。いまの演目の後始末をしてから、本体を起こし、待ち始める */
export function cue(crew: Crew, show: Show | null, trick: TrickId): { crew: Crew; show: Show } {
  return { crew: poke(cutShort(crew, show), MAIN, false), show: { trick, phase: 'waiting', left: WAIT_FRAMES } }
}

/** 出番を途中でやめるときの後始末（T1 の「後始末」）。演じていて HOLD 後をまだしていなければ、それを済ませる */
export function cutShort(crew: Crew, show: Show | null): Crew {
  const finish = show?.phase === 'performing' && show.age < HOLD_FRAMES ? ACTS[show.trick].finish : null
  return finish === null ? crew : finish(crew)
}

/**
 * 出番を 1 コマ進める（状態遷移表）。`canvas` は帯の幅（ピクセル）。
 * 待っても始められずにやめたときだけ、`excuse` に理由の文を入れる（R6）
 */
export function perform(
  crew: Crew,
  show: Show | null,
  canvas: number,
  random: () => number,
  timing: Timing = DEFAULT_TIMING,
): { crew: Crew; show: Show | null; excuse?: string } {
  if (show === null) return { crew, show }
  const { trick } = show
  const act = ACTS[trick]
  switch (show.phase) {
    case 'waiting':
      if (act.ready(crew, canvas, timing)) return { crew: act.start(crew, canvas, random, timing), show: { trick, phase: 'performing', age: 0 } }
      if (show.left > 1) return { crew, show: { ...show, left: show.left - 1 } }
      return { crew, show: null, excuse: excuse(crew, trick, canvas) }
    case 'performing': {
      const age = show.age + 1
      const held = act.finish !== null && age === HOLD_FRAMES ? act.finish(crew) : crew
      const main = held[0]
      if (main === undefined || !act.running(main, timing) || age >= PERFORM_CAP) {
        return { crew: held, show: { trick, phase: 'bowing', left: BOW_FRAMES } }
      }
      return { crew: held, show: { trick, phase: 'performing', age } }
    }
    case 'bowing':
      return { crew, show: show.left > 1 ? { ...show, left: show.left - 1 } : null }
  }
}

/** 始められなかった理由（R6）。仲間がいる・帯が狭い・手が離せない、の順に判定する */
function excuse(crew: Crew, trick: TrickId, canvas: number): string {
  const main = crew[0]
  if (main !== undefined && (trick === 'surf' || trick === 'butterfly')) {
    if (crew.length > 1) return `/clawd ${trick}: 仲間がいる間はできません`
    const room = Math.max(0, canvas - MASCOTS[main.mascot].width)
    if (!playable(main.wanderer.x, room).includes(trick)) return `/clawd ${trick}: 帯が狭くてできません`
  }
  return `/clawd ${trick}: Clawd の手が離せず、始められませんでした`
}
