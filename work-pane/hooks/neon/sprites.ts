// ドット絵（R167・R173・R175・R178・R179）。1 文字が 1 ドットで、上下 2 ドットを ▀ の文字色と背景色で 1 マスにする。
import type { SceneKind } from '../scene'
import type { Canvas } from './canvas'
import { clawdArt } from './clawd'
import { hash, INK, mix } from './color'
import type { Rgb } from './color'

export type SpriteKind = Exclude<SceneKind, 'file'>

/** Clawd の体（clawd-wander の ORANGE と同じ色）と、目と口の穴、黒焦げのときの目（R201・R208） */
const CLAWD: Rgb = [217, 119, 87]
export const CLAWD_EYE: Rgb = [17, 17, 34]
export const CHAR_EYE: Rgb = [255, 255, 255]

const PALETTE: Readonly<Record<string, Rgb>> = {
  Y: [255, 214, 50],
  B: CLAWD,
  D: [120, 58, 40],
  E: CLAWD_EYE,
  R: [255, 50, 90],
  C: [40, 240, 255],
  M: [255, 60, 200],
  V: [170, 90, 255],
  W: [255, 255, 255],
  G: [80, 255, 150],
}

/** 絵は 2 コマずつ。main は Clawd、agent はインベーダー、session は円盤 */
const SPRITES: Readonly<Record<SpriteKind, readonly [readonly string[], readonly string[]]>> = {
  main: [clawdArt({ eyes: 'front', isMouthOpen: false, feet: 'left' }), clawdArt({ eyes: 'front', isMouthOpen: false, feet: 'right' })],
  agent: [
    ['..M.....M..', '...M...M...', '..MMMMMMM..', '.MMWMMMWMM.', 'MMMMMMMMMMM', 'M.VVVVVVV.M', 'M.V.....V.M', '...VV.VV...'],
    ['..M.....M..', 'M..M...M..M', 'M.MMMMMMM.M', 'MMMWMMMWMMM', 'MMMMMMMMMMM', '.VVVVVVVVV.', '..V.....V..', '.V.......V.'],
  ],
  session: [
    ['....WWW....', '...CWWWC...', '..CCCCCCC..', 'GGGGGGGGGGG', 'GYGGRGGYGGR', '.GGGGGGGGG.', '...C.C.C...', '..C..C..C..'],
    ['....WWW....', '...CWWWC...', '..CCCCCCC..', 'GGGGGGGGGGG', 'GRGGYGGRGGY', '.GGGGGGGGG.', '....C.C....', '...C.C.C...'],
  ],
}

/** 絵の行数（マス）。どの種類も同じ */
export const SPRITE_ROWS = 4
export const spriteColumns = (kind: SpriteKind): number => SPRITES[kind][0][0]!.length

/** ドット絵が入らないときの 1 文字の印（R168） */
export const GLYPHS: Readonly<Record<SpriteKind, string>> = { main: '◈', session: '◉', agent: '▲' }
/** 種類の色。1 文字の印と凡例に使う */
export const KIND_INK: Readonly<Record<SceneKind, Rgb>> = { main: CLAWD, session: INK.green, agent: [255, 60, 200], file: INK.cyan }

/**
 * 絵の見せ方。tone は 1 ドットの色を塗り替える関数（返事待ち・失敗・止まったもの。R172）、hop は弾んで上がるドット数、
 * white は白く光る強さ（0〜1）、gathered は点が集まった割合（0〜1。R179）、jolt は行ごとのずれの種（失敗の間だけ。R178）、
 * art は 2 コマの代わりに描く絵（main のアクション。R204）、dx は横にずらす桁数
 */
export type SpriteLook = { frame: 0 | 1; tone: (c: Rgb) => Rgb; hop: number; white: number; gathered: number; jolt: number | null; art?: readonly string[]; dx?: number }

/** 絵を、中心が（cx, cy）のマスに来るように描く。上端が面の外に出る分は浮かせない（R232） */
export function drawSprite(canvas: Canvas, kind: SpriteKind, cx: number, cy: number, look: SpriteLook): void {
  const art = look.art ?? SPRITES[kind][look.frame]
  const left = cx + (look.dx ?? 0) - Math.floor(art[0]!.length / 2)
  const rest = cy * 2 - art.length / 2
  const top = rest - Math.min(look.hop, Math.max(0, rest))
  const dots = new Map<string, Rgb>()
  art.forEach((line, j) => {
    const slip = look.jolt === null ? 0 : Math.round((hash(j, look.jolt) - 0.5) * 5)
    ;[...line].forEach((ch, i) => {
      const ink = PALETTE[ch]
      if (ink === undefined || hash(i + 3, j + 7) > look.gathered) return
      dots.set(`${left + i + slip},${top + j}`, mix(look.tone(ink), INK.white, look.white))
    })
  })
  for (const key of dots.keys()) {
    const [x, y] = key.split(',').map(Number) as [number, number]
    const row = Math.floor(y / 2)
    const upper = dots.get(`${x},${row * 2}`)
    const lower = dots.get(`${x},${row * 2 + 1}`)
    if (upper !== undefined && lower !== undefined) canvas.put(x, row, '▀', upper, lower)
    else if (upper !== undefined) canvas.put(x, row, '▀', upper)
    else if (lower !== undefined) canvas.put(x, row, '▄', lower)
  }
}
