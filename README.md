# Music Is Breathing

An original rhythm game about building a mix as you play. Four instruments stand around you on highways of light: drums, bass, keys, and lead. Play a phrase of one part cleanly and that part comes alive and plays itself. The game turns to the next instrument for you. Build the whole song one part at a time.

## First experiment

Can a player hear the difference between an early tap and a late one, even if the screen skips a frame? Every press is measured against the audio playback position, and the same presses replayed at different display refresh rates give the same results.

## Project status

The playable prototype is here: an original song at 120 BPM in four sections, four playable parts, scoring, a 3D scene, keyboard and controller input, and settings. Everything you hear is synthesized in the browser, with no samples and no network access.

## Play on a Mac

You need Node.js 22 or later and Chrome.

1. Plug in wired headphones. Bluetooth headphones add a delay that changes from moment to moment.
2. Connect a controller if you want to use one (any controller Chrome reads as a standard gamepad).
3. From the repository root, run `node play.mjs`, then open <http://127.0.0.1:8000/> in Chrome.
4. Press **Play**. One count-in bar, then the song starts.
5. If hits feel early or late, open **Settings** from the title screen and run the **Tap test**. It is optional.
6. From **Pause** or the results, **Download press log (CSV)** saves every press with its song time, lane button, part, timing error, and result.

## Controls

| Action | Keyboard | Controller |
| --- | --- | --- |
| Lane 1 | J | L1 or West (□ / X) |
| Lane 2 | K | R1 or North (△ / Y) |
| Lane 3 | L | R2 or East (○ / B) |
| Turn left / right (manual mode only) | A / D or ← / → | D-pad left / right |
| Pause | Esc or P | Start / Options |
| Resume | Esc | Start or South (✕ / A) |
| Restart | Space | |
| Start from the title | Enter, Space, or a lane key | South (✕ / A) or a lane button |
| Play again from the results | Space | South (✕ / A) |

Holding a key down does not repeat it. R2 counts as pressed once it passes the trigger threshold. The game pauses itself when the window loses focus.

## The song

- **Tempo.** 120 BPM in 4/4. A beat is 500 ms, a bar 2 000 ms, and a phrase two bars (4 000 ms).
- **Sections.** Eight phrases make a section (32 s). The song is four sections, 128 s in all: **Inhale** (the sparsest), **Hold**, **Exhale**, and **Breathe** (the densest). The last phrase of each section has a drum fill.
- **Judged notes and ornaments.** The notes on the highway are the judged notes you play. Every note sits on the 16th-note grid (125 ms). No judged note falls in the last eighth (250 ms) of a phrase, which leaves time to turn. A part that is alive also plays auto-play ornaments you never press: extra hats including an open hat on the last eighth of each bar, bass ghost notes on the last eighth of each bar, and in Breathe 16th-note hats. Some ornaments therefore sound in the last eighth of a phrase.

## Rules

- **Timing.** A press is a hit within the timing window of a note on that lane, early or late: ±100 ms by default, and the edge itself counts. Each note can be hit once. Within 25 ms is **Perfect**.
- **Capture.** Hit every note of a phrase on the part you face and that part comes alive at the moment of the last hit. It plays itself, ornaments included, until the section ends. Presses on a live part are logged and change nothing.
- **Mistakes.** A missed note, or a press with no note in the window, costs that phrase: the phrase can no longer capture, and your streak and multiplier reset. The part never goes silent. It dips for a moment, its next note is live straight away, and a clean next phrase still captures it.
- **Near misses.** For a press outside the window, the game finds the closest unplayed note of the part within 200 ms, on any lane, and tells you if you were early, late, or on the wrong key. If that note is on the lane you pressed, it is used up, so one mistake is not counted twice.
- **Turning.** A turn takes effect at once. Notes already passing when you turn to a part are not counted against you. Parts you are not facing are never judged.
- **Automatic switching (default).** Each capture moves you to the next instrument. Turn keys and the D-pad have no effect. When all four parts are looping, listen until the next section or the end of the song.
- **Manual switching.** Turn off automatic switching in Settings to choose your next instrument. A turn skips any parts already looping. If only your instrument is left to play, you stay there.
- **Sections.** Every section start resets all four parts, and you build the mix again. The song ends after the fourth section, and the results show your score, captures, notes hit, and best streak.
- **Restart.** Space restarts the song from the count-in.

## Scoring

- A hit scores 10 points if Perfect and 6 otherwise, times the multiplier.
- The multiplier starts at ×1 and rises by 1 with every capture, up to ×4. A mistake sets it back to ×1.
- A capture scores 25 points for each note in the phrase, times the multiplier after the capture.
- Having all four parts alive at once scores 1 000 points.

## Settings

Settings are saved in the browser and apply at once unless noted.

- **Audio offset** (−150 to 150 ms): moves every press earlier or later. Positive values are for presses that land late.
- **Tap test** (optional, title screen only): listen to 4 clicks, then tap J (or any lane) on the next 8. The middle of your timing errors becomes the offset. Play never requires it.
- **Note speed** (1 to 9): how fast notes travel, from 2.5 s of notes on screen at 1 to about 1 s at 9.
- **Switch instruments automatically** applies from the next song start.
- **Timing window**: Relaxed (±120 ms), Normal (±100 ms), or Tight (±60 ms). Applies from the next song start.
- **Volume** (0 to 100%).

Every tuning value is in [src/config.js](src/config.js) with its unit, and the song is in [src/engine/chart.js](src/engine/chart.js).

## Development

With Git and Node.js 22 or later installed, run the checks from the repository root.

```sh
node --test
```

The checks use only built-in Node.js modules and need no audio device. See [AGENTS.md](AGENTS.md) for the review process.
