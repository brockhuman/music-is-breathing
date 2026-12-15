// The five player settings, kept in localStorage, and the Settings panel controls.
// The tap test is optional: Play never waits for it.

import { HIT_WINDOW_PRESETS, config } from '../config.js'

export const SETTINGS_KEY = 'mib.settings'

export const DEFAULT_SETTINGS = Object.freeze({
  offsetMs: config.offsetMs, // milliseconds subtracted from presses
  noteSpeed: config.noteSpeed, // 1 to 9
  hitWindowMs: config.hitWindowMs, // one of HIT_WINDOW_PRESETS, milliseconds
  autoTurn: config.autoTurn,
  volume: config.volume, // 0 to 1
})

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)

/** Milliseconds of upcoming notes shown on the highway at a note speed. */
export const lookAheadMsForSpeed = (speed) => config.lookAheadBaseMs - speed * config.lookAheadPerSpeedMs

/** Saved settings, each checked and replaced by its default when missing or invalid. */
export function loadSettings(storage) {
  let saved = {}
  try {
    saved = JSON.parse(storage.getItem(SETTINGS_KEY)) ?? {}
  } catch {
    // Storage blocked or unreadable: play with the defaults.
  }
  const settings = { ...DEFAULT_SETTINGS }
  if (isNumber(saved.offsetMs)) settings.offsetMs = Math.round(clamp(saved.offsetMs, config.offsetMinMs, config.offsetMaxMs))
  if (isNumber(saved.noteSpeed)) settings.noteSpeed = Math.round(clamp(saved.noteSpeed, config.noteSpeedMin, config.noteSpeedMax))
  if (Object.values(HIT_WINDOW_PRESETS).includes(saved.hitWindowMs)) settings.hitWindowMs = saved.hitWindowMs
  if (typeof saved.autoTurn === 'boolean') settings.autoTurn = saved.autoTurn
  if (isNumber(saved.volume)) settings.volume = clamp(saved.volume, 0, 1)
  return settings
}

export function saveSettings(storage, settings) {
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    // Storage blocked or full: the settings still apply until the page closes.
  }
}

/**
 * The audio offset from a tap test, in milliseconds (positive when taps land late),
 * or null when too few taps landed near a click. Taps and clicks are heard song
 * times in milliseconds; the lead-in clicks are only for listening.
 */
export function offsetFromTaps(tapsMs, clicksMs) {
  const counted = clicksMs.slice(config.tapTestLeadInClicks)
  const errors = tapsMs
    .map((tap) => tap - counted.reduce((best, click) => (Math.abs(click - tap) < Math.abs(best - tap) ? click : best)))
    .filter((error) => Math.abs(error) < config.tapTestMaxErrorMs)
    .sort((a, b) => a - b)
  if (errors.length < config.tapTestMinTaps) return null
  return Math.round(clamp(errors[errors.length >> 1], config.offsetMinMs, config.offsetMaxMs))
}

/** Binds the Settings panel controls to `settings`; onChange(key) runs after each change. */
export function createSettingsPanel({ root, settings, onChange }) {
  const $ = (id) => root.querySelector('#' + id)
  const controls = { offsetMs: $('off'), noteSpeed: $('spd'), hitWindowMs: $('win'), autoTurn: $('auto'), volume: $('vol') }

  function sync() {
    controls.offsetMs.value = settings.offsetMs
    $('offV').textContent = settings.offsetMs + ' ms'
    controls.noteSpeed.value = settings.noteSpeed
    $('spdV').textContent = settings.noteSpeed
    controls.hitWindowMs.value = settings.hitWindowMs
    $('winV').textContent = '±' + settings.hitWindowMs + ' ms'
    controls.autoTurn.checked = settings.autoTurn
    controls.volume.value = settings.volume
    $('volV').textContent = Math.round(settings.volume * 100) + '%'
  }

  for (const [key, control] of Object.entries(controls)) {
    control.addEventListener(control.type === 'range' ? 'input' : 'change', () => {
      settings[key] = control.type === 'checkbox' ? control.checked : Number(control.value)
      sync()
      onChange(key)
    })
  }
  sync()

  return {
    sync,
    /** Show a tap-test message under the button. */
    tapMessage(text) { $('tapMsg').textContent = text },
  }
}
