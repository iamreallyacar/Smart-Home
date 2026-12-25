# AGENTS.md

## Project
- **What:** Full-stack smart home web app (TypeScript, React, Three.js, Node.js, SQLite) pairing a control panel (`/panel`) with an isolated live 3D bedroom diorama (`/scene`).
- **Play:** `./play`
- **Verify:** `./verify`
- **Diagrams:** `(not yet configured)`
- **X-Ray:** `./xray`
- **Layout:** `shared/` (shared types & constants), `server/` (Node.js + SQLite backend), `web/src/api/` (shared API client), `web/src/panel/` (isolated control panel), `web/src/scene/` (isolated 3D diorama), `REQUIREMENTS.md`

## Engineering Rules
- **Challenge the premise:** Before non-trivial work, challenge the premise first: if it looks flawed or unnecessary, push back and discuss it before proposing solutions.
- **Simpler path:** Once the premise holds, check for a simpler or better option before committing to the proposed approach.
- **Scope:** Implement only what `REQUIREMENTS.md` specifies, respecting its Non-Goals.
- **Verification:** Test only observable behavior and invariants (black-box); any compliant implementation must pass the same tests. Whenever a slice touches timers, state machines, or concurrency/networking, add a deterministic-seed fuzz/chaos test exercising those invariants.
- **Test integrity:** Keep all existing passing tests intact (never weaken, skip, or delete them to make code pass). If an existing test looks wrong, stop and escalate.
- **Root-cause fixes:** Reproduce bugs first, then fix the root cause; if it sits outside current scope or design, stop and escalate.
- **Done gate:** Run the `Verify` command above and report actual output confirming exit `0` before declaring work done. If a missing tool or environment blocks verification, report `BLOCKED`, never `PASS`.

## Slice Workflow
- **Specified slices only:** Build only the slice(s) I specify. Track completed items with `- [ ]` / `- [x]` in `REQUIREMENTS.md`, checking off `[x]` only when an item is completely done.
- **Commit gates:** When I approve updated `REQUIREMENTS.md`, commit and stop. When I approve playtested slice(s), run the `Diagrams` command above, commit, and stop.
