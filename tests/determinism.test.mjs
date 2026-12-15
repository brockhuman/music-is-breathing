import assert from 'node:assert/strict'
import test from 'node:test'
import { PHRASE_MS, phraseNotes } from '../src/engine/chart.js'
import { createEngine } from '../src/engine/engine.js'

// One scripted performance: 20 drum-to-bass handoffs over 40 phrases (10 loop
// passes, so it crosses nine section resets). Each cycle plays a full drum
// phrase, switches to bass on the 'and' of 4 + 100 ms, plays the bass phrase,
// then switches back to drums. Presses carry deterministic jitter within the
// hit window; some cycles skip a bass note or add an extra bass press.
function buildScript() {
  let seed = 7
  const jitter = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return Math.round((seed / 2147483648) * 90 - 45) // -45..45 ms
  }
  const inputs = []
  for (let cycle = 0; cycle < 20; cycle++) {
    const drumPhrase = cycle * 2
    const bassStart = (drumPhrase + 1) * PHRASE_MS
    for (const note of phraseNotes('drums', drumPhrase)) inputs.push({ type: 'press', timeMs: note.timeMs + jitter(), lane: note.lane })
    inputs.push({ type: 'switch', timeMs: bassStart - 100, direction: 1 })
    phraseNotes('bass', drumPhrase + 1).forEach((note, i) => {
      if (cycle % 7 === 3 && i === 3) return // a missed bass note
      inputs.push({ type: 'press', timeMs: note.timeMs + jitter(), lane: note.lane })
    })
    if (cycle % 5 === 2) inputs.push({ type: 'press', timeMs: bassStart + 1300, lane: 2 }) // an extra press
    inputs.push({ type: 'switch', timeMs: bassStart + PHRASE_MS - 300, direction: -1 })
  }
  // Inputs are delivered in the order they happen, as a player would make them.
  return inputs.sort((a, b) => a.timeMs - b.timeMs)
}

const SCRIPT = buildScript()
const END_MS = 40 * PHRASE_MS + 500
const STALL = { fromMs: 22350, toMs: 22600 } // 250 ms, spanning the bass downbeat at 22 400 ms

function ticks(fps, stall) {
  const times = []
  for (let i = 0; i * (1000 / fps) <= END_MS + 1000 / fps; i++) {
    const t = i * (1000 / fps)
    if (!stall || t <= stall.fromMs || t >= stall.toMs) times.push(t)
  }
  return times
}

// Each tick advances the clock, then delivers every input whose timestamp has
// passed: inputs always arrive on the tick after they happened, so they are late.
function play(tickTimes) {
  const engine = createEngine()
  const provisionalBreaks = new Set()
  let next = 0
  for (const t of tickTimes) {
    engine.advance(t)
    for (const e of engine.events) if (e.type === 'break') provisionalBreaks.add(e.part + '@' + e.atMs)
    while (next < SCRIPT.length && SCRIPT[next].timeMs <= t) engine.input(SCRIPT[next++])
    engine.drainEvents()
  }
  engine.advance(END_MS)
  const finalBreaks = new Set(engine.events.filter((e) => e.type === 'break').map((e) => e.part + '@' + e.atMs))
  return { engine, retracted: [...provisionalBreaks].filter((key) => !finalBreaks.has(key)) }
}

function outcome(engine) {
  return {
    pressLog: engine.pressLog,
    events: engine.events,
    selected: engine.selected,
    streak: engine.streak,
    status: { drums: engine.partStatus('drums'), bass: engine.partStatus('bass') },
  }
}

test('the script contains 20 drum-to-bass handoffs, judged ones included', () => {
  const reference = createEngine()
  for (const input of SCRIPT) reference.input(input)
  reference.advance(END_MS)
  const rows = reference.pressLog
  const handoffs = []
  for (let i = 1; i < rows.length; i++) {
    const [drum, bass] = [rows[i - 1], rows[i]]
    const downbeatMs = Math.round(bass.songTimeMs / PHRASE_MS) * PHRASE_MS
    if (drum.part === 'drums' && bass.part === 'bass' && Math.abs(bass.songTimeMs - downbeatMs) <= 60 &&
        Math.abs(downbeatMs - 200 - drum.songTimeMs) <= 60) handoffs.push(drum.result + '>' + bass.result)
  }
  assert.equal(handoffs.length, 20)
  // The first handoff of each loop pass is judged; the second plays over parts already captured.
  assert.ok(handoffs.filter((h) => h === 'hit>hit').length >= 10)
  const types = new Set(reference.events.map((e) => e.type))
  for (const type of ['capture', 'break', 'recover', 'reset']) assert.ok(types.has(type), 'script exercises ' + type)
})

test('60 fps, 120 fps, and a 250 ms stall all produce identical decisions', () => {
  const reference = createEngine()
  for (const input of SCRIPT) reference.input(input)
  reference.advance(END_MS)

  const at60 = play(ticks(60))
  const at120 = play(ticks(120))
  const stalled = play(ticks(60, STALL))

  // The stall held back the bass downbeat past its miss deadline: the engine
  // first judged it a miss, then rolled back when the press arrived.
  assert.deepEqual(stalled.retracted, ['bass@22460'])

  const expected = outcome(reference)
  assert.deepEqual(outcome(at60.engine), expected)
  assert.deepEqual(outcome(at120.engine), expected)
  assert.deepEqual(outcome(stalled.engine), expected)
})
