// ネオンのグラフの Client（R167〜R183）。選択・キー・マウスは ../graph.tsx のものを使い、見た目と演出の時計だけを足す。
import type { ClientSurface, RenderElement } from 'claude-code'

import type { Fx } from '../../types'
import { DOT_MS, drawGraph } from '../graph'
import type { Skin, State } from '../graph'
import type { Scene } from '../scene'
import { NIGHT } from './color'
import { Stage, STILL_SHOT } from './fx'
import type { Running } from './fx'
import { legendOf, paintNeon } from './paint'

/** isSprite はドット絵で描くか（R168）、isBusy は main のターンの間か、calling は main の実行中のツール（続けるアクションの無いものは other、動いていなければ null）、fx は直近の出来事（R161）、isRaster は下に敷いた Raster に図を描くか（R278）、left は図の左にある会話の余白の桁数（R287） */
export type NeonScene = Scene & { isSprite: boolean; isBusy: boolean; calling: Running | 'other' | null; fx: readonly Fx[]; isRaster?: boolean; left?: number }

/** ターンの間に描き直す間隔（ms）。✦ が 1 マス進む時間に合わせる。間を空けると ✦ が 2 マスずつ飛ぶ */
const FLOW_MS = 100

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
    return paintNeon(scene, columns, view, view.isMotionReduced ? STILL_SHOT : stage.at(ms), { isSprite: scene.isSprite, isStill: view.isMotionReduced, running: scene.calling === 'other' ? null : scene.calling, isRaster: scene.isRaster === true, left: scene.left ?? 0 })
  },
  legend: (columns, isMotionReduced, scene) => legendOf(columns, { isSprite: scene.isSprite, isStill: isMotionReduced }),
  tick: (scene, ms, surface) => {
    const stage = stageOf(surface)
    const [wasActive, wasFading] = [stage.isActive(), stage.isFading()] // 演出が終わった回も、元の見た目に戻すために描く
    stage.advance(ms, scene.isBusy, scene.calling)
    // ターンの外では方眼を止める（R200）。動いているサブエージェントやサブセッションの線は、../graph.tsx が描き直す
    return wasActive || (wasFading && !stage.isFading()) || ((scene.isBusy || wasFading) && ms % FLOW_MS === 0)
  },
  background: NIGHT,
  isRaster: scene => scene.isRaster === true,
  beatMs: FLOW_MS,
  isFrozen: (ms, surface) => stageOf(surface).isFrozen(ms, DOT_MS),
}

export default function NeonGraph(props: NeonScene, surface: ClientSurface<State>): RenderElement {
  return drawGraph(neon, props, surface)
}
