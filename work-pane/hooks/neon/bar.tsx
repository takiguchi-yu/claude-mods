// タスクの進捗バー（R189）。虹色を流し、値が変わったら 1/8 マスの刻みで新しい値まで伸ばす。
import type { ClientSurface, RenderElement } from 'claude-code'

import { approach } from '../model'
import { clamp, hexOf, hsv, INK } from './color'
import { isFlowTick, TICK_MS } from './flow'

/** cells はバーの桁数、label はバーの右に出す文字（無ければ割合だけ） */
type Props = { ratio: number; cells: number; label?: string; isBusy: boolean }
type State = { ms: number; from: number; to: number; elapsed: number }

/** 伸ばす長さ（ms） */
export const FILL_MS = 700
const EIGHTHS = ' ▏▎▍▌▋▊▉'

const latest = new WeakMap<object, Props>()

export default function NeonBar(props: Props, surface: ClientSurface<State>): RenderElement {
  const { Text } = surface.elements
  latest.set(surface, props)
  const settled: State = { ms: surface.state?.ms ?? 0, from: props.ratio, to: props.ratio, elapsed: FILL_MS }
  let s = surface.state
  if (s === undefined) {
    s = settled // 最初に描かれたときは伸ばさない（R29 と同じ）
    surface.setState(s)
    let ms = 0
    surface.every(TICK_MS, () => {
      ms += TICK_MS
      const was = surface.state
      if (was === undefined || surface.isMotionReduced) return
      const isGrowing = was.elapsed < FILL_MS
      if (isGrowing || isFlowTick(ms, latest.get(surface)?.isBusy === true)) surface.setState({ ...was, ms, elapsed: Math.min(FILL_MS, was.elapsed + TICK_MS) })
    })
  } else if (s.to !== props.ratio) {
    s = surface.isMotionReduced ? settled : { ...s, from: approach(s.from, s.to, s.elapsed, FILL_MS), to: props.ratio, elapsed: 0 } // R182
    surface.setState(s)
  }
  const ratio = approach(s.from, s.to, s.elapsed, FILL_MS)
  const sec = s.ms / 1000
  const full = ratio * props.cells
  return (
    <Text>
      {Array.from({ length: props.cells }, (_, i) => {
        const k = clamp(full - i, 0, 1)
        return (
          <Text key={String(i)} color={hexOf(k > 0 ? hsv(i * 0.016 - sec * 0.35, 0.85, 1) : INK.grid)}>
            {k >= 1 ? '█' : k > 0 ? (EIGHTHS[Math.floor(k * 8)] ?? ' ') : '░'}
          </Text>
        )
      })}
      <Text key="label" bold color={hexOf(hsv(0.5 - sec * 0.18, 0.7, 1))}>
        {` ${String(Math.round(ratio * 100)).padStart(3)}%${props.label === undefined ? '' : ` ${props.label}`}`}
      </Text>
    </Text>
  )
}
