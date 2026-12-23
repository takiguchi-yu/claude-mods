// main の絵（R201）: 横 13・縦 8 ドットの Clawd。目と口の位置と、上げる足だけを変える。足は左右に動かさない。

/** 目の向き。back は後ろ姿、shut は閉じた目 */
export type Eyes = 'front' | 'left' | 'right' | 'back' | 'shut'
/** stand は 4 本とも床に着いた姿。left・right は足踏みで、2 本ずつ 1 ドット上げる */
export type Feet = 'stand' | 'left' | 'right'
export type Face = { eyes: Eyes; isMouthOpen: boolean; feet: Feet }

/** B は体、E は目と口の穴、D は閉じた目 */
const BODY = ['..BBBBBBBBB..', '..BBBBBBBBB..', '..BBBBBBBBB..', 'BBBBBBBBBBBBB', 'BBBBBBBBBBBBB', '..BBBBBBBBB..'] as const
const EYE_ROW = 2
const MOUTH_ROW = 4
const EYES: Readonly<Record<Eyes, readonly number[]>> = { front: [4, 8], left: [3, 7], right: [5, 9], back: [], shut: [4, 8] }
/** 口の位置。目の向きに寄せる */
const MOUTH: Readonly<Record<Eyes, readonly number[]>> = { front: [5, 6, 7], left: [3, 4, 5], right: [7, 8, 9], back: [], shut: [] }
const LEGS = '..B.B...B.B..'
/** 床に着いている足。付け根（LEGS）は動かさない */
const SOLES: Readonly<Record<Feet, string>> = { stand: LEGS, left: '....B.....B..', right: '..B.....B....' }

const punch = (line: string, at: readonly number[], ch: string) => [...line].map((c, i) => (at.includes(i) ? ch : c)).join('')

export function clawdArt({ eyes, isMouthOpen, feet }: Face): readonly string[] {
  const body = BODY.map((line, y) => {
    if (y === EYE_ROW) return punch(line, EYES[eyes], eyes === 'shut' ? 'D' : 'E')
    return y === MOUTH_ROW && isMouthOpen ? punch(line, MOUTH[eyes], 'E') : line
  })
  return [...body, LEGS, SOLES[feet]]
}
