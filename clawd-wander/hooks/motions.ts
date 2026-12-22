// 道具の絵。持っている間ずっと繰り返す、道具ごとの動きのコマ（ハンマーは打つ、虫めがねは探す、旗ははためく、砂時計は返る、鉛筆は書く、フラスコは泡立つ）。
// 火花・光・線・泡も同じ絵に描き込む。どのコマを見せるかは props.ts の Grip が決め、ここは絵と周期だけを持つ。
// 仕様は .scratch/props/spec.md の R22・R24〜R30。
//
// 1 マス（2×2 ピクセル）に出せるのは、空きが無いときで 2 色、空きがあれば 1 色。空きのあるマスでは少ないほうの色が消えるので、
// 火花や泡は、同じマスの行にある道具の塗りから横に 2 ピクセル以上離すか、すき間なく塗ったところに置く。

import type { PropId } from './props'

/** 1 コマの絵。上から 6 行、右手に持つ向き。英字は props.ts の PROP_COLORS の色、`.` は空き */
type Frame = readonly string[]

/** 道具 1 つの動き。frames を 1 コマずつ順に見せて繰り返す。最後のコマは最初のコマにつながる */
export type PropMotion = {
  /** コマの幅（全コマで同じ）。行列の間隔と、帯の端での持ち替えに使う */
  readonly width: number
  readonly frames: readonly Frame[]
}

/** 絵を右へ dx ピクセルずらし、幅を width にそろえる。はみ出す絵は書かない */
const place = (art: Frame, dx: number, width: number): Frame => art.map(row => ('.'.repeat(dx) + row).padEnd(width, '.'))

/** すべてのコマを同じ幅にそろえて、動きにする */
const motion = (width: number, frames: readonly Frame[]): PropMotion => ({ width, frames: frames.map(art => place(art, 0, width)) })

/** 下の行（6 行目）の空きに、左から length ピクセルの線を引く */
const underline = (art: Frame, from: number, to: number): Frame =>
  art.map((row, y) => (y !== 5 ? row : [...row].map((c, x) => (c === '.' && x >= from && x < to ? 'N' : c)).join('')))

// ---- ハンマー: 振りかぶって打ち、火花が飛ぶ（0.5 秒で 1 回） ------------------------

const RAISED: Frame = ['HHHHH...', 'HHHHH...', '..J.....', '..J.....', '..J.....', '........']
const HALFWAY: Frame = ['...HH...', '..HHHH..', '...HHH..', '..J.H...', '.J......', 'J.......']
const STRIKE: Frame = ['........', '...HH...', '...HH.F.', 'JJJHH...', '...HH.F.', '.F.HH.F.']
const SPARKS: Frame = ['......F.', '...HH..F', '...HH...', 'JJJHH..F', 'F..HH...', '...HH..F']

// ---- 虫めがね: 右へ探しに行って、きらっと光る ------------------------------------

const LENS: Frame = ['.MMM..', 'M...M.', 'M...M.', '.MMM..', '....K.', '.....K']
const GLOW: Frame = ['.MMM..', 'MFFFM.', 'MFFFM.', '.MMM..', '....K.', '.....K']
const FLASH: Frame = ['.FFF..', 'FIIIF.', 'FIIIF.', '.FFF..', '....K.', '.....K']
const SEARCH: readonly (readonly [Frame, number])[] = [
  [LENS, 0], [LENS, 1], [LENS, 2], [LENS, 3], [GLOW, 3], [FLASH, 3], [FLASH, 3], [GLOW, 3],
  [LENS, 2], [LENS, 1], [LENS, 0], [LENS, 1], [LENS, 2], [LENS, 1], [LENS, 0],
]

// ---- 鉛筆: 斜めに持って、線を引く -----------------------------------------------

// マスの行（2 ピクセル）ごとに 1 色にそろえる。1 ピクセルずつ動くので、行の中に 2 色あると、位置の偶奇で色が入れ替わってちらつく
const SLANT: Frame = ['..PP', '..PP', '.YY.', '.YY.', 'TT..', 'T...']
/** 書き終えて、紙から離した鉛筆 */
const LIFTED: Frame = ['..PP', '.YY.', '.YY.', 'TT..', '....', '....']
/** 書くときの鉛筆の位置。行ったり来たりしながら右へ進む */
const STROKES = [0, 1, 0, 1, 2, 1, 2, 3, 2, 3, 4, 4]

// ---- 旗: 竿から先へ波が伝わる --------------------------------------------------

/** 旗の布の k 列目（竿の隣が 0）が、t コマ目に何ピクセル下がるか */
const SAG: readonly (readonly number[])[] = [
  [0, 0, 1, 1, 1],
  [0, 0, 0, 1, 2],
  [0, 0, 0, 0, 1],
  [0, 1, 1, 0, 0],
  [0, 1, 1, 1, 0],
]
/** 竿と、列ごとに下げた布。下がった列は影の色（V）で塗る */
const wave = (sag: readonly number[]): Frame =>
  Array.from({ length: 6 }, (_, y) => 'G' + sag.map(d => (y >= d && y < d + 3 ? (d > 0 ? 'V' : 'R') : '.')).join(''))

// ---- 砂時計: 砂が落ちきると、くるっと返す ----------------------------------------

/** 上と下の玉の色（S 砂、U 半分、W 空のガラス）と、くびれの 2 ピクセル */
const glass = (top: string, bottom: string, neck: string): Frame => [
  'BBBBB.', `.${top.repeat(3)}..`, `..${neck[0]}...`, `..${neck[1]}...`, `.${bottom.repeat(3)}..`, 'BBBBB.',
]
const LYING: Frame = ['B....B', 'BS..WB', 'BSSWWB', 'BS..WB', 'B....B', '......']

// ---- フラスコ: 泡が上がって、口からはねる ----------------------------------------

const BOIL: readonly Frame[] = [
  ['..WW..', '..WW..', '.WWWW.', 'WLLLLW', 'WLLELW', '.LLLL.'],
  ['..WW..', '..WW..', '.WLLW.', 'WLLLLW', 'WLELLW', '.LLEL.'],
  ['..WW..', '..LL..', '.WLLW.', 'WLLLLW', 'WLLELW', '.LELL.'],
  ['..LL.E', 'E.LL..', '.WLLW.', 'WLLLLW', 'WLELLW', '.LLLL.'],
  ['E.WW..', '..LL.E', '.WLLW.', 'WLLLLW', 'WLLLLW', '.LLEL.'],
]

export const MOTIONS: Readonly<Record<PropId, PropMotion>> = {
  hammer: motion(8, [RAISED, RAISED, STRIKE, SPARKS, HALFWAY]),
  magnifier: motion(9, SEARCH.map(([art, dx]) => place(art, dx, 9))),
  pencil: motion(8, [
    ...STROKES.map((dx, t) => underline(place(SLANT, dx, 8), 0, Math.max(...STROKES.slice(0, t + 1)))),
    // 書き終えたら鉛筆を離し、書いた線を見せる
    ...[4, 4, 4].map(dx => underline(place(LIFTED, dx, 8), 0, 6)),
  ]),
  flag: motion(6, SAG.map(wave)),
  hourglass: motion(6, [
    ...['SW', 'WS', 'SW'].map(neck => glass('S', 'W', neck)),
    ...['WS', 'SW', 'WS', 'SW'].map(neck => glass('U', 'U', neck)),
    ...['WS', 'SW', 'WW'].map(neck => glass('W', 'S', neck)),
    LYING, LYING, LYING,
    glass('S', 'W', 'WW'), glass('S', 'W', 'WW'),
  ]),
  flask: motion(6, BOIL),
}
