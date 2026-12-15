// Every tuning value for the game lives here. Each comment gives the unit.
export const config = Object.freeze({
  // Milliseconds on either side of a note that still count as a hit (inclusive).
  hitWindowMs: 60,
  // Analog R2 travel, 0 to 1, at which the trigger counts as a press.
  triggerThreshold: 0.5,
  // Rotations of the loop view per 8-bar loop (one loop is 12 800 ms).
  turnSpeed: 1,
  // Milliseconds of upcoming notes drawn above the hit line.
  lookAheadMs: 1600,
  // Milliseconds for each break, recovery, and restart gain ramp.
  fadeMs: 80,
  // Milliseconds added to every input time. Calibration replaces this default.
  offsetMs: 0,
})
