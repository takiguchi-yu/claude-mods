// Raster に渡すマスの列（R184・R278）。1 マスは [文字, 文字色, 背景色] の 3 つ組。グラフと会話の余白の背景の両方がここを使う。
export const SPACE = 0x20

/** 点字の点。1 マスを横 2・縦 4 に分ける */
export const BIT: readonly (readonly number[])[] = [
  [0x01, 0x02, 0x04, 0x40],
  [0x08, 0x10, 0x20, 0x80],
]

/** 埋めた列の写し元。mod の中では 1 マスずつ埋めるのが遅い（背景の 2.3 万マスで約 1.9 ms）ので、色ごとに最後の大きさを覚えて写す */
const blanks = new Map<string, Uint32Array>()

/** 同じ見た目のマスで埋めた列 */
export function filled(count: number, fg: number, bg: number): Uint32Array {
  const key = `${fg}:${bg}`
  let blank = blanks.get(key)
  if (blank?.length !== count * 3) blanks.set(key, (blank = fill(count, fg, bg)))
  return blank.slice()
}

function fill(count: number, fg: number, bg: number): Uint32Array {
  const words = new Uint32Array(count * 3)
  for (let i = 0; i < words.length; i += 3) {
    words[i] = SPACE
    words[i + 1] = fg
    words[i + 2] = bg
  }
  return words
}

/** Raster の cells（base64）にする */
export function encode(words: Uint32Array): string {
  // toBase64 は実行環境にあるが、型の版が古くて載っていない
  return (new Uint8Array(words.buffer) as unknown as { toBase64: () => string }).toBase64()
}
