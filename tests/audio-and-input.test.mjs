import assert from 'node:assert/strict'
import test from 'node:test'
import { createAudioEngine } from '../src/audio/audioEngine.js'
import { SECTION_MS, autoNotesBetween, phraseNotes } from '../src/engine/chart.js'
import { createEngine } from '../src/engine/engine.js'
import { createClock } from '../src/input/clock.js'
import { createGamepadReader, createInputManager, keyAction } from '../src/input/inputManager.js'

// A recording stand-in for an AudioParam.
function mockParam() {
  const calls = []
  let current = 1
  return {
    calls,
    get value() { return current },
    set value(v) { current = v; calls.push(['value', v]) },
    setValueAtTime: (v, t) => calls.push(['set', v, t]),
    linearRampToValueAtTime: (v, t) => calls.push(['linear', v, t]),
    exponentialRampToValueAtTime: (v, t) => calls.push(['exp', v, t]),
    setTargetAtTime: (v, t, c) => calls.push(['target', v, t, c]),
    cancelScheduledValues: (t) => calls.push(['cancel', t]),
  }
}

// Just enough Web Audio to build the graph and record what was played and when.
function mockAudioContext() {
  const ctx = { currentTime: 0, sampleRate: 100, started: [], filters: [] }
  const node = (params = [], extra = {}) => {
    const n = { connect: (dest) => dest, disconnect() {}, ...extra }
    for (const p of params) n[p] = mockParam()
    return n
  }
  const source = (params) => node(params, { start: (t) => ctx.started.push({ t, node: n }), stop() {} })
  let n
  Object.assign(ctx, {
    destination: node(),
    createGain: () => node(['gain']),
    createOscillator: () => (n = source(['frequency', 'detune'])),
    createBufferSource: () => (n = source([])),
    createBiquadFilter: () => {
      const f = node(['frequency', 'Q'])
      ctx.filters.push(f)
      return f
    },
    createDynamicsCompressor: () => node(['threshold', 'ratio', 'attack', 'release', 'knee']),
    createConvolver: () => node(),
    createDelay: () => node(['delayTime']),
    createBuffer: (channels, length) => ({ getChannelData: () => new Float32Array(length) }),
  })
  return ctx
}

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, actual + ' != ' + expected)
const audioTimeFor = (songTimeMs) => 3 + songTimeMs / 1000 // song 0 plays at 3 s
// Hats are the only sounds that use a 7800 Hz high-pass: count the ones created since `from`.
const hatsSince = (ctx, from) => ctx.filters.slice(from).filter((f) => f.frequency.value === 7800).length

test('clock maps output timestamps to heard song time and subtracts the audio offset from presses', () => {
  const ctx = { currentTime: 3, getOutputTimestamp: () => ({ contextTime: 10, performanceTime: 5000 }) }
  const clock = createClock(ctx, { offsetMs: 25, now: () => 5100 })
  clock.startAt(9)
  near(clock.heardAt(5000), 1000)
  near(clock.songTimeAt(5000), 1000 - 25)
  near(clock.songTimeAt(5250), 1250 - 25)
  near(clock.now(), 1100 - 25)
  near(clock.heardNow(), 1100)
  clock.offsetMs = -10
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

test('keyboard maps lanes, turns, restart, and pause, and ignores auto-repeat', () => {
  assert.deepEqual(keyAction({ code: 'KeyJ', repeat: false }), { type: 'press', lane: 1 })
  assert.deepEqual(keyAction({ code: 'KeyL', repeat: false }), { type: 'press', lane: 3 })
  assert.equal(keyAction({ code: 'KeyJ', repeat: true }), null)
  assert.deepEqual(keyAction({ code: 'ArrowLeft', repeat: false }), { type: 'turn', direction: -1 })
  assert.deepEqual(keyAction({ code: 'KeyD', repeat: false }), { type: 'turn', direction: 1 })
  assert.deepEqual(keyAction({ code: 'Space', repeat: false }), { type: 'restart' })
  assert.deepEqual(keyAction({ code: 'Escape', repeat: false }), { type: 'pause' })
  assert.deepEqual(keyAction({ code: 'KeyP', repeat: false }), { type: 'pause' })
  assert.equal(keyAction({ code: 'KeyZ', repeat: false }), null)

  let listener
  const received = []
  const manager = createInputManager({
    target: { addEventListener: (type, fn) => { listener = fn }, removeEventListener() {} },
    getGamepads: () => [],
    toSongTime: (perfMs) => perfMs - 1000,
    onInput: (action) => received.push(action) && action.type !== 'turn',
    triggerThreshold: 0.5,
  })
  manager.start()
  let prevented = 0
  const key = (code, timeStamp, repeat = false) => listener({ code, timeStamp, repeat, preventDefault: () => prevented++ })
  key('KeyK', 1500)
  key('KeyK', 1530, true)
  key('ArrowRight', 1550) // not used by the page (a slider has focus): its default stays
  key('Escape', 1600)
  manager.stop()
  assert.deepEqual(received, [{ type: 'press', lane: 2, timeMs: 500 }, { type: 'turn', direction: 1, timeMs: 550 }, { type: 'pause', timeMs: 600 }])
  assert.equal(prevented, 2)
})

test('gamepad presses fire on the rising edge, R2 at the trigger threshold, with a timestamp fallback', () => {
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
  assert.deepEqual(read(pad(22, { 14: true, 9: true })), [{ type: 'turn', direction: -1, timeStamp: 22 }, { type: 'pause', timeStamp: 22 }])
  assert.deepEqual(read(pad(23, { 3: true, 1: true })), [{ type: 'press', lane: 2, timeStamp: 23 }, { type: 'press', lane: 3, timeStamp: 23 }])
  assert.deepEqual(read(pad(0, { 0: true }), 77), [{ type: 'confirm', timeStamp: 77 }]) // timestamp 0: use now

  const received = []
  const options = {
    target: null,
    toSongTime: (perfMs) => perfMs + 1,
    onInput: (action) => received.push(action),
    triggerThreshold: 0.5,
  }
  const manager = createInputManager({
    ...options,
    getGamepads: () => [null, { ...pad(40, { 5: true }), mapping: 'standard' }, { ...pad(40, { 5: true }), index: 2, mapping: '' }],
  })
  manager.poll()
  manager.poll()
  assert.deepEqual(received, [{ type: 'press', lane: 2, timeMs: 41 }])

  const blocked = createInputManager({ ...options, getGamepads: () => { throw new Error('blocked by permissions policy') } })
  assert.doesNotThrow(() => blocked.poll())
})

test('the scheduler books a one-bar count-in on the beat, accent first', () => {
  const ctx = mockAudioContext()
  const audio = createAudioEngine(ctx)
  const before = ctx.started.length
  audio.scheduleWindow(createEngine(), -2100, 0, audioTimeFor)
  const clicks = ctx.started.slice(before).filter(({ node }) => node.frequency?.value === 1760 || node.frequency?.value === 1175)
  assert.deepEqual(clicks.map(({ t, node }) => [t, node.frequency.value]), [[1, 1760], [1.5, 1175], [2, 1175], [2.5, 1175]])
})

test('a mid-phrase capture books the rest of the phrase, ornaments included, until the section ends', () => {
  const ctx = mockAudioContext()
  const audio = createAudioEngine(ctx)
  const engine = createEngine({ autoTurn: false })
  const drums = phraseNotes('drums', 0)
  for (const note of drums.slice(0, -1)) engine.input({ type: 'press', timeMs: note.timeMs, lane: note.lane })
  engine.advance(3400)
  assert.deepEqual(audio.scheduleWindow(engine, 3270, 3470, audioTimeFor), [], 'not alive yet: nothing booked')

  // The last snare (3500) is hit 20 ms early: the drums come alive at 3480 and the hit sounds at 3500.
  engine.input({ type: 'press', timeMs: 3480, lane: 2 })
  engine.advance(3481)
  const hats = ctx.filters.length
  audio.applyEvents(engine.drainEvents(), audioTimeFor)
  assert.ok(ctx.started.some(({ t }) => t === audioTimeFor(3500)), 'early hit snaps to the note time')
  assert.equal(hatsSince(ctx, hats), 0, 'nothing after 3470 was in the last booked window')

  // From the capture on: the ornament hat at 3500 (the snare there already sounded) and the open hat at 3750.
  const booked = audio.scheduleWindow(engine, 3480, 3680, audioTimeFor)
  assert.deepEqual(booked.map((b) => [b.part, b.timeMs, b.lane, b.at]), [['drums', 3500, 3, 6.5]])
  assert.deepEqual(audio.scheduleWindow(engine, 3680, 3880, audioTimeFor).map((b) => [b.timeMs, b.lane]), [[3750, 4]])
  const expected = autoNotesBetween('drums', 3880, 6000).map((n) => n.timeMs)
  assert.deepEqual(audio.scheduleWindow(engine, 3880, 6000, audioTimeFor).map((b) => b.timeMs), expected)

  engine.advance(SECTION_MS - 300)
  const atSectionEnd = audio.scheduleWindow(engine, SECTION_MS - 300, SECTION_MS + 200, audioTimeFor)
  assert.deepEqual(atSectionEnd.map((b) => b.timeMs), [SECTION_MS - 250])
})

test('a capture fills in the notes the scheduler had already passed over', () => {
  const ctx = mockAudioContext()
  const audio = createAudioEngine(ctx)
  const engine = createEngine({ autoTurn: false })
  for (const note of phraseNotes('drums', 0).slice(0, -1)) engine.input({ type: 'press', timeMs: note.timeMs, lane: note.lane })
  engine.advance(3470)
  assert.deepEqual(audio.scheduleWindow(engine, 3470, 3670, audioTimeFor), [])
  engine.input({ type: 'press', timeMs: 3480, lane: 2 })
  engine.advance(3481)
  const hats = ctx.filters.length
  audio.applyEvents(engine.drainEvents(), audioTimeFor)
  assert.equal(hatsSince(ctx, hats), 1, 'the ornament hat at 3500 is booked when the capture lands')
})

test('a mistake dips only that part briefly and plays the break sound', () => {
  const ctx = mockAudioContext()
  const audio = createAudioEngine(ctx)
  ctx.currentTime = 7
  audio.applyEvents([{ type: 'break', part: 'bass', atMs: 3990, reason: 'extra', near: null }], audioTimeFor)
  assert.deepEqual(audio.buses.bass.gain.calls, [['cancel', 7], ['set', 1, 7], ['linear', 0.4, 7.03], ['linear', 1, 7.25]])
  for (const part of ['drums', 'keys', 'lead']) assert.deepEqual(audio.buses[part].gain.calls, [])
  assert.ok(ctx.started.some(({ t }) => t === 7), 'break sound plays now')
})
