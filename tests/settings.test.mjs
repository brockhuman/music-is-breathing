import assert from 'node:assert/strict'
import test from 'node:test'
import { config } from '../src/config.js'
import { DEFAULT_SETTINGS, SETTINGS_KEY, loadSettings, lookAheadMsForSpeed, offsetFromTaps, saveSettings } from '../src/view/settings.js'

function memoryStorage(initial = {}) {
  const data = { ...initial }
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value) },
  }
}

const blocked = {
  getItem() { throw new Error('SecurityError') },
  setItem() { throw new Error('QuotaExceededError') },
}

test('settings default to the config values', () => {
  assert.deepEqual(DEFAULT_SETTINGS, { offsetMs: 0, noteSpeed: 5, hitWindowMs: 100, autoTurn: true, volume: 0.8 })
  assert.deepEqual(loadSettings(memoryStorage()), DEFAULT_SETTINGS)
  assert.deepEqual(loadSettings(blocked), DEFAULT_SETTINGS)
  assert.deepEqual(loadSettings(null), DEFAULT_SETTINGS)
  assert.deepEqual(loadSettings(memoryStorage({ [SETTINGS_KEY]: '{not json' })), DEFAULT_SETTINGS)
})

test('all five settings save and load back', () => {
  const storage = memoryStorage()
  const settings = { offsetMs: -42, noteSpeed: 8, hitWindowMs: 60, autoTurn: false, volume: 0.35 }
  saveSettings(storage, settings)
  assert.deepEqual(JSON.parse(storage.data[SETTINGS_KEY]), settings)
  assert.deepEqual(loadSettings(storage), settings)
  assert.doesNotThrow(() => saveSettings(blocked, settings))
})

test('saved values are checked: ranges are clamped and unknown windows fall back', () => {
  const storage = memoryStorage({ [SETTINGS_KEY]: JSON.stringify({ offsetMs: 400, noteSpeed: 0.2, hitWindowMs: 90, autoTurn: 'yes', volume: 3 }) })
  assert.deepEqual(loadSettings(storage), { offsetMs: 150, noteSpeed: 1, hitWindowMs: 100, autoTurn: true, volume: 1 })
  for (const hitWindowMs of [120, 100, 60]) {
    assert.equal(loadSettings(memoryStorage({ [SETTINGS_KEY]: JSON.stringify({ hitWindowMs }) })).hitWindowMs, hitWindowMs)
  }
})

test('note speed sets how many milliseconds of notes are on the highway', () => {
  assert.equal(lookAheadMsForSpeed(1), 2520)
  assert.equal(lookAheadMsForSpeed(5), 1800)
  assert.equal(lookAheadMsForSpeed(9), 1080)
})

test('the tap test takes the median error of taps on the 8 counted clicks', () => {
  const clicks = Array.from({ length: config.tapTestClicks }, (_, k) => k * config.tapTestIntervalMs)
  const counted = clicks.slice(config.tapTestLeadInClicks)
  const late = [30, 34, 28, 41, 25, 33, 36, 31]
  assert.equal(offsetFromTaps(counted.map((c, i) => c + late[i]), clicks), 33)
  assert.equal(offsetFromTaps(counted.map((c) => c - 18), clicks), -18)
  // Taps far from any click are ignored; fewer than 5 good taps gives no result.
  assert.equal(offsetFromTaps([...counted.slice(0, 5).map((c) => c + 20), counted[5] + 240], clicks), 20)
  assert.equal(offsetFromTaps(counted.slice(0, 4).map((c) => c + 20), clicks), null)
  // Taps during the lead-in are matched to the first counted click and fall outside the window.
  assert.equal(offsetFromTaps(clicks.slice(0, 4), clicks), null)
  // A result is kept within the offset slider's range.
  assert.equal(offsetFromTaps(counted.map((c) => c + 199), clicks), 150)
})
