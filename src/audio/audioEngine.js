// Web Audio output. Every sound is synthesized here; there are no sample files.
// Each part has its own bus so a mistake can dip one part without touching the
// others. AudioContext times are seconds; song times are milliseconds.

import { config } from '../config.js'
import { BAR_MS, BEAT_MS, CHORDS, EIGHTH_MS, PHRASE_MS, PLAYABLE_PARTS, SECTION_MS, SIXTEENTH_MS, SONG_MS, autoNotesBetween, chordAt } from '../engine/chart.js'

const midiToHz = (midi) => 440 * 2 ** ((midi - 69) / 12)
// Per part: bus level, reverb send, and delay send (0 to 1).
const PART_MIX = {
  drums: { level: 0.72, reverb: 0.07, delay: 0 },
  bass: { level: 0.75, reverb: 0.02, delay: 0 },
  keys: { level: 0.88, reverb: 0.3, delay: 0.12 },
  lead: { level: 0.8, reverb: 0.28, delay: 0.3 },
}

export function createAudioEngine(ctx, { volume = config.volume } = {}) {
  const gain = (value, destination) => {
    const node = ctx.createGain()
    node.gain.value = value
    if (destination) node.connect(destination)
    return node
  }

  // Master: volume -> gentle compressor -> limiter -> speakers.
  const compressor = ctx.createDynamicsCompressor()
  Object.entries({ threshold: -18, ratio: 3, attack: 0.005, release: 0.2, knee: 10 }).forEach(([k, v]) => { compressor[k].value = v })
  const limiter = ctx.createDynamicsCompressor()
  Object.entries({ threshold: -2, ratio: 20, attack: 0.001, release: 0.08, knee: 0 }).forEach(([k, v]) => { limiter[k].value = v })
  const master = gain(volume * config.masterGainScale, compressor)
  compressor.connect(limiter)
  limiter.connect(ctx.destination)

  // A 2.6 s decaying-noise reverb and a 375 ms (dotted eighth) filtered feedback delay.
  const reverbLength = Math.floor(ctx.sampleRate * 2.6)
  const impulse = ctx.createBuffer(2, reverbLength, ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const data = impulse.getChannelData(c)
    for (let i = 0; i < reverbLength; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / reverbLength) ** 3.2
  }
  const reverb = ctx.createConvolver()
  reverb.buffer = impulse
  reverb.connect(gain(0.5, master))
  const delay = ctx.createDelay(1)
  delay.delayTime.value = 0.375
  const delayFilter = filter('lowpass', 2400)
  delay.connect(delayFilter)
  delayFilter.connect(gain(0.36, delay))
  delayFilter.connect(gain(0.45, master))

  const noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
  const noiseData = noiseBuffer.getChannelData(0)
  for (let i = 0; i < noiseData.length; i++) noiseData[i] = Math.random() * 2 - 1

  const buses = Object.fromEntries(PLAYABLE_PARTS.map((part) => {
    const { level, reverb: rev, delay: dly } = PART_MIX[part]
    const bus = ctx.createGain()
    const out = gain(level, master)
    bus.connect(out)
    out.connect(gain(rev, reverb))
    if (dly) out.connect(gain(dly, delay))
    return [part, bus]
  }))
  const padDuck = ctx.createGain()
  const padBus = gain(1.5, master)
  padDuck.connect(padBus)
  padBus.connect(gain(0.5, reverb))
  const backing = gain(1, master)
  backing.connect(gain(0.25, reverb))
  const fx = gain(0.9, master)
  fx.connect(gain(0.4, reverb))

  function osc(type, hz) {
    const o = ctx.createOscillator()
    o.type = type
    o.frequency.value = hz
    return o
  }
  function filter(type, hz, q) {
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = hz
    if (q != null) f.Q.value = q
    return f
  }
  function noise(at, seconds, destination) {
    const source = ctx.createBufferSource()
    source.buffer = noiseBuffer
    source.loop = true
    source.connect(destination)
    source.start(at, Math.random() * 1.5)
    source.stop(at + seconds + 0.05)
  }
  // Silence, a fast rise to peak, then an exponential fall over `seconds`.
  function decay(node, at, peak, seconds, attack = 0.002) {
    node.gain.setValueAtTime(0, at)
    node.gain.linearRampToValueAtTime(peak, at + attack)
    node.gain.exponentialRampToValueAtTime(0.0008, at + seconds)
  }
  function play(source, at, end) {
    source.start(at)
    source.stop(end)
  }

  // Lane 1 kick, 2 snare, 3 closed hat, 4 open hat.
  function drum(lane, at, v, destination) {
    const out = gain(1, destination)
    if (lane === 1) {
      const body = osc('sine', 160)
      body.frequency.setValueAtTime(165, at)
      body.frequency.exponentialRampToValueAtTime(46, at + 0.12)
      const env = gain(0, out)
      decay(env, at, 0.95 * v, 0.45, 0.003)
      body.connect(env)
      play(body, at, at + 0.5)
      const click = filter('highpass', 2600)
      const clickEnv = gain(0, out)
      decay(clickEnv, at, 0.3 * v, 0.018, 0.001)
      noise(at, 0.03, click)
      click.connect(clickEnv)
    } else if (lane === 2) {
      const band = filter('bandpass', 1900, 0.7)
      const bandEnv = gain(0, out)
      decay(bandEnv, at, 0.85 * v, 0.2)
      noise(at, 0.24, band)
      band.connect(bandEnv)
      const snap = filter('highpass', 5200)
      const snapEnv = gain(0, out)
      decay(snapEnv, at, 0.35 * v, 0.09)
      noise(at, 0.1, snap)
      snap.connect(snapEnv)
      const tone = osc('triangle', 210)
      tone.frequency.setValueAtTime(215, at)
      tone.frequency.exponentialRampToValueAtTime(150, at + 0.08)
      const toneEnv = gain(0, out)
      decay(toneEnv, at, 0.5 * v, 0.12)
      tone.connect(toneEnv)
      play(tone, at, at + 0.15)
    } else {
      const seconds = lane === 4 ? 0.3 : 0.05
      const hat = filter('highpass', 7800)
      const env = gain(0, out)
      decay(env, at, 0.36 * v, seconds, 0.001)
      noise(at, seconds, hat)
      hat.connect(env)
    }
    return out
  }

  function bass(pitch, at, seconds, v, destination) {
    const out = gain(1, destination)
    const hz = midiToHz(pitch)
    const lp = filter('lowpass', 300, 6)
    lp.frequency.setValueAtTime(320, at)
    lp.frequency.linearRampToValueAtTime(300 + 1900 * v, at + 0.006)
    lp.frequency.exponentialRampToValueAtTime(240, at + 0.24)
    const env = gain(0, out)
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(0.55 * v, at + 0.005)
    env.gain.linearRampToValueAtTime(0.42 * v, at + seconds)
    env.gain.exponentialRampToValueAtTime(0.0008, at + seconds + 0.12)
    const saw = osc('sawtooth', hz)
    const square = osc('square', hz)
    square.detune.value = 8
    const sub = osc('sine', hz)
    saw.connect(lp)
    square.connect(gain(0.4, lp))
    sub.connect(gain(0.75, env))
    lp.connect(env)
    for (const o of [saw, square, sub]) play(o, at, at + seconds + 0.2)
    return out
  }

  // A bright poly-synth chord stab: detuned saws and a square through a resonant
  // filter that snaps open and closes fast, with a short punchy tail.
  function keys(chord, lane, at, seconds, v, destination) {
    const out = gain(1, destination)
    const tones = CHORDS[chord].keys
    const pitches = lane === 1 ? tones.slice(0, 3) : lane === 2 ? tones.slice(1, 4) : tones.slice(0, 3).map((p) => p + 12)
    const lp = filter('lowpass', 900, 7)
    lp.frequency.setValueAtTime(700, at)
    lp.frequency.linearRampToValueAtTime(5200 * v + 800, at + 0.006)
    lp.frequency.exponentialRampToValueAtTime(1100, at + 0.2)
    const hp = filter('highpass', 220, 0.7)
    const env = gain(0, out)
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(0.2 * v, at + 0.004)
    env.gain.exponentialRampToValueAtTime(0.09 * v, at + seconds)
    env.gain.exponentialRampToValueAtTime(0.0005, at + seconds + 0.18)
    const end = at + seconds + 0.22
    for (const pitch of pitches) {
      const hz = midiToHz(pitch)
      for (const cents of [-12, 0, 12]) {
        const saw = osc('sawtooth', hz)
        saw.detune.value = cents
        saw.connect(gain(0.33, lp))
        play(saw, at, end)
      }
      const square = osc('square', hz * 2)
      square.connect(gain(0.12, lp))
      play(square, at, end)
    }
    lp.connect(hp)
    hp.connect(env)
    return out
  }

  // Lead: two detuned saws and a sub square, with vibrato that fades in.
  function lead(pitch, at, seconds, v, destination) {
    const out = gain(1, destination)
    const hz = midiToHz(pitch)
    const lp = filter('lowpass', 1200, 2.5)
    lp.frequency.setValueAtTime(1200, at)
    lp.frequency.linearRampToValueAtTime(900 + 3800 * v, at + 0.015)
    lp.frequency.exponentialRampToValueAtTime(1700, at + 0.3)
    const env = gain(0, out)
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(0.2 * v, at + 0.008)
    env.gain.setTargetAtTime(0.14 * v, at + 0.02, 0.08)
    env.gain.setTargetAtTime(0, at + seconds, 0.05)
    const vibrato = osc('sine', 5.4)
    const depth = gain(0)
    depth.gain.setValueAtTime(0, at)
    depth.gain.linearRampToValueAtTime(hz * 0.007, at + 0.35)
    vibrato.connect(depth)
    const end = at + seconds + 0.45
    for (const cents of [-7, 7]) {
      const saw = osc('sawtooth', hz)
      saw.detune.value = cents
      depth.connect(saw.frequency)
      saw.connect(lp)
      play(saw, at, end)
    }
    const square = osc('square', hz / 2)
    square.connect(gain(0.3, lp))
    play(square, at, end)
    play(vibrato, at, end)
    lp.connect(env)
    return out
  }

  /** Play one note of a part at AudioContext time `at`, velocity 0 to 1. Returns its output node. */
  function voice(part, note, at, v, destination = buses[part]) {
    if (part === 'drums') return drum(note.lane, at, v, destination)
    if (part === 'bass') return bass(note.pitch, at, note.durationS, v, destination)
    if (part === 'keys') return keys(note.chord, note.lane, at, note.durationS, v, destination)
    return lead(note.pitch, at, note.durationS, v, destination)
  }

  // Backing: a pad that ducks on every beat, a heartbeat, a shaker, a breath swell, and a riser.
  function pad(chord, at, seconds) {
    const lp = filter('lowpass', 950, 0.4)
    const env = gain(0, padDuck)
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(0.05, at + 0.3)
    env.gain.setTargetAtTime(0, at + seconds, 0.22)
    const { keys: tones, root } = CHORDS[chord]
    for (const pitch of tones.slice(0, 4)) {
      for (const cents of [-9, 9]) {
        const saw = osc('sawtooth', midiToHz(pitch))
        saw.detune.value = cents
        saw.connect(lp)
        play(saw, at, at + seconds + 1.3)
      }
    }
    const sub = osc('sine', midiToHz(root + 12))
    sub.connect(gain(0.5, env))
    play(sub, at, at + seconds + 1.3)
    lp.connect(env)
  }
  function duck(at) {
    padDuck.gain.setValueAtTime(0.4, at)
    padDuck.gain.linearRampToValueAtTime(1, at + 0.34)
  }
  function heartbeat(at, v) {
    const s = osc('sine', 70)
    s.frequency.setValueAtTime(78, at)
    s.frequency.exponentialRampToValueAtTime(42, at + 0.2)
    const env = gain(0, backing)
    decay(env, at, 0.32 * v, 0.32, 0.006)
    const lp = filter('lowpass', 180)
    s.connect(lp)
    lp.connect(env)
    play(s, at, at + 0.35)
  }
  function shaker(at, v) {
    const band = filter('bandpass', 8200, 1.3)
    const env = gain(0, backing)
    decay(env, at, 0.1 * v, 0.045, 0.004)
    noise(at, 0.05, band)
    band.connect(env)
  }
  function breath(at, seconds) {
    const band = filter('bandpass', 350, 0.9)
    band.frequency.setValueAtTime(320, at)
    band.frequency.exponentialRampToValueAtTime(1500, at + seconds * 0.45)
    band.frequency.exponentialRampToValueAtTime(320, at + seconds)
    const env = gain(0, backing)
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(0.05, at + seconds * 0.45)
    env.gain.linearRampToValueAtTime(0, at + seconds)
    noise(at, seconds, band)
    band.connect(env)
  }
  function riser(at, seconds) {
    const band = filter('bandpass', 400, 1.2)
    band.frequency.setValueAtTime(400, at)
    band.frequency.exponentialRampToValueAtTime(7000, at + seconds)
    const env = gain(0, fx)
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(0.09, at + seconds)
    env.gain.linearRampToValueAtTime(0, at + seconds + 0.05)
    noise(at, seconds, band)
    band.connect(env)
  }

  // Effects.
  function click(at, accent) {
    const s = osc('sine', accent ? 1760 : 1175)
    const env = gain(0, fx)
    decay(env, at, 0.22, 0.07)
    s.connect(env)
    play(s, at, at + 0.1)
  }
  // Rising triangle notes, one every `step` seconds.
  function chime(pitches, at, step, peak, seconds, attack) {
    pitches.forEach((pitch, k) => {
      const s = osc('triangle', midiToHz(pitch))
      const env = gain(0, fx)
      decay(env, at + k * step, peak, seconds, attack)
      s.connect(env)
      play(s, at + k * step, at + k * step + seconds + 0.05)
    })
  }
  function crash(at) {
    const hp = filter('highpass', 4200)
    const env = gain(0, fx)
    decay(env, at, 0.22, 2.2, 0.003)
    noise(at, 2.2, hp)
    hp.connect(env)
    chime([62, 69, 74, 81, 86], at, 0.03, 0.05, 1.4, 0.01)
  }
  function captureFx(at) {
    chime([81, 86, 89, 93, 98], at, 0.045, 0.07, 0.5, 0.004)
    const hp = filter('highpass', 3000)
    const env = gain(0, fx)
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(0.05, at + 0.05)
    env.gain.exponentialRampToValueAtTime(0.0008, at + 0.6)
    noise(at, 0.6, hp)
    hp.connect(env)
  }
  function breakFx(at) {
    const s = osc('sawtooth', 150)
    s.frequency.setValueAtTime(150, at)
    s.frequency.exponentialRampToValueAtTime(70, at + 0.18)
    const lp = filter('lowpass', 700)
    const env = gain(0, fx)
    decay(env, at, 0.1, 0.2, 0.005)
    s.connect(lp)
    lp.connect(env)
    play(s, at, at + 0.4)
  }
  function turnFx(at) {
    const band = filter('bandpass', 700, 1.4)
    band.frequency.setValueAtTime(700, at)
    band.frequency.exponentialRampToValueAtTime(2600, at + 0.13)
    const env = gain(0, fx)
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(0.07, at + 0.03)
    env.gain.exponentialRampToValueAtTime(0.0008, at + 0.16)
    noise(at, 0.17, band)
    band.connect(env)
  }
  function finale(at) {
    pad('Dm9', at, 3.5)
    drum(1, at, 1, fx)
    bass(38, at, 2.6, 1, fx)
    keys('Dm9', 3, at, 1.6, 0.9, fx)
    lead(74, at, 2.8, 0.9, fx)
    const hp = filter('highpass', 5000)
    const env = gain(0, fx)
    decay(env, at, 0.18, 2.4, 0.002)
    noise(at, 2.4, hp)
    hp.connect(env)
  }

  // Part voices booked ahead of time, so a restart can silence them.
  let booked = []
  let lastWindow = null // { engine, untilMs }: what the scheduler last booked up to

  function bookParts(engine, fromMs, toMs, audioTimeFor, parts) {
    const entries = []
    for (const part of parts) {
      for (const note of autoNotesBetween(part, fromMs, toMs)) {
        // Notes already played by a hit have sounded; a live part plays the rest.
        if (!engine.isCapturedAt(part, note.timeMs) || note.id in engine.state.hitNotes) continue
        const at = audioTimeFor(note.timeMs)
        if (at < ctx.currentTime) continue
        booked.push({ at, node: voice(part, note, at, note.velocity * 0.9) })
        entries.push({ part, timeMs: note.timeMs, lane: note.lane, at })
      }
    }
    if (booked.length > 300) booked = booked.filter((b) => b.at > ctx.currentTime - 1)
    return entries
  }

  /**
   * Book everything with fromMs <= song time < toMs: count-in clicks, the backing
   * on the 16th grid, and every note (judged and ornament) of parts that are alive.
   * Returns the part notes booked.
   */
  function scheduleWindow(engine, fromMs, toMs, audioTimeFor) {
    for (let t = Math.ceil(fromMs / SIXTEENTH_MS) * SIXTEENTH_MS; t < toMs; t += SIXTEENTH_MS) {
      const at = audioTimeFor(t)
      if (at < ctx.currentTime || t > SONG_MS) continue
      if (t < 0) {
        if (t >= -BAR_MS && t % BEAT_MS === 0) click(at, t === -BAR_MS) // one count-in bar
        continue
      }
      if (t === SONG_MS) {
        finale(at)
        continue
      }
      if (t % BAR_MS === 0) pad(chordAt(t), at, BAR_MS / 1000)
      if (t % BEAT_MS === 0) duck(at)
      if (t % BAR_MS === 0 || t % BAR_MS === 1250) heartbeat(at, t % BAR_MS === 0 ? 1 : 0.6)
      shaker(at, t % BEAT_MS === 0 ? 1 : t % EIGHTH_MS === 0 ? 0.55 : 0.3)
      if (t % (PHRASE_MS * 2) === 0) breath(at, (PHRASE_MS * 2 / 1000) * 0.95)
      if ((t + 1000) % SECTION_MS === 0) riser(at, 1)
    }
    lastWindow = { engine, untilMs: toMs }
    return bookParts(engine, fromMs, toMs, audioTimeFor, PLAYABLE_PARTS)
  }

  /** Apply engine events: hits sound now (snapped to the note when early), a capture fills in what the scheduler skipped. */
  function applyEvents(events, audioTimeFor) {
    const now = ctx.currentTime
    for (const event of events) {
      if (event.type === 'hit') {
        voice(event.part, event.note, Math.max(now, audioTimeFor(event.noteMs)), 1)
      } else if (event.type === 'break') {
        const param = buses[event.part].gain
        param.cancelScheduledValues(now)
        param.setValueAtTime(param.value, now)
        param.linearRampToValueAtTime(config.breakDipGain, now + config.breakDipMs / 1000)
        param.linearRampToValueAtTime(1, now + config.breakRecoverMs / 1000)
        breakFx(now)
      } else if (event.type === 'capture') {
        captureFx(Math.max(now, audioTimeFor(event.atMs)))
        if (lastWindow) bookParts(lastWindow.engine, event.atMs, lastWindow.untilMs, audioTimeFor, [event.part])
      } else if (event.type === 'full') {
        crash(Math.max(now, audioTimeFor(event.atMs)))
      } else if (event.type === 'turn') {
        turnFx(now)
      }
    }
  }

  let timer = null

  /** Silence booked part notes that have not started and put every part bus back at full level. */
  function stop() {
    clearInterval(timer)
    lastWindow = null
    for (const { at, node } of booked) if (at > ctx.currentTime) node.disconnect()
    booked = []
    for (const bus of Object.values(buses)) {
      bus.gain.cancelScheduledValues(0)
      bus.gain.setValueAtTime(1, ctx.currentTime)
    }
  }

  return {
    buses,
    voice,
    scheduleWindow,
    applyEvents,
    stop,
    /** A count-in or tap-test click at AudioContext time `at`. */
    playClick: click,
    setVolume(value) { master.gain.value = value * config.masterGainScale },
    /** Book audio ahead of the AudioContext clock on a timer; onTick runs first each time. */
    startScheduler({ engine, clock, onTick = () => {} }) {
      stop()
      let untilMs = -Infinity
      timer = setInterval(() => {
        onTick()
        const nowMs = clock.songTimeForContext(ctx.currentTime)
        const fromMs = Math.max(untilMs, nowMs)
        const toMs = nowMs + config.scheduleAheadMs
        if (toMs <= fromMs) return
        scheduleWindow(engine, fromMs, toMs, clock.audioTimeFor)
        untilMs = toMs
      }, config.schedulerIntervalMs)
    },
  }
}
