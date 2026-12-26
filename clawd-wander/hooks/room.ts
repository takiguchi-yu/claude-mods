// 会話欄が狭いときに Clawd と仲間を出さない境目（.scratch/narrow/spec.md）。描画も Claude Code の API も知らない。

import { WIDEST } from './mascots'

/** 出すのに要る会話欄の桁数の既定。herdr の 2 分割（141 桁）では出し、さらに分けたペイン（70 桁）では出さない */
export const DEFAULT_MIN_COLUMNS = 100
/** いちばん幅の広い絵が収まる桁数（1 桁 = 2 ピクセル）。これより狭いと、設定によらず描けない */
export const FLOOR_COLUMNS = Math.ceil(WIDEST / 2)

/** プラグインの設定（/config）の min_columns から、出すのに要る桁数を決める（R5・R6・契約 minColumnsOf） */
export function minColumnsOf(options: Readonly<Record<string, unknown>>): number {
  const columns = options.min_columns
  const wanted = typeof columns === 'number' && columns >= 0 && Number.isFinite(columns) ? columns : DEFAULT_MIN_COLUMNS
  return Math.max(FLOOR_COLUMNS, Math.ceil(wanted))
}
