// 状況・ログ・herdr の純粋な関数のテスト。名前の R 番号は .scratch/work-pane/spec.md を指す。
// 値はすべて架空のもの。
import { describe, expect, test } from 'claude-code/testing'

import type { AgentRow } from '../hooks/model'
import { ago, costText, hms, isAtRest, peerLook, tokens, withPeers } from '../hooks/model'
import { herdrResult, nextPeers, parseAgents, sameTab } from '../hooks/herdr'
import { cleanLine, FIRST_READ, lastToolOf, linesOf, OVERLAP, projectDirOf, scan, Transcript } from '../hooks/transcript'
import type { Peer } from '../types'

const said = (id: string, text: string, at = '2026-01-01T00:00:00.000Z', extra: object = {}) =>
  JSON.stringify({ type: 'assistant', timestamp: at, message: { id, content: [{ type: 'text', text }] }, ...extra })
const used = (id: string) => JSON.stringify({ type: 'assistant', message: { id, content: [{ type: 'tool_use', name: 'Read' }] } })
const herdrJson = (agents: object[]) => JSON.stringify({ id: 'cli:agent:list', result: { agents, type: 'agent_list' } })
const agentEntry = (session: string, tab: string, status = 'idle', title = `題 ${session}`) => ({
  agent: 'claude',
  pane_id: `pane-${session}`,
  agent_session: { value: session },
  tab_id: tab,
  agent_status: status,
  terminal_title_stripped: title,
})
const peer = (id: string, status: string, since = 0): Peer => ({ id, title: id, status, since })

describe('サブセッションと状況の見せ方', () => {
  test('R50: サブセッションの状態ごとの印・言葉・経過', () => {
    const pick = (s: string) => {
      const l = peerLook(s)
      return [l.isSpinning ? 'spin' : l.mark, l.color, l.word, l.clock]
    }
    expect(pick('working')).toEqual(['spin', 'claude', '稼働中', 'elapsed'])
    expect(pick('blocked')).toEqual(['◆', 'permission', '返事待ち', 'elapsed'])
    expect(pick('done')).toEqual(['✓', 'success', '終わった', 'ago'])
    expect(pick('idle')).toEqual(['○', 'subtle', '入力待ち', 'ago'])
    expect(pick('unknown')).toEqual(['?', 'subtle', '不明', 'ago'])
  })

  test('R41: サブセッションの idle・done を入力待ちとみなす', () => {
    expect(['idle', 'done', 'working', 'blocked', 'unknown'].map(isAtRest)).toEqual([true, true, false, false, false])
  })

  test('R44・R50: 経過は m:ss、1 時間を超えたら h:mm:ss', () => {
    expect([hms(0), hms(65_000), hms(3_599_000), hms(3_661_000)]).toEqual(['0:00', '1:05', '59:59', '1:01:01'])
  })

  test('R50: どれだけ前かは ai-floor と同じ刻み', () => {
    expect([ago(9_000), ago(12_000), ago(125_000), ago(7_200_000), ago(172_800_000)]).toEqual([
      'たった今',
      '12 秒前',
      '2 分前',
      '2 時間前',
      '2 日前',
    ])
  })

  test('R44: トークンは 1,000 以上で k、1,000,000 以上で M', () => {
    expect([tokens(999), tokens(31_400), tokens(2_340_000)]).toEqual(['999', '31k', '2.3M'])
  })

  test('R38・R39: 費用は $ と小数 2 桁、取れなければ —', () => {
    expect(costText(4.125)).toBe('$4.13')
    expect(costText(null)).toBe('—')
  })

  test('R51: main の子を、返事待ちのサブセッション → サブエージェント → それ以外の順に並べる', () => {
    const rows: AgentRow[] = [
      { id: 'main', depth: 0, label: 'main', mark: '', tool: null },
      { id: 'a1', depth: 1, label: 'Explore', mark: '', tool: null },
    ]
    const order = withPeers(rows, [peer('s1', 'idle'), peer('s2', 'blocked')]).map(r => r.id)
    expect(order).toEqual(['main', 'peer:s2', 'a1', 'peer:s1'])
  })
})

describe('ログの読み方', () => {
  test('R41: 行頭の見出し・引用・箇条の記号と、強調・コードの印を外す', () => {
    expect(cleanLine('# 状況の表示を足しました')).toBe('状況の表示を足しました')
    expect(cleanLine('> **注意**: `npm test` を流す')).toBe('注意: npm test を流す')
    expect(cleanLine('- 12. 番号')).toBe('12. 番号')
    expect(cleanLine('3. 手順')).toBe('手順')
  })

  test('R41: 空の行・コードの囲みの中・区切り線は飛ばす', () => {
    expect(linesOf('\n# 結論\n\n```ts\nconst x = 1\n```\n| --- | --- |\n次の一手\n')).toEqual(['結論', '次の一手'])
  })

  test('R40・R41: 同じメッセージの text は最初の行を保ち、最後の行を更新する', () => {
    const chunk = [said('m1', '# 結論の行\n補足', '2026-01-01T00:00:01Z'), said('m1', '最後の行です', '2026-01-01T00:00:02Z')].join('\n')
    expect(scan(chunk, null)).toEqual({ messageId: 'm1', first: '結論の行', last: '最後の行です', at: Date.parse('2026-01-01T00:00:02Z') })
  })

  test('R40: 新しいメッセージの text が来たら、最初の行から取り直す', () => {
    const chunk = [said('m1', '前の返答'), said('m2', 'テストを足します\n続けて走らせます')].join('\n')
    expect(scan(chunk, null)?.first).toBe('テストを足します')
    expect(scan(chunk, null)?.last).toBe('続けて走らせます')
  })

  test('R42: text が無い断片・書きかけの行・サブエージェントの行では、前の言葉のまま', () => {
    const prev = { messageId: 'm1', first: '前', last: '前', at: 1 }
    const chunk = [used('m2'), '{"type":"assistant","message":{"id":"m3","content":[{"type":"text","text":"書きか', said('m4', '脇の話', undefined, { isSidechain: true })].join('\n')
    expect(scan(chunk, prev)).toBe(prev)
    expect(scan('', null)).toBeNull()
  })

  test('R40: 初めては末尾 1 MiB、以後は増えた分と重なり、増えていなければ読まない', () => {
    const log = new Transcript('/p/x.jsonl')
    const size = FIRST_READ + 500
    expect(log.range(size)).toEqual({ offset: 500, length: FIRST_READ })
    log.absorb('', 500, size, null)
    expect(log.range(size)).toBeNull()
    expect(log.range(size + 100)).toEqual({ offset: size + 100 - (100 + OVERLAP), length: 100 + OVERLAP })
  })

  test('R53: 作業場所から、ログを置くフォルダの名前を推す', () => {
    expect(projectDirOf('/Users/u/git/dev/claude-mods')).toBe('-Users-u-git-dev-claude-mods')
    expect(projectDirOf('/w/.b_c')).toBe('-w--b-c')
  })

  test('R40: 途中から読んだときは、欠けた最初の行を捨てる', () => {
    const log = new Transcript('/p/x.jsonl')
    const text = `ext"}]}}\n${said('m9', '取れる行')}\n`
    expect(log.absorb(text, 10, 1000, null)?.last).toBe('取れる行')
    expect(log.absorb(said('m8', '先頭から'), 0, 1000, null)?.last).toBe('先頭から')
  })
})

describe('サブセッションの直近のツール', () => {
  const use = (name: string, input: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ type: 'assistant', ...extra, message: { id: 'm', content: [{ type: 'tool_use', id: 't', name, input }] } })

  test('R101: 断片の最後の tool_use を、サブエージェントの行と書きかけの行を飛ばして拾う', () => {
    const chunk = [use('Read', { file_path: '/r/a.ts' }), use('Bash', { command: 'ls' }), use('Grep', { pattern: 'x' }, { isSidechain: true }), '{"type":"assistant","mess'].join('\n')
    expect(lastToolOf(chunk)).toEqual({ name: 'Bash', input: { command: 'ls' } })
    expect(lastToolOf('{"type":"user"}')).toBe(null)
  })
})

describe('herdr の読み方', () => {
  test('R48: このセッションと同じタブにいる、ほかのエージェントだけを拾う', () => {
    const agents = parseAgents(herdrJson([agentEntry('self', 'tA'), agentEntry('s1', 'tA', 'working'), agentEntry('s2', 'tB')]))
    expect(agents?.length).toBe(3)
    expect(sameTab(agents ?? [], { paneId: 'pane-self', sessionId: 'self' })?.map(a => [a.sessionId, a.status, a.cwd])).toEqual([['s1', 'working', '']])
  })

  test('R48・R230: 自分の行はペイン ID で探し、無いか見つからなければセッション ID で探す', () => {
    const agents = parseAgents(herdrJson([agentEntry('old', 'tA'), agentEntry('s1', 'tA'), agentEntry('s2', 'tB'), agentEntry('s3', 'tB')])) ?? []
    const found = (paneId: string | null, sessionId: string | null) => sameTab(agents, { paneId, sessionId })?.map(a => a.sessionId)
    expect(found('pane-old', 'new')).toEqual(['s1']) // herdr が前の会話の ID を答えていても、自分をサブセッションに数えない
    expect(found('pane-old', 's2')).toEqual(['s1']) // 食い違ったら、ペイン ID を信じる
    expect(found(null, 's2')).toEqual(['s3'])
    expect(found('pane-moved', 's2')).toEqual(['s3'])
    const old = parseAgents(herdrJson([{ ...agentEntry('s1', 'tA'), pane_id: undefined }])) ?? []
    expect(sameTab(old, { paneId: null, sessionId: 'new' })).toBeNull() // ペイン ID を答えない herdr の行を、自分の行と取り違えない
  })

  test('R54: このセッションが一覧に無ければ null、形が違えば failed', () => {
    expect(sameTab(parseAgents(herdrJson([agentEntry('s1', 'tA')])) ?? [], { paneId: 'pane-self', sessionId: 'self' })).toBeNull()
    expect(herdrResult(0, 'not json').kind).toBe('failed')
    expect(herdrResult(1, herdrJson([])).kind).toBe('failed')
    expect(herdrResult(0, herdrJson([])).kind).toBe('ok')
  })

  test('R52: 初めて見つけたものと状態が変わったものだけ、起点を今にする', () => {
    const prev = [peer('s1', 'working', 100), peer('s2', 'idle', 200)]
    const found = [
      { paneId: 'p1', sessionId: 's1', tabId: 't', status: 'working', title: 'A', cwd: '' },
      { paneId: 'p2', sessionId: 's2', tabId: 't', status: 'blocked', title: 'B', cwd: '' },
      { paneId: 'p3', sessionId: 's3', tabId: 't', status: 'idle', title: 'C', cwd: '' },
    ]
    expect(nextPeers(prev, found, 999).map(p => [p.id, p.since])).toEqual([
      ['s1', 100],
      ['s2', 999],
      ['s3', 999],
    ])
  })
})
