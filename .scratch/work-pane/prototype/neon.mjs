// PROTOTYPE（使い捨て）: work-pane を派手にしたときの見た目を比べる試作。Claude Code には読み込まれない。
// 架空の画面（左に会話、右に work-pane）に、A 放射グラフ・B シューティング・C ネオン回路 の 3 案を出す。
//   node .scratch/work-pane/prototype/neon.mjs [A|B|C]
//   ← → 案の切り替え / 1 小 2 中 3 大 4 失敗 を手で出す / space 台本を最初から / q 終わる
// グリッドと花火は、本物の Underlay と同じく「文字が無く、左右の隣も空いているマス」にだけ描く。

const out = process.stdout
const W = Math.max(120, out.columns || 170)
const H = Math.max(36, out.rows || 46)
const FPS = 25
const VARIANTS = { A: '放射グラフ', B: 'シューティング', C: 'ネオン回路' }
let variant = (process.argv[2] || 'A').toUpperCase()
if (!(variant in VARIANTS)) variant = 'A'

// ---- 色 ----
const hsv = (h, s = 1, v = 1) => {
  h = ((h % 1) + 1) % 1
  const i = Math.floor(h * 6), f = h * 6 - i
  const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s)
  const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6]
  return [r * 255, g * 255, b * 255]
}
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t)
const dim = (c, k) => c.map(x => x * k)
const BG = [13, 10, 28]
const C = {
  text: [205, 208, 225], sub: [120, 122, 150], cyan: [40, 240, 255], pink: [255, 45, 170], yellow: [255, 225, 60],
  orange: [255, 130, 30], green: [70, 255, 140], red: [255, 40, 60], violet: [165, 90, 255], white: [255, 255, 255],
}
const clamp = (n, a, b) => Math.max(a, Math.min(b, n))

// ---- 文字の幅と画面 ----
const wide = ch => /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch)
const widthOf = s => [...s].reduce((n, c) => n + (wide(c) ? 2 : 1), 0)
let scr
const cell = () => ({ ch: ' ', fg: null, bg: null, b: false, ui: false })
const inside = (x, y) => x >= 0 && x < W && y >= 0 && y < H
function put(x, y, s, fg, o = {}) {
  for (const ch of s) {
    const n = wide(ch) ? 2 : 1
    if (inside(x, y) && inside(x + n - 1, y) && x >= (o.x0 ?? 0) && x + n - 1 <= (o.x1 ?? W - 1)) {
      scr[y][x] = { ch, fg: typeof fg === 'function' ? fg(x, y) : fg, bg: o.bg ?? null, b: !!o.b, ui: ch !== ' ' || !!o.bg }
      if (n === 2) scr[y][x + 1] = { ch: '', fg: null, bg: o.bg ?? null, b: false, ui: true }
    }
    x += n
  }
  return x
}
const rainbow = (t, k = 0.012, speed = 0.18) => (x, y) => hsv(x * k + y * 0.03 - t * speed, 0.85, 1)
function flush() {
  let s = '\x1b[?2026h\x1b[H'
  for (let y = 0; y < H; y++) {
    let last = ''
    for (let x = 0; x < W; x++) {
      const c = scr[y][x]
      if (c.ch === '') continue
      const f = (c.fg || C.text).map(v => clamp(Math.round(v), 0, 255)), b = (c.bg || BG).map(v => clamp(Math.round(v), 0, 255))
      const sty = `\x1b[0${c.b ? ';1' : ''};38;2;${f.join(';')};48;2;${b.join(';')}m`
      if (sty !== last) (s += sty), (last = sty)
      s += c.ch
    }
    if (y < H - 1) s += '\r\n'
  }
  out.write(s + '\x1b[0m\x1b[?2026l')
}

// ---- 点字の層（1 マスを横 2・縦 4 の点に分ける） ----
const BIT = [[1, 2, 4, 64], [8, 16, 32, 128]]
class Dots {
  constructor() { this.m = new Map() }
  set(px, py, color) { // px は 2 倍、py は 4 倍の座標
    const x = Math.floor(px / 2), y = Math.floor(py / 4)
    if (!inside(x, y)) return
    const k = y * W + x, c = this.m.get(k) || { bits: 0, color }
    c.bits |= BIT[Math.floor(px) - x * 2][Math.floor(py) - y * 4]
    c.color = color
    this.m.set(k, c)
  }
  line(x0, y0, x1, y1, color, step = 1) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0) * 2, Math.abs(y1 - y0) * 4)))
    for (let i = 0; i <= n; i += step) this.set((x0 + ((x1 - x0) * i) / n) * 2 + 1, (y0 + ((y1 - y0) * i) / n) * 4 + 2, typeof color === 'function' ? color(i / n) : color)
  }
  ring(cx, cy, r, color) {
    const n = Math.max(12, Math.ceil(r * 7))
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; this.set((cx + Math.cos(a) * r) * 2 + 1, (cy + Math.sin(a) * r * 0.5) * 4 + 2, color) }
  }
  draw(clip, isUnder) {
    for (const [k, c] of this.m) {
      const x = k % W, y = Math.floor(k / W)
      if (clip && (x < clip.x || x >= clip.x + clip.w || y < clip.y || y >= clip.y + clip.h)) continue
      if (isUnder ? !free(x, y) || scr[y][x].hot : scr[y][x].ui) continue
      scr[y][x] = { ch: String.fromCharCode(0x2800 + c.bits), fg: c.color, bg: null, b: false, ui: !isUnder }
    }
  }
}
const free = (x, y) => inside(x, y) && !scr[y][x].ui && !(x > 0 && scr[y][x - 1].ui) && !(x < W - 1 && scr[y][x + 1].ui)

// ---- ドット絵（1 文字 = 1 ドット。上下 2 ドットで 1 マス） ----
const PAL = { Y: [255, 214, 50], O: [255, 140, 20], R: [255, 50, 90], C: [40, 240, 255], M: [255, 60, 200], V: [170, 90, 255], W: [255, 255, 255], G: [80, 255, 150], K: [25, 18, 50] }
const SPRITES = {
  main: [
    ['.W....W....W.', '.Y...YYY...Y.', 'YYY.YYYYY.YYY', 'YYYYYYYYYYYYY', 'YRRYYCCCYYRRY', 'YYYYYYYYYYYYY', '.OOOOOOOOOOO.', '..OOOOOOOOO..'],
    ['.C....R....C.', '.Y...YYY...Y.', 'YYY.YYYYY.YYY', 'YYYYYYYYYYYYY', 'YCCYYRRRYYCCY', 'YYYYYYYYYYYYY', '.OOOOOOOOOOO.', '..OOOOOOOOO..'],
  ],
  agent: [
    ['..M.....M..', '...M...M...', '..MMMMMMM..', '.MMWMMMWMM.', 'MMMMMMMMMMM', 'M.VVVVVVV.M', 'M.V.....V.M', '...VV.VV...'],
    ['..M.....M..', 'M..M...M..M', 'M.MMMMMMM.M', 'MMMWMMMWMMM', 'MMMMMMMMMMM', '.VVVVVVVVV.', '..V.....V..', '.V.......V.'],
  ],
  session: [
    ['....WWW....', '...CWWWC...', '..CCCCCCC..', 'GGGGGGGGGGG', 'GYGGRGGYGGR', '.GGGGGGGGG.', '...C.C.C...', '..C..C..C..'],
    ['....WWW....', '...CWWWC...', '..CCCCCCC..', 'GGGGGGGGGGG', 'GRGGYGGRGGY', '.GGGGGGGGG.', '....C.C....', '...C.C.C...'],
  ],
}
const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s) }
function sprite(node, cx, cy, t, clip) {
  const frames = SPRITES[node.kind], age = t - node.born
  const isOn = node.isBusy && node.done === null
  const f = frames[isOn ? Math.floor(t / 0.36) % 2 : 0]
  const w = f[0].length, h = f.length
  const hop = Math.round(3.4 * Math.exp(-3.2 * (t - node.hit)) * Math.abs(Math.sin(9 * (t - node.hit)))) // 弾んで収まる
  const x0 = Math.round(cx - w / 2), y0 = Math.round(cy * 2 - h / 2) - hop
  const cut = Math.floor((t - node.fail) / 0.34) // 失敗のずれは 1 秒 3 回まで
  const px = new Map()
  f.forEach((row, j) => [...row].forEach((ch, i) => {
    if (ch === '.' || hash(i + 3, j + 7) > age / 0.55) return // 現れるときは点がばらばらに集まる
    let c = PAL[ch]
    if (node.done !== null) c = mix(dim([150, 140, 190], 0.55), c, 0.18)
    else if (!isOn) c = dim(c, 0.72)
    else c = mix(c, C.white, 0.75 * Math.exp(-4 * (t - node.hit)))
    let dx = 0
    if (t - node.fail < 1.3) { c = mix(c, C.red, 0.75); dx = Math.round((hash(j, cut) - 0.5) * 5) }
    px.set(`${x0 + i + dx},${y0 + j}`, c)
  }))
  const seen = new Set()
  for (const k of px.keys()) {
    const [x, y] = k.split(',').map(Number), r = Math.floor(y / 2), id = `${x},${r}`
    if (seen.has(id) || !inside(x, r) || x < clip.x || x >= clip.x + clip.w || r < clip.y || r >= clip.y + clip.h) continue
    seen.add(id)
    const a = px.get(`${x},${r * 2}`), b = px.get(`${x},${r * 2 + 1}`)
    scr[r][x] = a && b ? { ch: '▀', fg: a, bg: b, b: false, ui: true } : { ch: a ? '▀' : '▄', fg: a || b, bg: null, b: false, ui: true }
  }
  return { w, rows: Math.ceil(h / 2) }
}

// ---- 場面（架空の作業） ----
const NODES = () => ({
  main: { kind: 'main', tag: 'main', label: '', isBusy: false, born: -9, hit: -9, fail: -9, done: null },
  E1: { kind: 'agent', tag: 'E1', label: '', isBusy: true, born: 1e9, hit: -9, fail: -9, done: null },
  E2: { kind: 'agent', tag: 'E2', label: '', isBusy: true, born: 1e9, hit: -9, fail: -9, done: null },
  S1: { kind: 'session', tag: 'S1', label: '稼働中', isBusy: true, born: -9, hit: -9, fail: -9, done: null },
})
const FILES = [
  { id: 'design.md', by: 'main' }, { id: 'api.ts', by: 'main' }, { id: 'db.ts', by: 'S1' }, { id: 'schema.sql', by: 'S1' },
  { id: 'api.test.ts', by: 'E1' }, { id: 'ui.tsx', by: 'E1' }, { id: 'routes.ts', by: 'E2' }, { id: 'README.md', by: 'E2' },
]
const SCRIPT = [
  [0.8, 'send'], [2.0, 'read', 'main', 'design.md'], [2.9, 'read', 'S1', 'db.ts'], [3.8, 'spawn', 'E1'], [5.6, 'read', 'E1', 'api.test.ts'],
  [6.4, 'write', 'main', 'api.ts'], [7.4, 'write', 'S1', 'schema.sql'], [8.2, 'spawn', 'E2'], [9.8, 'read', 'E2', 'routes.ts'], [10.5, 'write', 'E1', 'ui.tsx'],
  [11.4, 'bash', 'main'], [12.6, 'fail', 'main'], [14.4, 'task'], [16.2, 'write', 'E2', 'README.md'], [17.2, 'done', 'E1'], [19.0, 'done', 'E2'], [20.6, 'turn'],
]
const LOOP = 24
let S
function reset(t) {
  S = { t0: t, at: 0, nodes: NODES(), files: {}, beams: [], sparks: [], rings: [], bursts: [], shake: -9, cost: 1.27, costShown: 1.27, done: 1, doneShown: 1 / 3, busy: false, now: '待機', level: '—', log: [] }
}
const rnd = (a, b) => a + Math.random() * (b - a)

/** 出来事を 1 つ起こす。小 → 弾みとビーム、中 → 火花と揺れ、大 → 花火、失敗 → 赤いノイズ */
function fire(kind, who = 'main', file) {
  const t = now, n = S.nodes[who]
  const LEVEL = { read: '小', write: '中', bash: '中', send: '中', spawn: '大', done: '大', task: '大', turn: '大', fail: '失敗' }[kind]
  const WORD = { read: `${who} が ${file} を読む`, write: `${who} が ${file} を書く`, bash: `${who} がコマンドを実行`, send: '依頼を送信', spawn: `エージェント ${who} を呼び出し`, done: `${who} が完了`, task: 'タスクが完了', turn: 'ターンが終了', fail: 'コマンドが失敗' }[kind]
  S.now = WORD; S.level = LEVEL
  if (kind === 'send') { S.busy = true; S.nodes.main.isBusy = true; S.nodes.main.label = '思考中' }
  if (kind === 'spawn') { n.born = t; n.label = '調査中'; S.nodes.main.label = '委任中'; S.beams.push({ t, from: 'main', to: who, kind: 'trunk' }) }
  if (kind === 'read' || kind === 'write') { S.files[file] ??= { born: t, kind }; Object.assign(S.files[file], { hit: t, kind }); n.label = kind === 'read' ? '確認中' : '編集中'; S.beams.push({ t, file, from: who, to: file, kind }) }
  if (kind === 'bash') n.label = '実行中'
  if (kind === 'done') { n.done = t; n.isBusy = false; n.label = '✓ 完了' }
  if (kind === 'task') { S.done = Math.min(3, S.done + 1) }
  if (kind === 'turn') { S.done = 3; S.busy = false; S.nodes.main.isBusy = false; S.nodes.main.label = '待機' }
  if (kind === 'fail') { n.fail = t; n.label = '失敗' }
  n.hit = t
  S.cost += LEVEL === '小' ? 0.03 : LEVEL === '中' ? 0.09 : 0.31
  S.rings.push({ t, who, color: LEVEL === '失敗' ? C.red : null, big: LEVEL === '大' })
  if (LEVEL !== '小') { S.shake = t; S.sparks.push({ t, who: kind === 'write' ? file : who, delay: kind === 'write' ? 0.45 : 0, seed: Math.random() * 1e3, n: LEVEL === '大' ? 46 : 26, red: LEVEL === '失敗' }) }
  if (LEVEL === '大') for (let i = 0; i < (kind === 'turn' ? 7 : 4); i++) S.bursts.push({ t: t + i * 0.22, x: rnd(0.06, 0.94) * W, y: rnd(0.12, 0.72) * H, hue: Math.random(), n: 120, r: rnd(15, 27), seed: Math.random() * 1e3 })
}

// ---- 3 案の置き場（グラフの枠の中の割合） ----
function layout(g, t) {
  const at = (u, v) => ({ x: g.x + u * (g.w - 1), y: g.y + v * (g.h - 1) })
  if (variant === 'A') return {
    main: at(0.5, 0.5), S1: at(0.24, 0.16), E1: at(0.76, 0.16), E2: at(0.76, 0.82),
    'design.md': { ...at(0.13, 0.55), side: 0 }, 'api.ts': { ...at(0.24, 0.86), side: 0 }, 'db.ts': { ...at(0.05, 0.02), side: 0 }, 'schema.sql': { ...at(0.06, 0.33), side: 0 },
    'api.test.ts': { ...at(0.95, 0.02), side: 0 }, 'ui.tsx': { ...at(0.96, 0.36), side: 0 }, 'routes.ts': { ...at(0.96, 0.62), side: 0 }, 'README.md': { ...at(0.95, 0.96), side: 0 },
  }
  if (variant === 'B') {
    const sway = S.busy ? Math.sin(t * 1.1) * 0.025 : 0
    const f = i => ({ ...at(0.08 + i * 0.118, i % 2 ? 0.58 : 0.46), side: 0 })
    const last = [...S.beams].reverse().find(b => b.from === 'main')
    const aim = last && last.kind !== 'trunk' ? f(FILES.findIndex(x => x.id === last.to)).x : last ? at({ E1: 0.5, E2: 0.82 }[last.to], 0).x : at(0.5, 0).x
    S.shipX = (S.shipX ?? aim) + (clamp(aim, g.x + 8, g.x + g.w - 9) - (S.shipX ?? aim)) * 0.14 // 狙う相手の下へ滑る
    return { main: { x: S.shipX, y: at(0, 0.87).y }, S1: at(0.18 + sway, 0.13), E1: at(0.5 + sway, 0.13), E2: at(0.82 + sway, 0.13), ...Object.fromEntries(FILES.map((x, i) => [x.id, f(i)])) }
  }
  const lane = i => Math.round(at(0, 0.09 + i * 0.263).y)
  const order = ['main', 'E1', 'E2', 'S1'], pos = {}
  order.forEach((k, i) => {
    pos[k] = { x: g.x + 9, y: lane(i) }
    FILES.filter(f => f.by === k).forEach((f, j) => (pos[f.id] = { x: Math.round(g.x + g.w * (0.42 + j * 0.31)), y: lane(i) + (j ? 1 : -1), side: 1 }))
  })
  return pos
}
/** 線の通り道（マス単位の点の列） */
function route(a, b) {
  const pts = []
  if (variant === 'C') {
    const seg = (x0, y0, x1, y1) => { const n = Math.max(1, Math.round(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)))); for (let i = 0; i <= n; i++) pts.push([x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]) }
    if (Math.abs(a.x - b.x) < 2) { const rail = a.x - 8; seg(a.x - 6, a.y, rail, a.y); seg(rail, a.y, rail, b.y); seg(rail, b.y, b.x - 7, b.y) }
    else { const m = a.x + 11; seg(a.x + 8, a.y, m, a.y); seg(m, a.y, m, b.y); seg(m, b.y, b.x - 1, b.y) }
    return pts
  }
  const n = Math.max(2, Math.round(Math.hypot(b.x - a.x, (b.y - a.y) * 2)))
  for (let i = 0; i <= n; i++) pts.push([a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n])
  return pts
}

// ---- 背景（余白にだけ出す） ----
let drift = 0
function backdrop(t) {
  const set = (x, y, ch, c) => { if (free(x, y) && scr[y][x].ch === ' ') scr[y][x] = { ch, fg: c, bg: null, b: false, ui: false } }
  if (variant === 'A') { // 斜めに流れる方眼と、横切る光の帯
    const ox = Math.floor(drift * 2) % 10, oy = Math.floor(drift) % 5
    for (let y = 0; y < H - 1; y++) for (let x = 0; x < W; x++) {
      const v = (x + ox) % 10 === 0, h = (y + oy) % 5 === 0
      if (!v && !h) continue
      const wave = Math.max(0, Math.sin(x * 0.045 + y * 0.09 - t * 0.9)) ** 6
      set(x, y, v && h ? '┼' : h ? '─' : '│', mix([34, 24, 74], hsv(0.55 + 0.35 * Math.sin(x * 0.01 + t * 0.2), 0.8, 0.85), wave * 0.6))
    }
  } else if (variant === 'B') { // 流れ落ちる星
    for (let i = 0; i < W * 1.6; i++) {
      const z = 0.3 + hash(i, 1) * 1.4, x = Math.floor(hash(i, 2) * W), y = Math.floor((hash(i, 3) * H + drift * z * 2.4) % (H - 1))
      set(x, y, z > 1.35 ? '┃' : z > 0.9 ? '╵' : '·', dim(hsv(0.5 + hash(i, 4) * 0.4, 0.6, 1), 0.18 + z * 0.24))
    }
  } else { // 奥へ続く床と地平線
    const hz = Math.floor(H * 0.5), cx = W * 0.5
    for (let y = hz; y < H - 1; y++) {
      const d = (y - hz + 0.6) / (H - hz)
      const row = q => Math.floor((2.2 * (H - hz)) / (q - hz + 0.6) + drift * 0.8)
      if (row(y) !== row(y + 1)) for (let x = 0; x < W; x++) set(x, y, '─', dim(mix(C.violet, C.pink, d), 0.2 + d * 0.45))
    }
    const f = new Dots()
    for (let k = -14; k <= 14; k++) f.line(cx + k * 7, hz, cx + k * 44, H - 2, u => dim(mix(C.violet, C.cyan, u), 0.12 + u * 0.4), 2)
    for (const k of f.m.keys()) if (scr[Math.floor(k / W)][k % W].ch !== ' ') f.m.delete(k)
    f.draw(null, true)
  }
}
function fireworks(t) {
  const d = new Dots(), heads = []
  S.bursts = S.bursts.filter(b => t - b.t < 1.9)
  for (const b of S.bursts) {
    const a = t - b.t
    if (a < 0) continue
    for (let i = 0; i < b.n; i++) {
      const ang = (i / b.n) * Math.PI * 2 + hash(i, b.seed), sp = 0.45 + 0.55 * hash(b.seed, i)
      for (let k = 0; k < 4; k++) { // 尾を引く
        const aa = a - k * 0.045
        if (aa < 0) continue
        const r = b.r * sp * (1 - Math.exp(-2.6 * aa))
        d.set((b.x + Math.cos(ang) * r * 1.9) * 2, (b.y + Math.sin(ang) * r * 0.95 + aa * aa * 2.4) * 4, dim(hsv(b.hue + sp * 0.25, 0.75, 1), clamp(1.35 - a / 1.6, 0, 1) * (1 - k * 0.15)))
      }
      if (i % 3 === 0) { // 先端の光
        const r = b.r * sp * (1 - Math.exp(-2.6 * a)), X = Math.round(b.x + Math.cos(ang) * r * 1.9), Y = Math.round(b.y + Math.sin(ang) * r * 0.95 + a * a * 2.4)
        heads.push([X, Y, a < 0.5 ? '✦' : a < 1.1 ? '*' : '·', mix(C.white, hsv(b.hue + sp * 0.25, 0.8, 1), clamp(a * 2.2, 0, 1)).map(v => v * clamp(1.5 - a / 1.4, 0, 1))])
      }
    }
  }
  for (const [x, y, ch, fg] of heads) if (free(x, y)) scr[y][x] = { ch, fg, bg: null, b: true, ui: false, hot: true }
  d.draw(null, true)
}

// ---- 左: 会話の見本 ----
function conversation(w, t) {
  const L = [
    ['> 注文 API を見直して、テストも足して', C.white], ['', 0], ['● 設計と今の実装を読み、直す場所を決めます。', C.text], ['', 0],
    ['● Read(docs/design.md)', C.text], ['  ⎿  Read 42 lines', C.sub], ['', 0], ['● Explore(注文まわりの呼び出し元を調べる)', C.text], ['  ⎿  Running…', C.sub], ['', 0],
    ['● Update(src/api.ts)', C.text], ['  ⎿  Added 12 lines, removed 3 lines', C.sub], ['', 0], ['● getOrders に件数の上限を付けました。', C.text], ['  呼び出し元の 2 か所は、次に合わせて直します。', C.text],
  ]
  L.forEach(([s, c], i) => s && put(2, 2 + i, s, c, { x1: w - 1 }))
  const y = H - 5
  put(0, y, '─'.repeat(w - 1), C.sub); put(0, y + 1, '> ', C.text); put(0, y + 2, '─'.repeat(w - 1), C.sub)
}

// ---- 右: work-pane ----
function pane(px, w, t) {
  const age = t - S.shake
  const dx = age < 0.2 ? [1, -1, 1, -1, 0][Math.floor(age / 0.04)] ?? 0 : 0 // 左右 1 桁、0.2 秒
  const x = px + dx, hgt = H - 2, rb = rainbow(t), o = { x0: px, x1: W - 1 }
  const edge = (cx, cy) => (S.busy ? rb(cx, cy) : dim(rb(cx, cy), 0.55))
  for (let y = 1; y < hgt; y++) { put(x, y, '┃', edge, o); put(x + w - 2, y, '┃', edge, o) }
  put(x, 0, '┏' + '━'.repeat(w - 3) + '┓', edge, o); put(x, hgt, '┗' + '━'.repeat(w - 3) + '┛', edge, o)
  put(x + 2, 0, ' 作業のいま ', rb, { ...o, b: true })
  // 費用: 値へ近づきながら桁が転がる
  S.costShown += (S.cost - S.costShown) * 0.09
  if (Math.abs(S.cost - S.costShown) < 0.004) S.costShown = S.cost
  const money = `$${S.costShown.toFixed(2)}`
  put(x + w - 4 - money.length - 2, 0, ` ${money} `, S.costShown === S.cost ? rb : (a, b) => hsv(a * 0.09 - t * 0.9, 0.7, 1), { ...o, b: true })
  // タスクの進捗バー
  S.doneShown += (S.done / 3 - S.doneShown) * 0.08
  const bw = w - 24, full = S.doneShown * bw
  let cx = put(x + 2, 2, 'タスク ', C.text, o)
  for (let i = 0; i < bw; i++) { const k = clamp(full - i, 0, 1); put(cx + i, 2, k >= 1 ? '█' : k > 0 ? ' ▏▎▍▌▋▊▉'[Math.floor(k * 8)] : '░', k > 0 ? hsv(i * 0.016 - t * 0.35, 0.85, 1) : [50, 42, 88], o) }
  put(cx + bw + 1, 2, `${String(Math.round(S.doneShown * 100)).padStart(3)}% ${S.done}/3`, rb, { ...o, b: true })
  // 待ち時間のゲージ
  if (S.busy) for (let i = 0; i < w - 6; i++) { const p = (i / (w - 6) - t * 2.2) % 1, k = ((p + 1) % 1) ** 3; put(x + 2 + i, 3, k > 0.6 ? '▰' : k > 0.15 ? '▰' : '▱', mix([46, 34, 90], hsv(0.5 + i * 0.006 + t * 0.2, 0.8, 1), k), o) }
  // 凡例
  const lg = [['▀▄▀', PAL.Y, 'main'], ['◖▀◗', PAL.G, 'Session'], ['▟█▙', PAL.M, 'Agent'], ['◆', C.cyan, 'File'], ['▓▒░', C.orange, 'Write'], ['░▒▓', C.cyan, 'Read'], ['✦', C.yellow, 'Live']]
  cx = x + 2
  for (const [m, c, s] of lg) { cx = put(cx, 5, m, c, { ...o, b: true }); cx = put(cx, 5, ` ${s}  `, C.sub, o) }

  // グラフ
  const g = { x: x + 3, y: 8, w: w - 7, h: hgt - 14 }
  const clip = { x: x + 1, y: 6, w: w - 3, h: hgt - 9 }
  const pos = layout(g, t), shownFiles = FILES.filter(f => S.files[f.id])
  const born = k => S.nodes[k].born <= t
  const d = new Dots()
  const hue = t * 0.15
  const paintRoute = (a, b, color, isLive, grow = 1) => {
    const pts = route(a, b)
    pts.forEach(([ax, ay], i) => {
      if (i / pts.length > grow) return
      const c = isLive ? mix(color, hsv(hue + i * 0.02, 0.8, 1), 0.35) : dim(color, 0.4)
      if (variant === 'C') {
        const [nx, ny] = pts[i + 1] || pts[i - 1], [bx, by] = pts[i - 1] || pts[i + 1]
        const isH = Math.round(ay) === Math.round(ny) && Math.round(ay) === Math.round(by), isV = Math.round(ax) === Math.round(nx) && Math.round(ax) === Math.round(bx)
        const X = Math.round(ax), Y = Math.round(ay)
        if (inside(X, Y) && !scr[Y][X].ui) put(X, Y, isH ? '━' : isV ? '┃' : '╋', c, o)
      } else if (variant === 'A') d.set(ax * 2 + 1, ay * 4 + 2, c)
      else if (i % 3 === 0) d.set(ax * 2 + 1, ay * 4 + 2, dim(c, 0.6))
    })
  }
  for (const k of ['S1', 'E1', 'E2']) if (born(k)) paintRoute(pos.main, pos[k], C.violet, S.nodes[k].isBusy && S.busy, (t - S.nodes[k].born) / 0.5)
  for (const f of shownFiles) paintRoute(pos[f.by], pos[f.id], S.files[f.id].kind === 'write' ? C.orange : C.cyan, t - S.files[f.id].hit < 1.6, (t - S.files[f.id].born) / 0.35)
  // 波紋
  S.rings = S.rings.filter(r => t - r.t < 0.9)
  for (const r of S.rings) for (const lag of [0, 0.12, 0.24]) {
    const a = t - r.t - lag
    if (a > 0) d.ring(pos[r.who].x, pos[r.who].y, 5 + a * (r.big ? 34 : 20), dim(r.color || hsv(0.85 + a + lag * 2, 0.85, 1), clamp(1 - a / 0.66, 0, 1)))
  }
  d.draw(clip, false)
  // ノード
  for (const k of ['S1', 'E1', 'E2', 'main']) {
    if (!born(k)) continue
    const n = S.nodes[k], p = pos[k], z = sprite(n, p.x, p.y, t, clip)
    const text = `${n.tag} ${n.label}`.trim(), ty = Math.round(p.y) + 2 + (variant === 'C' ? 0 : 0)
    const tx = Math.round(p.x - widthOf(text) / 2)
    put(tx, ty, n.tag, n.done !== null ? C.sub : C.white, { ...o, b: true })
    put(tx + n.tag.length + 1, ty, n.label, n.label === '失敗' ? C.red : n.done !== null ? C.sub : hsv(hue + 0.4, 0.55, 1), o)
    void z
  }
  for (const f of shownFiles) {
    const s = S.files[f.id], p = pos[f.id], a = t - s.hit, X = Math.round(p.x), Y = Math.round(p.y)
    const col = s.kind === 'write' ? C.orange : C.cyan, hot = Math.exp(-2.2 * a)
    put(X, Y, '◆', mix(col, C.white, hot), { ...o, b: true })
    if (hot > 0.25) { put(X - 1, Y, '✦', hsv(hue + 0.1, 0.7, 1), o); put(X + 1, Y, '✦', hsv(hue + 0.6, 0.7, 1), o) }
    const label = mix(dim(col, 0.75), C.white, hot), wl = widthOf(f.id)
    if (p.side === 1) put(X + 3, Y, f.id, label, o)
    else if (p.side === -1) put(X - 2 - wl, Y, f.id, label, o)
    else put(clamp(X - Math.floor(wl / 2), clip.x, clip.x + clip.w - wl), Y + 1, f.id, label, o)
  }
  // ビーム: 読むと file → ノード、書くとノード → file
  S.beams = S.beams.filter(b => t - b.t < 1.1 || b.kind === 'keep')
  for (const b of S.beams) {
    const pts = route(pos[b.from], pos[b.to]), a = (t - b.t) / 0.5
    if (a > 1.5) continue
    const col = b.kind === 'read' ? C.cyan : b.kind === 'write' ? C.orange : C.pink
    for (let k = 0; k < 11; k++) {
      let u = a - k * 0.035
      if (u < 0 || u > 1) continue
      if (b.kind === 'read') u = 1 - u
      const [bx, by] = pts[Math.round(u * (pts.length - 1))], X = Math.round(bx), Y = Math.round(by)
      if (inside(X, Y) && !(scr[Y][X].ch === '▀' || scr[Y][X].ch === '▄' || scr[Y][X].ch === '◆')) put(X, Y, k < 3 ? '█' : k < 6 ? '▓' : k < 9 ? '▒' : '░', mix(C.white, col, clamp(k / 4, 0, 1)), o)
    }
  }
  // 火花
  S.sparks = S.sparks.filter(s => t - s.t - s.delay < 1.1)
  for (const s of S.sparks) {
    const a = t - s.t - s.delay, p = pos[s.who]
    if (a < 0 || !p) continue
    for (let i = 0; i < s.n; i++) {
      const ang = hash(i, s.seed) * Math.PI * 2, v = 8 + hash(s.seed, i) * 24
      const X = Math.round(p.x + Math.cos(ang) * v * a * 1.2), Y = Math.round(p.y + Math.sin(ang) * v * a * 0.45 + a * a * 7)
      if (a > 0.45 + hash(i, 9) * 0.6 || X <= x || X >= x + w - 2 || Y < clip.y || Y >= clip.y + clip.h || scr[Y][X].ui) continue
      put(X, Y, '✦◆*+·'[Math.min(4, Math.floor(a * 5 + hash(i, 5) * 2))], s.red ? mix(C.red, C.yellow, hash(i, 2) * 0.5) : hsv(hash(i, 3), 0.75, 1), o)
    }
  }
  // 失敗: 赤いノイズとヒビ。模様の差し替えは 0.34 秒ごと（1 秒 3 回まで）
  for (const [k, n] of Object.entries(S.nodes)) {
    const a = t - n.fail
    if (a > 1.3) continue
    const p = pos[k], step = Math.floor(a / 0.34), fade = clamp(1.4 - a, 0, 1)
    for (let c = 0; c < 6; c++) { let qx = p.x, qy = p.y; const dir = (c / 6) * Math.PI * 2 + 0.4; for (let i = 0; i < Math.min(26, a * 90); i++) { const j = hash(c * 31 + i, 5) - 0.5; qx += Math.cos(dir) * 1.1 + j * 1.6; qy += Math.sin(dir) * 0.5 + j * 0.5; const X = Math.round(qx), Y = Math.round(qy); if (Y >= clip.y && Y < clip.y + clip.h && X > x && X < x + w - 2 && !scr[Y][X].ui) put(X, Y, j > 0.12 ? '╲' : j < -0.12 ? '╱' : '─', dim(C.red, fade), o) } }
    for (let i = 0; i < 26; i++) { const X = Math.round(p.x + (hash(i, step) - 0.5) * 44), Y = Math.round(p.y + (hash(step, i) - 0.5) * 13), L = 2 + Math.floor(hash(i, step + 9) * 6); if (Y >= clip.y && Y < clip.y + clip.h) for (let q = 0; q < L; q++) if (X + q > x && X + q < x + w - 2 && !scr[Y][X + q].ui) put(X + q, Y, '░▒▓'[Math.floor(hash(i, step + 3) * 3)], dim(C.red, 0.35 + 0.4 * fade), o) }
  }
  // インスペクタ
  put(x + 2, hgt - 3, '━'.repeat(w - 6), (a, b) => dim(rb(a, b), 0.5), o)
  put(x + 2, hgt - 2, 'main ', PAL.Y, { ...o, b: true }); put(x + 7, hgt - 2, '注文 API を見直す', C.text, o)
  put(x + 2, hgt - 1, 'クリックで選択 · n/p 次・前 · hjkl/矢印 移動', C.sub, o)
}

// ---- 動かす ----
let now = 0
const start = process.hrtime.bigint()
function frame() {
  now = Number(process.hrtime.bigint() - start) / 1e9
  if (!S) reset(now)
  while (S.at < SCRIPT.length && now - S.t0 >= SCRIPT[S.at][0]) { const [, k, who, file] = SCRIPT[S.at++]; fire(k, who, file) }
  if (now - S.t0 > LOOP) reset(now)
  drift += (S.busy ? 3.2 : 1.1) / FPS
  scr = Array.from({ length: H }, () => Array.from({ length: W }, cell))
  const paneW = Math.min(96, Math.floor(W * 0.54)), px = W - paneW
  pane(px, paneW, now)
  conversation(px, now)
  fireworks(now)
  backdrop(now)
  const bar = ` 試作 ${variant} ${VARIANTS[variant]}   ←→ 切替   1 小  2 中  3 大  4 失敗   いま [${S.level}] ${S.now} `
  put(0, H - 1, bar + ' '.repeat(Math.max(0, W - widthOf(bar))), [20, 16, 40], { bg: C.yellow, b: true })
  flush()
}
function quit() { out.write('\x1b[0m\x1b[?25h\x1b[?1049l'); process.exit(0) }
out.write('\x1b[?1049h\x1b[?25l')
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true)
  process.stdin.on('data', b => {
    const k = b.toString(), ks = Object.keys(VARIANTS), i = ks.indexOf(variant)
    if (k === 'q' || k === '\x03') quit()
    if (k === '\x1b[C') (variant = ks[(i + 1) % 3]), reset(now)
    if (k === '\x1b[D') (variant = ks[(i + 2) % 3]), reset(now)
    if (k === ' ') reset(now)
    if (k === '1') fire('read', 'main', 'design.md')
    if (k === '2') fire('write', 'main', 'api.ts')
    if (k === '3') fire('task')
    if (k === '4') fire('fail')
  })
}
process.on('SIGINT', quit)
setInterval(frame, 1000 / FPS)
