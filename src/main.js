// Wires the engine, audio, clock, input, scene, and settings together in the page.
// Screens: title -> play <-> pause -> results. No AudioContext exists until the
// player starts a song or the tap test.

import { createAudioEngine } from './audio/audioEngine.js'
import { config } from './config.js'
import { BAR_MS, PLAYABLE_PARTS, SECTION_COUNT, SECTION_MS, SECTIONS, SONG_MS } from './engine/chart.js'
import { createEngine } from './engine/engine.js'
import { pressLogToCsv } from './engine/pressLog.js'
import { createClock } from './input/clock.js'
import { createInputManager } from './input/inputManager.js'
import { createSceneView } from './view/sceneView.js'
import { createSettingsPanel, loadSettings, lookAheadMsForSpeed, offsetFromTaps, saveSettings } from './view/settings.js'

const $ = (selector) => document.querySelector(selector)
// Milliseconds the results wait after the last downbeat, so the finale rings out.
const RESULTS_DELAY_MS = 3200

let storage = null
try {
  storage = window.localStorage
} catch {
  // Storage blocked: settings last until the page closes.
}
const settings = loadSettings(storage)
const view = createSceneView($('#c'))
addEventListener('resize', view.resize)

let mode = 'title' // title | play | pause | results
let audioCtx = null
let audio = null
let clock = null
let engine = null
let songWindowMs = settings.hitWindowMs // the timing window of the song being played
let frozenMs = 0 // song time shown while paused or on the results
let resultsAt = 0 // performance time to show the results
let tap = null // { taps: heard song times in ms } while the tap test listens
let settingsFrom = null

const panel = createSettingsPanel({
  root: $('#settings'),
  settings,
  onChange(key) {
    saveSettings(storage, settings)
    if (key === 'autoTurn') updateTurnHint()
    if (key === 'volume') audio?.setVolume(settings.volume)
    if (key === 'offsetMs' && clock) clock.offsetMs = settings.offsetMs
  },
})

function updateTurnHint() {
  $('#turnHint').textContent = settings.autoTurn
    ? 'The game switches instruments for you.'
    : 'Switch instruments with A / D, ← / → or the D-pad.'
}
updateTurnHint()

function ensureAudio() {
  if (!audioCtx) {
    audioCtx = new AudioContext({ latencyHint: 'interactive' })
    audio = createAudioEngine(audioCtx, { volume: settings.volume })
    clock = createClock(audioCtx, { offsetMs: settings.offsetMs })
  }
  audioCtx.resume()
}

const show = (id) => document.querySelectorAll('.ov').forEach((o) => o.classList.toggle('on', '#' + o.id === id))
const settingsOpen = () => $('#settings').classList.contains('on')

// Bring the judge up to the heard clock (less the judging delay) and hand out new events.
function pump() {
  engine.advance(clock.now() - config.judgeDelayMs)
  const events = engine.drainEvents()
  audio.applyEvents(events, clock.audioTimeFor)
  view.applyEvents(events, { hitWindowMs: songWindowMs })
  if (events.some((e) => e.type === 'done')) resultsAt = performance.now() + RESULTS_DELAY_MS
}

function startSong() {
  document.activeElement?.blur?.()
  ensureAudio()
  tap = null
  const facing = view.reset()
  songWindowMs = settings.hitWindowMs
  engine = createEngine({ hitWindowMs: songWindowMs, autoTurn: settings.autoTurn, selected: PLAYABLE_PARTS[facing] })
  clock.offsetMs = settings.offsetMs
  clock.startAt(audioCtx.currentTime + (config.startLeadMs + BAR_MS) / 1000) // one count-in bar
  audio.startScheduler({ engine, clock, onTick: () => { if (mode === 'play') pump() } })
  resultsAt = 0
  mode = 'play'
  show(null)
  $('#hud').hidden = false
}

function pauseGame() {
  if (mode !== 'play') return
  frozenMs = clock.heardNow()
  mode = 'pause'
  audioCtx.suspend()
  show('#pause')
  $('#resume').focus()
}

function resumeGame() {
  if (mode !== 'pause') return
  show(null)
  audioCtx.resume().then(() => { mode = 'play' })
}

function toTitle() {
  if (audioCtx) {
    audio.stop()
    audioCtx.resume()
  }
  mode = 'title'
  $('#hud').hidden = true
  show('#title')
  $('#play').focus()
}

function showResults() {
  const s = engine.state
  mode = 'results'
  frozenMs = SONG_MS
  audio.stop()
  const total = s.hits + s.misses
  const accuracy = total ? s.hits / total : 0
  $('#rScore').textContent = s.score.toLocaleString()
  $('#rCaps').textContent = s.captures + (s.fullBands ? ` · ${s.fullBands} full band` : '')
  $('#rAcc').textContent = Math.round(accuracy * 100) + '%'
  $('#rBest').textContent = s.bestStreak
  $('#resTitle').textContent = accuracy >= 0.98 ? 'Flawless breath' : accuracy >= 0.9 ? 'In the pocket' : accuracy >= 0.8 ? 'Locked in'
    : accuracy >= 0.65 ? 'Finding the groove' : 'Song complete'
  show('#results')
  $('#again').focus()
}

function openSettings(from) {
  settingsFrom = from
  // The tap test needs the audio clock, which a paused song is holding.
  $('#tap').disabled = from === '#pause'
  panel.tapMessage(from === '#pause' ? 'The tap test is on the title screen.' : 'Tap J along with 8 clicks and the offset sets itself.')
  panel.sync()
  show('#settings')
}

function closeSettings() {
  tap = null
  show(settingsFrom)
}

function startTapTest() {
  ensureAudio()
  clock.startAt(audioCtx.currentTime + 0.6)
  const clicks = Array.from({ length: config.tapTestClicks }, (_, k) => k * config.tapTestIntervalMs)
  clicks.forEach((ms, k) => audio.playClick(clock.audioTimeFor(ms), k % 4 === 0))
  const test = (tap = { taps: [] })
  panel.tapMessage(`Listen to ${config.tapTestLeadInClicks} clicks, then tap J on the next ${config.tapTestClicks - config.tapTestLeadInClicks}.`)
  setTimeout(() => {
    if (tap !== test) return
    tap = null
    const offsetMs = offsetFromTaps(test.taps, clicks)
    if (offsetMs === null) return panel.tapMessage('Not enough taps landed. Try again.')
    settings.offsetMs = offsetMs
    saveSettings(storage, settings)
    panel.sync()
    panel.tapMessage(`Your taps land ${Math.abs(offsetMs)} ms ${offsetMs >= 0 ? 'late' : 'early'}. Offset set to ${offsetMs} ms.`)
  }, config.tapTestClicks * config.tapTestIntervalMs + 1200)
}

function downloadPressLog() {
  const url = URL.createObjectURL(new Blob([pressLogToCsv(engine?.pressLog ?? [])], { type: 'text/csv' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'press-log.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url))
}

function playPress({ timeMs, lane }) {
  view.flashPad(PLAYABLE_PARTS.indexOf(engine.selected), lane)
  if (timeMs < -config.countInIgnoreMs) return
  if (engine.state.parts[engine.selected].status === 'captured') view.capturedTip()
  engine.input({ type: 'press', timeMs, lane })
  engine.advance(timeMs + 1) // judge the press now rather than after the judging delay
  pump()
}

function playTurn({ timeMs, direction }) {
  if (!engine.input({ type: 'turn', timeMs, direction })) return
  engine.advance(timeMs + 1)
  pump()
}

// Every key and pad action lands here. Returns true when the action was used.
function onInput(action) {
  const { type } = action
  if (tap && (type === 'press' || type === 'restart')) {
    tap.taps.push(action.timeMs + clock.offsetMs) // heard time, without the offset being measured
    return true
  }
  if (settingsOpen()) {
    if (type === 'pause') closeSettings()
    return type === 'pause'
  }
  if (mode === 'play') {
    if (type === 'press') playPress(action)
    else if (type === 'turn') playTurn(action)
    else if (type === 'restart') startSong()
    else if (type === 'pause') pauseGame()
    else return false
  } else if (mode === 'title') {
    if (type !== 'press' && type !== 'confirm' && type !== 'restart') return false
    startSong()
  } else if (mode === 'pause') {
    if (type !== 'pause' && type !== 'confirm') return false
    resumeGame()
  } else if (mode === 'results') {
    if (type !== 'confirm' && type !== 'restart') return false
    startSong()
  }
  return true
}

createInputManager({
  target: window,
  getGamepads: () => navigator.getGamepads?.() ?? [],
  toSongTime: (perfMs) => (clock ? clock.songTimeAt(perfMs) : 0),
  onInput,
  triggerThreshold: config.triggerThreshold,
}).start()

let hudKey = ''
function updateHud(ms) {
  const s = engine.state
  const section = Math.min(SECTION_COUNT - 1, Math.max(0, Math.floor(ms / SECTION_MS)))
  const key = [s.score, s.multiplier, s.streak, s.hits, s.misses, section, Math.floor(ms / 250)].join()
  if (key === hudKey) return
  hudKey = key
  const total = s.hits + s.misses
  $('#score').textContent = s.score.toLocaleString()
  $('#mult').textContent = '×' + s.multiplier
  $('#streak').textContent = 'Streak ' + s.streak
  $('#acc').textContent = total ? Math.round((s.hits / total) * 100) + '% hit' : 'Ready'
  $('#secName').textContent = SECTIONS[section].name
  $('#secSub').textContent = `Section ${section + 1} of ${SECTION_COUNT}`
  $('#secBar').style.width = Math.max(0, Math.min(100, ((ms - section * SECTION_MS) / SECTION_MS) * 100)) + '%'
}

let lastFrame = performance.now()
function frame(now) {
  requestAnimationFrame(frame)
  const dt = Math.min(0.05, (now - lastFrame) / 1000)
  lastFrame = now
  let songMs = frozenMs
  if (mode === 'play') {
    pump()
    songMs = clock.heardNow()
    if (resultsAt && performance.now() > resultsAt) showResults()
  }
  view.render({
    now,
    dt,
    songMs,
    state: mode === 'title' ? null : engine.state,
    hitWindowMs: mode === 'title' ? settings.hitWindowMs : songWindowMs,
    lookAheadMs: lookAheadMsForSpeed(settings.noteSpeed),
    offsetMs: settings.offsetMs,
  })
  if (mode !== 'title') updateHud(songMs)
}

$('#play').addEventListener('click', startSong)
$('#again').addEventListener('click', startSong)
$('#restart').addEventListener('click', startSong)
$('#resume').addEventListener('click', resumeGame)
$('#quit').addEventListener('click', toTitle)
$('#toTitle').addEventListener('click', toTitle)
$('#setT').addEventListener('click', () => openSettings('#title'))
$('#setP').addEventListener('click', () => openSettings('#pause'))
$('#closeSet').addEventListener('click', closeSettings)
$('#tap').addEventListener('click', startTapTest)
$('#csvP').addEventListener('click', downloadPressLog)
$('#csvR').addEventListener('click', downloadPressLog)
addEventListener('keydown', (e) => {
  if (mode === 'title' && e.code === 'Enter' && !settingsOpen() && document.activeElement === document.body) startSong()
})
addEventListener('blur', pauseGame)
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame() })

requestAnimationFrame(frame)
$('#play').focus()
