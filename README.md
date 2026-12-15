# Music Is Breathing

An original rhythm game about building a mix as you play. Imagine a drum loop on its own. You tap out a bass line, hear it settle into the groove, then move on to a new part while the bass keeps playing.

## First experiment

Can a player hear the difference between an early tap and a late one, even if the screen skips a frame? Start with a click and a single rhythm. Measure each tap against the audio playback position, then replay those same taps at different display refresh rates. The timing results should agree.

## Project status

The first playable exercise is here: an original 8-bar loop at 150 BPM with a backing pulse, a drum part, and a bass part. You switch between drums and bass, and each part you play cleanly keeps playing on its own. Everything you hear is synthesized in the browser. There is no scoring yet.

## Play on a Mac

You need Node.js 22 or later and Chrome.

1. Plug in wired headphones. Bluetooth headphones add a delay that changes from moment to moment.
2. Connect a controller if you want to use one (any controller Chrome reads as a standard gamepad).
3. From the repository root, run `node play.mjs`, then open <http://127.0.0.1:8000/> in Chrome.
4. Calibrate first: press **Start clicks** and tap J, K, L or any lane button along with the 8 clicks. The game measures how late your taps land and corrects every later press by that amount. Use the −5 ms and +5 ms buttons to adjust by hand. Chrome remembers the offset.
5. Press **Play**. One count-in bar, then bar 1 starts.
6. After playing, **Download press log (CSV)** saves every press with its song time, lane button, part, timing error, and result.

## Controls

| Action | Keyboard | Controller |
| --- | --- | --- |
| Lane 1 | J | L1 or West (□ / X) |
| Lane 2 | K | R1 or North (△ / Y) |
| Lane 3 | L | R2 or East (○ / B) |
| Switch part | A / D or ← / → | D-pad left / right |
| Restart | Space | Start / Options |

Holding a key down does not repeat it. R2 counts as pressed once it passes the trigger threshold.

## Rules

- **Timing.** A press counts as a hit when it lands within 60 ms of a note, early or late. At 61 ms it does not. Each note can be hit once; if two notes on the same lane could match, the earlier one is taken.
- **Phrases.** The loop is four 2-bar phrases of 3.2 seconds each. Drum phrases end on the "and" of beat 4, 200 ms before the next downbeat. Bass phrases start on the downbeat.
- **Switching.** A switch takes effect at once. A press 1 ms before a switch still goes to the old part. The 200 ms gap is enough to finish a drum phrase, switch, and catch the bass downbeat.
- **Capture.** Hit every note in a phrase and the part is captured when the phrase ends, even if you have already switched away. A captured part plays itself in time. Presses on it are logged but change nothing.
- **Breaks.** While a part is selected, a missed note or a press with no note nearby breaks it. Only that part fades out. Your streak resets, and the other parts keep playing. A broken part stays silent until the next phrase starts, then fades back in and is ready to play again.
- **Parts you are not playing.** A part you have not selected is never judged. Notes that were already passing when you switched to a part are not counted against you.
- **Section reset.** At bar 1 of every pass through the loop, the drums and bass go back to the start, and you build the mix again. The backing pulse always plays at full level.
- **Restart.** Restart clears both parts and your streak. After one count-in bar, the loop starts again from bar 1.

Every time setting is in [src/config.js](src/config.js) with its unit.

## Development

With Git and Node.js 22 or later installed, run the checks from the repository root.

```sh
node --test
```

The checks use only built-in Node.js modules and need no audio device. See [AGENTS.md](AGENTS.md) for the review process.
