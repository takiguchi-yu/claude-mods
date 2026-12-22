// ネオンのグラフの Client（R167〜R183）。選択・キー・マウスは ../graph.tsx のものを使い、見た目と演出の時計だけを足す。
import type { ClientSurface, RenderElement } from 'claude-code'

import type { Fx } from '../../types'
import { drawGraph } from '../graph'
import type { Skin, State } from '../graph'
import type { Scene } from '../scene'
import { NIGHT } from './color'
import { Stage, STILL_SHOT } from './fx'
import { legendOf, paintNeon } from './paint'

/** isSprite はドット絵で描くか（R168）、isBusy は main のターンの間か、fx は直近の出来事（R161） */
export type NeonScene = Scene & { isSprite: boolean; isBusy: boolean; fx: readonly Fx[] }

/** 方眼と ✦ を流すだけのときに描き直す間隔（ms）。ターンの外では間を空けて、端末の描き直しを減らす */
const FLOW_MS = { busy: 100, rest: 250 } as const

const stages = new WeakMap<object, Stage>()

function stageOf(surface: object): Stage {
  const known = stages.get(surface)
  if (known !== undefined) return known
  const stage = new Stage()
  stages.set(surface, stage)
  return stage
}

const neon: Skin<NeonScene> = {
  paint: (scene, columns, view, ms, surface) => {
    const stage = stageOf(surface)
    if (view.isMotionReduced) stage.skip(scene.fx) // R182
    else stage.absorb(scene.fx, ms)
    return paintNeon(scene, columns, view, view.isMotionReduced ? STILL_SHOT : stage.at(ms), { isSprite: scene.isSprite, isStill: view.isMotionReduced })
  },
  legend: (columns, isMotionReduced, scene) => legendOf(columns, { isSprite: scene.isSprite, isStill: isMotionReduced }),
  tick: (scene, ms, surface) => {
    const stage = stageOf(surface)
    const wasActive = stage.isActive() // 演出が終わった回も、元の見た目に戻すために描く
    stage.advance(ms, scene.isBusy)
    return wasActive || ms % (scene.isBusy ? FLOW_MS.busy : FLOW_MS.rest) === 0
  },
  background: NIGHT,
}

export default function NeonGraph(props: NeonScene, surface: ClientSurface<State>): RenderElement {
  return drawGraph(neon, props, surface)
}
