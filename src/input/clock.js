// Maps browser timestamps (performance.now(), event.timeStamp, Gamepad.timestamp,
// all in the same millisecond domain) to song time: milliseconds of audio the
// player is hearing, measured from song time 0. Press times also subtract the
// audio offset from Settings (positive when presses land late).

export function createClock(audioCtx, { offsetMs = 0, now = () => performance.now() } = {}) {
  let startContextTime = 0 // AudioContext seconds at song time 0
  let offset = offsetMs

  // AudioContext seconds that reach the speakers at performance time perfMs.
  function contextTimeAt(perfMs) {
    const stamp = audioCtx.getOutputTimestamp?.()
    if (stamp && stamp.contextTime > 0 && stamp.performanceTime > 0) {
      return stamp.contextTime + (perfMs - stamp.performanceTime) / 1000
    }
    return audioCtx.currentTime + (perfMs - now()) / 1000
  }

  /** Song time being heard at performance time perfMs. */
  const heardAt = (perfMs) => (contextTimeAt(perfMs) - startContextTime) * 1000
  /** Song time of a press made at performance time perfMs. */
  const songTimeAt = (perfMs) => heardAt(perfMs) - offset

  return {
    get offsetMs() { return offset },
    set offsetMs(ms) { offset = ms },
    /** Song time 0 plays at this AudioContext time (seconds). */
    startAt(contextTime) { startContextTime = contextTime },
    heardAt,
    songTimeAt,
    heardNow: () => heardAt(now()),
    now: () => songTimeAt(now()),
    /** AudioContext seconds at which a song time should sound. */
    audioTimeFor: (songTimeMs) => startContextTime + songTimeMs / 1000,
    /** Song time scheduled at an AudioContext time, without the input offset. */
    songTimeForContext: (contextTime) => (contextTime - startContextTime) * 1000,
  }
}
