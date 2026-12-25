# Smart Home

A self-contained full-stack smart home web app with a control panel, persistent database backend, and an interactive Three.js 3D house whose appliances respond live to device controls.

Clean rebuild of [Software-Engineering-SEM-2-Smart-Home-System](https://github.com/iamreallyacar/Software-Engineering-SEM-2-Smart-Home-System), replacing the external Home I/O simulator dependency with a browser-native 3D model.

- **Stack:** TypeScript, React, Three.js, Node.js, SQLite
- **v1 Scope:** Single user, single home, and a fixed set of smart devices (state persisted in SQLite and synced with the 3D scene).

See [REQUIREMENTS.md](REQUIREMENTS.md) for scope, Non-Goals, and v1 acceptance criteria.

## Quick Start

```bash
./play
```

## Verify

```bash
./verify
```

## Future Milestones (v2.0+)

Planned upgrades after v1.5 (showcase, interactive 3D, and hosted demo):

- **Multi-Room & Extensible Data Model:** Upgrade SQLite to normalized `rooms` and `devices` tables with a typed set of device kinds (e.g., dimmable lights, door sensors, AC, blinds) and add a second room (Living Room) with smooth 3D camera transitions between rooms.
- **Simulation Controls & Outdoor Weather:** Add a simulation speed toggle (`1x / 10x / 60x`) and a realistic day/night outdoor temperature cycle so thermal behavior is engaging to watch in a quick demo.
- **Quick Scenes & Built-In Smart Rules:** Add one-click room presets (`Sleep`, `Away`, `Home`) and simple toggleable automation rules (e.g., auto-closing the blind and turning on the AC with hysteresis when the room gets too warm).
- **Temperature History Chart:** Persist sampled temperature readings over time and display a live trend chart in the control panel.
