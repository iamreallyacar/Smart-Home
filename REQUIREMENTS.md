# Requirements

State only observable user or operator behavior and external constraints (what, never how). Keep file paths, functions, components, tables, fields, libraries, and internal API routes out of this document (unless a public API or CLI is the product). Every bullet must be verifiable from the outside without reading source code.

## Goal
Give a resident or live-demo visitor a self-contained smart home web app—pairing a clean control panel, an isolated interactive 3D two-room home diorama (Bedroom and Living Room), and a side-by-side split view—with a simulated day/night clock, coupled thermal physics, temperature history, atomic scenes, built-in hysteresis automations, and live energy tracking, all synced in real time per visitor session.

## Non-Goals
- User authentication, accounts, roles, or login flows (anonymous per-visitor session cookies provide isolated demo rooms).
- Dynamic room/device creation, pairing, or removal (fixed two-room layout and fixed device set).
- Custom user-authored rule/automation builders or trigger DSLs (built-in toggleable hysteresis rules only).
- Push notifications, external weather APIs, or real IoT hardware integrations.
- Continuous/percentage positioning for blinds (binary open/closed only).
- Complex AC visual effects in 3D beyond a status LED.
- Migrating code, schemas, or assets from the legacy SEM-2 repository.

## Domain Rules
- **Fixed rooms & devices:** Two rooms—Bedroom and Living Room—connected by a shared door sensor:
  - **Dimmable Light:** on/off and integer brightness `0–100`.
  - **Air Conditioner:** on/off and target temperature in integer or half-degree steps within `16°C–30°C`.
  - **Blind:** `open` or `closed`.
  - **Door Sensor:** `open` or `closed`, connecting Bedroom and Living Room.
  - **Thermostat (Sensor, per room):** read-only room temperature (`°C`); never written directly by clients.
- **Validation:** Invalid requests (target temperature outside `16–30`, brightness outside `0–100` or non-integer, invalid `open`/`closed` state, unknown device/scene/rule IDs, invalid simulation speed) are rejected with `400 Bad Request` or `404 Not Found` and never silently coerced or persisted.
- **Simulation clock, weather & coupled thermal model:**
  - Each session tracks a simulated clock, an outdoor diurnal temperature cycle, and a simulation speed (`1x`, `10x`, `60x`).
  - Speed scales simulated time per tick while real-world live updates stay capped at `1–2 Hz`.
  - Room temperature evolves from coupled physics: AC cooling/heating toward target temperature (with higher efficiency when blinds are closed), daytime solar heat gain from the outdoor cycle when blinds are open, ambient drift (toward `28°C` when AC is off), and inter-room heat bleed proportional to the temperature difference when the connecting door is open.
- **Atomic scenes:** Built-in quick scenes (`Sleep`, `Away`, `Home`) apply all target device updates atomically and emit a single live update so the 3D diorama transitions every device together without intermediate flickers.
- **Built-in hysteresis automations:** Toggleable built-in rules (e.g., Auto-Cool and Solar Blind Guard) use distinct on/off thresholds to prevent rapid oscillation, plus a manual-override cooldown whenever a user manually changes a governed device, surfacing an override badge and appending to a capped rolling activity log.
- **Energy tracking:** Live wattage (`W`) and simulated daily energy (`kWh`) are computed deterministically per device and room from device states (including dimmer brightness and AC activity) and elapsed simulated time, persisted with session state.
- **Persistence, telemetry & session isolation:**
  - Browser visitors automatically receive an opaque HTTP-only, `SameSite=Lax` session cookie so their own split-view, control-panel, and 3D diorama tabs stay synced in isolation from other visitors (direct API callers without a session cookie share a default session).
  - Per-session home state (rooms, devices, room temperatures, simulated clock, speed, active rules/overrides, activity log, and daily energy) survives backend restarts via checkpointing on mutations, telemetry writes, periodic intervals, and graceful shutdown.
  - Per-session temperature history stays strictly bounded; idle non-default sessions and their temperature history are pruned after a configurable TTL.
- **Live sync & resilience:** State changes and simulation ticks push in real time per session without refreshing. Updates apply optimistically with automatic rollback and clear error feedback on failure, and reconnecting clients catch up cleanly without regressing to older revisions.
- **Standalone view isolation:** The control panel and the 3D diorama work both standalone and side-by-side in the split view without coupling their internals.

## Current Behavior

### Views, Navigation & Room Switching
- The landing page presents a side-by-side split view pairing the control panel and the interactive 3D two-room diorama, using a single shared live connection and mutation queue per tab.
- Standalone control panel and standalone 3D diorama views work independently and stay synced in real time with the split view and across tabs without refreshing.
- Switching between Bedroom and Living Room in the control panel stays synced with the URL and smoothly tweens the 3D diorama camera to focus the selected room.
- Visitors boot straight into the app with no login or setup flow, seeing rooms, devices, and thermostats immediately connected; clear connection and error feedback appears if the backend is unavailable.
- One-command local launch starts the backend and frontend and opens both the control panel and 3D diorama views.

### Device Control & Control Panel
- For both Bedroom and Living Room, visitors can toggle the Dimmable Light (on/off and `0–100` integer brightness dimmer), control the Air Conditioner (on/off and `16°C–30°C` target temperature), open or close the Blind, toggle the shared connecting Door Sensor, and read the live room Thermostat.
- Controls update optimistically and roll back automatically with clear error feedback if an update fails.

### Interactive 3D Two-Room Diorama
- Renders both adjacent rooms (Bedroom and Living Room) and the shared connecting door with smooth camera tweening when switching rooms.
- Visually reflects every device state in real time: lights illuminate and dim with brightness, ACs show an on/off status LED, blinds open and close over windows, and the connecting door opens and closes.
- Directional sunlight, sky tint, and window light shafts follow the simulated day/night clock and blind state.
- Lights, ACs, blinds, and the connecting door are directly clickable in 3D with subtle hover highlights and smooth animations, staying synced with the control panel and all other tabs in the session.

### Simulation Clock, Thermal Physics & Telemetry Chart
- Visitors can view the simulated clock and switch simulation speed among `1x`, `10x`, and `60x`, scaling thermal progression and day/night lighting while keeping live update frequency capped at `1–2 Hz`.
- Room temperatures respond live to AC cooling/heating, blind efficiency, daytime solar heat gain from the outdoor cycle, ambient drift, and open-door heat bleed between Bedroom and Living Room.
- Temperature history loads on open and appends each new point live on a temperature trend chart in the control panel, with strictly bounded retention per session.

### Scenes, Hysteresis Automations & Activity Log
- Built-in quick scenes (`Sleep`, `Away`, `Home`) transition all targeted devices together in a single atomic update with no intermediate flickers.
- Built-in automation rules (e.g., Auto-Cool and Solar Blind Guard) can be toggled on or off; manual changes to governed devices activate a cooldown period with a visible override badge.
- A capped rolling activity log records why devices changed automatically.

### Live Energy Tracking
- The control panel displays deterministic live wattage (`W`) and simulated daily energy consumption (`kWh`) per device and per room, persisting across restarts with session state.

### Session Isolation, Persistence & Deployment
- Each browser visitor gets an isolated two-room home and simulation synced across their own tabs without interfering with other visitors; idle non-default sessions and their history are pruned on a configurable TTL.
- Active session state (rooms, devices, temperatures, simulated clock, speed, rules/overrides, activity log, daily energy) persists across backend restarts.
- Production serving hosts the web app and backend together with same-origin update validation for deployed hosts (not just localhost), containerized packaging, automated verification and browser smoke checks, and a live deployed demo with verified per-visitor session isolation.
