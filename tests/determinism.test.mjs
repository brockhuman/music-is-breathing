import assert from 'node:assert/strict'
import test from 'node:test'
import { PHRASE_COUNT, PHRASE_MS, PHRASES_PER_SECTION, PLAYABLE_PARTS, SONG_MS, phraseNotes } from '../src/engine/chart.js'
import { createEngine } from '../src/engine/engine.js'

// Two scripted performances of the whole song. Presses carry deterministic
// jitter within the hit window; a few skip a note or add an extra press.
function jitterSource() {
  let seed = 7
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return Math.round((seed / 2147483648) * 90 - 45) // -45..45 ms
  }
}

// Manual turning: phrase k plays part k mod 4, then turns right 200 ms before the next phrase.
function manualScript() {
  const jitter = jitterSource()
  const inputs = []
  for (let k = 0; k < PHRASE_COUNT; k++) {
    phraseNotes(PLAYABLE_PARTS[k % 4], k).forEach((note, i) => {
      if (k % 7 === 3 && i === 2) return // a missed note
      inputs.push({ type: 'press', timeMs: note.timeMs + jitter(), lane: note.lane })
    })
    if (k % 5 === 2) inputs.push({ type: 'press', timeMs: k * PHRASE_MS + 1300, lane: 2 }) // an extra press
    inputs.push({ type: 'turn', timeMs: (k + 1) * PHRASE_MS - 200, direction: 1 })
  }
  return inputs.sort((a, b) => a.timeMs - b.timeMs)
}

// Auto-turn: the first four phrases of each section play drums, bass, keys, lead,
// each capture turns to the next part, and one manual turn returns to drums before
// the next section. The last section has a missed bass note.
function autoScript() {
  const jitter = jitterSource()
  const inputs = []
  for (let k = 0; k < PHRASE_COUNT; k++) {
    const slot = k % PHRASES_PER_SECTION
    if (slot < 4) {
      phraseNotes(PLAYABLE_PARTS[slot], k).forEach((note, i) => {
        if (k === 25 && i === 1) return
        inputs.push({ type: 'press', timeMs: note.timeMs + jitter(), lane: note.lane })
      })
    }
    if (slot === PHRASES_PER_SECTION - 1) inputs.push({ type: 'turn', timeMs: (k + 1) * PHRASE_MS - 200, direction: 1 })
  }
  return inputs.sort((a, b) => a.timeMs - b.timeMs)
}

const END_MS = SONG_MS + 500
// 250 ms each: one across the drums capture at the end of phrase 0, one across the keys downbeat at 8000 ms.
const STALLS = [{ fromMs: 3400, toMs: 3650 }, { fromMs: 7880, toMs: 8130 }]

function ticks(fps, stalls = []) {
  const times = []
  for (let i = 0; i * (1000 / fps) <= END_MS + 1000 / fps; i++) {
    const t = i * (1000 / fps)
    if (!stalls.some((s) => t > s.fromMs && t < s.toMs)) times.push(t)
  }
  return times
}

// Each tick advances the clock, then delivers every input whose timestamp has
// passed: inputs always arrive on the tick after they happened, so they are late.
function play(script, options, tickTimes) {
  const engine = createEngine(options)
  const provisionalBreaks = new Set()
  let next = 0
  for (const t of tickTimes) {
    engine.advance(t)
    for (const e of engine.events) if (e.type === 'break') provisionalBreaks.add(e.part + '@' + e.atMs)
    while (next < script.length && script[next].timeMs <= t) engine.input(script[next++])
    engine.drainEvents()
  }
  engine.advance(END_MS)
  const finalBreaks = new Set(engine.events.filter((e) => e.type === 'break').map((e) => e.part + '@' + e.atMs))
  return { engine, retracted: [...provisionalBreaks].filter((key) => !finalBreaks.has(key)) }
}

function reference(script, options) {
  const engine = createEngine(options)
  for (const input of script) engine.input(input)
  engine.advance(END_MS)
  return engine
}

const outcome = (engine) => ({ pressLog: engine.pressLog, events: engine.events, state: engine.state })

for (const [name, script, options] of [
  ['manual turns', manualScript(), { autoTurn: false }],
  ['auto-turn', autoScript(), { autoTurn: true }],
]) {
  test(name + ': the script exercises every kind of decision', () => {
    const engine = reference(script, options)
    const types = new Set(engine.events.map((e) => e.type))
    for (const type of ['hit', 'capture', 'full', 'break', 'turn', 'reset', 'done']) assert.ok(types.has(type), 'script exercises ' + type)
    assert.equal(engine.state.done, true)
    assert.ok(engine.state.captures >= 8, engine.state.captures + " captures")
  })

  test(name + ': 60 fps, 120 fps, and 250 ms stalls all produce identical decisions', () => {
    const expected = outcome(reference(script, options))
    const at60 = play(script, options, ticks(60))
    const at120 = play(script, options, ticks(120))
    const stalled = play(script, options, ticks(60, STALLS))

    // The stall held back the keys downbeat past its miss deadline: the engine
    // first judged it a miss, then rolled back when the press arrived.
    assert.ok(stalled.retracted.includes('keys@8100'), 'retracted ' + stalled.retracted)

    assert.deepEqual(outcome(at60.engine), expected)
    assert.deepEqual(outcome(at120.engine), expected)
    assert.deepEqual(outcome(stalled.engine), expected)
  })
}

test('auto-turn: the drums capture and its turn land inside the first stall', () => {
  const engine = reference(autoScript(), { autoTurn: true })
  const capture = engine.events.find((e) => e.type === 'capture')
  const firstTurn = engine.events.find((e) => e.type === 'turn')
  assert.equal(capture.part, 'drums')
  assert.ok(capture.atMs > STALLS[0].fromMs && capture.atMs < STALLS[0].toMs, 'captured at ' + capture.atMs)
  assert.deepEqual([firstTurn.atMs, firstTurn.to, firstTurn.auto], [capture.atMs, 'bass', true])
})
