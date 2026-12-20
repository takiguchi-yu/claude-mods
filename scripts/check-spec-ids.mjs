// 仕様（.scratch/<mod>/spec.md）の R 番号ごとに、その mod のテストに同じ番号が出てくるかを確かめる。
// テスト名かコメントに ID を書く決まり（my:spec-notation の「ID とテスト」）を、人の目ではなく機械で見るため。
// 「テスト不能」の行に出てくる ID は、テストが無くてよい ID として数える。
//
// 使い方: node scripts/check-spec-ids.mjs [mod ...]   （省略時は TARGETS のすべて）
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// 仕様とテストが 1 対 1 の mod だけを並べる。clawd-wander は演目ごとに仕様が分かれ、R 番号が仕様ごとに R1 から振られるため対象外
const TARGETS = { 'work-pane': { spec: '.scratch/work-pane/spec.md', tests: 'work-pane/tests' } }

/** 文字列に出てくる R 番号を集める。「R124〜R126」「R124〜126」は範囲として展開する */
function idsIn(text) {
  const ids = new Set()
  for (const m of text.matchAll(/R(\d+)(?:\s*[〜~]\s*R?(\d+))?/g)) {
    const from = Number(m[1])
    const to = m[2] === undefined ? from : Number(m[2])
    for (let n = from; n <= to; n++) ids.add(n)
  }
  return ids
}

let failed = false
for (const mod of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(TARGETS)) {
  const target = TARGETS[mod]
  if (target === undefined) continue // 対象外の mod は黙って通す（pre-commit から全 mod の名前が来る）
  const spec = readFileSync(target.spec, 'utf8').split('\n')
  const defined = spec.flatMap(l => (/^R(\d+) \[/.exec(l) ? [Number(/^R(\d+)/.exec(l)[1])] : []))
  const untestable = idsIn(spec.filter(l => l.includes('テスト不能')).join('\n'))
  const tested = idsIn(
    readdirSync(target.tests)
      .filter(f => /\.test\.tsx?$/.test(f))
      .map(f => readFileSync(join(target.tests, f), 'utf8'))
      .join('\n'),
  )
  const missing = defined.filter(n => !tested.has(n) && !untestable.has(n))
  if (missing.length > 0) {
    failed = true
    console.error(`${mod}: テストに出てこない仕様の ID: ${missing.map(n => `R${n}`).join(' ')}（${target.spec}）`)
  } else console.log(`${mod}: 仕様の ID ${defined.length} 件すべてがテストか「テスト不能」に出てくる`)
}
process.exit(failed ? 1 : 0)
