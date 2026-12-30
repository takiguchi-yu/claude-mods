// main の Clawd のアクション（R202〜R211）: 起きた出来事と時計から、いまの姿（pose）と、まわりに描くもの（drawHero）を決める。
// 乱数も状態も持たない。マウスが動いただけでも描かれるので、同じ時計なら同じ絵になるようにする。
import type { Canvas } from './canvas'
import { clawdArt } from './clawd'
import type { Eyes, Feet } from './clawd'
import { clamp, dim, hash, INK, mix } from './color'
import type { Rgb } from './color'
import type { Hit, Running, Shot } from './fx'
import { HOLD_S, lengthOf, strikeOf } from './finale'
import { WAVE_S } from './foes'
import type { Hunt } from './foes'
import { LEAVE_S, SHUT_S, SPROUT_S, STACK_S } from './gear'
import type { Gear } from './gear'
import { CHAR_EYE, CLAWD_EYE } from './sprites'

type Point = { x: number; y: number }

/** 書く前に力をためる長さ（秒。R204） */
export const CHARGE_S = 0.2
/** 弾が届くまで（ためた後の秒）と、爆発の長さ */
const LAND_S = 0.45
const BLAST_S = 0.4
/** 失敗で赤くずれている長さ（秒）と、復活の点滅の 1 コマ（R181・R208） */
const RED_S = 0.3
const BLINK_S = 0.34
/** 考えごとの雲を出すまで（R258）・遊び始めるまで・1 つの遊び・遊び 1 つと次の雲を合わせた長さ（ms。R209） */
const THINK_MS = 2000
export const QUIET_MS = 10_000
const PLAY_MS = 6000
export const PLAY_CYCLE_MS = 12_000

/** 質問のアクションの、いちばん短い長さ（ms） */
export const ASK_MS = 600

/** 順位の高い順の、アクションと長さ（秒。R204・R205） */
const ACTS = [
  ['turn', lengthOf('turn')],
  ['task', lengthOf('task')],
  ['push', lengthOf('push')],
  ['commit', lengthOf('commit')],
  ['pass', 1.6],
  ['done', 1.2],
  ['send', 1],
  ['spawn', 1.5],
  ['ask', ASK_MS / 1000],
  ['test', 1.2],
  ['build', 1.2],
  ['run', 1],
  ['write', 1.1],
  ['read', 1],
  ['browse', 1.1],
  ['plan', SPROUT_S],
  ['look', 0.6],
  ['think', 4], // 出来事としては /work think だけが起こす（R247）
] as const
const PLAYS = ['eat', 'jump', 'shoot'] as const

/** いま演じているもの。t は始まってからの秒 */
export type Scenario =
  | { kind: 'fail'; t: number; left: number; isTest: boolean }
  | { kind: (typeof ACTS)[number][0]; t: number; hit?: Hit }
  | { kind: (typeof PLAYS)[number]; t: number }
  | { kind: 'work' }
  | { kind: 'sleep' }

/** main の様子。isInTurn はターンの間か、running は実行中のツールが続けさせるアクション */
export type Duty = { isInTurn: boolean; running: Running | null }

export function scenarioOf(shot: Shot, main: string, duty: Duty): Scenario {
  const fail = shot.fails.get(main)
  if (fail !== undefined) {
    const isTest = shot.hits.findLast(h => h.kind === 'fail' && h.who === main)?.isTest === true
    return { kind: 'fail', t: (shot.ms - fail.from) / 1000, left: (fail.until - shot.ms) / 1000, isTest }
  }
  for (const [kind, usual] of ACTS) {
    const hit = shot.hits.findLast(h => h.kind === kind && h.isEcho !== true && (kind === 'done' ? h.who !== main : h.who === main) && (kind !== 'send' || h.start === shot.hero.wokeAt))
    const length = (hit?.holdMs ?? usual * 1000) / 1000
    const t = hit === undefined ? length : (shot.ms - hit.start) / 1000
    if (hit !== undefined && t < length) return { kind, t, hit }
    if (kind === duty.running && duty.isInTurn) {
      // R242: 始まりから数え、出来事で演じている間（上の行）と途切れさせない。途中から描き始めた図は、始まりを知らないので時計で動かす
      const isKnown = kind !== 'run' && Number.isFinite(shot.hero.begunAt)
      return { kind, t: isKnown ? (shot.ms - shot.hero.begunAt) / 1000 : shot.ms / 1000 + 1 }
    }
  }
  if (!duty.isInTurn) return { kind: 'sleep' }
  const played = shot.hero.quietMs - QUIET_MS
  if (played >= 0 && played % PLAY_CYCLE_MS < PLAY_MS) {
    const kind = PLAYS[(shot.hero.plays + Math.floor(played / PLAY_CYCLE_MS)) % PLAYS.length]!
    return { kind, t: (played % PLAY_CYCLE_MS) / 1000 }
  }
  if (shot.hero.quietMs >= THINK_MS) return { kind: 'think', t: (shot.hero.quietMs - THINK_MS) / 1000 }
  return { kind: 'work' }
}

/** Clawd の姿。hop は浮くドット数（2 まで）、dx は横のずれ、tone は 1 ドットの色の塗り替え */
export type Pose = { art: readonly string[]; hop: number; dx: number; tone: (c: Rgb) => Rgb; isRed: boolean }

/** 障害物の位置（Clawd からの桁）。1.6 秒ごとに右から左へ流れる */
const blockAt = (t: number) => 18 - Math.round((t % 1.6) * 20)
/** 粒の、Clawd の口からの桁。4 桁おきに 1 秒 5 桁で寄ってくる */
const pelletShift = (t: number) => Math.floor(t * 5) % 4

/** side は相手（ファイル・エージェント・虫・芽）のいる側。feet は足踏みのコマ */
export function poseOf(s: Scenario, side: -1 | 0 | 1, feet: Feet): Pose {
  const toward: Eyes = side === -1 ? 'left' : side === 1 ? 'right' : 'front'
  const plain = (c: Rgb) => c
  const pose = (eyes: Eyes, over: Partial<Pose> & { isMouthOpen?: boolean; feet?: Feet } = {}): Pose => ({
    hop: 0,
    dx: 0,
    tone: plain,
    isRed: false,
    ...over,
    art: clawdArt({ eyes, isMouthOpen: over.isMouthOpen ?? false, feet: over.feet ?? feet }),
  })
  switch (s.kind) {
    case 'fail': {
      if (s.t < RED_S) return pose('front', { isRed: true })
      const isBack = s.left < BLINK_S * 2 && s.left >= BLINK_S // 黒焦げ → 元の色 → 黒焦げ → 元の色
      return pose('front', { feet: 'stand', tone: isBack ? plain : c => (c === CLAWD_EYE ? CHAR_EYE : [51, 44, 50]) })
    }
    case 'turn': {
      const a = s.t - strikeOf('turn') // 導火線が燃え尽きてから、跳んで回る
      return pose((['left', 'back', 'right'] as const)[Math.floor(a / 0.2)] ?? 'front', { feet: 'stand', hop: a < 0 ? 0 : leap(a, 0.6) })
    }
    case 'task': {
      const a = s.t - strikeOf('task')
      return a < 0 ? pose('front', braced(a)) : pose('front', { feet: 'stand', hop: a < 0.6 ? leap(a, 0.6) : Math.round(2 * Math.abs(Math.sin((a - 0.6) * 5))) })
    }
    case 'done':
      return pose(s.t < 0.6 ? toward : 'front', { hop: s.t >= 0.6 && s.t < 1 ? 2 : 0 })
    case 'send':
      return s.t < 0.5 ? pose('shut', { feet: 'stand', tone: asleep }) : pose('front', { feet: 'stand', hop: s.t < 0.8 ? 2 : 0 })
    case 'spawn':
      return pose('front', { feet: 'stand', hop: 1 })
    case 'test': {
      const wave = s.t % WAVE_S // 撃った反動で、虫と反対へ 1 桁下がる
      return pose(toward, { dx: wave >= 0.6 && wave < 0.7 ? -side : 0 })
    }
    case 'pass':
      return pose(s.t < 0.5 ? toward : 'front', { feet: 'stand', hop: Math.round(2 * Math.abs(Math.sin(s.t * 5))) })
    case 'commit': {
      const a = s.t - SHUT_S
      return a < 0 ? pose('right', braced(a)) : pose(a < 0.35 ? 'right' : 'front', { feet: 'stand', hop: leap(a, 0.7) })
    }
    case 'push':
      return pose(s.t < LEAVE_S + 0.5 ? 'left' : 'front', { feet: 'stand', hop: s.t >= LEAVE_S + 0.2 && s.t < LEAVE_S + 0.8 ? Math.round(2 * Math.abs(Math.sin((s.t - LEAVE_S) * 10))) : 0 })
    case 'build':
      return pose('right', { hop: s.t % STACK_S >= 3 ? (Math.floor(s.t * 6) % 2) * 2 : 0 })
    case 'browse':
      return pose('right', { feet: 'stand' })
    case 'ask':
      return pose(s.t % 2.6 > 2.42 ? 'shut' : 'front', { feet: 'stand', tone: c => mix(c, INK.yellow, 0.12) })
    case 'plan':
      return pose(toward, { feet: 'stand', hop: s.t >= 0.25 && s.t < 0.4 ? 1 : 0 })
    case 'run':
      return pose('right', { feet: 'stand', hop: 2 }) // ロケットの進む向きを見る
    case 'write':
      // 撃った反動で、弾と反対へ 1 桁下がる
      return pose(toward, { feet: 'stand', dx: s.t >= CHARGE_S && s.t < CHARGE_S + 0.2 ? -side : 0 })
    case 'read':
      return pose(toward, { isMouthOpen: s.t > 0.2 && Math.floor(s.t / 0.15) % 2 === 0 })
    case 'look':
      return pose(s.t < 0.3 ? 'left' : 'right')
    case 'think': // 雲を見る
      return pose('right')
    case 'eat':
      return pose('right', { isMouthOpen: pelletShift(s.t) >= 2 })
    case 'jump': {
      const gap = Math.abs(blockAt(s.t))
      return pose('right', { feet: gap <= 10 ? 'stand' : Math.floor(s.t * 5) % 2 === 0 ? 'left' : 'right', hop: gap <= 8 ? 2 : gap <= 10 ? 1 : 0 })
    }
    case 'shoot':
      return pose('front', { feet: 'stand' })
    case 'sleep':
      return pose('shut', { feet: 'stand', tone: asleep })
    case 'work':
      return pose('front')
  }
}

/** 決まるまでの構え（R283）。光を集める終わりに震え、止まる間は真っ白になる。a は決まるまでの秒（負） */
const braced = (a: number): Partial<Pose> & { feet: Feet } => ({ feet: 'stand', dx: a >= -HOLD_S - 0.3 && a < -HOLD_S ? Math.floor(-a * 20) % 2 : 0, ...(a >= -HOLD_S ? { tone: () => INK.white } : {}) })
/** 決まった勢いで跳ぶ高さ（ドット。R284） */
const LEAP = 5
const leap = (a: number, length: number): number => (a >= length ? 0 : Math.round(LEAP * Math.sin((a / length) * Math.PI)))

const asleep = (c: Rgb) => dim(c, 0.45)

/** ロケットの色と、後ろへ流れる風の線の高さ（中心からのドット） */
const ROCKET = { red: [240, 70, 90], light: [230, 235, 245], shade: [154, 165, 190], hot: [255, 250, 220], wind: [60, 71, 120] } as const satisfies Record<string, Rgb>
const WIND_ROWS = [-9, -6, -3, 0, -11] as const

/** 絵の上端・下端の行（中心から） */
const HEAD = -3
const FEET = 1

export type Aura = 0 | 1 | 2 | 3
/** 続いた呼び出しの回数から、オーラの段階（R206） */
export const auraOf = (combo: number): Aura => (combo >= 30 ? 3 : combo >= 15 ? 2 : combo >= 5 ? 1 : 0)
/** 段階ごとの、濃い色と明るい色。体はこの 2 色の間を脈打つ */
export const AURA_INK: readonly (readonly [Rgb, Rgb])[] = [
  [INK.sub, INK.sub],
  [[70, 140, 255], [180, 230, 255]],
  [[255, 120, 30], [255, 210, 90]],
  [[255, 205, 60], [255, 240, 160]],
]
/** オーラの間の体の色（R206）。体全体を段階の色に替えて脈打たせる。目と口の穴はそのまま */
export function auraTone(level: Aura, ms: number): (c: Rgb) => Rgb {
  if (level === 0) return c => c
  const [deep, bright] = AURA_INK[level]!
  const body = mix(deep, bright, 0.5 + 0.5 * Math.sin((ms / 1000) * (6 + level * 3)))
  return c => (c === CLAWD_EYE ? c : body)
}

/**
 * 体のまわりできらめく粒（R206）。段階が上がるほど増やす。
 * 体に付けると髪や帽子に、足の下に描くと伸びた足に見えるので、体から離して上と左右にだけ描く（R213）
 */
export function drawAura(canvas: Canvas, p: Point, level: Aura, ms: number, ink: (c: Rgb) => Rgb): void {
  const dot = (x: number, y: number, c: Rgb) => canvas.pixel(p.x + x, p.y * 2 + y, ink(c))
  for (let k = 0; k < level * 3; k += 1) {
    const clock = (ms / 1000) * 1.6 + hash(k, 2)
    const turn = Math.floor(clock)
    const age = clock - turn
    // 真上を中心に、左右の少し下まで。浮いている間（2 ドット）も頭に付かない広さにする
    const angle = Math.PI * (1.1 - hash(k, turn) * 1.2)
    const r = 10 + hash(turn, k) * 4
    const [x, y] = [Math.round(Math.cos(angle) * r), Math.round(-1 - Math.sin(angle) * r * 0.85)]
    if ((Math.abs(x) <= 8 && y >= -8) || y > 2) continue
    dot(x, y, INK.white)
    if (age > 0.25 && age < 0.75) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) dot(x + dx, y + dy, AURA_INK[level]![0])
  }
}

/** 虫の出る場面（R260〜R263）。出ないアクションは null */
export function huntOf(s: Scenario, shot: Shot): Hunt | null {
  if (s.kind !== 'test' && s.kind !== 'pass' && (s.kind !== 'fail' || !s.isTest)) return null
  const phase = s.kind === 'test' ? 'fight' : s.kind === 'pass' ? 'win' : 'lose'
  const { huntSeed: seed, huntFrom } = shot.hero
  // 途中から描き始めた図は、始まりを知らない。撃ち合いは時計で動かし、結果は 1 組目の虫で演じる
  const known = (shot.ms - huntFrom) / 1000 - (phase === 'fight' ? 0 : s.t)
  return { phase, t: s.t, clock: Number.isFinite(huntFrom) ? Math.max(0, known) : phase === 'fight' ? s.t : 0, seed }
}

/** アクションの小道具（R204）。使わないアクションは null */
export function gearOf(s: Scenario, shot: Shot, left = 0): Gear | null {
  switch (s.kind) {
    case 'commit':
    case 'push':
    case 'build':
    case 'browse':
    case 'plan':
      return { kind: s.kind, t: s.t, isRare: s.hit?.isRare === true, ages: shot.hero.planted.map(at => (shot.ms - at) / 1000), left }
    default:
      return null
  }
}

/** アクションのまわりに描くもの（R204・R208・R209）。path は main から相手への道 */
export function drawHero(canvas: Canvas, s: Scenario, p: Point, path: readonly Point[], tone: (c: Rgb) => Rgb): void {
  const put = (x: number, y: number, ch: string, c: Rgb) => canvas.put(Math.round(x), Math.round(y), ch, tone(c), undefined, true)
  const along = (u: number, ch: string, c: Rgb) => {
    const at = u < 0 || u > 1 ? undefined : path[Math.round(u * (path.length - 1))]
    if (at !== undefined) put(at.x, at.y, ch, c)
  }
  const ellipse = (at: Point, r: number, n: number, turn: number, draw: (x: number, y: number, i: number) => void) => {
    for (let i = 0; i < n; i += 1) {
      const angle = (i / n) * Math.PI * 2 + turn
      draw(at.x + Math.cos(angle) * r, at.y + Math.sin(angle) * r * 0.45, i)
    }
  }
  switch (s.kind) {
    case 'fail':
      if (s.t < RED_S) return
      for (let i = 0; i < 7; i += 1) {
        const rise = (s.t * 4 + hash(i, 4) * 3) % 3
        put(p.x - 6 + i * 2, p.y + HEAD - rise, rise < 1 ? '▒' : '░', INK.sub)
      }
      return
    case 'task': {
      const t = s.t - strikeOf('task') // 光の柱は、決まってから立てる
      if (t < 0 || t >= 1.2) return
      const half = Math.round(8 * (1 - t / 1.2))
      for (let y = 0; y <= Math.min(canvas.rows - 1, p.y + FEET); y += 1) {
        for (let x = -half; x <= half; x += 1) put(p.x + x, y, Math.abs(x) <= half / 2 ? '▒' : '░', dim(INK.yellow, 1 - (t / 1.2) * 0.5))
      }
      return
    }
    case 'done':
      for (let k = 0; k < 5; k += 1) along(1 - s.t / 0.6 + k * 0.05, k === 0 ? '●' : '•', mix(INK.white, INK.pink, k / 4))
      if (s.t >= 0.6) ellipse(p, 9 + (s.t - 0.6) * 14, 14, 0, (x, y) => put(x, y, '•', INK.pink))
      return
    case 'send': {
      if (s.t < 0.5) put(p.x, p.y + HEAD - (1 - s.t / 0.5) * 6, Math.floor(s.t * 10) % 2 === 0 ? '●' : '┃', INK.yellow)
      else ellipse(p, 8 + (s.t - 0.5) * 20, 20, 0, (x, y) => put(x, y, '•', INK.yellow))
      return
    }
    case 'spawn': {
      const r = 9 + Math.min(1, s.t * 3) * 4
      ellipse(p, r, 6, s.t * 3, (x, y) => put(x, y, '◇', INK.pink))
      ellipse(p, r, 44, 0, (x, y) => canvas.dot(x, y, tone(INK.violet)))
      ellipse(p, r - 3, 36, 0, (x, y) => canvas.dot(x, y, tone(INK.pink)))
      return
    }
    case 'run': {
      // 横向きのロケット。足は胴に載るだけで、炎は真後ろへ噴く（R213）
      const dot = (x: number, y: number, c: Rgb) => canvas.pixel(p.x + x, p.y * 2 + y, tone(c))
      const flame = 5 + Math.floor(hash(Math.floor(s.t * 10), 1) * 5)
      for (let i = 0; i < flame; i += 1) {
        dot(-10 - i, 2, i < 2 ? ROCKET.hot : i < 4 ? INK.yellow : INK.orange)
        if (i < flame - 2) dot(-10 - i, 3, i < 2 ? INK.yellow : INK.orange)
      }
      for (let x = -9; x <= 9; x += 1) {
        dot(x, 2, x > 6 ? ROCKET.red : ROCKET.light)
        if (x <= 7) dot(x, 3, x > 5 ? ROCKET.red : ROCKET.shade)
      }
      for (const [x, y] of [[-9, 1], [-8, 1], [-9, 0]] as const) dot(x, y, ROCKET.red)
      WIND_ROWS.forEach((y, k) => {
        const x = 20 - (Math.floor(s.t * 34 + k * 17) % 46)
        if (Math.abs(x) > 8) for (let i = 0; i < 3; i += 1) dot(x + i, y, ROCKET.wind)
      })
      return
    }
    case 'write': {
      const to = path[path.length - 1]
      if (s.t < CHARGE_S) {
        along(9 / Math.max(9, path.length), '●', INK.white)
        ellipse(p, 9 + (1 - s.t / CHARGE_S) * 5, 14, 0, (x, y) => put(x, y, '•', INK.orange))
      }
      const a = (s.t - CHARGE_S - LAND_S) / BLAST_S
      if (to !== undefined && a >= 0 && a < 1) for (const lag of [0, 1.5]) ellipse(to, 1.5 + a * 5 - lag, 14, 0, (x, y) => put(x, y, lag === 0 ? '▒' : '░', mix(INK.yellow, INK.red, a)))
      return
    }
    case 'read':
      for (let k = 0; k < 6; k += 1) along(1 - (s.t / 0.6 - 0.15 - k * 0.09), k % 2 === 0 ? '●' : '•', INK.yellow)
      return
    case 'eat':
      for (let k = 0; k < 5; k += 1) put(p.x + 7 + k * 4 + 3 - pelletShift(s.t), p.y, '•', INK.yellow)
      return
    case 'jump': {
      const x = blockAt(s.t)
      for (const d of [0, 1]) put(p.x + x + d, p.y + FEET, '█', INK.green)
      return
    }
    case 'shoot': {
      const t = s.t % 2
      const y = p.y + HEAD - 2
      if (t < 1) for (let k = 0; k < 5; k += 1) put(p.x - 14 + t * 14 - k, y, k === 0 ? '★' : '─', mix(INK.yellow, INK.grid, k / 5))
      if (t >= 0.8 && t < 1) put(p.x, p.y + HEAD - (t >= 0.9 ? 1 : 0), '┃', INK.cyan)
      if (t >= 1 && t < 1.4) ellipse({ x: p.x, y }, 1 + (t - 1) * 10, 8, 0, (x, at) => put(x, at, '*', INK.yellow))
      return
    }
    case 'test':
    case 'turn': // 見せ場の光と火は、finale.ts を paint.ts が描く
    case 'pass':
    case 'commit':
    case 'push':
    case 'build':
    case 'browse':
    case 'plan': // 小道具は、ほかのノードより前に描くので、paint.ts が huntOf と gearOf から描く（R257）
    case 'ask': // 光は、次のアクションに移ったあとも残るので、paint.ts が drawLight で描く（R253）
    case 'think': // 雲も、次のアクションに移ったあとにしぼむので、drawCloud で描く（R259）
    case 'work':
    case 'sleep':
  }
}
