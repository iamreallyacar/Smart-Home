import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  AC_MAX_TEMP_C,
  AC_MIN_TEMP_C,
  AUTO_COOL_OFF_TEMP_C,
  AUTO_COOL_ON_TEMP_C,
  BEDROOM_AC_ID,
  BEDROOM_BLIND_ID,
  BEDROOM_LIGHT_ID,
  BEDROOM_ROOM_ID,
  BUILT_IN_SCENES,
  CONNECTING_DOOR_ID,
  DEFAULT_ACTIVITY_LOG_MAX,
  DEFAULT_AMBIENT_TEMP_C,
  LIVING_AC_ID,
  LIVING_BLIND_ID,
  LIVING_LIGHT_ID,
  LIVING_ROOM_ID,
  ROOM_MAX_TEMP_C,
  ROOM_MIN_TEMP_C,
  SCENE_IDS,
  SIM_SPEEDS,
  type AcDevice,
  type BlindDevice,
  type DimmableLightDevice,
  type HistoryResponse,
  type HomeState,
} from '@smart-home/shared';
import { createApp } from './app.js';

function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getBedroom(state: HomeState) {
  const room = state.rooms.find((r) => r.id === BEDROOM_ROOM_ID);
  assert.ok(room);
  return room;
}

function getLight(state: HomeState): DimmableLightDevice {
  const dev = state.devices.find(
    (d): d is DimmableLightDevice =>
      d.id === BEDROOM_LIGHT_ID && d.type === 'light_dimmable',
  );
  assert.ok(dev);
  return dev;
}

function getAc(state: HomeState): AcDevice {
  const dev = state.devices.find(
    (d): d is AcDevice => d.id === BEDROOM_AC_ID && d.type === 'ac',
  );
  assert.ok(dev);
  return dev;
}

function getBlind(state: HomeState): BlindDevice {
  const dev = state.devices.find(
    (d): d is BlindDevice => d.id === BEDROOM_BLIND_ID && d.type === 'blind',
  );
  assert.ok(dev);
  return dev;
}

describe('Deterministic-seed fuzz/chaos test for timers & concurrent updates (V2)', () => {
  it('preserves temperature bounds, no-overshoot, and SQLite persistence invariants under concurrent chaos', async () => {
    const seeds = [20261224, 1337, 424242];
    for (const seed of seeds) {
      const rng = createRng(seed);

      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-home-chaos-'));
      const dbPath = path.join(dir, 'chaos.db');

      const instance = createApp({
        dbPath,
        startSimulation: false,
        tempStepC: 0.5,
        legacySimplePhysics: true,
      });
      const server = http.createServer(instance.app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      const minPossibleTemp = Math.min(AC_MIN_TEMP_C, DEFAULT_AMBIENT_TEMP_C);
      const maxPossibleTemp = Math.max(AC_MAX_TEMP_C, DEFAULT_AMBIENT_TEMP_C);

      try {
        const rounds = 20;
        for (let round = 0; round < rounds; round++) {
          const batchSize = 1 + Math.floor(rng() * 5);
          const requests: Promise<void>[] = [];

          for (let i = 0; i < batchSize; i++) {
            const isInvalid = rng() < 0.25;
            if (isInvalid) {
              const target =
                rng() < 0.5
                  ? { id: BEDROOM_AC_ID, body: { targetTempC: 99 } }
                  : { id: BEDROOM_LIGHT_ID, body: { brightness: 150 } };
              requests.push(
                fetch(`${baseUrl}/api/devices/${target.id}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(target.body),
                }).then((res) => {
                  assert.equal(res.status, 400);
                }),
              );
            } else {
              const roll = rng();
              let deviceId: string;
              let body: Record<string, unknown>;
              if (roll < 0.34) {
                deviceId = BEDROOM_LIGHT_ID;
                body = {
                  on: rng() < 0.5,
                  brightness: Math.floor(rng() * 101),
                };
              } else if (roll < 0.67) {
                deviceId = BEDROOM_AC_ID;
                const halfSteps = Math.floor(
                  rng() * ((AC_MAX_TEMP_C - AC_MIN_TEMP_C) * 2 + 1),
                );
                body = {
                  on: rng() < 0.5,
                  targetTempC: AC_MIN_TEMP_C + halfSteps * 0.5,
                };
              } else {
                deviceId = BEDROOM_BLIND_ID;
                body = { state: rng() < 0.5 ? 'open' : 'closed' };
              }

              requests.push(
                fetch(`${baseUrl}/api/devices/${deviceId}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(body),
                }).then(async (res) => {
                  assert.equal(res.status, 200);
                  const state = (await res.json()) as HomeState;
                  const roomTempC = getBedroom(state).roomTempC;
                  assert.ok(Number.isFinite(roomTempC));
                  assert.ok(
                    roomTempC >= minPossibleTemp && roomTempC <= maxPossibleTemp,
                  );
                }),
              );
            }
          }

          const ticksThisRound = 1 + Math.floor(rng() * 3);
          const tickTasks: Promise<void>[] = [];
          for (let t = 0; t < ticksThisRound; t++) {
            tickTasks.push(
              new Promise<void>((resolve) => {
                setTimeout(() => {
                  const before = instance.store.getState();
                  const beforeAc = getAc(before);
                  const beforeTemp = getBedroom(before).roomTempC;
                  const target = beforeAc.on
                    ? beforeAc.targetTempC
                    : DEFAULT_AMBIENT_TEMP_C;
                  const { state: after } = instance.tick();
                  const afterTemp = getBedroom(after).roomTempC;

                  assert.ok(Number.isFinite(afterTemp));
                  assert.ok(
                    afterTemp >= minPossibleTemp && afterTemp <= maxPossibleTemp,
                  );
                  if (beforeTemp < target) {
                    assert.ok(afterTemp >= beforeTemp && afterTemp <= target);
                  } else if (beforeTemp > target) {
                    assert.ok(afterTemp <= beforeTemp && afterTemp >= target);
                  } else {
                    assert.equal(afterTemp, target);
                  }
                  resolve();
                }, t);
              }),
            );
          }

          await Promise.all([...requests, ...tickTasks]);
        }

        const liveRes = await fetch(`${baseUrl}/api/home`);
        assert.equal(liveRes.status, 200);
        const finalLive = (await liveRes.json()) as HomeState;

        instance.close();
        await new Promise<void>((resolve, reject) =>
          server.close((err) => (err ? reject(err) : resolve())),
        );

        const restarted = createApp({ dbPath, startSimulation: false });
        try {
          const restored = restarted.store.getState();
          assert.deepEqual(getLight(restored), getLight(finalLive));
          assert.deepEqual(getAc(restored), getAc(finalLive));
          assert.deepEqual(getBlind(restored), getBlind(finalLive));
          assert.equal(
            getBedroom(restored).roomTempC,
            getBedroom(finalLive).roomTempC,
          );
        } finally {
          restarted.close();
        }
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});

describe('Slice 8 — Simulation clock scaling, coupled thermal physics & bounded telemetry chaos', () => {
  it('preserves clock monotonicity, thermal bounds, and telemetry row caps across deterministic-seed chaos', async () => {
    const seeds = [20261225, 7777];
    const maxSamples = 25;

    for (const seed of seeds) {
      const rng = createRng(seed);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-home-s8-chaos-'));
      const dbPath = path.join(dir, 's8-chaos.db');

      const instance = createApp({
        dbPath,
        startSimulation: false,
        maxTelemetrySamples: maxSamples,
      });
      const server = http.createServer(instance.app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        let prevSimTimeMin = instance.store.getState().sim.simTimeMin;

        for (let round = 0; round < 60; round++) {
          const roll = rng();
          if (roll < 0.25) {
            const speed = SIM_SPEEDS[Math.floor(rng() * SIM_SPEEDS.length)]!;
            const res = await fetch(`${baseUrl}/api/sim`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ speed }),
            });
            assert.equal(res.status, 200);
          } else if (roll < 0.35) {
            const res = await fetch(`${baseUrl}/api/sim`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ speed: 5 }),
            });
            assert.equal(res.status, 400);
          } else if (roll < 0.65) {
            const on = rng() < 0.5;
            const halfSteps = Math.floor(rng() * ((AC_MAX_TEMP_C - AC_MIN_TEMP_C) * 2 + 1));
            const targetTempC = AC_MIN_TEMP_C + halfSteps * 0.5;
            await fetch(`${baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ on, targetTempC }),
            });
          } else {
            const state = rng() < 0.5 ? 'open' : 'closed';
            await fetch(`${baseUrl}/api/devices/${BEDROOM_BLIND_ID}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ state }),
            });
          }

          const before = instance.store.getState();
          const { changed, state: after } = instance.tick();
          assert.equal(changed, true);

          const expectedDelta = before.sim.speed;
          assert.equal(
            after.sim.simTimeMin,
            prevSimTimeMin + expectedDelta,
            `seed ${seed} round ${round}: simTimeMin must scale by speed`,
          );
          prevSimTimeMin = after.sim.simTimeMin;

          const roomTempC = getBedroom(after).roomTempC;
          assert.ok(Number.isFinite(roomTempC));
          assert.ok(
            roomTempC >= ROOM_MIN_TEMP_C && roomTempC <= ROOM_MAX_TEMP_C,
            `seed ${seed} round ${round}: roomTempC ${roomTempC} out of bounds`,
          );
          assert.ok(Number.isFinite(after.sim.outdoorTempC));

          // Verify strict bounded telemetry row count in SQLite
          const count = instance.store.getTelemetryRowCount('default', BEDROOM_ROOM_ID);
          assert.ok(
            count <= maxSamples,
            `seed ${seed} round ${round}: expected telemetry count ${count} <= ${maxSamples}`,
          );
        }

        // Verify GET /api/history ordering & cap
        const histRes = await fetch(`${baseUrl}/api/history?roomId=${BEDROOM_ROOM_ID}`);
        assert.equal(histRes.status, 200);
        const history = (await histRes.json()) as HistoryResponse;
        assert.equal(history.roomId, BEDROOM_ROOM_ID);
        assert.ok(history.samples.length > 0 && history.samples.length <= maxSamples);
        for (let i = 1; i < history.samples.length; i++) {
          assert.ok(
            history.samples[i]!.simTimestamp > history.samples[i - 1]!.simTimestamp,
            'history samples must be strictly increasing in simTimestamp',
          );
        }

        // Verify unknown roomId returns 404
        const badHist = await fetch(`${baseUrl}/api/history?roomId=unknown-room`);
        assert.equal(badHist.status, 404);

        // Save snapshot, restart server, verify roomTempC, simTimeMin, speed all preserved
        const beforeRestart = instance.store.getState();
        instance.close();
        await new Promise<void>((resolve, reject) =>
          server.close((err) => (err ? reject(err) : resolve())),
        );

        const restarted = createApp({
          dbPath,
          startSimulation: false,
          maxTelemetrySamples: maxSamples,
        });
        try {
          const restored = restarted.store.getState();
          assert.equal(getBedroom(restored).roomTempC, getBedroom(beforeRestart).roomTempC);
          assert.equal(restored.sim.simTimeMin, beforeRestart.sim.simTimeMin);
          assert.equal(restored.sim.speed, beforeRestart.sim.speed);
        } finally {
          restarted.close();
        }
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});

describe('Slice 9 — Multi-room concurrent cross-room mutations & door bleed chaos', () => {
  it('preserves thermal bounds, door state validity, and per-room telemetry caps under deterministic-seed chaos', async () => {
    const seeds = [20261226, 9001];
    const maxSamples = 20;

    for (const seed of seeds) {
      const rng = createRng(seed);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-home-s9-chaos-'));
      const dbPath = path.join(dir, 's9-chaos.db');

      const instance = createApp({
        dbPath,
        startSimulation: false,
        maxTelemetrySamples: maxSamples,
      });
      const server = http.createServer(instance.app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        for (let round = 0; round < 35; round++) {
          const requests: Promise<void>[] = [];
          const batchSize = 2 + Math.floor(rng() * 4);

          for (let i = 0; i < batchSize; i++) {
            const roll = rng();
            let deviceId: string;
            let body: Record<string, unknown>;
            if (roll < 0.2) {
              deviceId = CONNECTING_DOOR_ID;
              body = { state: rng() < 0.5 ? 'open' : 'closed' };
            } else if (roll < 0.4) {
              deviceId = rng() < 0.5 ? BEDROOM_LIGHT_ID : LIVING_LIGHT_ID;
              body = { on: rng() < 0.5, brightness: Math.floor(rng() * 101) };
            } else if (roll < 0.7) {
              deviceId = rng() < 0.5 ? BEDROOM_AC_ID : LIVING_AC_ID;
              const halfSteps = Math.floor(rng() * ((AC_MAX_TEMP_C - AC_MIN_TEMP_C) * 2 + 1));
              body = { on: rng() < 0.5, targetTempC: AC_MIN_TEMP_C + halfSteps * 0.5 };
            } else {
              deviceId = rng() < 0.5 ? BEDROOM_BLIND_ID : LIVING_BLIND_ID;
              body = { state: rng() < 0.5 ? 'open' : 'closed' };
            }

            requests.push(
              fetch(`${baseUrl}/api/devices/${deviceId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
              }).then((res) => {
                assert.equal(res.status, 200);
              }),
            );
          }

          await Promise.all(requests);
          const { changed, state: after } = instance.tick();
          assert.equal(changed, true);

          for (const roomId of [BEDROOM_ROOM_ID, LIVING_ROOM_ID]) {
            const room = after.rooms.find((r) => r.id === roomId);
            assert.ok(room, `missing room ${roomId}`);
            assert.ok(Number.isFinite(room.roomTempC));
            assert.ok(
              room.roomTempC >= ROOM_MIN_TEMP_C && room.roomTempC <= ROOM_MAX_TEMP_C,
              `seed ${seed} round ${round}: ${roomId} temp ${room.roomTempC} out of bounds`,
            );
            const rowCount = instance.store.getTelemetryRowCount('default', roomId);
            assert.ok(
              rowCount <= maxSamples,
              `seed ${seed} round ${round}: ${roomId} telemetry ${rowCount} > ${maxSamples}`,
            );
          }
        }
      } finally {
        instance.close();
        await new Promise<void>((resolve, reject) =>
          server.close((err) => (err ? reject(err) : resolve())),
        );
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});

describe('Slice 10 — Atomic scenes, hysteresis rules, override cooldown & energy chaos', () => {
  it('enforces atomic scene application, zero rapid rule oscillation, bounded logs/telemetry, and energy monotonicity', async () => {
    const seeds = [20261227, 31415];
    const maxSamples = 20;

    for (const seed of seeds) {
      const rng = createRng(seed);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-home-s10-chaos-'));
      const dbPath = path.join(dir, 's10-chaos.db');

      const instance = createApp({
        dbPath,
        startSimulation: false,
        maxTelemetrySamples: maxSamples,
      });
      const server = http.createServer(instance.app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        // Validate 404/400 on unknown scene/rule and invalid rule payload
        assert.equal(
          (await fetch(`${baseUrl}/api/scenes/nonexistent/apply`, { method: 'POST' })).status,
          404,
        );
        assert.equal(
          (
            await fetch(`${baseUrl}/api/rules/nonexistent`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ enabled: true }),
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await fetch(`${baseUrl}/api/rules/auto-cool`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ enabled: 'yes' }),
            })
          ).status,
          400,
        );

        // Atomic scene application bumps revision exactly once and applies every update
        const beforeScene = instance.store.getState();
        const sceneRes = await fetch(`${baseUrl}/api/scenes/home/apply`, {
          method: 'POST',
        });
        assert.equal(sceneRes.status, 200);
        const afterScene = (await sceneRes.json()) as HomeState;
        assert.equal(afterScene.revision, beforeScene.revision + 1);
        const homeDef = BUILT_IN_SCENES.find((s) => s.id === 'home')!;
        for (const u of homeDef.updates) {
          const dev = afterScene.devices.find((d) => d.id === u.deviceId);
          assert.ok(dev);
          for (const [k, v] of Object.entries(u.patch)) {
            assert.equal((dev as unknown as Record<string, unknown>)[k], v);
          }
        }

        // Enable both built-in hysteresis rules
        for (const ruleId of ['auto-cool', 'solar-blind-guard']) {
          const r = await fetch(`${baseUrl}/api/rules/${ruleId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: true }),
          });
          assert.equal(r.status, 200);
        }

        // Manual override cooldown prevents immediate automation flip
        const beforeOverride = await fetch(`${baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ on: false }),
        });
        assert.equal(beforeOverride.status, 200);
        const overrideState = (await beforeOverride.json()) as HomeState;
        assert.ok(
          overrideState.overrides.some((o) => o.deviceId === BEDROOM_AC_ID),
          'manual AC change should create an override cooldown',
        );

        let prevDayIndex = overrideState.energy.dayIndex;
        let prevDailyKwh = overrideState.energy.dailyKwh;

        for (let round = 0; round < 45; round++) {
          const roll = rng();
          if (roll < 0.15) {
            const sceneId = SCENE_IDS[Math.floor(rng() * SCENE_IDS.length)]!;
            const res = await fetch(`${baseUrl}/api/scenes/${sceneId}/apply`, {
              method: 'POST',
            });
            assert.equal(res.status, 200);
          } else if (roll < 0.25) {
            const speed = SIM_SPEEDS[Math.floor(rng() * SIM_SPEEDS.length)]!;
            await fetch(`${baseUrl}/api/sim`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ speed }),
            });
          } else if (roll < 0.4) {
            const deviceId = rng() < 0.5 ? BEDROOM_AC_ID : LIVING_AC_ID;
            await fetch(`${baseUrl}/api/devices/${deviceId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ on: rng() < 0.5 }),
            });
          }

          const beforeTick = instance.store.getState();
          const beforeAc = getAc(beforeTick);
          const beforeTemp = getBedroom(beforeTick).roomTempC;
          const hadOverride = beforeTick.overrides.some(
            (o) =>
              o.deviceId === BEDROOM_AC_ID &&
              o.untilSimTimeMin > beforeTick.sim.simTimeMin + beforeTick.sim.speed,
          );

          const { state: afterTick } = instance.tick();
          const afterAc = getAc(afterTick);

          // Invariant: if manual override was active through this tick, Auto-Cool must not flip AC
          if (hadOverride) {
            assert.equal(
              afterAc.on,
              beforeAc.on,
              `seed ${seed} round ${round}: override cooldown violated`,
            );
          } else if (
            beforeTemp > AUTO_COOL_OFF_TEMP_C &&
            beforeTemp < AUTO_COOL_ON_TEMP_C &&
            getBedroom(afterTick).roomTempC > AUTO_COOL_OFF_TEMP_C &&
            getBedroom(afterTick).roomTempC < AUTO_COOL_ON_TEMP_C
          ) {
            // Invariant: inside hysteresis deadband, Auto-Cool must never oscillate AC
            assert.equal(
              afterAc.on,
              beforeAc.on,
              `seed ${seed} round ${round}: Auto-Cool oscillated inside deadband`,
            );
          }

          // Bounded activity log & telemetry rows
          assert.ok(
            afterTick.activityLog.length <= DEFAULT_ACTIVITY_LOG_MAX,
            `activityLog exceeded cap: ${afterTick.activityLog.length}`,
          );
          for (const roomId of [BEDROOM_ROOM_ID, LIVING_ROOM_ID]) {
            const count = instance.store.getTelemetryRowCount('default', roomId);
            assert.ok(count <= maxSamples, `${roomId} telemetry ${count} > ${maxSamples}`);
          }

          // Energy invariants: finite, non-negative, monotonic within same simulated day
          assert.ok(Number.isFinite(afterTick.energy.totalWatts));
          assert.ok(afterTick.energy.totalWatts >= 0);
          assert.ok(Number.isFinite(afterTick.energy.dailyKwh));
          assert.ok(afterTick.energy.dailyKwh >= 0);
          if (afterTick.energy.dayIndex === prevDayIndex) {
            assert.ok(
              afterTick.energy.dailyKwh >= prevDailyKwh,
              `seed ${seed} round ${round}: dailyKwh decreased within same day`,
            );
          }
          prevDayIndex = afterTick.energy.dayIndex;
          prevDailyKwh = afterTick.energy.dailyKwh;
        }
      } finally {
        instance.close();
        await new Promise<void>((resolve, reject) =>
          server.close((err) => (err ? reject(err) : resolve())),
        );
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});
