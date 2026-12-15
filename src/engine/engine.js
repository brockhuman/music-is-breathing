// The timing engine. It has no DOM and no audio: it reads timestamped inputs,
// judges them against the chart, and emits events for the audio and view.
//
// All times are song milliseconds. The engine state is a pure function of the
// input log and the clock: inputs are kept sorted by (timeMs, type, arrival),
// and an input that arrives after the clock has passed its timestamp rolls the
// engine back to the last phrase checkpoint and replays forward. How often
// advance() is called therefore never changes a decision.

import { config } from '../config.js'
import { BAR_MS, PHRASE_MS, PHRASES_PER_LOOP, LOOP_MS, PLAYABLE_PARTS, notesBetween, phraseNotes } from './chart.js'

// Order of work that falls on the same millisecond.
const ORDER = { boundary: -1, switch: 0, restart: 1, press: 2, deadline: 3 }

const compare = (a, b) => a.timeMs - b.timeMs || a.order - b.order || a.seq - b.seq
const noteKey = (part, noteMs) => part + '@' + noteMs

function initialState() {
  return {
    last: { timeMs: -Infinity, order: 0, seq: 0 }, // last processed point
    inputIndex: 0, // inputs in the log already processed
    originMs: 0, // song time of bar 1 of the current section
    selected: PLAYABLE_PARTS[0],
    streak: 0,
    // status: idle | captured | broken. attempts: phrase index -> hits recorded.
    // Only notes whose hit window opens at or after availableFromMs can miss.
    parts: Object.fromEntries(PLAYABLE_PARTS.map((part) => [part, { status: 'idle', availableFromMs: 0, attempts: {} }])),
    hitNotes: {}, // note key -> note song time, so no note is hit twice
  }
}

/** Stable identity of an output event, used to deliver each one once. */
export function eventKey(event) {
  return [event.type, event.part, event.atMs, event.to ?? event.noteMs ?? ''].join(':')
}

export function createEngine({ hitWindowMs = config.hitWindowMs, fadeMs = config.fadeMs } = {}) {
  const log = []
  const events = []
  const pressLog = []
  const checkpoints = [] // state just before each processed phrase boundary
  const start = { timeMs: -Infinity, state: initialState(), eventCount: 0, pressCount: 0 }
  let state = structuredClone(start.state)
  let clockMs = -Infinity
  let seq = 0
  let drained = 0
  const delivered = new Set()
  const corrections = []

  const emit = (event) => events.push(event)

  function boundaryAtOrAfter(timeMs) {
    const m = Math.max(0, Math.ceil((timeMs - state.originMs) / PHRASE_MS))
    return state.originMs + m * PHRASE_MS
  }

  function nextPoint() {
    const { last, originMs } = state
    let boundaryMs = boundaryAtOrAfter(last.timeMs)
    if (boundaryMs === last.timeMs) boundaryMs += PHRASE_MS
    let next = { type: 'boundary', timeMs: boundaryMs, order: ORDER.boundary, seq: 0 }
    const input = state.inputIndex < log.length ? log[state.inputIndex] : null
    if (input && compare(input, next) < 0) next = input
    PLAYABLE_PARTS.forEach((part, i) => {
      const fromMs = Math.max(0, Math.floor(last.timeMs - originMs - hitWindowMs))
      const deadline = notesBetween(part, fromMs, fromMs + LOOP_MS)
        .map((note) => ({ type: 'deadline', part, note, timeMs: originMs + note.timeMs + hitWindowMs, order: ORDER.deadline, seq: i }))
        .find((point) => compare(point, last) > 0)
      if (compare(deadline, next) < 0) next = deadline
    })
    return next
  }

  function run(untilMs) {
    for (let point = nextPoint(); point.timeMs < untilMs; point = nextPoint()) {
      if (point.type === 'boundary') {
        checkpoints.push({ timeMs: point.timeMs, state: structuredClone(state), eventCount: events.length, pressCount: pressLog.length })
      }
      if (point === log[state.inputIndex]) state.inputIndex++
      apply(point)
      state.last = { timeMs: point.timeMs, order: point.order, seq: point.seq }
    }
  }

  function apply(point) {
    if (point.type === 'boundary') phraseBoundary(point.timeMs)
    else if (point.type === 'switch') switchPart(point)
    else if (point.type === 'restart') restart(point.timeMs)
    else if (point.type === 'press') press(point)
    else if (point.type === 'deadline') deadline(point)
  }

  function phraseBoundary(boundaryMs) {
    const m = Math.round((boundaryMs - state.originMs) / PHRASE_MS)
    const ended = m - 1 // index of the phrase that just finished
    for (const [key, noteMs] of Object.entries(state.hitNotes)) {
      if (noteMs < boundaryMs - PHRASE_MS) delete state.hitNotes[key]
    }
    if (m > 0 && m % PHRASES_PER_LOOP === 0) {
      // Bar 1 of a new loop pass: every playable part starts over.
      for (const part of PLAYABLE_PARTS) Object.assign(state.parts[part], { status: 'idle', availableFromMs: boundaryMs, attempts: {} })
      emit({ type: 'reset', atMs: boundaryMs })
      return
    }
    for (const part of PLAYABLE_PARTS) {
      const p = state.parts[part]
      if (p.status === 'broken') {
        Object.assign(p, { status: 'idle', availableFromMs: boundaryMs })
        emit({ type: 'recover', part, atMs: boundaryMs })
      } else if (p.status === 'idle' && ended >= 0 && p.attempts[ended] === phraseNotes(part, ended).length) {
        p.status = 'captured'
        emit({ type: 'capture', part, atMs: boundaryMs })
      }
      for (const phrase of Object.keys(p.attempts)) if (Number(phrase) <= ended) delete p.attempts[phrase]
    }
  }

  function switchPart({ timeMs, direction = 1 }) {
    const count = PLAYABLE_PARTS.length
    state.selected = PLAYABLE_PARTS[(PLAYABLE_PARTS.indexOf(state.selected) + direction + count) % count]
    const p = state.parts[state.selected]
    p.availableFromMs = Math.max(p.availableFromMs, timeMs)
  }

  function restart(timeMs) {
    // The new section's bar 1 begins one bar after the restart (a count-in bar).
    state.originMs = timeMs + BAR_MS
    state.streak = 0
    for (const part of PLAYABLE_PARTS) {
      const p = state.parts[part]
      if (p.status === 'broken') emit({ type: 'gainRamp', part, atMs: timeMs, to: 1, durationMs: fadeMs })
      Object.assign(p, { status: 'idle', availableFromMs: state.originMs, attempts: {} })
    }
    emit({ type: 'restart', atMs: timeMs, originMs: state.originMs })
  }

  function press({ timeMs, lane }) {
    const part = state.selected
    const p = state.parts[part]
    const row = { songTimeMs: timeMs, button: lane, part, timingErrorMs: null, result: p.status }
    if (p.status === 'idle') {
      const chartMs = timeMs - state.originMs
      const note = notesBetween(part, Math.floor(chartMs - hitWindowMs), Math.ceil(chartMs + hitWindowMs) + 1).find((n) =>
        n.lane === lane && Math.abs(n.timeMs - chartMs) <= hitWindowMs && !(noteKey(part, state.originMs + n.timeMs) in state.hitNotes))
      if (note) {
        const noteMs = state.originMs + note.timeMs
        const phrase = Math.floor(note.timeMs / PHRASE_MS)
        state.hitNotes[noteKey(part, noteMs)] = noteMs
        p.attempts[phrase] = (p.attempts[phrase] ?? 0) + 1
        state.streak++
        row.result = 'hit'
        row.timingErrorMs = timeMs - noteMs
        emit({ type: 'hit', part, atMs: timeMs, noteMs, note })
      } else {
        row.result = 'extra'
        breakPart(part, timeMs, 'extra')
      }
    }
    pressLog.push(row)
  }

  function deadline({ part, note, timeMs }) {
    const p = state.parts[part]
    const noteMs = state.originMs + note.timeMs
    if (part === state.selected && p.status === 'idle' && !(noteKey(part, noteMs) in state.hitNotes) &&
        noteMs - hitWindowMs >= p.availableFromMs) {
      breakPart(part, timeMs, 'miss')
    }
  }

  function breakPart(part, timeMs, reason) {
    Object.assign(state.parts[part], { status: 'broken', attempts: {} })
    state.streak = 0
    let recoverMs = boundaryAtOrAfter(timeMs)
    if (recoverMs === timeMs) recoverMs += PHRASE_MS
    emit({ type: 'break', part, atMs: timeMs, reason })
    emit({ type: 'gainRamp', part, atMs: timeMs, to: 0, durationMs: fadeMs })
    emit({ type: 'gainRamp', part, atMs: recoverMs, to: 1, durationMs: fadeMs })
  }

  function rollback(timeMs) {
    while (checkpoints.length && checkpoints.at(-1).timeMs > timeMs) checkpoints.pop()
    const checkpoint = checkpoints.pop() ?? start // replay pushes it again
    const alreadyDelivered = events.slice(checkpoint.eventCount, drained)
    state = structuredClone(checkpoint.state)
    events.length = checkpoint.eventCount
    pressLog.length = checkpoint.pressCount
    run(clockMs)
    drained = Math.min(drained, checkpoint.eventCount)
    // A fade-down already sent to the audio may no longer be true (a held-back
    // press turned a provisional miss into a hit). Bring that part back up now.
    const replayed = new Set(events.slice(checkpoint.eventCount).map(eventKey))
    for (const event of alreadyDelivered) {
      if (event.type === 'gainRamp' && event.to === 0 && !replayed.has(eventKey(event)) && state.parts[event.part].status !== 'broken') {
        corrections.push({ type: 'gainRamp', part: event.part, atMs: clockMs, to: 1, durationMs: fadeMs })
      }
    }
  }

  return {
    /** Add a press ({lane}), switch ({direction: -1 | 1}) or restart input at event.timeMs. */
    input(event) {
      const entry = { ...event, order: ORDER[event.type], seq: seq++ }
      let i = log.length
      while (i > 0 && compare(log[i - 1], entry) > 0) i--
      log.splice(i, 0, entry)
      if (entry.timeMs < clockMs) rollback(entry.timeMs)
    },

    /** Process everything strictly before clockMs. */
    advance(timeMs) {
      if (timeMs <= clockMs) return
      clockMs = timeMs
      run(clockMs)
    },

    /** Events not yet handed out, each delivered once, plus any gain corrections. */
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
      return fresh.concat(corrections.splice(0))
    },

    /** idle | active | captured | broken for a playable part right now. */
    partStatus(part) {
      const p = state.parts[part]
      if (p.status !== 'idle') return p.status
      return part === state.selected || Object.keys(p.attempts).length > 0 ? 'active' : 'idle'
    },

    /** Whether the part should auto-play a note at songTimeMs, looking ahead past the next boundary. */
    isCapturedAt(part, songTimeMs) {
      const p = state.parts[part]
      const boundaryMs = boundaryAtOrAfter(clockMs)
      if (songTimeMs < boundaryMs) return p.status === 'captured'
      const m = Math.round((boundaryMs - state.originMs) / PHRASE_MS)
      if (m > 0 && m % PHRASES_PER_LOOP === 0) return false
      if (p.status === 'captured') return true
      return p.status === 'idle' && m > 0 && p.attempts[m - 1] === phraseNotes(part, m - 1).length
    },

    get clockMs() { return clockMs },
    get originMs() { return state.originMs },
    get selected() { return state.selected },
    get streak() { return state.streak },
    /** Every deterministic output event so far, in decision order. */
    get events() { return events },
    get pressLog() { return pressLog },
  }
}
