# Contributing to Music Is Breathing

Keep changes within the scope of the current task. Use original music and artwork or material explicitly cleared for publication. Keep private design notes and credentials out of this public repository.

For timing changes, specify the units and add a repeatable test that runs without an audio device. Report any listening or controller checks separately.

Run `node --test` from the repository root. Open a draft pull request against `main` and leave the merge to the owner. Avoid changes to the workflow queue on `t3-state`.

## Merge rules
- who: owner-only
- conditions: green required CI + QA PASS on exact 40-char head SHA, pinned squash merge
- deploy-on-merge: no
