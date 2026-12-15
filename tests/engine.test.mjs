import assert from 'node:assert/strict'
import test from 'node:test'
import { phraseNotes } from '../src/engine/chart.js'
import { createEngine } from '../src/engine/engine.js'
import { PRESS_LOG_COLUMNS, pressLogToCsv } from '../src/engine/pressLog.js'

const press = (timeMs, lane) => ({ type: 'press', timeMs, lane })
const switchTo = (timeMs, direction = 1) => ({ type: 'switch', timeMs, direction })

function pressAll(engine, notes, shiftMs = 0) {
  for (const note of notes) engine.input(press(note.timeMs + shiftMs, note.lane))
}

const find = (engine, type, part) => engine.events.filter((e) => e.type === type && (part === undefined || e.part === part))

/** Drums phrase 0 played in full, switch at 3100, bass downbeat at 3200: the basic handoff. */
function handoff() {
  const engine = createEngine()
  pressAll(engine, phraseNotes('drums', 0))
  engine.input(switchTo(3100))
  engine.input(press(3200, 1))
  return engine
}

test('a press within 60 ms of a note is a hit and 61 ms is not, on both edges', () => {
  const notes = phraseNotes('drums', 0)
  const target = notes[3]
  for (const [offsetMs, expected] of [[-60, 'hit'], [60, 'hit'], [-61, 'extra'], [61, 'broken']]) {
    const engine = createEngine()
    pressAll(engine, notes.slice(0, 3))
    engine.input(press(target.timeMs + offsetMs, target.lane))
    engine.advance(target.timeMs + 100)
    const row = engine.pressLog.at(-1)
    assert.equal(row.result, expected, 'offset ' + offsetMs)
    if (expected === 'hit') assert.equal(row.timingErrorMs, offsetMs)
  }
  // At +61 ms the note had already missed when its window closed at +60 ms.
  const late = createEngine()
  pressAll(late, notes.slice(0, 3))
  late.advance(target.timeMs + 100)
  assert.deepEqual(find(late, 'break', 'drums').map((e) => [e.atMs, e.reason]), [[target.timeMs + 60, 'miss']])
})

test('the earliest unplayed note on that button wins and no note is hit twice', () => {
  const engine = createEngine({ hitWindowMs: 150 })
  engine.input(switchTo(0)) // leave drums unjudged until just before two close snare notes
  engine.input(switchTo(11650))
  for (let i = 0; i < 3; i++) engine.input(press(11700, 2))
  engine.advance(12000)
  const rows = engine.pressLog.filter((row) => row.part === 'drums')
  assert.deepEqual(rows.map((row) => [row.result, row.timingErrorMs]), [['hit', 100], ['hit', -100], ['extra', null]])

  const twice = createEngine()
  twice.input(press(0, 1))
  twice.input(press(10, 1))
  twice.advance(100)
  assert.deepEqual(twice.pressLog.map((row) => row.result), ['hit', 'extra'])
})

test('a switch changes the target immediately and a press 1 ms earlier stays on the old part', () => {
  const early = createEngine()
  early.input(switchTo(3100))
  early.input(press(3160, 1))
  early.advance(3300)
  assert.deepEqual(early.pressLog[0], { songTimeMs: 3160, button: 1, part: 'bass', timingErrorMs: -40, result: 'hit' })

  const before = createEngine()
  const drums = phraseNotes('drums', 0)
  pressAll(before, drums.slice(0, -1))
  before.input(switchTo(3000)) // arrives first, but sorts after the press below
  before.input(press(2999, drums.at(-1).lane))
  before.advance(3100)
  assert.deepEqual(before.pressLog.at(-1), { songTimeMs: 2999, button: 3, part: 'drums', timingErrorMs: -1, result: 'hit' })

  const tie = createEngine()
  tie.input(press(3160, 1))
  tie.input(switchTo(3160)) // same millisecond: switch is applied before press
  tie.advance(3300)
  assert.equal(tie.pressLog[0].part, 'bass')
  assert.equal(tie.pressLog[0].result, 'hit')
})

test('the 200 ms handoff hits both parts and the drums keep playing once captured', () => {
  const engine = handoff()
  engine.advance(3300)
  assert.deepEqual(engine.pressLog.slice(-2).map((row) => [row.part, row.result]), [['drums', 'hit'], ['bass', 'hit']])
  assert.deepEqual(find(engine, 'capture').map((e) => [e.part, e.atMs]), [['drums', 3200]])
  assert.equal(engine.partStatus('drums'), 'captured')
  assert.equal(engine.isCapturedAt('drums', 3400), true)
  assert.equal(engine.streak, phraseNotes('drums', 0).length + 1)

  pressAll(engine, phraseNotes('bass', 1).slice(1))
  engine.input(press(6500, 2)) // on captured bass after its capture: logged, harmless
  engine.advance(6600)
  assert.deepEqual(find(engine, 'capture').map((e) => [e.part, e.atMs]), [['drums', 3200], ['bass', 6400]])
  assert.equal(engine.pressLog.at(-1).result, 'captured')
  assert.equal(find(engine, 'break').length, 0)
})

test('capture is decided at the boundary, even after switching away from a finished phrase', () => {
  const engine = createEngine()
  pressAll(engine, phraseNotes('drums', 0))
  engine.input(switchTo(3050))
  engine.advance(3199)
  assert.equal(engine.partStatus('drums'), 'active') // a hit makes the phrase active
  assert.equal(engine.isCapturedAt('drums', 3199), false)
  assert.equal(engine.isCapturedAt('drums', 3200), true) // the scheduler can look ahead
  engine.advance(3201)
  assert.equal(engine.partStatus('drums'), 'captured')
})

test('unselected parts are never judged and a phrase missing notes is simply not captured', () => {
  const engine = createEngine()
  pressAll(engine, phraseNotes('drums', 0).filter((note) => note.timeMs < 900))
  engine.input(switchTo(900)) // drums are left mid-phrase; bass is joined after two notes
  pressAll(engine, phraseNotes('bass', 0).filter((note) => note.timeMs > 900))
  engine.advance(3250)
  assert.deepEqual(find(engine, 'break'), [])
  assert.deepEqual(find(engine, 'capture'), [])
  assert.equal(engine.partStatus('drums'), 'idle')
})

test('a missed second-to-last bass note breaks bass only and it recovers at the next boundary', () => {
  const engine = handoff()
  const bass = phraseNotes('bass', 1)
  const missed = bass.at(-2)
  pressAll(engine, bass.slice(1, -2))
  pressAll(engine, bass.slice(-1)) // the last note is pressed while broken
  engine.advance(6100)
  const decisionMs = missed.timeMs + 60
  assert.deepEqual(find(engine, 'break').map((e) => [e.part, e.atMs, e.reason]), [['bass', decisionMs, 'miss']])
  assert.deepEqual(find(engine, 'gainRamp').map((e) => [e.part, e.atMs, e.to, e.durationMs]), [
    ['bass', decisionMs, 0, 80],
    ['bass', 6400, 1, 80],
  ])
  assert.equal(engine.streak, 0)
  assert.equal(engine.partStatus('bass'), 'broken')
  assert.equal(engine.partStatus('drums'), 'captured')
  assert.equal(engine.isCapturedAt('drums', 6000), true)
  assert.equal(engine.pressLog.at(-1).result, 'broken')

  engine.advance(6500)
  assert.deepEqual(find(engine, 'recover').map((e) => [e.part, e.atMs]), [['bass', 6400]])
  assert.equal(engine.partStatus('bass'), 'active')
  assert.equal(engine.partStatus('drums'), 'captured')
})

test('an extra press breaks only the selected part at the moment of the press', () => {
  const engine = handoff()
  engine.input(press(3400, 2))
  engine.advance(3500)
  assert.deepEqual(engine.pressLog.at(-1), { songTimeMs: 3400, button: 2, part: 'bass', timingErrorMs: null, result: 'extra' })
  assert.deepEqual(find(engine, 'gainRamp').map((e) => [e.part, e.atMs, e.to]), [['bass', 3400, 0], ['bass', 6400, 1]])
  assert.equal(engine.partStatus('drums'), 'captured')
  assert.equal(engine.streak, 0)
})

test('bar 1 of each loop pass resets drums and bass to idle at starting level', () => {
  const engine = createEngine()
  pressAll(engine, phraseNotes('drums', 0))
  engine.input(switchTo(3100)) // then never play bass: it breaks and recovers each phrase
  engine.advance(12700)
  assert.equal(engine.isCapturedAt('drums', 12799), true)
  assert.equal(engine.isCapturedAt('drums', 12800), false)
  const lastRestore = find(engine, 'gainRamp', 'bass').at(-1)
  assert.deepEqual([lastRestore.atMs, lastRestore.to], [12800, 1])

  engine.advance(12900)
  assert.deepEqual(find(engine, 'reset').map((e) => e.atMs), [12800])
  assert.equal(engine.partStatus('drums'), 'idle')
  assert.equal(engine.partStatus('bass'), 'active')
  assert.equal(find(engine, 'gainRamp', 'drums').length, 0)
})

test('restart resets parts, clears the streak, and starts bar 1 one bar later', () => {
  const run = (lateDelivery) => {
    const engine = createEngine()
    pressAll(engine, phraseNotes('drums', 0))
    engine.input(switchTo(3100))
    engine.input(press(3400, 2)) // bass breaks
    engine.advance(lateDelivery ? 4500 : 3900)
    engine.input({ type: 'restart', timeMs: 4000 })
    engine.advance(4100)
    engine.input(press(5600, 1)) // bass downbeat of the new section
    engine.advance(5700)
    return engine
  }
  const engine = run(false)
  assert.equal(engine.originMs, 5600)
  assert.equal(engine.partStatus('drums'), 'idle')
  assert.equal(engine.isCapturedAt('drums', 4100), false)
  assert.deepEqual(find(engine, 'restart').map((e) => [e.atMs, e.originMs]), [[4000, 5600]])
  assert.deepEqual(find(engine, 'gainRamp', 'bass').at(-1), { type: 'gainRamp', part: 'bass', atMs: 4000, to: 1, durationMs: 80 })
  assert.deepEqual(engine.pressLog.at(-1), { songTimeMs: 5600, button: 1, part: 'bass', timingErrorMs: 0, result: 'hit' })
  assert.equal(engine.streak, 1)

  const late = run(true)
  assert.deepEqual(late.events, engine.events)
  assert.deepEqual(late.pressLog, engine.pressLog)
})

test('a late switch and press are judged at their timestamps, not on arrival', () => {
  const engine = createEngine()
  pressAll(engine, phraseNotes('drums', 0))
  engine.advance(3400)
  engine.input(press(3200, 1))
  engine.input(switchTo(3100))
  assert.deepEqual(engine.pressLog.at(-1), { songTimeMs: 3200, button: 1, part: 'bass', timingErrorMs: 0, result: 'hit' })
  assert.equal(engine.clockMs, 3400)
})

test('a held-back press undoes a provisional miss and the audio gets a correcting ramp', () => {
  const engine = createEngine()
  engine.input(switchTo(3100))
  engine.advance(3400)
  assert.deepEqual(engine.drainEvents().filter((e) => e.part === 'bass').map((e) => [e.type, e.atMs, e.to]), [
    ['break', 3260, undefined],
    ['gainRamp', 3260, 0],
    ['gainRamp', 6400, 1],
  ])
  engine.input(press(3210, 1))
  assert.deepEqual(find(engine, 'break', 'bass'), [])
  assert.deepEqual(engine.drainEvents().map((e) => [e.type, e.part, e.atMs, e.to]), [
    ['hit', 'bass', 3210, undefined],
    ['gainRamp', 'bass', 3400, 1],
  ])
  assert.deepEqual(engine.drainEvents(), [])
})

test('every press produces one complete log row and the log exports as CSV', () => {
  const engine = handoff()
  engine.input(press(3400, 2))
  engine.input(press(3500, 3))
  engine.advance(3600)
  for (const row of engine.pressLog) assert.deepEqual(Object.keys(row), PRESS_LOG_COLUMNS)
  const csv = pressLogToCsv(engine.pressLog)
  const lines = csv.trimEnd().split('\n')
  assert.equal(lines[0], 'songTimeMs,button,part,timingErrorMs,result')
  assert.equal(lines.length, engine.pressLog.length + 1)
  assert.equal(lines.at(-2), '3400,2,bass,,extra')
  assert.equal(lines.at(-1), '3500,3,bass,,broken')
  assert.equal(pressLogToCsv([{ songTimeMs: 1.23456, button: 1, part: 'a,"b"', timingErrorMs: -0.5, result: 'hit' }]),
    'songTimeMs,button,part,timingErrorMs,result\n1.235,1,"a,""b""",-0.5,hit\n')
})
