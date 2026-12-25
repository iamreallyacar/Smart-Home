# Smart Home

[![CI](https://github.com/iamreallyacar/Smart-Home/actions/workflows/ci.yml/badge.svg)](https://github.com/iamreallyacar/Smart-Home/actions/workflows/ci.yml)

A self-contained full-stack smart home web app for a single bedroom—pairing a clean control panel (`/panel`) with an interactive Three.js 3D bedroom diorama (`/scene`) and a side-by-side split view (`/`). Toggle the room light, air conditioner, or window blind from either view and watch persistent SQLite state, a simulated room thermostat, and live SSE updates stay synced across tabs.

Clean rebuild of [Software-Engineering-SEM-2-Smart-Home-System](https://github.com/iamreallyacar/Software-Engineering-SEM-2-Smart-Home-System), replacing the external Home I/O simulator dependency with a browser-native 3D model.

- **Stack:** TypeScript, React, Three.js, Node.js, SQLite (`node:sqlite`), Server-Sent Events (SSE)
- **Live Demo:** https://smart-home-weathered-brook-3598.fly.dev
- **Demo Recording:** [Full 1080p MP4](docs/demo.mp4)

![Smart Home split view demo](docs/demo.gif)

See [REQUIREMENTS.md](REQUIREMENTS.md) for scope, Non-Goals, and acceptance criteria.

## Views

| Route | Description |
| --- | --- |
| `/` | Side-by-side split view pairing the Control Panel and 3D Bedroom Diorama |
| `/panel` | Standalone control panel (Room Light, AC + target temp `16–30°C`, Blind, read-only Thermostat) |
| `/scene` | Standalone interactive 3D bedroom diorama (click the light, AC, or blind directly in 3D) |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    Split["SplitView (/)"]
    Panel["web/src/panel/ (/panel)"]
    Scene["web/src/scene/ (/scene, Three.js)"]
    API["web/src/api/ (REST + SSE + optimistic state)"]
    Split --> Panel
    Split --> Scene
    Panel --> API
    Scene --> API
  end

  Shared["shared/ (@smart-home/shared types & constants)"]
  API -.types.-> Shared
  Panel -.types.-> Shared
  Scene -.types.-> Shared

  subgraph Server["server/ (Node.js + Express)"]
    Routes["GET/PATCH /api/state & GET /api/events"]
    Sim["Thermostat simulation loop"]
    Store["HomeStateStore (SQLite, per-session TTL)"]
    Routes --> Store
    Sim --> Store
  end

  API -- "PATCH /api/state (same-origin + cookie)" --> Routes
  Routes -- "SSE live snapshots (revision-guarded)" --> API
  Server -.types.-> Shared
```

## Design Decisions

- **Server-Sent Events (SSE) over WebSockets:** State updates flow one way from server to clients (thermostat ticks and broadcasts), while user actions are simple request/response `PATCH /api/state` calls with clear `400` validation errors. SSE gives automatic browser reconnection, plain HTTP semantics (works cleanly behind standard proxies and `HttpOnly` session cookies), and zero extra protocol dependency.
- **SQLite (`node:sqlite`) for persistence:** A single-file database embedded in the Node.js process removes the need to run or host a separate database service. State is keyed by `session_id` (defaulting to `'default'` for direct API clients and using an opaque `smarthome_sid` cookie for isolated demo visitors), with idle non-default sessions pruned on a configurable TTL.
- **Strict `panel/` vs. `scene/` isolation:** Both UI modules depend only on `@smart-home/shared` and `web/src/api/`—never on each other—enforced automatically by ESLint `no-restricted-imports` and `./xray`. This keeps the Three.js diorama and the React form panel independently replaceable and makes the split-view landing page a thin composition layer.

## Quick Start

```bash
./play
```

This starts the backend and Vite dev server and opens `/panel` and `/scene`.

## Production (Docker)

```bash
docker build -t smart-home .
docker run --rm -p 3001:3001 -v smart-home-data:/app/data smart-home
```

Then visit `http://localhost:3001`.

## Verify

```bash
./verify
```

Runs typecheck, ESLint (including `panel/` ↔ `scene/` boundary enforcement), `./xray`, workspace builds, and the automated test suite (including deterministic-seed fuzz/chaos tests for timers, SSE, and multi-session isolation).

CI (`.github/workflows/ci.yml`) runs `./verify` followed by `scripts/smoke-browser.mjs` (headless Playwright Chromium smoke test).

## Future Milestones (v2.0+)

Planned upgrades after v1.5 (showcase, interactive 3D, and hosted demo):

- **Multi-Room & Extensible Data Model:** Upgrade SQLite to normalized `rooms` and `devices` tables with a typed set of device kinds (e.g., dimmable lights, door sensors, AC, blinds) and add a second room (Living Room) with smooth 3D camera transitions between rooms.
- **Simulation Controls & Outdoor Weather:** Add a simulation speed toggle (`1x / 10x / 60x`) and a realistic day/night outdoor temperature cycle so thermal behavior is engaging to watch in a quick demo.
- **Quick Scenes & Built-In Smart Rules:** Add one-click room presets (`Sleep`, `Away`, `Home`) and simple toggleable automation rules (e.g., auto-closing the blind and turning on the AC with hysteresis when the room gets too warm).
- **Temperature History Chart:** Persist sampled temperature readings over time and display a live trend chart in the control panel.
