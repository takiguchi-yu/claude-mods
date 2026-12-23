// 居眠りの鼻ちょうちん。眠っている間（asleep）はふくらんでしぼみ、起きると割れる（popped）。
// 眠っているかは crew.ts が決め、ここは状態の進め方と絵を持つ。
// 仕様は .scratch/emotes/spec.md の R14〜R17。顔ぶれも描画も Claude Code の API も知らない。

/** 割れたしぶきを見せるコマ数（0.4 秒） */
export const POP_FRAMES = 4
/** ふくらんでしぼむまでの、大きさの並び（1 つ 2 コマ。1.6 秒で 1 回） */
const BREATH = ['small', 'medium', 'medium', 'large', 'large', 'large', 'medium', 'small'] as const
const BREATH_EVERY = 2

/** `age` は眠ってからのコマ数、`left` は残りコマ数 */
export type Nap = { readonly kind: 'asleep'; readonly age: number } | { readonly kind: 'popped'; readonly left: number }

/** 1 コマ進む（S16〜S21）。`isDozing` は、このコマに眠っているか */
export function drowse(nap: Nap | null, isDozing: boolean): Nap | null {
  if (isDozing) return { kind: 'asleep', age: nap?.kind === 'asleep' ? nap.age + 1 : 0 }
  if (nap?.kind === 'asleep') return { kind: 'popped', left: POP_FRAMES }
  return nap !== null && nap.left > 1 ? { kind: 'popped', left: nap.left - 1 } : null
}

const BUBBLE = 0x86bff0
const SPLASH = 0xe8f4ff

/** 鼻ちょうちんの絵。右端の 2 ピクセルを x = 0・1 に置く */
const SHAPES: Readonly<Record<(typeof BREATH)[number], readonly (readonly [number, number])[]>> = {
  small: [[0, 4], [1, 4]],
  medium: [[0, 3], [1, 3], [0, 4], [1, 4]],
  large: [[-1, 2], [0, 2], [-2, 3], [1, 3], [-2, 4], [1, 4], [-1, 5], [0, 5]],
}

/** いちばんふくらんだときに、絵の左端の塗りから左へ張り出すピクセル数（マスへの寄せを含む） */
export const BUBBLE_REACH = 6

/** 体の後ろに描く鼻ちょうちんと、割れたしぶき（帯でのピクセル）。`left` は、このコマの絵の左端の塗りの位置 */
export function bubblePixels(nap: Nap, left: number): { x: number; y: number; color: number }[] {
  // 絵の塗りとの間を 1 ピクセル以上空け、マスの区切りにそろえる
  const at = left - 3 - ((((left - 3) % 2) + 2) % 2)
  if (nap.kind === 'asleep') {
    const size = BREATH[Math.floor(nap.age / BREATH_EVERY) % BREATH.length]!
    return SHAPES[size].map(([dx, y]) => ({ x: at + dx, y, color: BUBBLE }))
  }
  // しぶきは 2 ピクセル幅で、上・左上・左・左下へ飛ぶ
  const t = POP_FRAMES - nap.left
  const drops = [[0, 1 - t], [-2 - t, 2 - t], [-4 - t, 3], [-2 - t, 5]] as const
  return drops.flatMap(([dx, y]) => [0, 1].map(i => ({ x: at + dx + i, y, color: SPLASH })))
}
