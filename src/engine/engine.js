// The timing engine. It has no DOM and no audio: it reads timestamped inputs,
// judges them against the chart, keeps score, and emits events for the audio
// and the view.
//
// All times are song milliseconds. The engine state is a pure function of the
// input log and the clock: inputs are kept sorted by (timeMs, type, arrival),
// and an input that arrives after the clock has passed its timestamp rolls the
// engine back to the last phrase checkpoint and replays forward. Every mutable
// value lives in one state object that checkpoints copy with structuredClone,
// so how often advance() is called never changes a decision.

import { config } from '../config.js'
import { PHRASE_COUNT, PHRASE_MS, PHRASES_PER_SECTION, PLAYABLE_PARTS, SECTION_MS, notesBetween, partNotes, phraseNotes } from './chart.js'

// Order of work that falls on the same millisecond.
const ORDER = { boundary: -1, turn: 0, press: 2, deadline: 3 }
// Auto-turn tries the part to the right, then the left, then behind.
const AUTO_TURN_STEPS = [1, 3, 2]

const compare = (a, b) => a.timeMs - b.timeMs || a.order - b.order || a.seq - b.seq
const partIndex = (part) => PLAYABLE_PARTS.indexOf(part)

function initialState(selected) {
  return {
    inputIndex: 0, // inputs in the log already processed
    nextPhrase: 1, // the next phrase boundary is at nextPhrase * PHRASE_MS
    deadlineIndex: PLAYABLE_PARTS.map(() => 0), // per part, the next note whose window has not closed
    selected,
    lastAutoTurnMs: -Infinity,
    // status: idle | captured. attempts: phrase index -> notes hit in that phrase.
    // lostPhrase: the phrase a mistake cost. Only notes whose window opens at or
    // after availableFromMs can be missed.
    parts: Object.fromEntries(PLAYABLE_PARTS.map((part) => [part, {
      status: 'idle', capturedAtMs: null, availableFromMs: 0, attempts: {}, lostPhrase: -1, lostAtMs: -Infinity,
    }])),
    hitNotes: {}, // note id -> note time: each note can be hit once
    spentNotes: {}, // note id -> note time: an off-window press already cost this note
    score: 0,
    multiplier: 1,
    streak: 0,
    bestStreak: 0,
    hits: 0,
    misses: 0,
    captures: 0,
    fullBands: 0,
    done: false,
  }
}

/** Stable identity of an output event, used to deliver each one once. */
export function eventKey(event) {
  return [event.type, event.part, event.atMs, event.to ?? event.noteMs ?? ''].join(':')
}

export function createEngine({ hitWindowMs = config.hitWindowMs, autoTurn = config.autoTurn, selected = PLAYABLE_PARTS[0] } = {}) {
  const { perfectWindowMs, nearNoteMs, autoTurnGuardMs, scoring } = config
  const log = []
  const events = []
  const pressLog = []
  const checkpoints = [] // state just before each processed phrase boundary
  const start = { timeMs: -Infinity, state: initialState(selected), eventCount: 0, pressCount: 0 }
  let state = structuredClone(start.state)
  let clockMs = -Infinity
  let seq = 0
  let drained = 0
  const delivered = new Set()

  const emit = (event) => events.push(event)

  function nextPoint() {
    let next = { type: 'boundary', timeMs: state.nextPhrase * PHRASE_MS, order: ORDER.boundary, seq: 0 }
    const input = log[state.inputIndex]
    if (input && compare(input, next) < 0) next = input
    PLAYABLE_PARTS.forEach((part, i) => {
      const note = partNotes(part)[state.deadlineIndex[i]]
      if (!note) return
      const deadline = { type: 'deadline', part, note, timeMs: note.timeMs + hitWindowMs, order: ORDER.deadline, seq: i }
      if (compare(deadline, next) < 0) next = deadline
    })
    return next
  }

  function run(untilMs) {
    for (let point = nextPoint(); !state.done && point.timeMs < untilMs; point = nextPoint()) {
      if (point.type === 'boundary') {
        checkpoints.push({ timeMs: point.timeMs, state: structuredClone(state), eventCount: events.length, pressCount: pressLog.length })
        phraseBoundary(point.timeMs)
      } else if (point.type === 'deadline') {
        deadline(point)
      } else {
        state.inputIndex++
        if (point.type === 'turn') manualTurn(point)
        else press(point)
      }
    }
  }

  function phraseBoundary(boundaryMs) {
    const k = state.nextPhrase++
    // Hit and spent marks are only needed while their note can still be judged or drawn.
    for (const marks of [state.hitNotes, state.spentNotes]) {
      for (const [id, noteMs] of Object.entries(marks)) if (noteMs < boundaryMs - PHRASE_MS) delete marks[id]
    }
    // Finished phrases are forgotten. An early hit on the next downbeat still counts.
    for (const part of PLAYABLE_PARTS) {
      const { attempts } = state.parts[part]
      for (const phrase of Object.keys(attempts)) if (Number(phrase) < k) delete attempts[phrase]
    }
    if (k % PHRASES_PER_SECTION !== 0) return
    // A new section: every part starts over.
    const full = PLAYABLE_PARTS.every((part) => state.parts[part].status === 'captured')
    for (const part of PLAYABLE_PARTS) {
      Object.assign(state.parts[part], { status: 'idle', capturedAtMs: null, availableFromMs: boundaryMs, lostPhrase: -1 })
    }
    emit({ type: 'reset', atMs: boundaryMs, full, section: k / PHRASES_PER_SECTION })
    if (k >= PHRASE_COUNT) {
      state.done = true
      emit({ type: 'done', atMs: boundaryMs })
    }
  }

  function turn(timeMs, direction, auto) {
    const count = PLAYABLE_PARTS.length
    state.selected = PLAYABLE_PARTS[(partIndex(state.selected) + direction + count) % count]
    const p = state.parts[state.selected]
    p.availableFromMs = Math.max(p.availableFromMs, timeMs)
    emit({ type: 'turn', atMs: timeMs, direction, to: state.selected, auto })
  }

  function manualTurn({ timeMs, direction }) {
    if (timeMs - state.lastAutoTurnMs < autoTurnGuardMs) return // the camera is still swinging
    turn(timeMs, direction, false)
  }

  function press({ timeMs, lane }) {
    const part = state.selected
    const p = state.parts[part]
    const row = { songTimeMs: timeMs, button: lane, part, timingErrorMs: null, result: p.status }
    pressLog.push(row)
    if (p.status !== 'idle') return

    const inWindow = (note, ms) => Math.abs(note.timeMs - timeMs) <= ms
    const note = notesBetween(part, timeMs - hitWindowMs, timeMs + hitWindowMs + 1)
      .find((n) => n.lane === lane && inWindow(n, hitWindowMs) && !(n.id in state.hitNotes))
    if (note) {
      const errorMs = timeMs - note.timeMs
      state.hitNotes[note.id] = note.timeMs
      const counts = note.phrase !== p.lostPhrase
      if (counts) p.attempts[note.phrase] = (p.attempts[note.phrase] ?? 0) + 1
      state.streak++
      state.bestStreak = Math.max(state.bestStreak, state.streak)
      state.hits++
      state.score += (Math.abs(errorMs) <= perfectWindowMs ? scoring.perfectHit : scoring.hit) * state.multiplier
      Object.assign(row, { result: 'hit', timingErrorMs: errorMs })
      emit({ type: 'hit', part, atMs: timeMs, noteMs: note.timeMs, note, errorMs })
      if (counts && p.attempts[note.phrase] === phraseNotes(part, note.phrase).length) capture(part, timeMs, note.phrase)
      return
    }

    // Off the window: find the note the press was aimed at, on any lane. If it is on
    // this lane, spend it so the same mistake is not also counted as a miss.
    let near = null
    for (const n of notesBetween(part, timeMs - nearNoteMs, timeMs + nearNoteMs + 1)) {
      if (!inWindow(n, nearNoteMs) || n.id in state.hitNotes) continue
      if (!near || Math.abs(n.timeMs - timeMs) < Math.abs(near.timeMs - timeMs)) near = n
    }
    if (near && near.lane === lane) state.spentNotes[near.id] = near.timeMs
    row.result = 'extra'
    breakPhrase(part, timeMs, 'extra', near && { deltaMs: Math.round(timeMs - near.timeMs), lane: near.lane })
  }

  function deadline({ part, note, timeMs }) {
    state.deadlineIndex[partIndex(part)]++
    const p = state.parts[part]
    if (part === state.selected && p.status === 'idle' && !(note.id in state.hitNotes) && !(note.id in state.spentNotes) &&
        note.timeMs - hitWindowMs >= p.availableFromMs) {
      state.misses++
      breakPhrase(part, timeMs, 'miss', null)
    }
  }

  // A mistake costs the phrase and the streak, never the part: it keeps playing
  // and the next note is live straight away.
  function breakPhrase(part, timeMs, reason, near) {
    Object.assign(state.parts[part], { lostPhrase: Math.floor(timeMs / PHRASE_MS), lostAtMs: timeMs, attempts: {} })
    state.streak = 0
    state.multiplier = 1
    emit({ type: 'break', part, atMs: timeMs, reason, near })
  }

  // A clean phrase captures the part as its last note lands; it plays itself until the section ends.
  function capture(part, timeMs, phrase) {
    Object.assign(state.parts[part], { status: 'captured', capturedAtMs: timeMs })
    state.captures++
    state.multiplier = Math.min(scoring.maxMultiplier, state.multiplier + 1)
    state.score += scoring.capturePerNote * phraseNotes(part, phrase).length * state.multiplier
    emit({ type: 'capture', part, atMs: timeMs })
    if (PLAYABLE_PARTS.every((name) => state.parts[name].status === 'captured')) {
      state.score += scoring.fullBand
      state.fullBands++
      emit({ type: 'full', atMs: timeMs })
    }
    if (autoTurn && part === state.selected) {
      const i = partIndex(part)
      const step = AUTO_TURN_STEPS.find((d) => state.parts[PLAYABLE_PARTS[(i + d) % PLAYABLE_PARTS.length]].status !== 'captured')
      if (step) {
        state.lastAutoTurnMs = timeMs
        turn(timeMs, step === 3 ? -1 : step, true)
      }
    }
  }

  function rollback(timeMs) {
    while (checkpoints.length && checkpoints.at(-1).timeMs > timeMs) checkpoints.pop()
    const checkpoint = checkpoints.pop() ?? start // replay pushes it again
    state = structuredClone(checkpoint.state)
    events.length = checkpoint.eventCount
    pressLog.length = checkpoint.pressCount
    drained = Math.min(drained, checkpoint.eventCount)
    run(clockMs)
  }

  return {
    /** Add a press ({lane}) or turn ({direction: -1 | 1}) input at event.timeMs. */
    input(event) {
      const entry = { ...event, order: ORDER[event.type], seq: seq++ }
      let i = log.length
      while (i > 0 && compare(log[i - 1], entry) > 0) i--
      log.splice(i, 0, entry)
      if (entry.timeMs < clockMs) rollback(entry.timeMs)
    },

    /** Process everything strictly before timeMs. */
    advance(timeMs) {
      if (timeMs <= clockMs) return
      clockMs = timeMs
      run(clockMs)
    },

    /** Events not yet handed out, each delivered once even after a replay. */
    drainEvents() {
      const fresh = []
      for (const event of events.slice(drained)) {
        const key = eventKey(event)
        if (!delivered.has(key)) {
          delivered.add(key)
          fresh.push(event)
        }
      }
      drained = events.length
      return fresh
    },

    /** Whether a part plays itself at songTimeMs: from its capture until the next section starts. */
    isCapturedAt(part, songTimeMs) {
      const p = state.parts[part]
      const sectionEndMs = Math.ceil(state.nextPhrase / PHRASES_PER_SECTION) * SECTION_MS
      return p.status === 'captured' && songTimeMs >= p.capturedAtMs && songTimeMs < sectionEndMs
    },

    get clockMs() { return clockMs },
    get selected() { return state.selected },
    /** The live engine state, for reading only. */
    get state() { return state },
    /** Every deterministic output event so far, in decision order. */
    get events() { return events },
    get pressLog() { return pressLog },
  }
}
