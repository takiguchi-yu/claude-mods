// main の絵（R201）: 横 13・縦 8 ドットの Clawd。目・口・足の位置だけを変え、体と手足の大きさはどのコマでも同じにする。

/** 目の向き。back は後ろ姿、shut は閉じた目 */
export type Eyes = 'front' | 'left' | 'right' | 'back' | 'shut'
export type Face = { eyes: Eyes; isMouthOpen: boolean; step: 0 | 1 }

/** B は体、E は目と口の穴、D は閉じた目 */
const BODY = ['..BBBBBBBBB..', '..BBBBBBBBB..', '..BBBBBBBBB..', 'BBBBBBBBBBBBB', 'BBBBBBBBBBBBB', '..BBBBBBBBB..'] as const
const EYE_ROW = 2
const MOUTH_ROW = 4
const EYES: Readonly<Record<Eyes, readonly number[]>> = { front: [4, 8], left: [3, 7], right: [5, 9], back: [], shut: [4, 8] }
/** 口の位置。目の向きに寄せる */
const MOUTH: Readonly<Record<Eyes, readonly number[]>> = { front: [5, 6, 7], left: [3, 4, 5], right: [7, 8, 9], back: [], shut: [] }
const LEGS = ['..B.B...B.B..', '...B.B.B.B...'] as const

const punch = (line: string, at: readonly number[], ch: string) => [...line].map((c, i) => (at.includes(i) ? ch : c)).join('')

export function clawdArt({ eyes, isMouthOpen, step }: Face): readonly string[] {
  const body = BODY.map((line, y) => {
    if (y === EYE_ROW) return punch(line, EYES[eyes], eyes === 'shut' ? 'D' : 'E')
    return y === MOUTH_ROW && isMouthOpen ? punch(line, MOUTH[eyes], 'E') : line
  })
  return [...body, LEGS[step], LEGS[step]]
}
