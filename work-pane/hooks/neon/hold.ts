// ドット絵へ戻すのを待つ（R269）。使える行数は、Claude Code が入力欄の下に出す一覧などで数秒おきに変わる。
// 帯のエージェントの数（R274）も増減する。そのたびに切り替えるとちらつくので、足りなくなったらすぐ記号にし、足りる状態が続いてからドット絵に戻す。

export const HOLD_MS = 5000

export class SpriteHold {
  private site: string | null = null
  private isGlyph = false
  private fitsFrom: number | null = null

  /**
   * site は描く場所。場所が変わったら待たない。isSprite はドット絵で描くか、wait は描き直しを頼むまでの間（ms。頼まないときは null）
   */
  look(site: string, fits: boolean, now: number): { isSprite: boolean; wait: number | null } {
    if (site !== this.site) this.reset()
    this.site = site
    if (!fits) {
      this.isGlyph = true
      this.fitsFrom = null
      return { isSprite: false, wait: null }
    }
    if (!this.isGlyph) return { isSprite: true, wait: null }
    const isFirst = this.fitsFrom === null
    this.fitsFrom ??= now
    if (now - this.fitsFrom < HOLD_MS) return { isSprite: false, wait: isFirst ? HOLD_MS : null }
    this.reset()
    return { isSprite: true, wait: null }
  }

  reset(): void {
    this.isGlyph = false
    this.fitsFrom = null
  }
}
