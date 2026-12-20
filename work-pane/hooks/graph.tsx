// 地図の図（R68〜R73・R103〜R107・R110〜R119・R132〜R138）: 場面（scene.ts）を受けて、凡例・点字の図・図の下の行・インスペクタを描き、
// キーとマウスでノードを選ぶ。選択とマウスの位置はこの Client の中に持ち、hooks とはやり取りしない。
// 点の動き（光らせる 1 秒・流し続ける点・ノードの鼓動）は 1 本の時計で回し、動くものが無いときは描き直さない。
import type { ClientKeyEvent, ClientPointerEvent, ClientSurface, RenderElement } from 'claude-code'

import { advance, beatKey, bpmOf, lookOf } from './beat'
import type { BeatLook } from './beat'
import { GLOW_MS, TRUNK_MS } from './map'
import { hitAt, inspector, legend, paint, stepFrom } from './raster'
import type { Run, View } from './raster'
import type { Scene } from './scene'

/** 時計の間隔。光らせている間はこの間隔で点を進める（R103） */
const DOT_MS = 50
/** 図の上の行（凡例）の数。押された行から図の行を出すのに使う */
const HEAD_ROWS = 1

/**
 * sel は選んだノード（R116・R117）、hover はマウスが乗っているノード（R118）、ms は描いたときの時計、
 * seen は線ごとに見た記録の時刻、flashes は光らせ始めた時計（R72・R103・R110）
 */
type State = {
  sel: string | null
  hover: string | null
  ms: number
  seen: Record<string, number>
  flashes: Record<string, number>
  /** ノードごとの鼓動の見た目と、その比べる鍵（R132・R133・R138） */
  beats: Record<string, BeatLook>
  beatKey: string
}

const FIRST: State = { sel: null, hover: null, ms: 0, seen: {}, flashes: {}, beats: {}, beatKey: '' }

/**
 * 時計と最新の場面。時計の手と入力は描いたときの props を閉じ込めるので、最新はここから読む。
 * sceneMs は最新の場面を受け取った時計（鼓動の呼び出しの経過を進めるため。R134）、phases はノードごとの拍の位置（R135）
 */
const live = new WeakMap<
  object,
  { scene: Scene; ms: number; columns: number; frame: number; sceneMs: number; phases: Map<string, number> }
>()

function flashesAt(s: State, ms: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [id, start] of Object.entries(s.flashes)) {
    const t = (ms - start) / GLOW_MS
    if (t < 1) out[id] = Math.max(0, t)
  }
  return out
}

/** 新しく記録された線を光らせ始める（R72・R103・R110）。流し続けている線（R106）は光らせない */
function noticed(scene: Scene, s: State, ms: number, isMotionReduced: boolean): State | null {
  let changed = false
  const seen = { ...s.seen }
  const flashes = { ...s.flashes }
  for (const e of scene.edges) {
    if (e.kind === 'trunk' || seen[e.id] === e.at) continue
    seen[e.id] = e.at
    changed = true
    if (e.isFresh && !e.isLive && !isMotionReduced) flashes[e.id] = ms
  }
  return changed ? { ...s, seen, flashes } : null
}

const KEYS: Readonly<Record<string, 'next' | 'prev' | 'left' | 'right' | 'up' | 'down'>> = {
  n: 'next',
  p: 'prev',
  h: 'left',
  left: 'left',
  l: 'right',
  right: 'right',
  k: 'up',
  up: 'up',
  j: 'down',
  down: 'down',
}

export default function Graph(props: Scene, surface: ClientSurface<State>): RenderElement {
  const { Box, Text } = surface.elements
  const columns = surface.columns > 0 ? Math.min(surface.columns, props.columns) : props.columns
  // 流し続ける点のコマは、描き始めた時刻のコマ（props.frame）から数える（R104）
  const clock = live.get(surface) ?? { scene: props, ms: 0, columns, frame: props.frame, sceneMs: 0, phases: new Map<string, number>() }
  if (clock.scene !== props) clock.sceneMs = clock.ms
  clock.scene = props
  clock.columns = columns
  live.set(surface, clock)

  if (surface.state === undefined) {
    surface.setState(noticed(props, FIRST, 0, surface.isMotionReduced) ?? FIRST)
    surface.every(DOT_MS, () => {
      const s = surface.state
      const c = live.get(surface)
      if (s === undefined || c === undefined) return
      c.ms += DOT_MS
      if (surface.isMotionReduced) return // R105・R137
      // R132〜R135: 鼓動しているノードの拍を、直近の呼び出しの数で決めた速さで進める
      const since = c.ms - c.sceneMs
      const beating = c.scene.nodes.flatMap(n => (n.beat === undefined ? [] : [{ id: n.id, bpm: bpmOf(n.beat.map(age => age + since)) }]))
      c.phases = advance(c.phases, beating, DOT_MS)
      const beats: Record<string, BeatLook> = {}
      for (const [id, phase] of c.phases) beats[id] = lookOf(phase)
      const key = beatKey(beats)
      const isStream = c.scene.edges.some(e => e.isLive || e.isFlowing)
      const isNewFrame = Math.floor(c.ms / TRUNK_MS) !== Math.floor(s.ms / TRUNK_MS)
      // 光らせている間は毎回（終わった回も色を戻すために描く）、流し続けるだけなら 1 桁進むときだけ、鼓動は見た目が変わるときだけ描き直す（R138）
      if (Object.keys(s.flashes).length > 0 || (isStream && isNewFrame) || key !== s.beatKey)
        surface.setState({ ...s, ms: c.ms, flashes: keep(s, c.ms), beats, beatKey: key })
    })
    surface.onKey((e: ClientKeyEvent) => {
      const s = surface.state
      const c = live.get(surface)
      if (s === undefined || c === undefined) return
      const step = e.key === 'tab' ? (e.shift === true ? 'prev' : 'next') : KEYS[e.key]
      if (step === undefined) return
      const sel = stepFrom(c.scene, current(c.scene, s.sel) ?? 'main', step)
      if (sel !== s.sel) surface.setState({ ...s, sel })
    })
    surface.onPointer((e: ClientPointerEvent) => {
      const s = surface.state
      const c = live.get(surface)
      if (s === undefined || c === undefined) return
      const painted = paint(c.scene, c.columns, viewOf(c.scene, s, c.frame, surface.isMotionReduced))
      const id = hitAt(painted, e.x, e.y - HEAD_ROWS)
      if (e.type === 'down' && e.button === 'left') {
        if (id !== s.sel) surface.setState({ ...s, sel: id })
      } else if (e.type === 'move' && e.button === undefined) {
        if (id !== s.hover) surface.setState({ ...s, hover: id })
      } else if (e.type === 'leave' && s.hover !== null) surface.setState({ ...s, hover: null })
    })
  } else {
    // R119: 選んでいたノード（マウスが乗っていたノード）が消えたら選択を解く。あとで同じノードが現れても選び直さない
    const was = surface.state
    let next = noticed(props, was, clock.ms, surface.isMotionReduced) ?? was
    if (current(props, next.sel) !== next.sel || current(props, next.hover) !== next.hover) next = { ...next, sel: current(props, next.sel), hover: current(props, next.hover) }
    if (next !== was) surface.setState(next)
  }

  const s = surface.state ?? FIRST
  const view = viewOf(props, s, clock.frame, surface.isMotionReduced)
  const painted = paint(props, columns, view)
  const focusNode = props.nodes.find(n => n.id === (view.focus ?? 'main')) ?? props.nodes[0]
  const line = (runs: readonly Run[], key: string) => (
    <Text key={key}>
      {runs.map((r, i) => (
        <Text key={String(i)} color={r.color} dimColor={r.isDim === true} bold={r.isBold === true}>
          {r.text}
        </Text>
      ))}
    </Text>
  )
  return (
    <Box flexDirection="column">
      {line(legend(columns, surface.isMotionReduced), 'legend')}
      {painted.rows.map((runs, i) => line(runs, `g${i}`))}
      {props.notes.map((note, i) => (
        <Text key={`n${i}`} dimColor>
          {note}
        </Text>
      ))}
      <Text key="rule" dimColor>
        {'─'.repeat(Math.max(1, columns))}
      </Text>
      {focusNode === undefined ? null : inspector(focusNode, columns).map((runs, i) => line(runs, `i${i}`))}
    </Box>
  )
}

/** 光らせている線のうち、まだ 1 秒経っていないもの */
function keep(s: State, ms: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [id, start] of Object.entries(s.flashes)) if (ms - start < GLOW_MS) out[id] = start
  return out
}

/** 選んだノードが場面に残っていれば、その id（R119） */
function current(scene: Scene, id: string | null): string | null {
  return id !== null && scene.nodes.some(n => n.id === id) ? id : null
}

function viewOf(scene: Scene, s: State, frame0: number, isMotionReduced: boolean): View {
  return {
    focus: current(scene, s.hover) ?? current(scene, s.sel),
    frame: frame0 + Math.floor(s.ms / TRUNK_MS),
    flashes: isMotionReduced ? {} : flashesAt(s, s.ms),
    beats: s.beats, // 動きを減らす設定では paint が描かない（R137）
    isMotionReduced,
  }
}
