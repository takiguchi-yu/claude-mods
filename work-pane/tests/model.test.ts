// 中身の組み立て（model.ts）のテスト。名前の R 番号は .scratch/work-pane/spec.md を指す。
import { describe, expect, test } from 'claude-code/testing'

import type { AgentSnap, DiffFile, Task } from '../types'
import { activeTask, approach, brief, cellsOf, created, diffRows, fillBar, fit, FLASH_MS, GROW_MS, hideFinished, isFresh, keepDropped, keptPin, newlyFinished, peerDoing, ratioBar, relativeTo, shownFile, SPINNER, summarize, taskView, tree, updated, wholeHunks } from '../hooks/model'

const task = (id: string, status: Task['status'] = 'pending', subject = `t${id}`): Task => ({ id, subject, status })
const agent = (id: string, status = 'running', parentId?: string): AgentSnap => ({
  id,
  type: 'Explore',
  description: `d${id}`,
  status,
  startTime: 0,
  tokenCount: 0,
  ...(parentId === undefined ? {} : { parentId }),
})
const file = (path: string, added: number, removed = 0): DiffFile => ({ path, added, removed, isUntracked: false, isBinary: false })

describe('タスク', () => {
  test('R4: TaskCreate の id と件名を未着手として記録する', () => {
    expect(created([], '1', 'A')).toEqual([task('1', 'pending', 'A')])
  })

  test('R5: TaskUpdate の状態と件名を入力どおりに更新する', () => {
    const list = updated([task('1')], { taskId: '1', status: 'in_progress', subject: 'B' })
    expect(list).toEqual([task('1', 'in_progress', 'B')])
  })

  test('R5: 件名が無い更新は件名を変えない', () => {
    expect(updated([task('1', 'pending', 'A')], { taskId: '1', status: 'completed' })).toEqual([task('1', 'completed', 'A')])
  })

  test('R6: deleted になったタスクを外す', () => {
    expect(updated([task('1'), task('2')], { taskId: '1', status: 'deleted' })).toEqual([task('2')])
  })

  test('R7: 記録に無い id は入力の件名（無ければ id）で記録してから更新する', () => {
    expect(updated([], { taskId: '9', status: 'in_progress', subject: 'X' })).toEqual([task('9', 'in_progress', 'X')])
    expect(updated([], { taskId: '9', status: 'in_progress' })).toEqual([task('9', 'in_progress', '9')])
  })

  test('R9: 全件を ID の数の小さい順に出し、済は完了数と全数', () => {
    const view = taskView([task('10'), task('2', 'in_progress'), task('3'), task('1', 'completed'), task('4', 'in_progress')])
    expect(view.list.map(t => t.id)).toEqual(['1', '2', '3', '4', '10'])
    expect([view.done, view.total]).toEqual([1, 5])
  })

  test('R84: すべて完了した一覧にタスクが足されたら、完了した分を外して始め直す', () => {
    expect(created([task('1', 'completed'), task('2', 'completed')], '3', 'C')).toEqual([task('3', 'pending', 'C')])
    // 1 件でも完了していなければ、始め直さない
    expect(created([task('1', 'completed'), task('2', 'in_progress')], '3', 'C').map(t => t.id)).toEqual(['1', '2', '3'])
    expect(created([], '1', 'A')).toEqual([task('1', 'pending', 'A')])
  })
})

describe('直近のツール', () => {
  test('R11: ツール名と引数の頭 30 文字', () => {
    expect(brief('Bash', { command: 'npm test' })).toBe('Bash  npm test')
    const long = 'x'.repeat(40)
    expect(brief('Grep', { pattern: long })).toBe(`Grep  ${'x'.repeat(29)}…`)
  })

  test('R11: ファイルのパスは名前だけ、引数が無ければツール名だけ', () => {
    expect(brief('Edit', { file_path: '/a/b/c.ts', old_string: 'q' })).toBe('Edit  c.ts')
    expect(brief('TaskList', {})).toBe('TaskList')
  })
})

describe('エージェントの木', () => {
  test('R12・R13: main を根に、parentId で入れ子にし、終わったものに印を付ける', () => {
    const rows = tree(
      [agent('a', 'running'), agent('b', 'completed', 'a'), agent('c', 'failed'), agent('d', 'killed')],
      { main: 'Bash  ls', a: 'Grep  x' },
      [],
    )
    expect(rows.map(r => [r.id, r.depth, r.mark])).toEqual([
      ['main', 0, ''],
      ['a', 1, ''],
      ['b', 2, '✓'],
      ['c', 1, '✕'],
      ['d', 1, '✕'],
    ])
    expect(rows[0]?.tool).toBe('Bash  ls')
    expect(rows[1]?.label).toBe('Explore da')
  })

  test('R12: 親が見えない子は main の子に置く', () => {
    expect(tree([agent('b', 'running', 'gone')], {}, []).map(r => [r.id, r.depth])).toEqual([
      ['main', 0],
      ['b', 1],
    ])
  })

  test('R82・R83: 一覧から消えたもののうち、前回終わっていて外していないものだけを前回の位置に残し、新しいものは後ろに足す', () => {
    const prev = [agent('run', 'running'), agent('done', 'completed'), agent('stay', 'running'), agent('gone', 'failed'), agent('cut', 'killed')]
    const next = [agent('new', 'running'), agent('stay', 'completed')]
    const merged = keepDropped(prev, next, ['gone'])
    // run は動いていたまま消えたので外す（R83）。gone は外し済み。done・cut は前回の記録のまま残す（R82）
    expect(merged.map(a => [a.id, a.status])).toEqual([
      ['done', 'completed'],
      ['stay', 'completed'],
      ['cut', 'killed'],
      ['new', 'running'],
    ])
  })

  test('R14: いま終わっているエージェントを外す対象に足し、外したものは出さない', () => {
    const hidden = hideFinished(['x'], [agent('a', 'running'), agent('b', 'completed'), agent('c', 'killed')])
    expect(hidden).toEqual(['x', 'b', 'c'])
    expect(tree([agent('a'), agent('b', 'completed')], {}, hidden).map(r => r.id)).toEqual(['main', 'a'])
  })
})

describe('差分', () => {
  test('R18: 変更行の多い順に最大 8 件、超えた分は件数でまとめる', () => {
    const files = Array.from({ length: 10 }, (_, i) => file(`f${i}`, i))
    const { shown, rest } = summarize(files)
    expect(shown.map(f => f.path)).toEqual(['f9', 'f8', 'f7', 'f6', 'f5', 'f4', 'f3', 'f2'])
    expect(rest).toBe(2)
  })
})

describe('見た目と動きの計算', () => {
  test('R24: 比率バーは追加と削除の比で ▰ を塗り分け、変更行 0 なら ▱', () => {
    expect(ratioBar(12, 3)).toEqual({ plus: '▰▰▰▰', minus: '▰', empty: '' })
    expect(ratioBar(0, 4)).toEqual({ plus: '', minus: '▰▰▰▰▰', empty: '' })
    expect(ratioBar(0, 0)).toEqual({ plus: '', minus: '', empty: '▱▱▱▱▱' })
  })

  test('R25: 進捗バーの塗りは比に合わせ、0〜1 の外は丸める', () => {
    expect(fillBar(0.5, 4)).toEqual({ filled: '██', empty: '░░' })
    expect(fillBar(2, 3)).toEqual({ filled: '███', empty: '' })
  })

  test('R29: 0.3 秒で新しい値に着き、途中は前と新しい値の間', () => {
    expect(approach(0, 1, 0)).toBe(0)
    const mid = approach(0, 1, 150)
    expect(mid > 0 && mid < 1).toBe(true)
    expect(approach(0, 1, GROW_MS)).toBe(1)
  })

  test('R27: 前回は終わっていなかったものだけを「終わったばかり」にする', () => {
    const prev = [agent('a', 'running'), agent('b', 'completed')]
    const next = [agent('a', 'completed'), agent('b', 'completed'), agent('c', 'failed'), agent('d', 'running')]
    expect(newlyFinished(prev, next)).toEqual(['a', 'c'])
  })

  test('R28: 終わってから 1.5 秒未満だけ強調する', () => {
    expect(isFresh(1000, 1000 + FLASH_MS - 1)).toBe(true)
    expect(isFresh(1000, 1000 + FLASH_MS)).toBe(false)
    expect(isFresh(undefined, 0)).toBe(false)
  })

  test('R26: スピナーは 10 コマ', () => {
    expect(SPINNER).toHaveLength(10)
  })
})

describe('表示幅', () => {
  test('R22: 全角は 2 マスで数え、カードの内側の幅に … で収める', () => {
    expect(cellsOf('abc')).toBe(3)
    expect(cellsOf('テスト')).toBe(6)
    expect(fit('テストと実データで確かめる', 10)).toBe('テストと…')
    expect(cellsOf(fit('テストと実データで確かめる', 10)) <= 10).toBe(true)
    expect(fit('src/a.ts', 10)).toBe('src/a.ts')
    expect(fit('abcdefghijkl', 5)).toBe('abcd…')
  })
})

describe('差分の中身', () => {
  const f = (path: string, added: number): DiffFile => ({ path, added, removed: 0, isUntracked: false, isBinary: false })
  const files = [f('a.ts', 1), f('b.ts', 9), f('src/c.ts', 5)]

  test('R93: 絶対パスを作業コピーの根からの相対パスにし、根の外は null', () => {
    expect(relativeTo('/repo', '/repo/src/c.ts')).toBe('src/c.ts')
    expect(relativeTo('/repo/', '/repo/a.ts')).toBe('a.ts')
    expect(relativeTo('/repo', '/repo2/a.ts')).toBe(null) // 名前の頭が同じだけの別フォルダ
    expect(relativeTo('/repo', '/other/a.ts')).toBe(null)
  })

  test('R93: 固定したファイル、直近に編集したファイル、変更行の最も多いファイルの順に、一覧にあるものを選ぶ', () => {
    expect(shownFile(files, 'a.ts', 'src/c.ts')).toBe('a.ts')
    expect(shownFile(files, null, 'src/c.ts')).toBe('src/c.ts')
    expect(shownFile(files, 'gone.ts', 'gone2.ts')).toBe('b.ts')
    expect(shownFile([], null, null)).toBe(null)
  })

  test('R96: 固定したファイルが一覧から消えたら固定を解く', () => {
    expect(keptPin('a.ts', files)).toBe('a.ts')
    expect(keptPin('gone.ts', files)).toBe(null)
    expect(keptPin(null, files)).toBe(null)
  })

  test('R18: 中身を出しているファイルが上位 8 件に入らなければ、9 行目に足して残りの数を減らす', () => {
    const many = [...Array.from({ length: 9 }, (_, i) => f(`f${i}.ts`, 10 + i)), f('tiny.ts', 1)]
    const rows = diffRows(many, 'tiny.ts')
    expect([rows.shown.length, rows.shown.at(-1)?.path, rows.rest]).toEqual([9, 'tiny.ts', 1])
    expect(diffRows(many, 'f8.ts')).toEqual(summarize(many)) // 入っていれば足さない
    expect(diffRows(many, null)).toEqual(summarize(many))
  })

  test('R98: 閉じたまとまりはそのまま出し、切れていないことを返す', () => {
    const whole = '@@ -1,2 +1,2 @@\n a\n-b\n+c\n@@ -0,0 +1 @@\n+new'
    expect(wholeHunks(whole)).toEqual({ text: whole, isCut: false })
    expect(wholeHunks(`${whole}\n`)).toEqual({ text: whole, isCut: false }) // 末尾の改行
  })

  test('R98: 改行なしの印は行数に数えない', () => {
    const text = '@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file'
    expect(wholeHunks(text)).toEqual({ text, isCut: false })
  })

  test('R98: 途中で切れた最後のまとまりと、上限の字数を超える分を落とす', () => {
    expect(wholeHunks('@@ -1 +1 @@\n-a\n+b\n@@ -9,3 +9,3 @@\n x\n-y')).toEqual({ text: '@@ -1 +1 @@\n-a\n+b', isCut: true })
    expect(wholeHunks('@@ -1 +1 @@\n-a\n+b\n@@ -5 +5 @@\n-c\n+d', 20)).toEqual({ text: '@@ -1 +1 @@\n-a\n+b', isCut: true })
    expect(wholeHunks('not a hunk')).toEqual({ text: '', isCut: true })
  })
})

describe('サブセッションの 2 行目', () => {
  test('R100: in_progress のうち ID の数が最も小さいものの activeForm、無ければ subject', () => {
    const items = [
      { id: '10', subject: '十', activeForm: '十をしています', status: 'in_progress' },
      { id: '9', subject: '九', status: 'in_progress' },
      { id: '1', subject: '一', activeForm: '一をしています', status: 'completed' },
      'broken',
    ]
    expect(activeTask(items)).toBe('九')
    expect(activeTask(items.slice(0, 1))).toBe('十をしています')
    expect(activeTask([{ id: '1', subject: '一', status: 'pending' }])).toBe(null)
  })

  test('R99: 稼働中で作業中のタスクか直近のツールがあればそれを、無ければ状態の言葉で出す（T1〜T5）', () => {
    expect(peerDoing('working', '調べています', 'Read a.ts')).toEqual({ task: '調べています', tool: 'Read a.ts' }) // T1
    expect(peerDoing('working', '調べています', null)).toEqual({ task: '調べています', tool: null }) // T2
    expect(peerDoing('working', null, 'Read a.ts')).toEqual({ task: null, tool: 'Read a.ts' }) // T3
    expect(peerDoing('working', null, '')).toBe(null) // T4
    expect(peerDoing('blocked', '調べています', 'Read a.ts')).toBe(null) // T5
    expect(peerDoing('idle', null, null)).toBe(null) // T5
  })
})
