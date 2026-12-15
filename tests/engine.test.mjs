import assert from 'node:assert/strict'
import test from 'node:test'
import { HIT_WINDOW_PRESETS } from '../src/config.js'
import { PHRASE_MS, PHRASES_PER_SECTION, PLAYABLE_PARTS, SECTION_MS, SONG_MS, phraseNotes } from '../src/engine/chart.js'
import { createEngine } from '../src/engine/engine.js'
import { PRESS_LOG_COLUMNS, pressLogToCsv } from '../src/engine/pressLog.js'

const press = (timeMs, lane) => ({ type: 'press', timeMs, lane })
const turn = (timeMs, direction = 1) => ({ type: 'turn', timeMs, direction })

function pressAll(engine, notes, shiftMs = 0) {
  for (const note of notes) engine.input(press(note.timeMs + shiftMs, note.lane))
}

const find = (engine, type, part) => engine.events.filter((e) => e.type === type && (part === undefined || e.part === part))

// Drums phrase 0 (Inhale): kick 0, snare 500, kick 1000, snare 1500, ... snare 3500.
const DRUMS_0 = phraseNotes('drums', 0)

test('window edges are inclusive for every timing preset', () => {
  const target = DRUMS_0[3]
  for (const windowMs of Object.values(HIT_WINDOW_PRESETS)) {
    for (const [offsetMs, expected] of [[-windowMs, 'hit'], [windowMs, 'hit'], [-windowMs - 1, 'extra'], [windowMs + 1, 'extra']]) {
      const engine = createEngine({ hitWindowMs: windowMs })
      pressAll(engine, DRUMS_0.slice(0, 3))
      engine.input(press(target.timeMs + offsetMs, target.lane))
      engine.advance(target.timeMs + 200)
      const row = engine.pressLog.at(-1)
      assert.equal(row.result, expected, windowMs + ' ms window, offset ' + offsetMs)
      if (expected === 'hit') assert.equal(row.timingErrorMs, offsetMs)
    }
    // Unplayed, the note is missed the moment its window closes.
    const late = createEngine({ hitWindowMs: windowMs })
    pressAll(late, DRUMS_0.slice(0, 3))
    late.advance(target.timeMs + 200)
    assert.deepEqual(find(late, 'break', 'drums').map((e) => [e.atMs, e.reason]), [[target.timeMs + windowMs, 'miss']])
  }
})

test('a clean phrase captures the part at its last hit and it plays until the section ends', () => {
  const engine = createEngine({ autoTurn: false })
  const last = DRUMS_0.at(-1)
  pressAll(engine, DRUMS_0.slice(0, -1))
  engine.input(press(last.timeMs - 20, last.lane)) // the last note, 20 ms early
  engine.advance(last.timeMs - 19)
  assert.deepEqual(find(engine, 'capture').map((e) => [e.part, e.atMs]), [['drums', last.timeMs - 20]])
  assert.equal(engine.state.parts.drums.status, 'captured')
  assert.equal(engine.isCapturedAt('drums', last.timeMs - 21), false)
  assert.equal(engine.isCapturedAt('drums', last.timeMs - 20), true)
  assert.equal(engine.isCapturedAt('drums', SECTION_MS - 1), true)
  assert.equal(engine.isCapturedAt('drums', SECTION_MS), false)
  assert.equal(engine.isCapturedAt('bass', last.timeMs), false)

  engine.input(press(4000, 1)) // presses on a live part are logged and change nothing
  engine.advance(SECTION_MS - 1)
  assert.equal(engine.pressLog.at(-1).result, 'captured')
  assert.equal(engine.isCapturedAt('drums', SECTION_MS - 1), true)
  engine.advance(SECTION_MS + 1)
  assert.equal(engine.state.parts.drums.status, 'idle')
  assert.equal(engine.isCapturedAt('drums', SECTION_MS + 100), false)
})

test('a miss costs the phrase but the part stays live and the next clean phrase captures', () => {
  const engine = createEngine({ autoTurn: false })
  pressAll(engine, DRUMS_0.filter((_, i) => i !== 2)) // skip the kick at 1000
  engine.advance(PHRASE_MS)
  assert.deepEqual(find(engine, 'break').map((e) => [e.part, e.atMs, e.reason]), [['drums', 1100, 'miss']])
  assert.equal(engine.state.parts.drums.status, 'idle')
  assert.equal(engine.state.parts.drums.lostPhrase, 0)
  assert.deepEqual(engine.pressLog.map((row) => row.result), Array(DRUMS_0.length - 1).fill('hit'), 'later notes still hit')
  assert.equal(engine.state.streak, DRUMS_0.length - 3)
  assert.equal(engine.state.misses, 1)
  assert.deepEqual(find(engine, 'capture'), [])

  pressAll(engine, phraseNotes('drums', 1))
  engine.advance(2 * PHRASE_MS)
  assert.deepEqual(find(engine, 'capture').map((e) => [e.part, e.atMs]), [['drums', phraseNotes('drums', 1).at(-1).timeMs]])
})

test('an off-window press resets streak and multiplier and loses the phrase', () => {
  const engine = createEngine({ autoTurn: false })
  pressAll(engine, phraseNotes('drums', 0))
  engine.input(turn(3900))
  pressAll(engine, phraseNotes('bass', 1).slice(0, 2))
  engine.advance(5100)
  assert.equal(engine.state.multiplier, 2)
  assert.equal(engine.state.streak, DRUMS_0.length + 2)
  engine.input(press(5200, 3)) // nothing near
  pressAll(engine, phraseNotes('bass', 1).slice(2))
  engine.advance(2 * PHRASE_MS)
  assert.deepEqual(find(engine, 'break').map((e) => [e.part, e.atMs, e.reason, e.near]), [['bass', 5200, 'extra', null]])
  assert.equal(engine.state.multiplier, 1)
  assert.equal(engine.state.bestStreak, DRUMS_0.length + 2)
  assert.equal(find(engine, 'capture', 'bass').length, 0)
  assert.equal(engine.state.parts.bass.status, 'idle')
})

test('an off-window press spends the nearest note only when it is on the same lane', () => {
  // The snare at 500 is 150 ms from a press at 350, the kick at 0 is 350 ms away.
  const sameLane = createEngine({ autoTurn: false })
  sameLane.input(press(0, 1))
  sameLane.input(press(350, 2))
  sameLane.advance(900)
  assert.deepEqual(find(sameLane, 'break').map((e) => [e.atMs, e.reason, e.near]), [[350, 'extra', { deltaMs: -150, lane: 2 }]])
  assert.deepEqual(Object.keys(sameLane.state.spentNotes), [String(DRUMS_0[1].id)])

  // Aimed with the wrong button: the nearest note is on lane 2, so nothing is spent
  // and that note is still missed when its window closes.
  const otherLane = createEngine({ autoTurn: false })
  otherLane.input(press(0, 1))
  otherLane.input(press(350, 1))
  otherLane.advance(900)
  assert.deepEqual(find(otherLane, 'break').map((e) => [e.atMs, e.reason, e.near]), [
    [350, 'extra', { deltaMs: -150, lane: 2 }],
    [600, 'miss', null],
  ])
  assert.deepEqual(otherLane.state.spentNotes, {})

  // A closer note on another lane wins over a farther one on the pressed lane.
  // Breathe bass: root 96000, root 96250, octave 96500. Lane 3 at 96340 is aimed between them.
  const closer = createEngine({ autoTurn: false, selected: 'bass' })
  closer.advance(3 * SECTION_MS)
  closer.input(press(96000, 1))
  closer.input(press(96340, 3))
  closer.advance(96700)
  assert.deepEqual(find(closer, 'break').slice(-3).map((e) => [e.atMs, e.reason, e.near]), [
    [96340, 'extra', { deltaMs: 90, lane: 1 }],
    [96350, 'miss', null],
    [96600, 'miss', null],
  ])
  assert.deepEqual(closer.state.spentNotes, {})
})

test('turns take effect at once and notes already passing are not held against you', () => {
  const engine = createEngine({ autoTurn: false })
  engine.input(press(0, 1))
  engine.input(turn(1940)) // bass root at 2000 opens at 1900, before the turn
  engine.advance(2500)
  assert.equal(engine.selected, 'bass')
  assert.deepEqual(find(engine, 'break', 'bass'), [])
  assert.deepEqual(find(engine, 'turn').map((e) => [e.atMs, e.direction, e.to, e.auto]), [[1940, 1, 'bass', false]])

  const tie = createEngine({ autoTurn: false })
  tie.input(press(2000, 1))
  tie.input(turn(2000)) // same millisecond: the turn is applied before the press
  tie.advance(2100)
  assert.deepEqual(tie.pressLog[0], { songTimeMs: 2000, button: 1, part: 'bass', timingErrorMs: 0, result: 'hit' })

  const left = createEngine({ autoTurn: false })
  left.input(turn(10, -1))
  left.input(turn(20, -1))
  left.advance(30)
  assert.equal(left.selected, 'keys')
})

test('automatic switching stays on the next playable part despite manual input', () => {
  const engine = createEngine()
  engine.input(turn(0))
  pressAll(engine, DRUMS_0)
  engine.advance(3600)
  assert.equal(engine.selected, 'bass')
  // The old 400 ms guard let this left turn land back on the looping drums.
  assert.equal(engine.input(turn(3950, -1)), false)
  pressAll(engine, phraseNotes('bass', 1))
  engine.advance(8000)
  assert.deepEqual(find(engine, 'capture').map((e) => e.part), ['drums', 'bass'])
  assert.equal(engine.selected, 'keys')
  assert.ok(engine.pressLog.every((row) => row.result === 'hit'))
  assert.deepEqual(find(engine, 'break'), [])
  assert.deepEqual(find(engine, 'turn').map((e) => [e.to, e.auto]), [['bass', true], ['keys', true]])
})

test('auto-turn from any starting part stops at a full band and resumes after reset', () => {
  for (const start of PLAYABLE_PARTS.keys()) {
    const order = PLAYABLE_PARTS.slice(start).concat(PLAYABLE_PARTS.slice(0, start))
    const engine = createEngine({ selected: order[0] })
    for (const [k, part] of order.entries()) pressAll(engine, phraseNotes(part, k))
    engine.input(turn(SECTION_MS - 1))
    engine.advance(SECTION_MS)
    assert.deepEqual(find(engine, 'turn').map((e) => e.to), order.slice(1))
    assert.equal(engine.state.fullBands, 1)
    pressAll(engine, phraseNotes(order.at(-1), PHRASES_PER_SECTION))
    engine.advance(SECTION_MS + PHRASE_MS)
    assert.equal(engine.state.captures, 5)
    assert.equal(engine.selected, order[0])
  }
})

test('manual mode waits for a turn and skips looping parts in either direction', () => {
  const engine = createEngine({ autoTurn: false })
  pressAll(engine, DRUMS_0)
  engine.advance(3600)
  assert.equal(engine.selected, 'drums')
  assert.deepEqual(find(engine, 'turn'), [])
  engine.input(turn(3700)) // drums to bass
  engine.input(turn(3800, -1)) // skip drums to lead
  engine.input(turn(3900)) // skip drums to bass
  pressAll(engine, phraseNotes('bass', 1))
  engine.input(turn(7800)) // keys
  pressAll(engine, phraseNotes('keys', 2))
  engine.input(turn(11800)) // lead
  engine.input(turn(11900, -1)) // lead is the only playable part
  pressAll(engine, phraseNotes('lead', 3))
  engine.input(turn(20000)) // full band
  engine.advance(SECTION_MS)
  assert.deepEqual(find(engine, 'turn').map((e) => [e.direction, e.to, e.auto]), [
    [1, 'bass', false], [-2, 'lead', false], [2, 'bass', false], [1, 'keys', false], [1, 'lead', false],
  ])
  assert.equal(engine.state.fullBands, 1)
  assert.equal(engine.state.misses, 0)
})

test('scoring: hit points times the multiplier, capture bonus per phrase note, and the full band', () => {
  const engine = createEngine({ autoTurn: false })
  pressAll(engine, DRUMS_0.slice(0, -1))
  engine.advance(3400)
  assert.equal(engine.state.score, 7 * 10)
  engine.input(press(3500 + 26, 2)) // last note, 26 ms late: not perfect, then captured
  engine.advance(3600)
  assert.equal(engine.state.multiplier, 2)
  assert.equal(engine.state.score, 7 * 10 + 6 + 25 * DRUMS_0.length * 2)
  engine.input(turn(3900))
  pressAll(engine, phraseNotes('bass', 1), 25) // 25 ms late still scores as perfect
  engine.advance(2 * PHRASE_MS)
  const bass = phraseNotes('bass', 1).length
  assert.equal(engine.state.multiplier, 3)
  assert.equal(engine.state.score, 7 * 10 + 6 + 25 * DRUMS_0.length * 2 + bass * 10 * 2 + 25 * bass * 3)
  assert.equal(engine.state.hits, DRUMS_0.length + bass)

  // The multiplier stops at 4, and all four parts alive adds 1000.
  const band = createEngine()
  for (const [k, part] of ['drums', 'bass', 'keys', 'lead'].entries()) pressAll(band, phraseNotes(part, k))
  band.advance(4 * PHRASE_MS)
  assert.equal(band.state.multiplier, 4)
  const capturePoints = ['drums', 'bass', 'keys', 'lead'].reduce((sum, part, k) => sum + 25 * phraseNotes(part, k).length * Math.min(4, k + 2), 0)
  const hitPoints = ['drums', 'bass', 'keys', 'lead'].reduce((sum, part, k) => sum + 10 * phraseNotes(part, k).length * (k + 1), 0)
  assert.equal(band.state.score, hitPoints + capturePoints + 1000)
})

test('every section start resets all four parts and the last phrase ends the song', () => {
  const engine = createEngine()
  for (const [k, part] of ['drums', 'bass', 'keys', 'lead'].entries()) pressAll(engine, phraseNotes(part, k))
  engine.advance(SECTION_MS - 1)
  assert.ok(Object.values(engine.state.parts).every((p) => p.status === 'captured'))
  engine.advance(SECTION_MS + 1)
  assert.ok(Object.values(engine.state.parts).every((p) => p.status === 'idle' && p.availableFromMs === SECTION_MS))
  engine.advance(SONG_MS + 1)
  assert.deepEqual(find(engine, 'reset').map((e) => [e.atMs, e.section, e.full]), [
    [SECTION_MS, 1, true], [2 * SECTION_MS, 2, false], [3 * SECTION_MS, 3, false], [SONG_MS, 4, false],
  ])
  assert.deepEqual(find(engine, 'done').map((e) => e.atMs), [SONG_MS])
  assert.equal(engine.state.done, true)
  engine.input(press(SONG_MS + 2, 1)) // nothing after the end is judged
  engine.advance(SONG_MS + 10)
  assert.equal(engine.events.at(-1).type, 'done')
})

test('an early hit on a section downbeat still counts toward the first phrase', () => {
  const engine = createEngine({ autoTurn: false })
  engine.advance(SECTION_MS - 100)
  const notes = phraseNotes('drums', 8)
  engine.input(press(notes[0].timeMs - 40, notes[0].lane)) // 40 ms before the section starts
  pressAll(engine, notes.slice(1))
  engine.advance(SECTION_MS + PHRASE_MS)
  assert.deepEqual(find(engine, 'capture').map((e) => [e.part, e.atMs]), [['drums', notes.at(-1).timeMs]])
})

test('a late press is judged at its timestamp and undoes a provisional miss', () => {
  const engine = createEngine({ autoTurn: false })
  engine.input(press(0, 1))
  engine.advance(700)
  assert.deepEqual(engine.drainEvents().map((e) => [e.type, e.atMs]), [['hit', 0], ['break', 600]])
  engine.input(press(510, 2)) // arrives after its note's window closed
  assert.deepEqual(find(engine, 'break'), [])
  assert.deepEqual(engine.drainEvents().map((e) => [e.type, e.atMs, e.errorMs]), [['hit', 510, 10]])
  assert.deepEqual(engine.drainEvents(), [])
  assert.equal(engine.clockMs, 700)
})

test('every press produces one complete log row and the log exports as CSV', () => {
  const engine = createEngine({ autoTurn: false })
  pressAll(engine, DRUMS_0)
  engine.input(press(3600, 2))
  engine.input(turn(3900))
  engine.input(press(4100, 3))
  engine.advance(4200)
  assert.equal(engine.pressLog.length, DRUMS_0.length + 2)
  for (const row of engine.pressLog) assert.deepEqual(Object.keys(row), PRESS_LOG_COLUMNS)
  const lines = pressLogToCsv(engine.pressLog).trimEnd().split('\n')
  assert.equal(lines[0], 'songTimeMs,button,part,timingErrorMs,result')
  assert.equal(lines.length, engine.pressLog.length + 1)
  assert.equal(lines[1], '0,1,drums,0,hit')
  assert.equal(lines.at(-2), '3600,2,drums,,captured')
  assert.equal(lines.at(-1), '4100,3,bass,,extra')
  assert.equal(pressLogToCsv([{ songTimeMs: 1.23456, button: 1, part: 'a,"b"', timingErrorMs: -0.5, result: 'hit' }]),
    'songTimeMs,button,part,timingErrorMs,result\n1.235,1,"a,""b""",-0.5,hit\n')
})
