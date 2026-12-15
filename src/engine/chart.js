// The song: an original piece in 4/4 at 120 BPM. All times are milliseconds
// from the downbeat of bar 1. A phrase is 2 bars, a section is 8 phrases, and
// the song is 4 sections: Inhale, Hold, Exhale, Breathe.
//
// Every part has judged notes (the ones you play) and auto-play ornaments
// (extra hats and bass ghost notes) that only sound once the part is alive.
// Everything sits on the 16th-note grid. No judged note falls in the last
// eighth of a phrase, so there is always a moment to turn; ornaments may.

export const BPM = 120
export const BEAT_MS = 60000 / BPM // 500
export const EIGHTH_MS = BEAT_MS / 2 // 250
export const SIXTEENTH_MS = BEAT_MS / 4 // 125
export const BAR_MS = BEAT_MS * 4 // 2000
export const PHRASE_MS = BAR_MS * 2 // 4000
export const PHRASES_PER_SECTION = 8
export const SECTION_MS = PHRASE_MS * PHRASES_PER_SECTION // 32000
export const SECTION_COUNT = 4
export const SONG_MS = SECTION_MS * SECTION_COUNT // 128000
export const PHRASE_COUNT = PHRASES_PER_SECTION * SECTION_COUNT // 32

// Parts in turning order: turning right goes drums -> bass -> keys -> lead.
export const PLAYABLE_PARTS = ['drums', 'bass', 'keys', 'lead']
export const LANES = [1, 2, 3]

// Chords: bass root (MIDI), keys tones, and lead tones for lanes 1 to 3.
export const CHORDS = {
  Dm9: { root: 38, keys: [62, 65, 69, 72, 76], lead: [74, 77, 81] },
  Bb: { root: 34, keys: [58, 62, 65, 69], lead: [74, 77, 81] },
  F: { root: 41, keys: [60, 64, 65, 69], lead: [72, 76, 81] },
  C: { root: 36, keys: [60, 64, 67, 69], lead: [72, 76, 79] },
  Gm: { root: 43, keys: [58, 62, 65, 67], lead: [74, 77, 82] },
  Dm7: { root: 38, keys: [60, 62, 65, 69], lead: [74, 77, 81] },
  Asus: { root: 33, keys: [62, 64, 67, 69], lead: [74, 76, 81] },
  A7: { root: 33, keys: [61, 64, 67, 69], lead: [73, 76, 79] },
}

// One chord per bar, 8 bars, repeated twice per section.
const P1 = ['Dm9', 'Bb', 'F', 'C', 'Dm9', 'Bb', 'Gm', 'A7']
const P2 = ['Gm', 'Gm', 'Dm7', 'Dm7', 'Bb', 'C', 'Asus', 'A7']
const P4 = ['Bb', 'C', 'Dm9', 'F', 'Bb', 'C', 'Asus', 'A7']

// Patterns: [eighth within the 2-bar phrase (0 to 15), lane]. Drums: 1 kick, 2 snare, 3 hat.
// Bass: 1 root, 2 fifth, 3 octave. Keys: 1 low voicing, 2 middle, 3 high. Lead: chord tones low to high.
const DRUMS = {
  A: [[0, 1], [1, 3], [2, 2], [4, 1], [5, 3], [6, 2], [8, 1], [9, 3], [10, 2], [12, 1], [14, 2]],
  B: [[0, 1], [2, 3], [4, 2], [6, 3], [8, 1], [9, 1], [10, 3], [12, 2], [14, 3]],
  C: [[0, 1], [1, 3], [2, 2], [3, 3], [4, 1], [5, 3], [6, 2], [8, 1], [9, 3], [10, 2], [11, 3], [12, 1], [14, 2]],
  F: [[0, 1], [2, 2], [4, 1], [6, 2], [8, 1], [10, 2], [11, 2], [12, 2], [13, 2], [14, 1]],
  E: [[0, 1], [2, 2], [4, 1], [6, 2], [8, 1], [10, 2], [12, 1], [14, 2]],
  EF: [[0, 1], [2, 2], [4, 1], [6, 2], [8, 1], [10, 2], [12, 2], [14, 1]],
}
const BASS = {
  E: [[0, 1], [4, 2], [6, 3], [8, 1], [12, 2], [14, 3]],
  A: [[0, 1], [2, 1], [4, 2], [6, 3], [8, 1], [10, 1], [12, 2], [14, 3]],
  B: [[0, 1], [2, 3], [4, 1], [6, 2], [8, 1], [10, 3], [12, 1], [14, 2]],
  C: [[0, 1], [1, 1], [2, 3], [4, 1], [5, 1], [6, 2], [8, 1], [9, 1], [10, 3], [12, 2], [14, 1]],
}
const KEYS = {
  E: [[0, 1], [4, 2], [8, 1], [12, 3]],
  A: [[0, 1], [2, 2], [4, 1], [6, 3], [8, 1], [10, 2], [12, 1], [14, 2]],
  B: [[0, 1], [4, 2], [6, 3], [8, 1], [12, 2], [14, 3]],
  C: [[0, 1], [2, 2], [3, 2], [4, 3], [6, 2], [8, 1], [10, 2], [11, 2], [12, 3], [14, 2]],
}
const LEAD = {
  E1: [[0, 3], [4, 2], [6, 1], [8, 3], [12, 2]],
  E2: [[0, 1], [4, 2], [8, 3], [10, 2], [12, 1]],
  A1: [[0, 3], [2, 2], [4, 1], [6, 2], [8, 3], [10, 2], [12, 1]],
  A2: [[0, 1], [2, 2], [4, 3], [6, 2], [8, 1], [9, 2], [10, 3], [12, 2]],
  B1: [[0, 2], [4, 3], [6, 2], [8, 1], [10, 2], [12, 3]],
  C1: [[0, 3], [1, 2], [2, 3], [4, 2], [6, 1], [8, 1], [9, 2], [10, 3], [12, 3], [14, 2]],
}
// drums: groove, and the fill for the last phrase of the section. lead alternates by phrase.
export const SECTIONS = [
  { name: 'Inhale', progression: P1, drums: 'E', fill: 'EF', bass: 'E', keys: 'E', lead: ['E1', 'E2'] },
  { name: 'Hold', progression: P2, drums: 'B', fill: 'F', bass: 'B', keys: 'B', lead: ['B1', 'A1'] },
  { name: 'Exhale', progression: P1, drums: 'A', fill: 'F', bass: 'A', keys: 'A', lead: ['A1', 'A2'] },
  { name: 'Breathe', progression: P4, drums: 'C', fill: 'F', bass: 'C', keys: 'C', lead: ['C1', 'A2'] },
]

/** Chord name of the bar that contains song time timeMs (0 <= timeMs < SONG_MS). */
export function chordAt(timeMs) {
  return SECTIONS[Math.floor(timeMs / SECTION_MS)].progression[Math.floor(timeMs / BAR_MS) % 8]
}

// Builds judged notes and auto-play events (judged notes plus ornaments) per part.
// Note fields: id, part, timeMs, lane (drums lane 4 is an open-hat ornament),
// phrase, velocity (0 to 1), and per part pitch (MIDI), chord, durationS (seconds).
function buildSong() {
  const judged = Object.fromEntries(PLAYABLE_PARTS.map((part) => [part, []]))
  const auto = Object.fromEntries(PLAYABLE_PARTS.map((part) => [part, []]))
  let id = 0
  SECTIONS.forEach((section, s) => {
    for (let j = 0; j < PHRASES_PER_SECTION; j++) {
      const phrase = s * PHRASES_PER_SECTION + j
      const startMs = phrase * PHRASE_MS
      const chord = (eighth) => chordAt(startMs + eighth * EIGHTH_MS)
      const add = (part, pattern, fields, ornament = false) => pattern.forEach(([eighth, lane, velocity = 1], i) => {
        const gap = (pattern[i + 1]?.[0] ?? 16) - eighth // eighths until the next note
        const note = Object.freeze({ id: id++, part, timeMs: startMs + eighth * EIGHTH_MS, lane, phrase, velocity, ...fields(eighth, lane, gap) })
        auto[part].push(note)
        if (!ornament) judged[part].push(note)
      })

      const groove = DRUMS[j === PHRASES_PER_SECTION - 1 ? section.fill : section.drums]
      add('drums', groove, () => ({}))
      // Ornament hats fill every eighth the groove leaves free (open hat on the last eighth
      // of each bar), and Breathe adds 16th hats between them.
      const hats = new Set(groove.filter(([, lane]) => lane === 3).map(([eighth]) => eighth))
      const extra = []
      for (let e = 0; e < 16; e++) if (!hats.has(e)) extra.push([e, e % 8 === 7 ? 4 : 3, e % 2 ? 0.22 : 0.32])
      if (section.drums === 'C') for (let e = 0; e < 16; e++) extra.push([e + 0.5, 3, 0.14])
      add('drums', extra, () => ({}), true)

      const bassPitch = (eighth, lane) => CHORDS[chord(eighth)].root + [0, 7, 12][lane - 1]
      add('bass', BASS[section.bass], (e, lane, gap) => ({ pitch: bassPitch(e, lane), durationS: Math.min(gap, 2) * EIGHTH_MS * 0.8 / 1000 }))
      add('bass', [[7, 3, 0.45], [15, 1, 0.5]], (e, lane) => ({ pitch: bassPitch(e, lane), durationS: 0.1 }), true)
      add('keys', KEYS[section.keys], (e) => ({ chord: chord(e), durationS: 0.26 }))
      add('lead', LEAD[section.lead[j % 2]], (e, lane, gap) => ({ pitch: CHORDS[chord(e)].lead[lane - 1], durationS: Math.min(gap, 2) * EIGHTH_MS * 0.92 / 1000 }))
    }
  })
  for (const part of PLAYABLE_PARTS) auto[part].sort((a, b) => a.timeMs - b.timeMs)
  return { judged, auto }
}

const SONG = buildSong()

// Index of the first note at or after timeMs in a time-sorted list.
function lowerBound(notes, timeMs) {
  let lo = 0
  let hi = notes.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (notes[mid].timeMs < timeMs) lo = mid + 1
    else hi = mid
  }
  return lo
}

const between = (notes, fromMs, toMs) => notes.slice(lowerBound(notes, fromMs), lowerBound(notes, toMs))

/** Every judged note of a part, in time order. */
export const partNotes = (part) => SONG.judged[part]

/** Judged notes of a part with fromMs <= timeMs < toMs, in time order. */
export const notesBetween = (part, fromMs, toMs) => between(SONG.judged[part], fromMs, toMs)

/** Judged notes and ornaments a live part plays with fromMs <= timeMs < toMs, in time order. */
export const autoNotesBetween = (part, fromMs, toMs) => between(SONG.auto[part], fromMs, toMs)

/** Judged notes of phrase k, which runs from k * PHRASE_MS up to the next phrase. */
export const phraseNotes = (part, k) => notesBetween(part, k * PHRASE_MS, (k + 1) * PHRASE_MS)
