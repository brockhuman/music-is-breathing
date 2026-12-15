// Tap-along calibration. The player taps with 8 clicks; the median distance
// between each tap and its click is the combined audio-plus-input latency.
// The offset (its negative) is added to every input time and kept in localStorage.

const STORAGE_KEY = 'music-is-breathing.offsetMs'
const CLICK_COUNT = 8
const CLICK_INTERVAL_MS = 500
const MIN_TAPS = 4

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** Offset in ms that moves taps onto the clicks they were aimed at. */
export function offsetFromTaps(tapTimesMs, clickTimesMs) {
  const errors = tapTimesMs.map((tap) => {
    const nearest = clickTimesMs.reduce((best, click) => (Math.abs(click - tap) < Math.abs(best - tap) ? click : best))
    return tap - nearest
  })
  return -Math.round(median(errors))
}

function loadOffset(storage, fallbackMs) {
  try {
    const stored = storage.getItem(STORAGE_KEY)
    return stored !== null && Number.isFinite(Number(stored)) ? Number(stored) : fallbackMs
  } catch {
    return fallbackMs
  }
}

/**
 * Wires the calibration panel. onStart(clickTimesMs) must play the clicks at
 * those song times (raw, before the offset); taps are then passed to tap().
 */
export function createCalibration({ root, storage, defaultOffsetMs, onOffsetChange, onStart }) {
  const output = root.querySelector('[data-cal-offset]')
  const status = root.querySelector('[data-cal-status]')
  const startButton = root.querySelector('[data-cal-start]')
  let offsetMs = loadOffset(storage, defaultOffsetMs)
  let session = null

  function setOffset(ms) {
    offsetMs = ms
    output.value = String(ms)
    try {
      storage.setItem(STORAGE_KEY, String(ms))
    } catch {
      // Private windows may refuse storage; the offset still applies for this visit.
    }
    onOffsetChange(ms)
  }

  async function start() {
    const clickTimesMs = Array.from({ length: CLICK_COUNT }, (_, i) => (i + 1) * CLICK_INTERVAL_MS)
    session = { clickTimesMs, taps: [] }
    startButton.disabled = true
    status.textContent = 'Tap with each click…'
    await onStart(clickTimesMs)
    setTimeout(finish, (CLICK_COUNT + 1) * CLICK_INTERVAL_MS + 300)
  }

  function finish() {
    const { clickTimesMs, taps } = session
    session = null
    startButton.disabled = false
    if (taps.length < MIN_TAPS) {
      status.textContent = 'Only ' + taps.length + ' taps heard. Try again.'
      return
    }
    setOffset(offsetFromTaps(taps, clickTimesMs))
    status.textContent = 'Calibrated from ' + taps.length + ' taps.'
  }

  startButton.addEventListener('click', start)
  for (const button of root.querySelectorAll('[data-cal-nudge]')) {
    button.addEventListener('click', () => setOffset(offsetMs + Number(button.dataset.calNudge)))
  }
  output.value = String(offsetMs)

  return {
    get offsetMs() { return offsetMs },
    get active() { return session !== null },
    /** A tap at a raw song time (before the offset is added). */
    tap(rawSongTimeMs) {
      session?.taps.push(rawSongTimeMs)
    },
  }
}
