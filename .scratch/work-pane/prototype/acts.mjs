// PROTOTYPE（使い捨て）: main の Clawd に足すアクション 7 つと、豪華版（金色）の見た目を確かめる試作。Claude Code には読み込まれない。
//   node .scratch/work-pane/prototype/acts.mjs
//   1〜7 新しいアクション / 8〜0・- 今ある大のアクション / g 豪華版 / f テストを落とす / b 低い帯の高さ / space もう一度 / a 自動で順に / q 終わる
//   node .scratch/work-pane/prototype/acts.mjs --png <出力先> [gold] [band]   コマを画像にする
// Clawd・キャンバス・花火・方眼・今あるアクションは、work-pane/hooks/neon の本物を読み込む。
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith('.') && ctx.parentURL) {
      const url = new URL(`${spec}.ts`, ctx.parentURL)
      if (existsSync(fileURLToPath(url))) return { url: url.href, format: 'module', shortCircuit: true }
    }
    return next(spec, ctx)
  },
  load(url, ctx, next) {
    if (!url.endsWith('.ts')) return next(url, ctx)
    return { format: 'module', shortCircuit: true, source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), 'utf8'), { mode: 'transform' }) }
  },
})
const NEON = '../../../work-pane/hooks/neon'
const { Canvas } = await import(`${NEON}/canvas.ts`)
const { drawSprite } = await import(`${NEON}/sprites.ts`)
const { drawHero, poseOf } = await import(`${NEON}/hero.ts`)
const { clawdArt } = await import(`${NEON}/clawd.ts`)
const { drawBurst, launch } = await import(`${NEON}/burst.ts`)
const { gridAt, gridInks } = await import(`${NEON}/grid.ts`)
const { clamp, dim, hash, INK, mix, NIGHT } = await import(`${NEON}/color.ts`)

// ---- 道具 ----
/** 明るさを保ったまま金に寄せる */
const gold = c => {
  const v = (c[0] * 0.35 + c[1] * 0.45 + c[2] * 0.2) / 255
  // 濃淡をはっきり分ける。狭い幅に寄せると、窓や縁が消えて別の物に見える
  const k = clamp((v - 0.12) / 0.7, 0, 1)
  return k < 0.55 ? mix([80, 40, 0], [255, 180, 20], (k / 0.55) ** 1.6) : mix([255, 180, 20], [255, 252, 225], (k - 0.55) / 0.45)
}
const PAL = {
  W: [255, 255, 255], K: [30, 26, 50], Y: [255, 225, 60], O: [255, 150, 40], R: [255, 50, 80], G: [80, 255, 150], g: [30, 150, 90],
  C: [40, 240, 255], c: [30, 130, 170], V: [170, 90, 255], v: [95, 50, 160], M: [255, 60, 200], T: [126, 70, 40], t: [84, 46, 30], S: [205, 212, 230], s: [110, 118, 150],
}
const BUG = [
  ['.G.......G.', '..G.....G..', '...ggggg...', '.gGGGGGGGg.', 'GGRRGGGRRGG', '.gGGgGgGGg.', 'G.GGgGgGG.G', '..G.G.G.G..'],
  ['..G.....G..', '..G.....G..', '...ggggg...', 'GgGGGGGGGgG', '.GRRGGGRRG.', 'GgGGgGgGGgG', '..GGgGgGG..', '.G..G.G..G.'],
]
const CHEST_OPEN = ['.YYYYYYYYY.', 'YTTTTTTTTTY', 'YtttttttttY', 'YtttttttttY', '.KKKKKKKKK.', 'KKKKKKKKKKK', 'YYYYYYYYYYY', 'TTTTYYYTTTT', 'TTTTYKYTTTT', 'YTTTTYTTTTY', 'TTTTTTTTTTT']
const CHEST_SHUT = ['...........', '.TTTTTTTTT.', 'TTTTTTTTTTT', 'YYYYYYYYYYY', 'TTTTYYYTTTT', 'TTTTYKYTTTT', 'YTTTTYTTTTY', 'TTTTTTTTTTT']
const UFO = ['......SSS......', '.....SCCCS.....', '....SCCCCCS....', '.VVVVVVVVVVVVV.', 'VMVVYVVMVVYVVMV', '..VVVVVVVVVVV..']
const CURSOR = ['W....', 'WW...', 'WWW..', 'WWWW.', 'WWWWW', 'WWW..', 'W.WW.', '...W.']
const PIECES = [
  { ink: [40, 240, 255], at: [[0, 3], [1, 3], [2, 3], [3, 3]] },
  { ink: [255, 225, 60], at: [[4, 3], [5, 3], [4, 2], [5, 2]] },
  { ink: [80, 140, 255], at: [[0, 2], [1, 2], [2, 2], [0, 1]] },
  { ink: [255, 60, 200], at: [[3, 2], [3, 1], [4, 1], [5, 1]] },
  { ink: [80, 255, 150], at: [[1, 1], [2, 1], [0, 0], [1, 0]] },
  { ink: [170, 90, 255], at: [[2, 0], [3, 0], [4, 0], [5, 0]] },
]
const FACE = { eyes: 'front', isMouthOpen: false, feet: 'stand' }
const pose = (o = {}) => ({ art: clawdArt({ ...FACE, ...o }), hop: o.hop ?? 0, dx: o.dx ?? 0, tone: o.tone ?? (c => c), isRed: false })

/** 中心からのドットで描く筆。ink が金色への塗り替えを受け持つ */
function brush(canvas, p, ink) {
  const dot = (x, y, c) => canvas.pixel(p.x + Math.round(x), p.y * 2 + Math.round(y), ink(c))
  const art = (lines, x, y, tone = c => c) => lines.forEach((line, j) => [...line].forEach((ch, i) => PAL[ch] && dot(x + i, y + j, tone(PAL[ch]))))
  const ring = (x, y, r, c, n = Math.ceil(r * 7)) => {
    for (let i = 0; i < n; i += 1) canvas.dot(p.x + x + Math.cos((i / n) * Math.PI * 2) * r, p.y + (y + Math.sin((i / n) * Math.PI * 2) * r) / 2, ink(c))
  }
  const star = (x, y, c, big = true) => {
    dot(x, y, PAL.W)
    if (big) for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) dot(x + a, y + b, c)
  }
  return { dot, art, ring, star, top: -p.y * 2 }
}
const ease = t => 1 - (1 - clamp(t, 0, 1)) ** 3

// ---- 新しいアクション。len は 1 周の秒数、end は実行が終わってからの秒数 ----
const FIGHT_S = 3.6
const ACTS = {
  test: {
    key: '1', name: 'テスト・検査 = 虫の敵と戦う', level: 'medium', len: FIGHT_S + 1.6,
    note: (t, o) => (t < FIGHT_S ? '実行中（終わるまで続ける）' : o.isFailing ? '落ちた → 今ある黒焦げ' : '通った → 虫が爆発'),
    story: (t, o) => (o.isFailing && t >= FIGHT_S + 0.2 ? { kind: 'fail', t: t - FIGHT_S - 0.2, left: 1.3 - (t - FIGHT_S - 0.2) } : null),
    pose: t => {
      if (t >= FIGHT_S) return pose({ eyes: t < FIGHT_S + 0.5 ? 'right' : 'front', hop: Math.round(2 * Math.abs(Math.sin((t - FIGHT_S) * 5))) })
      const enemy = t % 1.2 // 敵の弾が足元を通る間、跳んでよける
      return pose({ eyes: 'right', hop: enemy > 0.28 && enemy < 0.98 ? 2 : 0, dx: t % 0.6 < 0.1 ? -1 : 0 })
    },
    draw: (b, t, o) => {
      const bob = Math.round(Math.sin(t * 3))
      const bx = 17
      if (t < FIGHT_S) {
        const hit = t > 0.6 && t % 0.6 < 0.12
        b.art(BUG[Math.floor(t * 4) % 2], bx + (hit ? 1 : 0), -5 + bob, c => (hit ? mix(c, PAL.W, 0.6) : c))
        const s = (t % 0.6) / 0.5
        if (s < 1) for (let i = 0; i < 3; i += 1) b.dot(8 + s * 9 + i, -1, i === 2 ? PAL.W : PAL.C)
        const e = (t % 1.2) / 1.1
        if (e < 1) for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) b.dot(bx - 2 - e * 26 + x, 2 + y, x ? PAL.O : PAL.R)
        return
      }
      const a = t - FIGHT_S
      if (o.isFailing) {
        b.art(BUG[Math.floor(t * 6) % 2], bx, -5 + bob)
        if (a < 0.25) for (let x = 7; x < bx; x += 1) for (const y of [-2, -1, 0]) b.dot(x, y, y === -1 ? PAL.W : PAL.R)
        return
      }
      if (a < 0.2) return b.art(BUG[0], bx + (Math.floor(a * 20) % 2), -5, c => mix(c, PAL.W, 0.7))
      const r = (a - 0.2) * 20
      BUG[0].forEach((line, j) => [...line].forEach((ch, i) => {
        if (!PAL[ch] || hash(i, j) < (a - 0.2) * 0.9) return
        const k = 1 + (a - 0.2) * 3.4
        b.dot(bx + 5 + (i - 5) * k, -1 + (j - 4) * k * 0.8 + (a - 0.2) ** 2 * 9, a < 0.6 ? mix(PAL.Y, PAL[ch], a) : PAL[ch])
      }))
      for (let k = 0; k < 14; k += 1) {
        const v = 14 + hash(k, 6) * 16
        const far = v * (1 - Math.exp(-2.4 * (a - 0.2)))
        if (a < 0.8 + hash(k, 7) * 0.5) b.star(bx + 5 + Math.cos(k * 0.449) * far, -1 + Math.sin(k * 0.449) * far * 0.8, [PAL.Y, PAL.O, PAL.G][k % 3], a < 0.7)
      }
      if (a < 0.9) for (const lag of [0, 1, 2.5, 4]) if (r > lag) b.ring(bx + 5, -1, r - lag, mix(PAL.Y, PAL.R, a))
    },
  },
  commit: {
    key: '2', name: 'git commit = 宝箱に詰める', level: 'large', len: 2, bursts: 4, at: 0.95,
    note: t => (t < 0.95 ? '光を詰める' : 'ふたを閉める'),
    pose: t => pose({ eyes: t < 1.3 ? 'right' : 'front', hop: t >= 0.95 && t < 1.25 ? 2 : 0 }),
    draw: (b, t, o) => {
      const x = 11
      const isShut = t >= 0.95
      if (!isShut) {
        for (let k = 0; k < 7; k += 1) {
          const u = (t - k * 0.09) / 0.4
          if (u < 0 || u > 1) continue
          const from = [x + 5 + (hash(k, 3) - 0.5) * 34, Math.max(b.top, -14)]
          b.star(from[0] + (x + 5 - from[0]) * u, from[1] + (-3 - from[1]) * u * u, [PAL.C, PAL.M, PAL.Y][k % 3], u < 0.75)
        }
        if (t > 0.35) for (let i = 1; i < 10; i += 1) for (const y of [-3, -2]) b.dot(x + i, y, mix(PAL.Y, PAL.W, 0.5 + 0.5 * Math.sin(t * 9 + i + y)))
      }
      if (isShut) {
        const a = t - 0.95
        for (let k = 0; k < 6; k += 1) {
          const g = (a * 1.6 + hash(k, 8)) % 1
          if (a < 0.9) b.star(x + 5 + Math.cos(k * 1.05) * (8 + g * 4), -1 - Math.abs(Math.sin(k * 1.05)) * (6 + g * 4), PAL.Y, g > 0.3 && g < 0.7)
        }
        if (o.isGold) for (let k = 0; k < 12; k += 1) {
          const v = a - hash(k, 2) * 0.2
          if (v > 0) b.dot(x + 5 + (hash(k, 5) - 0.5) * 34 * v, -4 - 22 * v + 30 * v * v, k % 2 ? PAL.W : PAL.Y)
        }
      }
      b.art(isShut ? CHEST_SHUT : CHEST_OPEN, x, (isShut ? -4 : -7) + (t >= 0.95 && t < 1.05 ? 1 : 0))
    },
  },
  push: {
    key: '3', name: 'git push = UFO が宝箱を運ぶ', level: 'large', len: 2.8, bursts: 4, at: 1.7,
    note: t => (t < 0.6 ? 'UFO が来る' : t < 1.5 ? '宝箱を吸い上げる' : '飛び去る'),
    pose: t => pose({ eyes: t < 2 ? 'right' : 'front', hop: t >= 1.7 && t < 2.3 ? Math.round(2 * Math.abs(Math.sin((t - 1.7) * 10))) : 0 }),
    draw: (b, t, o) => {
      const x = 11
      const high = Math.max(b.top, -15)
      const come = ease(t / 0.6)
      const go = clamp((t - 1.5) / 0.7, 0, 1) ** 2
      const ux = x - 2 + (1 - come) * 26 + go * 30
      const uy = high - (1 - come) * 6 - go * 16
      const lift = clamp((t - 0.7) / 0.75, 0, 1)
      b.art(UFO, ux, uy, c => (!o.isGold ? c : c === PAL.C ? [60, 40, 20] : c === PAL.M ? PAL.W : c)) // 金のときは窓を暗くして、円盤と分かるようにする
      if (lift < 1) b.art(CHEST_SHUT.slice(1), x, -3 + (high + 5 - -3) * lift * lift, c => mix(c, PAL.C, lift * 0.45))
      if (t >= 0.6 && t < 1.5) {
        for (let y = uy + 6; y < 4; y += 1) {
          const half = 3 + ((y - uy - 6) / Math.max(1, -uy - 2)) * 5
          for (let dx = -Math.round(half); dx <= half; dx += 1) {
            const isEdge = Math.abs(dx) >= half - 1
            const isBand = (Math.round(y + t * 14) % 4) === 0
            if (isEdge || isBand) b.dot(x + 5 + dx, y, isEdge ? PAL.c : dim(PAL.C, 0.8))
          }
        }
      }
      if (go > 0 && go < 1) for (let i = 0; i < 14; i += 1) b.dot(ux - 2 - i, uy + 3 + Math.round(i * 0.5), dim(mix(PAL.C, PAL.V, i / 14), 1 - i / 16))
    },
  },
  build: {
    key: '4', name: 'インストール・ビルド = ブロックを積む', level: 'medium', len: 7.2,
    note: () => '実行中（終わるまで続ける）',
    pose: t => {
      const u = t % 3.6
      return pose({ eyes: 'right', hop: u >= 3 ? (Math.floor(u * 6) % 2) * 2 : 0, feet: Math.floor(t * 3) % 2 ? 'left' : 'right' })
    },
    draw: (b, t) => {
      const u = t % 3.6
      const [x, y] = [10, -4]
      const cell = (c, r, ink, glow = 0) => {
        for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) b.dot(x + c * 2 + i, y + r * 2 + j, mix(i + j === 0 ? mix(ink, PAL.W, 0.45) : i + j === 2 ? dim(ink, 0.6) : ink, PAL.W, glow))
      }
      PIECES.forEach((piece, k) => {
        const s = (u - k * 0.45) / 0.36
        if (s < 0) return
        const drop = Math.round((1 - Math.min(1, s)) * (4 + Math.min(8, -b.top / 2)))
        const glow = u >= 2.8 ? clamp((u - 2.8) / 0.25, 0, 1) * 0.8 : 0
        for (const [c, r] of piece.at) {
          if (u >= 3.05 && Math.abs(c - 2.5) < (u - 3.05) * 9) continue // まん中から消える
          cell(c, r - drop, piece.ink, glow)
        }
      })
      for (let j = -4; j < 8; j += 1) for (const e of [-2, 13]) if (y + j >= -8) b.dot(x + e, y + j, PAL.s)
      for (let i = -2; i <= 13; i += 1) b.dot(x + i, y + 8, PAL.s)
    },
  },
  browser: {
    key: '5', name: 'ブラウザ操作 = カーソルでクリック', level: 'small', len: 1.4,
    note: () => '1 回 1 秒',
    pose: t => pose({ eyes: t < 1 ? 'right' : 'front' }),
    draw: (b, t) => {
      if (t > 1.05) return
      const [x, y, w, h] = [10, -7, 21, 11]
      const isOn = t >= 0.55
      const u = ease(t / 0.45)
      const cx = x + 12 + (1 - u) * 9
      const cy = y + 6 + (1 - u) * 5 + (t >= 0.5 && t < 0.62 ? 1 : 0)
      b.art(CURSOR, cx, cy)
      if (isOn) b.ring(x + 12, y + 6, 2 + (t - 0.55) * 22, PAL.Y)
      for (let i = 0; i < w; i += 1) for (let j = 0; j < h; j += 1) {
        const isFrame = i === 0 || i === w - 1 || j === h - 1
        if (j < 2) b.dot(x + i, y + j, j === 0 && i >= 1 && i <= 5 && i % 2 === 1 ? [PAL.R, PAL.Y, PAL.G][(i - 1) / 2] : PAL.s)
        else if (isFrame) b.dot(x + i, y + j, PAL.s)
        else if (i >= 7 && i <= 14 && j >= 5 && j <= 7) b.dot(x + i, y + j, isOn ? PAL.G : PAL.c)
        else if (j === 3 && i >= 3 && i <= 17) b.dot(x + i, y + j, [70, 74, 110])
        else b.dot(x + i, y + j, PAL.K)
      }
    },
  },
  ask: {
    key: '6', name: 'あなたへの質問 = スポットライト', level: 'small', len: 6,
    note: () => '質問が出ている間ずっと',
    pose: t => pose({ eyes: t % 2.6 > 2.42 ? 'shut' : 'front', tone: c => mix(c, PAL.Y, 0.12) }),
    draw: (b, t, o, canvas, p, ink) => {
      for (let k = 0; k < 4; k += 1) b.dot([-9, 9, -8, 8][k], [-5, -2, 0, -7][k] + Math.round(Math.sin(t * 0.8 + k * 2) * 2), [255, 238, 153])
      // 明るさは文字の濃さだけで変える。色を暗くすると 16 段の丸め（hexOf）で赤や緑に濁る
      const lit = [255, 221, 68]
      const floor = p.y + 2
      for (let y = 0; y <= Math.min(floor, canvas.rows - 1); y += 1) {
        const half = Math.round(3 + (y / Math.max(1, floor)) * 9)
        for (let x = -half; x <= half; x += 1) {
          const isEdge = half - Math.abs(x) < 2
          canvas.put(p.x + x, y, y === floor ? '▓' : isEdge ? '░' : '▒', ink(y === floor ? lit : [187, 153, 51]))
          for (const j of [0, 1]) canvas.pixel(p.x + x, y * 2 + j, ink(isEdge ? [51, 51, 34] : [102, 85, 34])) // 体が半分だけ使うマスの、空いた側
        }
      }
    },
  },
  plan: {
    key: '7', name: 'タスクの作成 = 光の種を植える', level: 'small', len: 4,
    note: t => `${Math.min(4, Math.floor(t / 0.7) + 1)} 件目`,
    pose: t => {
      const u = t % 0.7
      return pose({ eyes: t < 2.8 ? 'right' : 'front', hop: t < 2.8 && u >= 0.25 && u < 0.4 ? 1 : 0 })
    },
    draw: (b, t) => {
      for (let k = 0; k < 4; k += 1) {
        const a = t - k * 0.7
        if (a < 0 || a > 1.5) continue
        const x = 10 + k * 6
        if (a < 0.25) b.star(x, -8 + (a / 0.25) * 10, PAL.Y)
        else {
          const grow = Math.min(4, Math.round((a - 0.25) * 16))
          const fade = clamp((1.5 - a) / 0.4, 0, 1)
          for (let j = 0; j < grow; j += 1) b.dot(x, 3 - j, dim(PAL.G, fade))
          if (grow >= 2) b.dot(x - 1, 2, dim(PAL.g, fade))
          if (grow >= 3) for (const d of [-2, -1, 1, 2]) b.dot(x + d, d % 2 ? 0 : -1, dim(PAL.G, fade))
          if (grow >= 4 && a < 1.2) b.star(x, -3, PAL.Y)
          for (let i = -2; i <= 2; i += 1) b.dot(x + i, 4, dim(PAL.v, fade))
        }
      }
    },
  },
}
// 今ある大のアクション。豪華版だけを見るために、本物の drawHero を呼ぶ
const NOW = { turn: ['8', 'ターンの終了（今ある）', 1.6, 7], task: ['9', 'タスクの完了（今ある）', 1.2, 4], done: ['0', 'サブエージェントの完了（今ある）', 1.2, 4], spawn: ['-', 'エージェントの呼び出し（今ある）', 1.5, 4] }
for (const [kind, [key, name, len, bursts]] of Object.entries(NOW)) {
  ACTS[kind] = { key, name, level: 'large', len: len + 0.8, bursts, at: 0, note: () => '', story: t => (t < len ? { kind, t } : { kind: 'work' }) }
}
const KINDS = Object.keys(ACTS)

// ---- 1 コマ ----
function paint(kind, t, o) {
  const act = ACTS[kind]
  const rows = o.isBand ? 6 : 30
  const canvas = new Canvas(o.columns, rows)
  const p = { x: Math.floor(o.columns / 2) - 6, y: o.isBand ? 3 : 15 }
  const isRare = o.isGold && act.level === 'large'
  const ink = isRare ? gold : c => c
  const road = Array.from({ length: 25 }, (_, i) => ({ x: p.x + i, y: p.y - (i * p.y) / 26 }))
  const story = act.story?.(t, o) ?? null
  const look = story === null ? act.pose(t, o) : poseOf(story, 1, 'stand')
  const isFail = story?.kind === 'fail'
  drawSprite(canvas, 'main', p.x, p.y, { frame: 0, art: look.art, dx: look.dx, hop: look.hop, tone: look.isRed ? c => mix(c, INK.red, 0.75) : look.tone, white: 0, gathered: 1, jolt: look.isRed ? Math.floor(t / 0.34) : null })
  if (story !== null) drawHero(canvas, story, p, road, ink)
  act.draw?.(brush(canvas, p, ink), t, { ...o, isGold: isRare, isFailing: o.isFailing && kind === 'test' }, canvas, p, ink)
  if (!isFail) canvas.flush()
  if (act.bursts) {
    // 豪華版は、同じ数のまま大きく、粒を多くして金にする（開く間隔は変えない。R181）
    for (const b of launch([], KINDS.indexOf(kind) + 3, act.bursts, act.at * 1000)) {
      drawBurst(isRare ? { ...b, reach: 1 } : b, t * 1000, {
        columns: o.columns, rows, radius: Math.min(22, rows * 0.7) * (isRare ? 1.5 : 1), grains: isRare ? 130 : 72,
        dot: (x, y, c) => canvas.dot(x, y, ink(c)), head: (x, y, ch, c) => canvas.put(x, y, ch, ink(c), undefined, true),
      })
    }
    canvas.flush()
  }
  const inks = gridInks(t * 1000)
  for (let y = 0; y < rows; y += 1) for (let x = 0; x < o.columns; x += 1) {
    const cell = gridAt(x, y, t * 1000)
    if (cell !== null) canvas.put(x, y, cell.ch, inks[cell.step])
  }
  return canvas.toRows(0)
}

// ---- 画像にする（自分で見るため） ----
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
const [CW, CH] = [6, 12]
function rasterize(frames, columns, perRow) {
  const rows = frames[0].length
  const [fw, fh] = [columns * CW + 6, rows * CH + 6]
  const W = fw * perRow, H = fh * Math.ceil(frames.length / perRow)
  const px = Buffer.alloc(W * H * 3, 70)
  frames.forEach((lines, n) => {
    const [ox, oy] = [(n % perRow) * fw, Math.floor(n / perRow) * fh]
    lines.forEach((runs, y) => {
      let x = 0
      for (const r of runs) for (const ch of r.text) {
        const fg = r.color ? rgb(r.color) : rgb(NIGHT), bg = r.bg ? rgb(r.bg) : rgb(NIGHT)
        const code = ch.codePointAt(0)
        for (let j = 0; j < CH; j += 1) for (let i = 0; i < CW; i += 1) {
          let c = bg
          if (ch === '▀') c = j < CH / 2 ? fg : bg
          else if (ch === '▄') c = j >= CH / 2 ? fg : bg
          else if (ch === '█') c = fg
          else if ('░▒▓'.includes(ch)) c = mix(bg, fg, { '░': 0.25, '▒': 0.5, '▓': 0.75 }[ch])
          else if (code >= 0x2800 && code < 0x2900) {
            const bit = [[0x01, 0x02, 0x04, 0x40], [0x08, 0x10, 0x20, 0x80]][Math.floor(i / 3)][Math.floor(j / 3)]
            c = (code - 0x2800) & bit && i % 3 < 2 && j % 3 < 2 ? fg : bg
          } else if (ch !== ' ') c = Math.abs(i - 2.5) < 1.6 && Math.abs(j - 5.5) < 1.6 ? fg : bg
          const at = ((oy + y * CH + j) * W + ox + x * CW + i) * 3
          px[at] = c[0]; px[at + 1] = c[1]; px[at + 2] = c[2]
        }
        x += 1
      }
    })
  })
  const raw = Buffer.alloc(H * (W * 3 + 1))
  for (let y = 0; y < H; y += 1) px.copy(raw, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3)
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    let crc = 0xffffffff
    for (const v of body) crc = table[(crc ^ v) & 255] ^ (crc >>> 8)
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

if (process.argv[2] === '--png') {
  const dir = process.argv[3]
  const o = { columns: 76, isGold: process.argv.includes('gold'), isBand: process.argv.includes('band'), isFailing: process.argv.includes('fail') }
  for (const kind of KINDS) {
    const frames = Array.from({ length: 6 }, (_, i) => paint(kind, ((i + 0.5) / 6) * ACTS[kind].len, o))
    writeFileSync(`${dir}/${kind}${o.isGold ? '-gold' : ''}${o.isBand ? '-band' : ''}.png`, rasterize(frames, o.columns, 3))
  }
  process.exit(0)
}

// ---- 端末で動かす ----
const out = process.stdout
const S = { kind: 'test', isGold: false, isBand: false, isFailing: false, isAuto: true, from: Date.now() }
const go = (kind, over = {}) => Object.assign(S, { kind, from: Date.now(), ...over })
const [, , NR, NG, NB] = [0, 0, ...rgb(NIGHT)]
const BG = `\x1b[48;2;${NR};${NG};${NB}m`
function frame() {
  const act = ACTS[S.kind]
  let t = (Date.now() - S.from) / 1000
  if (t >= act.len + 0.5) {
    if (S.isAuto) go(KINDS[(KINDS.indexOf(S.kind) + 1) % KINDS.length])
    else S.from = Date.now()
    t = 0
  }
  t = Math.min(t, act.len - 0.001)
  const o = { ...S, columns: Math.max(60, Math.min(110, out.columns || 90)) }
  const lines = paint(S.kind, t, o).map(runs => BG + runs.map(r => {
    const bg = r.bg ? `\x1b[48;2;${rgb(r.bg).join(';')}m` : BG
    return `${bg}${r.color ? `\x1b[38;2;${rgb(r.color).join(';')}m` : ''}${r.isBold ? '\x1b[1m' : ''}${r.text}\x1b[22m`
  }).join('') + '\x1b[0m\x1b[K')
  const isRare = S.isGold && act.level === 'large'
  const info = [
    '',
    ` \x1b[1m[${act.key}] ${act.name}\x1b[0m  強さ: ${{ small: '小', medium: '中', large: '大' }[act.level]}  ${act.note(t, S)}${isRare ? '  \x1b[33m★ 豪華版\x1b[0m' : S.isGold ? '  （大ではないので豪華版は無い）' : ''}`,
    '',
    ' 1 テスト  2 commit  3 push  4 ビルド  5 ブラウザ  6 質問  7 タスク作成',
    ' 8 ターン終了  9 タスク完了  0 エージェント完了  - エージェント呼び出し（今ある演出。g で豪華版と比べる）',
    ` g 豪華版 [${S.isGold ? 'オン' : 'オフ'}]  f テストを落とす [${S.isFailing ? 'オン' : 'オフ'}]  b 低い帯の高さ [${S.isBand ? 'オン' : 'オフ'}]  a 自動で順に [${S.isAuto ? 'オン' : 'オフ'}]  space もう一度  q 終わる`,
  ]
  out.write(`\x1b[?2026h\x1b[H${[...lines, ...info].map(l => `${l}\x1b[K`).join('\n')}\x1b[J\x1b[?2026l`)
}
const quit = () => { out.write('\x1b[0m\x1b[?25h\x1b[?1049l'); process.exit(0) }
if (!process.stdin.isTTY) { console.error('端末で実行してください'); process.exit(1) }
out.write('\x1b[?1049h\x1b[?25l')
process.stdin.setRawMode(true)
process.stdin.on('data', d => {
  const k = d.toString()
  if (k === 'q' || k === '\x03') quit()
  const kind = KINDS.find(x => ACTS[x].key === k)
  if (kind) go(kind, { isAuto: false })
  if (k === 'g') go(S.kind, { isGold: !S.isGold })
  if (k === 'b') go(S.kind, { isBand: !S.isBand })
  if (k === 'f') go('test', { isFailing: !S.isFailing, isAuto: false })
  if (k === 'a') go(S.kind, { isAuto: !S.isAuto })
  if (k === ' ') go(S.kind)
})
process.on('SIGINT', quit)
setInterval(frame, 50)
