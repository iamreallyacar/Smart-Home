import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import {
  AC_MAX_TEMP_C,
  AC_MIN_TEMP_C,
  BEDROOM_AC_ID,
  BEDROOM_BLIND_ID,
  BEDROOM_LIGHT_ID,
  BEDROOM_ROOM_ID,
  CONNECTING_DOOR_ID,
  DEFAULT_AMBIENT_TEMP_C,
  HOME_SCHEMA_VERSION,
  LIGHT_MAX_BRIGHTNESS,
  LIGHT_MIN_BRIGHTNESS,
  LIVING_AC_ID,
  LIVING_BLIND_ID,
  LIVING_LIGHT_ID,
  LIVING_ROOM_ID,
  type AcDevice,
  type BlindDevice,
  type DimmableLightDevice,
  type DoorSensorDevice,
  type HistoryResponse,
  type HomeState,
} from '@smart-home/shared';
import { createApp } from './app.js';

function makeTempDbPath(): { dir: string; dbPath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-home-test-'));
  return { dir, dbPath: path.join(dir, 'test.db') };
}

function getBedroom(state: HomeState) {
  const room = state.rooms.find((r) => r.id === BEDROOM_ROOM_ID);
  assert.ok(room, 'expected bedroom room');
  return room;
}

function getLight(state: HomeState): DimmableLightDevice {
  const dev = state.devices.find(
    (d): d is DimmableLightDevice =>
      d.id === BEDROOM_LIGHT_ID && d.type === 'light_dimmable',
  );
  assert.ok(dev, 'expected bedroom-light');
  return dev;
}

function getAc(state: HomeState): AcDevice {
  const dev = state.devices.find(
    (d): d is AcDevice => d.id === BEDROOM_AC_ID && d.type === 'ac',
  );
  assert.ok(dev, 'expected bedroom-ac');
  return dev;
}

function getBlind(state: HomeState): BlindDevice {
  const dev = state.devices.find(
    (d): d is BlindDevice => d.id === BEDROOM_BLIND_ID && d.type === 'blind',
  );
  assert.ok(dev, 'expected bedroom-blind');
  return dev;
}

async function startTestServer(options?: Parameters<typeof createApp>[0]) {
  const instance = createApp(options);
  const server = http.createServer(instance.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const stop = async () => {
    instance.close();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  };
  return { instance, baseUrl, stop };
}

describe('V2 Slice 7 — Home API, SQLite WAL & Migrations, Device Validation, Simulation & SSE', () => {
  it('enables WAL mode, records schema_migrations, initializes defaults, and persists state across restarts', async () => {
    const { dir, dbPath } = makeTempDbPath();
    try {
      let savedRoomTempC = DEFAULT_AMBIENT_TEMP_C;
      let savedSimTimeMin = 0;
      const s1 = await startTestServer({ dbPath, startSimulation: false });
      try {
        const res = await fetch(`${s1.baseUrl}/api/home`);
        assert.equal(res.status, 200);
        const initial = (await res.json()) as HomeState;
        assert.equal(initial.schemaVersion, HOME_SCHEMA_VERSION);
        assert.equal(getLight(initial).on, false);
        assert.equal(getLight(initial).brightness, 100);
        assert.equal(getAc(initial).on, false);
        assert.equal(getAc(initial).targetTempC, 24);
        assert.equal(getBlind(initial).state, 'closed');
        assert.equal(getBedroom(initial).roomTempC, DEFAULT_AMBIENT_TEMP_C);

        // Legacy /api/state route is removed and returns 404
        const legacyRes = await fetch(`${s1.baseUrl}/api/state`);
        assert.equal(legacyRes.status, 404);

        // Update all devices via PATCH /api/devices/:id
        const lightRes = await fetch(`${s1.baseUrl}/api/devices/${BEDROOM_LIGHT_ID}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ on: true, brightness: 45 }),
        });
        assert.equal(lightRes.status, 200);
        const afterLight = (await lightRes.json()) as HomeState;
        assert.equal(getLight(afterLight).on, true);
        assert.equal(getLight(afterLight).brightness, 45);

        const acRes = await fetch(`${s1.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ on: true, targetTempC: 20.5 }),
        });
        assert.equal(acRes.status, 200);

        const blindRes = await fetch(`${s1.baseUrl}/api/devices/${BEDROOM_BLIND_ID}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state: 'open' }),
        });
        assert.equal(blindRes.status, 200);
        const updated = (await blindRes.json()) as HomeState;
        assert.equal(getLight(updated).on, true);
        assert.equal(getLight(updated).brightness, 45);
        assert.equal(getAc(updated).on, true);
        assert.equal(getAc(updated).targetTempC, 20.5);
        assert.equal(getBlind(updated).state, 'open');

        // Advance roomTempC & sim clock before restart
        const beforeRestartTick = s1.instance.tick();
        savedRoomTempC = getBedroom(beforeRestartTick.state).roomTempC;
        savedSimTimeMin = beforeRestartTick.state.sim.simTimeMin;
        assert.notEqual(savedRoomTempC, DEFAULT_AMBIENT_TEMP_C);
      } finally {
        await s1.stop();
      }

      // Inspect SQLite metadata directly
      const inspectDb = new DatabaseSync(dbPath);
      try {
        const journalMode = inspectDb.prepare('PRAGMA journal_mode').get() as {
          journal_mode: string;
        };
        assert.equal(journalMode.journal_mode.toLowerCase(), 'wal');

        const migration = inspectDb
          .prepare('SELECT version FROM schema_migrations WHERE version = ?')
          .get(HOME_SCHEMA_VERSION) as { version: number } | undefined;
        assert.equal(migration?.version, HOME_SCHEMA_VERSION);

        const oldTable = inspectDb
          .prepare(
            `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'appliance_state'`,
          )
          .get();
        assert.equal(oldTable, undefined, 'flat appliance_state table must be replaced');
      } finally {
        inspectDb.close();
      }

      // Second startup: same DB file restores persisted JSON document including checkpointed roomTempC & sim
      const s2 = await startTestServer({ dbPath, startSimulation: false });
      try {
        const res = await fetch(`${s2.baseUrl}/api/home`);
        assert.equal(res.status, 200);
        const restored = (await res.json()) as HomeState;
        assert.equal(getLight(restored).on, true);
        assert.equal(getLight(restored).brightness, 45);
        assert.equal(getAc(restored).on, true);
        assert.equal(getAc(restored).targetTempC, 20.5);
        assert.equal(getBlind(restored).state, 'open');
        assert.equal(getBedroom(restored).roomTempC, savedRoomTempC);
        assert.equal(restored.sim.simTimeMin, savedSimTimeMin);
      } finally {
        await s2.stop();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns 404 for unknown device IDs and 400 for invalid PATCH payloads without mutating state', async () => {
    const { dir, dbPath } = makeTempDbPath();
    const s = await startTestServer({ dbPath, startSimulation: false });
    try {
      const before = (await (await fetch(`${s.baseUrl}/api/home`)).json()) as HomeState;

      // Unknown device ID -> 404
      const missingRes = await fetch(`${s.baseUrl}/api/devices/no-such-device`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: true }),
      });
      assert.equal(missingRes.status, 404);

      const cases: Array<{ id: string; payload: unknown }> = [
        { id: BEDROOM_LIGHT_ID, payload: {} },
        { id: BEDROOM_LIGHT_ID, payload: [] },
        { id: BEDROOM_LIGHT_ID, payload: null },
        { id: BEDROOM_LIGHT_ID, payload: { on: 'yes' } },
        { id: BEDROOM_LIGHT_ID, payload: { brightness: LIGHT_MIN_BRIGHTNESS - 1 } },
        { id: BEDROOM_LIGHT_ID, payload: { brightness: LIGHT_MAX_BRIGHTNESS + 1 } },
        { id: BEDROOM_LIGHT_ID, payload: { brightness: 50.5 } },
        { id: BEDROOM_LIGHT_ID, payload: { brightness: '50' } },
        { id: BEDROOM_LIGHT_ID, payload: { on: true, brightness: 120 } },
        { id: BEDROOM_LIGHT_ID, payload: { unknownField: true } },
        { id: BEDROOM_AC_ID, payload: { on: 1 } },
        { id: BEDROOM_AC_ID, payload: { targetTempC: AC_MIN_TEMP_C - 0.5 } },
        { id: BEDROOM_AC_ID, payload: { targetTempC: AC_MAX_TEMP_C + 0.5 } },
        { id: BEDROOM_AC_ID, payload: { targetTempC: 22.3 } },
        { id: BEDROOM_AC_ID, payload: { targetTempC: '22' } },
        { id: BEDROOM_AC_ID, payload: { roomTempC: 20 } },
        { id: BEDROOM_BLIND_ID, payload: { state: 'half' } },
        { id: BEDROOM_BLIND_ID, payload: { state: true } },
        { id: BEDROOM_BLIND_ID, payload: { on: true } },
      ];

      for (const { id, payload } of cases) {
        const res = await fetch(`${s.baseUrl}/api/devices/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        assert.equal(
          res.status,
          400,
          `Expected 400 for ${id} payload ${JSON.stringify(payload)}`,
        );
      }

      // Malformed JSON -> 400
      const badJsonRes = await fetch(`${s.baseUrl}/api/devices/${BEDROOM_LIGHT_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      });
      assert.equal(badJsonRes.status, 400);

      // Wrong content-type -> 400
      const textRes = await fetch(`${s.baseUrl}/api/devices/${BEDROOM_LIGHT_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'text/plain' },
        body: 'not json',
      });
      assert.equal(textRes.status, 400);

      // State is completely untouched
      const after = (await (await fetch(`${s.baseUrl}/api/home`)).json()) as HomeState;
      assert.deepEqual(after, before);
    } finally {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('simulates room temperature toward ac.targetTempC when AC is On and drifts toward 28C when Off without overshooting', async () => {
    const { dir, dbPath } = makeTempDbPath();
    const s = await startTestServer({
      dbPath,
      startSimulation: false,
      tempStepC: 1.5,
      legacySimplePhysics: true,
    });
    try {
      await fetch(`${s.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: true, targetTempC: 24.5 }),
      });

      assert.equal(getBedroom(s.instance.tick().state).roomTempC, 26.5);
      assert.equal(getBedroom(s.instance.tick().state).roomTempC, 25);
      assert.equal(getBedroom(s.instance.tick().state).roomTempC, 24.5);
      assert.equal(s.instance.tick().changed, false);
      assert.equal(getBedroom(s.instance.store.getState()).roomTempC, 24.5);

      await fetch(`${s.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: false }),
      });

      assert.equal(getBedroom(s.instance.tick().state).roomTempC, 26);
      assert.equal(getBedroom(s.instance.tick().state).roomTempC, 27.5);
      assert.equal(getBedroom(s.instance.tick().state).roomTempC, 28);
      assert.equal(s.instance.tick().changed, false);
    } finally {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('streams initial state, device PATCH updates, and temperature ticks over SSE (/api/events)', async () => {
    const { dir, dbPath } = makeTempDbPath();
    const s = await startTestServer({
      dbPath,
      startSimulation: false,
      tempStepC: 0.5,
      legacySimplePhysics: true,
    });
    try {
      const controller = new AbortController();
      const res = await fetch(`${s.baseUrl}/api/events`, {
        signal: controller.signal,
      });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const readNextEvent = async (timeoutMs = 3000): Promise<HomeState> => {
        const deadline = Date.now() + timeoutMs;
        while (true) {
          const sepIndex = buffer.indexOf('\n\n');
          if (sepIndex !== -1) {
            const raw = buffer.slice(0, sepIndex);
            buffer = buffer.slice(sepIndex + 2);
            const dataLine = raw
              .split('\n')
              .find((line) => line.startsWith('data: '));
            if (dataLine) {
              return JSON.parse(dataLine.slice(6)) as HomeState;
            }
          }
          const remaining = deadline - Date.now();
          if (remaining <= 0) {
            throw new Error(`Timed out waiting for SSE event after ${timeoutMs}ms`);
          }
          const { value, done } = await Promise.race([
            reader.read(),
            new Promise<never>((_, reject) =>
              setTimeout(
                () => reject(new Error(`Timed out waiting for SSE event after ${timeoutMs}ms`)),
                remaining,
              ),
            ),
          ]);
          if (done) throw new Error('SSE stream closed unexpectedly');
          buffer += decoder.decode(value, { stream: true });
        }
      };

      // 1. Initial state event
      const initial = await readNextEvent();
      assert.equal(getLight(initial).on, false);
      assert.equal(getBedroom(initial).roomTempC, DEFAULT_AMBIENT_TEMP_C);

      // 2. PATCH update events
      await fetch(`${s.baseUrl}/api/devices/${BEDROOM_LIGHT_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: true, brightness: 60 }),
      });
      const afterLight = await readNextEvent();
      assert.equal(getLight(afterLight).on, true);
      assert.equal(getLight(afterLight).brightness, 60);

      await fetch(`${s.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: true, targetTempC: 22 }),
      });
      const afterAc = await readNextEvent();
      assert.equal(getAc(afterAc).on, true);
      assert.equal(getAc(afterAc).targetTempC, 22);

      // 3. Temperature tick event
      s.instance.tick();
      const afterTick = await readNextEvent();
      assert.equal(getBedroom(afterTick).roomTempC, 27.5);

      controller.abort();
      await reader.cancel().catch(() => {});
    } finally {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs real-time simulation & keep-alive timers automatically and stops cleanly on close', async () => {
    const { dir, dbPath } = makeTempDbPath();
    const s = await startTestServer({
      dbPath,
      startSimulation: true,
      tickIntervalMs: 30,
      keepAliveIntervalMs: 40,
      tempStepC: 0.5,
    });
    try {
      const controller = new AbortController();
      const res = await fetch(`${s.baseUrl}/api/events`, {
        signal: controller.signal,
      });
      assert.equal(res.status, 200);
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let rawBuffer = '';
      let sawKeepAlive = false;
      let sawAutoTick = false;

      const patchRes = await fetch(`${s.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: true, targetTempC: 26 }),
      });
      assert.equal(patchRes.status, 200);

      const deadline = Date.now() + 2000;
      while ((!sawKeepAlive || !sawAutoTick) && Date.now() < deadline) {
        const { value, done } = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Timed out waiting for real-timer SSE')), 1500),
          ),
        ]);
        if (done) break;
        rawBuffer += decoder.decode(value, { stream: true });
        if (rawBuffer.includes(': keep-alive')) {
          sawKeepAlive = true;
        }
        const frames = rawBuffer.split('\n\n');
        rawBuffer = frames.pop() ?? '';
        for (const frame of frames) {
          const dataLine = frame.split('\n').find((l) => l.startsWith('data: '));
          if (dataLine) {
            const parsed = JSON.parse(dataLine.slice(6)) as HomeState;
            if (getBedroom(parsed).roomTempC < 28) {
              sawAutoTick = true;
            }
          }
        }
      }

      assert.equal(sawAutoTick, true, 'expected automatic temperature tick over SSE');
      assert.equal(sawKeepAlive, true, 'expected keep-alive comment over SSE');

      controller.abort();
      await reader.cancel().catch(() => {});
    } finally {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts literal min/max boundaries and blocks cross-origin PATCH requests', async () => {
    const { dir, dbPath } = makeTempDbPath();
    const s = await startTestServer({ dbPath, startSimulation: false });
    try {
      const minLight = await fetch(`${s.baseUrl}/api/devices/${BEDROOM_LIGHT_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brightness: LIGHT_MIN_BRIGHTNESS }),
      });
      assert.equal(minLight.status, 200);
      assert.equal(getLight((await minLight.json()) as HomeState).brightness, 0);

      const maxLight = await fetch(`${s.baseUrl}/api/devices/${BEDROOM_LIGHT_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brightness: LIGHT_MAX_BRIGHTNESS }),
      });
      assert.equal(maxLight.status, 200);
      assert.equal(getLight((await maxLight.json()) as HomeState).brightness, 100);

      const minAc = await fetch(`${s.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetTempC: AC_MIN_TEMP_C }),
      });
      assert.equal(minAc.status, 200);
      assert.equal(getAc((await minAc.json()) as HomeState).targetTempC, 16);

      const maxAc = await fetch(`${s.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetTempC: AC_MAX_TEMP_C }),
      });
      assert.equal(maxAc.status, 200);
      assert.equal(getAc((await maxAc.json()) as HomeState).targetTempC, 30);

      const getRes = await fetch(`${s.baseUrl}/api/home`, {
        headers: { Origin: 'https://evil.example' },
      });
      assert.equal(getRes.status, 200);
      assert.equal(getRes.headers.get('access-control-allow-origin'), null);

      const patchRes = await fetch(`${s.baseUrl}/api/devices/${BEDROOM_LIGHT_ID}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({ on: true }),
      });
      assert.equal(patchRes.status, 403);
    } finally {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('supports PATCH /api/sim, GET /api/history, coupled solar/blind physics, and telemetry pruning', async () => {
    const { dir, dbPath } = makeTempDbPath();
    const s = await startTestServer({
      dbPath,
      startSimulation: false,
      maxTelemetrySamples: 5,
      sessionTtlMs: 50,
    });
    try {
      // PATCH /api/sim validation
      for (const bad of [{}, { speed: 2 }, { speed: '10' }, { speed: 10, extra: 1 }]) {
        const res = await fetch(`${s.baseUrl}/api/sim`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bad),
        });
        assert.equal(res.status, 400, `Expected 400 for ${JSON.stringify(bad)}`);
      }
      const crossOrigin = await fetch(`${s.baseUrl}/api/sim`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({ speed: 10 }),
      });
      assert.equal(crossOrigin.status, 403);

      // Accept valid speeds
      const simRes = await fetch(`${s.baseUrl}/api/sim`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ speed: 60 }),
      });
      assert.equal(simRes.status, 200);
      assert.equal(((await simRes.json()) as HomeState).sim.speed, 60);

      // Coupled physics comparison via public HTTP + tick across two isolated sessions
      const sidClosed = 'physics_closed_blind_01';
      const sidOpen = 'physics_open_blind_01';
      for (const [sid, blindState] of [
        [sidClosed, 'closed'],
        [sidOpen, 'open'],
      ] as const) {
        await fetch(`${s.baseUrl}/api/sim`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: `smarthome_sid=${sid}` },
          body: JSON.stringify({ speed: 10 }),
        });
        await fetch(`${s.baseUrl}/api/devices/${BEDROOM_BLIND_ID}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: `smarthome_sid=${sid}` },
          body: JSON.stringify({ state: blindState }),
        });
        await fetch(`${s.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: `smarthome_sid=${sid}` },
          body: JSON.stringify({ on: true, targetTempC: 20 }),
        });
      }
      const cooledClosed = getBedroom(s.instance.tick(sidClosed).state).roomTempC;
      const cooledOpen = getBedroom(s.instance.tick(sidOpen).state).roomTempC;
      assert.ok(
        cooledClosed < cooledOpen,
        `Closed blinds (${cooledClosed}) should cool faster than open blinds (${cooledOpen})`,
      );

      // Turn AC off and compare daytime solar heat gain (open vs closed blind)
      for (const sid of [sidClosed, sidOpen]) {
        await fetch(`${s.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: `smarthome_sid=${sid}` },
          body: JSON.stringify({ on: false }),
        });
      }
      let driftedClosed = cooledClosed;
      let driftedOpen = cooledOpen;
      for (let i = 0; i < 6; i++) {
        driftedClosed = getBedroom(s.instance.tick(sidClosed).state).roomTempC;
        driftedOpen = getBedroom(s.instance.tick(sidOpen).state).roomTempC;
      }
      assert.ok(
        driftedOpen > driftedClosed,
        `Open blinds (${driftedOpen}) should add daytime solar gain over closed (${driftedClosed})`,
      );

      // Telemetry retention cap on non-default session pruned on TTL
      const idleSid = 'telemetry_idle_session_01';
      s.instance.store.touchSession(idleSid);
      for (let i = 0; i < 8; i++) {
        s.instance.tick(idleSid);
      }
      assert.equal(s.instance.store.getTelemetryRowCount(idleSid, BEDROOM_ROOM_ID), 5);
      const pruned = s.instance.pruneIdleSessions(Date.now() + 1000);
      assert.ok(pruned.includes(idleSid));
      assert.equal(s.instance.store.getTelemetryRowCount(idleSid, BEDROOM_ROOM_ID), 0);
    } finally {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Slice 9 — Living Room, connecting door_sensor & coupled heat bleed', () => {
  it('initializes Living Room and connecting door, validates door payloads, and persists across restarts', async () => {
    const { dir, dbPath } = makeTempDbPath();
    try {
      const s1 = await startTestServer({ dbPath, startSimulation: false });
      try {
        const home = (await (await fetch(`${s1.baseUrl}/api/home`)).json()) as HomeState;
        assert.ok(home.rooms.some((r) => r.id === LIVING_ROOM_ID));
        assert.ok(home.devices.some((d) => d.id === LIVING_LIGHT_ID && d.type === 'light_dimmable'));
        assert.ok(home.devices.some((d) => d.id === LIVING_AC_ID && d.type === 'ac'));
        assert.ok(home.devices.some((d) => d.id === LIVING_BLIND_ID && d.type === 'blind'));

        const door = home.devices.find(
          (d): d is DoorSensorDevice =>
            d.id === CONNECTING_DOOR_ID && d.type === 'door_sensor',
        );
        assert.ok(door);
        assert.equal(door.state, 'closed');
        assert.deepEqual(door.connectsRoomIds, [BEDROOM_ROOM_ID, LIVING_ROOM_ID]);

        // Reject invalid door_sensor payloads
        for (const bad of [{ state: 'ajar' }, { state: true }, { on: true }, {}]) {
          const res = await fetch(`${s1.baseUrl}/api/devices/${CONNECTING_DOOR_ID}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bad),
          });
          assert.equal(res.status, 400, `Expected 400 for ${JSON.stringify(bad)}`);
        }

        // Valid updates across Living Room and door
        const doorRes = await fetch(`${s1.baseUrl}/api/devices/${CONNECTING_DOOR_ID}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state: 'open' }),
        });
        assert.equal(doorRes.status, 200);

        const livingLightRes = await fetch(`${s1.baseUrl}/api/devices/${LIVING_LIGHT_ID}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ on: true, brightness: 65 }),
        });
        assert.equal(livingLightRes.status, 200);

        const livingAcRes = await fetch(`${s1.baseUrl}/api/devices/${LIVING_AC_ID}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ on: true, targetTempC: 21 }),
        });
        assert.equal(livingAcRes.status, 200);

        s1.instance.tick();
        const histRes = await fetch(`${s1.baseUrl}/api/history?roomId=${LIVING_ROOM_ID}`);
        assert.equal(histRes.status, 200);
        const hist = (await histRes.json()) as HistoryResponse;
        assert.equal(hist.roomId, LIVING_ROOM_ID);
        assert.ok(hist.samples.length >= 2);
      } finally {
        await s1.stop();
      }

      const s2 = await startTestServer({ dbPath, startSimulation: false });
      try {
        const restored = (await (await fetch(`${s2.baseUrl}/api/home`)).json()) as HomeState;
        const door = restored.devices.find(
          (d): d is DoorSensorDevice =>
            d.id === CONNECTING_DOOR_ID && d.type === 'door_sensor',
        );
        const livingLight = restored.devices.find(
          (d): d is DimmableLightDevice =>
            d.id === LIVING_LIGHT_ID && d.type === 'light_dimmable',
        );
        const livingAc = restored.devices.find(
          (d): d is AcDevice => d.id === LIVING_AC_ID && d.type === 'ac',
        );
        assert.equal(door?.state, 'open');
        assert.equal(livingLight?.on, true);
        assert.equal(livingLight?.brightness, 65);
        assert.equal(livingAc?.on, true);
        assert.equal(livingAc?.targetTempC, 21);
      } finally {
        await s2.stop();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('bleeds heat between rooms when connecting door is open and isolates them when closed', async () => {
    const { dir, dbPath } = makeTempDbPath();
    const s = await startTestServer({ dbPath });
    try {
      const sidClosed = 'door_bleed_closed_01';
      const sidOpen = 'door_bleed_open_01';
      for (const [sid, doorState] of [
        [sidClosed, 'closed'],
        [sidOpen, 'open'],
      ] as const) {
        await fetch(`${s.baseUrl}/api/sim`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: `smarthome_sid=${sid}` },
          body: JSON.stringify({ speed: 60 }),
        });
        await fetch(`${s.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: `smarthome_sid=${sid}` },
          body: JSON.stringify({ on: true, targetTempC: 16 }),
        });
        await fetch(`${s.baseUrl}/api/devices/${CONNECTING_DOOR_ID}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: `smarthome_sid=${sid}` },
          body: JSON.stringify({ state: doorState }),
        });
      }

      const closedState = s.instance.tick(sidClosed).state;
      const openState = s.instance.tick(sidOpen).state;
      const closedBed = closedState.rooms.find((r) => r.id === BEDROOM_ROOM_ID)!.roomTempC;
      const openBed = openState.rooms.find((r) => r.id === BEDROOM_ROOM_ID)!.roomTempC;
      const closedLiving = closedState.rooms.find((r) => r.id === LIVING_ROOM_ID)!.roomTempC;
      const openLiving = openState.rooms.find((r) => r.id === LIVING_ROOM_ID)!.roomTempC;

      assert.ok(
        openBed > closedBed,
        `Open door should warm cooler Bedroom (${openBed} > ${closedBed})`,
      );
      assert.ok(
        openLiving < closedLiving,
        `Open door should cool warmer Living Room (${openLiving} < ${closedLiving})`,
      );
    } finally {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
