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

// Each section starts on the instrument that completed the previous one.
// A manual player turns 200 ms before each new part. The last section includes
// a missed note and an extra press so the script exercises recovery too.
function songScript(manual = false) {
  const jitter = jitterSource()
  const inputs = []
  let part = 0
  for (let k = 0; k < PHRASE_COUNT; k++) {
    const slot = k % PHRASES_PER_SECTION
    if (slot >= PLAYABLE_PARTS.length) continue
    if (slot > 0) {
      if (manual) inputs.push({ type: 'turn', timeMs: k * PHRASE_MS - 200, direction: 1 })
      part = (part + 1) % PLAYABLE_PARTS.length
    }
    phraseNotes(PLAYABLE_PARTS[part], k).forEach((note, i) => {
      if (k === 25 && i === 1) return
      // A press just before a section reset still belongs to the old loop.
      const timeMs = Math.max(k * PHRASE_MS, note.timeMs + jitter())
      inputs.push({ type: 'press', timeMs, lane: note.lane })
    })
    if (k === 27) inputs.push({ type: 'press', timeMs: k * PHRASE_MS + 1300, lane: 2 })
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
  ['manual turns', songScript(true), { autoTurn: false }],
  ['auto-turn', songScript(), { autoTurn: true }],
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
  const engine = reference(songScript(), { autoTurn: true })
  const capture = engine.events.find((e) => e.type === 'capture')
  const firstTurn = engine.events.find((e) => e.type === 'turn')
  assert.equal(capture.part, 'drums')
  assert.ok(capture.atMs > STALLS[0].fromMs && capture.atMs < STALLS[0].toMs, 'captured at ' + capture.atMs)
  assert.deepEqual([firstTurn.atMs, firstTurn.to, firstTurn.auto], [capture.atMs, 'bass', true])
})

test('late turn inputs cannot change a full automatic run, even across a stall', () => {
  const song = songScript()
  const expected = outcome(reference(song, {}))
  const turns = song.map(({ timeMs }, i) => ({ type: 'turn', direction: i % 2 ? -1 : 1, timeMs: timeMs + 1 }))
  const noisy = song.concat(turns).sort((a, b) => a.timeMs - b.timeMs)
  for (const times of [ticks(60), ticks(120), ticks(60, STALLS)]) {
    assert.deepEqual(outcome(play(noisy, {}, times).engine), expected)
  }
})
