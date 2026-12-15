// Keyboard and standard-gamepad input. Every action carries the timestamp of
// the physical input, converted to song time, so polling speed and frame rate
// never shift when a press happened.

export const KEY_ACTIONS = {
  KeyJ: { type: 'press', lane: 1 },
  KeyK: { type: 'press', lane: 2 },
  KeyL: { type: 'press', lane: 3 },
  KeyA: { type: 'switch', direction: -1 },
  ArrowLeft: { type: 'switch', direction: -1 },
  KeyD: { type: 'switch', direction: 1 },
  ArrowRight: { type: 'switch', direction: 1 },
  Space: { type: 'restart' },
}

/** The action for a keydown, or null for unmapped keys and auto-repeat. */
export function keyAction(event) {
  if (event.repeat) return null
  return KEY_ACTIONS[event.code] ?? null
}

// Button indices of the W3C standard gamepad mapping.
const R2 = 7
const PAD_ACTIONS = [
  [4, { type: 'press', lane: 1 }], // L1
  [2, { type: 'press', lane: 1 }], // West
  [5, { type: 'press', lane: 2 }], // R1
  [3, { type: 'press', lane: 2 }], // North
  [R2, { type: 'press', lane: 3 }], // R2, analog
  [1, { type: 'press', lane: 3 }], // East
  [14, { type: 'switch', direction: -1 }], // D-pad left
  [15, { type: 'switch', direction: 1 }], // D-pad right
  [9, { type: 'restart' }], // Start / Options
]

/** Returns read(pad): actions for buttons that went down since the last read. */
export function createGamepadReader({ triggerThreshold }) {
  const down = new Set()
  return function read(pad) {
    const actions = []
    for (const [index, action] of PAD_ACTIONS) {
      const button = pad.buttons[index]
      if (!button) continue
      const pressed = index === R2 ? button.value >= triggerThreshold : button.pressed
      const key = pad.index + ':' + index
      if (pressed && !down.has(key)) actions.push({ ...action, timeStamp: pad.timestamp })
      if (pressed) down.add(key)
      else down.delete(key)
    }
    return actions
  }
}

export function createInputManager({ target, getGamepads, toSongTime, onInput, triggerThreshold, pollMs = 4 }) {
  const readPad = createGamepadReader({ triggerThreshold })
  let timer = null

  function onKeyDown(event) {
    const action = keyAction(event)
    if (!action) return
    event.preventDefault()
    onInput({ ...action, timeMs: toSongTime(event.timeStamp) })
  }

  // Polled on its own timer so gamepad input does not wait for animation frames.
  function poll() {
    for (const pad of getGamepads()) {
      if (pad?.mapping !== 'standard') continue
      for (const { timeStamp, ...action } of readPad(pad)) onInput({ ...action, timeMs: toSongTime(timeStamp) })
    }
  }

  return {
    poll,
    start() {
      target.addEventListener('keydown', onKeyDown)
      timer = setInterval(poll, pollMs)
    },
    stop() {
      target.removeEventListener('keydown', onKeyDown)
      clearInterval(timer)
    },
  }
}
