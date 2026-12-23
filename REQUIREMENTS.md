# Requirements

## Goal

Give a single user a self-contained smart home web app for one bedroom—pairing a clean control panel (`/panel`) with an isolated, live Three.js 3D bedroom diorama (`/scene`) backed by Node.js and SQLite—so toggling the room light, air conditioner, and blind updates persistent state, drives a simulated room thermostat, and reflects live in the 3D diorama across two browser tabs.

## Non-Goals

- User authentication, multi-user accounts, roles, or multiple homes.
- Additional rooms, additional appliances/sensors, or dynamic device creation/pairing/removal.
- Clicking or controlling appliances directly inside the 3D diorama (all interaction goes through the control panel).
- Automations, schedules, scenes/presets, notifications, or historical temperature charts/telemetry.
- Dimmer controls for lights or continuous/percentage positioning for blinds (binary open/closed only).
- Complex AC visual effects in 3D beyond a status LED.
- Migrating code, schemas, or assets from the legacy SEM-2 repository.

## Users

- **Resident (Single User):** Boots straight into the control panel with all bedroom devices connected; controls appliances via `/panel` and observes live room state in `/scene`.

## Core Domain Rules & Calculations

- **Devices (fixed v1 set):**
  - **Room Light:** `lightOn` (`boolean`).
  - **Air Conditioner:** `acOn` (`boolean`), `acTargetTempC` (`number`, integer or half-degree within `16°C–30°C`).
  - **Blind:** `blindState` (`'open' | 'closed'`).
  - **Thermostat (Sensor):** `roomTempC` (`number`, read-only; never written directly by clients).
- **Validation:** Invalid payloads (e.g., `acTargetTempC` outside `16–30`, invalid `blindState`, non-boolean toggles) are rejected with `400 Bad Request` and never silently coerced or persisted.
- **Temperature simulation:**
  - Room starts at ambient temperature (`28°C`) on fresh startup.
  - When `acOn` is `true`, `roomTempC` steps gradually toward `acTargetTempC` on a fixed tick interval and settles at `acTargetTempC` without overshooting.
  - When `acOn` is `false`, `roomTempC` drifts gradually back toward ambient (`28°C`) without overshooting.
- **Persistence:** Appliance states (`lightOn`, `acOn`, `acTargetTempC`, `blindState`) are persisted in SQLite on every valid update and restored across backend restarts.
- **Live sync:** State changes and thermostat ticks are pushed in real time from the backend to all connected `/panel` and `/scene` tabs without manual page reload.
- **Module isolation:** Control panel code (`web/src/panel/`) and 3D diorama code (`web/src/scene/`) are strictly isolated (enforced by ESLint `no-restricted-imports` and `./xray`), sharing only types from `@smart-home/shared` and transport helpers from `web/src/api/`.

## Planned Requirements (v1)

### Slice 1 — Backend State, SQLite Persistence, Simulation & Live Sync

- [ ] Persist appliance state (`lightOn`, `acOn`, `acTargetTempC`, `blindState`) in SQLite and restore it across backend restarts, initializing sensible defaults on a fresh database.
- [ ] Expose `GET /api/state` and `PATCH /api/state` with strict request validation (`acTargetTempC` in `16–30`, `blindState` in `'open' | 'closed'`, booleans for `lightOn` and `acOn`), returning `400` on invalid input.
- [ ] Run a deterministic room-temperature simulation loop (moving toward `acTargetTempC` while AC is On, drifting toward `28°C` ambient while AC is Off) and stream live state updates to connected clients via Server-Sent Events (`GET /api/events`).
- [ ] Cover state persistence, validation, and temperature simulation/concurrency invariants with automated tests (including a deterministic-seed fuzz/chaos test for timers and concurrent updates).

### Slice 2 — Control Panel (`/panel`)

- [ ] Boot straight into `/panel` with the Room Light, Air Conditioner, Blind, and Thermostat immediately visible and connected (no login or setup flow).
- [ ] Provide controls for Light (On/Off), Air Conditioner (On/Off + target temperature `16°C–30°C`), Blind (Open/Closed), and a read-only Thermostat display that updates live as the room temperature changes.
- [ ] Keep all control panel UI strictly inside `web/src/panel/` (no imports from `web/src/scene/`) and surface clear connection/error feedback if the backend is unavailable.

### Slice 3 — Live 3D Bedroom Diorama (`/scene`) & Two-Tab Play

- [ ] Render a read-only Three.js bedroom diorama in `web/src/scene/` subscribed to live backend state via SSE so control panel changes reflect immediately without refreshing.
- [ ] Reflect all three appliances visually in 3D: Room Light illuminates/dims the bedroom, Air Conditioner shows an On/Off status LED, and Blind opens/closes over the window.
- [ ] Confirm `./play` starts backend + frontend and opens both `/panel` and `/scene` tabs, and `./verify` passes with zero errors.
