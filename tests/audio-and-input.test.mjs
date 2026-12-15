import assert from 'node:assert/strict'
import test from 'node:test'
import { createAudioEngine } from '../src/audio/audioEngine.js'
import { phraseNotes } from '../src/engine/chart.js'
import { createEngine } from '../src/engine/engine.js'
import { createClock } from '../src/input/clock.js'
import { createGamepadReader, createInputManager, keyAction } from '../src/input/inputManager.js'

// A recording stand-in for an AudioParam: every call is kept, and assigning
// .value directly (an instant step) is recorded too.
function mockParam() {
  const calls = []
  return {
    calls,
    set value(v) { calls.push(['value', v]) },
    setValueAtTime: (v, t) => calls.push(['set', v, t]),
    linearRampToValueAtTime: (v, t) => calls.push(['linear', v, t]),
    exponentialRampToValueAtTime: (v, t) => calls.push(['exp', v, t]),
    cancelScheduledValues: (t) => calls.push(['cancel', t]),
  }
}

function mockAudioContext() {
  const started = []
  const node = (extra) => ({ connect: (dest) => dest, ...extra })
  return {
    currentTime: 0,
    sampleRate: 48000,
    destination: node(),
    started,
    createGain: () => node({ gain: mockParam() }),
    createOscillator: () => node({ frequency: mockParam(), start: (t) => started.push(t), stop() {} }),
    createBiquadFilter: () => node({ frequency: mockParam(), Q: mockParam() }),
    createBufferSource: () => node({ start: (t) => started.push(t), stop() {} }),
    createBuffer: (channels, length) => ({ getChannelData: () => new Float32Array(length) }),
  }
}

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, actual + ' != ' + expected)
const audioTimeFor = (songTimeMs) => 1 + songTimeMs / 1000 // song 0 plays at 1 s

test('clock maps output timestamps to song time and adds the calibration offset', () => {
  const ctx = { currentTime: 3, getOutputTimestamp: () => ({ contextTime: 10, performanceTime: 5000 }) }
  const clock = createClock(ctx, { offsetMs: -25, now: () => 5100 })
  clock.startAt(9)
  near(clock.songTimeAt(5000), 1000 - 25)
  near(clock.songTimeAt(5250), 1250 - 25)
  near(clock.now(), 1100 - 25)
  clock.offsetMs = 10
  near(clock.songTimeAt(5000), 1010)
  near(clock.audioTimeFor(1500), 10.5)
  near(clock.songTimeForContext(10.5), 1500)

  // Before audio output starts, Chrome reports zeros: pair currentTime with performance.now().
  const fallback = createClock({ currentTime: 10, getOutputTimestamp: () => ({ contextTime: 0, performanceTime: 0 }) }, { now: () => 5000 })
  fallback.startAt(9)
  near(fallback.songTimeAt(4900), 900)
  const noStamp = createClock({ currentTime: 10 }, { now: () => 5000 })
  noStamp.startAt(9)
  near(noStamp.songTimeAt(5000), 1000)
})

test('keyboard ignores auto-repeat and maps lanes, switches, and restart', () => {
  assert.deepEqual(keyAction({ code: 'KeyJ', repeat: false }), { type: 'press', lane: 1 })
  assert.deepEqual(keyAction({ code: 'KeyL', repeat: false }), { type: 'press', lane: 3 })
  assert.equal(keyAction({ code: 'KeyJ', repeat: true }), null)
  assert.deepEqual(keyAction({ code: 'ArrowLeft', repeat: false }), { type: 'switch', direction: -1 })
  assert.deepEqual(keyAction({ code: 'KeyD', repeat: false }), { type: 'switch', direction: 1 })
  assert.deepEqual(keyAction({ code: 'Space', repeat: false }), { type: 'restart' })
  assert.equal(keyAction({ code: 'KeyZ', repeat: false }), null)

  let listener
  const received = []
  const manager = createInputManager({
    target: { addEventListener: (type, fn) => { listener = fn }, removeEventListener() {} },
    getGamepads: () => [],
    toSongTime: (perfMs) => perfMs - 1000,
    onInput: (action) => received.push(action),
    triggerThreshold: 0.5,
  })
  manager.start()
  let prevented = 0
  const key = (code, timeStamp, repeat = false) => listener({ code, timeStamp, repeat, preventDefault: () => prevented++ })
  key('KeyK', 1500)
  key('KeyK', 1530, true)
  key('Space', 1600)
  manager.stop()
  assert.deepEqual(received, [{ type: 'press', lane: 2, timeMs: 500 }, { type: 'restart', timeMs: 600 }])
  assert.equal(prevented, 2)
})

test('gamepad presses fire on the rising edge and R2 at the trigger threshold', () => {
  const read = createGamepadReader({ triggerThreshold: 0.5 })
  const pad = (timestamp, pressed = {}, r2 = 0) => ({
    index: 0,
    timestamp,
    buttons: Array.from({ length: 17 }, (_, i) => (i === 7 ? { pressed: r2 > 0, value: r2 } : { pressed: !!pressed[i], value: pressed[i] ? 1 : 0 })),
  })
  assert.deepEqual(read(pad(10, {}, 0.3)), []) // R2 partly pulled
  assert.deepEqual(read(pad(11, {}, 0.5)), [{ type: 'press', lane: 3, timeStamp: 11 }])
  assert.deepEqual(read(pad(12, {}, 0.9)), []) // still held
  assert.deepEqual(read(pad(13, {}, 0.2)), [])
  assert.deepEqual(read(pad(14, {}, 0.55)), [{ type: 'press', lane: 3, timeStamp: 14 }])
  assert.deepEqual(read(pad(20, { 4: true })), [{ type: 'press', lane: 1, timeStamp: 20 }]) // L1
  assert.deepEqual(read(pad(21, { 4: true })), [])
  assert.deepEqual(read(pad(22, { 14: true, 9: true })), [{ type: 'switch', direction: -1, timeStamp: 22 }, { type: 'restart', timeStamp: 22 }])
  assert.deepEqual(read(pad(23, { 3: true, 1: true })), [{ type: 'press', lane: 2, timeStamp: 23 }, { type: 'press', lane: 3, timeStamp: 23 }])

  const received = []
  const manager = createInputManager({
    target: null,
    getGamepads: () => [null, { ...pad(40, { 5: true }), mapping: 'standard' }, { ...pad(40, { 5: true }), index: 2, mapping: '' }],
    toSongTime: (perfMs) => perfMs + 1,
    onInput: (action) => received.push(action),
    triggerThreshold: 0.5,
  })
  manager.poll()
  manager.poll()
  assert.deepEqual(received, [{ type: 'press', lane: 2, timeMs: 41 }])
})

test('a break ramps the part down from the decision time, clamped to now when late', () => {
  const ctx = mockAudioContext()
  const audio = createAudioEngine(ctx)
  const engine = createEngine()
  pressAll(engine, phraseNotes('drums', 0))
  engine.input({ type: 'switch', timeMs: 3100, direction: 1 })
  engine.input({ type: 'press', timeMs: 3400, lane: 2 }) // extra press on bass
  engine.advance(3420)
  ctx.currentTime = audioTimeFor(3420) // decided 20 ms after the press
  audio.applyEvents(engine.drainEvents(), audioTimeFor)

  const now = ctx.currentTime
  assert.deepEqual(audio.gains.bass.gain.calls, [
    ['cancel', now], ['set', 1, now], ['linear', 0, now + 0.08], // late: starts now
    ['cancel', 7.4], ['set', 0, 7.4], ['linear', 1, 7.48], // restore at the 6400 ms boundary
  ])
  for (const part of ['backing', 'drums']) assert.deepEqual(audio.gains[part].gain.calls, [])

  // A break decided ahead of the audio clock starts exactly at its ideal time.
  const early = createAudioEngine(mockAudioContext())
  early.rampGain('drums', 0, 2.5, 0.08)
  assert.deepEqual(early.gains.drums.gain.calls, [['cancel', 2.5], ['set', 1, 2.5], ['linear', 0, 2.58]])
})

test('gain restore lands on the phrase boundary, section reset and restart ramps never step', () => {
  const ctx = mockAudioContext()
  const audio = createAudioEngine(ctx)
  const engine = createEngine()
  engine.input({ type: 'switch', timeMs: 9650, direction: 1 })
  engine.input({ type: 'press', timeMs: 10000, lane: 2 }) // break bass in the last phrase of the loop
  engine.advance(10010)
  ctx.currentTime = audioTimeFor(10010)
  audio.applyEvents(engine.drainEvents(), audioTimeFor)
  const calls = audio.gains.bass.gain.calls
  assert.deepEqual(calls.slice(-3), [['cancel', 13.8], ['set', 0, 13.8], ['linear', 1, 13.88]]) // bar 1 at 12 800 ms

  // Restart before the boundary: the ramp back up starts from silence, not from a booked level.
  engine.input({ type: 'restart', timeMs: 11000 })
  engine.advance(11010)
  ctx.currentTime = audioTimeFor(11010)
  audio.applyEvents(engine.drainEvents(), audioTimeFor)
  assert.deepEqual(calls.slice(-3), [['cancel', ctx.currentTime], ['set', 0, ctx.currentTime], ['linear', 1, ctx.currentTime + 0.08]])
  assert.ok(calls.every(([kind]) => kind !== 'value'), 'gain is never stepped by assigning .value')
})

test('the scheduler books backing always and playable parts only while captured', () => {
  const ctx = mockAudioContext()
  const audio = createAudioEngine(ctx)
  const engine = createEngine()
  pressAll(engine, phraseNotes('drums', 0))
  engine.input({ type: 'switch', timeMs: 3100, direction: 1 })

  engine.advance(3150)
  const nearBoundary = audio.scheduleWindow(engine, 3150, 3270, audioTimeFor)
  assert.deepEqual(nearBoundary.map((b) => [b.part, b.songTimeMs, b.at]), [['backing', 3200, 4.2], ['drums', 3200, 4.2]])

  engine.advance(12700)
  const acrossReset = audio.scheduleWindow(engine, 12700, 12820, audioTimeFor)
  assert.deepEqual(acrossReset.map((b) => [b.part, b.songTimeMs]), [['backing', 12800]]) // drums reset at bar 1
  assert.ok(ctx.started.includes(4.2))
})

function pressAll(engine, notes) {
  for (const note of notes) engine.input({ type: 'press', timeMs: note.timeMs, lane: note.lane })
}
