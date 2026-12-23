// マスコットを Raster のセルに描く処理。
//
// 1 セルを横 2 × 縦 2 のピクセルとみなし、象限ブロック文字（▘ ▝ ▛ █ …）1 文字で表す。
// 半セル単位で位置をずらせるので、1 ピクセルずつ滑らかに歩ける。

import { type Facing, MASCOT_HEIGHT, type MascotId, MASCOTS, type Pose } from './mascots'
import { PROP_GAP, propPixels, type PropId, spanOf } from './props'
import { type Surf, surfLook, surfPixels } from './surf'
import { confettiPixels } from './cheer'
import { type Butterfly, butterflyPixels } from './butterfly'
import { BUBBLE_REACH, bubblePixels, type Nap } from './doze'
import { flatten, isFlat, type Squash, stirPixels, weightPixels } from './squash'
import { OUTFIT_COLOR, type OutfitId, outfitLook } from './outfits'

/** Raster の高さ（セル） */
export const SPRITE_ROWS = MASCOT_HEIGHT / 2

export const ORANGE = 0xd97757
const DEFAULT_COLOR = 0x01000000

/** 象限ブロック文字。添字のビットは 左上=8, 右上=4, 左下=2, 右下=1 */
const QUADRANTS = ' ▗▖▄▝▐▞▟▘▚▌▙▀▜▛█'

/** 帯に描く 1 体: どの絵か、左端からのピクセル位置、向き、ポーズ、色（0xRRGGBB） */
export type Actor = {
  readonly mascot: MascotId
  readonly x: number
  readonly facing: Facing
  readonly pose: Pose
  readonly color: number
  /** 0〜1。1 未満ならその割合だけピクセルを残し、残りを決まった順に間引く。省略は 1 */
  readonly opacity?: number
  /** 何ピクセル浮かせるか。帯の上端からはみ出す分は切る。省略は 0 */
  readonly lift?: number
  /** 絵の右横に描く記号。驚き（!）と居眠り（zZ。high で 1 行上） */
  readonly emote?: Emote
  /** 手に持つ道具。side の側に描く。beat は持ち替えてからのコマ数（props の R28） */
  readonly prop?: { readonly kind: PropId; readonly side: 'left' | 'right'; readonly beat: number }
  /** 波乗り（.scratch/surf/spec.md の R9）。板に乗っている間は 1 ピクセル浮かせて脚を描かない。板・水面・波は体の後ろに描く */
  readonly surf?: Surf
  /** 紙吹雪（.scratch/cheer/spec.md）。left は残りコマ */
  readonly confetti?: { readonly left: number }
  /** 追いかけている蝶々（.scratch/butterfly/spec.md）。蝶々の位置は帯でのピクセル */
  readonly butterfly?: Butterfly
  /** 会話の圧縮で押しつぶされている・戻っている（.scratch/squash/spec.md）。重し・土ぼこり・星と、つぶれた絵を描く */
  readonly squash?: Squash
  /** 居眠りの鼻ちょうちん（.scratch/emotes/spec.md の R14〜R17） */
  readonly nap?: Nap
  /** 本体の飾り（.scratch/outfits/spec.md）。省略は飾りなし */
  readonly outfit?: OutfitId
}

/** 色を決めて置く 1 ピクセル（帯での位置） */
type Dab = { readonly x: number; readonly y: number; readonly color: number }

export type Emote = { readonly kind: 'startle' } | { readonly kind: 'doze'; readonly high: boolean }

/**
 * 記号が、絵の右端（x + 幅）からさらに何ピクセル右まで描かれうるか（行列の間隔に使う。.scratch/parade-rejoin/spec.md の R7）。
 * 記号は、そのコマの絵の右端の塗りから 2 ピクセル右に置く。驚きは震えの 1 ピクセルを、
 * 居眠りはマスへの寄せ（最大 1 ピクセル）と、右隣のマスに置く Z の分を含む
 */
export function emoteReach(mascot: MascotId, kind: Emote['kind']): number {
  const bitmap = MASCOTS[mascot].draw('front', kind === 'startle' ? 'stand' : 'sleep')
  const right = Math.max(...bitmap.map(row => row.lastIndexOf(true)))
  // 記号の右端（絵の左端からのピクセル、含まない）。「!」は 1 列＋震え 1、zZ は寄せ 1＋2 マス（4 ピクセル）
  const end = kind === 'startle' ? right + 2 + 1 + 1 : right + 2 + 1 + 4
  return Math.max(0, end - MASCOTS[mascot].width)
}

/** 居眠りの鼻ちょうちんが、絵の左端（x）からさらに何ピクセル左まで描かれうるか（行列の間隔に使う。parade-rejoin の R7） */
export function bubbleReach(mascot: MascotId): number {
  const bitmap = MASCOTS[mascot].draw('front', 'sleep')
  const left = Math.min(...bitmap.flatMap(row => row.flatMap((on, i) => (on ? [i] : []))))
  return Math.max(0, BUBBLE_REACH - left)
}

// 驚きの「!」はドット絵（高さ 6 の縦棒と点）。文字の「!」は小さくて見えなかったため。
const BANG = ['#', '#', '#', '#', '.', '#']
/** 「!」の色。持ち主の色ではなく赤で描く（2026-10-07 にユーザーの希望で変更。emotes の R4） */
export const BANG_COLOR = 0xe04f4f

// 居眠りの z・Z はフォントの文字で、マス（2×2 ピクセル）に直接置く。
// ドット絵だと 1 マスに 2×2 ピクセルしか無く、z の斜めの線がつぶれて「工」に見えたため。
// 位置は記号の左端のマスからのずれ（列・行）
type Mark = { readonly char: string; readonly dx: number; readonly row: number }

function zMarks(high: boolean): readonly Mark[] {
  const base = high ? 0 : 1
  return [
    { char: 'z', dx: 0, row: base + 1 },
    { char: 'Z', dx: 1, row: base },
  ]
}

// 4×4 の組織的ディザ（Bayer 行列）。ピクセルを間引く順番を決める表で、薄くなるにつれて
// 値の大きいピクセルから消える。毎コマ同じ順番なので、ちらつかずにじわっと薄くなる。
const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
]
const keeps = (dx: number, y: number, opacity: number) => (BAYER[y % 4]![((dx % 4) + 4) % 4]! + 0.5) / 16 < opacity

/**
 * 幅 `columns` セル × SPRITE_ROWS 行の Raster の cells を作る。
 * 後ろの Actor ほど手前に描き、帯からはみ出す分は切る。
 * 濃さ 1 の Actor は、その塗りから 1 ピクセル以内にある先の Actor のピクセルを消してから描く
 * （重なっても輪郭が切り離されて見分けられる。.scratch/overlap/spec.md）。
 * 1 セルに 2 色が重なったときは、そのセルで多いほうの色にする（同数なら手前）。
 */
export function paint(actors: readonly Actor[], columns: number): string {
  const width = columns * 2
  const height = SPRITE_ROWS * 2
  // 各ピクセルの色。-1 は空き
  const canvas = new Int32Array(width * height).fill(-1)
  // 各ピクセルを描いた Actor の番号。-1 は空き
  const owner = new Int32Array(width * height).fill(-1)
  // マスに直接置く文字（記号）。ピクセルの絵より手前に描く
  const texts: { col: number; row: number; char: string; color: number }[] = []
  // overlap の R6: 道具を見せている者は手前に描く（奥に入った子の道具が、手前の子のものに見えないように）
  const ordered = [...actors.filter(actor => actor.prop === undefined), ...actors.filter(actor => actor.prop !== undefined)]
  ordered.forEach((actor, index) => {
    // この Actor が塗るピクセル（canvas の添字）と、持ち主の色以外で塗るピクセルの色（道具。props の R22）
    const dots: number[] = []
    const tinted = new Map<number, number>()
    const opacity = actor.opacity ?? 1
    // surf の R9: 板に乗っている間は 1 ピクセル浮かせ、脚の行（最下行）を描かない
    const onBoard = actor.surf !== undefined && surfLook(actor.surf).onBoard
    const lift = onBoard ? 1 : (actor.lift ?? 0)
    // outfits の R6・R11: 押しつぶされている間（重しが落ちてくる間も）と後ろ姿では飾りを付けない。細目（holes）は浮いていても開ける
    const look = actor.outfit !== undefined && actor.squash?.kind !== 'pressed' && actor.pose !== 'back' ? outfitLook(actor.outfit, actor.facing, actor.pose) : null
    const plain = MASCOTS[actor.mascot].draw(actor.facing, actor.pose)
    // 絵は種類ごとに使い回されているので、穴を開けるときは写してから
    const drawn = look === null || look.holes.length === 0 ? plain : plain.map(row => [...row])
    for (const hole of look?.holes ?? []) drawn[hole.y]![hole.dx] = false
    // squash の R2: つぶれた絵は左右に 1 ピクセルずつ広いので、1 ピクセル左から描く
    const flat = isFlat(actor.squash ?? null)
    const bitmap = flat ? flatten(drawn) : drawn
    const originX = flat ? actor.x - 1 : actor.x
    bitmap.forEach((line, sy) =>
      line.forEach((on, dx) => {
        const x = originX + dx
        const y = sy - lift
        if (onBoard && sy === MASCOT_HEIGHT - 1) return
        if (!on || x < 0 || x >= width || y < 0 || y >= height) return
        if (opacity < 1 && !keeps(dx, sy, opacity)) return
        dots.push(y * width + x)
      }),
    )
    const inBand = ({ x, y }: { x: number; y: number }) => x >= 0 && x < width && y >= 0 && y < height
    /** 体の手前に描く。持ち主の塗りとして扱う（重なりの輪郭は本体と一緒） */
    const cover = (pixels: readonly Dab[]) => {
      for (const { x, y, color } of pixels.filter(inBand)) {
        dots.push(y * width + x)
        tinted.set(y * width + x, color)
      }
    }
    /**
     * 体の後ろに描く（surf の R16）。体の塗りは決して変えない: 体のあるピクセルには描かず、体と同じマスには、
     * すき間なく埋まって 2 色で済むときだけ描く（それ以外は 1 マス 1 色になり、体が欠けたり伸びたりして見えるため）
     */
    const body = new Set(dots)
    const behind = (pixels: readonly Dab[]) => {
      const cells = new Map<number, Map<number, number>>()
      for (const { x, y, color } of pixels.filter(inBand)) {
        const cell = (y >> 1) * columns + (x >> 1)
        const at = y * width + x
        if (!body.has(at)) cells.set(cell, (cells.get(cell) ?? new Map<number, number>()).set(at, color))
      }
      for (const [cell, found] of cells) {
        const corner = Math.floor(cell / columns) * 2 * width + (cell % columns) * 2
        const own = [corner, corner + 1, corner + width, corner + width + 1].filter(at => body.has(at)).length
        if (own > 0 && (own + found.size < 4 || new Set(found.values()).size > 1)) continue
        for (const [at, color] of found) {
          dots.push(at)
          tinted.set(at, color)
        }
      }
    }
    // 道具を描いた側（outfits の R8 で使う）
    let propSide: 'left' | 'right' | null = null
    if (actor.prop !== undefined) {
      // 道具は絵の左右の端の塗りから PROP_GAP（1 ピクセル）空けて置く。向いている側で帯からはみ出し、
      // 反対側なら収まるときは、反対の手に持つ（props の R21）。どちらにも収まらなければ、はみ出す分は切る
      const { kind, beat } = actor.prop
      // props の R29: 収まるかは、動きの 1 周の中の最大の幅で決める（動く途中で持つ手が変わらないように）
      const span = spanOf(kind)
      const lit = bitmap.flatMap(row => row.flatMap((on, i) => (on ? [i] : [])))
      const right = actor.x + Math.max(...lit) + 1 + PROP_GAP // 右に置くときの左端（ピクセル）
      const left = actor.x + Math.min(...lit) - PROP_GAP // 左に置くときの右端の次（ピクセル）
      const place = (side: 'left' | 'right') => {
        const tool = propPixels(kind, side, actor.color, beat)
        const at = side === 'right' ? right : left - tool[0]!.length
        return { tool, at, fits: side === 'right' ? right >= 0 && right + span <= width : left - span >= 0 && left <= width }
      }
      const facing = place(actor.prop.side)
      const other = place(actor.prop.side === 'right' ? 'left' : 'right')
      const swapped = !facing.fits && other.fits
      const { tool, at } = swapped ? other : facing
      propSide = swapped ? (actor.prop.side === 'right' ? 'left' : 'right') : actor.prop.side
      tool.forEach((row, y) =>
        row.forEach((color, tx) => {
          const x = at + tx
          if (color === null || x < 0 || x >= width) return
          dots.push(y * width + x)
          if (color !== actor.color) tinted.set(y * width + x, color)
        }),
      )
    }
    // outfits の R5〜R13: 飾りの白。浮いている間と波乗りの間は描かない。張り出す飾り（小鳥）は、驚いている・同じ側に道具を描くコマは描かない。
    // outfit-fade の R4: ただし、薄くなっている途中（現れかけ・消えかけ）は、本体といっしょに浮かせて描く
    const tucked = look?.side !== undefined && (actor.emote?.kind === 'startle' || propSide === look.side)
    if (look !== null && (lift === 0 || opacity < 1) && actor.surf === undefined && !tucked) {
      const { align } = look
      const shift = align !== undefined && (((actor.x + align.column) % 2) + 2) % 2 === 1 ? align.nudge : 0
      const dots = look.dots.map(dot => ({ dx: dot.dx + shift, y: dot.y }))
      const kept = dots.filter(({ dx, y }) => opacity >= 1 || keeps(dx, y, opacity))
      cover(kept.map(({ dx, y }) => ({ x: actor.x + dx, y: y - lift, color: OUTFIT_COLOR })))
    }
    if (actor.surf !== undefined) behind(surfPixels(actor.surf, actor.x))
    if (actor.nap !== undefined) behind(bubblePixels(actor.nap, originX + Math.min(...bitmap.flatMap(row => row.flatMap((on, i) => (on ? [i] : []))))))
    if (actor.squash !== undefined) {
      // squash の R10: 飾りを付けている間は、同じ場所に来る星を描かない
      if (actor.squash.kind !== 'dizzy' || actor.outfit === undefined) behind(stirPixels(actor.squash, originX, bitmap))
      // squash の R8: 落ちてくる・抜けていく重しは頭に重なるので手前に、載っている重しは体と重ならないので、体を欠けさせない後ろに描く
      const weight = weightPixels(actor.squash, actor.x, MASCOTS[actor.mascot].width)
      if (flat) behind(weight)
      else cover(weight)
    }
    // 蝶々の位置は帯でのピクセル（butterfly の R8）
    if (actor.butterfly !== undefined) cover(butterflyPixels(actor.butterfly))
    if (actor.confetti !== undefined) {
      // 紙吹雪は、浮きに関係なく帯の上から落ちる
      const pieces = confettiPixels(actor.confetti.left, MASCOTS[actor.mascot].width, actor.x)
      cover(pieces.map(({ dx, y, color }) => ({ x: actor.x + dx, y, color })))
    }
    if (actor.emote !== undefined) {
      // 記号はこのコマの絵の右端の塗りから 1 ピクセル以上空けて置く。帯からはみ出す分は切る
      const right = Math.max(...bitmap.map(row => row.lastIndexOf(true)))
      const left = actor.x + right + 2
      if (actor.emote.kind === 'startle') {
        BANG.forEach((c, y) => {
          if (c !== '#' || left < 0 || left >= width) return
          dots.push(y * width + left)
          tinted.set(y * width + left, BANG_COLOR)
        })
      } else {
        const column = Math.ceil(left / 2)
        for (const mark of zMarks(actor.emote.high)) {
          texts.push({ col: column + mark.dx, row: mark.row, char: mark.char, color: actor.color })
        }
      }
    }
    if (opacity >= 1) {
      // R1: 塗りから 1 ピクセル以内（斜めを含む）にある、先の Actor のピクセルを消す。
      // 薄くなっている途中の Actor は、まばらな塗りで奥に穴を開けないよう消さない（R3）
      for (const dot of dots) {
        const x = dot % width
        const y = (dot - x) / width
        for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) {
          for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) {
            const near = ny * width + nx
            if (owner[near]! >= 0 && owner[near] !== index) {
              canvas[near] = -1
              owner[near] = -1
            }
          }
        }
      }
    }
    for (const dot of dots) {
      canvas[dot] = tinted.get(dot) ?? actor.color
      owner[dot] = index
    }
  })

  const words = new Uint32Array(columns * SPRITE_ROWS * 3)
  for (let row = 0; row < SPRITE_ROWS; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      const quad = [
        canvas[row * 2 * width + col * 2]!,
        canvas[row * 2 * width + col * 2 + 1]!,
        canvas[(row * 2 + 1) * width + col * 2]!,
        canvas[(row * 2 + 1) * width + col * 2 + 1]!,
      ]
      const at = (row * columns + col) * 3
      const used = [...new Set(quad.filter(color => color >= 0))]
      if (used.length === 2 && !quad.includes(-1)) {
        // 2 色で空きが無いマスは、多いほうを文字の色、少ないほうを背景の色にする（道具の色分け。props の R22）
        const fore = dominant(quad)
        words[at] = QUADRANTS.codePointAt(quad.reduce((acc, color, i) => (color === fore ? acc | (8 >> i) : acc), 0))!
        words[at + 1] = fore
        words[at + 2] = used.find(color => color !== fore)!
        continue
      }
      const bits = quad.reduce((acc, color, i) => (color >= 0 ? acc | (8 >> i) : acc), 0)
      words[at] = QUADRANTS.codePointAt(bits)!
      words[at + 1] = bits === 0 ? DEFAULT_COLOR : dominant(quad)
      words[at + 2] = DEFAULT_COLOR
    }
  }
  for (const text of texts) {
    // 帯からはみ出す記号は描かない
    if (text.col < 0 || text.col >= columns || text.row < 0 || text.row >= SPRITE_ROWS) continue
    const at = (text.row * columns + text.col) * 3
    words[at] = text.char.codePointAt(0)!
    words[at + 1] = text.color
  }
  return toBase64(new Uint8Array(words.buffer))
}

/** 空きを除いて最も多い色。同数なら後に出たほう */
function dominant(colors: readonly number[]): number {
  let best = -1
  let bestCount = 0
  for (const color of colors) {
    if (color < 0) continue
    const count = colors.filter(c => c === color).length
    if (count >= bestCount) {
      best = color
      bestCount = count
    }
  }
  return best
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}
