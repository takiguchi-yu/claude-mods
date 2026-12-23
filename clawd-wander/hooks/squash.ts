// 会話の圧縮でぺしゃんこになる。重しが落ちてきてつぶれ（pressed）、終わるとぽよんと戻り（spring）、頭の上で星が回る（dizzy）。
// いつ押しつぶすかは register.ts と crew.ts が決め、ここは状態の進め方と、つぶれた絵・重し・土ぼこり・星の絵を持つ。
// 仕様は .scratch/squash/spec.md。顔ぶれも描画も Claude Code の API も知らない。

/** 重しが落ちてくるコマ数。このあいだは、まだつぶれていない（R8） */
export const FALL_FRAMES = 3
/** 落ちてくる間の、コマごとの重しの下端（y） */
const FALL_BOTTOMS = [0, 0, 1] as const
/** 土ぼこりが立つコマ数（つぶれてから。R9） */
export const DUST_FRAMES = 6
/** 戻るのにかけるコマ数と、そのコマごとの浮き（R3） */
const SPRING_LIFTS = [1, 1, 0, 1, 0] as const
export const SPRING_FRAMES = SPRING_LIFTS.length
/** 戻ったあと、頭の上で星が回るコマ数（1 秒。R10） */
export const DIZZY_FRAMES = 10

/** `age` は、いる間に押しつぶされていたコマ数。`left` は残りコマ数 */
export type Squash =
  | { readonly kind: 'pressed'; readonly age: number }
  | { readonly kind: 'spring'; readonly left: number }
  | { readonly kind: 'dizzy'; readonly left: number }

/** 押しつぶし始める（R1・S1・S9・S13）。もう押しつぶされていればそのまま（S5） */
export const press = (s: Squash | null): Squash => (s?.kind === 'pressed' ? s : { kind: 'pressed', age: 0 })

/** 圧縮が終わった（S6）。押しつぶされていれば戻り始め、それ以外はそのまま（S2・S10・S14） */
export const unpress = (s: Squash | null): Squash | null => (s?.kind === 'pressed' ? { kind: 'spring', left: SPRING_FRAMES } : s)

/**
 * 1 コマ進む（S3・S7・S11・S15）。星が回り終えたら null。
 * 押しつぶしのコマ数は、いる（`isHere`）間だけ数える。`/compact` は本体が現れる前に始まるので、現れきってから重しを落とすため（R8）
 */
export function settle(s: Squash | null, isHere: boolean): Squash | null {
  switch (s?.kind) {
    case 'pressed':
      return isHere ? { kind: 'pressed', age: s.age + 1 } : s
    case 'spring':
      return s.left > 1 ? { kind: 'spring', left: s.left - 1 } : { kind: 'dizzy', left: DIZZY_FRAMES }
    case 'dizzy':
      return s.left > 1 ? { kind: 'dizzy', left: s.left - 1 } : null
    default:
      return null
  }
}

/** つぶれた絵で描くか（重しが落ちきっている） */
export const isFlat = (s: Squash | null): boolean => s?.kind === 'pressed' && s.age >= FALL_FRAMES

/** 戻っている間の浮き（R3）。それ以外は 0 */
export const liftOf = (s: Squash | null): number => (s?.kind === 'spring' ? SPRING_LIFTS[SPRING_FRAMES - s.left]! : 0)

/**
 * つぶれた絵（R2）。高さ 6 の絵の 2 行ずつを OR でまとめて下 3 行に置き、左右に 1 ピクセルずつ広げる（幅は元 + 2）。
 * 描くときは x を 1 ピクセル左にずらす
 */
export function flatten(bitmap: readonly (readonly boolean[])[]): boolean[][] {
  const width = bitmap[0]!.length
  const merged = [0, 2, 4].map(r => bitmap[r]!.map((on, x) => on || bitmap[r + 1]![x]!))
  const widen = (row: boolean[]) => Array.from({ length: width + 2 }, (_, x) => Boolean(row[x - 2] || row[x - 1] || row[x]))
  const blank = () => Array.from({ length: width + 2 }, () => false)
  return [blank(), blank(), blank(), ...merged.map(widen)]
}

const IRON = 0x8a93a3
const HANDLE = 0x5a6270
const DUST = 0x9a948a
const STAR = 0xf2c94c

type Pixel = { readonly x: number; readonly y: number; readonly color: number }

/** 偶数に切り下げる（負の数も） */
const even = (n: number) => n - (((n % 2) + 2) % 2)
const dash = (x: number, y: number, color: number): Pixel[] => [0, 1].map(i => ({ x: x + i, y, color }))

/** 重しの下端の y（R8）。描かないコマは null */
function weightBottom(s: Squash): number | null {
  if (s.kind === 'pressed') return FALL_BOTTOMS[s.age] ?? 2
  // 戻り始めの 2 コマで、上へ持ち上がって消える
  return s.kind === 'spring' && s.left > SPRING_FRAMES - 2 ? s.left - (SPRING_FRAMES - 1) : null
}

/**
 * 重し（帯でのピクセル。R8）。落ちてくる間と抜けていく間は体の手前に描く。`x` は持ち主の左端、`width` は絵の幅。幅は持ち主の 3 分の 2 で、真ん中に載せる。
 * 取っ手と胴の色が 1 マスで混ざらないよう、マスの区切りにそろえる
 */
export function weightPixels(s: Squash, x: number, width: number): Pixel[] {
  const bottom = weightBottom(s)
  if (bottom === null) return []
  const size = 2 * Math.floor(width / 3)
  const left = even(x + Math.floor((width - size) / 2))
  const handle = size >= 8 ? 4 : 2
  const row = (from: number, length: number, y: number, color: number) => Array.from({ length }, (_, i) => ({ x: left + from + i, y, color }))
  return [
    ...row((size - handle) / 2, handle, bottom - 2, HANDLE),
    ...row(1, size - 2, bottom - 1, IRON),
    ...row(0, size, bottom, IRON),
  ]
}

/**
 * 体の後ろに描く土ぼこりと星（帯でのピクセル。R9・R10）。`bitmap` はこのコマの絵で、`x` はその左端。
 * 土ぼこりは、つぶれた直後に足元の左右へ散る。星は頭（上の 2 行の塗り）のまわりを回り、頭の上に空きが無い絵では、頭に重なる間は隠れる
 */
export function stirPixels(s: Squash, x: number, bitmap: readonly (readonly boolean[])[]): Pixel[] {
  const edges = (rows: readonly (readonly boolean[])[]) => {
    const lit = rows.flatMap(r => r.flatMap((on, i) => (on ? [i] : [])))
    return [x + Math.min(...lit), x + Math.max(...lit)] as const
  }
  if (isFlat(s) && s.kind === 'pressed') {
    const t = s.age - FALL_FRAMES
    if (t >= DUST_FRAMES) return []
    const [left, right] = edges(bitmap)
    return [0, 1].flatMap(k => {
      const y = 5 - ((t + k) % 2)
      return [...dash(even(right + 3 + t + k * 4), y, DUST), ...dash(even(left - 3 - t - k * 4), y, DUST)]
    })
  }
  if (s.kind === 'dizzy') {
    const [left, right] = edges(bitmap.slice(0, 2))
    const roomy = !bitmap[0]!.some(Boolean)
    const turn = ((DIZZY_FRAMES - s.left) / 8) * 2 * Math.PI
    return [0, Math.PI].flatMap(phase => {
      const at = even(Math.round((left + right) / 2 + Math.cos(turn + phase) * ((right - left) / 2 + 3)))
      const over = at + 1 >= left - 1 && at <= right + 1
      return over && !roomy ? [] : dash(at, 0, STAR)
    })
  }
  return []
}
