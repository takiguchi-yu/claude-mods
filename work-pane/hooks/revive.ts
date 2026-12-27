// 外れたグラフの出し直し（R266・R267）。エンジンは、1 回の描画が 1 秒を超えた Client を外し、同じ key では二度と描かない。
// マシンが混んでいると、軽い描画でも順番待ちだけで 1 秒を超えるので、間を空けて新しい key で組み込み直す。

/** この間外れなければ、続けて外れたとは数えない（ms） */
const CALM_MS = 60_000
const FIRST_WAIT_MS = 1000
const MAX_WAIT_MS = 30_000

/** グラフが外れた記録と、いま出しているグラフの key。待つのと描き直すのは呼び出し側がする */
export class Revival {
  /** 出し直した回数 */
  private revived = 0
  private streak = 0
  private fellAt = 0
  private isWaiting = false

  constructor(private readonly names: readonly string[]) {}

  keyOf(name: string): string {
    return this.revived === 0 ? name : `${name}#${this.revived}`
  }

  /** 外れた知らせを受けて、出し直すまでの間（ms）を返す。出し直さないときは null。間は、混んでいるところへ続けて描かせないように、外れるたびに倍にする */
  fell(key: string, phase: 'load' | 'render' | 'run', now: number): number | null {
    // 読み込めなかったときは、出し直しても同じ
    if (this.isWaiting || phase === 'load' || !this.names.some(n => this.keyOf(n) === key)) return null
    this.streak = this.streak > 0 && now - this.fellAt < CALM_MS ? this.streak + 1 : 1
    this.fellAt = now
    this.isWaiting = true
    return Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** (this.streak - 1))
  }

  /** 次の描画から、新しい key にする */
  revive(): void {
    this.revived += 1
    this.isWaiting = false
  }
}
