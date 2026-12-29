// どこに描くか（席）を決める。右のペイン（dock）か、入力欄のすぐ上の帯（band）か（R151〜R155）。
// エンジンには「下に出す」指定が無く、全画面の端末ではペインが必ず右に付くので、下に出すときは帯に描く。

import type { Seat } from '../types'

/** 端末の全幅がこの桁数より狭ければ帯に出す。herdr で左右に分けたとき（約 140 桁）と、分けていないとき（約 280 桁）の間 */
export const BAND_BELOW = 160
/** 右から帯へは、これだけ余分に狭くなってから移る。足し戻した全幅は 1 桁ずれることがあり、境目ちょうどの幅で往復するため */
const SLACK = 4
/** 帯に使える行数がこれより少なければ、欄を出さず要約の 1 行にする（R155）。これより低い端末で欄を出すと、会話が狭くなりすぎる */
export const BAND_MIN_ROWS = 20
/** 帯のうち、ほかの mod が出す行のために空けておく行数。使える行数（maxRows）は帯の全員で分けるので、使い切ると全体がスクロールに回る */
export const BAND_SHARE = 4
/** 右のペインの枠の桁数。全幅 = 会話の幅 + ペインの中身の幅 + 1（282 桁と 139 桁の端末で実測。1 桁大きいこともあった） */
const DOCK_FRAME = 1

export type Viewport = { columns: number; isFullscreen?: boolean }

/**
 * 端末の全幅から席を決める。全画面でない端末と、幅を測っていない画面は、エンジンの置き場所に任せる（dock）。
 */
export function seatOf(viewport: Viewport | undefined): Seat {
  return viewport?.isFullscreen === true && viewport.columns < BAND_BELOW ? 'band' : 'dock'
}

/**
 * 右のペインにいるときの、次の席。viewport.columns はペインがある間は会話の幅に縮むので、
 * ペインの中身の幅 paneBody を足して全幅に戻してから比べる
 */
export function seatFromDock(viewport: Viewport, paneBody: number): Seat {
  return seatOf({ ...viewport, columns: viewport.columns + paneBody + DOCK_FRAME + SLACK })
}

/**
 * ペインにいるときの、次の席。一気に 110 桁未満まで狭まると、エンジンはペインを入力欄の上（inline）へ動かす。
 * そこでは viewport.columns が全幅なので、そのまま比べる（R268）
 */
export function seatFromPane(placement: string, viewport: Viewport, paneBody: number): Seat {
  return placement === 'inline' ? seatOf(viewport) : seatFromDock(viewport, paneBody)
}
