// PROTOTYPE（使い捨て）: 思考中の雲の点と、Clawd の目の動きを、今と案で並べて見せる HTML を作る。Claude Code には読み込まれない。
//   node .scratch/work-pane/prototype/think.mjs <出力先.html>
// Clawd・キャンバス・今の雲は、work-pane/hooks/neon の本物を読み込む。
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { fileURLToPath } from 'node:url'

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
const { clawdArt } = await import(`${NEON}/clawd.ts`)
const { drawCloud } = await import(`${NEON}/gear.ts`)
const { brushOn, PALETTE, SQUARE } = await import(`${NEON}/brush.ts`)

const [W, H] = [34, 11]
const HOME = { x: 11, y: 8 }
const FRAMES = 80 // 雲が出てから遊び始めるまでの 8 秒を、実際と同じ 0.1 秒ごとに描く
const plain = c => c
const CLOUD = ['..SSSSSSS..', '.SWWWWWWWS.', 'SWWWWWWWWWS', 'SWWWWWWWWWS', '.SWWWWWWWS.', '..SSSSSSS..']
const INK = [40, 90, 170]

// ---- 案 ----
/** 点が上がる高さ（ドット）。0.9 秒で 1 周し、左から 0.3 秒ずつずれて跳ねる */
const RISE = [1, 2, 1, 0, 0, 0, 0, 0, 0]
/** 目の順番と長さ（0.1 秒単位）。4 秒で 1 周 */
const LOOKS = [['right', 15], ['front', 4], ['left', 11], ['front', 3], ['shut', 2], ['front', 5]]
const eyesAt = f => {
  let left = f % LOOKS.reduce((n, [, long]) => n + long, 0)
  for (const [eyes, long] of LOOKS) if ((left -= long) < 0) return eyes
}
function drawNewCloud(canvas, f) {
  const b = brushOn(canvas, HOME, plain)
  const y = Math.max(b.top, -12 + Math.round(Math.sin(f / 5) * 0.6))
  for (let k = 0; k < 3; k += 1) for (const j of [3, 4]) b.dot(12 + k * 3, y + j - RISE[(f + 9 - k * 3) % 9], INK)
  b.art(CLOUD, 10, y)
  b.dot(7, -3, PALETTE.S)
  for (const [i, j] of SQUARE) b.dot(8 + i, -6 + j, PALETTE.S)
}

function frame(isNew, f) {
  const canvas = new Canvas(W, H)
  const feet = Math.floor(f / 6) % 2 === 0 ? 'left' : 'right' // 1 分に 50 拍（R134）の足踏み
  const art = clawdArt({ eyes: isNew ? eyesAt(f) : 'right', isMouthOpen: false, feet })
  drawSprite(canvas, 'main', HOME.x, HOME.y, { frame: 0, tone: plain, hop: 0, white: 0, gathered: 1, jolt: null, art })
  if (isNew) drawNewCloud(canvas, f)
  else drawCloud(canvas, HOME, 1, f / 10, plain)
  const dots = Array.from({ length: H * 2 }, () => new Array(W).fill(''))
  canvas.toRows().forEach((runs, y) => {
    let x = 0
    for (const r of runs) for (const ch of r.text) {
      if (ch === '▀') [dots[y * 2][x], dots[y * 2 + 1][x]] = [r.color, r.bg ?? '']
      if (ch === '▄') [dots[y * 2 + 1][x], dots[y * 2][x]] = [r.color, r.bg ?? '']
      x += 1
    }
  })
  return dots.flat()
}
const reel = isNew => Array.from({ length: FRAMES }, (_, f) => frame(isNew, f))
const stillOf = frames => frames.slice(1).filter((d, i) => d.join() === frames[i].join()).length
const [now, next] = [reel(false), reel(true)]
console.log(`動かないコマ（足踏みを含む）: 今 ${stillOf(now)}/${FRAMES - 1}、案 ${stillOf(next)}/${FRAMES - 1}`)

const inks = [...new Set([...now, ...next].flat())]
const pack = frames => frames.map(d => d.map(c => String.fromCharCode(48 + inks.indexOf(c))).join(''))
const SUMI = `${homedir()}/git/dev/claude-skills/sumi-shu/skills/sumi-shu`
const css = readFileSync(`${SUMI}/tokens.css`, 'utf8') + readFileSync(`${SUMI}/bundle.css`, 'utf8').replace(/^@import.*$/m, '')
const FONTS = 'https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@600;700&family=BIZ+UDPGothic:wght@400;700&family=IBM+Plex+Mono:wght@400&display=swap'
writeFileSync(process.argv[2], `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>思考中の雲と目を動かす試作</title><link rel="stylesheet" href="${FONTS}"><style>${css}
canvas { width: 100%; height: auto; image-rendering: pixelated; display: block; }
.play { min-height: 40px; justify-self: start; font: 400 14px/1.6 var(--font-sans); color: var(--main-ink); background: none; border: 0; border-bottom: 2px solid var(--main); padding: 0; cursor: pointer; }
</style></head><body><main class="page">
<header class="masthead"><h1>思考中の雲と目を動かし、固まって見えないようにする試作</h1><p class="dateline">2026年12月31日の試作</p></header>
<section class="row"><h2 class="k">点が休まず跳ね、目が雲と手元を行き来する</h2><div class="v">
<div class="pair"><div><h3>今</h3><canvas data-reel="now" role="img" aria-label="今の動き。点が 0.5 秒に 1 つ増える"></canvas></div><div><h3>案</h3><canvas data-reel="next" role="img" aria-label="案の動き。3 つの点が順に跳ね、目が動く"></canvas></div></div>
<button class="play" type="button">止める</button>
<p class="caption">端末と同じドットと、0.1 秒ごとの描き直しで再生しています。雲が出てから遊び始めるまでの 8 秒を繰り返します。背景の方眼・線・名前は省いています。</p>
</div></section></main><script>
const inks=${JSON.stringify(inks)},reels=${JSON.stringify({ now: pack(now), next: pack(next) })},S=12;let f=0,on=!matchMedia('(prefers-reduced-motion: reduce)').matches;
const all=[...document.querySelectorAll('canvas')],b=document.querySelector('.play');
all.forEach(c=>{c.width=${W}*S;c.height=${H * 2}*S});
const draw=()=>all.forEach(c=>{const g=c.getContext('2d');g.fillStyle='#0d0a1c';g.fillRect(0,0,c.width,c.height);[...reels[c.dataset.reel][f]].forEach((ch,i)=>{const k=inks[ch.charCodeAt(0)-48];if(k){g.fillStyle=k;g.fillRect(i%${W}*S,Math.floor(i/${W})*S,S,S)}})});
const label=()=>b.textContent=on?'止める':'再生する';b.onclick=()=>{on=!on;label()};label();draw();
setInterval(()=>{if(on){f=(f+1)%${FRAMES};draw()}},100);
</script></body></html>`)
