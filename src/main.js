// Wires the engine, audio, input, view, and calibration together in the page.
// No AudioContext exists until the player clicks a button.

import { createAudioEngine } from './audio/audioEngine.js'
import { config } from './config.js'
import { BAR_MS, PLAYABLE_PARTS } from './engine/chart.js'
import { createEngine } from './engine/engine.js'
import { pressLogToCsv } from './engine/pressLog.js'
import { createClock } from './input/clock.js'
import { createInputManager } from './input/inputManager.js'
import { createCalibration } from './view/calibration.js'
import { createWireframeView } from './view/wireframeView.js'

const view = createWireframeView(document.getElementById('view'), config)
const statusLine = document.getElementById('status')
const idleStatuses = Object.fromEntries(PLAYABLE_PARTS.map((part) => [part, 'idle']))

let audioCtx = null
let clock = null
let audio = null
let engine = null
let running = false

const calibration = createCalibration({
  root: document.getElementById('calibration'),
  storage: window.localStorage,
  defaultOffsetMs: config.offsetMs,
  onOffsetChange: (ms) => {
    if (clock) clock.offsetMs = ms
  },
  onStart: async (clickTimesMs) => {
    await ensureAudio()
    stopGame()
    clock.startAt(audioCtx.currentTime)
    for (const t of clickTimesMs) audio.playClick(clock.audioTimeFor(t))
  },
})

// Called only from click handlers: the browser allows audio after a gesture.
async function ensureAudio() {
  if (!audioCtx) {
    audioCtx = new AudioContext({ latencyHint: 'interactive' })
    clock = createClock(audioCtx, { offsetMs: calibration.offsetMs })
    audio = createAudioEngine(audioCtx)
    createInputManager({
      target: window,
      getGamepads: () => navigator.getGamepads(),
      toSongTime: clock.songTimeAt,
      onInput,
      triggerThreshold: config.triggerThreshold,
    }).start()
  }
  await audioCtx.resume()
}

function onInput(action) {
  if (calibration.active) {
    if (action.type === 'press') calibration.tap(action.timeMs - clock.offsetMs)
    return
  }
  if (!running) return
  engine.input(action)
  pump()
}

// Bring the engine up to the clock and send its new events to the audio.
function pump() {
  engine.advance(clock.now())
  audio.applyEvents(engine.drainEvents(), clock.audioTimeFor)
}

async function startGame() {
  await ensureAudio()
  stopGame()
  engine = createEngine(config)
  clock.startAt(audioCtx.currentTime + BAR_MS / 1000) // one count-in bar before bar 1
  audio.startScheduler({ engine, clock, onTick: pump })
  running = true
  requestAnimationFrame(frame)
}

function stopGame() {
  if (!running) return
  audio.stopScheduler()
  running = false
}

function frame() {
  if (!running) return
  pump()
  const statuses = Object.fromEntries(PLAYABLE_PARTS.map((part) => [part, engine.partStatus(part)]))
  view.render({ chartMs: clock.now() - engine.originMs, selected: engine.selected, statuses })
  statusLine.textContent = 'Playing ' + engine.selected + ' · ' + PLAYABLE_PARTS.map((part) => part + ' ' + statuses[part]).join(' · ')
  requestAnimationFrame(frame)
}

function downloadPressLog() {
  const rows = engine?.pressLog ?? []
  const url = URL.createObjectURL(new Blob([pressLogToCsv(rows)], { type: 'text/csv' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'press-log.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url))
}

// Keep Space and the arrow keys for the game rather than the focused button.
for (const button of document.querySelectorAll('button')) {
  button.addEventListener('click', () => button.blur())
}
document.getElementById('play').addEventListener('click', startGame)
document.getElementById('download').addEventListener('click', downloadPressLog)

view.render({ chartMs: 0, selected: PLAYABLE_PARTS[0], statuses: idleStatuses })
