// Web Audio output. Every sound is synthesized here; there are no sample files.
// Each part has its own GainNode so a break can fade one part without touching
// the others. AudioContext times are seconds; song times are milliseconds.

import { PLAYABLE_PARTS, notesBetween } from '../engine/chart.js'

const SCHEDULE_AHEAD_MS = 120 // how far past "now" the scheduler books notes
const SCHEDULER_INTERVAL_MS = 25 // scheduler tick, independent of animation frames
const SILENT = 0.0001 // exponential ramps cannot reach 0

const midiToHz = (midi) => 440 * 2 ** ((midi - 69) / 12)

export function createAudioEngine(ctx) {
  const master = ctx.createGain()
  master.connect(ctx.destination)
  const gains = {}
  // Gain targets already booked per part, so a new ramp starts from the right level.
  const ramps = {}
  for (const part of ['backing', ...PLAYABLE_PARTS]) {
    gains[part] = ctx.createGain()
    gains[part].connect(master)
    ramps[part] = [{ at: 0, to: 1 }]
  }
  let noise = null
  let timer = null

  function noiseBuffer() {
    if (!noise) {
      noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate)
      const data = noise.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    }
    return noise
  }

  function envelope(at, seconds, peak, destination) {
    const env = ctx.createGain()
    env.gain.setValueAtTime(SILENT, at)
    env.gain.linearRampToValueAtTime(peak, at + 0.004)
    env.gain.exponentialRampToValueAtTime(SILENT, at + seconds)
    env.connect(destination)
    return env
  }

  function tone(type, hz, at, seconds, peak, destination, endHz) {
    const osc = ctx.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(hz, at)
    if (endHz) osc.frequency.exponentialRampToValueAtTime(endHz, at + seconds)
    osc.connect(envelope(at, seconds, peak, destination))
    osc.start(at)
    osc.stop(at + seconds + 0.05)
  }

  function noiseBurst(at, seconds, peak, filterType, hz, destination) {
    const source = ctx.createBufferSource()
    source.buffer = noiseBuffer()
    const filter = ctx.createBiquadFilter()
    filter.type = filterType
    filter.frequency.setValueAtTime(hz, at)
    source.connect(filter)
    filter.connect(envelope(at, seconds, peak, destination))
    source.start(at)
    source.stop(at + seconds + 0.05)
  }

  const voices = {
    backing(note, at) {
      for (const pitch of note.pitches) tone('triangle', midiToHz(pitch), at, 0.3, 0.05, gains.backing)
    },
    drums(note, at) {
      if (note.lane === 1) tone('sine', 150, at, 0.25, 0.9, gains.drums, 45) // kick
      else if (note.lane === 2) { // snare
        noiseBurst(at, 0.18, 0.45, 'bandpass', 1800, gains.drums)
        tone('triangle', 190, at, 0.1, 0.25, gains.drums)
      } else noiseBurst(at, 0.05, 0.25, 'highpass', 7000, gains.drums) // hat
    },
    bass(note, at) {
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(midiToHz(note.pitch), at)
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(700, at)
      osc.connect(filter)
      filter.connect(envelope(at, 0.35, 0.5, gains.bass))
      osc.start(at)
      osc.stop(at + 0.4)
    },
  }

  function playNote(part, note, at) {
    voices[part](note, at)
  }

  /**
   * Ramp a part's gain to `to` over `seconds`, starting at the ideal time or,
   * when that has already passed (a break decided late), at the current time.
   */
  function rampGain(part, to, idealAudioTime, seconds) {
    const at = Math.max(idealAudioTime, ctx.currentTime)
    const booked = ramps[part].filter((ramp) => ramp.at < at)
    const from = booked.at(-1)?.to ?? 1
    const param = gains[part].gain
    param.cancelScheduledValues(at)
    param.setValueAtTime(from, at)
    param.linearRampToValueAtTime(to, at + seconds)
    ramps[part] = [...booked.slice(-1), { at, to }]
  }

  /** Apply engine events: hits sound now, gain ramps are booked at their song time. */
  function applyEvents(events, audioTimeFor) {
    for (const event of events) {
      if (event.type === 'hit') playNote(event.part, event.note, ctx.currentTime)
      else if (event.type === 'gainRamp') rampGain(event.part, event.to, audioTimeFor(event.atMs), event.durationMs / 1000)
    }
  }

  /** Book backing notes and captured-part notes with fromMs <= song time < toMs. */
  function scheduleWindow(engine, fromMs, toMs, audioTimeFor) {
    const booked = []
    const originMs = engine.originMs
    for (const part of ['backing', ...PLAYABLE_PARTS]) {
      for (const note of notesBetween(part, fromMs - originMs, toMs - originMs)) {
        const songTimeMs = originMs + note.timeMs
        if (part !== 'backing' && !engine.isCapturedAt(part, songTimeMs)) continue
        const at = audioTimeFor(songTimeMs)
        playNote(part, note, at)
        booked.push({ part, songTimeMs, at })
      }
    }
    return booked
  }

  return {
    gains,
    playNote,
    playClick: (at) => tone('square', 1000, at, 0.03, 0.3, master),
    rampGain,
    applyEvents,
    scheduleWindow,
    /** Book notes ahead of the AudioContext clock on a timer; onTick runs first each time. */
    startScheduler({ engine, clock, onTick = () => {} }) {
      let scheduledUntil = clock.songTimeForContext(ctx.currentTime)
      timer = setInterval(() => {
        onTick()
        const untilMs = clock.songTimeForContext(ctx.currentTime) + SCHEDULE_AHEAD_MS
        if (untilMs <= scheduledUntil) return
        scheduleWindow(engine, scheduledUntil, untilMs, clock.audioTimeFor)
        scheduledUntil = untilMs
      }, SCHEDULER_INTERVAL_MS)
    },
    stopScheduler() {
      clearInterval(timer)
    },
  }
}
