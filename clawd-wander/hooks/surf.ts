// 本体の Clawd の波乗り（ひとり遊びの 1 つ。.scratch/play/spec.md）。いつ乗るかは play.ts と crew.ts、どう動くかは crew.ts が決め、
// ここは状態の進め方と、本体の見え方（向き・板に乗っているか・震え）と、板・水面・波・しぶきの絵を持つ。
//
// うねりが後ろから来て（rise）、板に乗って向かう側へ滑り（ride）、端に着くと波が砕けて、体を振って水を払う（crash）。
// 仕様は .scratch/surf/spec.md。顔ぶれも描画も Claude Code の API も知らない。

import type { Facing, Pose } from './mascots'
import type { Heading } from './parade'

/** 向かう側の奥行きがこれ以上あるときだけ始める（ピクセル。.scratch/play/spec.md の R2） */
export const MIN_RIDE = 30
/** 乗っている間に 1 コマで進むピクセル数（R2） */
export const SURF_PACE = 3
/** うねりが来るコマ数（1 秒）と、そのうち板に飛び乗るコマ（R17） */
export const RISE_FRAMES = 10
const BOARD_AT = 7
/** 波が砕けてから終わるまでのコマ数（1.6 秒）と、そのうち板から降りるコマ、水を払って震える範囲（R4・R19） */
export const CRASH_FRAMES = 16
const OFF_AT = 5
const SHAKE = { from: 9, to: 15 }
/** 乗ってから最初に回るまでのコマ数と、回る間隔（4 秒。R18） */
const SPIN_AT = 10
export const SPIN_EVERY = 40

/** `age` は、その段階に入ってからのコマ数 */
export type Surf = { readonly heading: Heading; readonly phase: 'rise' | 'ride' | 'crash'; readonly age: number }

/** うねりを起こす（R1） */
export const catchWave = (heading: Heading): Surf => ({ heading, phase: 'rise', age: 0 })

/** 波を砕けさせる（R3・R6・S5・S6） */
export const crash = (s: Surf): Surf => ({ ...s, phase: 'crash', age: 0 })

/** 1 コマ進める（S4・S8・S11・S12）。砕けきったら null */
export function surge(s: Surf): Surf | null {
  const age = s.age + 1
  if (s.phase === 'rise' && age >= RISE_FRAMES) return { ...s, phase: 'ride', age: 0 }
  if (s.phase === 'crash' && age >= CRASH_FRAMES) return null
  return { ...s, age }
}

/** 回っている間の、コマごとの体の見え方（R18）。`back` は後ろ姿 */
const SPIN = ['back', 'back', 'behind', 'behind', 'front', 'front'] as const

/** 回っているコマなら、何コマ目か。回っていなければ -1 */
function spinAt(s: Surf): number {
  const at = s.phase === 'ride' ? (s.age % SPIN_EVERY) - SPIN_AT : -1
  return at < SPIN.length ? at : -1
}

/** 本体の見え方（R9・R17〜R19）。`shake` は左右のずれ（ピクセル） */
export function surfLook(s: Surf): { facing: Facing; pose: Pose; onBoard: boolean; shake: number } {
  const behind = s.heading === 'right' ? ('left' as const) : ('right' as const)
  const riding = { facing: s.heading, pose: 'stand' as const, onBoard: true, shake: 0 }
  switch (s.phase) {
    case 'rise':
      return s.age >= BOARD_AT ? riding : { ...riding, facing: behind, onBoard: false }
    case 'ride': {
      const turn = SPIN[spinAt(s)]
      if (turn === undefined) return riding
      return turn === 'back' ? { ...riding, pose: 'back' } : { ...riding, facing: turn === 'behind' ? behind : 'front' }
    }
    case 'crash': {
      if (s.age < OFF_AT) return riding
      const isShaking = s.age >= SHAKE.from && s.age < SHAKE.to
      return { facing: s.age < SHAKE.from ? s.heading : 'front', pose: 'stand', onBoard: false, shake: isShaking ? (s.age % 2 === 0 ? 1 : -1) : 0 }
    }
  }
}

const BOARD = 0xf2c94c
const FOAM = 0xe8f4ff
const LIGHT = 0x86bff0
const WATER = 0x4a90d9
const DEEP = 0x2f6fb5
/** 水の色。マスの行（2 ピクセル）ごとに 1 色にそろえ、上ほど明るくする（R9） */
const tone = (y: number) => (y < 2 ? LIGHT : y < 4 ? WATER : DEEP)

/** 本体の絵の幅（板と反転の基準。mascots.ts の Clawd と同じ） */
const RIDER_WIDTH = 18

// 右へ進むときの波（本体の後ろ＝左）。左端を本体の左端から WAVE_AT ピクセル左に置く。
// `~` が波、`o` が泡、`.` が空き。本体の側（右）へ傾いて、頂上が本体の近くに来る（R9）
// 泡は 3 ピクセル。2 ピクセルだと、マスとの位置がずれたコマで泡のマスに空きが入り、青で描かれて消える
// R13: 波は SWELL_FRAMES コマごとに 4 つの形を順に回す。波頭が前へのめって崩れ、しぶきが本体の後ろへ飛んで落ちる。
// しぶき（波の右の `o`）は y = 0・1 の dx = -3〜1 だけに置く（波・本体と同じマスに入らない場所）
const WAVES = [
  ['.......ooo........', '......~~~~~~......', '....~~~~~~~~oo....', '..~~~~~~~~~~oo....', '~~~~~~~~~~~~~~....'],
  ['........ooo.......', '......~~~~~~~.....', '....~~~~~~~~~o....', '..~~~~~~~~~~~o....', '~~~~~~~~~~~~~~....'],
  ['..........oo....oo', '......~~~~~~ooo...', '....~~~~~~~~oo....', '..~~~~~~~~~~oo....', '~~~~~~~~~~~~~~....'],
  ['.............oo...', '......~~~~~oo...oo', '....~~~~~~~ooo....', '..~~~~~~~~~ooo....', '~~~~~~~~~~~~~~....'],
]
const WAVE_AT = -16
/** 波の高さ（ピクセル。水面を除く） */
const CREST = 5
/** 波の形を替えるコマ数（R13） */
export const SWELL_FRAMES = 2
// R14: 板の先と後ろを交互に 1 ピクセル上げて揺らす（形の番号ごと。null は平ら）。
// R15: 板の先の前にしぶきを上げる（形の番号ごとの dx, y。板・本体・水面と同じマスに入らない y = 1〜3）
const TIP: readonly ('nose' | 'tail' | null)[] = ['nose', null, 'tail', null]
const BOW: readonly (readonly [number, number][])[] = [
  [[21, 2], [22, 2]],
  [[20, 2], [21, 2], [22, 3], [23, 3]],
  [[21, 1], [22, 1], [24, 2], [25, 2]],
  [[23, 2], [24, 3], [25, 3]],
]
/** 波の後ろに残る航跡の長さ（ピクセル。R20） */
const WAKE = 40

/** 砕けたときに飛ぶ水滴。本体のどちら側か、端からの距離、横の速さ、上への速さ（1 コマあたりのピクセル。R19） */
const BURST = [
  { side: -1, from: 2, vx: 0.6, vy: 1.7 }, { side: -1, from: 4, vx: 1.2, vy: 1.4 }, { side: -1, from: 7, vx: 1.8, vy: 1.1 }, { side: -1, from: 3, vx: 2.4, vy: 1.6 },
  { side: 1, from: 2, vx: 0.6, vy: 1.7 }, { side: 1, from: 4, vx: 1.2, vy: 1.4 }, { side: 1, from: 7, vx: 1.8, vy: 1.1 }, { side: 1, from: 3, vx: 2.4, vy: 1.6 },
] as const
const GRAVITY = 0.22

type Pixel = { readonly x: number; readonly y: number; readonly color: number }

/** 偶数に切り下げる（負の数も） */
const even = (n: number) => n - (((n % 2) + 2) % 2)
/** マス（横 2 ピクセル）ごとに間引く順番（0〜7）。帯での位置で決め、進んでもちらつかないようにする */
const rank = (x: number) => (((Math.floor(x / 2) * 5) % 8) + 8) % 8
const keeps = (x: number, density: number) => (rank(x) + 0.5) / 8 < density

/**
 * 本体の後ろに描く、板・水面・波・しぶきのピクセル（帯での x, y と色。R9・R13〜R20）。`x` は本体の左端。
 * 左へ進むときは本体の幅で左右反転する。水面の間引きと水滴は、反転したあとの帯での位置でマスにそろえる
 */
export function surfPixels(s: Surf, x: number): Pixel[] {
  const flip = (dx: number) => x + (s.heading === 'right' ? dx : RIDER_WIDTH - 1 - dx)
  const pixels: Pixel[] = []
  const put = (dx: number, y: number, color: number) => pixels.push({ x: flip(dx), y, color })
  const shape = Math.floor(s.age / SWELL_FRAMES) % WAVES.length

  /** 波。`at` は左端、`height` は水面からの高さ（CREST なら全部見える。低いと、下から顔を出した形になる） */
  const wave = (at: number, height: number) =>
    WAVES[shape]!.forEach((row, i) => {
      const y = i + CREST - height
      if (y >= CREST) return
      ;[...row].forEach((c, j) => c !== '.' && put(at + j, y, c === 'o' ? FOAM : tone(y)))
    })
  /** 水面（最下行）。from〜to は切れ目なく、その後ろ WAKE ピクセルは遠いほどまばらに、泡をはさんで描く（R20） */
  const water = (from: number, to: number, density = 1) => {
    for (let dx = from; dx <= to; dx += 1) if (density === 1 || keeps(flip(dx), density)) put(dx, 5, DEEP)
    for (let dx = from - WAKE; dx < from; dx += 1) {
      const thin = ((dx - from + WAKE) / WAKE) * density
      if (keeps(flip(dx), thin)) put(dx, 5, rank(flip(dx)) === 0 ? FOAM : DEEP)
    }
  }
  const { onBoard } = surfLook(s)

  switch (s.phase) {
    case 'rise': {
      // R17: うねりが後ろから寄ってきて、せり上がる
      const near = (s.age + 1) / RISE_FRAMES
      const at = WAVE_AT - Math.round((1 - near) * 24)
      wave(at, Math.max(1, Math.round(CREST * near)))
      water(at, onBoard ? RIDER_WIDTH + 2 : at + 18 + Math.round(near * 18))
      break
    }
    case 'ride': {
      wave(WAVE_AT, CREST)
      for (const [dx, y] of BOW[shape]!) put(dx, y, FOAM)
      // R18: 回っている間は、板の先のしぶきを大きくする
      if (spinAt(s) >= 0) for (const [dx, y] of BOW[(shape + 2) % BOW.length]!) put(dx + 5, y - 1, FOAM)
      water(WAVE_AT, RIDER_WIDTH + 2)
      break
    }
    case 'crash': {
      // R19: 波が前へ崩れ、水滴が左右に飛び、水面が引く
      const height = CREST - Math.ceil(s.age * 1.5)
      if (height > 0) wave(WAVE_AT + s.age * 3, height)
      water(WAVE_AT, RIDER_WIDTH + 2, onBoard ? 1 : 1 - (s.age - OFF_AT + 1) / 7)
      // 板は、降りたあと前へ流れていく
      if (!onBoard && s.age < OFF_AT + 6) for (let i = 0; i < 12; i += 1) put(RIDER_WIDTH - 8 + (s.age - OFF_AT) * 4 + i, 5, BOARD)
      const drops = (t: number, speed: number, top: number, color: number, some: typeof BURST | readonly (typeof BURST)[number][]) => {
        for (const { side, from, vx, vy } of some) {
          const y = Math.round(top - vy * speed * t + GRAVITY * t * t)
          const dx = side < 0 ? -from - vx * t : RIDER_WIDTH - 1 + from + vx * t
          const cell = even(flip(Math.round(dx)))
          if (y < 5) pixels.push({ x: cell, y, color }, { x: cell + 1, y, color })
        }
      }
      drops(s.age, 1, 4, FOAM, BURST)
      // R19: 体を振ると、左右に細かく水が飛ぶ
      if (s.age >= SHAKE.from) drops(s.age - SHAKE.from, 0.4, 2, LIGHT, BURST.filter((_, i) => i % 2 === 0))
      break
    }
  }
  if (onBoard) {
    // 板: 脚の行（浮かせた後の 4 行目）に、本体の幅＋2。砕けた波に隠れないよう、最後に描く。R14: 先か後ろを 1 ピクセル上げる
    for (let dx = -1; dx <= RIDER_WIDTH; dx += 1) put(dx, 4, BOARD)
    if (TIP[shape] === 'nose') for (const dx of [RIDER_WIDTH, RIDER_WIDTH + 1]) put(dx, 3, BOARD)
    if (TIP[shape] === 'tail') put(-1, 3, BOARD)
  }
  return pixels
}
