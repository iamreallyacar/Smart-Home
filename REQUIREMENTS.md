# Requirements

## Goal
Give a resident or live-demo visitor a self-contained smart home web app for one bedroom—pairing a clean control panel (`/panel`) with an isolated, interactive Three.js 3D bedroom diorama (`/scene`), plus a side-by-side split view (`/`)—backed by Node.js and SQLite so toggling the room light, air conditioner, and blind updates persistent state, drives a simulated room thermostat, and reflects live across views and tabs.

## Non-Goals
- User authentication, accounts, roles, or login flows (anonymous per-visitor session cookies for isolated demo rooms are in scope for v1.5).
- Additional rooms, additional appliances/sensors, or dynamic device creation/pairing/removal (deferred to v2.0).
- Automations, schedules, scenes/presets, notifications, or historical temperature charts/telemetry (deferred to v2.0).
- Dimmer controls for lights or continuous/percentage positioning for blinds (binary open/closed only).
- Complex AC visual effects in 3D beyond a status LED.
- Migrating code, schemas, or assets from the legacy SEM-2 repository.

## Domain Rules
- **Devices (fixed v1/v1.5 set):**
  - **Room Light:** `lightOn` (`boolean`).
  - **Air Conditioner:** `acOn` (`boolean`), `acTargetTempC` (`number`, integer or half-degree within `16°C–30°C`).
  - **Blind:** `blindState` (`'open' | 'closed'`).
  - **Thermostat (Sensor):** `roomTempC` (`number`, read-only; never written directly by clients).
- **Validation:** Invalid payloads (e.g., `acTargetTempC` outside `16–30`, invalid `blindState`, non-boolean toggles) are rejected with `400 Bad Request` and never silently coerced or persisted.
- **Temperature simulation:**
  - Each room session starts at ambient temperature (`28°C`) on fresh startup.
  - When `acOn` is `true`, `roomTempC` steps gradually toward `acTargetTempC` on a fixed tick interval and settles at `acTargetTempC` without overshooting.
  - When `acOn` is `false`, `roomTempC` drifts gradually back toward ambient (`28°C`) without overshooting.
- **Persistence & session isolation (v1.5):**
  - Appliance states (`lightOn`, `acOn`, `acTargetTempC`, `blindState`) are persisted in SQLite keyed by `session_id` (defaulting to `'default'` when no session cookie is present so direct API clients and v1 tests remain compatible) and restored across backend restarts.
  - Browser visitors automatically receive an opaque `HttpOnly; SameSite=Lax` session cookie so their own `/`, `/panel`, and `/scene` tabs stay synced in isolation from other visitors; idle non-default sessions are pruned on a TTL.
- **Live sync & resilience:** State changes and thermostat ticks are pushed in real time per session from the backend to all connected tabs via SSE without manual page reload; UI mutations apply optimistically with rollback on failure, and reconnecting tabs catch up cleanly via full-snapshot SSE init and monotonic `revision` guards.
- **Module isolation:** Control panel code (`web/src/panel/`) and 3D diorama code (`web/src/scene/`) are strictly isolated (enforced by ESLint `no-restricted-imports` and `./xray`), sharing only types from `@smart-home/shared` and transport helpers from `web/src/api/`. The split-view landing page (`/`) composes both without coupling their internals.

## v1

### Slice 1 — Backend State, SQLite Persistence, Simulation & Live Sync
- [x] Persist appliance state (`lightOn`, `acOn`, `acTargetTempC`, `blindState`) in SQLite and restore it across backend restarts, initializing sensible defaults on a fresh database.
- [x] Expose `GET /api/state` and `PATCH /api/state` with strict request validation (`acTargetTempC` in `16–30`, `blindState` in `'open' | 'closed'`, booleans for `lightOn` and `acOn`), returning `400` on invalid input.
- [x] Run a deterministic room-temperature simulation loop (moving toward `acTargetTempC` while AC is On, drifting toward `28°C` ambient while AC is Off) and stream live state updates to connected clients via Server-Sent Events (`GET /api/events`).
- [x] Cover state persistence, validation, and temperature simulation/concurrency invariants with automated tests (including a deterministic-seed fuzz/chaos test for timers and concurrent updates).

### Slice 2 — Control Panel (`/panel`)
- [x] Boot straight into `/panel` with the Room Light, Air Conditioner, Blind, and Thermostat immediately visible and connected (no login or setup flow).
- [x] Provide controls for Light (On/Off), Air Conditioner (On/Off + target temperature `16°C–30°C`), Blind (Open/Closed), and a read-only Thermostat display that updates live as the room temperature changes.
- [x] Keep all control panel UI strictly inside `web/src/panel/` (no imports from `web/src/scene/`) and surface clear connection/error feedback if the backend is unavailable.

### Slice 3 — Live 3D Bedroom Diorama (`/scene`) & Two-Tab Play
- [x] Render a read-only Three.js bedroom diorama in `web/src/scene/` subscribed to live backend state via SSE so control panel changes reflect immediately without refreshing.
- [x] Reflect all three appliances visually in 3D: Room Light illuminates/dims the bedroom, Air Conditioner shows an On/Off status LED, and Blind opens/closes over the window.
- [x] Confirm `./play` starts backend + frontend and opens both `/panel` and `/scene` tabs, and `./verify` passes with zero errors.

## v1.5 — Showcase, Interactivity & Hosted Demo

### Slice 4 — Isolated Visitor Sessions & Production Serving (Backend)
- [x] Key SQLite persistence, SSE fan-out, and temperature simulation by `session_id` (defaulting to `'default'` when no session cookie is provided so existing v1 tests and direct API clients remain compatible).
- [x] Automatically issue an opaque `HttpOnly; SameSite=Lax` session cookie (`smarthome_sid`) so each visitor gets an isolated bedroom synced across their own `/`, `/panel`, and `/scene` tabs, and prune idle non-default sessions on a configurable TTL.
- [x] Serve the built `web/dist` SPA from the Node backend in production mode with same-origin `PATCH` validation supporting deployed hosts (not just `localhost`), and add a `Dockerfile` and production start script.
- [x] Cover multi-session isolation, concurrent updates across sessions, and idle session TTL pruning with automated tests (including a deterministic-seed fuzz/chaos test).

### Slice 5 — Split-View Landing (`/`), Clickable 3D & UI Resilience
- [x] Route `/` to a side-by-side split view pairing the Control Panel and 3D Bedroom Diorama while keeping standalone `/panel` and `/scene` routes working and preserving strict `web/src/panel/` ↔ `web/src/scene/` module isolation.
- [x] Make the 3D Room Light, Air Conditioner, and Blind clickable via raycasting with subtle hover highlights and smooth animations, sending all state changes strictly through `web/src/api/`.
- [x] Add optimistic UI updates with automatic rollback and clear error feedback when a `PATCH` fails, and ensure SSE reconnects cleanly catch up using monotonic `revision` guards.

### Slice 6 — CI, Browser Smoke Test, README & Live Deployment
- [ ] Add a GitHub Actions workflow running `./verify` and a fast headless Playwright browser smoke test on push/PR, and display a passing CI badge in `README.md`.
- [ ] Upgrade `README.md` with a concise project description, architecture diagram, 2–3 plain-English design-decision notes (SSE vs. WebSockets, SQLite choice, `panel/` vs. `scene/` isolation), a short demo recording, and the live demo link.
- [ ] Deploy the live application to a public URL and verify isolated per-visitor sessions end-to-end.
