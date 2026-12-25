---
name: adversarial-audit
disable-model-invocation: true
description: Stage 3 read-only adversarial static + live black-box audit using 6–7 parallel sub-agents.
---

# Universal Adversarial Audit (Read-Only, Parallel Sub-Agents)

Orchestrate a deep, adversarial static + live black-box audit by dispatching all specialized sub-agents in one parallel batch, then synthesize their verified findings into a single prioritized report for handoff to `whole-version-verify` Phase 2.

## Hard Constraints
1. **Strict Read-Only on App Code:** Leave all tracked repo files untouched. Write reports, sandbox outputs, consumer test scripts, and artifacts **only** under `/tmp/audit-<repo-name>/`.
2. **Respect Non-Goals:** Treat `REQUIREMENTS.md` **Non-Goals** as out-of-scope; exclude them from findings.
3. **Non-Prod & Sandbox Safety:** Target only local/non-prod surfaces or isolated temp sandboxes under `/tmp/audit-<repo-name>/sandbox/` (redirecting `HOME`, config/data, and output dirs). Keep production domains, real user data/home dirs, payment cards, and live external webhooks/APIs untouched.
4. **Evidence or Drop:** Static findings require an exact `file:line` reference and code quote. Runtime findings require exact repro steps/commands, target surface, observed stdout/stderr/console/network/state evidence, and artifact/screenshot paths under `/tmp/audit-<repo-name>/artifacts/` when applicable.
5. **Use Real Tools:** Static sub-agents run read-only CLI diagnostics (`X-Ray`, typecheck, linter, dependency audit, ripgrep). Live sub-agent(s) execute the real built/running software via its active live harness.

---

## Phase 1: Reconnaissance (Before Dispatching)
1. Read `AGENTS.md` (for `Play`, `Verify`, `X-Ray`, `Diagrams` commands) and `REQUIREMENTS.md` (including **Non-Goals** and **Domain Rules**). Confirm zero `[ ]` items remain; flag any remaining unchecked items.
2. Run the repo's `X-Ray` command (read-only) to capture dead code, orphan files, and structural hotspots.
3. **Select Live Harness(es):** Tag the repo with one (or more, for hybrids) of:
   - `WEB_APP` — browser UI, full-stack web app, or HTTP/WS/RPC API service *(dispatches **two** parallel live agents: `6a-live-api` and `6b-live-ui`)*
   - `CLI_PIPELINE` — CLI tool, TUI, worker, batch/ETL, or local ML/research pipeline *(dispatches `06-live-qa`)*
   - `GAME_APP` — Godot/game engine project or native interactive/multiplayer app *(dispatches `06-live-qa`)*
   - `LIBRARY_SDK` — importable package, module, plugin, or SDK *(dispatches `06-live-qa`)*
4. Inspect repository layout, entry points, public surfaces, state stores, trust/auth boundaries, irreversible side effects, and external/local-server integrations. Infer test accounts/fixtures from `AGENTS.md`, `GUIDE.md`, seed scripts, or sample fixtures.
5. **Check Runtime Readiness:** Verify whether the target can run right now (URL reachable, binary/package builds, local model/DB server up, or engine/harness available). Record any blocker so live agent(s) fail fast (or run against a small fixture) instead of hanging.
6. Write `/tmp/audit-<repo-name>/00-context.md` containing:
   - **Active Live Harness(es)** & tech stack
   - Entry points and `AGENTS.md` commands (`Play`, `Verify`, `X-Ray`, `Diagrams`)
   - Explicit **Non-Goals** and **Domain Rules** from `REQUIREMENTS.md`
   - Summary of `X-Ray` findings (dead code / orphan files / hotspots)
   - Full inventory of public surfaces, state stores, trust/auth boundaries, external APIs/local servers, and irreversible side effects (or "none")
   - Available read-only CLI checks (typecheck, lint, test, audit)
   - **Live QA Brief:** Target URL/binary/scene/package path, runtime readiness status, sandbox/seed/fixture/account instructions, and a numbered checklist split into **(a) Active/Recent Version Requirements** (test deeply end-to-end) and **(b) Prior Core Flows** (smoke-verify critical user journeys and invariants).

---

## Phase 2: Parallel Sub-Agent Dispatch
Read [`SUBAGENTS.md`](SUBAGENTS.md) for the domain checklists, live-harness playbooks, and required finding schemas.

Dispatch all sub-agents in a **single parallel batch**:
- Always dispatch static Sub-agents 1–5 (`01-security.md` through `05-debt-tests.md`) with read-only repo + static CLI diagnostic tools.
- For `WEB_APP`, dispatch **both** `06a-live-api.md` (HTTP/API/persistence/concurrency/auth probes; no browser needed) and `06b-live-ui.md` (Playwright/browser UI/layout/reload/console QA) in parallel on separate ports/sandbox dirs.
- For `CLI_PIPELINE`, `GAME_APP`, or `LIBRARY_SDK`, dispatch `06-live-qa.md` with its tagged live-execution harness tools.
- Pass `/tmp/audit-<repo-name>/00-context.md` and each agent's exact domain brief + finding schema from `SUBAGENTS.md`.

---

## Phase 3: Verification, Cross-Correlation & Synthesis (After All Complete)
1. Read all sub-agent reports in `/tmp/audit-<repo-name>/` (`01`–`05` plus `06a`+`06b` or `06`).
2. **Spot-Check Gate:** For every static `Critical`, `High`, and `Medium` finding, open the cited `file:line` yourself to confirm it is unmitigated upstream and in-scope. Drop false positives and Non-Goal noise.
3. **Static ↔ Runtime Cross-Correlation:** Match live failures and runtime telemetry to root-cause files from Sub-agents 1–5:
   - Tag static findings confirmed live as `[RUNTIME CONFIRMED]` and prioritize them at the top.
   - For live bugs missed by static agents, inspect the source file yourself and attach the `file:line` root cause.
4. Write `/tmp/audit-<repo-name>/FINAL_REPORT.md` structured as:
   - **Executive Verdict** (Active Live Harness(es), Launch-blocking? Yes/No, counts by `Critical`/`High`/`Medium`/`Low`, Requirements Pass Rate, top 3 risks)
   - **Requirements Verification Matrix** (Consolidated from live QA report(s))
   - **Verified Findings** (Sorted `Critical` → `Low`, tagging `[RUNTIME CONFIRMED]` items and merging duplicate static + runtime entries)
   - **Dropped / False Positives** (1-line rationale per rejected claim)
   - **Recommended Fix Order** (Grouped into safe batches—permanent public-boundary black-box regression tests before root-cause fixes for every `Critical`/`High`/`Medium` finding)
5. Print the path `/tmp/audit-<repo-name>/FINAL_REPORT.md` and the Executive Verdict to the user for handoff to `whole-version-verify` Phase 2.
