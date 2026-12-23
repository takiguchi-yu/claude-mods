// 蝶々を追いかける（ひとり遊びの 1 つ）。蝶々がひらひら飛び、帯の端で折り返し、選んだ長さ（10〜20 秒）がたつと
// 本体の頭に止まり、少し休んでから上へ飛び去り、本体が見送る。
// 本体をどう動かすかは crew.ts が決め、ここは蝶々の状態の進め方と絵を持つ。
// 仕様は .scratch/butterfly/spec.md。顔ぶれも描画も Claude Code の API も知らない。

import type { Heading } from './parade'

/** 向かう側の奥行きがこれ以上あるときだけ始める（ピクセル。.scratch/play/spec.md の R2） */
export const MIN_CHASE = 60
/** 蝶々が 1 コマで進むピクセル数（R2）と、本体の前の端から空ける距離（R1・R3） */
export const FLY_PACE = 2
export const GAP = 12
/** 飛んでいられるコマ数の範囲（10〜20 秒。始めるときに選ぶ。R1・R4）と、飛び去ったあと見送るコマ数（R5） */
export const CHASE_MIN = 100
export const CHASE_MAX = 200
export const WATCH_FRAMES = 10
/** 頭へ降りるコマ数（R10）と、頭に止まっているコマ数（2 秒。R11） */
export const LAND_FRAMES = 8
export const PERCH_FRAMES = 20
/** 頭から飛び立って、本体の前をひと舞いするコマ数と、その 1 コマに進むピクセル数（R12） */
export const TAKEOFF_FRAMES = 6
const TAKEOFF_PACE = 4
/** 蝶々の幅と高さ（ピクセル。R2） */
export const WIDTH = 6
const HEIGHT = 4
/** 頭の上を通るときの y。上半分を帯の外に出して、本体の顔を隠さない（R10・R12） */
const SKIM = -2
/** 止まる位置までがこれより近ければ、本体の真上にいる（ピクセル。本体の幅 18 と蝶々の幅の半分ずつ） */
const OVERHEAD = 12
const WING = 0xf08fa8
const BODY = 0xf2c94c

/** x・y は蝶々の左上（帯でのピクセル）。t は飛び始めてからのコマ数。limit は飛んでいられるコマ数。left は降りる・止まる・飛び立つ・見送る、の残りコマ */
export type Butterfly = {
  readonly heading: Heading
  readonly x: number
  readonly y: number
  readonly t: number
  readonly limit: number
  readonly phase: 'fly' | 'land' | 'perch' | 'away' | 'watch'
  readonly left: number
}

/**
 * 蝶々を出す（R1）。`front` は本体の向かう側の端（右なら絵の右端の次、左なら左端）のピクセル。
 * 飛んでいられる長さを `random` で CHASE_MIN〜CHASE_MAX から選ぶ
 */
export const launch = (front: number, heading: Heading, random: () => number): Butterfly => ({
  heading,
  x: heading === 'right' ? front + GAP : front - GAP - WIDTH,
  y: 0,
  t: 0,
  limit: CHASE_MIN + Math.floor(random() * (CHASE_MAX - CHASE_MIN + 1)),
  phase: 'fly',
  left: 0,
})

/** 飛び去らせる（R4・R6・S2・S3・S9・S12）。頭に止まっていれば飛び立つところから。もう飛び去っている・見送っているならそのまま（S5・S7） */
export function scare(b: Butterfly): Butterfly {
  switch (b.phase) {
    case 'fly':
    case 'land':
      return { ...b, phase: 'away', left: 0 }
    case 'perch':
      return { ...b, y: SKIM, phase: 'away', left: TAKEOFF_FRAMES }
    case 'away':
    case 'watch':
      return b
  }
}

/** 偶数に切り下げる（負の数も） */
const even = (n: number) => n - (((n % 2) + 2) % 2)

/**
 * 1 コマ進める（状態遷移表）。`width` は帯の幅（ピクセル）。帯の端では折り返す（R9）。
 * `head` は、頭に止まるときの蝶々の左端の位置。止まれない（飾りを付けている）なら null で、そのまま飛び去る（R13）。見送り終えたら null
 */
export function flutter(b: Butterfly, width: number, head: number | null): Butterfly | null {
  const t = b.t + 1
  const forward = b.heading === 'right' ? 1 : -1
  switch (b.phase) {
    case 'fly': {
      if (t >= b.limit) return head === null ? { ...b, t, phase: 'away', left: 0 } : { ...b, t, phase: 'land', left: LAND_FRAMES }
      const y = Math.floor(t / 4) % 2 === 0 ? 0 : 2
      const x = b.x + forward * FLY_PACE
      // R9: 次で端を越えるなら、その場で折り返す
      if (x < 0 || x > width - WIDTH) return { ...b, t, y, heading: b.heading === 'right' ? 'left' : 'right' }
      return { ...b, x, t, y }
    }
    case 'land': {
      if (head === null) return { ...scare(b), t }
      // R10: 残りのコマで頭の上に着くように寄っていき、本体の真上では上半分を帯の外に出す
      if (b.left <= 1) return { ...b, t, x: head, y: 0, phase: 'perch', left: PERCH_FRAMES }
      const x = b.x + Math.round((head - b.x) / b.left)
      return { ...b, t, x, y: Math.abs(x - head) < OVERHEAD ? SKIM : 0, left: b.left - 1 }
    }
    case 'perch':
      if (b.left > 1) return { ...b, t, left: b.left - 1 }
      // R12: 帯の広いほうへ飛び立つ
      return { ...scare(b), t, heading: b.x + WIDTH / 2 <= width / 2 ? 'right' : 'left' }
    case 'away': {
      if (b.left > 0) {
        // R12: 頭のすぐ上を離れ、本体の前に出たら最上段へ降りてひと舞いする
        return { ...b, t, x: b.x + forward * TAKEOFF_PACE, y: b.left > TAKEOFF_FRAMES / 2 ? SKIM : 0, left: b.left - 1 }
      }
      // R4: 前へ 2 ピクセル進みながら 1 マス昇る（斜め上へ飛び去る）。絵がすべて帯の上に出たら見送りへ
      const y = b.y - 2
      return y > -HEIGHT ? { ...b, t, x: b.x + forward * FLY_PACE, y } : { ...b, t, phase: 'watch', left: WATCH_FRAMES }
    }
    case 'watch':
      return b.left > 1 ? { ...b, t, left: b.left - 1 } : null
  }
}

// 羽の形。1 マス（2×2）に 1 色だけを置き、どの位置でも羽と胴の色が混ざらないようにする。`p` が羽、`y` が胴
const OPEN = ['pp..pp', 'ppyypp', 'ppyypp', '.p..p.']
const CLOSED = ['.p..p.', '.pyyp.', '.pyyp.', '......']
// 頭に止まっているときは、頭の上の 1 行に描く
const PERCH_OPEN = ['ppyypp']
const PERCH_CLOSED = ['..yy..']

/**
 * 蝶々のピクセル（R2・R8・R11）。帯での x・y と色。左上をマスの区切り（偶数）にそろえる。
 * 飛んでいる間は 2 コマごと、頭に止まっている間は 4 コマごとに羽を開閉する。見送っている間は空
 */
export function butterflyPixels(b: Butterfly): { x: number; y: number; color: number }[] {
  if (b.phase === 'watch') return []
  const x = even(b.x)
  const y = even(b.y)
  const art = b.phase === 'perch' ? (Math.floor(b.left / 4) % 2 === 0 ? PERCH_CLOSED : PERCH_OPEN) : Math.floor(b.t / 2) % 2 === 0 ? OPEN : CLOSED
  return art.flatMap((row, dy) => [...row].flatMap((c, dx) => (c === '.' ? [] : [{ x: x + dx, y: y + dy, color: c === 'p' ? WING : BODY }])))
}
