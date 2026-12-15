// Every tuning value for the game lives here. Each comment gives the unit.

// Timing window choices in Settings: milliseconds on either side of a note.
export const HIT_WINDOW_PRESETS = Object.freeze({ relaxed: 120, normal: 100, tight: 60 })

export const config = Object.freeze({
  // Milliseconds on either side of a note that still count as a hit (inclusive).
  hitWindowMs: HIT_WINDOW_PRESETS.normal,
  // Milliseconds of timing error that still score as a perfect hit.
  perfectWindowMs: 25,
  // Milliseconds the judge waits behind the heard clock before deciding a miss,
  // so a press already on its way is judged before its note is called missed.
  judgeDelayMs: 80,
  // Milliseconds around an off-window press searched for the note it was aimed at.
  nearNoteMs: 200,
  // Milliseconds after an auto-turn during which a manual turn is ignored.
  autoTurnGuardMs: 400,
  // Analog R2 travel, 0 to 1, at which the trigger counts as a press.
  triggerThreshold: 0.5,
  // Note speed setting, 1 (slow) to 9 (fast). See lookAheadMsForSpeed in src/view/settings.js.
  noteSpeed: 5,
  noteSpeedMin: 1,
  noteSpeedMax: 9,
  // Milliseconds of notes on screen at speed 0, and fewer milliseconds per speed step.
  lookAheadBaseMs: 2700,
  lookAheadPerSpeedMs: 180,
  // Milliseconds subtracted from every press. Positive when presses land late.
  offsetMs: 0,
  offsetMinMs: -150,
  offsetMaxMs: 150,
  // Master volume, 0 to 1, and the master gain (0 to 1) at full volume.
  volume: 0.8,
  masterGainScale: 0.62,
  // Turn to the next part that is not alive yet after a capture (on or off).
  autoTurn: true,
  // Milliseconds of audio booked ahead of the AudioContext clock, and milliseconds between bookings.
  scheduleAheadMs: 200,
  schedulerIntervalMs: 25,
  // Milliseconds of AudioContext lead before the count-in bar starts.
  startLeadMs: 120,
  // Presses more than this many milliseconds before bar 1 are count-in fidgets and ignored.
  countInIgnoreMs: 150,
  // A mistake dips the part to this gain (0 to 1) over breakDipMs milliseconds,
  // then returns to full gain breakRecoverMs milliseconds after the mistake.
  breakDipGain: 0.4,
  breakDipMs: 30,
  breakRecoverMs: 250,
  // Tap test: clicks in total, clicks to listen to before tapping, and milliseconds between clicks.
  tapTestClicks: 12,
  tapTestLeadInClicks: 4,
  tapTestIntervalMs: 500,
  // Milliseconds from a tap to its click beyond which the tap is ignored, and taps needed for a result.
  tapTestMaxErrorMs: 200,
  tapTestMinTaps: 5,
  // Points per hit (perfect or not), the highest multiplier, capture points per phrase note,
  // and the bonus for having all four parts alive at once. Hit and capture points are multiplied.
  scoring: Object.freeze({
    perfectHit: 10,
    hit: 6,
    maxMultiplier: 4,
    capturePerNote: 25,
    fullBand: 1000,
  }),
})
