import assert from 'node:assert/strict'
import test from 'node:test'
import { HIT_WINDOW_PRESETS, config } from '../src/config.js'
import {
  BAR_MS, BEAT_MS, BPM, CHORDS, EIGHTH_MS, LANES, PHRASE_COUNT, PHRASE_MS, PHRASES_PER_SECTION, PLAYABLE_PARTS,
  SECTION_COUNT, SECTION_MS, SECTIONS, SIXTEENTH_MS, SONG_MS, autoNotesBetween, chordAt, notesBetween, partNotes, phraseNotes,
} from '../src/engine/chart.js'

test('timing constants describe 4/4 at 120 BPM in milliseconds', () => {
  assert.equal(BPM, 120)
  assert.equal(BEAT_MS, 500)
  assert.equal(EIGHTH_MS, 250)
  assert.equal(SIXTEENTH_MS, 125)
  assert.equal(BAR_MS, 2000)
  assert.equal(PHRASE_MS, 4000)
  assert.equal(PHRASES_PER_SECTION, 8)
  assert.equal(SECTION_MS, 32000)
  assert.equal(SECTION_COUNT, 4)
  assert.equal(SONG_MS, 128000)
  assert.equal(PHRASE_COUNT, 32)
  assert.deepEqual(PLAYABLE_PARTS, ['drums', 'bass', 'keys', 'lead'])
  assert.deepEqual(SECTIONS.map((s) => s.name), ['Inhale', 'Hold', 'Exhale', 'Breathe'])
})

test('config is frozen and holds the reviewed defaults', () => {
  assert.ok(Object.isFrozen(config))
  assert.ok(Object.isFrozen(config.scoring))
  assert.deepEqual(HIT_WINDOW_PRESETS, { relaxed: 120, normal: 100, tight: 60 })
  assert.equal(config.hitWindowMs, 100)
  assert.equal(config.perfectWindowMs, 25)
  assert.equal(config.nearNoteMs, 200)
  assert.equal(config.autoTurnGuardMs, 400)
  assert.equal(config.noteSpeed, 5)
  assert.deepEqual([config.offsetMs, config.offsetMinMs, config.offsetMaxMs], [0, -150, 150])
  assert.deepEqual([config.volume, config.masterGainScale, config.autoTurn], [0.8, 0.62, true])
  assert.deepEqual([config.scheduleAheadMs, config.schedulerIntervalMs], [200, 25])
  assert.deepEqual([config.breakDipGain, config.breakDipMs, config.breakRecoverMs], [0.4, 30, 250])
  assert.deepEqual([config.tapTestClicks, config.tapTestLeadInClicks, config.tapTestIntervalMs], [12, 4, 500])
  assert.deepEqual({ ...config.scoring }, { perfectHit: 10, hit: 6, maxMultiplier: 4, capturePerNote: 25, fullBand: 1000 })
})

test('every judged note and ornament sits on the 16th grid inside the song, in time order', () => {
  for (const part of PLAYABLE_PARTS) {
    const all = autoNotesBetween(part, -Infinity, Infinity)
    // Drums and bass add ornaments; keys and lead play exactly their judged notes.
    assert.equal(all.length > partNotes(part).length, part === 'drums' || part === 'bass', part)
    all.forEach((note, i) => {
      assert.equal(note.timeMs % SIXTEENTH_MS, 0, part + ' at ' + note.timeMs)
      assert.ok(note.timeMs >= 0 && note.timeMs < SONG_MS)
      assert.equal(note.phrase, Math.floor(note.timeMs / PHRASE_MS))
      if (i > 0) assert.ok(note.timeMs >= all[i - 1].timeMs)
    })
    for (const note of partNotes(part)) {
      assert.ok(LANES.includes(note.lane), part + ' lane ' + note.lane)
      assert.equal(note.timeMs % EIGHTH_MS, 0)
      assert.ok(all.includes(note), 'a live part plays every judged note')
    }
  }
})

test('no judged note falls in the last eighth of a phrase; ornaments there are kept', () => {
  for (const part of PLAYABLE_PARTS) {
    for (const note of partNotes(part)) assert.ok(note.timeMs % PHRASE_MS < PHRASE_MS - EIGHTH_MS, part + ' at ' + note.timeMs)
  }
  // The open hat and the bass ghost note on eighth 15 are auto-play ornaments.
  const lastEighth = (part) => autoNotesBetween(part, PHRASE_MS - EIGHTH_MS, PHRASE_MS)
  assert.deepEqual(lastEighth('drums').map((n) => [n.timeMs, n.lane]), [[3750, 4]])
  assert.deepEqual(lastEighth('bass').map((n) => [n.timeMs, n.lane]), [[3750, 1]])
  // Breathe adds 16th hats between the eighths.
  assert.ok(autoNotesBetween('drums', 3 * SECTION_MS, 4 * SECTION_MS).some((n) => n.timeMs % EIGHTH_MS === SIXTEENTH_MS))
  assert.ok(!autoNotesBetween('drums', 0, 3 * SECTION_MS).some((n) => n.timeMs % EIGHTH_MS === SIXTEENTH_MS))
})

test('judged notes on the same button are at least an eighth apart', () => {
  for (const part of PLAYABLE_PARTS) {
    for (const lane of LANES) {
      const times = partNotes(part).filter((n) => n.lane === lane).map((n) => n.timeMs)
      for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= EIGHTH_MS, part + ' lane ' + lane + ' at ' + times[i])
    }
  }
})

test('Inhale is the sparsest section and Breathe the densest', () => {
  const counts = SECTIONS.map((_, s) => PLAYABLE_PARTS.reduce((sum, part) => sum + notesBetween(part, s * SECTION_MS, (s + 1) * SECTION_MS).length, 0))
  assert.deepEqual(counts, [184, 237, 275, 341])
  assert.equal(Math.min(...counts), counts[0])
  assert.equal(Math.max(...counts), counts[3])
})

test('every phrase of every part has notes, and pitches follow the bar chord', () => {
  for (const part of PLAYABLE_PARTS) {
    for (let k = 0; k < PHRASE_COUNT; k++) assert.ok(phraseNotes(part, k).length > 0, part + ' phrase ' + k)
  }
  assert.equal(chordAt(0), 'Dm9')
  assert.equal(chordAt(SECTION_MS), 'Gm')
  assert.equal(chordAt(3 * SECTION_MS + BAR_MS), 'C')
  for (const note of partNotes('bass')) assert.equal(note.pitch, CHORDS[chordAt(note.timeMs)].root + [0, 7, 12][note.lane - 1])
  for (const note of partNotes('lead')) assert.equal(note.pitch, CHORDS[chordAt(note.timeMs)].lead[note.lane - 1])
  for (const note of partNotes('keys')) assert.equal(note.chord, chordAt(note.timeMs))
  // The last phrase of each section is a drum fill.
  assert.deepEqual(phraseNotes('drums', 15).map((n) => n.lane), [1, 2, 1, 2, 1, 2, 2, 2, 2, 1])
})
