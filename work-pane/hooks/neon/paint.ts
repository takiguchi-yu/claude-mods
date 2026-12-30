// ネオンのグラフ（R167〜R183）: 場面と、その時点の演出（Shot）から、行ごとの色の付いた文字の並びを作る。
// キャンバスは先に描いたものが勝つので、絵 → タグ → ビーム → 火花 → 線と波紋 → 花火 → 方眼 の順に描く。
import { cellsOf, fit } from '../model'
import { neighbors } from '../raster'
import type { Painted, Run, View } from '../raster'
import type { Scene, SceneNode } from '../scene'
import { drawBurst, GAP_MS } from './burst'
import { Canvas, sizeOf } from './canvas'
import { clamp, dim, gold, hash, hexOf, hsv, INK, mix } from './color'
import type { Rgb } from './color'
import { aimOf, drawHunt, freeSpots } from './foes'
import { brushOn } from './brush'
import { drawBoom, drawEmbers, drawFuse, drawGather, drawWave, isFinale, MAX_FUSES, isGathered, strikeOf } from './finale'
import { finaleOf } from './fx'
import type { Hit, Running, Shot } from './fx'
import { BEDS, drawCloud, drawGear, drawLight } from './gear'
import { eachGrid, gridInks } from './grid'
import { auraOf, auraTone, CHARGE_S, drawAura, drawHero, gearOf, huntOf, poseOf, scenarioOf } from './hero'
import { drawSprite, GLYPHS, KIND_INK, SPRITE_ROWS, spriteColumns } from './sprites'

/** 図の 1 回の描画の上限（文字。R183）。エンジンは 10 万字を超えた Client を外す */
export const MAX_CHARS = 90_000
/** 流し続ける ✦ の間隔（桁。R173） */
const STAR_GAP = 8
/** 線の光が走る長さ（秒。R175） */
const BEAM_S = 0.5
/** 書いたファイルの火花を、光が届いてから出す遅れ（秒） */
const LAND_S = 0.45
/** ファイル名を縮める下限（R114） */
const MIN_NAME_CELLS = 5

type Point = { x: number; y: number }
type Word = { id: string; x: number; y: number; text: string; part: 'tag' | 'badge' | 'name' }
/** 演出が変わっても動かないもの。場面が同じ間は使い回す */
type Plan = { at: Map<string, Point>; paths: Map<string, Point[]>; words: Word[]; owner: (string | null)[][] }

const plans = new WeakMap<Scene, { columns: number; focus: string | null; plan: Plan }>()

/** a から b への、およそ 1 マスごとの点 */
function pathOf(a: Point, b: Point): Point[] {
  const n = Math.max(2, Math.round(Math.hypot(b.x - a.x, (b.y - a.y) * 2)))
  return Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }))
}

/** 印の覆うマス（弾む前）。ファイルと 1 文字の印は 1 マス */
function boxOf(n: SceneNode, p: Point, isSprite: boolean): { x: number; y: number; w: number; h: number } {
  if (n.kind === 'file' || !isSprite) return { x: p.x, y: p.y, w: 1, h: 1 }
  const w = spriteColumns(n.kind)
  return { x: p.x - Math.floor(w / 2), y: p.y - SPRITE_ROWS / 2, w, h: SPRITE_ROWS }
}

/** 印と文字の置き場、線の通り道、押されたマスのノードを決める（R167・R170） */
function planOf(scene: Scene, columns: number, isSprite: boolean, focus: string | null): Plan {
  const cached = plans.get(scene)
  if (cached !== undefined && cached.columns === columns && cached.focus === focus) return cached.plan
  const scale = scene.columns > 0 ? (columns - 1) / Math.max(1, scene.columns - 1) : 1
  const at = new Map(scene.nodes.map(n => [n.id, { x: Math.round(n.col * scale), y: Math.round(n.row) }]))
  const owner: (string | null)[][] = Array.from({ length: scene.rows }, () => new Array<string | null>(columns).fill(null))
  const taken: boolean[][] = owner.map(row => row.map(() => false))
  const line: boolean[][] = owner.map(row => row.map(() => false))
  const paths = new Map<string, Point[]>()
  for (const e of scene.edges) {
    const a = at.get(e.from)
    const b = at.get(e.to)
    if (a === undefined || b === undefined) continue
    const pts = pathOf(a, b)
    paths.set(e.id, pts)
    for (const p of pts) {
      const row = line[Math.round(p.y)]
      if (row !== undefined && Math.round(p.x) >= 0 && Math.round(p.x) < columns) row[Math.round(p.x)] = true
    }
  }
  const claim = (id: string, x: number, y: number, w: number, h = 1) => {
    for (let r = y; r < y + h; r += 1) for (let c = x; c < x + w; c += 1) if (owner[r]?.[c] !== undefined && !taken[r]![c]!) (taken[r]![c] = true), (owner[r]![c] = id)
  }
  const boxes = new Map(scene.nodes.map(n => [n.id, boxOf(n, at.get(n.id)!, isSprite)]))
  for (const n of scene.nodes) {
    const b = boxes.get(n.id)!
    claim(n.id, b.x, b.y, b.w, b.h)
  }

  const words: Word[] = []
  /** （x, y）から右へ w 桁が空いているか。avoidLines なら線の上も避ける */
  const fits = (x: number, y: number, w: number, avoidLines: boolean) => {
    if (y < 0 || y >= scene.rows || x < 0 || x + w > columns) return false
    for (let c = x; c < x + w; c += 1) if (taken[y]![c]! || (avoidLines && line[y]![c]!)) return false
    return true
  }
  /** 印のまわりの置き場。centered は端からはみ出すなら内側へ寄せる */
  const spots = (n: SceneNode, w: number): Record<'below' | 'above' | 'outer' | 'inner', Point> => {
    const b = boxes.get(n.id)!
    const p = at.get(n.id)!
    const x = clamp(p.x - Math.floor(w / 2), 0, Math.max(0, columns - w))
    const right = { x: b.x + b.w + 1, y: p.y }
    const left = { x: b.x - 1 - w, y: p.y }
    return { below: { x, y: b.y + b.h }, above: { x, y: b.y - 1 }, outer: n.side === -1 ? left : right, inner: n.side === -1 ? right : left }
  }
  const search = (n: SceneNode, w: number, order: readonly ('below' | 'above' | 'outer' | 'inner')[]): Point | null => {
    const all = spots(n, w)
    // ドット絵の下の 1 行はタグのために空けてある（place.ts）。線を避けて動かすと、どの絵のタグか分からなくなる
    if (isSprite && n.kind !== 'file' && fits(all.below.x, all.below.y, w, false)) return all.below
    for (const avoidLines of [true, false]) for (const k of order) if (fits(all[k].x, all[k].y, w, avoidLines)) return all[k]
    return null
  }
  const near = neighbors(scene, focus)
  // エージェントのタグを先に、ファイルは強調しているノードの隣から置く（R114・R118）
  for (const n of scene.nodes.filter(x => x.kind !== 'file')) {
    const order = isSprite || n.kind === 'main' ? (['below', 'above', 'outer', 'inner'] as const) : (['inner', 'below', 'above', 'outer'] as const)
    const both = n.badge === undefined ? null : `${n.tag} ${n.badge.label}`
    const spotBoth = both === null ? null : search(n, cellsOf(both), order)
    const spot = spotBoth ?? search(n, cellsOf(n.tag), order)
    if (spot === null) continue
    // フェーズとの間の空白もタグの文字にして、✦ や火花が挟まらないようにする
    words.push({ id: n.id, ...spot, text: spotBoth === null ? n.tag : `${n.tag} `, part: 'tag' })
    if (spotBoth !== null && n.badge !== undefined) words.push({ id: n.id, x: spot.x + cellsOf(n.tag) + 1, y: spot.y, text: n.badge.label, part: 'badge' })
    claim(n.id, spot.x, spot.y, cellsOf(spotBoth !== null && both !== null ? both : n.tag))
  }
  const rank = (n: SceneNode) => (near?.nodes.has(n.id) === true ? 0 : 1)
  const order = isSprite ? (['below', 'above', 'inner', 'outer'] as const) : (['outer', 'inner', 'below', 'above'] as const)
  for (const n of scene.nodes.filter(x => x.kind === 'file').sort((a, b) => rank(a) - rank(b))) {
    const full = cellsOf(n.tag)
    for (let w = full; w >= Math.min(full, MIN_NAME_CELLS); w -= 1) {
      const text = fit(n.tag, w)
      const spot = search(n, cellsOf(text), order)
      if (spot === null) continue
      words.push({ id: n.id, ...spot, text, part: 'name' })
      claim(n.id, spot.x, spot.y, cellsOf(text))
      break
    }
  }
  const plan = { at, paths, words, owner }
  plans.set(scene, { columns, focus, plan })
  return plan
}

/** 秒の経過。まだ始まっていなければ負 */
const since = (from: number, ms: number) => (ms - from) / 1000

/** ドットの色の塗り替え（R172）。返事待ち・失敗・止まったものは虹色にせず、状態の色に寄せる */
function toneOf(n: SceneNode, isFailing: boolean): (c: Rgb) => Rgb {
  if (isFailing || n.alert === 'error') return c => mix(c, INK.red, 0.75)
  if (n.alert === 'permission') return c => mix(c, INK.yellow, 0.85)
  if (n.isDim) return c => mix(INK.ash, c, 0.18)
  if (n.kind === 'main' && n.beat === undefined) return c => dim(c, 0.72) // ターンの外の ◈。ドット絵の姿は hero.ts が決める
  return c => c
}

/** 枝の色（R167）。書いた線は橙、読んだ線は水色、main からエージェントへは紫 */
const EDGE_INK = { trunk: INK.violet, read: INK.cyan, write: INK.orange } as const
const FAINT = 0.35

/** running は main の実行中のツールが続けさせるアクション（R204）、isRaster は文字の行の代わりに Raster のコマを作るか（R278）、left は図の左にある会話の余白の桁数（R287） */
export type Look = { isSprite: boolean; isStill: boolean; running?: Running | null; isRaster?: boolean; left?: number }

/** 図を描く。上限を超えるときは、方眼、火花と花火の順に省く（R183） */
export function paintNeon(scene: Scene, columns: number, view: View, shot: Shot, look: Look): Painted {
  const width = Math.max(1, columns)
  const plan = planOf(scene, width, look.isSprite, view.focus)
  if (look.isRaster === true) return { rows: [], owner: plan.owner, frame: draw(scene, width, view, shot, look, plan, 'none').toFrame(shot.shift) }
  let rows: Run[][] = []
  for (const cut of ['none', 'grid', 'particles'] as const) {
    rows = draw(scene, width, view, shot, look, plan, cut).toRows(shot.shift)
    if (sizeOf(rows) <= MAX_CHARS) break
  }
  return { rows, owner: plan.owner }
}

function draw(scene: Scene, width: number, view: View, shot: Shot, look: Look, plan: Plan, cut: 'none' | 'grid' | 'particles'): Canvas {
  const canvas = new Canvas(width, scene.rows)
  const { at, paths } = plan
  const { ms } = shot
  const sec = ms / 1000
  const near = neighbors(scene, view.focus)
  const byId = new Map(scene.nodes.map(n => [n.id, n]))
  const nodeInk = (id: string, c: Rgb) => (near !== null && !near.nodes.has(id) ? dim(c, FAINT) : c)
  const edgeInk = (id: string, c: Rgb) => (near !== null && !near.edges.has(id) ? dim(c, FAINT) : c)
  const grows = look.isStill ? {} : view.grows
  /** 線の先のノードの、現れた割合（R179）。親からの線の伸びに合わせる */
  const shown = new Map(scene.edges.map(e => [e.to, grows[e.id] ?? 1]))
  /** そのノードへの最後の出来事 */
  const lastHit = (id: string) => shot.hits.findLast(h => h.who === id)
  const fileId = (h: Hit) => (h.file === undefined ? undefined : `f:${h.who}:${h.file}`)
  const touchedAt = new Map(shot.hits.flatMap(h => (h.file === undefined ? [] : [[fileId(h)!, h.start] as const])))

  // ---- main の Clawd（R201〜R211） ----
  const main = scene.nodes.find(n => n.kind === 'main')
  const isInTurn = main?.beat !== undefined
  const story = look.isStill || main === undefined ? ({ kind: isInTurn ? 'work' : 'sleep' } as const) : scenarioOf(shot, main.id, { isInTurn, running: look.running ?? null })
  /** アクションの相手（触ったファイル・終わったエージェント）と、そこまでの道 */
  const hit = 'hit' in story ? story.hit : undefined
  const mate = hit === undefined ? undefined : story.kind === 'done' ? hit.who : fileId(hit)
  const road = paths.get(scene.edges.find(e => e.from === main?.id && e.to === mate)?.id ?? '') ?? []
  /** 虫の出る場面と、虫を置いても何も隠さない所（R261） */
  const hunt = main === undefined ? null : huntOf(story, shot)
  const free = hunt === null ? [] : freeSpots(at.get(main!.id)!, { columns: width, rows: scene.rows }, (x, y) => plan.owner[y]?.[x] != null)
  const bed = BEDS[Math.min(shot.hero.planted.length, BEDS.length) - 1] ?? 0
  const lean = hunt !== null ? aimOf(hunt, free) : story.kind === 'plan' ? (Math.sign(bed) as -1 | 0 | 1) : road.length === 0 ? 0 : (Math.sign(road[road.length - 1]!.x - road[0]!.x) as -1 | 0 | 1)
  const aura = look.isStill || !isInTurn || cut === 'particles' ? 0 : auraOf(shot.hero.combo)
  const heroInk = (c: Rgb) => (main === undefined ? c : nodeInk(main.id, c))

  // ---- 絵と印 ----
  const drawNode = (n: SceneNode): void => {
    const p = at.get(n.id)!
    const gathered = shown.get(n.id) ?? 1
    if (gathered <= 0) return
    if (n.kind === 'file') {
      const ink = byEdge(scene, n.id)
      const hot = touchedAt.has(n.id) ? Math.exp(-2.2 * since(touchedAt.get(n.id)!, ms)) : 0
      canvas.put(p.x, p.y, gathered < 0.4 ? '·' : gathered < 1 ? '◇' : '◆', nodeInk(n.id, mix(ink, INK.white, hot)), undefined, true)
      if (hot > 0.25) for (const d of [-1, 1]) canvas.put(p.x + d, p.y, '✦', nodeInk(n.id, hsv(sec * 0.15 + (d + 1) * 0.25, 0.7, 1)))
      return
    }
    const fail = shot.fails.get(n.id)
    const tone = toneOf(n, fail !== undefined)
    const hit = lastHit(n.id)
    const age = hit === undefined ? Number.POSITIVE_INFINITY : since(hit.start, ms)
    const hop = Number.isFinite(age) ? Math.round(3.4 * Math.exp(-3.2 * age) * Math.abs(Math.sin(9 * age))) : 0
    const flash = shot.whites.get(n.id)
    const white = flash === undefined || fail !== undefined ? 0 : 0.75 * Math.exp(-4 * since(flash, ms))
    const paintInk = (c: Rgb) => nodeInk(n.id, tone(c))
    if (look.isSprite) {
      const beat = view.beats[n.id]
      // 鼓動の 1 拍の前半と後半で 2 コマを替える（R173）。波紋は拍の 0〜0.7 で広がるので、そこから拍の位置を戻す
      const frame = look.isStill || beat === undefined || (beat.ripple !== null && beat.ripple * 0.7 < 0.5) ? 0 : 1
      const jolt = fail === undefined ? null : Math.floor(ms / GAP_MS)
      if (n.kind === 'main') {
        const pose = poseOf(story, lean, look.isStill ? 'stand' : frame === 0 ? 'left' : 'right')
        // 失敗は初めだけ赤くずらし、続きは黒焦げにする（R208）
        const ink = (c: Rgb) => nodeInk(n.id, pose.isRed ? tone(c) : pose.tone(auraTone(aura, ms)(c)))
        drawSprite(canvas, n.kind, p.x, p.y, { frame, art: pose.art, dx: pose.dx, tone: ink, hop: Math.max(Math.min(hop, 2), pose.hop), white, gathered, jolt: pose.isRed ? jolt : null })
      } else drawSprite(canvas, n.kind, p.x, p.y, { frame, tone: paintInk, hop, white, gathered, jolt })
    } else canvas.put(p.x, p.y, GLYPHS[n.kind], mix(paintInk(KIND_INK[n.kind]), INK.white, white), undefined, true)
  }

  // ---- タグと名前 ----
  const drawWord = (w: Word): void => {
    const n = byId.get(w.id)!
    if ((shown.get(w.id) ?? 1) < 1) return
    const isFailing = shot.fails.has(w.id)
    const ink =
      w.part === 'name'
        ? mix(dim(byEdge(scene, w.id), 0.75), INK.white, touchedAt.has(w.id) ? Math.exp(-2.2 * since(touchedAt.get(w.id)!, ms)) : 0)
        : isFailing || n.alert === 'error'
          ? INK.red
          : n.alert === 'permission'
            ? INK.yellow
            : n.isDim
              ? INK.sub
              : w.part === 'badge'
                ? INK.cyan
                : INK.white
    canvas.text(w.x, w.y, w.text, nodeInk(w.id, ink), w.part === 'tag' || w.id === view.focus)
  }

  // ---- 重ねる順（先に描いたものが手前になる） ----
  // R257: main の Clawd と名前、ファイル名、虫と小道具、考えごとの雲、ほかのノードと名前の順。隠れるのは演じている間だけ
  const home = main === undefined || !look.isSprite ? undefined : at.get(main.id)
  /** 金色の当たりの小道具は、金に塗り替える（R245） */
  const propInk = hit?.isRare === true ? (c: Rgb) => heroInk(gold(c)) : heroInk
  const isMain = (id: string) => id === main?.id
  const isFirst = (w: Word) => isMain(w.id) || w.part === 'name'
  if (main !== undefined) drawNode(main)
  // R283: 見せ場の間は、Clawd と小道具と光だけを明るく残し、あとから描くものを暗くする
  const finale = home === undefined || look.isStill || cut === 'particles' ? null : shot.finale
  const dusk = finale?.dusk ?? 0
  plan.words.filter(w => isMain(w.id)).forEach(drawWord)
  canvas.shade = dusk
  plan.words.filter(w => !isMain(w.id) && isFirst(w)).forEach(drawWord)
  canvas.shade = 0
  const isPlain = look.isStill || cut === 'particles'
  if (home !== undefined && hunt !== null && !isPlain) drawHunt(canvas, hunt, free, home, heroInk)
  const gear = isPlain ? null : gearOf(story, shot, look.left)
  if (home !== undefined && gear !== null) drawGear(canvas, gear, home, propInk)
  if (home !== undefined && finale !== null) {
    const b = brushOn(canvas, home, finale.hit.isRare === true ? c => heroInk(gold(c)) : heroInk)
    const a = finale.t - strikeOf(finale.kind)
    /** このターンに main が触ったファイルへの線（R290）。新しいものから */
    const fuses = finale.kind === 'turn' ? scene.edges.filter(e => e.from === main?.id && e.kind !== 'trunk').slice(0, MAX_FUSES) : []
    fuses.forEach((e, i) => drawFuse(b, (paths.get(e.id) ?? []).map(q => ({ x: q.x - home.x, y: (q.y - home.y) * 2 })), i, finale.t))
    const isGathering = isGathered(finale.kind) ? !finale.isHeld : finale.kind === 'turn' && fuses.length === 0 // R291
    if (a < 0 && isGathering) drawGather(b, finale.t)
    if (a >= 0 && finale.kind === 'push') drawWave(b, a)
    else if (a >= 0) {
      drawEmbers(b, 0, 0, a, { count: 60, seed: finale.hit.seq, speed: 38 })
      drawBoom(b, a)
    }
  }
  canvas.shade = dusk
  if (home !== undefined && !isPlain) drawCloud(canvas, home, shot.hero.cloud, shot.hero.cloudMs / 1000, heroInk)
  scene.nodes.filter(n => !isMain(n.id)).forEach(drawNode)
  plan.words.filter(w => !isFirst(w)).forEach(drawWord)

  /** main が書くときは、力をためてから撃つ（R204） */
  const wait = (h: Hit) => (home !== undefined && h.kind === 'write' && h.who === main?.id ? CHARGE_S : 0)
  if (!look.isStill) {
    if (home !== undefined && cut !== 'particles') drawHero(canvas, story, home, road, propInk)
    if (home !== undefined && cut !== 'particles') drawLight(canvas, home, shot.hero.light, sec, heroInk)
    if (home !== undefined) drawAura(canvas, home, aura, ms, heroInk)
    drawBeams(canvas, scene, view, shot, paths, wait)
    drawStars(canvas, scene, view, paths, grows, sec, edgeInk)
    if (cut !== 'particles') drawSparks(canvas, shot, at, fileId, wait)
    drawCracks(canvas, shot, at)
  }

  // ---- 線と波紋（点字） ----
  for (const e of scene.edges) {
    const pts = paths.get(e.id) ?? []
    const grow = grows[e.id] ?? 1
    const hit = touchedAt.get(e.to)
    const isBright = e.isLive || e.isFlowing || (hit !== undefined && ms - hit < 1600)
    pts.forEach((p, i) => {
      if (i / pts.length > grow) return
      const ink = isBright ? (look.isStill ? EDGE_INK[e.kind] : mix(EDGE_INK[e.kind], hsv(sec * 0.15 + i * 0.02, 0.8, 1), 0.35)) : dim(EDGE_INK[e.kind], 0.45)
      canvas.dot(p.x, p.y, edgeInk(e.id, ink))
    })
  }
  if (!look.isStill) {
    const scale = scene.columns > 0 ? (width - 1) / Math.max(1, scene.columns - 1) : 1
    for (const g of view.ghosts) {
      const pts = pathOf({ x: Math.round(g.from.col * scale), y: g.from.row }, { x: Math.round(g.to.col * scale), y: g.to.row })
      for (const p of pts.slice(0, Math.ceil(g.remain * pts.length))) canvas.dot(p.x, p.y, dim(EDGE_INK[g.kind], 0.45))
    }
    drawRings(canvas, shot, at)
  }
  canvas.flush()

  if (!look.isStill && cut !== 'particles') {
    for (const b of shot.bursts) {
      drawBurst(b, ms, {
        columns: width,
        rows: scene.rows,
        radius: Math.min(22, scene.rows * 0.7),
        grains: 72,
        dot: (x, y, ink) => canvas.dot(x, y, ink),
        head: (x, y, ch, ink) => canvas.put(x, y, ch, ink, undefined, true),
      })
    }
    canvas.flush()
  }
  if (cut === 'none') {
    const inks = gridInks(shot.flow)
    eachGrid(width, scene.rows, shot.flow, (x, y, cell) => canvas.put(x, y, cell.ch, inks[cell.step]!))
  }
  return canvas
}

/** ファイルの色。そのファイルへの線が、書いたものか読んだものかで決まる（R167） */
function byEdge(scene: Scene, id: string): Rgb {
  return scene.edges.find(e => e.to === id)?.kind === 'write' ? INK.orange : INK.cyan
}

/** 線の上を走る帯状の光（R175）。読んだときはファイルから、書いたときはノードから。新しいエージェントへの線は、伸びる先端に付ける */
function drawBeams(canvas: Canvas, scene: Scene, view: View, shot: Shot, paths: ReadonlyMap<string, Point[]>, wait: (h: Hit) => number): void {
  const beam = (pts: readonly Point[], head: number, ink: Rgb, isBack: boolean) => {
    for (let k = 0; k < 11; k += 1) {
      const u = head - k * 0.035
      if (u < 0 || u > 1) continue
      const p = pts[Math.round((isBack ? 1 - u : u) * (pts.length - 1))]!
      canvas.put(Math.round(p.x), Math.round(p.y), k < 3 ? '█' : k < 6 ? '▓' : k < 9 ? '▒' : '░', mix(INK.white, ink, clamp(k / 4, 0, 1)))
    }
  }
  for (const h of shot.hits) {
    const pts = h.file === undefined ? undefined : paths.get(`e:${h.who}:${h.file}`)
    if (pts === undefined) continue
    const isRead = h.kind === 'read' || h.kind === 'peer-read'
    beam(pts, (since(h.start, shot.ms) - wait(h)) / BEAM_S, isRead ? INK.cyan : INK.orange, isRead)
  }
  for (const e of scene.edges) {
    const grow = view.grows[e.id]
    if (e.kind === 'trunk' && grow !== undefined && grow < 1) beam(paths.get(e.id) ?? [], grow, INK.pink, false)
  }
}

/** 流し続ける線の ✦（R173） */
function drawStars(canvas: Canvas, scene: Scene, view: View, paths: ReadonlyMap<string, Point[]>, grows: View['grows'], sec: number, inkOf: (id: string, c: Rgb) => Rgb): void {
  const step = Math.floor(sec * 10)
  for (const e of scene.edges) {
    if (!(e.isLive || e.isFlowing) || (grows[e.id] ?? 1) < 1) continue
    const pts = paths.get(e.id) ?? []
    const seq = e.flow === 'out' ? pts : [...pts].reverse()
    seq.forEach((p, i) => {
      if ((((i - step) % STAR_GAP) + STAR_GAP) % STAR_GAP === 0) canvas.put(Math.round(p.x), Math.round(p.y), '✦', inkOf(e.id, INK.yellow))
    })
  }
}

/** 見せ場として演じる節目。火花の代わりに、衝撃波と火の粉を出す（R284） */
const isBlown = (h: Hit): boolean => isFinale(h.kind) && h.kind !== 'push'

/** 火花（R176）。書いたときは、光が届いたファイルから出す */
function drawSparks(canvas: Canvas, shot: Shot, at: ReadonlyMap<string, Point>, fileId: (h: Hit) => string | undefined, wait: (h: Hit) => number): void {
  for (const h of shot.hits) {
    if (h.level === 'small' || (shot.finale !== null && h.who === shot.finale.hit.who && isBlown(h))) continue
    const isWrite = h.kind === 'write' || h.kind === 'peer-write'
    const target = isWrite ? at.get(fileId(h) ?? '') : undefined
    const p = target ?? at.get(h.who)
    const a = since(h.start, shot.ms) - (target === undefined ? finaleOf(h.kind) : LAND_S + wait(h))
    if (p === undefined || a < 0) continue
    const count = h.level === 'large' ? 46 : 26
    for (let i = 0; i < count; i += 1) {
      if (a > 0.45 + hash(i, 9) * 0.6) continue
      const angle = hash(i, h.seq) * Math.PI * 2
      const speed = 8 + hash(h.seq, i) * 24
      const x = Math.round(p.x + Math.cos(angle) * speed * a * 1.2)
      const y = Math.round(p.y + Math.sin(angle) * speed * a * 0.45 + a * a * 7)
      const ink = h.level === 'failure' ? mix(INK.red, INK.yellow, hash(i, 2) * 0.5) : h.isRare === true ? gold(hsv(hash(i, 3), 0.75, 1)) : hsv(hash(i, 3), 0.75, 1)
      canvas.put(x, y, '✦◆*+·'[Math.min(4, Math.floor(a * 5 + hash(i, 5) * 2))]!, ink)
    }
  }
}

/** 失敗の赤いノイズとヒビ（R178）。模様は全体で同じ拍で差し替え、失敗が重なっても 1 秒 3 回を超えない（R181） */
function drawCracks(canvas: Canvas, shot: Shot, at: ReadonlyMap<string, Point>): void {
  const step = Math.floor(shot.ms / GAP_MS)
  for (const [who, f] of shot.fails) {
    const p = at.get(who)
    if (p === undefined) continue
    const a = since(f.from, shot.ms)
    const fade = clamp(since(shot.ms, f.until) + 0.1, 0, 1)
    for (let c = 0; c < 6; c += 1) {
      const angle = (c / 6) * Math.PI * 2 + 0.4
      let { x, y } = p
      for (let i = 0; i < Math.min(26, a * 90); i += 1) {
        const j = hash(c * 31 + i, 5) - 0.5
        x += Math.cos(angle) * 1.1 + j * 1.6
        y += Math.sin(angle) * 0.5 + j * 0.5
        canvas.put(Math.round(x), Math.round(y), j > 0.12 ? '╲' : j < -0.12 ? '╱' : '─', dim(INK.red, fade))
      }
    }
    for (let i = 0; i < 26; i += 1) {
      const x = Math.round(p.x + (hash(i, step) - 0.5) * 44)
      const y = Math.round(p.y + (hash(step, i) - 0.5) * 13)
      const ch = '░▒▓'[Math.floor(hash(i, step + 3) * 3)]!
      const length = 2 + Math.floor(hash(i, step + 9) * 6)
      for (let q = 0; q < length; q += 1) canvas.put(x + q, y, ch, dim(INK.red, 0.35 + 0.4 * fade))
    }
  }
}

/** 波紋（R175）。3 本の輪を 0.12 秒ずつ遅らせて広げる */
function drawRings(canvas: Canvas, shot: Shot, at: ReadonlyMap<string, Point>): void {
  for (const h of shot.hits) {
    const p = at.get(h.who)
    if (p === undefined || (shot.finale !== null && h.who === shot.finale.hit.who && isFinale(h.kind))) continue
    for (const lag of [0, 0.12, 0.24]) {
      const a = since(h.start, shot.ms) - lag
      if (a <= 0 || a >= 0.66) continue
      const r = 5 + a * (h.level === 'large' ? 34 : 20)
      const ink = dim(h.level === 'failure' ? INK.red : hsv(0.85 + a + lag * 2, 0.85, 1), 1 - a / 0.66)
      const n = Math.max(12, Math.ceil(r * 7))
      for (let i = 0; i < n; i += 1) canvas.dot(p.x + Math.cos((i / n) * Math.PI * 2) * r, p.y + Math.sin((i / n) * Math.PI * 2) * r * 0.5, ink)
    }
  }
}

/**
 * 凡例（R174）。幅に入らないときは、区切りの空白を詰め、それでも入らなければ線の部分を省く（R112）。
 * 動きを減らす設定では ✦ を流さないので、Live を出さない
 */
export function legendOf(width: number, look: Look): Run[] {
  const entry = (mark: string, ink: Rgb, name: string): Run[] => [{ text: mark, color: hexOf(ink), isBold: true }, { text: ` ${name}`, color: hexOf(INK.sub) }]
  const nodes = [
    entry(look.isSprite ? '▛█▜' : GLYPHS.main, KIND_INK.main, 'main'),
    entry(look.isSprite ? '◖▀◗' : GLYPHS.session, KIND_INK.session, 'Session'),
    entry(look.isSprite ? '▟█▙' : GLYPHS.agent, KIND_INK.agent, 'Agent'),
    entry('◆', KIND_INK.file, 'File'),
  ]
  const edges = [entry('▓▒░', INK.orange, 'Write'), entry('░▒▓', INK.cyan, 'Read'), ...(look.isStill ? [] : [entry('✦', INK.yellow, 'Live')])]
  const join = (groups: Run[][], sep: string): Run[] => groups.flatMap((g, i) => (i === 0 ? g : [{ text: sep }, ...g]))
  const tries = [join([...nodes, ...edges], '  '), join([...nodes, ...edges], ' '), join(nodes, '  '), join(nodes, ' ')]
  return tries.find(runs => cellsOf(runs.map(r => r.text).join('')) <= width) ?? tries[tries.length - 1]!
}
