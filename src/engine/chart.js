// An original 8-bar loop in 4/4 at 150 BPM. All times are milliseconds on one
// continuous timeline that starts at 0 and repeats the same loop forever.

export const BPM = 150
export const BEAT_MS = 60000 / BPM // 400
export const EIGHTH_MS = BEAT_MS / 2 // 200
export const BAR_MS = BEAT_MS * 4 // 1600
export const PHRASE_MS = BAR_MS * 2 // 3200
export const LOOP_MS = BAR_MS * 8 // 12800
export const PHRASES_PER_LOOP = LOOP_MS / PHRASE_MS // 4

// Parts the player can select, in switch order. The backing part always plays.
export const PLAYABLE_PARTS = ['drums', 'bass']
export const LANES = [1, 2, 3]

// One chord per bar as MIDI notes: Am Am F G Am Am F E.
const BAR_CHORDS = [
  [57, 60, 64], [57, 60, 64], [53, 57, 60], [55, 59, 62],
  [57, 60, 64], [57, 60, 64], [53, 57, 60], [52, 56, 59],
]

// Drum phrases as [eighth within the 2-bar phrase, lane]. Lane 1 kick, 2 snare, 3 hat.
// Every phrase ends on the 'and' of beat 4 (eighth 15), 200 ms before the next downbeat.
const GROOVE = [[0, 1], [2, 3], [3, 1], [4, 2], [6, 3], [8, 1], [10, 3], [11, 1], [12, 2], [15, 3]]
const FILL = [[0, 1], [2, 3], [4, 2], [6, 3], [8, 1], [10, 2], [11, 2], [12, 1], [13, 2], [15, 3]]

// Bass phrase as [eighth, lane]. Lane 1 root, 2 fifth, 3 octave. It starts on the downbeat.
const BASS_PHRASE = [[0, 1], [3, 2], [5, 1], [8, 1], [11, 2], [13, 1], [14, 3]]
const BASS_INTERVALS = { 1: 0, 2: 7, 3: 12 }

function buildLoop() {
  const backing = []
  for (let beat = 0; beat < LOOP_MS / BEAT_MS; beat++) {
    backing.push({ timeMs: beat * BEAT_MS, pitches: BAR_CHORDS[Math.floor(beat / 4)] })
  }
  const drums = []
  const bass = []
  for (let phrase = 0; phrase < PHRASES_PER_LOOP; phrase++) {
    const startMs = phrase * PHRASE_MS
    for (const [eighth, lane] of phrase === PHRASES_PER_LOOP - 1 ? FILL : GROOVE) {
      drums.push({ timeMs: startMs + eighth * EIGHTH_MS, lane })
    }
    for (const [eighth, lane] of BASS_PHRASE) {
      const timeMs = startMs + eighth * EIGHTH_MS
      const root = BAR_CHORDS[Math.floor(timeMs / BAR_MS)][0] - 12
      bass.push({ timeMs, lane, pitch: root + BASS_INTERVALS[lane] })
    }
  }
  return { backing, drums, bass }
}

const LOOP = buildLoop()

/** Notes of a part with fromMs <= timeMs < toMs, in time order. Nothing exists before 0. */
export function notesBetween(part, fromMs, toMs) {
  const notes = []
  for (let pass = Math.floor(Math.max(0, fromMs) / LOOP_MS); pass * LOOP_MS < toMs; pass++) {
    for (const note of LOOP[part]) {
      const timeMs = pass * LOOP_MS + note.timeMs
      if (timeMs >= fromMs && timeMs < toMs) notes.push({ ...note, timeMs })
    }
  }
  return notes
}

/** Notes of one pass of the loop, starting at 0. */
export function loopNotes(part) {
  return notesBetween(part, 0, LOOP_MS)
}

/** Notes of 2-bar phrase k, which runs from k * PHRASE_MS up to the next boundary. */
export function phraseNotes(part, k) {
  return notesBetween(part, k * PHRASE_MS, (k + 1) * PHRASE_MS)
}
