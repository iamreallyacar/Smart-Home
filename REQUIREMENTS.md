# Requirements

## Goal
Give a resident or live-demo visitor a self-contained smart home web app—pairing a clean control panel (`/panel`) with an isolated, interactive Three.js 3D home diorama (`/scene`), plus a side-by-side split view (`/`)—backed by Node.js and SQLite. Starting from a single bedroom in v1/v1.5 and expanding in v2 to a two-room home (Bedroom + Living Room) with a simulated day/night clock, coupled thermal physics, telemetry history, atomic scenes, built-in hysteresis automations, and live energy tracking, all synced in real time per visitor session.

## Non-Goals
- User authentication, accounts, roles, or login flows (anonymous per-visitor session cookies for isolated demo rooms remain the isolation model).
- Dynamic room/device creation, pairing, or removal (v2 uses a fixed two-room layout and fixed device set).
- Custom user-authored rule/automation builders or trigger DSLs (v2 ships built-in toggleable hysteresis rules only).
- Push notifications, external weather APIs, or real IoT hardware integrations.
- Continuous/percentage positioning for blinds (binary `'open' | 'closed'` only).
- Complex AC visual effects in 3D beyond a status LED.
- Migrating code, schemas, or assets from the legacy SEM-2 repository.

## Domain Rules
- **Rooms & Devices (v2 typed set):**
  - Discriminated-union device types in `shared/src/index.ts`:
    - **Dimmable Light (`light_dimmable`):** `on` (`boolean`), `brightness` (`number`, integer `0–100`).
    - **Air Conditioner (`ac`):** `on` (`boolean`), `targetTempC` (`number`, integer or half-degree within `16°C–30°C`).
    - **Blind (`blind`):** `state` (`'open' | 'closed'`).
    - **Door Sensor (`door_sensor`):** `state` (`'open' | 'closed'`), connecting Bedroom and Living Room.
  - **Thermostat (Sensor, per room):** `roomTempC` (`number`, read-only; never written directly by clients).
- **Validation:** Invalid payloads (e.g., `targetTempC` outside `16–30`, `brightness` outside `0–100` or non-integer, invalid `'open' | 'closed'` state, unknown device/scene/rule IDs, invalid simulation speed) are rejected with `400 Bad Request` or `404 Not Found` and never silently coerced or persisted.
- **Simulation clock, weather & coupled thermal model (v2):**
  - Each session tracks a simulated clock, an outdoor diurnal temperature cycle, and a simulation speed (`1x`, `10x`, `60x`).
  - Speed scales the simulated time delta per tick while keeping real-world SSE broadcasts capped at `1–2 Hz`.
  - Room temperature evolves from coupled physics: AC cooling/heating toward `targetTempC` (with higher efficiency when blinds are closed), daytime solar heat gain from the outdoor cycle when blinds are open, ambient drift, and inter-room heat bleed when the connecting `door_sensor` is `'open'`.
- **Scenes, built-in hysteresis automations & energy (v2):**
  - Built-in quick scenes (`Sleep`, `Away`, `Home`) apply all target device updates inside a single SQLite transaction and emit one SSE revision so the 3D diorama transitions atomically without intermediate flickers.
  - Built-in toggleable hysteresis rules use distinct on/off thresholds plus a manual-override cooldown whenever a user manually changes a governed device, surfacing an override badge and appending to a capped rolling activity log.
  - Live wattage (`W`) and simulated daily energy (`kWh`) are computed deterministically from device states (including dimmer brightness and AC activity) and elapsed simulated time.
- **Persistence, telemetry & session isolation:**
  - SQLite runs in WAL mode with cached prepared statements and explicit `schema_migrations`.
  - Per-session home state (rooms, devices, `roomTempC`, simulated clock, speed, active rules/overrides, activity log, and daily energy) is persisted as a versioned JSON document keyed by `session_id` (defaulting to `'default'` when no session cookie is present), checkpointed immediately on user mutations, on telemetry sample writes, periodically, and on graceful shutdown so restarts preserve active demos.
  - Temperature history is stored in a `telemetry_samples` table keyed by `(session_id, room_id, sim_timestamp)` with strict per-session row retention caps pruned during `pruneIdleSessions`. Initial history loads once via `GET /api/history`; SSE ticks append only the latest point.
  - Browser visitors automatically receive an opaque `HttpOnly; SameSite=Lax` session cookie (`smarthome_sid`) so their own `/`, `/panel`, and `/scene` tabs stay synced in isolation from other visitors; idle non-default sessions and their telemetry are pruned on a TTL.
- **Live sync & resilience:** State changes and simulation ticks are pushed in real time per session via SSE (`GET /api/events`). `web/src/api/` provides a shared `HomeStateProvider` (and shared `activeRoomId`) so Split View (`/`) opens a single SSE stream and single optimistic mutation queue per tab, with automatic rollback on failure and monotonic `revision` guards on reconnect.
- **Module isolation:** Control panel code (`web/src/panel/`) and 3D diorama code (`web/src/scene/`) are strictly isolated (enforced by ESLint `no-restricted-imports` and `./xray`), sharing only types from `@smart-home/shared` and transport/context helpers from `web/src/api/`. The split-view landing page (`/`) composes both without coupling their internals.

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
- [x] Add a GitHub Actions workflow running `./verify` and a fast headless Playwright browser smoke test on push/PR, and display a passing CI badge in `README.md`.
- [x] Upgrade `README.md` with a concise project description, architecture diagram, 2–3 plain-English design-decision notes (SSE vs. WebSockets, SQLite choice, `panel/` vs. `scene/` isolation), a short demo recording, and the live demo link.
- [x] Deploy the live application to a public URL and verify isolated per-visitor sessions end-to-end.

## v2 — Multi-Room Physics, Simulation Clock, Telemetry, Scenes & Automations

### Slice 7 — Shared State Provider, SQLite Hardening & V2 Device API (Single-Room Foundation)
- [x] Lift `useHomeState()` into a shared `HomeStateProvider` in `web/src/api/` (including shared `activeRoomId` state synced with URL query state) so Split View (`/`) opens a single SSE stream and single optimistic mutation queue per tab while preserving strict `web/src/panel/` ↔ `web/src/scene/` isolation.
- [x] Upgrade SQLite storage in `server/src/store.ts` to enable `PRAGMA journal_mode = WAL`, cache prepared statements at startup, track schema versions in a `schema_migrations` table, and store per-session home state as a versioned JSON document (replacing the flat `appliance_state` table).
- [x] Define discriminated-union room/device types in `shared/src/index.ts` (`light_dimmable` with `on` + `brightness` `0–100`, `ac`, `blind`, `door_sensor`), replace `/api/state` cleanly with `GET /api/home` and `PATCH /api/devices/:id` with strict `400`/`404` validation, wire the Bedroom (including dimmer UI + 3D light intensity) to the new contract, and migrate existing server/session/SSE/chaos tests to V2.

### Slice 8 — Simulation Clock, Coupled Thermal Physics, Day/Night 3D & Telemetry Chart
- [x] Add a per-session simulated clock, outdoor diurnal weather temperature cycle, and `1x` / `10x` / `60x` speed control (`PATCH /api/sim`) that scales simulated time per tick while capping real-world SSE broadcasts at `1–2 Hz`, checkpointing `roomTempC`, simulated clock, and speed to SQLite on mutations, telemetry writes, periodic intervals, and graceful shutdown so restarts preserve active demos.
- [x] Upgrade the thermal simulation so open blinds add daytime solar heat gain from the outdoor weather cycle and closed blinds improve AC cooling efficiency.
- [x] Tie Three.js directional sunlight, sky tint, and window light shafts in `web/src/scene/` to the simulation clock and blind state.
- [x] Persist bounded temperature history in a `telemetry_samples` table keyed by `(session_id, room_id, sim_timestamp)` with per-session retention caps pruned inside `pruneIdleSessions`, load the initial window once via `GET /api/history`, append only the latest point on each SSE tick, render a live temperature trend chart in `web/src/panel/`, and add deterministic-seed fuzz/chaos tests for clock scaling, thermal bounds, and bounded telemetry row counts.

### Slice 9 — Multi-Room Living Room, Camera Tweening & Door-Sensor Heat Bleed
- [ ] Add the Living Room (dimmable light, AC, blind, and room thermostat) plus a shared connecting `door_sensor` (`'open' | 'closed'`) between Bedroom and Living Room.
- [ ] Couple Bedroom and Living Room temperatures in the thermal model so an open connecting door bleeds heat between rooms proportionally to their temperature difference.
- [ ] Expand the 3D diorama in `web/src/scene/` to render both adjacent rooms and the clickable connecting door with smooth camera tweening driven by `activeRoomId`, and add room switching in `web/src/panel/` synced via `HomeStateProvider` without breaking `panel/` ↔ `scene/` isolation.
- [ ] Cover multi-room device updates, door-coupled thermal invariants, and concurrent cross-room mutations with automated and deterministic chaos tests.

### Slice 10 — Atomic Scenes, Built-In Hysteresis Rules, Activity Log & Live Energy Tracking
- [ ] Add built-in quick scenes (`Sleep`, `Away`, `Home`) executed via `POST /api/scenes/:id/apply` inside a single SQLite transaction and broadcast as one SSE revision so the 3D diorama transitions every device together without intermediate flickers.
- [ ] Add built-in toggleable hysteresis automation rules (e.g., Auto-Cool and Solar Blind Guard) toggled via `PATCH /api/rules/:id`, paired with a manual-override cooldown, visible override badge, and capped rolling activity log showing why devices changed on their own.
- [ ] Add a deterministic live wattage (`W`) and simulated daily energy (`kWh`) estimator per device and room persisted with session state and surfaced in `web/src/panel/`.
- [ ] Extend `chaos.test.ts` and `sseChaos.test.ts` to assert V2 invariants (zero rapid rule oscillation under hysteresis + override cooldown, atomic scene application, and bounded telemetry/activity-log counts), and update `README.md` with V2 architecture and feature notes.
