# Smart Home

[![CI](https://github.com/iamreallyacar/Smart-Home/actions/workflows/ci.yml/badge.svg)](https://github.com/iamreallyacar/Smart-Home/actions/workflows/ci.yml)

A self-contained full-stack smart home web app for a two-room home (Bedroom + Living Room)—pairing a clean control panel (`/panel`) with an interactive Three.js 3D home diorama (`/scene`) and a side-by-side split view (`/`). Control dimmable lights, air conditioners, blinds, a connecting door, quick scenes, built-in hysteresis automations, and simulation speed (`1x / 10x / 60x`), and watch coupled thermal physics, day/night sunlight, telemetry history, activity logs, and live energy usage stay synced per visitor session via SQLite and SSE.

Clean rebuild of [Software-Engineering-SEM-2-Smart-Home-System](https://github.com/iamreallyacar/Software-Engineering-SEM-2-Smart-Home-System), replacing the external Home I/O simulator dependency with a browser-native 3D model.

- **Stack:** TypeScript, React, Three.js, Node.js, SQLite (`node:sqlite` WAL mode), Server-Sent Events (SSE)
- **Live Demo:** https://smart-home-weathered-brook-3598.fly.dev
- **Demo Recording:** [Full 1080p MP4](docs/demo.mp4)

![Smart Home split view demo](docs/demo.gif)

See [REQUIREMENTS.md](REQUIREMENTS.md) for scope, Non-Goals, and acceptance criteria.

## Views

| Route | Description |
| --- | --- |
| `/` | Side-by-side split view pairing the Control Panel and 3D Home Diorama (single shared SSE stream) |
| `/panel` | Standalone control panel (room switcher, simulation clock/speed, quick scenes, devices, telemetry chart, live energy, smart rules, activity log) |
| `/scene` | Standalone interactive 3D home diorama (click devices or the connecting door directly in 3D with smooth camera tweening) |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    Split["SplitView (/)"]
    Panel["web/src/panel/ (/panel)"]
    Scene["web/src/scene/ (/scene, Three.js)"]
    API["web/src/api/ (HomeStateProvider + REST + SSE)"]
    Split --> Panel
    Split --> Scene
    Panel --> API
    Scene --> API
  end

  Shared["shared/ (@smart-home/shared types, scenes, rules, power)"]
  API -.types.-> Shared
  Panel -.types.-> Shared
  Scene -.types.-> Shared

  subgraph Server["server/ (Node.js + Express)"]
    Routes["GET /api/home, /api/history, /api/events · PATCH /api/devices/:id, /api/sim, /api/rules/:id · POST /api/scenes/:id/apply"]
    Sim["Coupled thermal physics, hysteresis rules & energy loop"]
    Store["HomeStateStore (SQLite WAL, versioned JSON, bounded telemetry)"]
    Routes --> Store
    Sim --> Store
  end

  API -- "REST mutations (same-origin + cookie)" --> Routes
  Routes -- "SSE live snapshots (revision-guarded)" --> API
  Server -.types.-> Shared
```

## Design Decisions

- **Server-Sent Events (SSE) over WebSockets:** State updates flow one way from server to clients (simulation ticks, automation updates, and broadcasts), while user actions are simple request/response calls (`PATCH /api/devices/:id`, `PATCH /api/sim`, `PATCH /api/rules/:id`, `POST /api/scenes/:id/apply`) with strict `400`/`404` validation. SSE gives automatic browser reconnection, plain HTTP semantics (works cleanly behind standard proxies and `HttpOnly` session cookies), and zero extra protocol dependency.
- **SQLite (`node:sqlite`, WAL mode) for persistence:** A single-file embedded database with cached prepared statements and explicit `schema_migrations` removes the need to run a separate database service. Each visitor session's state (rooms, devices, simulation clock/speed, rules/overrides, activity log, and daily energy) is stored as a versioned JSON document alongside bounded `telemetry_samples`, with idle non-default sessions pruned on a configurable TTL.
- **Atomic scenes & hysteresis automations:** Quick scenes (`Sleep`, `Away`, `Home`) apply every target device update inside one SQLite transaction and emit one SSE revision so the 3D diorama transitions without flicker. Built-in rules (`Auto-Cool`, `Solar Blind Guard`) use distinct on/off thresholds plus a manual-override cooldown so user adjustments are respected without rapid oscillation.
- **Strict `panel/` vs. `scene/` isolation:** Both UI modules depend only on `@smart-home/shared` and `web/src/api/`—never on each other—enforced automatically by ESLint `no-restricted-imports` and `./xray`. `HomeStateProvider` in `web/src/api/` ensures Split View (`/`) opens a single SSE stream and mutation queue per tab.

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

Runs typecheck, ESLint (including `panel/` ↔ `scene/` boundary enforcement), `./xray`, workspace builds, and the automated test suite (including deterministic-seed fuzz/chaos tests for timers, coupled thermal physics, atomic scenes, hysteresis rules, SSE, and multi-session isolation).

CI (`.github/workflows/ci.yml`) runs `./verify` followed by `scripts/smoke-browser.mjs` (headless Playwright Chromium smoke test).
