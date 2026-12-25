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
  BUILT_IN_SCENES,
  DEFAULT_ACTIVITY_LOG_MAX,
  DEFAULT_AMBIENT_TEMP_C,
  LIGHT_MAX_BRIGHTNESS,
  LIGHT_MIN_BRIGHTNESS,
  ROOM_MAX_TEMP_C,
  ROOM_MIN_TEMP_C,
  SIM_SPEEDS,
  type AcDevice,
  type BlindDevice,
  type DimmableLightDevice,
  type DoorSensorDevice,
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

interface SseReader {
  next(): Promise<HomeState>;
  close(): Promise<void>;
}

async function openSseReader(baseUrl: string): Promise<SseReader> {
  const controller = new AbortController();
  const res = await fetch(`${baseUrl}/api/events`, {
    signal: controller.signal,
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const next = async (timeoutMs = 3000): Promise<HomeState> => {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const separator = buffer.indexOf('\n\n');
      if (separator !== -1) {
        const frame = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        const dataLine = frame
          .split('\n')
          .find((line) => line.startsWith('data: '));
        if (!dataLine) continue;
        return JSON.parse(dataLine.slice(6)) as HomeState;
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

  return {
    next,
    close: async () => {
      controller.abort();
      await reader.cancel().catch(() => {});
    },
  };
}

function assertValidHomeState(state: HomeState, context: string): void {
  const bedroom = state.rooms.find((r) => r.id === BEDROOM_ROOM_ID);
  assert.ok(bedroom, `${context}: missing bedroom`);
  assert.ok(Number.isFinite(bedroom.roomTempC), context);
  assert.ok(
    bedroom.roomTempC >= ROOM_MIN_TEMP_C && bedroom.roomTempC <= ROOM_MAX_TEMP_C,
    `${context}: roomTempC ${bedroom.roomTempC} outside [${ROOM_MIN_TEMP_C}, ${ROOM_MAX_TEMP_C}]`,
  );
  assert.ok(Number.isFinite(state.sim.simTimeMin), context);
  assert.ok(
    (SIM_SPEEDS as readonly number[]).includes(state.sim.speed),
    context,
  );
  assert.ok(Number.isFinite(state.sim.outdoorTempC), context);

  for (const device of state.devices) {
    if (device.type === 'light_dimmable') {
      assert.equal(typeof device.on, 'boolean', context);
      assert.ok(Number.isInteger(device.brightness), context);
      assert.ok(
        device.brightness >= LIGHT_MIN_BRIGHTNESS &&
          device.brightness <= LIGHT_MAX_BRIGHTNESS,
        context,
      );
    } else if (device.type === 'ac') {
      assert.equal(typeof device.on, 'boolean', context);
      assert.ok(
        device.targetTempC >= AC_MIN_TEMP_C &&
          device.targetTempC <= AC_MAX_TEMP_C,
        context,
      );
      assert.ok(device.targetTempC * 2 === Math.round(device.targetTempC * 2), context);
    } else if (device.type === 'blind' || device.type === 'door_sensor') {
      assert.ok(device.state === 'open' || device.state === 'closed', context);
    }
  }
  assert.ok(Number.isFinite(Date.parse(state.updatedAt)), context);
}

describe('V2 Slice 7 — deterministic-seed SSE live-sync fuzz/chaos test', () => {
  it('delivers an identical, gap-free ordered state stream to every subscriber under concurrent updates and ticks', async () => {
    const seed = 20261224;
    const rng = createRng(seed);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-home-sse-chaos-'));
    const dbPath = path.join(dir, 'chaos.db');
    const instance = createApp({
      dbPath,
      startSimulation: false,
      tempStepC: 0.5,
    });
    const server = http.createServer(instance.app);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;
    const streamCount = 3;
    const readers: SseReader[] = [];
    const histories: HomeState[][] = Array.from(
      { length: streamCount },
      () => [],
    );

    try {
      for (let i = 0; i < streamCount; i++) {
        const reader = await openSseReader(baseUrl);
        readers.push(reader);
        const initial = await reader.next();
        assertValidHomeState(initial, `stream ${i} initial`);
        const bedroom = initial.rooms.find((r) => r.id === BEDROOM_ROOM_ID)!;
        assert.equal(bedroom.roomTempC, DEFAULT_AMBIENT_TEMP_C);
        histories[i]!.push(initial);
      }
      for (let i = 1; i < streamCount; i++) {
        assert.deepEqual(histories[i]![0], histories[0]![0]);
      }

      const rounds = 30;
      for (let round = 0; round < rounds; round++) {
        const batchSize = 1 + Math.floor(rng() * 4);
        const requests: Promise<void>[] = [];
        let validUpdates = 0;

        for (let i = 0; i < batchSize; i++) {
          const invalid = rng() < 0.25;
          if (invalid) {
            const bad =
              rng() < 0.5
                ? { id: BEDROOM_AC_ID, body: { targetTempC: 99 } }
                : { id: BEDROOM_BLIND_ID, body: { state: 'half-closed' } };
            requests.push(
              fetch(`${baseUrl}/api/devices/${bad.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(bad.body),
              }).then(async (res) => {
                assert.equal(res.status, 400);
                await res.text();
              }),
            );
            continue;
          }

          const roll = rng();
          let deviceId: string;
          let body: Record<string, unknown>;
          if (roll < 0.34) {
            deviceId = BEDROOM_LIGHT_ID;
            body = { on: rng() < 0.5, brightness: Math.floor(rng() * 101) };
          } else if (roll < 0.67) {
            deviceId = BEDROOM_AC_ID;
            const halfSteps = Math.floor(
              rng() * ((AC_MAX_TEMP_C - AC_MIN_TEMP_C) * 2 + 1),
            );
            body = { on: rng() < 0.5, targetTempC: AC_MIN_TEMP_C + halfSteps * 0.5 };
          } else {
            deviceId = BEDROOM_BLIND_ID;
            body = { state: rng() < 0.5 ? 'open' : 'closed' };
          }

          validUpdates += 1;
          requests.push(
            fetch(`${baseUrl}/api/devices/${deviceId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            }).then(async (res) => {
              assert.equal(res.status, 200);
              const state = (await res.json()) as HomeState;
              assertValidHomeState(state, `round ${round} patch response`);
            }),
          );
        }

        let changedTicks = 0;
        const tickCount = 1 + Math.floor(rng() * 3);
        for (let t = 0; t < tickCount; t++) {
          if (instance.tick().changed) changedTicks += 1;
        }

        const roundEvents = validUpdates + changedTicks;
        const perStreamRoundEvents: HomeState[][] = [];

        for (let s = 0; s < streamCount; s++) {
          const events: HomeState[] = [];
          for (let e = 0; e < roundEvents; e++) {
            const event = await readers[s]!.next();
            assertValidHomeState(event, `round ${round} stream ${s}`);
            events.push(event);
          }
          histories[s]!.push(...events);
          perStreamRoundEvents.push(events);
        }

        for (let s = 1; s < streamCount; s++) {
          assert.deepEqual(perStreamRoundEvents[s], perStreamRoundEvents[0]);
        }

        await Promise.all(requests);

        const liveRes = await fetch(`${baseUrl}/api/home`);
        assert.equal(liveRes.status, 200);
        const liveState = (await liveRes.json()) as HomeState;
        assertValidHomeState(liveState, `round ${round} final state`);
        for (let s = 0; s < streamCount; s++) {
          const last = histories[s]![histories[s]!.length - 1]!;
          assert.deepEqual(last, liveState, `round ${round} stream ${s} converged`);
        }
      }
    } finally {
      for (const reader of readers) {
        await reader.close();
      }
      instance.close();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('V2 Slice 10 — atomic scene SSE broadcast & bounded activity log', () => {
  it('broadcasts each applied scene as exactly one SSE frame with all target devices updated', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-home-s10-sse-'));
    const dbPath = path.join(dir, 's10-sse.db');
    const instance = createApp({ dbPath, startSimulation: false });
    const server = http.createServer(instance.app);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;
    const reader = await openSseReader(baseUrl);

    try {
      const initial = await reader.next();
      assertValidHomeState(initial, 's10 initial');
      let lastRevision = initial.revision;

      for (const scene of BUILT_IN_SCENES) {
        const res = await fetch(`${baseUrl}/api/scenes/${scene.id}/apply`, {
          method: 'POST',
        });
        assert.equal(res.status, 200);
        const httpState = (await res.json()) as HomeState;

        const sseState = await reader.next();
        assertValidHomeState(sseState, `scene ${scene.id}`);
        assert.equal(sseState.revision, lastRevision + 1);
        assert.deepEqual(sseState, httpState);
        lastRevision = sseState.revision;

        for (const update of scene.updates) {
          const dev = sseState.devices.find((d) => d.id === update.deviceId);
          assert.ok(dev, `missing device ${update.deviceId}`);
          for (const [key, value] of Object.entries(update.patch)) {
            assert.equal(
              (
                dev as DimmableLightDevice &
                  AcDevice &
                  BlindDevice &
                  DoorSensorDevice &
                  Record<string, unknown>
              )[key],
              value,
              `scene ${scene.id} device ${update.deviceId} field ${key}`,
            );
          }
        }
        assert.ok(sseState.activityLog.length <= DEFAULT_ACTIVITY_LOG_MAX);
        assert.equal(sseState.activityLog[0]?.source, 'scene');
        assert.equal(sseState.activityLog[0]?.sceneId, scene.id);
      }
    } finally {
      await reader.close();
      instance.close();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
