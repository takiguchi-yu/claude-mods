import type { AgentInfo, AgentStatus, On } from 'claude-code'
import { expect, mock, test, type TestBody, type TestOptions } from 'claude-code/testing'

import {
  actors,
  advance,
  agentCount,
  assemble,
  beginPlay,
  canDress,
  canPlay,
  celebrate,
  type Crew,
  DEFAULT_TIMING,
  disengage,
  beginSwap,
  canFlourish,
  dress,
  DOZE_FRAMES,
  engage,
  flourish,
  isVisible,
  join,
  lineUp,
  MAIN,
  MAX_AGENTS,
  type Member,
  nap,
  PARADE_CHANCE,
  poke,
  rejoice,
  release,
  setMain,
  settleAway,
  STARTLE_FRAMES,
  squeeze,
  startPlay,
  sync,
  timingOf,
  unsqueeze,
  wantsMain,
  wield,
} from '../hooks/crew'
import { minColumnsOf } from '../hooks/room'
import { begin, record, slot, TRAIL } from '../hooks/parade'
import { decay, grab, type Grip, PROP_COLORS, PROP_FRAMES, PROP_GAP, propFor, type PropId, propPixels, reach, relax, retake, runsTests, spanOf, SWAP_FRAMES } from '../hooks/props'
import { MOTIONS } from '../hooks/motions'
import { follow, newsOf, type TaskNews } from '../hooks/tasks'
import { FRIENDS, MASCOT_HEIGHT, type MascotId, MASCOTS } from '../hooks/mascots'
import { appear, elapse, fadeOut, FADE_FRAMES, GONE, HERE, LEAP_FRAMES, retreat } from '../hooks/presence'
import { type Actor, BANG_COLOR, bubbleReach, ORANGE, paint, SPRITE_ROWS } from '../hooks/sprite'
import { poseOf, setOff, start, step, type Wanderer } from '../hooks/wander'
import { CRASH_FRAMES, MIN_RIDE, RISE_FRAMES, SPIN_EVERY, type Surf, surfLook, SURF_PACE, surfPixels, SWELL_FRAMES } from '../hooks/surf'
import { PLAY_CHANCE, playable } from '../hooks/play'
import { type Butterfly, butterflyPixels, CHASE_MAX, CHASE_MIN, GAP, LAND_FRAMES, launch, MIN_CHASE, PERCH_FRAMES, TAKEOFF_FRAMES, WATCH_FRAMES, WIDTH } from '../hooks/butterfly'
import { CHEER_FRAMES, confettiPixels, HOP_FRAMES, hopLift } from '../hooks/cheer'
import { DIZZY_FRAMES, DUST_FRAMES, FALL_FRAMES, flatten, settle, SPRING_FRAMES, type Squash, stirPixels, weightPixels } from '../hooks/squash'
import { BUBBLE_REACH, bubblePixels, drowse, type Nap, POP_FRAMES } from '../hooks/doze'
import { chooseOutfit, OUTFIT_CHANCE, OUTFIT_COLOR, OUTFIT_HOLD, type OutfitId, outfitLook } from '../hooks/outfits'
import { BOW_FRAMES, cue, cutShort, HOLD_FRAMES, parseTrick, perform, PERFORM_CAP, type Show, type TrickId, TRICKS, WAIT_FRAMES } from '../hooks/tricks'

const PLUGIN = 'clawd-wander'
/** 何千コマも回すテストの時間制限。既定の 5 秒では足りない（空いているときで 2.5〜12 秒、ほかの作業で混んでいるとその 2 倍） */
const HEAVY_TIMEOUT_MS = 60_000
const BLUE = 0x6a9bcc

const bandProps = (isWorking: boolean, bodyColumns = 40) => ({
  hasSurvey: false,
  isCollapsed: false,
  isWorking,
  maxRows: 10,
  bodyColumns,
  scroll: { offset: 0, bodyRows: 10 },
  view: {},
})

/**
 * 実際の帯を使うテストの設定。ひとり遊びと飾りは乱数で決まり、テストから乱数は決められないので止める
 * 帯の幅は 40〜100 桁で描くので、狭いと隠す境目も 0 にする（.scratch/narrow/spec.md の R5）
 * （偶然の遊びで道具が隠れたり、飾りの白で色が増えたりしないように。.scratch/play/spec.md の R5・.scratch/outfits/spec.md の R3）
 */
const STEADY = { options: { min_columns: 0, play: false, outfits: false } }

const band = (isWorking: boolean, bodyColumns = 40) => ({
  plugin: PLUGIN,
  component: 'AbovePrompt' as const,
  props: bandProps(isWorking, bodyColumns),
})

const clawd = (x: number, overrides: Partial<Actor> = {}): Actor => ({
  mascot: 'clawd',
  x,
  facing: 'front',
  pose: 'stand',
  color: ORANGE,
  ...overrides,
})

// clawd-wander が読むのは id と status だけ。残りは型を満たすための値
const agent = (id: string, status: AgentStatus): AgentInfo => ({
  id,
  description: id,
  type: 'Explore',
  status,
  kind: 'local_agent',
  taskStatus: status === 'waiting' || status === 'idle' ? 'running' : status,
  label: id,
  startTime: 0,
  cwd: '/',
  tokenCount: 0,
  tokenSamples: [],
  hasRow: false,
})

/** 決まった順に値を返す乱数の代わり。尽きたら 0 */
const seq = (...values: number[]) => () => values.shift() ?? 0

/** n コマ進める（乱数は固定） */
const advanceBy = (crew: Crew, frames: number, canvas = 100): Crew => {
  let next = crew
  for (let i = 0; i < frames; i += 1) next = advance(next, canvas, () => 0.5)
  return next
}

/** 帯の下（エンジンとほかの mod）の代わりに、目印の Box を描く */
function beneath(on: On) {
  on('ui.render', async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    return Box({ key: 'beneath', children: [Text({ children: ['beneath'] })] })
  })
}

/** Raster の cells を、行ごとの文字列と色ごとのセル数に戻す */
function decode(cells: string, columns: number) {
  const binary = atob(cells)
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0))
  const words = new Uint32Array(bytes.buffer)
  const lines: string[] = []
  const colors = new Map<number, number>()
  for (let row = 0; row < words.length / 3 / columns; row += 1) {
    let line = ''
    for (let col = 0; col < columns; col += 1) {
      const at = (row * columns + col) * 3
      line += String.fromCodePoint(words[at]!)
      if (words[at] !== 0x20) colors.set(words[at + 1]!, (colors.get(words[at + 1]!) ?? 0) + 1)
    }
    lines.push(line)
  }
  return { lines, colors }
}

/** cells に使われている色（文字の色と背景の色。端末の既定の色を除く） */
function cellColors(cells: string): Set<number> {
  const words = new Uint32Array(Uint8Array.from(atob(cells), c => c.charCodeAt(0)).buffer)
  const used = new Set<number>()
  for (let at = 0; at < words.length; at += 3) {
    if (words[at] === 0x20) continue
    for (const color of [words[at + 1]!, words[at + 2]!]) if (color !== 0x01000000) used.add(color)
  }
  return used
}

/** 象限ブロック文字の行を、ピクセルの行（1 文字 = 横 2 × 縦 2）に戻す */
function pixels(lines: string[]): boolean[][] {
  const QUADRANTS = ' ▗▖▄▝▐▞▟▘▚▌▙▀▜▛█'
  return lines.flatMap(line => {
    const top: boolean[] = []
    const bottom: boolean[] = []
    for (const ch of line) {
      const bits = QUADRANTS.indexOf(ch)
      top.push((bits & 8) !== 0, (bits & 4) !== 0)
      bottom.push((bits & 2) !== 0, (bits & 1) !== 0)
    }
    return [top, bottom]
  })
}

// ---- 絵 ---------------------------------------------------------------------

test('正面・直立の Clawd は起動画面のロゴと同じ形で、1 ピクセル下げて描く', () => {
  const logo = pixels([' ▐▛███▜▌ ', '▝▜█████▛▘', '  ▘▘ ▝▝  '])
  const drawn = pixels(decode(paint([clawd(0)], 9), 9).lines)
  expect(drawn[0]!.some(Boolean)).toBe(false)
  expect(drawn.slice(1)).toEqual(logo.slice(0, 5))
})

test('足は帯の最下行の下半分（入力欄の側）に着く', () => {
  for (const pose of ['stand', 'stepA', 'stepB'] as const) {
    const drawn = pixels(decode(paint([clawd(0, { facing: 'right', pose })], 9), 9).lines)
    expect(drawn[drawn.length - 1]!.some(Boolean)).toBe(true)
  }
})

test('奇数ピクセルずらしても形が崩れず、帯の外ははみ出さない', () => {
  const columns = 12
  const right = decode(paint([clawd(2 * columns - MASCOTS.clawd.width, { facing: 'right', pose: 'stepB' })], columns), columns)
  expect(right.lines).toHaveLength(SPRITE_ROWS)
  expect(right.colors.get(ORANGE)).toBeGreaterThan(10)
  const clipped = decode(paint([clawd(2 * columns - 4, { facing: 'left', pose: 'stepA' })], columns), columns)
  expect(clipped.lines.every(line => [...line].length === columns)).toBe(true)
})

test('何体でも 1 枚に描き、それぞれの色で塗る', () => {
  const { colors } = decode(paint([clawd(0), clawd(20, { color: BLUE })], 20), 20)
  expect(colors.get(ORANGE)).toBeGreaterThan(10)
  expect(colors.get(BLUE)).toBeGreaterThan(10)
})

test('薄くするとピクセルが間引かれ、0 で消える', () => {
  const full = decode(paint([clawd(0)], 9), 9).colors.get(ORANGE) ?? 0
  const half = decode(paint([clawd(0, { opacity: 0.5 })], 9), 9).colors.get(ORANGE) ?? 0
  const none = decode(paint([clawd(0, { opacity: 0 })], 9), 9).colors.get(ORANGE) ?? 0
  expect(half).toBeGreaterThan(0)
  expect(half).toBeLessThanOrEqual(full)
  expect(none).toBe(0)
  const fullPx = pixels(decode(paint([clawd(0)], 9), 9).lines).flat().filter(Boolean).length
  const halfPx = pixels(decode(paint([clawd(0, { opacity: 0.5 })], 9), 9).lines).flat().filter(Boolean).length
  expect(halfPx).toBeLessThan(fullPx * 0.7)
  expect(halfPx).toBeGreaterThan(fullPx * 0.3)
})

test('浮かせると足が帯の下端から離れ、上端からはみ出す分は切る', () => {
  const lifted = pixels(decode(paint([clawd(0, { lift: 1 })], 9), 9).lines)
  expect(lifted[lifted.length - 1]!.some(Boolean)).toBe(false)
  const flown = pixels(decode(paint([clawd(0, { lift: 4 })], 9), 9).lines)
  expect(flown.flat().some(Boolean)).toBe(true)
  expect(flown.slice(2).flat().some(Boolean)).toBe(false)
})

test('どのマスコットも高さ 6・幅そろい・足が最下行にあり、歩くと絵が変わる', () => {
  for (const [id, mascot] of Object.entries(MASCOTS)) {
    for (const facing of ['left', 'front', 'right'] as const) {
      for (const pose of ['stand', 'stepA', 'stepB', 'sleep'] as const) {
        const bitmap = mascot.draw(facing, pose)
        expect({ id, rows: bitmap.length }).toEqual({ id, rows: MASCOT_HEIGHT })
        expect({ id, widths: [...new Set(bitmap.map(row => row.length))] }).toEqual({ id, widths: [mascot.width] })
        expect({ id, feet: bitmap[MASCOT_HEIGHT - 1]!.some(Boolean) }).toEqual({ id, feet: true })
      }
    }
    expect({ id, moves: JSON.stringify(mascot.draw('right', 'stepA')) !== JSON.stringify(mascot.draw('right', 'stepB')) })
      .toEqual({ id, moves: true })
  }
})

test('左右で形が違う絵は、左を向くと反転する', () => {
  for (const id of ['dino', 'cat'] as const) {
    const right = MASCOTS[id].draw('right', 'stepA')
    const left = MASCOTS[id].draw('left', 'stepA')
    expect(left).toEqual(right.map(row => [...row].reverse()))
  }
})

test('どのマスコットも 1 枚の帯に描ける', () => {
  const all = (Object.keys(MASCOTS) as MascotId[]).map((mascot, i) => clawd(i * 20, { mascot, color: 0x100000 * (i + 1) }))
  const { colors } = decode(paint(all, 80), 80)
  expect(colors.size).toBe(all.length)
})

// ---- 動き（.scratch/wander/spec.md） -------------------------------------------

/** 再現できる乱数（線形合同法） */
const lcg = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)

const walker = (overrides: Partial<Wanderer> = {}): Wanderer => ({
  x: 50,
  facing: 'right',
  mode: 'walk',
  left: 10,
  gait: 'walk',
  frame: 0,
  ...overrides,
})

/** n コマ歩かせた記録 */
function wanderFor(frames: number, maxX: number, seed = 7): Wanderer[] {
  const random = lcg(seed)
  const trail: Wanderer[] = []
  let w = start()
  for (let i = 0; i < frames; i += 1) {
    w = step(w, maxX, random)
    trail.push(w)
  }
  return trail
}

test('R10・S1・契約 step: 帯の中に収まり、1 コマの移動は 3 ピクセル以内で、左右どちらにも動く', { timeoutMs: HEAVY_TIMEOUT_MS }, () => {
  const maxX = 60
  const trail = wanderFor(20000, maxX)
  let previous = start()
  for (const w of trail) {
    expect(w.x).toBeGreaterThanOrEqual(0)
    expect(w.x).toBeLessThanOrEqual(maxX)
    expect(Math.abs(w.x - previous.x)).toBeLessThanOrEqual(3)
    expect(['walk', 'pause', 'rest']).toContain(w.mode)
    expect(w.left).toBeGreaterThanOrEqual(1)
    previous = w
  }
  const seen = new Set(trail.map(w => w.x))
  expect(seen.has(0)).toBe(true)
  expect(seen.has(maxX)).toBe(true)
})

test('R10: 帯が縮んだら、まず位置をその中に収める', () => {
  const w = step(walker({ x: 100 }), 20, () => 0.5)
  expect(w.x).toBeLessThanOrEqual(20)
})

test('R11: maxX が負なら 0 とみなす', () => {
  expect(step(walker({ x: 5 }), -10, () => 0.5).x).toBe(0)
})

test('S1: 速さどおりに進む（1 コマで、ゆっくりは 1、ふつうは 2、小走りは 3 ピクセル）', () => {
  const moved = (gait: Wanderer['gait']) => {
    let w = walker({ gait, left: 40 })
    for (let i = 0; i < 10; i += 1) w = step(w, 200, () => 0.5)
    return w.x - 50
  }
  expect(moved('stroll')).toBe(10)
  expect(moved('walk')).toBe(20)
  expect(moved('dash')).toBe(30)
})

test('R1・R2: 歩き始めの距離と速さ', () => {
  // 乱数は「遠くまで行くか」「距離」「速さ」の順に使う
  expect(setOff(0, 'right', seq(0, 0, 0), 0)).toMatchObject({ mode: 'walk', left: 8, gait: 'stroll' })
  expect(setOff(0, 'right', seq(0.49, 0.999, 0.74), 0)).toMatchObject({ left: 24, gait: 'walk' })
  expect(setOff(0, 'right', seq(0.5, 0, 0.75), 0)).toMatchObject({ left: 40, gait: 'dash' })
  expect(setOff(0, 'right', seq(0.99, 0.999, 0.99), 0)).toMatchObject({ left: 160, gait: 'dash' })
  // 長い試行で比率を確かめる（遠くまで 50%・小走り 25%・ゆっくり 15%）
  const random = lcg(11)
  const starts = Array.from({ length: 4000 }, () => setOff(0, 'right', random, 0))
  const far = starts.filter(w => w.left >= 40).length / starts.length
  const dash = starts.filter(w => w.gait === 'dash').length / starts.length
  const stroll = starts.filter(w => w.gait === 'stroll').length / starts.length
  expect(Math.abs(far - 0.5)).toBeLessThan(0.03)
  expect(Math.abs(dash - 0.25)).toBeLessThan(0.03)
  expect(Math.abs(stroll - 0.15)).toBeLessThan(0.03)
})

test('R3・S2: 歩き終えたら、振り返ってすぐ歩く・立ち止まる・休むのどれか', () => {
  const finish = (...values: number[]) => step(walker({ left: 1 }), 200, seq(...values))
  const back = finish(0.2, 0, 0, 0.5)
  expect(back).toMatchObject({ mode: 'walk', facing: 'left', x: 52 })
  expect(finish(0.6, 0.5)).toMatchObject({ mode: 'pause', left: 4, facing: 'right' })
  expect(finish(0.9, 0.5)).toMatchObject({ mode: 'rest', left: 20 })
})

test('R4・S5・S8: 立ち止まり・休みが終わると、端では内側を向いて歩き出す', () => {
  const resume = (x: number, mode: 'pause' | 'rest', ...values: number[]) =>
    step(walker({ x, mode, left: 1, facing: 'front' }), 100, seq(...values))
  expect(resume(0, 'pause', 0)).toMatchObject({ mode: 'walk', facing: 'right' })
  expect(resume(100, 'rest', 0)).toMatchObject({ mode: 'walk', facing: 'left' })
  expect(resume(50, 'pause', 0.2)).toMatchObject({ mode: 'walk', facing: 'left' })
  expect(resume(50, 'rest', 0.7)).toMatchObject({ mode: 'walk', facing: 'right' })
})

test('R5・S7: 休みの間は向きだけ変わる', () => {
  const resting = walker({ mode: 'rest', left: 10, facing: 'right' })
  expect(step(resting, 100, () => 0.01)).toMatchObject({ x: 50, facing: 'left', left: 9 })
  expect(step(resting, 100, () => 0.07)).toMatchObject({ x: 50, facing: 'right', left: 9 })
  expect(step(resting, 100, () => 0.12)).toMatchObject({ x: 50, facing: 'front', left: 9 })
  expect(step(resting, 100, () => 0.5)).toMatchObject({ x: 50, facing: 'right', left: 9 })
})

test('R6・S4: 立ち止まりの間は向きも位置も変わらない', () => {
  const pausing = walker({ mode: 'pause', left: 5, facing: 'left' })
  for (const r of [0.01, 0.07, 0.12, 0.5]) {
    expect(step(pausing, 100, () => r)).toMatchObject({ x: 50, facing: 'left', mode: 'pause', left: 4 })
  }
})

test('R7: 脚は 2 ピクセルごとに入れ替わり、止まっている間は直立', () => {
  expect([50, 51, 52, 53, 54].map(x => poseOf(walker({ x })))).toEqual(['stepB', 'stepB', 'stepA', 'stepA', 'stepB'])
  expect(poseOf(walker({ mode: 'pause' }))).toBe('stand')
  expect(poseOf(walker({ mode: 'rest' }))).toBe('stand')
})

test('R8: 向きを変えるまでに歩く距離は、幅 600 ピクセルの帯で平均 55〜100 ピクセル', () => {
  const trail = wanderFor(50000, 600)
  const runs: number[] = []
  let run = 0
  let heading: 'left' | 'right' | null = null
  for (let i = 1; i < trail.length; i += 1) {
    const dx = trail[i]!.x - trail[i - 1]!.x
    if (dx === 0) continue
    const now = dx > 0 ? 'right' : 'left'
    if (heading !== null && now !== heading) {
      runs.push(run)
      run = 0
    }
    heading = now
    run += Math.abs(dx)
  }
  const mean = runs.reduce((a, b) => a + b, 0) / runs.length
  expect(runs.length).toBeGreaterThan(500)
  expect(mean).toBeGreaterThanOrEqual(55)
  expect(mean).toBeLessThanOrEqual(100)
})

test('R9・R13・S3: 端を越えるときは位置を変えずに反転し、残り距離が 1 減る', () => {
  expect(step(walker({ x: 99, gait: 'dash', left: 10 }), 100, () => 0.5)).toMatchObject({ x: 99, facing: 'left', left: 9 })
  expect(step(walker({ x: 0, facing: 'left', left: 10 }), 100, () => 0.5)).toMatchObject({ x: 0, facing: 'right', left: 9 })
  // 幅 0 の帯でも、反転し続けずにやがて立ち止まるか休む
  let w = walker({ x: 0, left: 5 })
  const random = lcg(3)
  const modes = new Set<string>()
  for (let i = 0; i < 200; i += 1) {
    w = step(w, 0, random)
    modes.add(w.mode)
    expect(w.x).toBe(0)
  }
  expect(modes.has('pause') || modes.has('rest')).toBe(true)
})

// ---- 顔ぶれ -----------------------------------------------------------------

test('R2・R11: 仲間は現れかけから始まり、種類・色・位置の割り当ては変わらない', () => {
  // 乱数は 1 体ごとに「種類を選ぶ」「位置を選ぶ」の順に使う
  const two = sync(assemble(), ['a', 'b'], seq(0, 0.5, 0, 0.999), 100)
  expect(two.map(m => m.id)).toEqual([MAIN, 'a', 'b'])
  expect(two.slice(1).map(m => m.presence)).toEqual([
    { kind: 'arriving', left: FADE_FRAMES },
    { kind: 'arriving', left: FADE_FRAMES },
  ])
  expect(two.map(m => m.mascot)).toEqual(['clawd', FRIENDS[0], FRIENDS[1]]) // 2 体目は、まだいない種類から選ぶ
  expect(new Set(two.map(m => m.color)).size).toBe(3)
  expect(two[1]!.wanderer.x).toBe(Math.floor(0.5 * (100 - MASCOTS[FRIENDS[0]!].width + 1)))
  expect(two[2]!.wanderer.x).toBe(100 - MASCOTS[FRIENDS[1]!].width) // 右端ぴったりまで
})

test('R8・S8\'・S12・R10: いる仲間は外れると跳ねてから F コマかけて消え、消えきったら顔ぶれから外れる', () => {
  let crew = sync(assemble(), ['a', 'b'], Math.random, 100)
  crew = advanceBy(crew, FADE_FRAMES) // 2 体ともいるになる
  crew = sync(crew, ['b'], Math.random, 100)
  expect(crew.map(m => [m.id, m.presence.kind])).toEqual([[MAIN, 'gone'], ['a', 'leaping'], ['b', 'here']])
  const kept = crew[2]!
  crew = advanceBy(crew, LEAP_FRAMES + FADE_FRAMES)
  expect(crew.map(m => m.id)).toEqual([MAIN, 'b']) // 本体は外さない
  expect(crew[1]!.color).toBe(kept.color) // 残った仲間の色と種類は変わらない
  expect(crew[1]!.mascot).toBe(kept.mascot)
})

test('全種類がそろうまでは同じ種類が出ない', () => {
  const crew = sync(assemble(), FRIENDS.map((_, i) => `a${i}`), Math.random, 200)
  expect(new Set(crew.slice(1).map(m => m.mascot)).size).toBe(FRIENDS.length)
  const more = sync(crew, [...FRIENDS.map((_, i) => `a${i}`), 'extra'], Math.random, 200)
  expect(FRIENDS).toContain(more[more.length - 1]!.mascot)
})

test('起動の知らせで 1 体増え、ほかの仲間の状態はそのまま', () => {
  let crew = advanceBy(sync(assemble(), ['a', 'b'], () => 0, 100), FADE_FRAMES)
  crew = sync(crew, ['b'], () => 0, 100) // a は跳ねてから消える
  const joined = join(crew, 'c', () => 0.5, 100)
  expect(joined.map(m => [m.id, m.presence.kind])).toEqual([
    [MAIN, 'gone'],
    ['a', 'leaping'],
    ['b', 'here'],
    ['c', 'arriving'],
  ])
  expect(agentCount(joined)).toBe(3)
})

test(`サブエージェントは ${MAX_AGENTS} 体まで`, () => {
  const many = sync(assemble(), Array.from({ length: MAX_AGENTS + 5 }, (_, i) => `a${i}`), () => 0, 100)
  expect(agentCount(many)).toBe(MAX_AGENTS)
})

// ---- 出入り（.scratch/fade-in/spec.md） --------------------------------------

test('R1・S1・S6・R4: 本体は作業が始まると降りながら濃くなって現れ、F コマでいるになる', () => {
  let crew = setMain(assemble(), true)
  expect(crew[0]!.presence).toEqual({ kind: 'arriving', left: FADE_FRAMES })
  const opacities: number[] = []
  const lifts: number[] = []
  for (let i = 0; i < FADE_FRAMES; i += 1) {
    const [main] = actors(crew)
    opacities.push(main!.opacity!)
    lifts.push(main!.lift!)
    crew = advanceBy(crew, 1)
  }
  expect(opacities[0]).toBe(0)
  expect(opacities.every((o, i) => i === 0 || o > opacities[i - 1]!)).toBe(true)
  expect(lifts[0]).toBe(4)
  expect(lifts.every((l, i) => i === 0 || l <= lifts[i - 1]!)).toBe(true)
  expect(crew[0]!.presence).toEqual(HERE)
  expect(actors(crew)[0]!.opacity).toBeUndefined()
})

test('R3・R4・R9・S9: 現れかけの間は歩かず、いるになった次のコマから歩く', () => {
  const walking: Crew = [{ ...assemble()[0]!, wanderer: { x: 50, facing: 'right', mode: 'walk', left: 100, gait: 'walk', frame: 0 } }]
  let crew = setMain(walking, true)
  for (let i = 0; i < FADE_FRAMES; i += 1) {
    crew = advanceBy(crew, 1, 200)
    expect(crew[0]!.wanderer.x).toBe(50)
  }
  expect(crew[0]!.presence).toEqual(HERE)
  crew = advanceBy(crew, 1, 200)
  expect(crew[0]!.wanderer.x).toBe(52)
})

test('R5・S5: 現れかけで引っ込めると、その濃さのまま消え始める', () => {
  let crew = advanceBy(setMain(assemble(), true), 3)
  const before = actors(crew)[0]!.opacity!
  crew = setMain(crew, false)
  expect(crew[0]!.presence).toEqual({ kind: 'leaving', left: 3 })
  expect(Math.abs(actors(crew)[0]!.opacity! - before)).toBeLessThan(1e-9)
  // 現れかけた瞬間（濃さ 0）に引っ込めると、その場でいなくなる
  expect(retreat(appear(GONE))).toEqual(GONE)
})

test('R6・S10: 消えかけで出し直すと、その濃さのまま現れ直す', () => {
  let crew = setMain(advanceBy(setMain(assemble(), true), FADE_FRAMES), false)
  crew = advanceBy(crew, LEAP_FRAMES + 4)
  const before = actors(crew)[0]!.opacity!
  crew = setMain(crew, true)
  expect(crew[0]!.presence).toEqual({ kind: 'arriving', left: 4 })
  expect(Math.abs(actors(crew)[0]!.opacity! - before)).toBeLessThan(1e-9)
  // 仲間も同じ。一覧に戻っても、起動の知らせでも、濃さを飛ばさない
  let agents = setMain(advanceBy(sync(assemble(), ['a'], () => 0, 100), FADE_FRAMES), false)
  agents = advanceBy(sync(agents, [], () => 0, 100), LEAP_FRAMES + 5)
  expect(sync(agents, ['a'], () => 0, 100)[1]!.presence).toEqual({ kind: 'arriving', left: 5 })
  expect(join(agents, 'a', () => 0, 100)[1]!.presence).toEqual({ kind: 'arriving', left: 5 })
  // 消え始めた瞬間（濃さ 1）に出し直すと、そのままいる
  expect(appear(retreat(HERE))).toEqual(HERE)
})

test('R7・R12: 現れかけだけでも描くものがあり、全員いなくなると描かない', () => {
  expect(isVisible(setMain(assemble(), true))).toBe(true)
  const crew = advanceBy(setMain(advanceBy(setMain(assemble(), true), FADE_FRAMES), false), LEAP_FRAMES + FADE_FRAMES)
  expect(isVisible(crew)).toBe(false)
  expect(actors(crew)).toHaveLength(0)
})

test('R8・emotes R1・S8\'・S15: 本体は作業が終わると跳ねてから、浮き上がりながら薄くなって消え、顔ぶれには残る', () => {
  let crew = setMain(advanceBy(setMain(assemble(), true), FADE_FRAMES), false)
  const opacities: number[] = []
  const lifts: number[] = []
  while (isVisible(crew)) {
    const [main] = actors(crew)
    opacities.push(main!.opacity!)
    lifts.push(main!.lift!)
    crew = advanceBy(crew, 1)
  }
  expect(opacities).toHaveLength(LEAP_FRAMES + FADE_FRAMES)
  // 跳ねる 4 コマ: 濃さ 1 のまま 1・2・2・1 ピクセル浮く
  expect(opacities.slice(0, LEAP_FRAMES)).toEqual([1, 1, 1, 1])
  expect(lifts.slice(0, LEAP_FRAMES)).toEqual([1, 1, 1, 1])
  // そのあと F コマで薄くなりながら浮き上がる
  const fading = opacities.slice(LEAP_FRAMES)
  expect(fading[0]).toBe(1)
  expect(fading.every((o, i) => i === 0 || o < fading[i - 1]!)).toBe(true)
  expect(lifts[lifts.length - 1]).toBeGreaterThan(0)
  expect(crew.map(m => m.id)).toEqual([MAIN]) // 本体は消えても残り、次の作業で同じ場所に戻る
})

test('R13: 顔ぶれが空でも、本体を補ってから処理する', () => {
  expect(setMain([], true).map(m => [m.id, m.presence.kind])).toEqual([[MAIN, 'arriving']])
  expect(sync([], ['a'], () => 0, 100).map(m => [m.id, m.presence.kind])).toEqual([
    [MAIN, 'gone'],
    ['a', 'arriving'],
  ])
})

test('S2・S3・S4・S7・S11: 何もしない遷移では状態が変わらない', () => {
  expect(retreat(GONE)).toBe(GONE) // S2
  expect(elapse(GONE)).toBe(GONE) // S3
  const arriving = appear(GONE)
  expect(appear(arriving)).toBe(arriving) // S4
  expect(appear(HERE)).toBe(HERE) // S7
  const leaving = retreat(HERE)
  expect(retreat(leaving)).toBe(leaving) // S11
  expect(elapse(HERE)).toBe(HERE) // S9 の出入りの側
})

test('契約 actors: いない者は含まず、現れかけ・消えかけは正面・直立で濃さ 0〜1・浮き 0〜4', () => {
  const states = [setMain(assemble(), true), setMain(advanceBy(setMain(assemble(), true), FADE_FRAMES), false)]
  for (let crew of states) {
    for (let i = 0; i <= FADE_FRAMES; i += 1) {
      for (const actor of actors(crew)) {
        expect(actor.facing).toBe('front')
        expect(actor.pose).toBe('stand')
        expect(actor.opacity).toBeGreaterThanOrEqual(0)
        expect(actor.opacity).toBeLessThanOrEqual(1)
        expect(actor.lift).toBeGreaterThanOrEqual(0)
        expect(actor.lift).toBeLessThanOrEqual(4)
      }
      expect(actors(crew).length).toBe(crew.filter(m => m.presence.kind !== 'gone').length)
      crew = advanceBy(crew, 1)
      if (crew[0]!.presence.kind === 'here') break
    }
  }
})

// ---- 反応（.scratch/emotes/spec.md） --------------------------------------------

/** 指定した位置で歩いている本体を、作業中にして「いる」まで進めたもの */
const hereMain = (x = 50): Crew =>
  advanceBy(
    setMain([{ ...assemble()[0]!, wanderer: { x, facing: 'right', mode: 'walk', left: 1000, gait: 'walk', frame: 0 } }], true),
    FADE_FRAMES,
    200,
  )

/** 帯の行に、その文字（記号）が描かれているか */
const hasChar = (lines: string[], char: string) => lines.some(line => line.includes(char))
/** ピクセルの列 c が「!」（上 4 つ・1 つ空き・1 つ）で、その左の列が空いているか */
const bangAt = (px: boolean[][], c: number) =>
  [0, 1, 2, 3, 5].every(y => px[y]![c]) && !px[4]![c] && px.every(row => !row[c - 1])
const hasBang = (px: boolean[][]) => px[0]!.some((_, c) => c > 0 && bangAt(px, c))

test('R2・S13・S14: 跳ねている間に出し直すといるに戻り、引っ込めても変わらない', () => {
  const leaping = setMain(hereMain(), false)
  expect(leaping[0]!.presence).toEqual({ kind: 'leaping', left: LEAP_FRAMES })
  expect(setMain(leaping, false)[0]!.presence).toEqual(leaping[0]!.presence)
  expect(setMain(advanceBy(leaping, 2), true)[0]!.presence).toEqual(HERE)
})

test('R3・R4・T2: 失敗すると 2 秒驚き、その間は歩かずに「!」を出す。震えるのは最初の 8 コマだけ', () => {
  let crew = poke(hereMain(), MAIN, true)
  expect(crew[0]!.startle).toBe(20)
  for (let i = 0; i < STARTLE_FRAMES; i += 1) {
    const actor = actors(crew)[0]!
    expect(actor.emote).toEqual({ kind: 'startle' })
    expect(Math.abs(actor.x - 50)).toBe(i < 8 ? 1 : 0)
    crew = advanceBy(crew, 1, 200)
    expect(crew[0]!.wanderer.x).toBe(50)
  }
  expect(actors(crew)[0]!.emote).toBeUndefined()
  crew = advanceBy(crew, 1, 200)
  expect(crew[0]!.wanderer.x).toBe(52) // 驚き終わると、また歩く（T4）
})

test('R5・T3: 活動が 60 秒途切れると居眠りし、小さな寝姿で「Z」が上下する', () => {
  let crew = advanceBy(hereMain(), DOZE_FRAMES - 1, 200)
  expect(actors(crew)[0]!.emote).toBeUndefined()
  crew = advanceBy(crew, 1, 200)
  const x = crew[0]!.wanderer.x
  const highs = new Set<boolean>()
  for (let i = 0; i < 20; i += 1) {
    const actor = actors(crew)[0]!
    expect(actor).toMatchObject({ facing: 'front', pose: 'sleep', emote: { kind: 'doze' } })
    highs.add((actor.emote as { high: boolean }).high)
    crew = advanceBy(crew, 1, 200)
    expect(crew[0]!.wanderer.x).toBe(x)
  }
  expect(highs).toEqual(new Set([true, false]))
  // 寝姿: 高さ 4（上 2 行は空き）、幅は元の 8 割以下、足元は下端、左右は中央
  const litColumns = (bitmap: boolean[][]) => bitmap[0]!.map((_, x) => bitmap.some(row => row[x])).flatMap((on, x) => (on ? [x] : []))
  for (const [id, mascot] of Object.entries(MASCOTS)) {
    const sleep = mascot.draw('front', 'sleep')
    const cols = litColumns(sleep)
    expect({ id, top: sleep.slice(0, 2).some(row => row.some(Boolean)) }).toEqual({ id, top: false })
    expect({ id, feet: sleep[5]!.some(Boolean) }).toEqual({ id, feet: true })
    const span = cols[cols.length - 1]! - cols[0]! + 1
    expect({ id, small: span <= mascot.width * 0.8 }).toEqual({ id, small: true })
    const center = (cols[0]! + cols[cols.length - 1]!) / 2
    expect({ id, centered: Math.abs(center - (mascot.width - 1) / 2) <= 1 }).toEqual({ id, centered: true })
  }
})

const BUBBLE = 0x86bff0
const SPLASH = 0xe8f4ff

test('emotes R14〜R17・S16〜S21・契約 drowse: 眠っている間コマを数え、起きると 4 コマかけて割れ、眠り直すと初めから', () => {
  expect(POP_FRAMES).toBe(4)
  expect(drowse(null, false)).toBeNull() // S16
  expect(drowse(null, true)).toEqual({ kind: 'asleep', age: 0 }) // S17
  expect(drowse({ kind: 'asleep', age: 7 }, true)).toEqual({ kind: 'asleep', age: 8 }) // S18
  expect(drowse({ kind: 'asleep', age: 7 }, false)).toEqual({ kind: 'popped', left: POP_FRAMES }) // S19
  expect(drowse({ kind: 'popped', left: 3 }, false)).toEqual({ kind: 'popped', left: 2 }) // S20
  expect(drowse({ kind: 'popped', left: 1 }, false)).toBeNull() // S20
  expect(drowse({ kind: 'popped', left: 3 }, true)).toEqual({ kind: 'asleep', age: 0 }) // S21
})

test('emotes R14〜R17・S1: 居眠りすると鼻ちょうちんが付き、起きると割れて消える。引っ込められる・押しつぶされると消える', () => {
  const awake = advanceBy(hereMain(), DOZE_FRAMES - 1, 200)
  expect(actors(awake)[0]!.nap).toBeUndefined()
  const dozing = advanceBy(awake, 1, 200)
  expect(actors(dozing)[0]).toMatchObject({ pose: 'sleep', nap: { kind: 'asleep', age: 0 } })
  expect(actors(advanceBy(dozing, 9, 200))[0]!.nap).toEqual({ kind: 'asleep', age: 9 })
  for (const failed of [false, true]) {
    // 起きた（活動・驚き）次のコマで割れ、4 コマで消える
    const woken = advanceBy(poke(dozing, MAIN, failed), 1, 200)
    expect({ failed, asleep: actors(woken)[0]!.pose === 'sleep', nap: actors(woken)[0]!.nap }).toEqual({ failed, asleep: false, nap: { kind: 'popped', left: POP_FRAMES } })
    expect(actors(advanceBy(woken, POP_FRAMES, 200))[0]!.nap).toBeUndefined()
  }
  expect(advance(setMain(dozing, false), 200, () => 0.5)[0]!.nap).toBeNull() // R17: 引っ込められる
  expect(advance(squeeze(dozing, MAIN), 200, () => 0.5)[0]!.nap).toBeNull() // R17: 押しつぶされる
  // 仲間にも付く
  const friend = advanceBy(sync(hereMain(), ['a'], () => 0, 200), FADE_FRAMES + DOZE_FRAMES, 200)
  expect(friend[1]!.nap?.kind).toBe('asleep')
})

test('emotes R15・契約 bubblePixels: 鼻ちょうちんは 16 コマで 1 回ふくらんでしぼみ、マスにそろい、張り出しは BUBBLE_REACH まで', () => {
  for (const left of [30, 31]) {
    const sizes = Array.from({ length: 16 }, (_, age) => bubblePixels({ kind: 'asleep', age }, left).length)
    expect(sizes).toEqual([2, 2, 4, 4, 4, 4, 8, 8, 8, 8, 8, 8, 4, 4, 2, 2])
    expect(bubblePixels({ kind: 'asleep', age: 16 }, left)).toEqual(bubblePixels({ kind: 'asleep', age: 0 }, left))
    for (let age = 0; age < 16; age += 1) {
      const px = bubblePixels({ kind: 'asleep', age }, left)
      expect(px.every(p => p.color === BUBBLE && p.y >= 2 && p.y <= 5)).toBe(true)
      expect(Math.max(...px.map(p => p.x))).toBeLessThan(left - 1) // 顔との間を 1 ピクセル以上空ける
      expect(Math.min(...px.map(p => p.x))).toBeGreaterThanOrEqual(left - BUBBLE_REACH)
      expect(Math.min(...px.map(p => p.x)) % 2).toBe(0)
    }
  }
})

test('emotes R14・R16・paint: どの種類・x の偶奇でも、鼻ちょうちんとしぶきは顔の側（左）に出て、体の塗りを変えない', () => {
  const naps: Nap[] = [{ kind: 'asleep', age: 0 }, { kind: 'asleep', age: 6 }, { kind: 'popped', left: POP_FRAMES }, { kind: 'popped', left: 1 }]
  const ids = Object.keys(MASCOTS) as MascotId[]
  for (const mascot of ids) {
    for (const x of [20, 21]) {
      for (const nap of naps) {
        const pose = nap.kind === 'asleep' ? 'sleep' : 'stand'
        const plain = colorGrid(paint([clawd(x, { mascot, pose })], 40), 40)
        const grid = colorGrid(paint([clawd(x, { mascot, pose, nap })], 40), 40)
        const color = nap.kind === 'asleep' ? BUBBLE : SPLASH
        const at = grid.flatMap(row => row.flatMap((c, i) => (c === color ? [i] : [])))
        const face = Math.min(...plain.flatMap(row => row.flatMap((c, i) => (c === ORANGE ? [i] : []))))
        expect({ mascot, x, nap, seen: at.length > 0, onFaceSide: Math.min(...at) < face }).toEqual({ mascot, x, nap, seen: true, onFaceSide: true })
        expect({ mascot, x, nap, body: grid.map(row => row.map(c => c === ORANGE)) }).toEqual({ mascot, x, nap, body: plain.map(row => row.map(c => c === ORANGE)) })
      }
    }
    // 契約 bubbleReach: いちばんふくらんだときの左端が、絵の左端（x）から bubbleReach より左へ出ない
    const widest = [20, 21].map(x => {
      const grid = colorGrid(paint([clawd(x, { mascot, pose: 'sleep', nap: { kind: 'asleep', age: 6 } })], 40), 40)
      return x - Math.min(...grid.flatMap(row => row.flatMap((c, i) => (c === BUBBLE ? [i] : []))))
    })
    expect({ mascot, reach: bubbleReach(mascot) }).toEqual({ mascot, reach: Math.max(0, ...widest) })
  }
  // 頭が右を向く絵（恐竜・ネコ）も、寝姿は向きによらず同じ絵（頭が左）
  for (const mascot of ids) expect(MASCOTS[mascot].draw('left', 'sleep')).toEqual(MASCOTS[mascot].draw('right', 'sleep'))
})

test('R6: 活動があると居眠りから起きる', () => {
  const dozing = advanceBy(hereMain(), DOZE_FRAMES, 200)
  const awake = poke(dozing, MAIN, false)
  expect(awake[0]!.idle).toBe(0)
  expect(actors(awake)[0]!.emote).toBeUndefined()
})

test('R7: 居眠り中に失敗すると、驚きを描く', () => {
  const dozing = advanceBy(hereMain(), DOZE_FRAMES, 200)
  expect(actors(poke(dozing, MAIN, true))[0]!.emote).toEqual({ kind: 'startle' })
})

test('R8・T1: 出入りの途中は驚きも居眠りも描かない', () => {
  const arriving = setMain(assemble(), true)
  expect(poke(arriving, MAIN, true)[0]!.startle).toBe(0)
  expect(actors(poke(arriving, MAIN, true))[0]!.emote).toBeUndefined()
  let leaving = setMain(advanceBy(hereMain(), DOZE_FRAMES, 200), false)
  for (let i = 0; i < LEAP_FRAMES + FADE_FRAMES - 1; i += 1) {
    expect(actors(leaving)[0]!.emote).toBeUndefined()
    leaving = advanceBy(leaving, 1, 200)
  }
})

test('R10: 顔ぶれにいない id の失敗では、誰も驚かない', () => {
  const crew = hereMain()
  expect(poke(crew, 'nobody', true)).toEqual(crew)
})

test('契約 Actor.emote: 記号は絵の右端の塗りから 1 ピクセル以上空けて描き（! はドット絵、zZ は文字）、帯からはみ出さない', () => {
  const rightEdge = (bitmap: boolean[][]) => Math.max(...bitmap.map(row => row.lastIndexOf(true)))
  const columnAfter = (x: number, bitmap: boolean[][]) => Math.ceil((x + rightEdge(bitmap) + 2) / 2)
  const charAt = (lines: string[], row: number, col: number) => [...lines[row]!][col]
  // 驚き: 絵の右端の塗りから 1 ピクセル空けて、ドット絵の「!」
  const stand = MASCOTS.clawd.draw('front', 'stand')
  const bang = pixels(decode(paint([clawd(0, { emote: { kind: 'startle' } })], 11), 11).lines)
  expect(bangAt(bang, rightEdge(stand) + 2)).toBe(true)
  // 居眠り: 「z」とその右上に「Z」。high で 1 行上。絵の塗りとは重ならない（位置が奇数でも偶数でも）
  const sleep = MASCOTS.clawd.draw('front', 'sleep')
  for (const x of [0, 1]) {
    const col = columnAfter(x, sleep)
    expect(col * 2).toBeGreaterThan(x + rightEdge(sleep))
    const dozing = (high: boolean) => decode(paint([clawd(x, { pose: 'sleep', emote: { kind: 'doze', high } })], 13), 13).lines
    const high = dozing(true)
    const low = dozing(false)
    expect([charAt(high, 1, col), charAt(high, 0, col + 1)]).toEqual(['z', 'Z'])
    expect([charAt(low, 2, col), charAt(low, 1, col + 1)]).toEqual(['z', 'Z'])
  }
  // 帯の右端では記号は描かれないだけで、行の長さは変わらない
  const edge = decode(paint([clawd(2, { emote: { kind: 'startle' } })], 10), 10)
  expect(edge.lines.every(line => [...line].length === 10)).toBe(true)
})

test('emotes の R4: 「!」は持ち主の色ではなく赤で描く', () => {
  const cells = paint([clawd(0, { emote: { kind: 'startle' } })], 16)
  expect(cellColors(cells).has(BANG_COLOR)).toBe(true)
  expect(BANG_COLOR).toBe(0xe04f4f)
  // 「!」の列（絵の右端の塗り 16 + 2 = 18 ピクセル目 → マス 9）は赤で、本体の橙は混ざらない
  const words = new Uint32Array(Uint8Array.from(atob(cells), c => c.charCodeAt(0)).buffer)
  for (let row = 0; row < SPRITE_ROWS; row += 1) {
    const at = (row * 16 + 9) * 3
    if (words[at] !== 0x20) expect(words[at + 1]).toBe(BANG_COLOR)
  }
})

test('register: ツールの呼び出しが失敗すると、本体が「!」を出す', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  on('tool.call', async () => ({ deny: 'refused by the test' }) as never)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 40), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  expect(hasBang(pixels(decode(frames[frames.length - 1]!, 40).lines))).toBe(false)
  await $.tool.call({ tool: 'Read', file_path: 'a.md' })
  await clock.advance(200)
  expect(hasBang(pixels(decode(frames[frames.length - 1]!, 40).lines))).toBe(true)
  await ui.unmount()
})

// ---- 道具（.scratch/props/spec.md） -------------------------------------------

const litCount = (lines: string[]) => pixels(lines).flat().filter(Boolean).length

test('契約 propFor・R1・R2・R3・R17〜R20: ツール名（と Bash のコマンド）から道具を決める', () => {
  for (const tool of ['Edit', 'MultiEdit', 'NotebookEdit']) expect(propFor(tool)).toBe('hammer')
  for (const tool of ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch']) expect(propFor(tool)).toBe('magnifier')
  expect(propFor('Agent')).toBe('flag') // R17
  for (const tool of ['Monitor', 'ScheduleWakeup']) expect(propFor(tool)).toBe('hourglass') // R18
  expect(propFor('Write')).toBe('pencil') // R19
  expect(propFor('Bash', 'npm test')).toBe('flask') // R20
  for (const tool of ['Bash', 'AskUserQuestion', 'mcp__x__y', 'toString', 'constructor']) expect(propFor(tool)).toBeNull()
  expect(propFor('Bash', 'git status')).toBeNull()
  expect(propFor('Bash', 42)).toBeNull() // コマンドが文字列でなければテストではない
  expect(propFor('Read', 'npm test')).toBe('magnifier') // Bash 以外ではコマンドを見ない
})

test('R20: テストを走らせるコマンドの判定', () => {
  const tests = [
    'npm test',
    'go test ./...',
    'cargo test --release',
    'claude plugin test clawd-wander',
    'make test',
    'pytest -q',
    'npx vitest run',
    'python -m pytest tests/',
    'bunx jest --watch=false',
    'cd app && npm test',
    'git status; yarn test',
    'npm run build | tee log && rspec',
    'CI=1 npm test',
    'npm test -- -t "renders"',
    'vendor/bin/phpunit', // パス付きのテストの実行コマンド
    './node_modules/.bin/jest --ci',
    'npm run test:unit', // test: で始まるスクリプト
    'pnpm test:e2e',
    "cat > t.txt <<'EOF'\nhello\nEOF\nnpm test", // heredoc のあとのコマンドは数える
    "cat <<'EOF' | pytest -\nx\nEOF", // heredoc の始まりの行の残りは数える
    'cat <<< "hello"\nnpm test', // ヒアストリング <<< は heredoc ではない
    '(cd app && npm test)', // 括弧でも区切る
    'npx jest@29 --ci', // バージョン付きの名前
    'tox -e py311', // 2026-10-08 に追加した名前
    'uvx tox',
    'cargo nextest run',
    'node --test', // --test
    'LC_ALL=C npm test', // 先頭の環境変数の設定は飛ばす
    'mkdir -p out && pytest', // 除外するコマンドの区切りのあとは数える
  ]
  const others = [
    'ls',
    'git status',
    'test -f a.txt',
    'cat tests/a.test.ts',
    'echo contest',
    'npm run build',
    'grep -r test src',
    'echo test',
    'rg test',
    'git commit -m "run test now"', // 引用符の中は数えない
    "gh pr create --title 'add test' --body 'see jest'",
    "cat > t.py <<'EOF'\nimport unittest\nEOF", // heredoc の本文は数えない
    "gh pr create --body-file - <<'EOF'\n- [ ] run the test suite\nEOF",
    'git commit -m "$(cat <<\'EOF\'\nfix "run the test suite" hang\nEOF\n)"',
    'cat <<-EOF\n\trun test now\n\tEOF',
    'if test -f a; then echo ok; fi', // if・! のあとの test はシェルの条件判定
    '! test -f a',
    'git commit -m "first line \\\nrun the test suite"', // 引用符の中の \ と改行
    'npm run build & echo test', // 単独の & でも区切る
    '',
    'mkdir test', // ファイル・ブランチの名前を扱うだけのコマンド
    'cd test && ls',
    'git checkout test',
    'git grep test',
    'rm -rf test',
    'touch test',
    'LC_ALL=C grep -r test src', // 先頭の環境変数の設定を飛ばして 1 語目を見る
    'pip install pytest', // 道具を入れる・外すだけ
    'python -m pip install pytest',
    'npm i -D vitest',
    'npm install --save-dev jest',
    'yarn add -D jest',
    'cargo install cargo-nextest',
    'composer require --dev phpunit/phpunit',
  ]
  expect(tests.filter(c => !runsTests(c))).toEqual([])
  expect(others.filter(c => runsTests(c))).toEqual([])
})

const FLAG_RED = 0xe04f4f
const FLASK_GLASS = 0xc8d0d8
const FLASK_LIQUID = 0x5cd67a
const PENCIL_YELLOW = 0xf2c94c
const HOURGLASS_FRAME = 0xb08850

test('R22・契約 propPixels: どの道具も、動きの 1 周の間、道具の色だけで塗る', () => {
  const owner = 0x123456
  const colorsOf = (kind: PropId) =>
    new Set(MOTIONS[kind].frames.flatMap((_, beat) => propPixels(kind, 'right', owner, beat).flat().filter(color => color !== null)))
  expect(colorsOf('hammer')).toEqual(new Set([0x5a606b, 0xd6a86e, 0xffd83d])) // 頭・柄・火花
  expect(colorsOf('magnifier')).toEqual(new Set([0xc0c6cc, 0xa0703c, 0xffd83d, 0xffffff])) // 縁・柄・光
  expect(colorsOf('flag')).toEqual(new Set([0x9a9a9a, FLAG_RED, 0xb83a3a])) // 竿・布・布の影
  expect(colorsOf('flask')).toEqual(new Set([FLASK_GLASS, FLASK_LIQUID, 0xa6f0b5])) // ガラス・液体・泡
  expect(colorsOf('pencil')).toEqual(new Set([0xf08fa8, PENCIL_YELLOW, 0xe8b98a, 0x4a90d9])) // 消しゴム・軸・削った木・線
  expect(colorsOf('hourglass')).toEqual(new Set([HOURGLASS_FRAME, 0xf2d27a, 0xdcd1a8, FLASK_GLASS])) // 枠・砂・半分の砂・空のガラス
  // どこにも使っていない色は残さない
  const used = new Set(KINDS.flatMap(kind => MOTIONS[kind].frames.flatMap(frame => [...frame.join('')])))
  expect(Object.keys(PROP_COLORS).filter(c => !used.has(c))).toEqual([])
})

test('R22: 1 マスがちょうど 2 色で空きが無ければ、多いほうを文字の色、少ないほうを背景の色にする', () => {
  // 本体（x = 0、右向き）がフラスコを持つ。フラスコの胴（4・5 行目）でガラスと液体が 1 マスに入る
  const cells = paint([clawd(0, { facing: 'right', pose: 'stepA', prop: { kind: 'flask', side: 'right', beat: 0 } })], 16)
  const words = new Uint32Array(Uint8Array.from(atob(cells), c => c.charCodeAt(0)).buffer)
  const pairs = new Set<string>()
  for (let at = 0; at < words.length; at += 3) if (words[at + 2] !== 0x01000000) pairs.add(`${words[at + 1]!.toString(16)}/${words[at + 2]!.toString(16)}`)
  expect([...pairs].some(pair => pair.split('/').sort().join('/') === [FLASK_GLASS, FLASK_LIQUID].map(c => c.toString(16)).sort().join('/'))).toBe(true)
  // 本体だけのマスは今までどおり背景を塗らない
  const plain = new Uint32Array(Uint8Array.from(atob(paint([clawd(0)], 16)), c => c.charCodeAt(0)).buffer)
  expect([...plain].filter((_, i) => i % 3 === 2).every(color => color === 0x01000000)).toBe(true)
})

test('R1・R2・S1・S5・契約 wield: 呼び出し元だけが持ち、使っている数が増え、途切れは 0 に戻る', () => {
  const crew = advanceBy(sync(advanceBy(hereMain(), 50, 200), ['a'], () => 0, 200), FADE_FRAMES + 30, 200)
  expect(crew[1]!.idle).toBeGreaterThan(0)
  const snapshot = JSON.stringify(crew)
  const held = wield(crew, 'a', 'Edit')
  release(crew, 'a', 'Edit')
  expect(JSON.stringify(crew)).toBe(snapshot) // crew を変更しない
  expect(held[1]!.prop).toEqual({ kind: 'hammer', using: 1, left: PROP_FRAMES, held: 0, next: null }) // S1
  expect(held[1]!.idle).toBe(0)
  expect(held[0]!.prop).toBeNull()
  // S5・S14: 持ち替えてから 1.5 秒たつまでは、今の道具のまま持ち替えを待つ（R23）
  expect(wield(held, 'a', 'Grep')[1]!.prop).toEqual({ kind: 'hammer', using: 2, left: PROP_FRAMES, held: 0, next: 'magnifier' })
})

test('R3・R10: 対応しないツールや、いない id では、始まりも終わりも何も変えない', () => {
  const held = wield(hereMain(), MAIN, 'Edit')
  expect(wield(held, MAIN, 'Bash')).toBe(held)
  expect(release(held, MAIN, 'Bash')).toBe(held)
  expect(wield(held, 'nobody', 'Edit')).toEqual(held)
  expect(release(held, 'nobody', 'Edit')).toEqual(held)
})

test('R11・S2・S6・S10・契約 release: 終わると使っている数が減り（0 より下げない）、残りが 100 コマになる', () => {
  expect(PROP_FRAMES).toBe(100)
  const twice = wield(wield(hereMain(), MAIN, 'Read'), MAIN, 'Read')
  expect(release(twice, MAIN, 'Read')[0]!.prop).toEqual({ kind: 'magnifier', using: 1, left: PROP_FRAMES, held: 0, next: null }) // S6 n ≥ 2
  const busy = advanceBy(wield(hereMain(), MAIN, 'Edit'), 30, 200)
  expect(busy[0]!.idle).toBeGreaterThan(0)
  const once = release(busy, MAIN, 'Edit')
  expect(once[0]!.prop).toEqual({ kind: 'hammer', using: 0, left: PROP_FRAMES, held: 30, next: null }) // S6 n = 1
  expect(once[0]!.idle).toBe(0) // 途切れも 0 に戻る
  expect(release(hereMain(), MAIN, 'Grep')[0]!.prop).toEqual({ kind: 'magnifier', using: 0, left: PROP_FRAMES, held: 0, next: null }) // S2
  const lingering = advanceBy(once, 40, 200)
  expect(release(lingering, MAIN, 'Read')[0]!.prop).toEqual({ kind: 'magnifier', using: 0, left: PROP_FRAMES, held: 0, next: null }) // S10・S16 持ち替えて数え直す
})

test('R12・S7・S9: 使っている間は何コマ進んでも残りが減らず、余韻の途中で始まれば使用中に戻る', () => {
  const using = advanceBy(wield(hereMain(), MAIN, 'WebFetch'), PROP_FRAMES * 3, 200)
  expect(using[0]!.prop).toEqual({ kind: 'magnifier', using: 1, left: PROP_FRAMES, held: PROP_FRAMES * 3, next: null }) // S7
  const lingering = advanceBy(release(using, MAIN, 'WebFetch'), 60, 200)
  expect(lingering[0]!.prop).toEqual({ kind: 'magnifier', using: 0, left: PROP_FRAMES - 60, held: PROP_FRAMES * 3 + 60, next: null })
  expect(wield(lingering, MAIN, 'Edit')[0]!.prop).toEqual({ kind: 'hammer', using: 1, left: PROP_FRAMES, held: 0, next: null }) // S9・S16
})

test('R4・S3・S11: 使い終えてから 100 コマで道具をしまう', () => {
  const done = release(wield(hereMain(), MAIN, 'Read'), MAIN, 'Read')
  expect(advanceBy(done, PROP_FRAMES - 1, 200)[0]!.prop).toEqual({ kind: 'magnifier', using: 0, left: 1, held: PROP_FRAMES - 1, next: null })
  expect(advanceBy(done, PROP_FRAMES, 200)[0]!.prop).toBeNull()
  expect(advanceBy(hereMain(), 1, 200)[0]!.prop).toBeNull() // S3
})

test('契約 grab・relax・decay・Grip: 数は 0 より下がらず、残りは使い終えてから 1 コマずつ減る', () => {
  const g = grab(null, 'hammer')
  expect(g).toEqual({ kind: 'hammer', using: 1, left: PROP_FRAMES, held: 0, next: null })
  expect(grab(g, 'magnifier')).toEqual({ kind: 'hammer', using: 2, left: PROP_FRAMES, held: 0, next: 'magnifier' })
  expect(relax(null, 'hammer')).toEqual({ kind: 'hammer', using: 0, left: PROP_FRAMES, held: 0, next: null })
  expect(relax(relax(g, 'hammer'), 'hammer')).toEqual({ kind: 'hammer', using: 0, left: PROP_FRAMES, held: 0, next: null }) // 0 より下げない
  expect(grab(g, 'hammer', 30).left).toBe(30) // 残りは frames で決める（config の R2）
  expect(relax(g, 'hammer', 30).left).toBe(30)
  expect(decay(g)).toEqual({ ...g, held: 1 }) // 使っている間は残りを減らさない
  const lingering = { kind: 'hammer', using: 0, left: 2, held: 40, next: null } as const
  expect(decay(lingering)).toEqual({ ...lingering, held: 41, left: 1 }) // 使い終えても、動きのコマは進む
  expect(decay({ ...lingering, left: 1 })).toBeNull()
  expect(decay(null)).toBeNull()
  expect(g).toEqual({ kind: 'hammer', using: 1, left: PROP_FRAMES, held: 0, next: null }) // 引数を変更しない
})

test('R29・契約 PROP_GAP・spanOf・reach: 張り出しは、持っていなければ 0、持っていれば 1 ＋ 動きも含めた最大の幅', () => {
  expect(PROP_GAP).toBe(1)
  expect(reach(null)).toBe(0)
  for (const [kind, span] of [['hammer', 8], ['magnifier', 9], ['pencil', 8], ['flag', 6], ['flask', 6], ['hourglass', 6]] as const) {
    expect({ kind, span: spanOf(kind) }).toEqual({ kind, span })
    // どのコマでも同じ
    for (let held = 0; held < 15; held += 1) expect(reach({ ...grab(null, kind), held })).toBe(1 + span)
  }
})

test('R14・R15・S4・S8・S12: 消えきるとしまい、消えきっている 1 体には持たせない', () => {
  const vanish = (crew: Crew) => advanceBy(setMain(crew, false), LEAP_FRAMES + FADE_FRAMES, 200)
  const using = vanish(wield(hereMain(), MAIN, 'Edit'))
  expect(using[0]!.presence).toEqual(GONE)
  expect(using[0]!.prop).toBeNull() // S8: 終わりが届かないまま消えきっても、持ちっぱなしにならない
  expect(vanish(release(wield(hereMain(), MAIN, 'Edit'), MAIN, 'Edit'))[0]!.prop).toBeNull() // S12
  expect(vanish(hereMain())[0]!.prop).toBeNull() // S4
  expect(wield(using, MAIN, 'Edit')[0]!.prop).toBeNull() // R15
  expect(release(using, MAIN, 'Edit')[0]!.prop).toBeNull()
  // 現れかけたばかりで引っ込めると、その場で消えきる。そのときも道具をしまう
  expect(setMain(wield(setMain(assemble(), true), MAIN, 'Edit'), false)[0]!).toMatchObject({ presence: GONE, prop: null })
})

test('R5・T4: 右向きは右に、左向きは左に反転して、絵の端から 1 ピクセル空けて描く', () => {
  const right = actors(wield(hereMain(), MAIN, 'Edit'))[0]!
  expect(right.prop).toMatchObject({ kind: 'hammer', side: 'right' })
  const leftCrew: Crew = [{ ...wield(hereMain(), MAIN, 'Read')[0]!, wanderer: { x: 50, facing: 'left', mode: 'rest', left: 50, gait: 'walk', frame: 0 } }]
  expect(actors(leftCrew)[0]!.prop).toMatchObject({ kind: 'magnifier', side: 'left' })

  const stand = MASCOTS.clawd.draw('right', 'stepA')
  const lit = stand.flatMap(row => row.flatMap((on, i) => (on ? [i] : [])))
  // 右: ハンマーの頭（上 2 行・幅 5）が右端の塗り + 2 から始まる
  const r = pixels(decode(paint([clawd(0, { facing: 'right', pose: 'stepA', prop: { kind: 'hammer', side: 'right', beat: 0 } })], 20), 20).lines)
  const hx = Math.max(...lit) + 2
  expect([0, 1, 2, 3, 4].map(dx => r[0]![hx + dx])).toEqual([true, true, true, true, true])
  expect(r[0]![hx - 1]).toBe(false)
  // 左: 反転した虫めがね（柄が左下）が左端の塗り − 1 で終わる
  const l = pixels(decode(paint([clawd(20, { facing: 'left', pose: 'stepA', prop: { kind: 'magnifier', side: 'left', beat: 0 } })], 20), 20).lines)
  const mx = 20 + Math.min(...lit) - 1 - 6
  expect(l[5]![mx]).toBe(true) // 反転した柄の先
  expect(l[1]![mx + 5]).toBe(true) // レンズの右端
  expect(l[1]![mx + 6]).toBe(false) // 絵との間は 1 ピクセル空く
})

test('R21: 向いている側で帯からはみ出すときは、反対の手に持ち替えて切らずに描く', () => {
  const held = (x: number, facing: 'left' | 'right', side: 'left' | 'right') =>
    clawd(x, { facing, pose: 'stepA', prop: { kind: 'hammer', side, beat: 0 } })
  const draw = (actor: Actor, columns: number) => pixels(decode(paint([actor], columns), columns).lines)
  // 左端で左を向くと、右の手に（右に持つ向きの絵で）持つ
  expect(draw(held(0, 'left', 'left'), 20)).toEqual(draw(held(0, 'left', 'right'), 20))
  // 右端で右を向くと、左の手に持つ（帯は 40 ピクセル、絵の幅は 18）
  expect(draw(held(22, 'right', 'right'), 20)).toEqual(draw(held(22, 'right', 'left'), 20))
  // 収まるときは向いている側のまま
  expect(draw(held(10, 'left', 'left'), 20)).not.toEqual(draw(held(10, 'left', 'right'), 20))
  // どちらにも収まらない狭い帯（20 ピクセル）では、向いている側（右）に描いてはみ出す分を切る。
  // ハンマーの頭（1 行目）が右端の列 19 にだけ残り、絵の左の空き列 0 には描かない
  const narrow = draw(held(1, 'right', 'right'), 10)
  expect([narrow[0]![19], narrow[0]![0]]).toEqual([true, false])
})

test('R7・R24・R30: 持ったまま歩き、使い終えてからも、しまうまで動きのコマが 1 つずつ進む', () => {
  for (const tool of ['Edit', 'Grep']) {
    let crew = release(wield(hereMain(), MAIN, tool), MAIN, tool)
    const kind = propFor(tool)!
    for (let i = 0; i < PROP_FRAMES; i += 1, crew = advanceBy(crew, 1, 200)) expect({ tool, prop: actors(crew)[0]!.prop }).toMatchObject({ tool, prop: { kind, beat: i } })
    expect(actors(crew)[0]!.prop).toBeUndefined()
    expect(advanceBy(release(wield(hereMain(), MAIN, tool), MAIN, tool), 8, 200)[0]!.wanderer.x).toBe(advanceBy(hereMain(), 8, 200)[0]!.wanderer.x) // 歩き方は同じ
  }
})

// 道具の動き（.scratch/props/spec.md の R24〜R30）

const KINDS = Object.keys(MOTIONS) as PropId[]

/** grip を frames コマ進め、コマごとに見せている長さ（動きのコマ。しまえば 'none'）を集める */
function beats(grip: Grip | null, frames: number): (number | 'none')[] {
  const seen: (number | 'none')[] = []
  for (let i = 0, g = decay(grip); i < frames; i += 1, g = decay(g)) seen.push(g === null ? 'none' : g.held)
  return seen
}
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

test('R24: 1 回使うと、使い終えてからしまうまでの 10 秒ずっと動き、止まった絵にはならない', () => {
  for (const kind of KINDS) {
    const once = relax(grab(null, kind), kind)
    expect(once.held).toBe(0)
    expect({ kind, beats: beats(once, PROP_FRAMES + 2) }).toEqual({ kind, beats: [...upTo(PROP_FRAMES - 1), 'none', 'none', 'none'] })
  }
})

test('R25・S13: 続けて使っても、使い終えてからまた使っても、動きは初めに戻らない', () => {
  let grip: Grip | null = null
  const ages: number[] = []
  for (let i = 0; i < 30; i += 1) {
    if (i % 3 === 0) grip = relax(grab(grip, 'hammer'), 'hammer')
    grip = decay(grip)
    ages.push(grip!.held)
  }
  expect(ages).toEqual(upTo(30))
  for (let i = 0; i < 50; i += 1) grip = decay(grip)
  expect(grab(grip, 'hammer').held).toBe(80)
})

test('R25・S16・S18: 見せる道具が替わると初めのコマから動く。待っている間にそのツールが終わっていても同じ', () => {
  // Read のすぐあとに、一瞬で終わる Write。15 コマで鉛筆に替わったときには、もう使い終えている
  const both = relax(grab(relax(grab(null, 'magnifier'), 'magnifier'), 'pencil'), 'pencil')
  expect(both).toMatchObject({ kind: 'magnifier', next: 'pencil', using: 0, held: 0 })
  let grip: Grip | null = both
  for (let i = 0; i < SWAP_FRAMES; i += 1) grip = decay(grip)
  expect(grip).toMatchObject({ kind: 'pencil', held: 0 })
  expect(beats(grip, 16)).toEqual(upTo(16))
  // すぐ持ち替えるとき（S16）も初めから
  expect(grab({ ...both, held: SWAP_FRAMES + 25, next: null }, 'flag')).toMatchObject({ kind: 'flag', held: 0 })
})

test('R24・契約 Grip・retake: どの順で始まって終わっても、持っている間は 1 コマずつ進み、替わったときだけ初めに戻る', () => {
  let seed = 7
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647 // 毎回同じ並びの乱数
  let state: Grip | null = null
  for (let i = 0; i < 4000; i += 1) {
    const kind = KINDS[Math.floor(random() * KINDS.length)]!
    const dice = random()
    if (dice < 0.1) {
      const before: Grip | null = state
      state = dice < 0.05 ? grab(state, kind) : relax(state, kind)
      expect(state.held).toBe(before !== null && before.kind === state.kind ? before.held : 0)
      continue
    }
    const next = decay(state)
    if (next !== null) expect(next.held).toBe(next.kind === state!.kind ? state!.held + 1 : 0)
    state = next
  }
  // 演目のために持ち直すと、同じ道具でも初めから動き、使っている数は変わらない
  const using = { ...grab(null, 'flag'), held: 40 }
  expect(retake(using, 'flag', 30)).toEqual({ kind: 'flag', using: 1, left: 30, held: 0, next: null })
  expect(retake(null, 'flask', 30)).toEqual({ kind: 'flask', using: 0, left: 30, held: 0, next: null })
})

test('R28・契約 MOTIONS・propPixels: 動きのコマは高さ 6・同じ幅で、周期が SWAP_FRAMES を割り切り、知っている色だけを使う', () => {
  for (const kind of KINDS) {
    const { width, frames } = MOTIONS[kind]
    expect({ kind, rest: SWAP_FRAMES % frames.length }).toEqual({ kind, rest: 0 })
    frames.forEach((frame, t) => {
      expect({ kind, t, size: [frame.length, ...frame.map(row => row.length)] }).toEqual({ kind, t, size: [6, ...Array(6).fill(width)] })
      expect({ kind, t, unknown: [...frame.join('')].filter(c => c !== '.' && !(c in PROP_COLORS)) }).toEqual({ kind, t, unknown: [] })
      // 何周しても同じコマ。左に持つと左右反転
      expect(propPixels(kind, 'right', 0, t + frames.length * 3)).toEqual(propPixels(kind, 'right', 0, t))
      expect(propPixels(kind, 'left', 0, t)).toEqual(propPixels(kind, 'right', 0, t).map(row => [...row].reverse()))
    })
    // 動いて見える: 隣り合うコマで絵が 3 回以上変わる
    expect(frames.filter((frame, t) => frame.join() !== frames[(t + 1) % frames.length]!.join()).length).toBeGreaterThanOrEqual(3)
  }
})

test('R28: 火花・光・線・たるみ・砂・泡の色が、位置の偶奇や持つ手によらず、1 周の間に帯へ描かれる', () => {
  const marks: Record<PropId, string> = { hammer: 'F', magnifier: 'FI', pencil: 'N', flag: 'V', hourglass: 'SUW', flask: 'E' }
  for (const kind of KINDS) {
    for (const side of ['left', 'right'] as const) {
      for (const x of [20, 21]) {
        const seen = new Set<number>()
        MOTIONS[kind].frames.forEach((_, beat) =>
          cellColors(paint([clawd(x, { facing: side, pose: 'stepA', prop: { kind, side, beat } })], 30)).forEach(color => seen.add(color)),
        )
        const missing = [...marks[kind]].filter(c => !seen.has(PROP_COLORS[c]!))
        expect({ kind, side, x, missing }).toEqual({ kind, side, x, missing: [] })
      }
    }
  }
})

/** 塗られているピクセル。2 色で埋まったマスは、文字の色でないほう（背景の色）も塗りとして数える */
function filled(cells: string, columns: number): boolean[][] {
  const words = new Uint32Array(Uint8Array.from(atob(cells), c => c.charCodeAt(0)).buffer)
  return pixels(decode(cells, columns).lines).map((row, y) =>
    row.map((on, x) => on || words[(Math.floor(y / 2) * columns + Math.floor(x / 2)) * 3 + 2] !== 0x01000000),
  )
}

test('R28: 火花は 1 つも道具の色に埋もれず、書いている鉛筆の色は 1 ピクセル動いても入れ替わらない', () => {
  const inks = (kind: PropId, beat: number, side: 'left' | 'right', x: number, letters: string) => {
    const cells = paint([clawd(x, { facing: side, pose: 'stepA', prop: { kind, side, beat } })], 30)
    const words = new Uint32Array(Uint8Array.from(atob(cells), c => c.charCodeAt(0)).buffer)
    const shape = pixels(decode(cells, 30).lines)
    return [...letters].map(c => {
      const at = (y: number, i: number) => (Math.floor(y / 2) * 30 + Math.floor(i / 2)) * 3
      return shape.flatMap((row, y) => row.filter((on, i) => words[at(y, i) + (on ? 1 : 2)] === PROP_COLORS[c])).length
    })
  }
  const drawn = (kind: PropId, beat: number, letters: string) => [...letters].map(c => [...MOTIONS[kind].frames[beat]!.join('')].filter(d => d === c).length)
  for (const side of ['left', 'right'] as const) {
    for (const x of [20, 21]) {
      for (const beat of [2, 3]) expect({ side, x, beat, sparks: inks('hammer', beat, side, x, 'F') }).toEqual({ side, x, beat, sparks: drawn('hammer', beat, 'F') })
      for (let beat = 0; beat < 12; beat += 1) expect({ side, x, beat, inks: inks('pencil', beat, side, x, 'PY') }).toEqual({ side, x, beat, inks: drawn('pencil', beat, 'PY') })
    }
  }
})

test('R29・R21: 帯のどこにいても、動いている間に持つ手が変わらず、帯の端で切れない', { timeoutMs: HEAVY_TIMEOUT_MS }, () => {
  const columns = 30
  const room = columns * 2 - MASCOTS.clawd.width
  for (const kind of KINDS) {
    for (const side of ['left', 'right'] as const) {
      for (let x = 0; x <= room; x += 1) {
        const body = filled(paint([clawd(x, { facing: side, pose: 'stepA' })], columns), columns)
        const handOf = (beat: number) => {
          const drawn = filled(paint([clawd(x, { facing: side, pose: 'stepA', prop: { kind, side, beat } })], columns), columns)
          const extra = drawn.flatMap((row, y) => row.flatMap((on, i) => (on && !body[y]![i] ? [i] : [])))
          return { hand: extra.every(i => i > x + 9) ? 'right' : extra.every(i => i < x + 9) ? 'left' : 'both', count: extra.length }
        }
        const { hand } = handOf(0)
        MOTIONS[kind].frames.forEach((frame, beat) => {
          const whole = [...frame.join('')].filter(c => c !== '.').length
          expect({ kind, side, x, beat, ...handOf(beat) }).toEqual({ kind, side, x, beat, hand, count: whole })
        })
      }
    }
  }
})

test('R29: 行列の間、仲間の道具が動いても、前の 1 体との間隔が変わらない', () => {
  let crew = release(advanceBy(lineUp(wield(withFriends(), 'a', 'Edit'), seq(0, 0.9999), 400), 60, 400), 'a', 'Edit')
  const gaps = new Set<number>()
  const beats = new Set<number>()
  for (let i = 0; i < 60; i += 1) {
    crew = advanceBy(crew, 1, 400)
    gaps.add(crew[0]!.wanderer.x - crew[1]!.wanderer.x)
    beats.add(crew[1]!.prop!.held % MOTIONS.hammer.frames.length)
  }
  expect(beats.size).toBe(MOTIONS.hammer.frames.length)
  expect(gaps.size).toBe(1)
})

test('register・R24: ハンマーは、使い終えてからしまうまで火花を出し続け、終わらない呼び出しの間も動き続ける', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  let finish: (result: unknown) => void = () => undefined
  let slow = false
  on('tool.call', async () => (slow ? (new Promise(resolve => (finish = resolve)) as never) : ({ result: 'ok' } as never)))
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  const sparks = async (ms: number) => {
    const from = frames.length
    await clock.advance(ms)
    return frames.slice(from).filter(cells => cellColors(cells).has(PROP_COLORS['F']!)).length
  }
  const edit = { tool: 'Edit', file_path: 'a.md', old_string: 'a', new_string: 'b' } as never
  await $.tool.call(edit)
  expect(await sparks(1500)).toBe(6) // 0.5 秒に 1 回打ち、火花は 2 コマずつ
  await clock.advance(6000)
  expect(await sparks(1500)).toBe(6) // 使い終えて 7.5〜9 秒たっても、同じ速さで打っている
  await clock.advance(1500)
  expect(await sparks(1500)).toBe(0) // 10 秒でしまう
  slow = true
  const running = $.tool.call(edit)
  await clock.advance(12_000)
  expect(await sparks(1500)).toBe(6) // 10 秒を超えて使っている間も
  finish({ result: 'ok' })
  await running
  await ui.unmount()
})

test('R8・T1・T2・T3・T5: 驚き中・居眠り中・出入り中・道具が無いときは描かない', () => {
  expect(actors(poke(wield(hereMain(), MAIN, 'Edit'), MAIN, true))[0]!.prop).toBeUndefined() // T2
  expect(actors(wield(setMain(assemble(), true), MAIN, 'Edit'))[0]!.prop).toBeUndefined() // T1 現れかけ
  expect(actors(setMain(wield(hereMain(), MAIN, 'Edit'), false))[0]!.prop).toBeUndefined() // T1 跳ねる
  const leaving = advanceBy(setMain(wield(hereMain(), MAIN, 'Edit'), false), LEAP_FRAMES, 200)
  expect(leaving[0]!.presence.kind).toBe('leaving')
  expect(actors(leaving)[0]!.prop).toBeUndefined() // T1 消えかけ
  expect(actors(hereMain())[0]!.prop).toBeUndefined() // T3
  // 驚いている間も、残りは減り続ける
  const startled = advanceBy(poke(release(wield(hereMain(), MAIN, 'Edit'), MAIN, 'Edit'), MAIN, true), 5, 200)
  expect(startled[0]!.prop).toEqual({ kind: 'hammer', using: 0, left: PROP_FRAMES - 5, held: 5, next: null })
  expect(actors(startled)[0]!.prop).toBeUndefined()
  // T5: 使ったまま 60 秒たつと、道具を持ったまま居眠りし、道具は描かない
  const dozing = advanceBy(wield(hereMain(), MAIN, 'Edit'), DOZE_FRAMES, 200)
  expect(dozing[0]!.prop).not.toBeNull()
  expect(actors(dozing)[0]!).toMatchObject({ pose: 'sleep' })
  expect(actors(dozing)[0]!.prop).toBeUndefined()
})

test('register: Edit の呼び出しで本体がハンマーを持つ', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  on('tool.call', async () => ({ result: 'ok' }) as never)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  const before = litCount(decode(frames[frames.length - 1]!, 60).lines)
  await $.tool.call({ tool: 'Edit', file_path: 'a.md', old_string: 'a', new_string: 'b' } as never)
  await clock.advance(200)
  const after = litCount(decode(frames[frames.length - 1]!, 60).lines)
  expect(after - before).toBeGreaterThanOrEqual(8) // ハンマーの分（上げていれば頭の 1 行が切れる）
  await ui.unmount()
})

test('register・R22: 4 つの道具はどれも、道具の色で帯に描かれ、エンジンが受け付ける', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  on('tool.call', async () => ({ result: 'ok' }) as never)
  const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  const calls = [
    [{ tool: 'Agent', description: 'd', prompt: 'p' }, FLAG_RED],
    [{ tool: 'Monitor', command: 'true', description: 'd', timeout_ms: 1000 }, HOURGLASS_FRAME],
    [{ tool: 'Write', file_path: 'a.md', content: 'x' }, PENCIL_YELLOW],
    [{ tool: 'Bash', command: 'npm test' }, FLASK_GLASS],
  ] as const
  for (const [input, color] of calls) {
    await $.tool.call(input as never)
    await clock.advance(1600) // 前の道具から持ち替えるのを待つ（R23）
    await ui.redraw(bandProps(true, 60)) // 道具を持ったまま帯を描き直させる。受け付けなければ描画ごと拒否される
    const found = await ui.find({ key: 'clawd' })
    const tool = (input as { tool: string }).tool
    expect({ tool, raster: found?.type, drawn: cellColors(String(found?.props.cells)).has(color) }).toEqual({ tool, raster: 'Raster', drawn: true })
  }
  await ui.unmount()
})

test('register・R17・R20・R11: Agent で旗、テストを走らせる Bash でフラスコを持ち、ほかの Bash では持たない', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  on('tool.call', async () => ({ result: 'ok' }) as never)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  /** 直近 5 秒（50 コマ）のどれかに、道具の色 color が描かれているか（帯の端で向きを変えても切れない。R21） */
  const shownLately = (color: number) => frames.slice(-50).some(cells => cellColors(cells).has(color))
  const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  await $.tool.call({ tool: 'Bash', command: 'ls' } as never)
  await clock.advance(5000)
  expect([FLAG_RED, FLASK_GLASS, PENCIL_YELLOW, HOURGLASS_FRAME].filter(shownLately)).toEqual([]) // テストを走らせない Bash（R3）
  await $.tool.call({ tool: 'Agent', description: 'd', prompt: 'p' } as never)
  await clock.advance(3000)
  expect(shownLately(FLAG_RED)).toBe(true) // 旗（R17）
  // 旗を持ったまま帯を描き直させても、エンジンは色付きの帯を受け付ける
  await ui.redraw(bandProps(true, 60))
  expect((await ui.find({ key: 'clawd' }))?.type).toBe('Raster')
  await clock.advance(16000)
  expect(shownLately(FLAG_RED)).toBe(false)
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  await clock.advance(3000)
  expect(shownLately(FLASK_GLASS)).toBe(true) // フラスコ（R20）
  await clock.advance(13000)
  expect(shownLately(FLASK_GLASS)).toBe(false) // 終わりでも同じコマンドで使い終え、10 秒でしまう（R11）
  await ui.unmount()
})

/**
 * 直近 5 秒（50 コマ）のどれかで、本体だけのときより 8 ピクセル以上多く塗られているか（道具を持っているか）。
 * 帯の端で外を向いて休む間（最長 30 コマ）は道具が帯の外に切れるので、休みより長く見る
 */
const heldLately = (frames: string[], before: number, columns: number) =>
  frames.slice(-50).some(cells => litCount(decode(cells, columns).lines) - before >= 8)

test('register・R12・R11・R4: 10 秒を超える呼び出しの間も持ち続け、終わってから 10 秒でしまう', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  // 呼び出しは、テストが finish を呼ぶまで終わらない
  let finish: (result: unknown) => void = () => undefined
  on('tool.call', () => new Promise(resolve => (finish = resolve)) as never)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  const before = litCount(decode(frames[frames.length - 1]!, 60).lines)
  const call = $.tool.call({ tool: 'WebFetch', url: 'https://example.com', prompt: 'p' } as never)
  await clock.advance(16000)
  expect(heldLately(frames, before, 60)).toBe(true) // 始まってから 11〜16 秒、まだ使っている
  await clock.advance(500)
  finish({ result: 'ok' }) // 16.5 秒で呼び出しが終わる
  await call
  await clock.advance(9400)
  expect(heldLately(frames, before, 60)).toBe(true) // 終わってから 4.5〜9.4 秒
  await clock.advance(6000)
  expect(heldLately(frames, before, 60)).toBe(false) // 終わってから 10.5〜15.4 秒
  await ui.unmount()
})

test('register・R13: 呼び出しが例外で抜けても、持ちっぱなしにならない', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  on('tool.call', async () => {
    throw new Error('broken by the test')
  })
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  const before = litCount(decode(frames[frames.length - 1]!, 60).lines)
  await $.tool.call({ tool: 'Read', file_path: '/nonexistent/clawd-wander-test.md' } as never).catch(() => undefined)
  await clock.advance(5000)
  expect(heldLately(frames, before, 60)).toBe(true) // 終わってから 0〜5 秒
  await clock.advance(11000)
  expect(heldLately(frames, before, 60)).toBe(false) // 終わってから 11〜16 秒
  await ui.unmount()
})

test(
  'register・R16: 呼び出しが中断されたら、その時点で使い終えたとみなし、10 秒でしまう',
  {
    ...STEADY,
    plugins: [
      {
        name: 'interrupter',
        tier: 'prepend',
        // Esc の代わり。3 秒たったら、下の呼び出しを待たずに答えて中断させる
        register(on) {
          on('tool.call', async ($, e, next) => {
            next(e).catch(() => undefined)
            await $.clock.sleep(3000)
            return { deny: 'interrupted by the test' }
          })
        },
      },
    ],
  },
  async ($, on) => {
    const clock = mock.clock(on)
    beneath(on)
    on('agent.list', async () => ({ value: [] }))
    on('tool.call', () => new Promise(() => undefined) as never) // 呼び出しは自分では終わらない
    const frames: string[] = []
    on('ui.blit', async (_$, e) => {
      if ('cells' in e) frames.push(e.cells)
      return { value: {} }
    })
    const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
    await clock.advance(1500) // 現れきる
    const before = litCount(decode(frames[frames.length - 1]!, 60).lines)
    const call = $.tool.call({ tool: 'WebFetch', url: 'https://example.com', prompt: 'p' } as never)
    await clock.advance(3000) // 中断される
    await call
    await clock.advance(9000)
    expect(heldLately(frames, before, 60)).toBe(true) // 中断から 4〜9 秒
    await clock.advance(7000)
    expect(heldLately(frames, before, 60)).toBe(false) // 中断から 11〜16 秒
    await ui.unmount()
  },
)

test('register・R11・R8: 拒否されても使い終えたとみなし、驚き終えてから見せて、10 秒でしまう', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  on('tool.call', async () => ({ deny: 'refused by the test' }) as never)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  const before = litCount(decode(frames[frames.length - 1]!, 60).lines)
  await $.tool.call({ tool: 'Edit', file_path: 'a.md', old_string: 'a', new_string: 'b' } as never)
  await clock.advance(1500)
  expect(heldLately(frames, before, 60)).toBe(false) // 驚いている 2 秒は描かない
  await clock.advance(5500)
  expect(heldLately(frames, before, 60)).toBe(true) // 驚き終えた 2〜7 秒
  await clock.advance(9000)
  expect(heldLately(frames, before, 60)).toBe(false) // 終わってから 11〜16 秒
  await ui.unmount()
})

// ---- 帯への描画 ---------------------------------------------------------------

test('Claude が待機中なら何も描かない', STEADY, async ($, on) => {
  beneath(on)
  const ui = await $.ui.mount({ ...band(false), surface: 'terminal' })
  expect(await ui.find({ key: 'clawd' })).toBeUndefined()
  await ui.unmount()
})

test('作業中はプロンプト上の帯に Clawd を描き、ほかの mod の分も残す', STEADY, async ($, on) => {
  mock.clock(on)
  beneath(on)
  const ui = await $.ui.mount({ ...band(true, 40), surface: 'terminal' })
  const found = await ui.find({ key: 'clawd' })
  expect(found?.type).toBe('Raster')
  expect(found?.props).toMatchObject({ columns: 40, rows: SPRITE_ROWS })
  expect(await ui.find({ key: 'beneath' })).toBeDefined()
  await ui.unmount()
})

test('作業中は歩き回り、作業が終わると止まる', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 40), surface: 'terminal' })
  await clock.advance(3000)
  expect(frames.length).toBeGreaterThan(20)
  expect(new Set(frames).size).toBeGreaterThan(3)

  // 作業が終わってもすぐには消えず、ふわっと消えてから止まる
  await ui.redraw(bandProps(false, 40))
  await clock.advance(500)
  expect(await ui.find({ key: 'clawd' })).toBeDefined()
  await clock.advance(1500)
  expect(await ui.find({ key: 'clawd' })).toBeUndefined()
  const stopped = frames.length
  await clock.advance(2000)
  expect(frames.length).toBe(stopped)
  await ui.unmount()
})

test('R1: サブエージェントが動いている間は、本体の作業が終わっても本体も仲間も残り、仲間が終わると本体も消える', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  let agents: AgentInfo[] = [agent('a1', 'running'), agent('a2', 'completed')]
  on('agent.list', async () => ({ value: agents }))
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const colorsNow = () => decode(frames[frames.length - 1]!, 40).colors

  const ui = await $.ui.mount({ ...band(true, 40), surface: 'terminal' })
  await clock.advance(1500)
  expect(colorsNow().has(ORANGE)).toBe(true)
  expect(colorsNow().has(BLUE)).toBe(true) // 動いている a1 だけ。終わった a2 は数えない
  expect(colorsNow().size).toBe(2)

  // 本体の作業が終わっても、サブエージェントが動いている間は本体も仲間も残る
  await ui.redraw(bandProps(false, 40))
  await clock.advance(2000)
  expect(colorsNow().has(ORANGE)).toBe(true)
  expect(colorsNow().has(BLUE)).toBe(true)

  // サブエージェントが終わると、本体も仲間もふわっと消えてから帯ごと消え、止まる
  agents = [agent('a1', 'completed')]
  await clock.advance(1000)
  expect(await ui.find({ key: 'clawd' })).toBeDefined()
  await clock.advance(2000)
  expect(await ui.find({ key: 'clawd' })).toBeUndefined()
  const stopped = frames.length
  await clock.advance(2000)
  expect(frames.length).toBe(stopped)
  await ui.unmount()
})

test('書き換えが続けて通らなくても止まらず、帯を描き直させてから続ける', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  let renders = 0
  on('ui.render', async ($, e) => {
    renders += 1
    const { Box, Text } = $.ui.resolve(e)
    return Box({ key: 'beneath', children: [Text({ children: ['beneath'] })] })
  })
  on('agent.list', async () => ({ value: [] }))
  let denied = 25
  let accepted = 0
  on('ui.blit', async () => {
    if (denied > 0) {
      denied -= 1
      return { value: { deny: 'not mounted' } }
    }
    accepted += 1
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 40), surface: 'terminal' })
  const before = renders
  await clock.advance(5000)
  expect(renders).toBeGreaterThan(before) // 通らない状態が続いたので描き直しを頼んだ
  expect(accepted).toBeGreaterThan(10) // 止まらずに書き換えを続けた
  await ui.unmount()
})

test('タイマーが黙って終わっても、次のツール呼び出しで張り直す', STEADY, async ($, on) => {
  let refuse = false
  // mock.clock も clock.every に掛かるので、こちらはアニメーションの 100ms 周期だけに絞る
  on('clock.every', { ms: 100 }, async (_$, e, next) => (refuse ? { deny: 'refused by the test' } : next(e)))
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  on('tool.call', async () => ({ result: 'ok' }) as never)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 40), surface: 'terminal' })
  await clock.advance(1000)
  expect(frames.length).toBeGreaterThan(5)

  // 1 回拒否されるとタイマーは終わり、帯の描き直しが無いので絵は止まる
  refuse = true
  await clock.advance(500)
  refuse = false
  const dead = frames.length
  await clock.advance(3000)
  expect(frames.length).toBe(dead)

  // ツール呼び出しで見張りが気づき、張り直す
  await $.tool.call({ tool: 'Read', file_path: 'a.md' })
  await clock.advance(1000)
  expect(frames.length).toBeGreaterThan(dead + 5)
  await ui.unmount()
})

test('Raster の無い画面では描かない', STEADY, async ($, on) => {
  mock.clock(on)
  beneath(on)
  const ui = await $.ui.mount({ ...band(true), surface: 'desktop' })
  expect(await ui.find({ key: 'clawd' })).toBeUndefined()
  await ui.unmount()
})

// ---- カルガモ行列（.scratch/parade/spec.md） -------------------------------------

/** 本体と、いる仲間（a, b。どちらも x = 0）。本体は右向きにずっと歩く */
const withFriends = (canvas = 400): Crew => advanceBy(sync(hereMain(), ['a', 'b'], () => 0, canvas), FADE_FRAMES, canvas)

/** 行列で k 番目の仲間が本体からさかのぼる距離。誰も道具を持っていないとき（R4・R11） */
const offsets = (crew: Crew): number[] => {
  let offset = 0
  let ahead = MASCOTS[crew[0]!.mascot].width
  return crew.slice(1).map(m => {
    offset += Math.max(ahead, MASCOTS[m.mascot].width) + 2
    ahead = MASCOTS[m.mascot].width
    return offset
  })
}

/** 本体を x に置き、向きを facing にした顔ぶれ */
const placeMain = (crew: Crew, x: number, facing: Wanderer['facing'] = 'right'): Crew => [
  { ...crew[0]!, wanderer: { ...crew[0]!.wanderer, x, facing } },
  ...crew.slice(1),
]

test('R1・R2・S1・契約 lineUp: 条件を満たし乱数が 1/150 未満なら広いほうを向いて始まり、満たさなければ乱数を使わない', () => {
  const crew = withFriends()
  const started = lineUp(crew, seq(0, 0), 400)
  expect(started[0]!.parade!.left).toBe(80)
  expect(started[0]!.parade!.heading).toBe('right') // 本体は x = 74、右のほうが広い
  // 右寄りにいて左を向いていなくても、広い左へ向き直る
  const leftward = lineUp(placeMain(crew, 300, 'right'), seq(0, 0), 400)
  expect([leftward[0]!.parade!.heading, leftward[0]!.wanderer.facing]).toEqual(['left', 'left'])
  expect(lineUp(crew, seq(0, 0.9999), 400)[0]!.parade!.left).toBe(150)
  expect(lineUp(crew, seq(PARADE_CHANCE, 0), 400)[0]!.parade).toBeNull()
  expect(crew[0]!.parade).toBeNull() // 元の顔ぶれは変わらない
  let calls = 0
  const counting = () => {
    calls += 1
    return 0
  }
  lineUp(hereMain(), counting, 400) // 仲間がいない
  lineUp(poke(crew, MAIN, true), counting, 400) // 本体が驚いている
  lineUp(lineUp(crew, seq(0, 0), 400), counting, 400) // すでに行列している
  lineUp(placeMain(crew, 10), counting, 400) // 後ろ（左）に列が収まらない
  expect(calls).toBe(0)
})

test('R9: 本体の後ろにいる仲間は近い順、前にいる仲間はそのあとに並ぶ', () => {
  const crew = withFriends()
  const x = crew[0]!.wanderer.x
  const placed: Crew = [
    crew[0]!,
    { ...crew[1]!, wanderer: { ...crew[1]!.wanderer, x: x + 40 } }, // a は前
    { ...crew[2]!, wanderer: { ...crew[2]!.wanderer, x: x - 30 } }, // b は後ろ
  ]
  expect(lineUp(placed, seq(0, 0), 400).slice(1).map(m => m.id)).toEqual(['b', 'a'])
})

test('R2・契約 begin: 道筋は本体の後ろへまっすぐ延び、帯の中に収まる', () => {
  const right = begin(50, 'right', 100, 80)
  expect(right.trail).toHaveLength(TRAIL)
  expect([right.trail.at(-1), slot(right, 10), slot(right, 60)]).toEqual([50, 40, 0])
  const left = begin(50, 'left', 100, 80)
  expect([slot(left, 10), slot(left, 60)]).toEqual([60, 100])
  expect(left.trail.every(x => x >= 0 && x <= 100)).toBe(true)
})

test('R3・契約 record・slot: 通った位置を 1 ピクセルずつ足し、さかのぼった位置を返す', () => {
  let p = record(begin(50, 'right', 300, 80), 53)
  expect(p.trail.slice(-4)).toEqual([50, 51, 52, 53])
  p = record(p, 51) // 引き返す
  expect(p.trail.slice(-3)).toEqual([53, 52, 51])
  expect(slot(p, 2)).toBe(53)
  expect(p.trail).toHaveLength(TRAIL)
  expect(slot(p, TRAIL + 50)).toBe(p.trail[0])
  expect(record(p, 1000).trail.at(-1)).toBe(1000) // 大きく飛んでも最後は本体の位置
})

test('R3・R4・R5: 本体は 1 コマ 1 ピクセルでまっすぐ進み、仲間は並び順に本体の後ろへ並んで重ならない。仲間は 1 コマ 4 ピクセルまで', () => {
  let crew = lineUp(withFriends(), seq(0, 0), 400)
  for (let i = 0; i < 60; i += 1) {
    const before = crew
    crew = advanceBy(crew, 1, 400)
    expect(crew[0]!.wanderer.x - before[0]!.wanderer.x).toBe(1) // 引き返さず、立ち止まらない
    expect(crew[0]!.wanderer.facing).toBe('right')
    crew.slice(1).forEach((m, k) => expect(Math.abs(m.wanderer.x - before[k + 1]!.wanderer.x)).toBeLessThanOrEqual(4))
  }
  const main = crew[0]!
  const [a, b] = crew.slice(1)
  expect(main.parade).not.toBeNull()
  expect(offsets(crew).map(o => main.wanderer.x - o)).toEqual([a!.wanderer.x, b!.wanderer.x])
  expect(a!.wanderer.x + MASCOTS[a!.mascot].width + 2).toBeLessThanOrEqual(main.wanderer.x)
  expect(b!.wanderer.x + MASCOTS[b!.mascot].width + 2).toBeLessThanOrEqual(a!.wanderer.x)
  expect(actors(crew).slice(1).map(x => x.facing)).toEqual(['right', 'right'])
  // 本体が驚いて止まると、仲間も進まずに直立する
  const still = advanceBy(poke(crew, MAIN, true), 1, 400)
  expect(still[0]!.wanderer.x).toBe(main.wanderer.x)
  expect(still.slice(1).map(m => m.wanderer.x)).toEqual([a!.wanderer.x, b!.wanderer.x])
  expect(actors(still).slice(1).map(x => x.pose)).toEqual(['stand', 'stand'])
})

test('R3・R4: 並び終えたあとは、行列が終わるまで誰も重ならない（折り返さない）', () => {
  let crew = advanceBy(lineUp(withFriends(), seq(0, 0.9999), 400), 30, 400)
  let frames = 0
  while (crew[0]!.parade !== null) {
    const spans = crew.map(m => [m.wanderer.x, m.wanderer.x + MASCOTS[m.mascot].width] as const).sort((p, q) => p[0] - q[0])
    spans.slice(1).forEach((span, i) => expect(span[0]).toBeGreaterThanOrEqual(spans[i]![1]))
    crew = advanceBy(crew, 1, 400)
    frames += 1
  }
  expect(frames).toBeGreaterThan(100)
})

test('R6・S5・S6: 残りが尽きる・端に着く・本体が消え始めると行列をやめ、本体と仲間は立ち止まってから自分で歩く', () => {
  const crew = withFriends()
  const short: Crew = [{ ...crew[0]!, parade: begin(crew[0]!.wanderer.x, 'right', 382, 2) }, ...crew.slice(1)]
  const ended = advanceBy(short, 2, 400)
  expect(ended[0]!.parade).toBeNull()
  expect(ended.map(m => m.wanderer.mode)).toEqual(['pause', 'pause', 'pause'])
  expect(ended[1]!.wanderer.left).toBe(10) // 5〜15 コマ（乱数 0.5）
  // 端（x = 382）に着くとやめる
  const nearEdge = placeMain(crew, 381)
  const edge: Crew = [{ ...nearEdge[0]!, parade: begin(381, 'right', 382, 100) }, ...nearEdge.slice(1)]
  const arrived = advanceBy(edge, 1, 400)
  expect([arrived[0]!.wanderer.x, arrived[0]!.parade !== null]).toEqual([382, true])
  expect(advanceBy(arrived, 1, 400)[0]!.parade).toBeNull()
  // 本体が消え始めると、すぐにやめる
  const leaving = advanceBy(setMain(lineUp(crew, seq(0, 0), 400), false), 1, 400)
  expect(leaving[0]!.parade).toBeNull()
})

test('R7: 驚いている仲間は進まず、驚き終えると追いつく', () => {
  // 並び終えてから驚かせる（行列は 150 コマ）
  let crew = poke(advanceBy(lineUp(withFriends(), seq(0, 0.9999), 400), 60, 400), 'a', true)
  const x = crew[1]!.wanderer.x
  crew = advanceBy(crew, STARTLE_FRAMES - 1, 400)
  expect(crew[1]!.wanderer.x).toBe(x)
  crew = advanceBy(crew, 20, 400)
  expect(crew[0]!.parade).not.toBeNull()
  expect(crew[1]!.wanderer.x).toBe(crew[0]!.wanderer.x - offsets(crew)[0]!)
})

/** 道具の張り出し（絵の端から空ける 1 ピクセル＋道具の幅）。R4 の P */
const REACH = { hammer: 9, magnifier: 10 } as const

/** 1 体だけを描いたピクセル（道具を含む） */
const alone = (actor: Actor, columns: number) => pixels(decode(paint([actor], columns), columns).lines)

/** a の塗りが、b の塗りから r ピクセル以内（斜めを含む）にあるか */
const within = (a: boolean[][], b: boolean[][], r: number) => {
  const around = Array.from({ length: 2 * r + 1 }, (_, i) => i - r)
  return a.some((row, y) => row.some((on, x) => on && around.some(dy => around.some(dx => b[y + dy]?.[x + dx] === true))))
}

test('R4・R11: 道具を持つ仲間の前だけ、道具の張り出しを空けて並び、持っていない仲間の前は今までどおり', () => {
  const crew = advanceBy(lineUp(wield(withFriends(), 'a', 'Edit'), seq(0, 0.9999), 400), 60, 400)
  const [main, a, b] = crew as [Member, Member, Member]
  const width = (m: Member) => MASCOTS[m.mascot].width
  expect(main.wanderer.x - a.wanderer.x).toBe(Math.max(width(main), width(a)) + 2 + REACH.hammer)
  expect(a.wanderer.x - b.wanderer.x).toBe(Math.max(width(a), width(b)) + 2) // R11
  // 虫めがねを持つと、b の前も空く
  const both = advanceBy(wield(crew, 'b', 'Read'), 10, 400)
  expect(both[1]!.wanderer.x - both[2]!.wanderer.x).toBe(Math.max(width(a), width(b)) + 2 + REACH.magnifier)
})

test('R4: 道具を持っていても、並び終えたあとは行列が終わるまで、前の 1 体との間が 2 列以上空いている（右向きも左向きも）', { timeoutMs: HEAVY_TIMEOUT_MS }, () => {
  const holding = wield(wield(withFriends(), 'a', 'Edit'), 'b', 'Read')
  // 左向き: 本体を右寄り（x = 200）に置き、仲間を本体の後ろ（右）に置く
  const leftward: Crew = [
    placeMain(holding, 200)[0]!,
    ...holding.slice(1).map((m, k) => ({ ...m, wanderer: { ...m.wanderer, x: 230 + 30 * k } })),
  ]
  for (const [start, side] of [[holding, 'right'], [leftward, 'left']] as const) {
    let crew = advanceBy(lineUp(start, seq(0, 0.9999), 400), 30, 400)
    expect(crew[0]!.parade!.heading).toBe(side)
    let frames = 0
    while (crew[0]!.parade !== null) {
      // 並び順（本体・a・b）で、後ろの子の塗り（道具を含む）と前の子の塗りの間が 2 列以上空いている
      const drawn = actors(crew).map(actor => alone(actor, 200))
      drawn.slice(1).forEach((follower, k) =>
        expect({ side, frames, k, near: within(follower, drawn[k]!, 2) }).toEqual({ side, frames, k, near: false }),
      )
      expect(actors(crew).slice(1).map(x => x.prop?.side)).toEqual([side, side])
      crew = advanceBy(crew, 1, 400)
      frames += 1
    }
    expect(frames).toBeGreaterThan(100)
  }
})

test('R10: 行列の途中で道具を持つと、その仲間と後ろの仲間は張り出しの分だけ下がるが、向きは変えない', () => {
  let crew = advanceBy(lineUp(withFriends(), seq(0, 0.9999), 400), 60, 400) // 並び終えている。誰も持っていない
  crew = wield(crew, 'a', 'Read')
  for (let i = 0; i < 6; i += 1) {
    crew = advanceBy(crew, 1, 400)
    expect({ i, facings: actors(crew).slice(1).map(x => x.facing) }).toEqual({ i, facings: ['right', 'right'] })
  }
  const [main, a, b] = crew as [Member, Member, Member]
  const width = (m: Member) => MASCOTS[m.mascot].width
  expect(main.wanderer.x - a.wanderer.x).toBe(Math.max(width(main), width(a)) + 2 + REACH.magnifier)
  expect(a.wanderer.x - b.wanderer.x).toBe(Math.max(width(a), width(b)) + 2)
})

test('R10: 2 体が続けて道具を持ち、張り出し 2 つ分下がるときも振り返らない。本体が止まっていても前を向いて並び直す', () => {
  let crew = advanceBy(lineUp(withFriends(), seq(0, 0.9999), 400), 60, 400) // 並び終えている。誰も持っていない
  crew = poke(crew, MAIN, true) // 本体が驚いて止まる
  crew = wield(wield(crew, 'a', 'Edit'), 'b', 'Read') // b は 9 + 10 = 19 ピクセル下がる
  for (let i = 0; i < 10; i += 1) {
    crew = advanceBy(crew, 1, 400)
    expect({ i, facings: actors(crew).slice(1).map(x => x.facing) }).toEqual({ i, facings: ['right', 'right'] })
  }
  const [main, a, b] = crew as [Member, Member, Member]
  const width = (m: Member) => MASCOTS[m.mascot].width
  expect(main.wanderer.x - a.wanderer.x).toBe(Math.max(width(main), width(a)) + 2 + REACH.hammer)
  expect(a.wanderer.x - b.wanderer.x).toBe(Math.max(width(a), width(b)) + 2 + REACH.magnifier)
})

test('R10・R11: 後ずさりは自分と前の仲間の張り出しの合計まで。道具が無ければ、今までどおり振り返って下がる', () => {
  const lined = advanceBy(lineUp(withFriends(), seq(0, 0.9999), 400), 60, 400) // 並び終えている。誰も持っていない
  /** id の仲間を、いまの位置から dx ピクセル前（右）へずらし、右を向かせる */
  const nudge = (crew: Crew, id: string, dx: number): Crew =>
    crew.map(m => (m.id !== id ? m : { ...m, wanderer: { ...m.wanderer, x: m.wanderer.x + dx, facing: 'right' } }))
  // 道具なし: 目標より 2 ピクセル前にいる a は、振り返って下がる（R11）
  expect(actors(advanceBy(nudge(lined, 'a', 3), 1, 400))[1]!.facing).toBe('left')
  // a がハンマー（9）、b が虫めがね（10）を持って並び直したあと、a が目標より 12 ピクセル前にいる。
  // a の上限は自分の 9 だけ（後ろの b の 10 は足さない）なので、振り返って下がる
  const holding = advanceBy(wield(wield(lined, 'a', 'Edit'), 'b', 'Read'), 10, 400)
  expect(actors(advanceBy(nudge(holding, 'a', 13), 1, 400))[1]!.facing).toBe('left')
})

test('R5・R10: 道具を持っていても、本体より前から回り込むような長い移動では、進む向きを向く', () => {
  const crew = withFriends()
  const x = crew[0]!.wanderer.x
  const placed: Crew = [
    crew[0]!,
    { ...crew[1]!, wanderer: { ...crew[1]!.wanderer, x: x + 40 } }, // a は前
    { ...crew[2]!, wanderer: { ...crew[2]!.wanderer, x: x - 30 } }, // b は後ろ
  ]
  let lined = lineUp(wield(placed, 'a', 'Edit'), seq(0, 0.9999), 400)
  expect(lined.slice(1).map(m => m.id)).toEqual(['b', 'a'])
  lined = advanceBy(lined, 3, 400)
  expect(actors(lined)[2]!.facing).toBe('left') // a は後ろへ回るので、後ろを向いて歩く
})

test('R1: 道具の分を含めて、後ろに列が収まるときだけ始める', () => {
  const crew = withFriends()
  const line = offsets(crew).at(-1)! // 道具を持っていないときの列の長さ
  const fits = placeMain(crew, line + 5) // 右のほうが広いので右へ進み、後ろ（左）に line + 5 ピクセルある
  expect(lineUp(fits, seq(0, 0), 400)[0]!.parade).not.toBeNull()
  let calls = 0
  const counting = () => {
    calls += 1
    return 0
  }
  // a がハンマー（9）を持つと、列が line + 9 になって収まらない
  expect(lineUp(wield(fits, 'a', 'Edit'), counting, 400)[0]!.parade).toBeNull()
  expect(calls).toBe(0)
})

// 行列の途中で止まった仲間（.scratch/parade-rejoin/spec.md）

/** 本体・a（ハンマー）・b（虫めがね）が右へ並び終えた行列 */
const linedWithProps = (): Crew =>
  advanceBy(lineUp(wield(wield(withFriends(), 'a', 'Edit'), 'b', 'Read'), seq(0, 0.9999), 400), 60, 400)

/** frames コマ進め、そのたびに仲間（ids を渡せばその仲間だけ）が右を向いていることを確かめる（振り返らない） */
const facingAhead = (start: Crew, frames: number, ids?: readonly string[]): Crew => {
  let crew = start
  for (let i = 0; i < frames; i += 1) {
    crew = advanceBy(crew, 1, 400)
    const facings = actors(crew)
      .filter((_, k) => k > 0 && (ids === undefined || ids.includes(crew[k]!.id)))
      .map(x => x.facing)
    expect({ i, facings }).toEqual({ i, facings: facings.map(() => 'right') })
  }
  return crew
}

/** 並び終えた位置か（a・b が、道具の分を含めた間隔で本体の後ろにいる） */
const expectSettled = (crew: Crew) => {
  const [main, a, b] = crew as [Member, Member, Member]
  const width = (m: Member) => MASCOTS[m.mascot].width
  expect(main.wanderer.x - a.wanderer.x).toBe(Math.max(width(main), width(a)) + 2 + REACH.hammer)
  expect(a.wanderer.x - b.wanderer.x).toBe(Math.max(width(a), width(b)) + 2 + REACH.magnifier)
}

test('parade-rejoin の R1・R2: 仲間が驚くと後ろの仲間はその場で待ち、驚き終えたら振り返らずに追いつく', () => {
  let crew = poke(linedWithProps(), 'a', true)
  const bx = crew[2]!.wanderer.x
  for (let i = 0; i < STARTLE_FRAMES - 1; i += 1) {
    crew = advanceBy(crew, 1, 400)
    const b = actors(crew)[2]!
    expect({ i, x: b.x, pose: b.pose, facing: b.facing }).toEqual({ i, x: bx, pose: 'stand', facing: 'right' }) // R1
    expect(crew[2]!.wanderer.x).toBeLessThan(crew[1]!.wanderer.x) // 追い越さない
  }
  expectSettled(facingAhead(crew, 30)) // R2
})

test('parade-rejoin の R1: 驚いた仲間より後ろの仲間は、すぐ後ろでなくても全員待つ', () => {
  const three = advanceBy(sync(hereMain(), ['a', 'b', 'c'], () => 0, 400), FADE_FRAMES, 400)
  let crew = poke(advanceBy(lineUp(three, seq(0, 0.9999), 400), 60, 400), 'a', true)
  expect(crew.slice(1).map(m => m.id)).toEqual(['a', 'b', 'c'])
  const behind = crew.slice(2).map(m => m.wanderer.x)
  crew = advanceBy(crew, STARTLE_FRAMES - 1, 400)
  expect(crew.slice(2).map(m => m.wanderer.x)).toEqual(behind)
})

/** 本体と、いる仲間 a・b・c（どれも x = 0）。本体は右向きにずっと歩く */
const threeFriends = (): Crew => advanceBy(sync(hereMain(), ['a', 'b', 'c'], () => 0, 400), FADE_FRAMES, 400)

test('parade-rejoin の R4: 並び順で後ろの仲間が止まっても、前の仲間は進み続ける', () => {
  let crew = poke(advanceBy(lineUp(threeFriends(), seq(0, 0.9999), 400), 60, 400), 'c', true)
  const before = crew.slice(1, 3).map(m => m.wanderer.x)
  crew = advanceBy(crew, 10, 400)
  expect(crew.slice(1, 3).map((m, k) => m.wanderer.x - before[k]!)).toEqual([10, 10]) // 本体と同じく 1 コマ 1 ピクセル
})

test('parade-rejoin の R5: 待っている間に道具を持つと、向きを変えずに下がり、後ろの仲間も続いて下がる', () => {
  const lined = advanceBy(lineUp(threeFriends(), seq(0, 0.9999), 400), 60, 400) // 誰も道具を持っていない
  let crew: Crew = lined.map(m => (m.id === 'a' ? { ...m, idle: DOZE_FRAMES } : m)) // a が居眠りする
  crew = advanceBy(wield(crew, 'c', 'Read'), 5, 400) // 待っている c が虫めがねを持つ
  crew = wield(crew, 'b', 'Edit') // 待っている b がハンマーを持つ
  for (let i = 0; i < 5; i += 1) {
    crew = advanceBy(crew, 1, 400)
    // b が下がるコマのうちに c も続いて下がり、c と b の間はどのコマでも 2 列以上空いている
    const drawn = actors(crew).map(actor => alone(actor, 200))
    const facings = actors(crew).slice(2).map(x => x.facing)
    expect({ i, facings, near: within(drawn[3]!, drawn[2]!, 2) }).toEqual({ i, facings: ['right', 'right'], near: false })
  }
  expect(actors(crew)[1]!.pose).toBe('sleep')
  const [, a, b, c] = crew as [Member, Member, Member, Member]
  const width = (m: Member) => MASCOTS[m.mascot].width
  expect(a.wanderer.x - b.wanderer.x).toBe(Math.max(width(a), width(b)) + 2 + REACH.hammer + bubbleReach(a.mascot)) // R7: 居眠りの鼻ちょうちんの分も空ける
  expect(b.wanderer.x - c.wanderer.x).toBe(Math.max(width(b), width(c)) + 2 + REACH.magnifier)
  // 描いた絵でも、すぐ前の仲間との間が 2 列以上空いている
  const drawn = actors(crew).map(actor => alone(actor, 200))
  expect([within(drawn[2]!, drawn[1]!, 2), within(drawn[3]!, drawn[2]!, 2)]).toEqual([false, false])
  // R1: 待っている間に道具をしまっても、前へは詰めない
  const stowed = advanceBy(crew.map(m => (m.id === 'b' ? { ...m, prop: null } : m)), 5, 400)
  expect(stowed.slice(2).map(m => m.wanderer.x)).toEqual(crew.slice(2).map(m => m.wanderer.x))
})

test('parade-rejoin の R7・契約 bubbleReach: 右へ進む行列でも、待っている仲間は前の仲間の鼻ちょうちんから 2 列以上離れる', () => {
  const lined = advanceBy(lineUp(threeFriends(), seq(0, 0.9999), 400), 60, 400)
  let crew: Crew = lined.map(m => (m.id === 'a' ? { ...m, idle: DOZE_FRAMES } : m)) // a が居眠りする
  expect(crew[0]!.parade?.heading).toBe('right')
  crew = advanceBy(crew, 3, 400) // 下がりきる
  let widest = 0
  for (let i = 0; i < 16; i += 1) {
    crew = advanceBy(crew, 1, 400)
    const drawn = actors(crew).map(actor => alone(actor, 200))
    expect({ i, near: within(drawn[2]!, drawn[1]!, 2) }).toEqual({ i, near: false })
    widest = Math.max(widest, bubblePixels(crew[1]!.nap!, 0).length)
  }
  expect(widest).toBe(8) // いちばんふくらんだコマも見た
})

test('parade-rejoin の R6: 行列を始めるとき、歩けない仲間は並び順の最後に回り、ほかの仲間は待たずに並ぶ', () => {
  const crew = withFriends()
  const x = crew[0]!.wanderer.x
  const placed: Crew = [
    crew[0]!,
    { ...crew[1]!, idle: DOZE_FRAMES, wanderer: { ...crew[1]!.wanderer, x: x - 25 } }, // a は本体のすぐ後ろで居眠り
    { ...crew[2]!, wanderer: { ...crew[2]!.wanderer, x: x - 60 } }, // b はその後ろ
  ]
  let lined = lineUp(placed, seq(0, 0.9999), 400)
  expect(lined.slice(1).map(m => m.id)).toEqual(['b', 'a'])
  const bx = lined[1]!.wanderer.x
  lined = advanceBy(lined, 5, 400)
  expect(lined[1]!.wanderer.x).toBeGreaterThan(bx) // b は待たずに本体を追う
})

test('parade-rejoin の R1・R2: 消えかけから戻る仲間の後ろでは待ち、戻ったら振り返らずに追いつく', () => {
  const lined = linedWithProps()
  let crew = advanceBy(sync(lined, ['b'], () => 0, 400), LEAP_FRAMES + 3, 400) // a が消えかける
  expect(crew[1]!.presence.kind).toBe('leaving')
  const bx = crew[2]!.wanderer.x
  crew = advanceBy(sync(crew, ['a', 'b'], () => 0, 400), 1, 400) // a が戻ってくる（現れかけ）
  expect(crew[1]!.presence.kind).toBe('arriving')
  expect(crew[2]!.wanderer.x).toBe(bx) // R1
  expectSettled(facingAhead(crew, 40, ['b'])) // R2
})

test('parade-rejoin の R1・R5: 回り込みの途中で前の仲間が止まると、進む向きを向いて後ろへ回り、立ち止まったら行列の向きを向く', () => {
  const crew = threeFriends()
  const placed: Crew = [
    placeMain(crew, 100)[0]!,
    { ...crew[1]!, wanderer: { ...crew[1]!.wanderer, x: 75 } }, // a は本体の後ろ
    { ...crew[2]!, wanderer: { ...crew[2]!.wanderer, x: 170 } }, // b・c は本体の前
    { ...crew[3]!, wanderer: { ...crew[3]!.wanderer, x: 200 } },
  ]
  let lined = advanceBy(lineUp(wield(placed, 'b', 'Edit'), seq(0, 0.9999), 400), 4, 400)
  expect(lined.slice(1).map(m => m.id)).toEqual(['a', 'b', 'c'])
  // 回り込みの途中で a が居眠りする。b・c はそのとき行列の向き（右）を向いていたとする
  lined = lined.map(m =>
    m.id === 'a' ? { ...m, idle: DOZE_FRAMES } : m.id === MAIN ? m : { ...m, wanderer: { ...m.wanderer, facing: 'right' as const } },
  )
  lined = advanceBy(lined, 1, 400)
  expect(actors(lined).slice(2).map(x => x.facing)).toEqual(['left', 'left']) // a より前にいるので、進む向き（左）を向いて下がる
  lined = advanceBy(lined, 80, 400)
  const [, a, b, c] = lined as [Member, Member, Member, Member]
  expect(b.wanderer.x).toBeLessThan(a.wanderer.x)
  expect(c.wanderer.x).toBeLessThan(b.wanderer.x)
  expect(actors(lined).slice(2).map(x => x.facing)).toEqual(['right', 'right']) // 立ち止まったら行列の向き
  const drawn = actors(lined).map(actor => alone(actor, 200))
  expect([within(drawn[2]!, drawn[1]!, 2), within(drawn[3]!, drawn[2]!, 2)]).toEqual([false, false])
})

/** 本体・a（ハンマー）・b（虫めがね）が左へ並び終えた行列 */
const linedLeftWithProps = (): Crew => {
  const holding = wield(wield(withFriends(), 'a', 'Edit'), 'b', 'Read')
  const leftward: Crew = [
    placeMain(holding, 200)[0]!,
    ...holding.slice(1).map((m, k) => ({ ...m, wanderer: { ...m.wanderer, x: 230 + 30 * k } })),
  ]
  return advanceBy(lineUp(leftward, seq(0, 0.9999), 400), 30, 400)
}

test('parade-rejoin の R7: 左へ進む行列で、待っている仲間はすぐ前の仲間の zZ・「!」から 2 列以上離れる', () => {
  const dozing = linedLeftWithProps().map(m => (m.id === 'a' ? { ...m, idle: DOZE_FRAMES } : m))
  const startled = poke(linedLeftWithProps(), 'a', true)
  for (const [kind, start] of [['doze', dozing], ['startle', startled]] as const) {
    expect(start[0]!.parade!.heading).toBe('left')
    let crew = advanceBy(start, 2, 400) // 記号を出し始めてから下がりきるまでの 2 コマを除く
    for (let i = 0; i < 15; i += 1) {
      // alone は文字のマス（zZ）を、4 つとも塗ったピクセルとして読む
      const drawn = actors(crew).map(actor => alone(actor, 200))
      expect({ kind, i, near: within(drawn[2]!, drawn[1]!, 2) }).toEqual({ kind, i, near: false })
      crew = advanceBy(crew, 1, 400)
    }
  }
})

test('parade-rejoin の R8: 行列の間に来た仲間は、最後尾で止まっている仲間より前に並び、待たずについていく', () => {
  let crew = advanceBy(lineUp(threeFriends(), seq(0, 0.9999), 400), 40, 400)
  crew = crew.map(m => (m.id === 'c' ? { ...m, idle: DOZE_FRAMES } : m)) // 最後尾の c が居眠りする
  crew = join(crew, 'd', () => 0.5, 400)
  expect(crew.slice(1).map(m => m.id)).toEqual(['a', 'b', 'd', 'c'])
  crew = advanceBy(crew, 70, 400)
  const [, , b, d] = crew as [Member, Member, Member, Member]
  expect(b.wanderer.x - d.wanderer.x).toBe(Math.max(MASCOTS[b.mascot].width, MASCOTS[d.mascot].width) + 2)
  expect(actors(crew)[3]!.facing).toBe('right')
})

test('parade-rejoin の R1・R2: 居眠りしている仲間の後ろでは待ち、起きたら振り返らずに追いつく', () => {
  let crew: Crew = linedWithProps().map(m => (m.id === 'a' ? { ...m, idle: DOZE_FRAMES } : m))
  const bx = crew[2]!.wanderer.x
  crew = advanceBy(crew, 20, 400)
  expect(actors(crew)[1]!.pose).toBe('sleep')
  // R1: 前へは進まない。R7: 鼻ちょうちんの分だけ下がる
  expect(crew[2]!.wanderer.x).toBe(bx - bubbleReach(crew[1]!.mascot))
  expect(advanceBy(crew, 5, 400)[2]!.wanderer.x).toBe(crew[2]!.wanderer.x)
  crew = wield(poke(crew, 'a', false), 'a', 'Edit') // ツールの呼び出しで起きる
  expectSettled(facingAhead(crew, 30)) // R2
})

test('parade-rejoin の R1・R2: 消えていく仲間の後ろでは待ち、消えきったら振り返らずに前へ詰める', () => {
  let crew = sync(advanceBy(lineUp(withFriends(), seq(0, 0.9999), 400), 60, 400), ['b'], () => 0, 400) // a が終わる
  const bx = crew[2]!.wanderer.x
  crew = advanceBy(crew, LEAP_FRAMES + FADE_FRAMES - 1, 400)
  expect(crew.map(m => [m.id, m.presence.kind])).toEqual([[MAIN, 'here'], ['a', 'leaving'], ['b', 'here']])
  expect(crew[2]!.wanderer.x).toBe(bx) // R1
  crew = facingAhead(crew, 30)
  expect(crew.map(m => m.id)).toEqual([MAIN, 'b'])
  expect(crew[0]!.wanderer.x - crew[1]!.wanderer.x).toBe(Math.max(MASCOTS.clawd.width, MASCOTS[crew[1]!.mascot].width) + 2) // R2
})

// ---- 重なり（.scratch/overlap/spec.md） ---------------------------------------

/** 帯の幅 width ピクセルに、actor の絵を置いたビットマップ */
const placed = (actor: Actor, width: number): boolean[][] => {
  const bitmap = MASCOTS[actor.mascot].draw(actor.facing, actor.pose)
  return Array.from({ length: MASCOT_HEIGHT }, (_, y) => Array.from({ length: width }, (_, x) => bitmap[y]![x - actor.x] ?? false))
}

/** front の塗りから 1 ピクセル以内（斜めを含む）か */
const near = (front: boolean[][], x: number, y: number) =>
  [-1, 0, 1].some(dy => [-1, 0, 1].some(dx => front[y + dy]?.[x + dx] === true))

/** back の上に front を描いたときに期待する絵: front の塗りと、front から 2 ピクセル以上離れた back の塗り */
const knockedOut = (back: boolean[][], front: boolean[][]) =>
  back.map((row, y) => row.map((on, x) => front[y]![x]! || (on && !near(front, x, y))))

test('R1・R2: 仲間が本体に重なると、仲間の塗りから 1 ドット以内の本体のドットが消え、それ以外は残る。後に描いた者が手前', () => {
  const back = clawd(0)
  const front = clawd(12, { mascot: 'ghost', color: BLUE })
  const b = placed(back, 32)
  const f = placed(front, 32)
  expect(pixels(decode(paint([back, front], 16), 16).lines)).toEqual(knockedOut(b, f))
  // 描く順を入れ替えると、消える側も入れ替わる
  expect(pixels(decode(paint([front, back], 16), 16).lines)).toEqual(knockedOut(f, b))
})

test('R3: 手前が薄くなっている途中なら、奥のドットは消えない', () => {
  const back = clawd(0)
  const drawn = pixels(decode(paint([back, clawd(12, { mascot: 'ghost', color: BLUE, opacity: 0.5 })], 16), 16).lines)
  placed(back, 32).forEach((row, y) => row.forEach((on, x) => on && expect({ x, y, lit: drawn[y]![x] }).toEqual({ x, y, lit: true })))
})

test('R4: 濃さ 1 の 2 体が重なっても、どのマスにも 2 体のドットが入らない（どの位置でも）', () => {
  for (let x = 2; x <= 20; x += 1) {
    const front = clawd(x, { mascot: 'ghost', color: BLUE })
    const drawn = pixels(decode(paint([clawd(0), front], 16), 16).lines)
    const f = placed(front, 32)
    for (let cy = 0; cy < MASCOT_HEIGHT; cy += 2) {
      for (let cx = 0; cx < 32; cx += 2) {
        const cell = [[cy, cx], [cy, cx + 1], [cy + 1, cx], [cy + 1, cx + 1]] as const
        const hasFront = cell.some(([y, px]) => f[y]![px])
        const hasBack = cell.some(([y, px]) => drawn[y]![px] && !f[y]![px])
        expect({ x, cx, cy, mixed: hasFront && hasBack }).toEqual({ x, cx, cy, mixed: false })
      }
    }
  }
})

// ---- 持ち替えてから 1.5 秒は見せ続ける（.scratch/props/spec.md の R23） --------------------

const MAGNIFIER_RIM = 0xc0c6cc

test('R23・S13〜S18・契約 grab・relax・decay: 持ち替えてから 15 コマは今の道具を見せ、たったら最後に求めた道具に持ち替える', () => {
  expect(SWAP_FRAMES).toBe(15)
  const decayBy = (grip: ReturnType<typeof grab> | null, frames: number) => {
    let next = grip
    for (let i = 0; i < frames; i += 1) next = decay(next)
    return next
  }
  // S14・S18: 虫めがねに持ち替えた直後にフラスコを求めると、15 コマたつまで虫めがねのまま
  const waiting = grab(grab(null, 'magnifier'), 'flask')
  expect(waiting).toMatchObject({ kind: 'magnifier', next: 'flask', using: 2 })
  expect(decayBy(waiting, SWAP_FRAMES - 1)).toMatchObject({ kind: 'magnifier', held: SWAP_FRAMES - 1, next: 'flask' })
  expect(decayBy(waiting, SWAP_FRAMES)).toMatchObject({ kind: 'flask', held: 0, next: null })
  // S14: 待っている間に別の道具を求めると、待つ道具を替える（最後に求めた道具）
  expect(relax(waiting, 'hammer')).toMatchObject({ kind: 'magnifier', next: 'hammer', using: 1 })
  // S17: 今と同じ道具を求めると、待ちを取りやめる
  expect(grab(waiting, 'magnifier')).toMatchObject({ kind: 'magnifier', next: null })
  // S13・S15: 同じ道具なら経過はそのまま、1 コマごとに 1 進み、15 で止まる
  expect(grab(decayBy(grab(null, 'hammer'), 4), 'hammer').held).toBe(4)
  expect(decayBy(grab(null, 'hammer'), 40)!.held).toBe(40) // 15 コマを過ぎても数え続ける（動きのコマになる。R24）
  // S16: 15 コマたっていれば、すぐ持ち替える
  expect(grab(decayBy(grab(null, 'hammer'), SWAP_FRAMES), 'pencil')).toMatchObject({ kind: 'pencil', held: 0, next: null })
  // 持ち替える前に余韻が尽きれば、持ち替えずにしまう
  const short = relax(relax(grab(null, 'magnifier'), 'magnifier', 3), 'flask', 3)
  expect(short).toMatchObject({ kind: 'magnifier', next: 'flask', using: 0, left: 3 })
  expect(decayBy(short, 3)).toBeNull()
})

test('register・R23: Read のすぐあとにテストの Bash が始まっても、虫めがねを見せてからフラスコに持ち替える', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  let finish: (result: unknown) => void = () => undefined
  on('tool.call', async (_$, e) =>
    (e as { tool: string }).tool === 'Bash' ? (new Promise(resolve => (finish = resolve)) as never) : ({ result: 'ok' } as never),
  )
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  await $.tool.call({ tool: 'Read', file_path: 'a.md' } as never)
  const test = $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  const start = frames.length
  await clock.advance(1200)
  const early = frames.slice(start)
  expect(early.some(cells => cellColors(cells).has(MAGNIFIER_RIM))).toBe(true) // 1.2 秒は虫めがねのまま
  expect(early.some(cells => cellColors(cells).has(FLASK_GLASS))).toBe(false)
  await clock.advance(800)
  expect(cellColors(frames[frames.length - 1]!).has(FLASK_GLASS)).toBe(true) // 2 秒でフラスコ
  finish({ result: 'ok' })
  await test
  await ui.unmount()
})

// ---- /config で時間を変える（.scratch/config/spec.md） ---------------------------------

test('config R3・契約 timingOf: 1〜3600 秒の数だけをコマ数にし、それ以外は既定値にする', () => {
  expect(timingOf({})).toEqual(DEFAULT_TIMING)
  expect(DEFAULT_TIMING).toEqual({ dozeFrames: DOZE_FRAMES, propFrames: PROP_FRAMES })
  expect(timingOf({ doze_seconds: 30, prop_seconds: 2.5 })).toEqual({ dozeFrames: 300, propFrames: 25 })
  expect(timingOf({ doze_seconds: 1, prop_seconds: 3600 })).toEqual({ dozeFrames: 10, propFrames: 36000 })
  for (const bad of [0, 0.5, 3601, -5, Number.NaN, '30', true, ['30']]) {
    expect(timingOf({ doze_seconds: bad, prop_seconds: bad })).toEqual(DEFAULT_TIMING)
  }
  const options = { doze_seconds: 30 }
  timingOf(options)
  expect(options).toEqual({ doze_seconds: 30 }) // 引数を変更しない
})

test('config R1: 居眠りまでのコマ数を timing で渡すと、そのコマ数で居眠りする', () => {
  const timing = { ...DEFAULT_TIMING, dozeFrames: 50 }
  let crew = hereMain()
  for (let i = 0; i < 49; i += 1) crew = advance(crew, 200, () => 0.5, timing)
  expect(actors(crew, timing)[0]!.pose).not.toBe('sleep')
  crew = advance(crew, 200, () => 0.5, timing)
  expect(actors(crew, timing)[0]).toMatchObject({ pose: 'sleep', emote: { kind: 'doze' } })
  expect(actors(crew)[0]!.pose).not.toBe('sleep') // 既定（60 秒）ならまだ起きている（R4）
})

test('config R1・register: doze_seconds = 2 なら、ツールを使わずに 2 秒たつと居眠りの zZ を描く', { options: { min_columns: 0, play: false, outfits: false, doze_seconds: 2 } }, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 40), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  const asleep = () => decode(frames[frames.length - 1]!, 40).lines.join('').includes('z')
  expect(asleep()).toBe(false)
  await clock.advance(2500)
  expect(asleep()).toBe(true)
  await ui.unmount()
})

test('config R2・register: prop_seconds = 3 なら、道具を使い終えてから 3 秒でしまう', { options: { min_columns: 0, play: false, outfits: false, prop_seconds: 3 } }, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  on('tool.call', async () => ({ result: 'ok' }) as never)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  await $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  await clock.advance(2000)
  expect(frames.slice(-20).some(cells => cellColors(cells).has(FLASK_GLASS))).toBe(true) // 使い終えてから 0〜2 秒
  await clock.advance(2000)
  expect(frames.slice(-10).some(cells => cellColors(cells).has(FLASK_GLASS))).toBe(false) // 3〜4 秒
  await ui.unmount()
})

// ---- 呼び出しが動いている間は眠らない（.scratch/emotes/spec.md の R11〜R13） ----------------

test('emotes R11〜R13・engage・disengage: 呼び出しが動いている間は眠らず、終わってから数え始める', () => {
  const busy = engage(hereMain(), MAIN)
  expect(busy[0]!.busy).toBe(1)
  const long = advanceBy(busy, DOZE_FRAMES * 2, 200)
  expect(long[0]!.idle).toBe(0) // R11: 途切れを数えない
  expect(actors(long)[0]!.pose).not.toBe('sleep')
  const done = disengage(long, MAIN)
  expect(done[0]!.busy).toBe(0)
  expect(actors(advanceBy(done, DOZE_FRAMES - 1, 200))[0]!.pose).not.toBe('sleep')
  expect(actors(advanceBy(done, DOZE_FRAMES, 200))[0]).toMatchObject({ pose: 'sleep', emote: { kind: 'doze' } })
  expect(disengage(done, MAIN)[0]!.busy).toBe(0) // R12: 0 より下げない
  expect(engage(busy, 'nobody')).toEqual(busy) // いない id では数えない
  expect(engage(assemble(), MAIN)[0]!.busy).toBe(0) // 消えきっている 1 体では数えない
  const gone = advanceBy(setMain(engage(busy, MAIN), false), LEAP_FRAMES + FADE_FRAMES + 1, 200)
  expect(gone[0]!.presence.kind).toBe('gone')
  expect(gone[0]!.busy).toBe(0) // R13: 消えきると 0
  const snapshot = JSON.stringify(busy)
  engage(busy, MAIN)
  disengage(busy, MAIN)
  expect(JSON.stringify(busy)).toBe(snapshot) // crew を変更しない
})

test('emotes R11・register: 居眠りの秒数を超えてテストが走っても眠らず、フラスコを持ち続け、終わってから眠る', { options: { min_columns: 0, play: false, outfits: false, doze_seconds: 2 } }, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  let finish: (result: unknown) => void = () => undefined
  on('tool.call', () => new Promise(resolve => (finish = resolve)) as never)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  const asleep = () => decode(frames[frames.length - 1]!, 60).lines.join('').includes('z')
  const call = $.tool.call({ tool: 'Bash', command: 'npm test' } as never)
  await clock.advance(6000) // 居眠りの 2 秒の 3 倍
  expect(asleep()).toBe(false)
  expect(frames.slice(-50).some(cells => cellColors(cells).has(FLASK_GLASS))).toBe(true)
  finish({ result: 'ok' })
  await call
  await clock.advance(1500)
  expect(asleep()).toBe(false) // 終わってから 1.5 秒はまだ起きている
  await clock.advance(1000)
  expect(asleep()).toBe(true) // 2.5 秒で眠る
  await ui.unmount()
})

// ---- 道具を見せている者は手前に描く（.scratch/overlap/spec.md の R6） ----------------------

test('overlap R6: 道具を見せている者は、渡した順に関わらず、見せていない者より手前に描く', () => {
  const ghost = (x: number): Actor => ({ mascot: 'ghost', x, facing: 'front', pose: 'stand', color: BLUE })
  const holder = clawd(10, { facing: 'left', prop: { kind: 'hourglass', side: 'left', beat: 0 } })
  const plain = clawd(10, { facing: 'left' })
  // 重なっている（道具が無ければ、渡す順で見え方が変わる）
  expect(paint([plain, ghost(14)], 20)).not.toBe(paint([ghost(14), plain], 20))
  // 道具を見せている本体は、先に渡しても後に渡しても手前
  expect(paint([holder, ghost(14)], 20)).toBe(paint([ghost(14), holder], 20))
  // 道具を見せていない者どうしは、渡した順のまま（R2）
  expect(paint([ghost(4), ghost(8)], 20)).not.toBe(paint([ghost(8), ghost(4)], 20))
})

// ---- 波乗り（.scratch/surf/spec.md） -----------------------------------------------

const BOARD = 0xf2c94c
const LIGHT = 0x86bff0
const DEEP = 0x2f6fb5
const WATER = 0x4a90d9
const FOAM = 0xe8f4ff

/** ひとりの本体（x の位置。帯の幅 200 ピクセルなら置ける x の最大は 182） */
const soloMain = (x = 50): Crew => hereMain(x).map(m => ({ ...m, wanderer: { ...m.wanderer, x } }))

/** 返す値と、呼ばれた回数を数える乱数 */
const counted = (value: number) => {
  let calls = 0
  return { random: () => ((calls += 1), value), calls: () => calls }
}

/** うねりを待っている本体（x の位置から heading へ）と、板に乗って進み始めるところの本体 */
const surfing = (x = 50): Crew => beginPlay(soloMain(x), 'surf', 200, () => 0.5)
const riding = (x = 50): Crew => advanceBy(surfing(x), RISE_FRAMES, 200)

test('play R1・R2・T2〜T7・契約 startPlay・playable: 条件がそろえば始め、始められる遊びから乱数で選ぶ。T2〜T5 では乱数を使わない', () => {
  expect([PLAY_CHANCE, MIN_RIDE, MIN_CHASE, SURF_PACE, RISE_FRAMES, CRASH_FRAMES]).toEqual([1 / 600, 30, 60, 3, 10, 16])
  expect(playable(50, 182)).toEqual(['surf', 'butterfly'])
  expect(playable(20, 42)).toEqual([]) // 広いほうの奥行き 22 では波乗りも蝶々もできない（T5）
  expect(playable(10, 50)).toEqual(['surf']) // 奥行き 40
  // T7: 1 回目の乱数で始めるかを、2 回目でどれにするかを決める
  const crew = soloMain(50)
  const snapshot = JSON.stringify(crew)
  for (const [pick, kind] of [[0, 'surf'], [0.99, 'butterfly']] as const) {
    const values = [0, pick, 0.5]
    let calls = 0
    const started = startPlay(crew, () => values[calls++]!, 200)
    expect(started[0]!.play?.kind).toBe(kind)
    expect(calls).toBe(kind === 'butterfly' ? 3 : 2) // 蝶々は飛んでいられる長さも選ぶ
  }
  expect(JSON.stringify(crew)).toBe(snapshot) // crew を変更しない
  // 波乗り・蝶々は広いほうを向く
  expect(beginPlay(soloMain(50), 'surf', 200, () => 0.5)[0]!).toMatchObject({ play: { kind: 'surf', heading: 'right', phase: 'rise', age: 0 }, wanderer: { facing: 'right' } })
  expect(beginPlay(soloMain(150), 'butterfly', 200, () => 0.5)[0]!.play).toMatchObject({ kind: 'butterfly', heading: 'left' })
  // T6: 乱数が外れると始めない（乱数は 1 回）
  const miss = counted(PLAY_CHANCE)
  expect(startPlay(crew, miss.random, 200)).toBe(crew)
  expect(miss.calls()).toBe(1)
  // T2〜T5: 始めず、乱数も使わない
  const none = counted(0)
  const notAlone = sync(soloMain(), ['a'], () => 0, 200)
  const startled = poke(soloMain(), MAIN, true)
  const busy = surfing()
  for (const c of [notAlone, startled, busy]) expect(startPlay(c, none.random, 200)).toBe(c)
  const cramped = soloMain(20)
  expect(startPlay(cramped, none.random, 18 + 42)).toBe(cramped) // T5: 始められる遊びが無い
  expect(none.calls()).toBe(0)
})

test('surf R17・S11: 1 秒のあいだ、その場で後ろのうねりを振り返り、7 コマ目に板へ飛び乗って前を向く', () => {
  const start = surfing(50)
  for (let i = 0; i < RISE_FRAMES; i += 1) {
    const now = advanceBy(start, i, 200)
    expect(now[0]!.play).toEqual({ kind: 'surf', heading: 'right', phase: 'rise', age: i })
    expect(now[0]!.wanderer.x).toBe(50)
    expect({ i, look: surfLook(now[0]!.play as Surf) }).toMatchObject({ i, look: i < 7 ? { facing: 'left', onBoard: false } : { facing: 'right', onBoard: true } })
  }
  expect(riding(50)[0]!).toMatchObject({ play: { phase: 'ride', age: 0 }, wanderer: { x: 50 } })
})

test('surf R2〜R5・S4・S5・S8: 1 コマ 3 ピクセル滑り、端の手前で止まって波が砕け、16 コマで立ち止まる', () => {
  const one = advance(riding(50), 200, () => 0.5)
  expect(one[0]!.wanderer).toMatchObject({ x: 50 + SURF_PACE, facing: 'right' }) // S4
  expect(one[0]!.play).toEqual({ kind: 'surf', heading: 'right', phase: 'ride', age: 1 })
  // S5: 次で端（置ける x の最大 182）を越えるなら、その場で止まって波が砕ける
  const nearEdge = riding(50).map(m => ({ ...m, wanderer: { ...m.wanderer, x: 181 } }))
  const edge = advance(nearEdge, 200, () => 0.5)
  expect(edge[0]!.wanderer.x).toBe(181)
  expect(edge[0]!.play).toMatchObject({ kind: 'surf', phase: 'crash', age: 0 })
  // S8: 砕けている間は動かず、16 コマで終わる
  const crashing = advanceBy(edge, CRASH_FRAMES - 1, 200)
  expect(crashing[0]!.play).toMatchObject({ kind: 'surf', phase: 'crash', age: CRASH_FRAMES - 1 })
  expect(crashing[0]!.wanderer.x).toBe(181)
  const landed = advanceBy(edge, CRASH_FRAMES, 200)
  expect(landed[0]!.play).toBeNull()
  expect(landed[0]!.wanderer.mode).toBe('pause') // R5: 立ち止まってから歩き出す
})

test('surf R6・R7・R11・S6・S7・S9・S10・S12・S13: 仲間が来ると波が砕け、驚く・居眠り・引っ込められるとやめ、波乗りの間は行列を始めない', () => {
  const join = (crew: Crew) => sync(crew, ['a'], () => 0, 200)
  // S6: 乗っている間に仲間が加わると、その場で止まって波が砕ける
  const crowded = advance(join(riding(50)), 200, () => 0.5)
  expect(crowded[0]!).toMatchObject({ play: { kind: 'surf', phase: 'crash', age: 0 }, wanderer: { x: 50 } })
  // S9: 砕けている間はそのまま続く
  expect(advanceBy(crowded, 3, 200)[0]!.play).toMatchObject({ phase: 'crash', age: 3 })
  // S12: うねりを待つ間に加わっても、板に乗るまで続け、乗ったところで砕ける
  const early = join(advanceBy(surfing(50), 2, 200))
  expect(advanceBy(early, RISE_FRAMES - 2, 200)[0]!.play).toMatchObject({ phase: 'ride', age: 0 })
  expect(advanceBy(early, RISE_FRAMES - 1, 200)[0]!).toMatchObject({ play: { phase: 'crash', age: 0 }, wanderer: { x: 50 } })
  // S7・S10・S13: 驚く・居眠りする・引っ込められると、どの段階でもその場でやめる
  for (const crew of [surfing(), riding(), crowded.slice(0, 1)]) {
    expect(advance(poke(crew, MAIN, true), 200, () => 0.5)[0]!.play).toBeNull()
    expect(advance(crew.map(m => ({ ...m, idle: DOZE_FRAMES })), 200, () => 0.5)[0]!.play).toBeNull()
    expect(advance(setMain(crew, false), 200, () => 0.5)[0]!.play).toBeNull()
    // R11: 行列を始めない
    const here = join(crew).map(m => (m.id === 'a' ? { ...m, presence: HERE } : m))
    expect(lineUp(here, () => 0, 200)[0]!.parade).toBeNull()
  }
})

test('surf R8・R9・契約 Actor.surf: 波乗りの間は向かう側を向き、道具を描かず、段階とコマ数が Actor に渡る', () => {
  const held = wield(riding(), MAIN, 'Edit')
  const actor = actors(held)[0]!
  expect(actor).toMatchObject({ facing: 'right', pose: 'stand', surf: { heading: 'right', phase: 'ride', age: 0 } })
  expect(actor.prop).toBeUndefined() // R8
  expect(held[0]!.prop).not.toBeNull() // 道具は持ったまま（数と残りは変わり続ける）
})

test('surf R18・契約 surfLook: 乗って 1 秒後と、そのあと 4 秒ごとに、背中・後ろ・正面と 1 回転する', () => {
  const look = (age: number, heading: Surf['heading'] = 'right') => {
    const { facing, pose } = surfLook({ heading, phase: 'ride', age })
    return pose === 'back' ? 'back' : facing
  }
  expect(SPIN_EVERY).toBe(40)
  for (const from of [0, SPIN_EVERY, SPIN_EVERY * 2]) {
    expect(Array.from({ length: 8 }, (_, i) => look(from + 9 + i))).toEqual(['right', 'back', 'back', 'left', 'left', 'front', 'front', 'right'])
  }
  expect(Array.from({ length: 8 }, (_, i) => look(9 + i, 'left'))).toEqual(['left', 'back', 'back', 'right', 'right', 'front', 'front', 'left'])
  // 後ろ姿は、目が無いだけで輪郭は正面と同じ
  const back = MASCOTS.clawd.draw('front', 'back')
  const front = MASCOTS.clawd.draw('front', 'stand')
  expect(back.flat().filter(Boolean).length).toBe(front.flat().filter(Boolean).length + 2)
  expect(front.every((row, y) => row.every((on, x) => !on || back[y]![x]))).toBe(true)
})

test('surf R4・R19・契約 surfLook: 砕けて 5 コマ目に板から降り、9〜14 コマ目に左右へ 1 ピクセルずつ震え、終わりは止まる', () => {
  const looks = Array.from({ length: CRASH_FRAMES }, (_, age) => surfLook({ heading: 'right', phase: 'crash', age }))
  expect(looks.map(l => l.onBoard)).toEqual(looks.map((_, age) => age < 5))
  expect(looks.map(l => l.shake)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, -1, 1, -1, 1, -1, 1, 0])
  // 震えは Actor の x に出るだけで、本体の位置は変わらない
  const crew: Crew = riding(50).map(m => ({ ...m, play: { kind: 'surf' as const, heading: 'right' as const, phase: 'crash' as const, age: 10 } }))
  expect(actors(crew)[0]!.x).toBe(51)
  expect(crew[0]!.wanderer.x).toBe(50)
})

/** 本体の左端 x = 0 での、波乗りのピクセル */
const wash = (surf: Partial<Surf> = {}) => surfPixels({ heading: 'right', phase: 'ride', age: 0, ...surf }, 0)

test('surf R9・契約 surfPixels: 板・水面・波・泡を描き、水は上ほど明るい 3 色で、左へ進むときは反転する', () => {
  const right = wash()
  const of = (pixels: typeof right, color: number) => pixels.filter(p => p.color === color)
  expect(of(right, BOARD).filter(p => p.y === 4).map(p => p.x)).toEqual(Array.from({ length: 20 }, (_, i) => i - 1)) // 本体の幅 + 2
  expect(of(right, FOAM).length).toBeGreaterThanOrEqual(3)
  // 水面は波の後ろの端（-16）から板の先 + 2（20）まで、切れ目なし
  const surface = new Set(right.filter(p => p.y === 5).map(p => p.x))
  expect(Array.from({ length: 37 }, (_, i) => i - 16).every(x => surface.has(x))).toBe(true)
  // 波は本体の後ろ（右へ進むなら左）で、マスの行ごとに 1 色
  for (const [color, rows] of [[LIGHT, [0, 1]], [WATER, [2, 3]], [DEEP, [4, 5]]] as const) {
    expect(of(right, color).length).toBeGreaterThan(0)
    expect(of(right, color).every(p => (rows as readonly number[]).includes(p.y))).toBe(true)
  }
  expect(of(right, WATER).every(p => p.x < 0)).toBe(true)
  expect(of(wash({ heading: 'left' }), WATER).every(p => p.x > 17)).toBe(true)
})

test('surf R20: 波の後ろに、遠いほどまばらな航跡が残り、進んでも帯での位置が変わらない', () => {
  const trail = (x: number) => new Set(surfPixels({ heading: 'right', phase: 'ride', age: 0 }, x).filter(p => p.y === 5 && p.x < x - 16).map(p => p.x))
  const here = trail(100)
  const count = (from: number, to: number) => [...here].filter(x => x >= from && x < to).length
  expect(count(64, 84)).toBeGreaterThan(count(44, 64))
  expect(count(44, 64)).toBeGreaterThan(0)
  expect(Math.min(...here)).toBeGreaterThanOrEqual(44) // 40 ピクセルまで
  // 1 コマ（3 ピクセル）進んだあとの航跡は、進む前にもあった場所だけ（またたかない）。波が離れたばかりの場所を除く
  expect([...trail(103)].filter(x => x < 84).every(x => here.has(x))).toBe(true)
})

test('surf R17・契約 surfPixels: うねりは後ろから寄ってきて、低いところから高くなる', () => {
  const swell = (age: number) => wash({ phase: 'rise', age }).filter(p => p.y < 5 && p.color !== BOARD)
  const crest = (age: number) => Math.min(...swell(age).map(p => p.y))
  const front = (age: number) => Math.max(...swell(age).map(p => p.x))
  expect(crest(0)).toBe(4)
  expect(crest(RISE_FRAMES - 1)).toBe(0)
  expect(front(RISE_FRAMES - 1)).toBeGreaterThan(front(0) + 15)
})

test('surf R4・R19・契約 surfPixels: 波は前へつぶれて無くなり、水滴が左右へ飛んで落ち、水面と板も引いて、終わりには何も残らない', () => {
  const at = (age: number) => wash({ phase: 'crash', age })
  const wave = (age: number) => at(age).filter(p => p.y < 5 && p.color === WATER).length
  expect(wave(0)).toBeGreaterThan(0)
  expect(wave(4)).toBe(0)
  for (const side of [(x: number) => x < 0, (x: number) => x > 17]) expect(at(5).some(p => p.color === FOAM && p.y < 5 && side(p.x))).toBe(true)
  expect(at(5).some(p => p.color === BOARD)).toBe(true) // 流れていく板
  expect(at(12).some(p => p.color === BOARD)).toBe(false)
  expect(at(CRASH_FRAMES - 1).filter(p => p.y >= 0)).toEqual([])
  // 水滴は横 2 ピクセルで、x の偶奇によらずマスにそろう
  for (const x of [0, 1]) {
    const drops = surfPixels({ heading: 'right', phase: 'crash', age: 7 }, x).filter(p => p.color === FOAM && p.y < 5)
    expect(drops.filter((_, i) => i % 2 === 0).every((p, i) => p.x % 2 === 0 && drops[i * 2 + 1]!.x === p.x + 1)).toBe(true)
  }
})

test('surf R9・paint: 波乗りの本体は 1 ピクセル浮いて脚を描かず、板・水面・波の色で描く', () => {
  const columns = 30
  const cells = paint([clawd(30, { facing: 'right', surf: { heading: 'right', phase: 'ride', age: 0 } })], columns)
  const colors = cellColors(cells)
  for (const color of [ORANGE, BOARD, WATER, DEEP, FOAM]) expect(colors.has(color)).toBe(true)
  // 最下段のマス（ピクセルの 4・5 行目）には、本体の橙が無い（脚の代わりに板）
  expect(colorGrid(cells, columns).slice(4).flat().includes(ORANGE)).toBe(false)
  // 浮かせても頭は切れない（Clawd の最上行は空き）
  expect(litCount(decode(cells, columns).lines)).toBeGreaterThan(litCount(decode(paint([clawd(30)], columns), columns).lines))
})

test('surf R9・paint: 板の下のマスは、板に乗っている間ずっと板の黄と水の青の 2 色で描く（黄色い歯にならない）', () => {
  const columns = 30
  const onBoard: Surf[] = [
    ...[7, 8, 9].map(age => ({ heading: 'right' as const, phase: 'rise' as const, age })),
    ...[0, 2, 4, 6].map(age => ({ heading: 'right' as const, phase: 'ride' as const, age })),
    ...[0, 2, 4].map(age => ({ heading: 'right' as const, phase: 'crash' as const, age })),
  ]
  for (const surf of onBoard) {
    // x = 30（偶数）なら板（-1〜18 → 29〜48）は 1 マス目の途中から始まるので、板の全幅を含むマス（15〜23 列）を見る
    const cells = paint([clawd(30, { facing: 'right', surf })], columns)
    const words = new Uint32Array(Uint8Array.from(atob(cells), c => c.charCodeAt(0)).buffer)
    for (let col = 15; col <= 23; col += 1) {
      const at = ((SPRITE_ROWS - 1) * columns + col) * 3
      expect({ col, surf, colors: [words[at + 1], words[at + 2]].sort() }).toEqual({ col, surf, colors: [BOARD, DEEP].sort() })
    }
  }
})

test('surf R9・paint: 泡は、マスとの位置がどちらにずれても描かれる', () => {
  for (const x of [30, 31]) {
    const cells = paint([clawd(x, { facing: 'right', surf: { heading: 'right', phase: 'ride', age: 0 } })], 30)
    expect({ x, foam: cellColors(cells).has(FOAM) }).toEqual({ x, foam: true })
  }
})

test('surf R13・契約 surfPixels: 乗っている間、波は 2 コマごとに 4 つの形を順に回し、8 コマで元に戻る', () => {
  const key = (age: number) => JSON.stringify(wash({ age }))
  expect(SWELL_FRAMES).toBe(2)
  const shapes = [0, 2, 4, 6].map(key)
  expect(new Set(shapes).size).toBe(4)
  expect(key(1)).toBe(key(0))
  expect(key(8)).toBe(key(0))
  expect(key(9)).toBe(key(1))
})

test('surf R14: 板の先と後ろを、形ごとに交互に 1 ピクセル上げる', () => {
  const raised = (age: number, heading: Surf['heading'] = 'right') => wash({ age, heading }).filter(p => p.color === BOARD && p.y === 3).map(p => p.x)
  expect(raised(0)).toEqual([18, 19]) // 先
  expect(raised(2)).toEqual([]) // 平ら
  expect(raised(4)).toEqual([-1]) // 後ろ
  expect(raised(6)).toEqual([])
  // 左へ進むときは反転する（先は左）
  expect(raised(0, 'left')).toEqual([-1, -2])
})

test('surf R15・R18: どの形でも板の先の前（帯の上のほう）にしぶきを描き、回っている間は大きくする', () => {
  const bow = (age: number) => wash({ age }).filter(p => p.color === FOAM && p.x > 18 && p.y < 5)
  for (const age of [0, 2, 4, 6]) {
    expect({ age, some: bow(age).length > 0, high: bow(age).every(p => p.y >= 1 && p.y <= 3) }).toEqual({ age, some: true, high: true })
  }
  expect(bow(10).length).toBeGreaterThan(bow(18).length) // 10 コマ目と 18 コマ目は同じ形。10 コマ目は回っている
})

test('surf R16・paint: 波乗りの初めから終わりまで、向き・x の偶奇によらず、本体の塗りは欠けも増えもしない', () => {
  const columns = 100
  for (const x of [40, 41, 140, 141]) {
    let crew = surfing(x)
    const phases = new Set<string>()
    for (let i = 0; i < 100 && crew[0]!.play !== null; i += 1) {
      const surf = crew[0]!.play as Surf
      phases.add(surf.phase)
      const actor = actors(crew)[0]!
      const { onBoard } = surfLook(surf)
      const body = MASCOTS.clawd.draw(actor.facing, actor.pose)
      const expected = new Set(body.flatMap((row, sy) => row.flatMap((on, dx) => (on && !(onBoard && sy === MASCOT_HEIGHT - 1) ? [`${actor.x + dx},${sy - (onBoard ? 1 : 0)}`] : []))))
      const grid = colorGrid(paint([actor], columns), columns)
      const orange = new Set(grid.flatMap((row, y) => row.flatMap((c, px) => (c === ORANGE ? [`${px},${y}`] : []))))
      expect({ x, i, phase: surf.phase, lost: [...expected].filter(p => !orange.has(p)), extra: [...orange].filter(p => !expected.has(p)) }).toEqual({ x, i, phase: surf.phase, lost: [], extra: [] })
      crew = advance(crew, 200, () => 0.5)
    }
    expect({ x, phases: [...phases], over: crew[0]!.play }).toEqual({ x, phases: ['rise', 'ride', 'crash'], over: null })
  }
})

/**
 * ひとりの本体を `minutes` 分歩かせ、帯に黄色（波乗りの板と蝶々の胴の色）が出たか（ひとり遊びをしたか）。
 * 小踊りだけでは黄色が出ないが、10 分の遊びがすべて小踊りになる確率は無視できる。
 * 居眠りしないよう、設定の居眠りまでの秒数を 3600 にして呼ぶ
 * （終わらないツール呼び出しで起こしておく形は、呼び出しのフックが時間切れで外されるので使えない）
 */
async function playsWithin($: Parameters<TestBody>[0], on: On, minutes: number): Promise<boolean> {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  let played = false
  on('ui.blit', async (_$, e) => {
    if ('cells' in e && cellColors(e.cells).has(BOARD)) played = true
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 100), surface: 'terminal' })
  await clock.advance(minutes * 60_000)
  await ui.unmount()
  return played
}

test('play R5・T1・register: play が false なら、10 分ひとりで歩いてもひとり遊びをしない', { options: { min_columns: 0, play: false, outfits: false, doze_seconds: 3600 }, timeoutMs: HEAVY_TIMEOUT_MS }, async ($, on) => {
  expect(await playsWithin($, on, 10)).toBe(false)
})

test('play R1・R5・register: play がオン（既定）なら、10 分ひとりで歩く間にひとり遊びをする', { options: { min_columns: 0, outfits: false, doze_seconds: 3600 }, timeoutMs: HEAVY_TIMEOUT_MS }, async ($, on) => {
  expect(await playsWithin($, on, 10)).toBe(true)
})

// ---- テストが通ったら紙吹雪（.scratch/cheer/spec.md） --------------------------------

/**
 * 紙吹雪が描かれているか。桃（鉛筆の消しゴム・蝶々の羽と同じ色）と青（波乗りの水と同じ色）は、鉛筆もひとり遊びも無い場面では紙吹雪にしか出ない。
 * 紙片が道具や「!」と同じマスに入ると、そのマスでは色が混ざって消えることがあるので、2 色のどちらかで見る
 */
const hasConfetti = (cells: string) => cellColors(cells).has(0xf08fa8) || cellColors(cells).has(0x4a90d9)

/** 紙片で埋まったマスの数（5 色。1 体が一度に出すのは 8 枚まで） */
const confettiCells = (cells: string): number => {
  const words = new Uint32Array(Uint8Array.from(atob(cells), c => c.charCodeAt(0)).buffer)
  const colors = new Set([0xe04f4f, 0xf2c94c, 0x5cd67a, 0x4a90d9, 0xf08fa8])
  return Array.from({ length: words.length / 3 }, (_, i) => i * 3).filter(at => words[at] === 0x2588 && colors.has(words[at + 1]!)).length
}

test('cheer R1・契約 celebrate: 呼び出し元に CHEER_FRAMES 降らせ、降っている間なら戻す。いない id・消えきった 1 体では何もしない', () => {
  expect(CHEER_FRAMES).toBe(15)
  const crew = hereMain()
  const snapshot = JSON.stringify(crew)
  const cheered = celebrate(crew, MAIN)
  expect(JSON.stringify(crew)).toBe(snapshot)
  expect(cheered[0]!.cheer).toBe(CHEER_FRAMES)
  expect(advanceBy(cheered, 5, 200)[0]!.cheer).toBe(CHEER_FRAMES - 5)
  expect(celebrate(advanceBy(cheered, 5, 200), MAIN)[0]!.cheer).toBe(CHEER_FRAMES) // 戻す
  expect(celebrate(crew, 'nobody')).toEqual(crew)
  expect(celebrate(assemble(), MAIN)[0]!.cheer).toBe(0) // 消えきっている
})

test('cheer R2・契約 confettiPixels: 8 枚・5 色・2×2 でマスにそろい、同じマスに 2 枚入らず、3 コマで 1 マス落ち、下端で消える', () => {
  for (const x of [10, 11]) {
    const frames = Array.from({ length: CHEER_FRAMES }, (_, i) => confettiPixels(CHEER_FRAMES - i, 18, x))
    expect(new Set(frames.flat().map(p => p.color)).size).toBe(5)
    for (const frame of frames) {
      expect(frame.length % 4).toBe(0) // 2×2 の紙片だけ
      expect(frame.every(p => p.y >= 0 && p.y <= 5)).toBe(true)
      // マス（2×2）ごとに 1 色・4 ピクセルちょうど
      const cells = new Map<string, { color: number; count: number }>()
      for (const p of frame) {
        const key = `${Math.floor((x + p.dx) / 2)},${Math.floor(p.y / 2)}`
        const cell = cells.get(key) ?? { color: p.color, count: 0 }
        expect(cell.color).toBe(p.color)
        cells.set(key, { color: p.color, count: cell.count + 1 })
      }
      expect([...cells.values()].every(c => c.count === 4)).toBe(true)
    }
    expect(Math.max(...frames.map(f => f.length / 4))).toBe(8) // 8 枚がそろって見えるコマがある
    // 最初の紙片（いちばん左の赤）は 3 コマで 1 マス落ちる。赤はもう 1 枚（6 枚目）あるので、いちばん左のものを見る
    const redRow = (i: number) => {
      const reds = frames[i]!.filter(p => p.color === 0xe04f4f)
      const leftmost = Math.min(...reds.map(p => p.dx))
      return Math.min(...reds.filter(p => p.dx <= leftmost + 1).map(p => p.y))
    }
    expect([redRow(0), redRow(2), redRow(3), redRow(6)]).toEqual([0, 0, 2, 4])
    expect(confettiPixels(1, 18, x)).toEqual([]) // 最後のコマにはすべて落ちきっている
  }
})

test('cheer R4・R5: 紙吹雪は道具や歩きに重ねて描き、出入りの途中は描かない', () => {
  const held = celebrate(wield(hereMain(), MAIN, 'Bash', 'npm test'), MAIN)
  const actor = actors(held)[0]!
  expect(actor.confetti).toEqual({ left: CHEER_FRAMES })
  expect(actor.prop?.kind).toBe('flask') // R5: 道具はそのまま
  expect(actors(celebrate(setMain(hereMain(), false), MAIN))[0]!.confetti).toBeUndefined() // R4
  expect([0, 1, 2, 3].some(i => hasConfetti(paint(actors(advanceBy(held, i, 200)), 40)))).toBe(true)
})

test('cheer R1・R3・register: テストの Bash が成功したときだけ紙吹雪を降らせる', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  let outcome: unknown = { result: 'ok' }
  on('tool.call', async () => outcome as never)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  const confettiAfter = async (input: unknown) => {
    const start = frames.length
    await $.tool.call(input as never)
    await clock.advance(1600)
    return frames.slice(start).some(hasConfetti)
  }
  expect(await confettiAfter({ tool: 'Bash', command: 'git status' })).toBe(false) // R3: テストでない
  outcome = { isError: true, result: 'failed' }
  expect(await confettiAfter({ tool: 'Bash', command: 'npm test' })).toBe(false) // R3: 失敗
  outcome = { result: 'ok' }
  expect(await confettiAfter({ tool: 'Bash', command: 'npm test' })).toBe(true) // R1
  await ui.unmount()
})

// タスクの終わり（.scratch/cheer/spec.md の R6〜R13）

/** 実際の TaskUpdate の結果の形 */
const changed = (taskId: string, from: string, to: string) => ({ success: true, taskId, updatedFields: ['status'], statusChange: { from, to } })

test('cheer R6・R11・契約 newsOf: 結果の状態の変化だけを読み、失敗・変化なし・知らない形では null', () => {
  expect(newsOf('TaskCreate', { task: { id: '3', subject: 's' } })).toEqual({ kind: 'opened', id: '3' })
  expect(newsOf('TaskUpdate', changed('3', 'in_progress', 'completed'))).toEqual({ kind: 'finished', id: '3' })
  expect(newsOf('TaskUpdate', changed('3', 'pending', 'completed'))).toEqual({ kind: 'finished', id: '3' })
  expect(newsOf('TaskUpdate', changed('3', 'pending', 'deleted'))).toEqual({ kind: 'dropped', id: '3' })
  expect(newsOf('TaskUpdate', changed('3', 'completed', 'in_progress'))).toEqual({ kind: 'opened', id: '3' })
  expect(newsOf('TaskList', { tasks: [{ id: '1', status: 'completed' }, { id: '2', status: 'pending' }, { id: '4', status: 'in_progress' }] })).toEqual({
    kind: 'listed',
    open: ['2', '4'],
  })
  const nothing: [string, unknown][] = [
    ['TaskUpdate', changed('3', 'pending', 'in_progress')], // 始めた
    ['TaskUpdate', { success: true, taskId: '3', updatedFields: [] }], // 終わっているものをもう一度
    ['TaskUpdate', { success: true, taskId: '3', updatedFields: ['subject'] }],
    ['TaskUpdate', { success: false, taskId: '3', updatedFields: [], error: 'Task not found' }],
    ['TaskUpdate', { ...changed('3', 'pending', 'completed'), success: false }],
    ['Read', { task: { id: '3' } }],
    ...['TaskCreate', 'TaskUpdate', 'TaskList'].flatMap(tool => ['ok', null, undefined, 3, [], {}, { task: 'x', tasks: 'x' }].map((bad): [string, unknown] => [tool, bad])),
  ]
  for (const [tool, result] of nothing) expect({ tool, result, news: newsOf(tool, result) }).toEqual({ tool, result, news: null })
})

test('cheer R6・R7・R10・R11・契約 follow: 最後の 1 件なら all、途中と知らないタスクは one、消しただけでは喜ばない', () => {
  const run = (...news: TaskNews[]) => {
    let open: readonly string[] = []
    return news.map(n => {
      const next = follow(open, n)
      open = next.open
      return next.joy
    })
  }
  const opened = (id: string): TaskNews => ({ kind: 'opened', id })
  const finished = (id: string): TaskNews => ({ kind: 'finished', id })
  expect(run(opened('1'), opened('2'), finished('1'), finished('2'))).toEqual([null, null, 'one', 'all'])
  expect(run(finished('9'))).toEqual(['one']) // R10: 途中から見始めた
  expect(run({ kind: 'listed', open: ['9'] }, finished('9'))).toEqual([null, 'all']) // 一覧が分かれば all
  expect(run(opened('1'), opened('2'), finished('1'), { kind: 'dropped', id: '2' })).toEqual([null, null, 'one', null]) // R11
  expect(run(opened('1'), finished('1'), opened('1'), finished('1'))).toEqual([null, 'all', null, 'all']) // やり直し
  const open = ['1', '2']
  follow(open, finished('1'))
  expect(open).toEqual(['1', '2']) // 引数を変更しない
})

test('cheer R6・R7・契約 rejoice: id の 1 体だけ、null なら全員が跳ねて紙吹雪を降らせ、居眠りから起きる', () => {
  const crew = nap(advanceBy(sync(hereMain(), ['a', 'b'], () => 0, 200), FADE_FRAMES, 200), 'b')
  expect(crew[2]!.idle).toBe(DOZE_FRAMES)
  const joys = (c: Crew) => c.map(m => [m.cheer, m.hop])
  expect(joys(rejoice(crew, 'a'))).toEqual([[0, 0], [CHEER_FRAMES, HOP_FRAMES], [0, 0]])
  expect(rejoice(crew, 'a')[2]!.idle).toBe(DOZE_FRAMES)
  const all = rejoice(crew, null)
  expect(joys(all)).toEqual(Array(3).fill([CHEER_FRAMES, HOP_FRAMES]))
  expect(all[2]!.idle).toBe(0)
  expect(joys(rejoice(crew, 'nobody'))).toEqual(joys(crew))
  expect(rejoice(assemble(), null)[0]!.cheer).toBe(0) // 消えきっている本体
})

test('cheer R8・R9・R12: 跳ねている間は 1・1・0・1・1・0 浮いて歩き続け、飾りを付けている間は浮かない。テストの成功では跳ねない', () => {
  const lifts = (start: Crew) => {
    const seen: number[] = []
    for (let i = 0, c = start; i < 8; i += 1, c = advanceBy(c, 1, 200)) seen.push(actors(c)[0]!.lift ?? 0)
    return seen
  }
  expect(lifts(rejoice(hereMain(), MAIN))).toEqual([1, 1, 0, 1, 1, 0, 0, 0])
  expect([HOP_FRAMES, hopLift(0)]).toEqual([6, 0])
  expect(advanceBy(rejoice(hereMain(), MAIN), 6, 200)[0]!.wanderer.x).toBe(advanceBy(hereMain(), 6, 200)[0]!.wanderer.x) // 歩き方は同じ
  expect(actors(rejoice(wield(hereMain(), MAIN, 'Edit'), MAIN))[0]!.prop).toMatchObject({ kind: 'hammer', beat: 0 })
  const crowned: Crew = [{ ...hereMain()[0]!, outfit: 'crown', wear: 100 }]
  expect(lifts(rejoice(crowned, MAIN))).toEqual(Array(8).fill(0)) // R9
  expect(actors(rejoice(crowned, MAIN))[0]!.confetti).toEqual({ left: CHEER_FRAMES })
  expect(actors(poke(rejoice(hereMain(), MAIN), MAIN, true))[0]!.lift).toBeUndefined() // R9: 驚いている
  expect(lifts(celebrate(hereMain(), MAIN))).toEqual(Array(8).fill(0)) // R12
})

test('cheer R6・R7・R13・register: 1 件終わると終わらせた 1 体に、全部終わると全員に紙吹雪が降る', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [{ id: 'a', status: 'running' }] as never }))
  let result: unknown = 'ok'
  on('tool.call', async () => ({ result }) as never)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
  await clock.advance(3000) // 本体と a が現れきる
  /** 呼び出したあと 1.6 秒の間に、同じコマに出た紙吹雪の色のマスの最大数 */
  const confetti = async (tool: string, answer: unknown, input: object = {}) => {
    result = answer
    const from = frames.length
    expect(((await $.tool.call({ tool, ...input } as never)) as { result: unknown }).result).toEqual(answer) // R13: 結果はそのまま
    await clock.advance(1600)
    return Math.max(...frames.slice(from).map(confettiCells))
  }
  const done = (id: string) => [changed(id, 'in_progress', 'completed'), { taskId: id, status: 'completed' }] as const
  for (const id of ['1', '2']) expect(await confetti('TaskCreate', { task: { id, subject: 's' } }, { subject: 's', description: 'd' })).toBe(0)
  expect(await confetti('TaskUpdate', changed('1', 'pending', 'in_progress'), { taskId: '1', status: 'in_progress' })).toBe(0)
  expect(await confetti('TaskUpdate', 'ok', { taskId: '1', status: 'completed' })).toBe(0) // 結果の形が違っても落ちない
  const one = await confetti('TaskUpdate', ...done('1'))
  // 位置は乱数で決まり、2 体が重なっている間は紙片も重なって 1 体分に見える。そのときは、歩いて離れるまで次のタスクでやり直す
  let all = await confetti('TaskUpdate', ...done('2'))
  for (let n = 3; all <= 8 && n < 13; n += 1) {
    await confetti('TaskCreate', { task: { id: `${n}`, subject: 's' } }, { subject: 's', description: 'd' })
    all = await confetti('TaskUpdate', ...done(`${n}`))
  }
  expect(one).toBeGreaterThan(0)
  expect(one).toBeLessThanOrEqual(8)
  expect(all).toBeGreaterThan(8) // 1 体分は 8 枚まで
  await ui.unmount()
})

test('cheer R13・register: 一覧の記録に失敗しても、結果をそのまま返し、喜ばせない', STEADY, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  let refused = 0
  on('state.set', (_, e, next) => {
    if ((e as unknown as { key?: string }).key !== 'openTasks') return next(e)
    refused += 1
    return { deny: 'refused by the test' } as never // 例外を投げると、このフックが飛ばされて書き込みが通ってしまう
  })
  const answer = changed('1', 'in_progress', 'completed')
  on('tool.call', async () => ({ result: answer }) as never)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 60), surface: 'terminal' })
  await clock.advance(3000)
  const from = frames.length
  expect(await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'completed' } as never)).toMatchObject({ result: answer })
  await clock.advance(1600)
  expect(refused).toBeGreaterThan(0)
  expect(frames.length).toBeGreaterThan(from)
  expect(Math.max(...frames.slice(from).map(confettiCells))).toBe(0)
  await ui.unmount()
})

// ---- 会話の圧縮でぺしゃんこ（.scratch/squash/spec.md） --------------------------------

test('squash R2・契約 flatten: 下 3 行に縮み、左右に 1 ピクセル広がる', () => {
  const art = MASCOTS.clawd.draw('front', 'stand')
  const flat = flatten(art)
  expect(flat.length).toBe(MASCOT_HEIGHT)
  expect(flat[0]!.length).toBe(art[0]!.length + 2)
  expect(flat.slice(0, 3).flat().some(Boolean)).toBe(false)
  const lit = (rows: boolean[][]) => rows.flatMap(r => r.flatMap((on, x) => (on ? [x] : [])))
  expect(Math.min(...lit(flat))).toBe(Math.min(...lit(art))) // 左に 1 広がる（描くときに 1 左へずらす）
  expect(Math.max(...lit(flat))).toBe(Math.max(...lit(art)) + 2) // 右に 1 広がる
})

test('squash R2・R3・S1・S6・S11: 押しつぶされている間は歩かず道具・記号を描かず、終わると浮き 1・1・0・1・0 で戻って途切れが 0 に戻る', () => {
  const held = wield(hereMain(50), MAIN, 'Edit')
  const pressed = squeeze(held, MAIN)
  const actor = actors(pressed)[0]!
  expect(actor).toMatchObject({ squash: { kind: 'pressed', age: 0 }, x: 50, facing: 'front', pose: 'stand' })
  expect(actor.prop).toBeUndefined()
  expect(actor.emote).toBeUndefined()
  expect(actors(poke(pressed, MAIN, true))[0]!.emote).toBeUndefined() // 驚いても記号は描かない
  const later = advanceBy(pressed, 30, 200)
  expect(later[0]!.wanderer.x).toBe(50) // 歩かない
  expect(later[0]!.idle).toBeGreaterThan(0)
  const released = unsqueeze(later, MAIN)
  expect(released[0]!.squash).toEqual({ kind: 'spring', left: SPRING_FRAMES })
  expect(released[0]!.idle).toBe(0)
  const lifts = [0, 1, 2, 3, 4].map(i => actors(advanceBy(released, i, 200))[0]!.lift ?? 0)
  expect(lifts).toEqual([1, 1, 0, 1, 0])
  // R10・S11・S15: 戻ると 10 コマ目を回す。そのあいだも歩かず、道具を描かない
  const dizzy = advanceBy(released, SPRING_FRAMES, 200)
  expect(dizzy[0]!.squash).toEqual({ kind: 'dizzy', left: DIZZY_FRAMES })
  expect(advanceBy(dizzy, DIZZY_FRAMES - 1, 200)[0]!).toMatchObject({ squash: { kind: 'dizzy', left: 1 }, wanderer: { x: 50 } })
  expect(actors(dizzy)[0]!.prop).toBeUndefined()
  const settled = advanceBy(dizzy, DIZZY_FRAMES, 200)
  expect(settled[0]!.squash).toBeNull()
  expect(advanceBy(settled, 1, 200)[0]!.wanderer.x).not.toBe(50) // また歩く
})

test('squash R8・R11・S3・S5・S7・S9〜S16・契約 settle: いる間だけコマを数え、落ちる 3 コマのあとつぶれ、戻って目を回し、途中で始まればまた押しつぶす', () => {
  expect([FALL_FRAMES, DUST_FRAMES, SPRING_FRAMES, DIZZY_FRAMES]).toEqual([3, 6, 5, 10])
  expect(settle(null, true)).toBeNull() // S3
  expect(settle({ kind: 'pressed', age: 4 }, true)).toEqual({ kind: 'pressed', age: 5 }) // S7
  expect(settle({ kind: 'pressed', age: 0 }, false)).toEqual({ kind: 'pressed', age: 0 }) // R11
  expect(settle({ kind: 'spring', left: 1 }, true)).toEqual({ kind: 'dizzy', left: DIZZY_FRAMES }) // S11
  expect(settle({ kind: 'dizzy', left: 1 }, true)).toBeNull() // S15
  const at = (squash: Squash): Crew => hereMain().map(m => ({ ...m, squash }))
  expect(squeeze(at({ kind: 'pressed', age: 9 }), MAIN)[0]!.squash).toEqual({ kind: 'pressed', age: 9 }) // S5: 重しを落とし直さない
  for (const squash of [{ kind: 'spring', left: 3 }, { kind: 'dizzy', left: 3 }] as const) {
    expect(squeeze(at(squash), MAIN)[0]!.squash).toEqual({ kind: 'pressed', age: 0 }) // S9・S13
    expect(unsqueeze(at(squash), MAIN)[0]!.squash).toEqual(squash) // S10・S14
    expect(advance(setMain(at(squash), false), 200, () => 0.5)[0]!.squash).toBeNull() // S12・S16
  }
})

/** 押しつぶしの状態ごとの、帯での色 */
const pressing = (squash: Squash, overrides: Partial<Actor> = {}, x = 20) => colorGrid(paint([clawd(x, { squash, ...overrides })], 40), 40)
const IRON = 0x8a93a3
const DUST = 0x9a948a
const has = (grid: (number | null)[][], color: number, y0 = 0, y1 = 6) => grid.slice(y0, y1).flat().includes(color)

test('squash R2・R8〜R10・契約 weightPixels・stirPixels・paint: 重しが落ち、つぶれて土ぼこりが立ち、持ち上がって消え、星が回る。どの種類・x の偶奇でも同じ', () => {
  for (const mascot of Object.keys(MASCOTS) as MascotId[]) {
    for (const x of [20, 21]) {
      const see = (squash: Squash) => pressing(squash, { mascot }, x)
      const tag = { mascot, x }
      const drawn = MASCOTS[mascot].draw('front', 'stand')
      const orange = (grid: (number | null)[][]) => grid.map(row => row.flatMap((c, i) => (c === ORANGE ? [i] : [])))
      // R8: 落ちてくる間はまだつぶれず、重しは頭の上から来る。脚の行は隠れない
      const falling = see({ kind: 'pressed', age: 0 })
      expect({ ...tag, iron: has(falling, IRON, 0, 1), low: has(falling, IRON, 2), feet: orange(falling)[5] }).toEqual({ ...tag, iron: true, low: false, feet: drawn[5]!.flatMap((on, i) => (on ? [x + i] : [])) })
      // R2・R8・R9: つぶれた体は下 3 行で欠けず、重しは上 3 行だけに載り、土ぼこりが左右に立つ
      const flat = see({ kind: 'pressed', age: FALL_FRAMES })
      const body = flatten(drawn).map(row => row.flatMap((on, i) => (on ? [x - 1 + i] : [])))
      expect({ ...tag, body: orange(flat) }).toEqual({ ...tag, body })
      expect({ ...tag, on: has(flat, IRON, 0, 3), under: has(flat, IRON, 3) }).toEqual({ ...tag, on: true, under: false })
      const dust = flat.flatMap(row => row.flatMap((c, i) => (c === DUST ? [i] : [])))
      const sides = body.flat()
      expect({ ...tag, left: dust.some(i => i < Math.min(...sides)), right: dust.some(i => i > Math.max(...sides)) }).toEqual({ ...tag, left: true, right: true })
      expect({ ...tag, settled: has(see({ kind: 'pressed', age: FALL_FRAMES + DUST_FRAMES }), DUST) }).toEqual({ ...tag, settled: false })
      // R8: 戻り始めの 2 コマで重しが上へ抜ける
      expect({ ...tag, up: [5, 4, 3].map(left => weightPixels({ kind: 'spring', left }, x, MASCOTS[mascot].width).some(p => p.y >= 0)) }).toEqual({ ...tag, up: [true, true, false] })
      // R10: 星は体を欠けさせず、1 周のあいだに頭の左右の両方に出る
      const stars = Array.from({ length: DIZZY_FRAMES }, (_, i) => see({ kind: 'dizzy', left: DIZZY_FRAMES - i }))
      const skull = drawn.slice(0, 2).flatMap(row => row.flatMap((on, i) => (on ? [i] : []))) // 頭（恐竜は右寄り）
      const middle = x + (Math.min(...skull) + Math.max(...skull)) / 2
      const spots = stars.flatMap(grid => grid[0]!.flatMap((c, i) => (c === BOARD ? [i] : [])))
      expect({ ...tag, left: spots.some(i => i < middle - 2), right: spots.some(i => i > middle + 2) }).toEqual({ ...tag, left: true, right: true })
      const standing = drawn.map(row => row.flatMap((on, i) => (on ? [x + i] : [])))
      for (const grid of stars) expect({ ...tag, body: orange(grid) }).toEqual({ ...tag, body: standing })
    }
  }
})

test('squash R10・paint: 飾りを付けている間は星を描かず、頭の上に空きがある Clawd では、星が頭の上も通る', () => {
  const dizzy = Array.from({ length: DIZZY_FRAMES }, (_, i) => ({ kind: 'dizzy' as const, left: DIZZY_FRAMES - i }))
  expect(dizzy.some(squash => has(pressing(squash, { outfit: 'shades' }), BOARD))).toBe(false)
  const standing = MASCOTS.clawd.draw('front', 'stand')
  expect(dizzy.some(squash => stirPixels(squash, 20, standing).some(p => p.x >= 26 && p.x <= 32))).toBe(true)
})

test('squash R4・R5・R6・S2・S8: 押しつぶしの間は行列・波乗りを始めず乗っている波乗りはやめ、引っ込められるとやめ、押しつぶされていなければ終わりで何もしない', () => {
  expect(startPlay(squeeze(soloMain(), MAIN), () => 0, 200)[0]!.play).toBeNull()
  expect(advance(squeeze(surfing(), MAIN), 200, () => 0.5)[0]!.play).toBeNull()
  const friends = sync(hereMain(), ['a'], () => 0, 200).map(m => (m.id === 'a' ? { ...m, presence: HERE } : m))
  expect(lineUp(squeeze(friends, MAIN), () => 0, 200)[0]!.parade).toBeNull()
  expect(advance(setMain(squeeze(hereMain(), MAIN), false), 200, () => 0.5)[0]!.squash).toBeNull() // R5
  const plain = hereMain()
  expect(unsqueeze(plain, MAIN)).toEqual(plain) // R6
  expect(squeeze(plain, 'nobody')).toEqual(plain)
})

/** 圧縮をテストから起こすためのプラグイン（会話を足す役と、CompactNow の呼び出しを合図に圧縮を起こす役） */
const COMPACTION: TestOptions = {
  ...STEADY,
  plugins: [
    {
      name: 'transcript',
      tier: 'prepend',
      // テストから起こす圧縮には会話（messages）が付かないので、1 通だけの会話を足して下へ渡す（実際のセッションでは必ず付く）
      register(on) {
        on('session.compact', async ($, e, next) => next({ ...e, messages: [{ role: 'user', text: 'hi', toolUses: [] }] } as never))
      },
    },
    {
      name: 'compactor',
      // user に置く。prepend・append は組織の mod の扱いで、その $ の呼び出しは利用者の mod（clawd-wander）に届かない（型定義の Tier）
      tier: 'user',
      // 圧縮を起こす役。CompactNow という名前のツール呼び出しを合図にする
      register(on) {
        on('tool.call', async ($, e, next) => {
          if ((e as { tool: string }).tool !== 'CompactNow') return next(e)
          // 呼び出しの最中（ターンの途中）には圧縮できないので、呼び出しを返してから起こす
          $.clock.after(10, () => {
            $.session.compact({ instructions: 'test' }).catch(() => undefined)
          })
          return { result: 'ok' } as never
        })
      },
    },
  ],
}

test(
  'squash R1・R3・register: 会話の圧縮の間は帯の下半分だけに描かれ、終わると元の高さに戻る',
  COMPACTION,
  async ($, on) => {
    const clock = mock.clock(on)
    beneath(on)
    on('agent.list', async () => ({ value: [] }))
    let finish: (result: unknown) => void = () => undefined
    on('session.compact', () => new Promise(resolve => (finish = resolve)) as never)
    const frames: string[] = []
    on('ui.blit', async (_$, e) => {
      if ('cells' in e) frames.push(e.cells)
      return { value: {} }
    })
    const ui = await $.ui.mount({ ...band(true, 40), surface: 'terminal' })
    await clock.advance(1500) // 現れきる
    /** 最後のコマで、上 3 行のピクセルに本体が描かれているか（重しは数えない） */
    const tall = () => colorGrid(frames[frames.length - 1]!, 40).slice(0, 3).flat().includes(ORANGE)
    expect(tall()).toBe(true)
    await $.tool.call({ tool: 'CompactNow' } as never)
    await clock.advance(500)
    expect(tall()).toBe(false) // 押しつぶされて下 3 行だけ
    finish({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
    await clock.advance(1000)
    expect(tall()).toBe(true) // 戻った
    await ui.unmount()
  },
)

test('squash R1・R5・R11・S1: まだ現れていない本体も押しつぶし、現れきってから重しが落ちる。引っ込められたらやめる', () => {
  const pressed = squeeze(assemble(), MAIN)
  expect(pressed[0]!.squash).toEqual({ kind: 'pressed', age: 0 })
  const appeared = advanceBy(setMain(pressed, true), FADE_FRAMES, 200)
  expect(appeared[0]!.presence.kind).toBe('here')
  expect(actors(appeared)[0]).toMatchObject({ squash: { kind: 'pressed', age: 0 } })
  expect(actors(advanceBy(appeared, FALL_FRAMES, 200))[0]).toMatchObject({ squash: { kind: 'pressed', age: FALL_FRAMES } })
  expect(advance(setMain(appeared, false), 200, () => 0.5)[0]!.squash).toBeNull() // 引っ込められたらやめる
})

test(
  'squash R1・register: 本体が現れる前に圧縮が始まっても（/compact と同じ順番）、押しつぶされて現れる',
  COMPACTION,
  async ($, on) => {
    const clock = mock.clock(on)
    beneath(on)
    on('agent.list', async () => ({ value: [] }))
    let finish: (result: unknown) => void = () => undefined
    on('session.compact', () => new Promise(resolve => (finish = resolve)) as never)
    const frames: string[] = []
    on('ui.blit', async (_$, e) => {
      if ('cells' in e) frames.push(e.cells)
      return { value: {} }
    })
    const ui = await $.ui.mount({ ...band(false, 40), surface: 'terminal' }) // まだ作業していない（本体は消えきっている）
    await $.tool.call({ tool: 'CompactNow' } as never)
    await clock.advance(100)
    await ui.redraw(bandProps(true, 40)) // 作業が始まり、本体が現れる
    await clock.advance(2000)
    const tall = () => colorGrid(frames[frames.length - 1]!, 40).slice(0, 3).flat().includes(ORANGE)
    expect(frames.length).toBeGreaterThan(0)
    expect(tall()).toBe(false) // 押しつぶされて現れた
    finish({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
    await clock.advance(1000)
    expect(tall()).toBe(true)
    await ui.unmount()
  },
)

test('squash R7・契約 wantsMain: 押しつぶし・戻り・目を回している間は作業していなくても本体を出し、戻りきったら出さない', () => {
  const plain = hereMain()
  expect(wantsMain(plain, true)).toBe(true)
  expect(wantsMain(plain, false)).toBe(false)
  expect(wantsMain(sync(plain, ['a'], () => 0, 200), false)).toBe(true) // 仲間が動いている（always の R1）
  const pressed = squeeze(plain, MAIN)
  expect(wantsMain(pressed, false)).toBe(true)
  const springing = unsqueeze(pressed, MAIN)
  expect(wantsMain(springing, false)).toBe(true)
  expect(wantsMain(advanceBy(springing, SPRING_FRAMES + DIZZY_FRAMES - 1, 200), false)).toBe(true)
  expect(wantsMain(advanceBy(springing, SPRING_FRAMES + DIZZY_FRAMES, 200), false)).toBe(false)
})

test('squash R7・register: 作業が終わってから圧縮が終わっても、ぽよんと戻ってから消える', COMPACTION, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  on('agent.list', async () => ({ value: [] }))
  let finish: (result: unknown) => void = () => undefined
  on('session.compact', () => new Promise(resolve => (finish = resolve)) as never)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 40), surface: 'terminal' })
  await clock.advance(1500) // 現れきる
  await $.tool.call({ tool: 'CompactNow' } as never)
  await clock.advance(300)
  await ui.redraw(bandProps(false, 40)) // 作業が終わる（圧縮はまだ続いている）
  await clock.advance(1000)
  const lit = (cells: string) => pixels(decode(cells, 40).lines).flat().filter(Boolean).length
  const topLit = (cells: string) => colorGrid(cells, 40).slice(0, 3).flat().includes(ORANGE)
  expect(lit(frames[frames.length - 1]!)).toBeGreaterThan(20) // 作業が終わっても、つぶれたまま出ている
  expect(topLit(frames[frames.length - 1]!)).toBe(false)
  const ended = frames.length
  finish({ messages: [{ role: 'user', text: 'summary', toolUses: [] }] })
  await clock.advance(4500)
  const after = frames.slice(ended)
  // 戻る間は元の高さで描かれ（浮きつき）、目を回してから、跳ねて消えていく
  expect(after.slice(0, 6).some(cells => topLit(cells) && lit(cells) > 30)).toBe(true)
  expect(lit(after[after.length - 1]!)).toBe(0)
  await ui.unmount()
})

// ---- ひとり遊び（.scratch/play/spec.md）・蝶々（.scratch/butterfly/spec.md） ----

const chasing = (x = 50): Crew => beginPlay(soloMain(x), 'butterfly', 200, () => 0.5)

test('play R3・R4・R6: 遊びの間は行列もほかの遊びも始めず、歩けなくなる・引っ込められるとやめ、終わると立ち止まる', () => {
  for (const begin of [surfing, chasing]) {
    const crew = begin(50)
    expect(startPlay(crew, () => 0, 200)).toBe(crew) // R3: ほかの遊びは始めない
    const friends = sync(crew, ['a'], () => 0, 200).map(m => (m.id === 'a' ? { ...m, presence: HERE } : m))
    expect(lineUp(friends, () => 0, 200)[0]!.parade).toBeNull() // R3: 行列も始めない
    expect(advance(poke(crew, MAIN, true), 200, () => 0.5)[0]!.play).toBeNull() // R4: 驚く
    expect(advance(squeeze(crew, MAIN), 200, () => 0.5)[0]!.play).toBeNull() // R4: 押しつぶされる
    expect(advance(setMain(crew, false), 200, () => 0.5)[0]!.play).toBeNull() // R4: 引っ込められる
  }
  // R6: どの遊びも、終わると立ち止まってから歩き出す
  const chased = advanceBy(chasing(), 150 + LAND_FRAMES + PERCH_FRAMES + TAKEOFF_FRAMES + 2 + WATCH_FRAMES, 200) // chasing の乱数 0.5 なら 150 コマ
  expect(chased[0]!.play).toBeNull()
  expect(chased[0]!.wanderer.mode).toBe('pause')
})

const WING = 0xf08fa8
const THORAX = 0xf2c94c

test('butterfly R1・R2・R8・契約 butterflyPixels: 本体の前 12 ピクセル先の最上段に出て、2 ピクセルずつ進み、段と羽を替え、桃の羽と黄の胴をマスにそろえて描く', () => {
  const b = launch(68, 'right', () => 0.5)
  expect(b).toMatchObject({ x: 68 + GAP, y: 0, phase: 'fly' })
  expect(launch(50, 'left', () => 0.5).x).toBe(50 - GAP - WIDTH)
  // 飛んでいられる長さは乱数で 100〜200 コマ（10〜20 秒）から選ぶ
  expect([launch(0, 'right', () => 0).limit, launch(0, 'right', () => 0.5).limit, launch(0, 'right', () => 0.9999).limit]).toEqual([CHASE_MIN, 150, CHASE_MAX])
  expect([CHASE_MIN, CHASE_MAX]).toEqual([100, 200])
  const crew = chasing(50)
  const flight = Array.from({ length: 12 }, (_, i) => advanceBy(crew, i, 200)[0]!.play as Butterfly)
  expect(flight.map(f => f.x - flight[0]!.x).slice(0, 4)).toEqual([0, 2, 4, 6]) // R2: 2 ピクセルずつ
  expect(flight.map(f => f.y)).toEqual([0, 0, 0, 0, 2, 2, 2, 2, 0, 0, 0, 0]) // 4 コマごとに段を替える
  const spans: number[] = []
  for (const x of [40, 41]) {
    for (const f of flight.map(f => ({ ...f, x }))) {
      const px = butterflyPixels(f)
      expect(new Set(px.map(p => p.color))).toEqual(new Set([WING, THORAX])) // R8
      // どのマス（2×2）にも 1 色だけが入る（2 色が混ざって片方が消えない）
      const cells = new Map<string, Set<number>>()
      for (const p of px) {
        const cell = `${p.x >> 1},${p.y >> 1}`
        cells.set(cell, (cells.get(cell) ?? new Set<number>()).add(p.color))
      }
      expect([...cells.values()].every(c => c.size === 1)).toBe(true)
      const xs = px.map(p => p.x)
      spans.push(Math.max(...xs) - Math.min(...xs) + 1)
      // 羽と胴は左右対称
      const middle = Math.min(...xs) + Math.max(...xs)
      const key = (at: (p: { x: number }) => number) => px.map(p => `${at(p)},${p.y},${p.color}`).sort()
      expect(key(p => middle - p.x)).toEqual(key(p => p.x))
    }
  }
  expect(spans.slice(0, 8)).toEqual([6, 6, 4, 4, 6, 6, 4, 4]) // 2 コマごとに羽を開閉する
})

test('butterfly R3・R7: 本体は蝶々の 12 ピクセル手前まで 1 コマ 3 ピクセルまでで追い、道具を描かない', () => {
  const crew = wield(chasing(20), MAIN, 'Read')
  let prev = crew
  for (let i = 0; i < 30; i += 1) {
    const next = advance(prev, 300, () => 0.5)
    const main = next[0]!
    if (main.play?.kind !== 'butterfly' || main.play.phase !== 'fly' || main.play.heading !== 'right') break
    expect(Math.abs(main.wanderer.x - prev[0]!.wanderer.x)).toBeLessThanOrEqual(3)
    expect(main.wanderer.x + MASCOTS.clawd.width).toBeLessThanOrEqual(main.play.x - GAP) // 右へ飛ぶ間は追い越さない
    expect(actors(next)[0]!.prop).toBeUndefined() // R7
    prev = next
  }
  expect(prev[0]!.wanderer.x).toBeGreaterThan(20) // 追いかけて進んだ
})

test('butterfly R9・R3: 帯の端で折り返して飛び続け、本体も進んだ向きを向いて追う', () => {
  let crew = chasing(10)
  const headings = new Set<string>()
  const facings = new Set<string>()
  let against = 0
  for (let i = 0; i < 120; i += 1) {
    const before = crew[0]!.wanderer.x
    crew = advance(crew, 100, () => 0.5)
    const play = crew[0]!.play as { heading: string; phase: string; x: number } | null
    if (play === null || play.phase !== 'fly') break
    expect(play.x).toBeGreaterThanOrEqual(0)
    expect(play.x).toBeLessThanOrEqual(100 - WIDTH) // 帯からはみ出さない
    headings.add(play.heading)
    const dx = crew[0]!.wanderer.x - before
    if (dx !== 0) {
      // R3: 進んだ向きを向く（折り返した直後、蝶々の進む向きと逆に進むコマも）
      expect(crew[0]!.wanderer.facing).toBe(dx > 0 ? 'right' : 'left')
      facings.add(crew[0]!.wanderer.facing)
      if ((dx > 0 ? 'right' : 'left') !== play.heading) against += 1
    }
  }
  expect(headings).toEqual(new Set(['right', 'left'])) // 折り返した
  expect(facings).toEqual(new Set(['right', 'left'])) // 本体も向きを変えて追った
  expect(against).toBeGreaterThan(0) // 蝶々の進む向きと逆に進むコマがあった（折り返した蝶々の下をくぐる）
})

test('butterfly R4・R10〜R12・S2・S8・S10・S11: 選んだ長さがたつと本体の頭へ降り、2 秒止まってから、前をひと舞いして飛び去る', () => {
  expect([LAND_FRAMES, PERCH_FRAMES, TAKEOFF_FRAMES]).toEqual([8, 20, 6])
  for (const [r, limit] of [[0, 100], [0.9999, 200]] as const) {
    const crew = beginPlay(soloMain(10), 'butterfly', 100, () => r)
    expect(advanceBy(crew, limit - 1, 100)[0]!.play).toMatchObject({ phase: 'fly' }) // 狭い帯でも選んだ長さは飛び続ける（端で折り返す）
    expect(advanceBy(crew, limit, 100)[0]!.play).toMatchObject({ phase: 'land', left: LAND_FRAMES })
  }
  for (const x of [10, 11, 170]) {
    let crew = advanceBy(chasing(x), 150, 200)
    const { x: still } = crew[0]!.wanderer
    const head = still + (MASCOTS.clawd.width - WIDTH) / 2
    // R10: 8 コマで頭の真ん中へ。本体は止まって、蝶々のほうを向く
    let gap = Infinity
    for (let i = 0; i < LAND_FRAMES; i += 1) {
      const b = crew[0]!.play as Butterfly
      expect({ x, i, phase: b.phase, closer: Math.abs(b.x - head) <= gap, x0: crew[0]!.wanderer.x }).toEqual({ x, i, phase: 'land', closer: true, x0: still })
      if (i > 0 && Math.abs(b.x - head) > 2) expect({ x, i, facing: crew[0]!.wanderer.facing }).toEqual({ x, i, facing: b.x < head ? 'left' : 'right' })
      gap = Math.abs(b.x - head)
      crew = advance(crew, 200, () => 0.5)
    }
    // R11: 20 コマ止まり、本体は歩かずにきょろきょろする
    const facings = new Set<string>()
    for (let i = 0; i < PERCH_FRAMES; i += 1) {
      expect(crew[0]!).toMatchObject({ play: { phase: 'perch', x: head, y: 0, left: PERCH_FRAMES - i }, wanderer: { x: still } })
      facings.add(crew[0]!.wanderer.facing)
      crew = advance(crew, 200, () => 0.5)
    }
    expect(facings).toEqual(new Set(['front', 'left', 'right']))
    // R12: 帯の広いほうへ飛び立ち、本体は正面を向いて見送る
    const wide = head + WIDTH / 2 <= 100 ? 1 : -1
    let last = head
    for (let i = 0; i < TAKEOFF_FRAMES + 2; i += 1) {
      const b = crew[0]!.play as Butterfly
      expect({ x, i, phase: b.phase, onward: i === 0 || (b.x - last) * wide > 0 }).toEqual({ x, i, phase: 'away', onward: true })
      expect(crew[0]!.wanderer).toMatchObject({ x: still, facing: 'front' }) // R5
      last = b.x
      crew = advance(crew, 200, () => 0.5)
    }
    // R4・R5・S4・S6: 帯の上へ消えたら 10 コマ見送って終わる
    expect(crew[0]!.play).toMatchObject({ phase: 'watch', left: WATCH_FRAMES })
    expect(advanceBy(crew, WATCH_FRAMES, 200)[0]!.play).toBeNull()
  }
})

test('butterfly R10〜R12・paint: 降りる・止まる・飛び立つ間、蝶々は帯に見えていて、本体の目を隠さない', () => {
  for (const x of [50, 51]) {
    let crew = advanceBy(chasing(x), 150 + 1, 200)
    for (let i = 1; i < LAND_FRAMES + PERCH_FRAMES + TAKEOFF_FRAMES; i += 1) {
      const actor = actors(crew)[0]!
      const grid = colorGrid(paint([actor], 100), 100)
      // 目は体の 2 行目（y = 2）。飾りなし・浮きなしの本体だけを描いたときと、その行が同じなら隠れていない
      const alone = colorGrid(paint([{ ...actor, butterfly: undefined }], 100), 100)
      const span = [actor.x, actor.x + MASCOTS.clawd.width] as const
      expect({ x, i, eyes: grid[2]!.slice(...span) }).toEqual({ x, i, eyes: alone[2]!.slice(...span) })
      expect({ x, i, seen: has(grid, THORAX) || has(grid, WING) }).toEqual({ x, i, seen: true })
      crew = advance(crew, 200, () => 0.5)
    }
  }
})

test('butterfly R6・R13・S3・S5・S7・S9・S12: 仲間が来る・飾りを付けていると、頭に止まらずに飛び去る', () => {
  const join = (crew: Crew) => advance(sync(crew, ['a'], () => 0, 200), 200, () => 0.5)
  const at = (frames: number) => advanceBy(chasing(), frames, 200)
  for (const [frames, phase, left] of [[5, 'fly', 0], [152, 'land', 0], [165, 'perch', TAKEOFF_FRAMES]] as const) {
    expect(at(frames)[0]!.play).toMatchObject({ phase })
    const crew = join(at(frames)) // S3・S9・S12
    expect({ phase, main: crew[0]! }).toMatchObject({ phase, main: { play: { phase: 'away', left }, wanderer: { facing: 'front' } } })
  }
  // S5・S7: もう飛び去っている・見送っているなら、仲間が来ても変わらず進む
  const away = 150 + LAND_FRAMES + PERCH_FRAMES
  expect(join(at(away + 1))[0]!.play).toEqual(at(away + 2)[0]!.play)
  expect(join(at(away + TAKEOFF_FRAMES + 4))[0]!.play).toMatchObject({ phase: 'watch' })
  // R13: 飾りを付けている間は、選んだ長さがたつとそのまま飛び去る
  const dressed: Crew = at(149).map(m => ({ ...m, outfit: 'crown' as const, wear: 100 }))
  expect(advance(dressed, 200, () => 0.5)[0]!.play).toMatchObject({ phase: 'away', left: 0 })
})

test('butterfly R2・R8・paint: 追いかけている間、帯に蝶々（桃の羽と黄の胴）を描く', () => {
  const crew = advanceBy(chasing(10), 2, 200)
  const cells = paint(actors(crew), 100)
  expect([WING, THORAX].map(color => cellColors(cells).has(color))).toEqual([true, true])
})

// ---- Clawd の飾り（.scratch/outfits/spec.md） -----------------------------------------

const OUTFIT_IDS: readonly OutfitId[] = ['crown', 'shades', 'headphones', 'bird']

/** cells を 1 ピクセルずつの色に戻す。空きは null（背景の色が付いたマスの空きは、その背景の色） */
function colorGrid(cells: string, columns: number): (number | null)[][] {
  const QUADRANTS = ' ▗▖▄▝▐▞▟▘▚▌▙▀▜▛█'
  const words = new Uint32Array(Uint8Array.from(atob(cells), c => c.charCodeAt(0)).buffer)
  const grid = Array.from({ length: SPRITE_ROWS * 2 }, () => Array.from({ length: columns * 2 }, (): number | null => null))
  for (let row = 0; row < SPRITE_ROWS; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      const at = (row * columns + col) * 3
      const bits = QUADRANTS.indexOf(String.fromCodePoint(words[at]!))
      const back = words[at + 2] === 0x01000000 ? null : words[at + 2]!
      ;[0, 1, 2, 3].forEach(i => {
        grid[row * 2 + (i >> 1)]![col * 2 + (i & 1)] = (bits & (8 >> i)) !== 0 ? words[at + 1]! : back
      })
    }
  }
  return grid
}

/** 白（飾りの色）のピクセルの位置（絵の左端 x からのずれ）を "dx,y" で */
const whites = (actor: Actor, columns = 20) =>
  colorGrid(paint([actor], columns), columns).flatMap((line, y) =>
    line.flatMap((color, px) => (color === OUTFIT_COLOR ? [`${px - actor.x},${y}`] : [])),
  )

test('outfit-fade 契約 chooseOutfit: [0, 1) を 4 等分して王冠・サングラス・ヘッドフォン・小鳥を選び、乱数は 1 回だけ呼ぶ', () => {
  expect([0, 0.25, 0.5, 0.75].map(r => chooseOutfit(() => r))).toEqual(['crown', 'shades', 'headphones', 'bird'])
  expect(chooseOutfit(() => 0.99999)).toBe('bird')
  let calls = 0
  chooseOutfit(() => {
    calls += 1
    return 0.5
  })
  expect(calls).toBe(1)
})

/** 本体が「いる」顔ぶれ。飾りを付けて返す（付けておく残りは wear） */
const wearing = (outfit: OutfitId | null, wear = 50, x = 50): Crew => [{ ...hereMain(x)[0]!, outfit, wear }]

test('outfit-fade R1・S1・契約 beginSwap/OutfitSwap: 歩ける本体は OUTFIT_CHANCE の確率で、跳ねずに消え始め、消えきったあとの飾りと付けておく長さを選んでおく', () => {
  expect(OUTFIT_CHANCE).toBe(1 / 450)
  expect(OUTFIT_HOLD).toEqual({ min: 80, max: 150 })
  // 確率を引き当てたら、飾り（0.6 → ヘッドフォン）と長さ（0 → 最短）をこの順に選ぶ
  const main = beginSwap(hereMain(), seq(OUTFIT_CHANCE / 2, 0.6, 0))[0]!
  expect(main.presence).toEqual({ kind: 'leaving', left: FADE_FRAMES })
  expect(main.outfitSwap).toEqual({ to: 'headphones', hold: OUTFIT_HOLD.min })
  expect(main.outfit).toBeNull()
  expect(beginSwap(hereMain(), seq(OUTFIT_CHANCE / 2, 0.99999, 0.99999))[0]!.outfitSwap).toEqual({ to: 'bird', hold: OUTFIT_HOLD.max })
  // 引き当てなければ変わらない
  const calls: number[] = []
  const miss = hereMain()
  expect(beginSwap(miss, () => (calls.push(1), OUTFIT_CHANCE))).toBe(miss)
  expect(calls.length).toBe(1)
})

test('outfit-fade R1・R9・S5・S9・契約 beginSwap: 始められない（いない・驚き・居眠り・押しつぶし・ひとり遊び・行列・飾り付き・入れ替え中）コマは、乱数を呼ばず何も変えない', () => {
  const here = hereMain()[0]!
  const crews: Crew[] = [
    assemble(), // いない
    setMain(assemble(), true), // 現れかけ
    [{ ...here, startle: STARTLE_FRAMES }],
    [{ ...here, idle: DOZE_FRAMES }],
    squeeze(hereMain(), MAIN),
    beginPlay(hereMain(), 'surf', 100, () => 0.5),
    [{ ...here, parade: begin(here.wanderer.x, 'right', 200, 100) }],
    wearing('crown'),
    [{ ...here, presence: { kind: 'leaving', left: 5 }, outfitSwap: { to: 'bird', hold: 90 } }],
  ]
  for (const crew of crews) {
    let calls = 0
    expect(beginSwap(crew, () => (calls += 1, 0))).toBe(crew)
    expect(calls).toBe(0)
  }
})

test('outfit-fade R2・R4・S6・S7: 入れ替え中の本体は同じ場所で浮き上がりながら消え、消えきったら決めた飾りで、同じ場所に降りながら現れ直す', () => {
  const started = beginSwap(hereMain(30), seq(OUTFIT_CHANCE / 2, 0.3, 0))
  let crew = started
  const seen: { kind: string; opacity?: number; lift?: number }[] = []
  for (let i = 0; i < FADE_FRAMES; i += 1) {
    const [a] = actors(crew)
    seen.push({ kind: crew[0]!.presence.kind, opacity: a!.opacity, lift: a!.lift })
    expect(a!.x).toBe(30)
    expect('outfit' in a!).toBe(false) // 消えるあいだは飾りなしの姿のまま
    crew = advance(crew, 200, () => 0.5)
  }
  expect(seen[0]).toEqual({ kind: 'leaving', opacity: 1, lift: 0 })
  expect(Math.round(seen.at(-1)!.opacity! * FADE_FRAMES)).toBe(1)
  expect(seen.at(-1)!.lift).toBeGreaterThanOrEqual(3)
  // 消えきったコマで、飾り（0.3 → サングラス）を付けて現れ直す。位置は同じ
  expect(crew[0]!.presence).toEqual({ kind: 'arriving', left: FADE_FRAMES })
  expect(crew[0]!.outfit).toBe('shades')
  expect(crew[0]!.wear).toBe(OUTFIT_HOLD.min)
  expect(crew[0]!.outfitSwap).toBeNull()
  expect(crew[0]!.wanderer.x).toBe(30)
  const [arriving] = actors(crew)
  expect(arriving).toMatchObject({ x: 30, outfit: 'shades', opacity: 0 })
  // 現れ終えたら歩き出し、付けておく時間を数える
  crew = advanceBy(crew, FADE_FRAMES, 200)
  expect(crew[0]!.presence.kind).toBe('here')
  expect(crew[0]!.outfit).toBe('shades')
  expect(crew[0]!.wear).toBe(OUTFIT_HOLD.min)
})

test('outfit-fade R3・S10・S7: 付けておく時間が尽きたら消え始め、消えきったら飾りなしで同じ場所に現れ直す', () => {
  let crew = wearing('crown', 3, 40)
  crew = advance(crew, 200, () => 0.5) // wear 3 → 2
  crew = advance(crew, 200, () => 0.5) // 2 → 1
  expect(crew[0]!.presence.kind).toBe('here')
  crew = advance(crew, 200, () => 0.5) // 尽きる: 跳ねずに消え始める
  expect(crew[0]!.presence).toEqual({ kind: 'leaving', left: FADE_FRAMES })
  expect(crew[0]!.outfitSwap).toEqual({ to: null, hold: 0 })
  expect(actors(crew)[0]!.outfit).toBe('crown') // 消えるあいだは飾りを付けた姿のまま
  const x = crew[0]!.wanderer.x
  crew = advanceBy(crew, FADE_FRAMES, 200)
  expect(crew[0]!.presence).toEqual({ kind: 'arriving', left: FADE_FRAMES })
  expect(crew[0]!.outfit).toBeNull()
  expect(crew[0]!.wanderer.x).toBe(x)
  expect('outfit' in actors(crew)[0]!).toBe(false)
})

test('outfit-fade R3・S10: ひとり遊び・行列の間は、付けておく時間が尽きても消え始めず、残り 1 のまま待つ', () => {
  const here = wearing('crown', 1)[0]!
  const playing = beginPlay([here], 'surf', 200, () => 0.5)
  const afterPlay = advance(playing, 200, () => 0.5)[0]!
  expect(afterPlay.outfitSwap).toBeNull()
  expect(afterPlay.wear).toBe(1)
  const marching: Crew = [{ ...here, parade: begin(here.wanderer.x, 'right', 200, 100) }]
  const afterParade = advance(marching, 200, () => 0.5)[0]!
  expect(afterParade.outfitSwap).toBeNull()
  expect(afterParade.wear).toBe(1)
})

test('outfit-fade R5・R6・S6・S8: 入れ替え中は、出すと言われても反転しない。引っ込められたら入れ替えをやめて消えきり、現れ直さない', () => {
  const swapping = beginSwap(hereMain(), seq(OUTFIT_CHANCE / 2, 0.3, 0))
  const mid = advanceBy(swapping, 4)
  expect(mid[0]!.presence).toEqual({ kind: 'leaving', left: FADE_FRAMES - 4 })
  // 出す: 反転せず、そのまま消え続ける
  expect(setMain(mid, true)[0]!.presence).toEqual(mid[0]!.presence)
  expect(setMain(mid, true)[0]!.outfitSwap).not.toBeNull()
  // 引っ込める: 入れ替えをやめ、消えきったら飾りなしのまま、いなくなる
  const stopped = setMain(mid, false)
  expect(stopped[0]!.outfitSwap).toBeNull()
  const gone = advanceBy(stopped, FADE_FRAMES)
  expect(gone[0]!.presence.kind).toBe('gone')
  expect(gone[0]!.outfit).toBeNull()
  expect(advanceBy(gone, 5)[0]!.presence.kind).toBe('gone')
})

test('outfit-fade R10・S11・S12: 飾りを付けたまま本体が消えきったら、飾りを外す。次に現れたときは飾りなし', () => {
  const gone = advanceBy(setMain(wearing('crown', 50), false), LEAP_FRAMES + FADE_FRAMES + 1)
  expect(gone[0]!.presence.kind).toBe('gone')
  expect(gone[0]!.outfit).toBeNull()
  expect(gone[0]!.wear).toBe(0)
  expect(setMain(gone, true)[0]!.outfit).toBeNull()
  // 現れかけたばかりで引っ込められ、その場で消えきるときも外す
  const arriving = setMain(assemble(), true)
  const instantly = setMain([{ ...arriving[0]!, outfit: 'crown', wear: 50 }], false)
  expect(instantly[0]!.presence.kind).toBe('gone')
  expect(instantly[0]!.outfit).toBeNull()
})

test('outfit-fade R8・S2: 仲間は入れ替えず、飾りも持たず、描く Actor にも付かない', () => {
  const crew = advanceBy(sync(wearing('crown'), ['a', 'b'], () => 0.3, 200), FADE_FRAMES, 200)
  expect(crew.slice(1).map(m => [m.outfit, m.wear, m.outfitSwap])).toEqual([[null, 0, null], [null, 0, null]])
  const drawn = actors(crew)
  expect(drawn[0]!.outfit).toBe('crown')
  expect(drawn.slice(1).every(a => !('outfit' in a))).toBe(true)
})

test('outfit-fade S2・S3・S4: 飾りなしの本体は、毎コマ・消えきっても・引っ込められても飾りなしのまま', () => {
  const plain = advanceBy(hereMain(), 20)
  expect([plain[0]!.outfit, plain[0]!.wear, plain[0]!.outfitSwap]).toEqual([null, 0, null])
  const gone = advanceBy(setMain(plain, false), LEAP_FRAMES + FADE_FRAMES + 1)
  expect(gone[0]!.presence.kind).toBe('gone')
  expect([gone[0]!.outfit, gone[0]!.wear, gone[0]!.outfitSwap]).toEqual([null, 0, null])
  expect(setMain(plain, false)[0]!.outfit).toBeNull()
})

test('outfit-fade R13: 入れ替えの消えかけと現れかけの間も、居眠りまでの数えは進み続ける（居眠りが先送りにならない）', () => {
  const started = beginSwap(hereMain(), seq(OUTFIT_CHANCE / 2, 0.3, 0))
  const idleBefore = started[0]!.idle
  const done = advanceBy(started, 2 * FADE_FRAMES, 200)
  expect(done[0]!.presence.kind).toBe('here')
  expect(done[0]!.idle).toBe(idleBefore + 2 * FADE_FRAMES)
  // 作業の開始で現れるときは、これまでどおり 0 から数え始める
  const fresh = advanceBy(setMain(assemble(), true), FADE_FRAMES)
  expect(fresh[0]!.idle).toBe(0)
})

test('outfits R14: 飾りの無い本体の Actor には outfit が付かない', () => {
  expect('outfit' in actors(advanceBy(setMain(assemble(), true), FADE_FRAMES))[0]!).toBe(false)
})

test('outfit-fade 契約 fadeOut: いる者だけを、跳ねずに消えかけにする', () => {
  expect(fadeOut(HERE)).toEqual({ kind: 'leaving', left: FADE_FRAMES })
  expect(fadeOut(GONE)).toBe(GONE)
  expect(fadeOut(appear(GONE))).toEqual(appear(GONE))
  expect(fadeOut({ kind: 'leaving', left: 3 })).toEqual({ kind: 'leaving', left: 3 })
})

test('outfits R5・R12: 正面・直立の飾りは、表どおりの位置に白で描く', () => {
  const at = (rows: string[]) => rows.flatMap((row, y) => [...row].flatMap((c, dx) => (c === '#' ? [`${dx},${y}`] : [])))
  expect(whites(clawd(0, { outfit: 'crown' }))).toEqual(at(['...#....##....#...', '...############...']))
  expect(whites(clawd(0, { outfit: 'headphones' }))).toEqual(at(['...############...', '..##..........##..']))
  // サングラスは目（5・12）を含む 3 ピクセルのレンズ
  expect(whites(clawd(0, { outfit: 'shades' }))).toEqual(['4,2', '5,2', '6,2', '11,2', '12,2', '13,2'])
  // 小鳥は右の頭の横に v の字。x = 16 が奇数ピクセルに来るなら左へ 1 ずらす
  expect(whites(clawd(0, { outfit: 'bird' })).sort()).toEqual(['16,0', '17,1', '18,0'])
  expect(whites(clawd(1, { outfit: 'bird' })).sort()).toEqual(['15,0', '16,1', '17,0'])
})

test('outfits R6: 浮いている・押しつぶされている・波乗りの間は白を描かない。浮いていても細目は残す', () => {
  for (const outfit of OUTFIT_IDS) {
    expect(whites(clawd(4, { outfit, lift: 1 }))).toEqual([])
    for (const age of [0, FALL_FRAMES]) expect(whites(clawd(4, { outfit, squash: { kind: 'pressed', age } }))).toEqual([]) // 重しが落ちてくる間も
    // うねりを待つ・乗る・砕けるのどの段階でも（板に乗っていなくても）描かない
    for (const phase of ['rise', 'ride', 'crash'] as const) for (const age of [0, 8]) expect({ phase, age, whites: whites(clawd(4, { outfit, surf: { heading: 'right', phase, age } }), 40) }).toEqual({ phase, age, whites: [] })
    // 後ろ姿に細目の穴を開けない
    const turned = { pose: 'back' as const, surf: { heading: 'right' as const, phase: 'ride' as const, age: 10 } }
    expect(paint([clawd(4, { outfit, ...turned })], 40)).toBe(paint([clawd(4, turned)], 40))
  }
  // 細目: 正面の目 5・12 に加えて 6・11 も空く（浮き 1 なので y = 1）
  const lifted = pixels(decode(paint([clawd(0, { outfit: 'bird', lift: 1 })], 9), 9).lines)
  expect([5, 6, 11, 12].map(x => lifted[1]![x])).toEqual([false, false, false, false])
  expect([4, 7, 10, 13].map(x => lifted[1]![x])).toEqual([true, true, true, true])
})

test('outfits R7・T5・T6: 小鳥は背中側（右向きなら左、それ以外は右）に描き、反対側の道具とは一緒に描く', () => {
  expect(whites(clawd(10, { outfit: 'bird', facing: 'left' }), 30).sort()).toEqual(['16,0', '17,1', '18,0'])
  expect(whites(clawd(10, { outfit: 'bird', facing: 'right' }), 30).sort()).toEqual(['-1,0', '0,1', '1,0'])
  // T6: 右を向いて右手に道具を持つと、小鳥は左に描く
  const holding = clawd(10, { outfit: 'bird', facing: 'right', prop: { kind: 'hammer', side: 'right', beat: 0 } })
  expect(whites(holding, 40).sort()).toEqual(['-1,0', '0,1', '1,0'])
})

test('outfits R8・T1・T3・T4: 驚いている・同じ側に道具を描く・浮いているコマは小鳥を描かない', () => {
  expect(whites(clawd(10, { outfit: 'bird', emote: { kind: 'startle' } }), 30)).toEqual([])
  // 正面を向くと道具は右手（props の T4）で、小鳥と同じ側
  expect(whites(clawd(10, { outfit: 'bird', prop: { kind: 'hammer', side: 'right', beat: 0 } }), 30)).toEqual([])
  // 右を向いているが帯の左端で右に収まらず、道具を左（小鳥の側）に持ち替えたとき（props の R21）
  const swapped = clawd(10, { outfit: 'bird', facing: 'right', prop: { kind: 'flask', side: 'right', beat: 0 } })
  expect(whites(swapped, 15)).toEqual([])
  expect(whites(clawd(10, { outfit: 'bird', lift: 1 }), 30)).toEqual([])
})

test('outfits R9・T2: 居眠りしている間、小鳥は寝姿の頭の上にとまる', () => {
  const sleeping = clawd(0, { outfit: 'bird', pose: 'sleep', emote: { kind: 'doze', high: true } })
  expect(whites(sleeping).sort()).toEqual(['10,0', '8,0', '9,1'])
})

test('outfits R10: 居眠りしている間、サングラスは描かない。ほかの帽子は寝姿の頭にかぶる', () => {
  expect(whites(clawd(0, { outfit: 'shades', pose: 'sleep' }))).toEqual([])
  for (const outfit of ['crown', 'headphones'] as const) {
    const dots = whites(clawd(0, { outfit, pose: 'sleep' }))
    expect(dots.length).toBeGreaterThan(0)
    expect(dots.every(d => Number(d.split(',')[1]) <= 1)).toBe(true) // 寝姿の頭（y = 2）より上
  }
})

test('outfits R11: 小鳥を付けると目が横長の細目になり、ほかの飾りでは目の形を変えない', () => {
  for (const [facing, holes] of [['left', [4, 5, 10, 11]], ['front', [5, 6, 11, 12]], ['right', [6, 7, 12, 13]]] as const) {
    const eyes = pixels(decode(paint([clawd(0, { outfit: 'bird', facing })], 10), 10).lines)[2]!
    expect(eyes.slice(3, 15).flatMap((on, i) => (on ? [] : [i + 3]))).toEqual([...holes])
  }
  const plain = pixels(decode(paint([clawd(0, { outfit: 'crown' })], 10), 10).lines)[2]!
  expect(plain.slice(3, 15).flatMap((on, i) => (on ? [] : [i + 3]))).toEqual([5, 12])
})

test('outfits R12: どの飾り・向き・ポーズ・x の偶奇でも、描いた結果を 1 ピクセルずつ戻すと意図どおりの色になる', () => {
  const facings = ['left', 'front', 'right'] as const
  const poses = ['stand', 'stepB', 'sleep'] as const
  for (const outfit of OUTFIT_IDS) {
    for (const facing of facings) {
      for (const pose of poses) {
        for (const x of [4, 5]) {
          const look = outfitLook(outfit, facing, pose)
          const want = Array.from({ length: SPRITE_ROWS * 2 }, () => Array.from({ length: 40 }, (): number | null => null))
          const body = MASCOTS.clawd.draw(facing, pose).map(row => [...row])
          for (const hole of look.holes) body[hole.y]![hole.dx] = false
          body.forEach((row, y) => row.forEach((on, dx) => on && (want[y]![x + dx] = ORANGE)))
          const shift = look.align !== undefined && (x + look.align.column) % 2 === 1 ? look.align.nudge : 0
          for (const dot of look.dots) want[dot.y]![x + dot.dx + shift] = OUTFIT_COLOR
          const got = colorGrid(paint([clawd(x, { outfit, facing, pose })], 20), 20)
          expect({ outfit, facing, pose, x, grid: got }).toEqual({ outfit, facing, pose, x, grid: want })
        }
      }
    }
  }
})

test('outfits R13: 薄くなっている間は、飾りの白も間引く', () => {
  const full = whites(clawd(0, { outfit: 'crown' })).length
  const faded = whites(clawd(0, { outfit: 'crown', opacity: 0.5 })).length
  expect(faded).toBeGreaterThan(0)
  expect(faded).toBeLessThan(full)
})

test('outfit-fade R4: 薄くなっている途中（現れかけ・消えかけ）は、飾りの白も本体といっしょに浮かせて描き、帯の上端からはみ出す分は切る。濃さ 1 の浮きでは描かない', () => {
  for (const outfit of OUTFIT_IDS) {
    // 浮き 1: 飾りの 2 行目以降が 1 ピクセル上がって残る。浮き 4: すべて上端の外へ出る
    expect(whites(clawd(4, { outfit, opacity: 0.99, lift: 1 })).length).toBeGreaterThan(0)
    expect(whites(clawd(4, { outfit, opacity: 0.99, lift: 4 }))).toEqual([])
    // 濃さ 1（跳ねる・ぽよん）の浮きは従来どおり描かない
    expect(whites(clawd(4, { outfit, lift: 1 }))).toEqual([])
  }
})

// 飾りは 1/450 /コマで付くので、10 秒（100 コマ）ずつ進めて何度も描かせる。居眠りすると付かないので、居眠りは止める
const DOZE_OFF = 3600

test('outfit-fade R7・register: outfits を false にすると、長く作業しても飾りの白を描かない', { options: { min_columns: 0, play: false, outfits: false, doze_seconds: DOZE_OFF }, timeoutMs: HEAVY_TIMEOUT_MS }, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 40), surface: 'terminal' })
  for (let i = 0; i < 30; i += 1) await clock.advance(10_000)
  expect(frames.length).toBeGreaterThan(0)
  expect(frames.some(cells => cellColors(cells).has(OUTFIT_COLOR))).toBe(false)
  await ui.unmount()
})

test('outfit-fade R1〜R3・register: outfits がオン（既定）なら、作業中に本体が消えて飾り付きで現れ直し、また消えて飾りなしで戻る', { options: { min_columns: 0, play: false, doze_seconds: DOZE_OFF }, timeoutMs: HEAVY_TIMEOUT_MS }, async ($, on) => {
  const clock = mock.clock(on)
  beneath(on)
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const ui = await $.ui.mount({ ...band(true, 40), surface: 'terminal' })
  const white = (cells: string) => cellColors(cells).has(OUTFIT_COLOR)
  // 1 コマで入れ替えを始める確率は 1/450。9300 コマ（15 分あまり）付かない確率は 10 億分の 1 未満
  for (let i = 0; i < 100 && !frames.some(white); i += 1) await clock.advance(10_000)
  expect(frames.some(white)).toBe(true)
  // 飾り付きで現れ直してから外れるまでは、長くても 12 + 150 + 12 コマ。そのあと飾りなしのコマがある
  const first = frames.findIndex(white)
  await clock.advance(20_000)
  expect(frames.slice(first).some(cells => !white(cells))).toBe(true)
  await ui.unmount()
})

// ---- /clawd で演目をすぐ見せる（.scratch/tricks/spec.md） --------------------------------

/** 作業が始まったばかり（現れかけ）の本体 */
const calledMain = (x = 50): Crew =>
  setMain([{ ...assemble()[0]!, wanderer: { x, facing: 'right', mode: 'walk', left: 1000, gait: 'walk', frame: 0 } }], true)

/**
 * register のタイマーと同じ順に、出番を 1 コマ進めてから全員を 1 コマ進める。出番が終わるか frames コマで止める。
 * phases は各コマの出番の状態、staged は出番を進めた直後（全員を進める前）の本体、excuses は始められなかった理由
 */
function rehearse(crew: Crew, show: Show | null, frames: number, canvas = 200) {
  let state: { crew: Crew; show: Show | null } = { crew, show }
  const phases: string[] = []
  const staged: Member[] = []
  const excuses: string[] = []
  for (let i = 0; i < frames && state.show !== null; i += 1) {
    const next = perform(state.crew, state.show, canvas, () => 0.5)
    if (next.excuse !== undefined) excuses.push(next.excuse)
    phases.push(next.show?.phase ?? 'none')
    staged.push(next.crew[0]!)
    state = { crew: advance(next.crew, canvas, () => 0.5), show: next.show }
  }
  return { ...state, phases, staged, excuses }
}

const count = (phases: string[], phase: string) => phases.filter(p => p === phase).length

test('tricks R2・R3・契約 parseTrick: 名前ならその演目（乱数は使わない）、空ならランダム、知らない名前は null', () => {
  const r = counted(0.5)
  expect(parseTrick('surf', r.random)).toBe('surf')
  expect(parseTrick('  SQUASH ', r.random)).toBe('squash')
  expect(r.calls()).toBe(0)
  expect(parseTrick('', () => 0)).toBe(TRICKS[0])
  expect(parseTrick('   ', () => 0.9999)).toBe(TRICKS[TRICKS.length - 1])
  expect(parseTrick('dance', () => 0)).toBe(null)
})

test('tricks R1・R5・T1・S2→S3→S4→S1: 現れきるまで待って波乗りを始め、遊び終えたら 1 秒お辞儀して出番を終える', () => {
  const { show } = cue(calledMain(), null, 'surf')
  const run = rehearse(calledMain(), show, 2000)
  expect(run.phases[0]).toBe('waiting')
  const first = run.phases.indexOf('performing')
  expect(first).toBeGreaterThan(0)
  expect(run.staged[first]!.play?.kind).toBe('surf')
  expect(count(run.phases, 'bowing')).toBe(BOW_FRAMES)
  expect(run.phases[run.phases.length - 1]).toBe('none')
  expect(run.show).toBe(null)
  expect(run.crew[0]!.play).toBe(null)
})

test('tricks T1: butterfly は蝶々を追いかける', () => {
  const run = rehearse(hereMain(), cue(hereMain(), null, 'butterfly').show, 3000)
  expect(run.staged[0]!.play?.kind).toBe('butterfly')
  expect(run.show).toBe(null)
})

test('tricks T1・契約 canDress・dress: 頼んだ飾りに入れ替わり、外れたら出番が終わる。別の飾りを付けていても入れ替えられる', () => {
  const run = rehearse(hereMain(), cue(hereMain(), null, 'crown').show, 1000)
  expect(run.staged[0]!.outfitSwap).toEqual({ to: 'crown', hold: expect.any(Number) })
  expect(run.staged.some(m => m.outfit === 'crown')).toBe(true)
  expect(run.show).toBe(null)
  expect(run.crew[0]!.outfit).toBe(null)
  const wearing: Crew = [{ ...hereMain()[0]!, outfit: 'shades', wear: 100 }]
  expect(canDress(wearing)).toBe(true)
  expect(dress(wearing, 'bird', () => 0)[0]!.outfitSwap).toEqual({ to: 'bird', hold: OUTFIT_HOLD.min })
  expect(canDress(surfing())).toBe(false)
})

test('tricks T1: confetti・startle は、いるようになったコマで始まる', () => {
  const confetti = rehearse(calledMain(), cue(calledMain(), null, 'confetti').show, 500)
  const at = confetti.phases.indexOf('performing')
  expect(confetti.staged[at - 1]!.presence.kind).not.toBe('here')
  expect(confetti.staged[at]!.cheer).toBe(CHEER_FRAMES)
  expect(confetti.show).toBe(null)
  const startle = rehearse(hereMain(), cue(hereMain(), null, 'startle').show, 500)
  expect(startle.staged[0]!.startle).toBe(STARTLE_FRAMES)
  expect(startle.show).toBe(null)
})

test('tricks T1・契約 canFlourish・flourish: 頼んだ道具を 3 秒動かして出番が終わる。持ち替えてすぐは待ち、cheer は全員が喜ぶ', () => {
  for (const kind of KINDS) {
    const { phases, staged, show } = rehearse(hereMain(), cue(hereMain(), null, kind).show, 500)
    expect({ kind, phases: phases.slice(0, 2), shown: staged[0]!.prop }).toMatchObject({ kind, phases: ['performing', 'performing'], shown: { kind, using: 0, held: 0 } })
    expect({ kind, acting: count(phases, 'performing'), show }).toEqual({ kind, acting: 30, show: null })
  }
  // /config の prop_seconds が 3 秒より短くても、演じきってからしまう
  const brief = { ...DEFAULT_TIMING, propFrames: 10 }
  let shown = flourish(hereMain(), 'hourglass', brief)
  for (let frame = 1; frame < 30; frame += 1) {
    shown = advance(shown, 200, () => 0.5, brief)
    expect({ frame, prop: shown[0]!.prop }).toMatchObject({ frame, prop: { kind: 'hourglass', held: frame } })
  }
  // もう同じ道具を持って動かしているときも、初めから 3 秒演じる
  const hammering = advanceBy(wield(hereMain(), MAIN, 'Edit'), 40, 200)
  const again = rehearse(hammering, cue(hammering, null, 'hammer').show, 500)
  expect(again.staged[0]!.prop).toMatchObject({ kind: 'hammer', using: 1, held: 0 })
  expect({ acting: count(again.phases, 'performing'), show: again.show }).toEqual({ acting: 30, show: null })
  // 作業でハンマーを持ったばかりなら、持ち替えられるまで待ってから始め、使っている呼び出しの数は変えない
  const busy = wield(hereMain(), MAIN, 'Edit')
  expect([canFlourish(busy, 'flag'), canFlourish(busy, 'hammer'), canFlourish(hereMain(), 'flag')]).toEqual([false, true, true])
  const waited = rehearse(busy, cue(busy, null, 'flag').show, 40)
  expect(waited.phases.indexOf('performing')).toBe(SWAP_FRAMES)
  expect(waited.staged[SWAP_FRAMES]!.prop).toMatchObject({ kind: 'flag', using: 1 })
  expect(canFlourish(poke(hereMain(), MAIN, true), 'flag')).toBe(false) // 驚いている
  expect(canFlourish(flourish(hereMain(), 'flag'), 'hammer')).toBe(false)
  const crew = advanceBy(sync(hereMain(), ['a'], () => 0, 200), FADE_FRAMES, 200)
  const cheer = perform(crew, cue(crew, null, 'cheer').show, 200, () => 0.5)
  expect(cheer.crew.map(m => [m.cheer, m.hop])).toEqual(Array(2).fill([CHEER_FRAMES, HOP_FRAMES]))
  expect(rehearse(crew, cue(crew, null, 'cheer').show, 100).show).toBe(null)
})

test('tricks T1・S3 の HOLD 後・契約 nap: doze は 2 秒居眠りして起き、squash は 2 秒つぶれてからぽよんと戻る', () => {
  const doze = rehearse(hereMain(), cue(hereMain(), null, 'doze').show, 500)
  expect(doze.staged[0]!.idle).toBeGreaterThanOrEqual(DOZE_FRAMES)
  expect(count(doze.phases, 'performing')).toBe(HOLD_FRAMES)
  expect(doze.crew[0]!.idle).toBeLessThan(DOZE_FRAMES)
  expect(nap(calledMain(), MAIN)[0]!.idle).toBe(0) // 現れかけでは眠らせない
  const squash = rehearse(hereMain(), cue(hereMain(), null, 'squash').show, 500)
  expect(squash.staged[0]!.squash?.kind).toBe('pressed')
  expect(squash.staged[HOLD_FRAMES - 1]!.squash?.kind).toBe('pressed')
  expect(squash.staged[HOLD_FRAMES]!.squash?.kind).toBe('spring')
  expect(squash.show).toBe(null)
  expect(squash.crew[0]!.squash).toBe(null)
})

test('tricks R6: 10 秒待っても始められなければやめて理由を返す（仲間がいる・帯が狭い・手が離せない）', () => {
  const crowded = sync(hereMain(), ['a'], () => 0, 200)
  const withFriend = rehearse(crowded, cue(crowded, null, 'surf').show, 1000)
  expect(withFriend.phases.length).toBe(WAIT_FRAMES)
  expect(withFriend.excuses).toEqual(['/clawd surf: 仲間がいる間はできません'])
  expect(withFriend.show).toBe(null)
  const narrow = rehearse(hereMain(5), cue(hereMain(5), null, 'butterfly').show, 1000, 40)
  expect(canPlay(hereMain(5), 40)).toEqual([])
  expect(narrow.excuses).toEqual(['/clawd butterfly: 帯が狭くてできません'])
  const startled = poke(hereMain(), MAIN, true)
  const busy = perform(startled, { trick: 'crown', phase: 'waiting', left: 1 }, 200, () => 0.5)
  expect(busy.excuse).toBe('/clawd crown: Clawd の手が離せず、始められませんでした')
})

test('tricks R7・R8・契約 cue: つぶれている途中で替えると戻り始め、居眠りしていれば起こす。驚かせはしない', () => {
  const pressed = rehearse(hereMain(), cue(hereMain(), null, 'squash').show, 5)
  expect(pressed.crew[0]!.squash?.kind).toBe('pressed')
  const swapped = cue(pressed.crew, pressed.show, 'confetti')
  expect(swapped.crew[0]!.squash?.kind).toBe('spring')
  expect(swapped.show).toEqual({ trick: 'confetti', phase: 'waiting', left: WAIT_FRAMES })
  const dozing = nap(hereMain(), MAIN)
  const woken = cue(dozing, null, 'surf').crew[0]!
  expect(woken.idle).toBe(0)
  expect(woken.startle).toBe(0)
})

test('tricks R11: 演じ始めて 60 秒たっても終わらなければ、お辞儀に移る', () => {
  const run = rehearse(hereMain(), cue(hereMain(), null, 'surf').show, 2000, 4000)
  expect(count(run.phases, 'performing')).toBe(PERFORM_CAP)
  expect(count(run.phases, 'bowing')).toBe(BOW_FRAMES)
})

/** セッションの始まりと、コマンドの登録に答える（エンジンの代わり）。登録されたコマンドを返す */
function engineStart(on: On) {
  const registered: unknown[] = []
  on('session.start', async (_$, e) => ({ cwd: e.cwd }))
  on('command.register', async (_$, e) => {
    registered.push(e)
    return { value: { command: e.name } }
  })
  return registered
}

/** 人がプロンプトで `/clawd <args>` と打ったときの command.run */
const typed = (args: string) => ({
  command: 'clawd',
  args,
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: false, columns: 100 },
})

/** 作業していない帯を描き、/clawd を打てるようにする（session.start でコマンドを登録する） */
async function idleStage($: Parameters<TestBody>[0], on: On, bodyColumns = 100) {
  const clock = mock.clock(on)
  beneath(on)
  engineStart(on)
  on('agent.list', async () => ({ value: [] }))
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const toasts: string[] = []
  on('ui.toast', async (_$, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...band(false, bodyColumns), surface: 'terminal' })
  return { clock, frames, toasts, ui }
}

test('tricks R13・register: session.start で /clawd をすぐ効くコマンドとして登録する', async ($, on) => {
  const registered = engineStart(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(registered).toEqual([expect.objectContaining({ name: 'clawd', immediate: true })])
})

test('tricks R1・R4・R5・R9・register: 作業していない帯で /clawd surf を打つと、play がオフでも現れて波乗りし、終わると消える', { ...STEADY, timeoutMs: HEAVY_TIMEOUT_MS }, async ($, on) => {
  const { clock, frames, ui } = await idleStage($, on)
  await clock.advance(1000)
  expect(frames.length).toBe(0) // 作業していないので出ない
  const { text } = await $.command.run(typed('surf'))
  expect(text).toBe('Clawd が surf を演じます')
  await clock.advance(2000)
  expect(frames.some(cells => cellColors(cells).has(BOARD))).toBe(true)
  await clock.advance(PERFORM_CAP * 100)
  const drawn = frames.length
  await clock.advance(5000)
  expect(frames.length).toBe(drawn) // 消えきってタイマーが止まった
  await ui.unmount()
})

test('tricks R3・register: 知らない演目では一覧を返し、本体を呼び出さない', STEADY, async ($, on) => {
  const { clock, frames, ui } = await idleStage($, on)
  const { text } = await $.command.run(typed('dance'))
  expect(text).toBe(`知らない演目です: dance\n演目: ${TRICKS.join(', ')}`)
  await clock.advance(2000)
  expect(frames.length).toBe(0)
  await ui.unmount()
})

test('tricks R6・register: 帯が狭くて始められなければ、10 秒でトーストを出して本体は消える', { ...STEADY, timeoutMs: HEAVY_TIMEOUT_MS }, async ($, on) => {
  const { clock, frames, toasts, ui } = await idleStage($, on, 20)
  await $.command.run(typed('butterfly'))
  await clock.advance(WAIT_FRAMES * 100 + 3000)
  expect(toasts).toEqual(['/clawd butterfly: 帯が狭くてできません'])
  const drawn = frames.length
  await clock.advance(5000)
  expect(frames.length).toBe(drawn)
  await ui.unmount()
})

test('tricks R10・register: 出番の間は、outfits がオンでも、ひとりでに飾りの入れ替えを始めない', { options: { min_columns: 0, play: false, doze_seconds: DOZE_OFF }, timeoutMs: HEAVY_TIMEOUT_MS }, async ($, on) => {
  const { clock, frames, ui } = await idleStage($, on, 40)
  // 紙吹雪の出番（およそ 2.5 秒）が切れないよう 2 秒ごとに打ち直す。入れ替えを止めなければ 6000 コマのうちに始まらない確率は 100 万分の 2 未満
  for (let i = 0; i < 300; i += 1) {
    await $.command.run(typed('confetti'))
    await clock.advance(2000)
  }
  expect(frames.length).toBeGreaterThan(0)
  expect(frames.some(cells => cellColors(cells).has(OUTFIT_COLOR))).toBe(false)
  await ui.unmount()
})

// ---- 読み直しファンファーレ（.scratch/reload-fanfare/spec.md） --------------------------------

test('reload-fanfare R1〜R3・register: 最初の読み込みでは何も出さず、2 回目からは紙吹雪と読み直しの回数を出す', STEADY, async ($, on) => {
  const { clock, frames, toasts, ui } = await idleStage($, on, 60) // ここで 1 回目の session.start
  await clock.advance(3000)
  expect(toasts).toEqual([]) // R2
  expect(frames.length).toBe(0)
  for (const n of [1, 2]) {
    const start = frames.length
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await clock.advance(4000) // 現れて紙吹雪を降らせ、お辞儀して消えはじめる
    expect(toasts[n - 1]).toBe(`clawd-wander を読み直しました（#${n}）`)
    expect(frames.slice(start).some(hasConfetti)).toBe(true)
  }
  await clock.advance(5000)
  const drawn = frames.length
  await clock.advance(3000)
  expect(frames.length).toBe(drawn) // 作業していないので、終わると消える
  await ui.unmount()
})

// ---- 会話欄が狭いときは出さない（.scratch/narrow/spec.md） --------------------------------

/** 境目は既定の 100 桁のまま、乱数で決まる遊びと飾りだけを止める */
const NARROW = { options: { play: false, outfits: false } }

/** 作業中かどうかと幅を選んで帯を描く。動いているエージェントは返り値の agents を書き換えて変える */
async function narrowStage($: Parameters<TestBody>[0], on: On, isWorking: boolean, bodyColumns: number) {
  const agents: { list: AgentInfo[] | null } = { list: [] }
  const clock = mock.clock(on)
  beneath(on)
  engineStart(on)
  on('agent.list', async () => (agents.list === null ? { deny: '読めない' } : { value: agents.list }))
  const frames: string[] = []
  on('ui.blit', async (_$, e) => {
    if ('cells' in e) frames.push(e.cells)
    return { value: {} }
  })
  const toasts: string[] = []
  on('ui.toast', async (_$, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...band(isWorking, bodyColumns), surface: 'terminal' })
  const isShown = async () => (await ui.find({ key: 'clawd' })) !== undefined
  return { agents, clock, frames, toasts, ui, isShown }
}

test('narrow R5・R6・R10・契約 minColumnsOf: 0 以上の数を境目にし、それ以外は 100、絵が収まらない幅にはしない', () => {
  expect(minColumnsOf({})).toBe(100)
  expect(minColumnsOf({ min_columns: 141 })).toBe(141)
  expect(minColumnsOf({ min_columns: 80.5 })).toBe(81)
  expect(minColumnsOf({ min_columns: 0 })).toBe(9)
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, '80', true, null]) expect(minColumnsOf({ min_columns: bad })).toBe(100)
  const options = { min_columns: 80 }
  minColumnsOf(options)
  expect(options).toEqual({ min_columns: 80 })
})

test('narrow R1・R2・register: 99 桁では描かずほかの mod の分だけ出し、100 桁で出て、狭めるとすぐ消えてタイマーも止まる', NARROW, async ($, on) => {
  const { clock, frames, ui, isShown } = await narrowStage($, on, true, 99)
  await clock.advance(2000)
  expect([await isShown(), frames.length]).toEqual([false, 0])
  expect(await ui.find({ key: 'beneath' })).toBeDefined()
  await ui.redraw(bandProps(true, 100))
  await clock.advance(2000)
  expect(await isShown()).toBe(true)
  expect(frames.length).toBeGreaterThan(10)
  await ui.redraw(bandProps(true, 99))
  expect(await isShown()).toBe(false)
  expect(await ui.find({ key: 'beneath' })).toBeDefined()
  const drawn = frames.length
  await clock.advance(2000)
  expect(frames.length).toBe(drawn)
  await ui.redraw(bandProps(true, 141))
  await clock.advance(1000)
  expect([await isShown(), frames.length > drawn]).toEqual([true, true])
  await ui.unmount()
})

test('narrow R1・R2・register: 帯ではなく会話欄の幅で比べる（帯は右端の [-] の分だけ狭い）', NARROW, async ($, on) => {
  mock.clock(on)
  beneath(on)
  for (const [columns, shown] of [[100, true], [99, false]] as const) {
    const viewport = { columns, rows: 50, isFullscreen: true }
    const ui = await $.ui.mount({ ...band(true, columns - 5), viewport, surface: 'terminal' })
    expect({ columns, shown: (await ui.find({ key: 'clawd' })) !== undefined }).toEqual({ columns, shown })
    await ui.unmount()
  }
})

test('narrow R5・R10・register: min_columns が 0 なら 70 桁でも出し、8 桁では出さない', STEADY, async ($, on) => {
  const { ui, isShown } = await narrowStage($, on, true, 70)
  expect(await isShown()).toBe(true)
  await ui.redraw(bandProps(true, 8))
  expect(await isShown()).toBe(false)
  await ui.unmount()
})

test('narrow R3・R11・register: 隠れている間の /clawd は幅を添えて断り、知らない演目には一覧を返す。広げても演じない', NARROW, async ($, on) => {
  const { clock, frames, ui, isShown } = await narrowStage($, on, false, 70)
  for (const args of ['surf', '']) {
    expect((await $.command.run(typed(args))).text).toBe('会話欄が狭いので、Clawd は出せません（いま 70 桁。100 桁以上で出ます）')
  }
  expect((await $.command.run(typed('dance'))).text).toBe(`知らない演目です: dance\n演目: ${TRICKS.join(', ')}`)
  await ui.redraw(bandProps(false, 141))
  await clock.advance(3000)
  expect([await isShown(), frames.length]).toEqual([false, 0])
  expect((await $.command.run(typed('confetti'))).text).toBe('Clawd が confetti を演じます')
  await clock.advance(2000)
  expect(frames.some(hasConfetti)).toBe(true)
  await ui.unmount()
})

/** 演目 trick を演じている途中で狭め、また広げる。作業していないので、広げたあとは何も残らない */
const cutBySqueeze = (trick: TrickId): TestBody => async ($, on) => {
  const { clock, frames, ui, isShown } = await narrowStage($, on, false, 141)
  await $.command.run(typed(trick))
  await clock.advance(2500)
  expect(await isShown()).toBe(true)
  await ui.redraw(bandProps(false, 70))
  await clock.advance(1000)
  const drawn = frames.length
  await ui.redraw(bandProps(false, 141))
  await clock.advance(5000)
  expect(await isShown()).toBe(false)
  // ぺしゃんこだけは、ぽよんと戻るところを見せてから消える（squash の R7）
  if (trick !== 'squash') expect(frames.length).toBe(drawn)
  await ui.unmount()
}

test('narrow R4・register: 波乗りの途中で狭まると打ち切り、広げても続きをしない', NARROW, cutBySqueeze('surf'))

test('narrow R4・register: 居眠りの途中で狭まると打ち切り、広げても続きをしない', NARROW, cutBySqueeze('doze'))

test('narrow R4・register: ぺしゃんこの途中で狭まると打ち切り、広げるとつぶれたまま残らずに消える', NARROW, cutBySqueeze('squash'))

test('narrow R4・契約 cutShort: 演じている間だけ後始末をし、待っている間とお辞儀の間は何もしない', () => {
  const pressed = rehearse(hereMain(), cue(hereMain(), null, 'squash').show, 5)
  expect(pressed.crew[0]!.squash?.kind).toBe('pressed')
  expect(cutShort(pressed.crew, pressed.show)[0]!.squash?.kind).toBe('spring')
  const crew = hereMain()
  for (const show of [null, { trick: 'squash', phase: 'waiting', left: 5 }, { trick: 'squash', phase: 'bowing', left: 5 }] as const) {
    expect(cutShort(crew, show)).toBe(crew)
  }
})

test('narrow R7・register: 隠れている間の読み直しはトーストだけを出し、広げても紙吹雪は降らない', NARROW, async ($, on) => {
  const { clock, frames, toasts, ui } = await narrowStage($, on, false, 70)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(1000)
  expect(toasts).toEqual(['clawd-wander を読み直しました（#1）'])
  await ui.redraw(bandProps(false, 141))
  await clock.advance(4000)
  expect(frames.length).toBe(0)
  await ui.unmount()
})

test('narrow R8・register: 隠れている間に作業と仲間が終わると、広げても何も描かない。動いている仲間は残る', NARROW, async ($, on) => {
  const { agents, clock, frames, ui, isShown } = await narrowStage($, on, true, 141)
  agents.list = [agent('a1', 'running'), agent('a2', 'running')]
  await clock.advance(3000)
  const colorsNow = () => decode(frames[frames.length - 1]!, 141).colors.size
  expect(colorsNow()).toBe(3)
  await ui.redraw(bandProps(true, 70))
  agents.list = [agent('a1', 'running'), agent('a2', 'completed')]
  await ui.redraw(bandProps(false, 70))
  await clock.advance(3000)
  await ui.redraw(bandProps(false, 141))
  await clock.advance(200)
  expect(colorsNow()).toBe(2) // 本体と a1
  await ui.redraw(bandProps(false, 70))
  agents.list = [agent('a1', 'completed')]
  await clock.advance(3000)
  const drawn = frames.length
  await ui.redraw(bandProps(false, 141))
  expect(await isShown()).toBe(false)
  await clock.advance(3000)
  expect(frames.length).toBe(drawn)
  await ui.unmount()
})

test('narrow R9・register: 一覧を読めなくても、広げると出る', NARROW, async ($, on) => {
  const { agents, clock, ui, isShown } = await narrowStage($, on, true, 70)
  agents.list = null
  await ui.redraw(bandProps(true, 141))
  await clock.advance(2000)
  expect(await isShown()).toBe(true)
  await ui.unmount()
})

test('narrow R8・契約 settleAway: 跳ねている・消えかけの者だけを外し、いる者は変えない', () => {
  const crew = advanceBy(sync(hereMain(), ['a', 'b'], () => 0, 200), FADE_FRAMES, 200)
  expect(settleAway(crew)).toEqual(crew)
  const leaping = setMain(sync(crew, ['b'], () => 0, 200), false)
  for (const away of [leaping, advanceBy(leaping, LEAP_FRAMES, 200)]) {
    const settled = settleAway(away)
    expect(settled.map(m => [m.id, m.presence.kind])).toEqual([[MAIN, 'gone'], ['b', 'here']])
    expect(settled[0]!.wanderer).toEqual(away[0]!.wanderer)
  }
})
