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
  BEDROOM_AC_ID,
  BEDROOM_BLIND_ID,
  BEDROOM_LIGHT_ID,
  BEDROOM_ROOM_ID,
  DEFAULT_AMBIENT_TEMP_C,
  type AcDevice,
  type BlindDevice,
  type DimmableLightDevice,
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
          assert.equal(getBedroom(restored).roomTempC, DEFAULT_AMBIENT_TEMP_C);
        } finally {
          restarted.close();
        }
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});
