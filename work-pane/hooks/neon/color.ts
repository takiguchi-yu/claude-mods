// ネオンの色（R167・R172・R196）: 演出の層だけが使う固定の色と、進み具合の色・濃淡の計算。
// 虹色と光の濃淡はテーマの色名では作れないので、値で持つ。

export type Rgb = readonly [number, number, number]

/** 図の下地。空いたマスもこの色にし、テーマが明るくてもネオンの色が読めるようにする */
export const NIGHT = '#0d0a1c'
export const NIGHT_RGB: Rgb = [13, 10, 28]

export const INK = {
  cyan: [40, 240, 255],
  pink: [255, 45, 170],
  yellow: [255, 225, 60],
  orange: [255, 130, 30],
  green: [80, 255, 150],
  red: [255, 40, 60],
  violet: [165, 90, 255],
  white: [255, 255, 255],
  sub: [130, 132, 162],
  /** 終わったもの・止まったものの紫（R172） */
  ash: [86, 78, 112],
  /** 方眼とバーの下地 */
  grid: [34, 24, 74],
} as const satisfies Record<string, Rgb>

export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

/** 色相・彩度・明るさ（0〜1）から色を作る。色相は 1 で 1 周する */
export function hsv(h: number, s: number, v: number): Rgb {
  const turn = (((h % 1) + 1) % 1) * 6
  const f = (n: number) => {
    const k = (n + turn) % 6
    return 255 * v * (1 - s * clamp(Math.min(k, 4 - k), 0, 1))
  }
  return [f(5), f(3), f(1)]
}

export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
export const dim = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k]

const step = (v: number): number => (v <= 0 ? 0 : v >= 255 ? 15 : Math.round(v / 17))

/** 16 段に丸めた 0xRRGGBB。近い色が同じ値になり、同じ色の続くマスをまとめられる（R183）。Raster が 1 度に出せる色の組（1024）も超えにくい */
export const packOf = (c: Rgb): number => ((step(c[0]) << 16) | (step(c[1]) << 8) | step(c[2])) * 17

const hexes = new Map<number, string>()
/** 0xRRGGBB の #rrggbb。mod の中では文字列を作るのが遅いので覚えておく */
export function hexFrom(packed: number): string {
  let hex = hexes.get(packed)
  if (hex === undefined) hexes.set(packed, (hex = `#${packed.toString(16).padStart(6, '0')}`))
  return hex
}

/** 16 段に丸めた #rrggbb */
export const hexOf = (c: Rgb): string => hexFrom(packOf(c))

/** 金色に塗り替える（R245）。明るさの差は広げる。狭い幅に寄せると、縁や窓が消えて別の物に見える */
export function gold(c: Rgb): Rgb {
  const k = clamp(((c[0] * 0.35 + c[1] * 0.45 + c[2] * 0.2) / 255 - 0.12) / 0.7, 0, 1)
  return k < 0.55 ? mix([80, 40, 0], [255, 180, 20], (k / 0.55) ** 1.6) : mix([255, 180, 20], [255, 252, 225], (k - 0.55) / 0.45)
}

/** 進み具合の色の起点の色相（青） */
const BLUE = 0.58

/**
 * 枠とバーの色（R196）。share は部品の端から端までの位置（0〜1）、progress はタスクの進み具合（0〜1）。
 * 0 なら淡い青 1 色で、進むほど端から端までの色相の幅が広がって濃くなり、1 で虹色を 1 周する
 */
export const tint = (share: number, progress: number, v = 1): Rgb => hsv(BLUE + progress * share, 0.45 + 0.4 * progress, v)

/** 同じ組にはいつも同じ値を返す 0〜1 の乱数。コマごとに粒の飛ぶ向きが変わらないようにする */
export function hash(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
  return s - Math.floor(s)
}
