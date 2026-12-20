// 鼓動（R132〜R138）の純粋な関数と描き方のテスト。名前の R 番号は .scratch/work-pane/spec.md を指す。値はすべて架空のもの。
import { describe, expect, test } from 'claude-code/testing'

import { advance, BEAT, beatKey, bpmOf, lookOf, pulse } from '../hooks/beat'
import type { BeatLook } from '../hooks/beat'
import type { MapNode } from '../hooks/map'
import { paint } from '../hooks/raster'
import type { Painted, View } from '../hooks/raster'
import { buildScene } from '../hooks/scene'
import { toolUsesIn } from '../hooks/transcript'

const T = 1_000_000
const main: MapNode = {
  id: 'main',
  mark: { kind: 'text', text: '●', color: 'claude' },
  label: 'main',
  kind: 'main',
  word: '稼働中',
  touches: [{ path: '/r/a.ts', kind: 'write', at: T - 60_000 }],
  calls: [T - 1000, T - 2000, T - 20_000],
}
const running: MapNode = { id: 'a1', mark: { kind: 'spin' }, label: 'Explore 調査', kind: 'agent', type: 'Explore', word: '稼働中', touches: [], calls: [] }
const done: MapNode = { id: 'a2', mark: { kind: 'text', text: '✓', color: 'success' }, label: 'Plan 計画', kind: 'agent', type: 'Plan', word: '完了', isDim: true, touches: [] }
const sc = buildScene(main, [running, done], 60, T, new Map([['a1', 0], ['a2', 1]]), null, 0)
const view = (beats: Record<string, BeatLook> = {}, isMotionReduced = false): View => ({ focus: null, frame: 0, flashes: {}, beats, grows: {}, ghosts: [], isMotionReduced })

/** 点字の桁（行・桁・色・dim） */
function dotsOf(p: Painted): { r: number; c: number; text: string; color: string | undefined; isDim: boolean }[] {
  const out: { r: number; c: number; text: string; color: string | undefined; isDim: boolean }[] = []
  p.rows.forEach((runs, r) => {
    let c = 0
    for (const run of runs)
      for (const ch of run.text) {
        if (/[\u2801-\u28ff]/.test(ch)) out.push({ r, c, text: ch, color: run.color, isDim: run.isDim === true })
        c += 1
      }
  })
  return out
}
/** 点字以外の文字（タグ・ファイル名・フェーズ）を、行ごとに桁をそろえて取り出す */
const lettersOf = (p: Painted) => p.rows.map(runs => runs.map(r => r.text).join('').replace(/[\u2800-\u28ff]/g, ' '))
const where = (d: { r: number; c: number }) => `${d.r},${d.c}`
/** 小数第 3 位で丸める（拍の位置の足し算の誤差を消す） */
const r3 = (x: number | null | undefined) => Math.round((x ?? Number.NaN) * 1000) / 1000

describe('鼓動の速さと拍', () => {
  test('R134: 直近 10 秒のツールの数で、0 件は 50 拍、5 件以上は 120 拍、その間は比例', () => {
    expect(bpmOf([])).toBe(50)
    expect(bpmOf([0, 1000])).toBe(78)
    expect(bpmOf([0, 1, 2, 3, 4])).toBe(120)
    expect(bpmOf([0, 1, 2, 3, 4, 5, 6])).toBe(120)
    expect(bpmOf([BEAT.windowMs, 20_000, -1])).toBe(50) // 10 秒より前と、まだ来ていないものは数えない
  })

  test('R134: サブセッションのログの本流の tool_use の ID を拾い、サブエージェントの行と書きかけの行は拾わない', () => {
    const use = (id: string, side = false) =>
      JSON.stringify({ type: 'assistant', ...(side ? { isSidechain: true } : {}), message: { id, content: [{ type: 'tool_use', id: `${id}t`, name: 'Read', input: {} }] } })
    const two = JSON.stringify({ type: 'assistant', message: { id: 'm3', content: [{ type: 'text', text: 'x' }, { type: 'tool_use', id: 'ta', name: 'A' }, { type: 'tool_use', id: 'tb', name: 'B' }, { type: 'tool_use', name: 'C' }] } }) // ID の無いものは拾わない
    const result = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'm1t' }] } })
    expect(toolUsesIn([use('m1'), two, use('m4', true), result, '{"type":"assistant","message":{"content":[{"type":"tool_use"'].join('\n'))).toEqual(['m1t', 'ta', 'tb'])
  })

  test('R132: 1 拍の初めに強く、続けて 6 割の強さでもう一度膨らみ、残りは休む', () => {
    expect(pulse(0.06)).toBe(1)
    expect(r3(pulse(0.24))).toBe(0.6)
    expect([0.15, 0.3, 0.5, 0.99].map(pulse)).toEqual([0, 0, 0, 0])
  })

  test('R133: 波紋は拍の 7 割の間だけ広がる', () => {
    expect(lookOf(0).ripple).toBe(0)
    expect(r3(lookOf(0.35).ripple)).toBe(0.5)
    expect(lookOf(0.7).ripple).toBeNull()
    expect(lookOf(0.9)).toEqual({ swell: 0, ripple: null })
  })

  test('R135: 動き出したノードは拍の初めから、続けて動くノードは速さが変わっても続きから進め、止まったノードは捨てる', () => {
    let phases = advance(new Map(), [{ id: 'main', bpm: 60 }], 50)
    expect(phases.get('main')).toBe(0)
    phases = advance(phases, [{ id: 'main', bpm: 60 }, { id: 'a1', bpm: 120 }], 500)
    expect(r3(phases.get('main'))).toBe(0.5)
    expect(phases.get('a1')).toBe(0) // 後から動き出したので拍がずれる
    phases = advance(phases, [{ id: 'main', bpm: 120 }], 500) // 速くなっても 0.5 から続ける。a1 は止まった
    expect(r3(phases.get('main'))).toBe(0.5) // 0.5 + 1 拍 = 1.5 → 0.5
    expect(phases.has('a1')).toBe(false)
    expect(r3(advance(phases, [{ id: 'main', bpm: 60 }], 250).get('main'))).toBe(0.75)
  })

  test('R138: 描く点が変わらない程度の違いでは、比べる鍵を変えない', () => {
    const a = { main: { swell: 0.5, ripple: 0.3 } }
    expect(beatKey({ main: { swell: 0.51, ripple: 0.301 } })).toBe(beatKey(a))
    expect(beatKey({ main: { swell: 0.7, ripple: 0.3 } })).not.toBe(beatKey(a))
    expect(beatKey({ main: { swell: 0.5, ripple: null } })).not.toBe(beatKey(a))
    expect(beatKey({ main: { swell: 0, ripple: null }, a1: { swell: 0, ripple: null } })).not.toBe(beatKey({ main: { swell: 0, ripple: null } }))
  })
})

describe('鼓動の描き方', () => {
  test('R132・R134: 鼓動させるノードにだけ、10 秒以内の呼び出しの経過を渡す', () => {
    expect(sc.nodes.find(n => n.id === 'main')?.beat).toEqual([1000, 2000])
    expect(sc.nodes.find(n => n.id === 'a1')?.beat).toEqual([])
    expect(sc.nodes.find(n => n.id === 'a2')?.beat).toBeUndefined()
    expect(sc.nodes.filter(n => n.kind === 'file').every(n => n.beat === undefined)).toBe(true)
  })

  test('R132・R136: 膨らむと円の点が増えるが、当たり判定とタグの置き場所は変えない', () => {
    const still = paint(sc, 60, view())
    const big = paint(sc, 60, view({ main: { swell: 1, ripple: null }, a1: { swell: 1, ripple: null } }))
    const claude = (p: Painted) => dotsOf(p).filter(d => d.color === 'claude').length
    const merged = (p: Painted) => dotsOf(p).filter(d => d.color === 'merged').length
    expect(claude(big)).toBeGreaterThan(claude(still))
    expect(merged(big)).toBeGreaterThan(merged(still))
    expect(big.owner).toEqual(still.owner)
    expect(lettersOf(big)).toEqual(lettersOf(still))
  })

  test('R133・R136: 波紋は空いた桁にだけノードの色で描き、後半は dim。線・文字・当たり判定は変えない', () => {
    const still = paint(sc, 60, view())
    const early = paint(sc, 60, view({ main: { swell: 0, ripple: 0.3 } }))
    const late = paint(sc, 60, view({ main: { swell: 0, ripple: 0.8 } }))
    const taken = new Set(dotsOf(still).map(where))
    const added = (p: Painted) => dotsOf(p).filter(d => !taken.has(where(d)))
    expect(added(early).length).toBeGreaterThan(0)
    expect(added(early).every(d => d.color === 'claude' && !d.isDim)).toBe(true)
    expect(added(late).length).toBeGreaterThan(0)
    expect(added(late).every(d => d.isDim)).toBe(true)
    // 前からあった点の桁（線・円）は、文字も色もそのまま
    const before = new Map(dotsOf(still).map(d => [where(d), `${d.text}${d.color}${d.isDim}`]))
    for (const d of dotsOf(early)) if (before.has(where(d))) expect(`${d.text}${d.color}${d.isDim}`).toBe(before.get(where(d)))
    expect(lettersOf(early)).toEqual(lettersOf(still))
    expect(early.owner).toEqual(still.owner)
  })

  test('R137: 動きを減らす設定では、鼓動も波紋も描かない', () => {
    const beats = { main: { swell: 1, ripple: 0.3 }, a1: { swell: 1, ripple: 0.3 } }
    expect(paint(sc, 60, view(beats, true))).toEqual(paint(sc, 60, view({}, true)))
  })
})
