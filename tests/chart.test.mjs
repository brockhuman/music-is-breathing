import assert from 'node:assert/strict'
import test from 'node:test'
import { config } from '../src/config.js'
import {
  BAR_MS, BEAT_MS, BPM, EIGHTH_MS, LANES, LOOP_MS, PHRASE_MS, PHRASES_PER_LOOP, PLAYABLE_PARTS,
  loopNotes, notesBetween, phraseNotes,
} from '../src/engine/chart.js'

test('timing constants describe 4/4 at 150 BPM in milliseconds', () => {
  assert.equal(BPM, 150)
  assert.equal(BEAT_MS, 400)
  assert.equal(EIGHTH_MS, 200)
  assert.equal(BAR_MS, 1600)
  assert.equal(PHRASE_MS, 3200)
  assert.equal(LOOP_MS, 12800)
  assert.equal(PHRASES_PER_LOOP, 4)
})

test('config exports every tuning value with the reviewed defaults', () => {
  assert.deepEqual(Object.keys(config).sort(), ['fadeMs', 'hitWindowMs', 'lookAheadMs', 'offsetMs', 'triggerThreshold', 'turnSpeed'])
  assert.equal(config.hitWindowMs, 60)
  assert.ok(Object.isFrozen(config))
})

test('playable notes sit on the eighth grid in lanes 1 to 3, in time order', () => {
  for (const part of PLAYABLE_PARTS) {
    const notes = loopNotes(part)
    assert.ok(notes.length > 0)
    notes.forEach((note, i) => {
      assert.ok(LANES.includes(note.lane), part + ' lane ' + note.lane)
      assert.ok(note.timeMs >= 0 && note.timeMs < LOOP_MS)
      assert.equal(note.timeMs % EIGHTH_MS, 0)
      if (i > 0) assert.ok(note.timeMs > notes[i - 1].timeMs, part + ' notes must not overlap')
    })
  }
})

test('notes on the same lane are far enough apart that one press can only reach one of them', () => {
  for (const part of PLAYABLE_PARTS) {
    const notes = notesBetween(part, 0, LOOP_MS * 2)
    for (const lane of LANES) {
      const times = notes.filter((n) => n.lane === lane).map((n) => n.timeMs)
      for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] > 2 * config.hitWindowMs)
    }
  }
})

test('the backing part pulses on every beat of the loop', () => {
  const backing = loopNotes('backing')
  assert.equal(backing.length, LOOP_MS / BEAT_MS)
  backing.forEach((note, i) => {
    assert.equal(note.timeMs, i * BEAT_MS)
    assert.equal(note.pitches.length, 3)
  })
})

test('the loop repeats identically on one continuous timeline', () => {
  for (const part of ['backing', ...PLAYABLE_PARTS]) {
    const first = loopNotes(part)
    for (let pass = 1; pass < 4; pass++) {
      const shifted = notesBetween(part, pass * LOOP_MS, (pass + 1) * LOOP_MS)
        .map((note) => ({ ...note, timeMs: note.timeMs - pass * LOOP_MS }))
      assert.deepEqual(shifted, first)
    }
  }
  assert.deepEqual(notesBetween('drums', -500, 0), [])
})

test('drum phrases end 200 ms before the bass phrase starts on the next downbeat', () => {
  for (let k = 0; k < PHRASES_PER_LOOP * 2; k++) {
    const drums = phraseNotes('drums', k)
    const bass = phraseNotes('bass', k + 1)
    const lastDrum = drums.at(-1).timeMs
    const firstBass = bass[0].timeMs
    assert.equal(lastDrum, (k + 1) * PHRASE_MS - EIGHTH_MS, 'drums end on the and of 4')
    assert.equal(firstBass, (k + 1) * PHRASE_MS, 'bass starts on the downbeat')
    assert.equal(firstBass - lastDrum, 200)
  }
})
