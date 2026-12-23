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
