# AGENTS.md

## Project
- **What:** Full-stack smart home web app (TypeScript, React, Three.js, Node.js, SQLite) pairing a control panel (`/panel`) with an isolated live 3D bedroom diorama (`/scene`).
- **Play:** `./play`
- **Verify:** `./verify`
- **Diagrams:** `./diagrams`
- **X-Ray:** `./xray`
- **Layout:** `shared/` (shared types & constants), `server/` (Node.js + SQLite backend), `web/src/api/` (shared API client), `web/src/panel/` (isolated control panel), `web/src/scene/` (isolated 3D diorama), `REQUIREMENTS.md`

## Engineering Rules
- **Challenge the premise:** Before non-trivial work, challenge the premise first: if it looks flawed or unnecessary, push back and discuss it before proposing solutions.
- **Simpler path:** Once the premise holds, check for a simpler or better option before committing to the proposed approach.
- **Scope:** Implement only what `REQUIREMENTS.md` specifies, respecting its Non-Goals.
- **Black-box verification:** Test exclusively through public boundaries (UI, HTTP/SSE/CLI, or a declared public domain contract), asserting observable behavior and domain invariants so any compliant implementation passes. Place tests outside internal source trees and test public contracts rather than private helpers or sub-components. When a slice touches timers, state machines, or concurrency/networking, add a deterministic-seed fuzz/chaos test exercising those invariants.
- **Test integrity:** Keep existing passing tests intact; escalate if one looks wrong. A white-box test coupled to private internals may be removed only during explicit audit or cleanup after a passing public-boundary test covers the same requirement.
- **Root-cause fixes:** Reproduce bugs first with a failing black-box test, then fix the root cause; escalate if it sits outside current scope or design.
- **Tight loop & Done gate:** Iterate with targeted checks and tests while coding or fixing; run the full `Verify` command once at the end and report actual output confirming exit `0`. Report `BLOCKED` (never `PASS`) if a missing tool or environment prevents verification.

## Slice Workflow
- **Specified slices only:** Build only the slice(s) I specify from `REQUIREMENTS.md` (`Active Version`), checking off `[x]` only when completely done.
- **Commit gates:** Commit and stop after I approve updated `REQUIREMENTS.md`. After I approve playtested slice(s), run `Diagrams`, commit, and stop.
