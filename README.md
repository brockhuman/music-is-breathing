# Music Is Breathing

An original rhythm game about building a mix as you play. Imagine a drum loop on its own. You tap out a bass line, hear it settle into the groove, then move on to a new part while the bass keeps playing.

## First experiment

Can a player hear the difference between an early tap and a late one, even if the screen skips a frame? Start with a click and a single rhythm. Measure each tap against the audio playback position, then replay those same taps at different display refresh rates. The timing results should agree.

## Project status

This repository contains the project brief and contribution checks. There is no playable build yet.

## Development

With Git and Node.js 22 or later installed, run the checks from the repository root.

```sh
node --test
```

The checks use only built-in Node.js modules. Changes arrive as draft pull requests against `main`, and the owner reviews and merges them. See [AGENTS.md](AGENTS.md) for the review process.
