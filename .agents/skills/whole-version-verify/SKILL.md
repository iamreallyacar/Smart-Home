---
name: whole-version-verify
disable-model-invocation: true
description: Stage 3 whole-version adversarial audit, report merge, and root-cause fix pass.
---

# Whole-Version Adversarial Verification

## Phase 1: Independent Read-Only Audit (Stop Before Fixing)
Read-only phase: leave all tracked files untouched.

1. Read `REQUIREMENTS.md` (including **Non-Goals** and **Domain Rules**) and `AGENTS.md`.
2. Confirm zero `[ ]` items remain in `REQUIREMENTS.md`; report any unchecked items as findings.
3. Run the repo's `X-Ray` command from `AGENTS.md` to flag dead code and orphan files. Defer non-blocking structural refactors to Stage 1 of the next version.
4. Audit the entire app for:
   - Missing or partially met requirements and Non-Goal scope creep.
   - Cross-slice interaction bugs, state/ordering/timing bugs, and edge cases.
   - White-box or weak tests (importing private internals, mocking the unit under test, or asserting internal implementation details instead of public-boundary behavior).
   - Broken or slow repo tooling (`Verify`, `X-Ray`, `Diagrams`, `Play`, and missing black-box test import boundaries).
5. Prove every behavioral bug with an exact reproduction or a failing black-box test in a temporary scratch path (clean up temporary files or list them clearly). Focus strictly on behavioral bugs, requirements gaps, white-box/weak tests, and broken tooling.
6. If a missing tool or environment blocks verification, report `BLOCKED` with what is missing.
7. Return findings ranked by severity (`Critical`, `High`, `Medium`, `Low`), then **stop and wait for the user** (either to supply an external audit report to merge, or to tell you to proceed to Phase 2).

## Phase 2: Verify, Merge & Fix
Once the user supplies an external audit report (e.g. `/tmp/audit-<repo-name>/FINAL_REPORT.md`) or tells you to proceed:

1. **Verify & Merge (when an external report is provided):**
   - For every reported finding (`Critical`, `High`, `Medium`, `Low`), inspect the cited `file:line` and check `REQUIREMENTS.md` (including **Non-Goals**).
   - Drop false positives, duplicates, Non-Goal noise, and pure style nitpicks (anything already passing the repo's linter/formatter); list each dropped item individually with a 1-line rationale.
   - Merge all confirmed findings with your Phase 1 findings into one deduplicated list.
2. **Auto-Fix Rule (Binary):**
   - **Fix all confirmed in-scope findings (`Critical`, `High`, `Medium`, `Low`):** Fix every confirmed in-scope bug, edge case, broken/flaky test assertion, dead code/orphan file, and tooling gap. For each bug fix, add a permanent public-boundary black-box regression test reproducing it and fix the root cause.
   - **White-box test replacement:** Keep existing passing tests intact unless confirmed white-box (coupled to private internals). A confirmed white-box test may be removed only after a passing public-boundary black-box test covers the same requirement.
   - **Strict deferral boundary:** Fix all confirmed in-scope `Critical` and `High` bugs. Defer a `Medium` or `Low` finding *only* if it requires changing `REQUIREMENTS.md`/Non-Goals, changing infrastructure or major dependencies, or rewriting a multi-module subsystem/media pipeline (defer those to Stage 1 of the next version).
   - **Individual accounting:** List every dropped or deferred finding individually (one line per ID) with its exact rationale.
   - Leave `REQUIREMENTS.md` folding to the Ship step after full playtesting.
3. **Tight Loop & Done Gate:** Batch fixes and iterate with targeted checks/tests while fixing. Once all fixes are in place, run the repo's full `Verify` command from `AGENTS.md` and report actual output confirming exit `0`, along with a concise summary of fixed items, deferred items, and dropped false positives/nitpicks.
