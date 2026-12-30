// 地図の図（R68〜R73・R103〜R107・R110〜R119・R132〜R150）: 場面（scene.ts）を受けて、凡例・点字の図・図の下の行・インスペクタを描き、
// キーとマウスでノードを選ぶ。選択とマウスの位置はこの Client の中に持ち、hooks とはやり取りしない。
// 点の動き（光らせる 1 秒・流し続ける点・ノードの鼓動・線が生える・縮む）は 1 本の時計で回し、動くものが無いときは描き直さない。
import type { ClientKeyEvent, ClientPointerEvent, ClientSurface, RenderElement } from 'claude-code'

import { advance, beatingOf, beatKey, lookOf } from './beat'
import type { BeatLook } from './beat'
import { diffScenes, ghostsAt, growKey, growsAt, hiddenOf, NO_GROWTH, settle } from './grow'
import type { Growth } from './grow'
import { GLOW_MS, TRUNK_MS } from './map'
import { hitAt, inspector, legend, paint, stepFrom } from './raster'
import type { Painted, Run, View } from './raster'
import type { Scene } from './scene'

/** 時計の間隔。光らせている間はこの間隔で点を進める（R103） */
export const DOT_MS = 50
/** 図の上の行（凡例）の数。押された行から図の行を出すのに使う */
const HEAD_ROWS = 1

/** sel は選んだノード（R116・R117）、hover はマウスが乗っているノード（R118）、turn は時計で文字を描き直した回数 */
export type State = { sel: string | null; hover: string | null; turn: number }

/**
 * 図の描き方。選択・キー・マウス・時計はこのファイルが持ち、見た目だけを差し替える（R167・R170）。
 * surface は描き直しをまたいで同じもので、描き方が自分の状態を覚えておく鍵に使う。
 * tick は時計が 1 つ進むたびに呼ばれ、描き直すなら true を返す。background は凡例と図の下地の色。
 * isRaster は、図を Raster のコマにして hooks に渡すか（R278）。渡すときは paint が frame を返す。
 * isFrozen は、いまの絵のまま止めておくか（R283）。beatMs は、鼓動だけで描き直すときの間隔
 */
export type Skin<S extends Scene> = {
  paint: (scene: S, columns: number, view: View, ms: number, surface: object) => Painted
  legend: (columns: number, isMotionReduced: boolean, scene: S) => Run[]
  tick: (scene: S, ms: number, surface: object) => boolean
  background?: string
  isRaster?: (scene: S) => boolean
  isFrozen?: (ms: number, surface: object) => boolean
  beatMs?: number
}

/** hooks に渡す 1 コマ（surface.post。R278） */
export type Post = { columns: number; rows: number; cells: string; isStill: boolean }

const FIRST: State = { sel: null, hover: null, turn: 0 }

/**
 * 時計と最新の場面。時計の手と入力は描いたときの props を閉じ込めるので、最新はここから読む。
 * sceneMs は最新の場面を受け取った時計（鼓動の呼び出しの経過を進めるため。R134）、phases はノードごとの拍の位置（R135）、
 * growth は伸ばしている線と縮めている線（R139・R142）。
 * drawnMs は時計で最後に描いたとき、seen は線ごとに見た記録の時刻、flashes は光らせ始めた時計（R72・R103・R110）、
 * beats と beatKey はノードごとの鼓動の見た目と比べる鍵（R132・R133・R138）、growKey は伸ばす・縮める線の比べる鍵（R150）、
 * owner は最後に描いた図のマスごとのノード、wideKey は図に重ねている文字の比べる鍵（R278）
 */
type Clock = {
  scene: Scene
  ms: number
  columns: number
  frame: number
  sceneMs: number
  phases: Map<string, number>
  growth: Growth
  drawnMs: number
  seen: Record<string, number>
  flashes: Record<string, number>
  beats: Record<string, BeatLook>
  beatKey: string
  growKey: string
  owner: Painted['owner']
  wideKey: string
}
const live = new WeakMap<object, Clock>()

const clockOf = (scene: Scene, columns: number): Clock => ({ scene, ms: 0, columns, frame: scene.frame, sceneMs: 0, phases: new Map(), growth: NO_GROWTH, drawnMs: 0, seen: {}, flashes: {}, beats: {}, beatKey: '', growKey: '', owner: [], wideKey: '' })

function flashesAt(s: Clock, ms: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [id, start] of Object.entries(s.flashes)) {
    const t = (ms - start) / GLOW_MS
    if (t < 1) out[id] = Math.max(0, t)
  }
  return out
}

/** 新しく記録された線を光らせ始める（R72・R103・R110）。流し続けている線（R106）は光らせない */
function notice(scene: Scene, c: Clock, isMotionReduced: boolean): void {
  for (const e of scene.edges) {
    if (e.kind === 'trunk' || c.seen[e.id] === e.at) continue
    c.seen[e.id] = e.at
    if (e.isFresh && !e.isLive && !isMotionReduced) c.flashes[e.id] = c.ms
  }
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

/** 点字の図（R68〜R73） */
const dots: Skin<Scene> = { paint, legend, tick: () => false }

export default function Graph(props: Scene, surface: ClientSurface<State>): RenderElement {
  return drawGraph(dots, props, surface)
}

export function drawGraph<S extends Scene>(skin: Skin<S>, props: S, surface: ClientSurface<State>): RenderElement {
  const { Box, Text } = surface.elements
  const columns = surface.columns > 0 ? Math.min(surface.columns, props.columns) : props.columns
  // 流し続ける点のコマは、描き始めた時刻のコマ（props.frame）から数える（R104）
  const clock = live.get(surface) ?? clockOf(props, columns)
  if (clock.scene !== props) {
    clock.sceneMs = clock.ms
    // R139・R142: 前の場面と比べて、新しい線を伸ばし、消えた線を縮める。描き始めた時点の場面とは比べない（R141）
    clock.growth = diffScenes(clock.scene, props, clock.ms, clock.growth)
  }
  clock.scene = props
  clock.columns = columns
  live.set(surface, clock)
  notice(props, clock, surface.isMotionReduced)
  /** 図を描く。Raster で出すなら、コマを hooks に渡す */
  const render = (scene: S, s: State): Painted => {
    const painted = skin.paint(scene, clock.columns, viewOf(scene, s, clock, surface.isMotionReduced), clock.ms, surface)
    clock.owner = painted.owner
    if (painted.frame !== undefined) surface.post({ columns: clock.columns, rows: scene.rows, cells: painted.frame.cells, isStill: surface.isMotionReduced } satisfies Post)
    return painted
  }

  if (surface.state === undefined) {
    surface.setState(FIRST)
    surface.every(DOT_MS, () => {
      const s = surface.state
      const c = live.get(surface)
      if (s === undefined || c === undefined) return
      c.ms += DOT_MS
      c.growth = settle(c.growth, c.ms) // 動きを減らす設定の間も、覚えた線を捨てる（溜めない）
      if (surface.isMotionReduced) return // R105・R137・R149
      const grows = growsAt(c.growth, c.ms)
      const gKey = growKey(grows, ghostsAt(c.growth, c.ms))
      // R132〜R135・R143: 鼓動しているノードの拍を、直近の呼び出しの数で決めた速さで進める。線が伸びきっていないノードは打たない
      c.phases = advance(c.phases, beatingOf(c.scene.nodes, c.ms - c.sceneMs, hiddenOf(c.scene, grows)), DOT_MS)
      const beats: Record<string, BeatLook> = {}
      for (const [id, phase] of c.phases) beats[id] = lookOf(phase)
      const key = beatKey(beats)
      const isStream = c.scene.edges.some(e => e.isLive || e.isFlowing)
      const isNewFrame = Math.floor(c.ms / TRUNK_MS) !== Math.floor(c.drawnMs / TRUNK_MS)
      // 光らせている間は毎回（終わった回も色を戻すために描く）、流し続けるだけなら 1 桁進むときだけ、
      // 鼓動と、線が生える・縮むのは見た目が変わるときだけ描き直す（R138・R150）
      const isMoving = skin.tick(c.scene as S, c.ms, surface)
      if (skin.isFrozen?.(c.ms, surface) === true) return
      const isBeat = key !== c.beatKey && c.ms % (skin.beatMs ?? DOT_MS) === 0
      if (!(isMoving || Object.keys(c.flashes).length > 0 || (isStream && isNewFrame) || isBeat || gKey !== c.growKey)) return
      Object.assign(c, { drawnMs: c.ms, flashes: keep(c, c.ms), beats, beatKey: key, growKey: gKey })
      // R278: Raster のコマだけを替え、重ねる文字が変わるときだけ木を描き直す
      if (skin.isRaster?.(c.scene as S) === true && wideKeyOf(render(c.scene as S, s)) === c.wideKey) return
      surface.setState({ ...s, turn: s.turn + 1 })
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
      const id = hitAt(c, e.x, e.y - HEAD_ROWS)
      if (e.type === 'down' && e.button === 'left') {
        if (id !== s.sel) surface.setState({ ...s, sel: id })
      } else if (e.type === 'move' && e.button === undefined) {
        if (id !== s.hover) surface.setState({ ...s, hover: id })
      } else if (e.type === 'leave' && s.hover !== null) surface.setState({ ...s, hover: null })
    })
  } else {
    // R119: 選んでいたノード（マウスが乗っていたノード）が消えたら選択を解く。あとで同じノードが現れても選び直さない
    const was = surface.state
    let next = was
    if (current(props, next.sel) !== next.sel || current(props, next.hover) !== next.hover) next = { ...next, sel: current(props, next.sel), hover: current(props, next.hover) }
    if (next !== was) surface.setState(next)
  }

  const s = surface.state ?? FIRST
  const view = viewOf(props, s, clock, surface.isMotionReduced)
  const painted = render(props, s)
  clock.wideKey = wideKeyOf(painted)
  const focusNode = props.nodes.find(n => n.id === (view.focus ?? 'main')) ?? props.nodes[0]
  const line = (runs: readonly Run[], key: string) => (
    <Text key={key}>
      {runs.map((r, i) => (
        <Text key={String(i)} {...propsOf(r)}>
          {r.text}
        </Text>
      ))}
    </Text>
  )
  const figure = [line(skin.legend(columns, surface.isMotionReduced, props), 'legend'), ...painted.rows.map((runs, i) => line(runs, `g${i}`))]
  // R278: 図は下に敷いた Raster が見せる。ここには、Raster に置けない全角の文字だけを出す
  const sheet =
    painted.frame === undefined ? null : (
      <Box key="sheet" height={props.rows} width={columns}>
        {painted.frame.wides.map(w => (
          <Box key={`${w.x}:${w.y}`} position="absolute" top={w.y} left={w.x}>
            <Text color={w.color} {...(skin.background === undefined ? {} : { backgroundColor: skin.background })} bold={w.isBold}>
              {w.text}
            </Text>
          </Box>
        ))}
      </Box>
    )
  // R270: 図だけの場面では、選んだノードの強調だけを見せる
  const below =
    props.isFigureOnly === true
      ? null
      : [
          ...props.notes.map((note, i) => (
            <Text key={`n${i}`} dimColor>
              {note}
            </Text>
          )),
          <Text key="rule" dimColor>
            {'─'.repeat(Math.max(1, columns))}
          </Text>,
          ...(focusNode === undefined ? [] : inspector(focusNode, columns).map((runs, i) => line(runs, `i${i}`))),
        ]
  return (
    <Box flexDirection="column">
      {skin.background === undefined ? (
        figure
      ) : (
        <Box key="figure" flexDirection="column" backgroundColor={skin.background}>
          {figure}
        </Box>
      )}
      {sheet}
      {below}
    </Box>
  )
}

/** 文字の見た目。1 回の描画は 10 万字までなので、付けないものは書かない（R183） */
function propsOf(r: Run) {
  return {
    ...(r.color === undefined ? {} : { color: r.color }),
    ...(r.bg === undefined ? {} : { backgroundColor: r.bg }),
    ...(r.isDim === true ? { dimColor: true } : {}),
    ...(r.isBold === true ? { bold: true } : {}),
  }
}

/** 図に重ねている文字を比べる鍵。文字の行で描いているときは空 */
const wideKeyOf = (painted: Painted): string => (painted.frame === undefined ? '' : JSON.stringify(painted.frame.wides))

/** 光らせている線のうち、まだ 1 秒経っていないもの */
function keep(s: Clock, ms: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [id, start] of Object.entries(s.flashes)) if (ms - start < GLOW_MS) out[id] = start
  return out
}

/** 選んだノードが場面に残っていれば、その id（R119） */
function current(scene: Scene, id: string | null): string | null {
  return id !== null && scene.nodes.some(n => n.id === id) ? id : null
}

/**
 * 描くときの状態。clock の frame は流し続ける点のコマの起点（R104）。
 * 伸ばしている線と縮めている線は、場面が変わった直後の描画にも入るように、state ではなく時計から出す（R139・R142）
 */
function viewOf(scene: Scene, s: State, clock: Clock, isMotionReduced: boolean): View {
  return {
    focus: current(scene, s.hover) ?? current(scene, s.sel),
    frame: clock.frame + Math.floor(clock.drawnMs / TRUNK_MS),
    flashes: isMotionReduced ? {} : flashesAt(clock, clock.drawnMs),
    beats: clock.beats, // 動きを減らす設定では paint が描かない（R137）
    grows: growsAt(clock.growth, clock.ms), // 動きを減らす設定では paint が使わない（R149）
    ghosts: ghostsAt(clock.growth, clock.ms),
    isMotionReduced,
  }
}
