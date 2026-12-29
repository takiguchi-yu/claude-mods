// PROTOTYPE（使い捨て）: colorful-body の「自分の発言」と「# 見出し」の見た目を比べる試作。Claude Code には読み込まれない。
//   node .scratch/colorful-body/prototype/looks.mjs
//   ← → 発言の案 / ↑ ↓ 見出しの案 / tab 会話の画面と一覧の切り替え / j k スクロール / w 画面幅（全幅・100・70 桁）/ q 終わる
const out = process.stdout
const WHITE = '#e6edf3', GRAY = '#8b949e', YELLOW = '#ffffaf', VIOLET = '#5f5fff', BLUE = '#00afff', MINT = '#5eead4', PURPLE = '#3a2f7a', NOW = '#1f1a3d'
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(';')
const s = (text, { fg = WHITE, bg, bold } = {}) => `\x1b[0${bold ? ';1' : ''};38;2;${rgb(fg)}${bg ? `;48;2;${rgb(bg)}` : ''}m${text}\x1b[0m`
const cw = ch => (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1)
const width = t => [...t].reduce((n, c) => n + cw(c), 0)
const pad = (t, w) => t + ' '.repeat(Math.max(0, w - width(t)))
const wrap = (text, w) => text.split('\n').flatMap(line => {
  const rows = ['']; for (const ch of line) { if (width(rows.at(-1)) + cw(ch) > w) rows.push(''); rows[rows.length - 1] += ch } return rows
})

// ---- 自分の発言 ----
const PROMPTS = {
  now: ['現状（標準の描画）', (t, W) => wrap(t, W - 2).map((r, i) => s(i ? '  ' : '❯ ', { fg: GRAY, bg: NOW }) + s(pad(r, W - 2), { bg: NOW }))],
  A: ['左の帯＋明るい背景', (t, W) => wrap(t, W - 3).map(r => s(' ', { bg: MINT }) + s(' ' + pad(r, W - 2), { bg: PURPLE }))],
  B: ['「あなた」のラベル行＋背景', (t, W) => [s(' あなた ', { fg: '#0d1117', bg: MINT, bold: true }), ...wrap(t, W - 2).map(r => s(' ' + pad(r, W - 1), { bg: PURPLE }))]],
  C: ['背景だけ明るく（テーマ設定）', (t, W) => wrap(t, W - 2).map((r, i) => s(i ? '  ' : '❯ ', { fg: GRAY, bg: PURPLE }) + s(pad(r, W - 2), { bg: PURPLE }))],
  D: ['左の帯だけ（背景なし、文字は青緑の太字）', (t, W) => wrap(t, W - 3).map(r => s(' ', { bg: MINT }) + s(' ' + r, { fg: MINT, bold: true }))],
  E: ['青緑で塗りつぶし（文字は黒）', (t, W) => wrap(t, W - 2).map(r => s(' ' + pad(r, W - 1), { fg: '#0d1117', bg: MINT, bold: true }))],
  F: ['上に区切り線＋左の帯＋背景', (t, W) => [s('─'.repeat(W), { fg: MINT }), ...PROMPTS.A[1](t, W)]],
}
// ---- # 見出し（本文の幅 W で描く） ----
const badge = { fg: YELLOW, bg: VIOLET, bold: true }, bare = { fg: YELLOW, bold: true }
const noBadge = (t, W) => wrap(t, W - 2).map((r, i) => s((i ? '  ' : '# ') + r, bare))
const HEADS = {
  now: ['現状（折り返しても背景つき）', (t, W) => wrap(` ${t} `, W).map(r => s(r, badge))],
  A: ['収まらないときだけ背景を外す', (t, W) => (width(t) + 2 <= W ? [s(` ${t} `, badge)] : noBadge(t, W))],
  B: ['常に背景を外す', noBadge],
  C: ['背景を残して四角くそろえる', (t, W) => { const rows = wrap(t, W - 2), w = Math.max(...rows.map(width)); return rows.map(r => s(` ${pad(r, w)} `, badge)) }],
  D: ['左に青紫の帯、背景なし', (t, W) => wrap(t, W - 2).map(r => s(' ', { bg: VIOLET }) + s(' ' + r, bare))],
}
const SHORT = '原因は背景色'
const LONG = '自分の発言が見づらい主因は、背景色が端末の地の色に近すぎることで、明るい背景と左の帯を付ければスクロール中でも見つけられるようになり、表の折り返しと長い見出しもあわせて直せるので、今回はこの 3 点をまとめて進めるのがよいと考えています'
const P1 = 'colorful-body の改良を検討している。自分の発言が見づらい'
const P2 = '表の折り返しも直してほしい。\n長い見出しも読みにくいので、一緒に見てもらえる？ できれば何パターンか試作を見せてほしい。画面を分割して幅が狭いときにどう見えるかも確かめたい'

const pk = Object.keys(PROMPTS), hk = Object.keys(HEADS), widths = [0, 100, 70]
let p = 1, h = 1, wi = 0, list = false, top = 0
const bodyRows = (first, W, lines) => lines.map((l, i) => s(i === 0 && first ? '● ' : '  ') + l)
const text = (t, W, o) => wrap(t, W - 2).map(r => s(r, o))
function scene(W) {
  const prompt = t => ['', ...PROMPTS[pk[p]][1](t, W), '']
  const head = t => HEADS[hk[h]][1](t, W - 2)
  return [
    ...bodyRows(true, W, text('前の返答の最後の段落。ここから自分の発言を探す想定です。', W)),
    ...prompt(P1),
    ...bodyRows(true, W, [...head(SHORT), '', ...text('短い見出しのあとの本文。発言の背景がテーマの色のままで、地の色とほとんど差がありません。', W), '', s('## 理由', { fg: BLUE, bold: true }), '', ...text('• 発言の背景と地の色のコントラスト比が低い', W), ...text('• 返答の見出しのほうが目立つ', W)]),
    '', ...bodyRows(false, W, [s('Read 3 files, ran 2 shell commands', { fg: GRAY })]),
    ...prompt(P2),
    ...bodyRows(true, W, [...head(LONG), '', ...text('長い見出しのあとの本文。見出しが 1 行に収まるかどうかは画面の幅で変わります。w キーで幅を変えて確かめてください。', W)]),
  ]
}
function overview(W) {
  const tag = (k, n) => s(` ${k === 'now' ? '今' : k} `, { fg: '#0d1117', bg: GRAY }) + s(` ${n}`, { fg: GRAY })
  return [
    s('自分の発言', { bold: true }), ...pk.flatMap(k => [tag(k, PROMPTS[k][0]), ...PROMPTS[k][1](P1, W), '']),
    s('# 見出し（短い・長い）', { bold: true }), ...hk.flatMap(k => [tag(k, HEADS[k][0]), ...HEADS[k][1](SHORT, W), ...HEADS[k][1](LONG, W), '']),
  ]
}
function draw() {
  const full = (out.columns || 120) - 1, W = widths[wi] ? Math.min(widths[wi], full) : full, H = out.rows || 50
  const label = k => (k === 'now' ? '今' : k)
  const foot = [s(`発言 ←→ ${label(pk[p])}: ${PROMPTS[pk[p]][0]}`, { bold: true }), s(`見出し ↑↓ ${label(hk[h])}: ${HEADS[hk[h]][0]}`, { bold: true }), s(`tab ${list ? '会話の画面へ' : '全案の一覧へ'} ・ j k スクロール ・ w 幅 ${W} 桁 ・ q 終わる`, { fg: GRAY })]
  const all = list ? overview(W) : scene(W)
  top = Math.max(0, Math.min(top, all.length - (H - 4)))
  const rows = all.slice(top, top + H - 4)
  out.write('\x1b[2J\x1b[H' + rows.join('\r\n') + `\x1b[${H - 2};1H` + foot.join('\r\n'))
}
if (!process.stdin.isTTY) { console.log(overview(100).join('\n')); console.log(scene(100).join('\n')); process.exit() }
const quit = () => { out.write('\x1b[?25h\x1b[?1049l'); process.exit() }
out.write('\x1b[?1049h\x1b[?25l'); process.stdin.setRawMode(true); process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => { for (const k of chunk.match(/\x1b\[[A-D]|[^]/g)) {
  if (k === 'q' || k === '\x03') quit()
  if (k === '\x1b[C') p = (p + 1) % pk.length
  if (k === '\x1b[D') p = (p + pk.length - 1) % pk.length
  if (k === '\x1b[B') h = (h + 1) % hk.length
  if (k === '\x1b[A') h = (h + hk.length - 1) % hk.length
  if (k === '\t') (list = !list), (top = 0)
  if (k === 'j') top += 3
  if (k === 'k') top -= 3
  if (k === 'w') wi = (wi + 1) % widths.length
  }
  draw()
})
out.on('resize', draw); draw()
