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
  DEFAULT_AMBIENT_TEMP_C,
  type HomeState,
} from '@smart-home/shared';
import { createApp } from './app.js';

function makeTempDbPath(): { dir: string; dbPath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-home-test-'));
  return { dir, dbPath: path.join(dir, 'test.db') };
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

describe('Slice 1 — Backend State, SQLite Persistence, Validation, Simulation & SSE', () => {
  it('initializes defaults on a fresh DB and restores persisted appliance state across restarts', async () => {
    const { dir, dbPath } = makeTempDbPath();
    try {
      // First startup: fresh DB
      const s1 = await startTestServer({ dbPath, startSimulation: false });
      try {
        const res = await fetch(`${s1.baseUrl}/api/state`);
        assert.equal(res.status, 200);
        const initial = (await res.json()) as HomeState;
        assert.equal(initial.lightOn, false);
        assert.equal(initial.acOn, false);
        assert.equal(initial.acTargetTempC, 24);
        assert.equal(initial.blindState, 'closed');
        assert.equal(initial.roomTempC, DEFAULT_AMBIENT_TEMP_C);

        // Update all appliance fields
        const patchRes = await fetch(`${s1.baseUrl}/api/state`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lightOn: true,
            acOn: true,
            acTargetTempC: 20.5,
            blindState: 'open',
          }),
        });
        assert.equal(patchRes.status, 200);
        const updated = (await patchRes.json()) as HomeState;
        assert.equal(updated.lightOn, true);
        assert.equal(updated.acOn, true);
        assert.equal(updated.acTargetTempC, 20.5);
        assert.equal(updated.blindState, 'open');

        // Advance roomTempC before restart
        s1.instance.tick();
        assert.notEqual(s1.instance.store.getState().roomTempC, DEFAULT_AMBIENT_TEMP_C);
      } finally {
        await s1.stop();
      }

      // Second startup: same DB file
      const s2 = await startTestServer({ dbPath, startSimulation: false });
      try {
        const res = await fetch(`${s2.baseUrl}/api/state`);
        assert.equal(res.status, 200);
        const restored = (await res.json()) as HomeState;
        assert.equal(restored.lightOn, true);
        assert.equal(restored.acOn, true);
        assert.equal(restored.acTargetTempC, 20.5);
        assert.equal(restored.blindState, 'open');
        // Room starts at ambient temperature on fresh startup
        assert.equal(restored.roomTempC, DEFAULT_AMBIENT_TEMP_C);
      } finally {
        await s2.stop();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects invalid PATCH payloads with 400 and never mutates or persists state', async () => {
    const { dir, dbPath } = makeTempDbPath();
    const s = await startTestServer({ dbPath, startSimulation: false });
    try {
      const beforeRes = await fetch(`${s.baseUrl}/api/state`);
      const before = (await beforeRes.json()) as HomeState;

      const invalidPayloads: unknown[] = [
        {},
        [],
        null,
        { lightOn: 'yes' },
        { acOn: 1 },
        { acTargetTempC: AC_MIN_TEMP_C - 0.5 },
        { acTargetTempC: AC_MAX_TEMP_C + 0.5 },
        { acTargetTempC: 22.3 },
        { acTargetTempC: '22' },
        { blindState: 'half' },
        { blindState: true },
        { roomTempC: 20 },
        { unknownField: true },
      ];

      for (const payload of invalidPayloads) {
        const res = await fetch(`${s.baseUrl}/api/state`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        assert.equal(
          res.status,
          400,
          `Expected 400 for payload ${JSON.stringify(payload)}`,
        );
      }

      // Malformed JSON
      const badJsonRes = await fetch(`${s.baseUrl}/api/state`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      });
      assert.equal(badJsonRes.status, 400);

      // Verify state is completely untouched
      const afterRes = await fetch(`${s.baseUrl}/api/state`);
      const after = (await afterRes.json()) as HomeState;
      assert.equal(after.lightOn, before.lightOn);
      assert.equal(after.acOn, before.acOn);
      assert.equal(after.acTargetTempC, before.acTargetTempC);
      assert.equal(after.blindState, before.blindState);
      assert.equal(after.roomTempC, before.roomTempC);
    } finally {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('simulates room temperature toward acTargetTempC when AC is On and drifts toward 28C when Off without overshooting', async () => {
    const { dir, dbPath } = makeTempDbPath();
    const s = await startTestServer({
      dbPath,
      startSimulation: false,
      tempStepC: 1.5,
    });
    try {
      // Turn AC on with target 25C (3C below 28C, so 2 ticks of 1.5C = 25C; then test non-divisible target 24.5C)
      await fetch(`${s.baseUrl}/api/state`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acOn: true, acTargetTempC: 24.5 }),
      });

      assert.equal(s.instance.tick().state.roomTempC, 26.5);
      assert.equal(s.instance.tick().state.roomTempC, 25);
      // Next step would be 23.5, must clamp to 24.5 without overshooting
      assert.equal(s.instance.tick().state.roomTempC, 24.5);
      // Settled: no further change
      assert.equal(s.instance.tick().changed, false);
      assert.equal(s.instance.store.getState().roomTempC, 24.5);

      // Turn AC off: drifts back toward 28C without overshooting
      await fetch(`${s.baseUrl}/api/state`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acOn: false }),
      });

      assert.equal(s.instance.tick().state.roomTempC, 26);
      assert.equal(s.instance.tick().state.roomTempC, 27.5);
      assert.equal(s.instance.tick().state.roomTempC, 28);
      assert.equal(s.instance.tick().changed, false);
    } finally {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('streams initial state, PATCH updates, and temperature ticks over SSE (/api/events)', async () => {
    const { dir, dbPath } = makeTempDbPath();
    const s = await startTestServer({
      dbPath,
      startSimulation: false,
      tempStepC: 0.5,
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
      const received: HomeState[] = [];

      const readNextEvent = async (): Promise<HomeState> => {
        while (true) {
          const sepIndex = buffer.indexOf('\n\n');
          if (sepIndex !== -1) {
            const raw = buffer.slice(0, sepIndex);
            buffer = buffer.slice(sepIndex + 2);
            const dataLine = raw
              .split('\n')
              .find((line) => line.startsWith('data: '));
            if (dataLine) {
              const parsed = JSON.parse(dataLine.slice(6)) as HomeState;
              received.push(parsed);
              return parsed;
            }
          }
          const { value, done } = await reader.read();
          if (done) throw new Error('SSE stream closed unexpectedly');
          buffer += decoder.decode(value, { stream: true });
        }
      };

      // 1. Initial state event
      const initial = await readNextEvent();
      assert.equal(initial.lightOn, false);
      assert.equal(initial.roomTempC, DEFAULT_AMBIENT_TEMP_C);

      // 2. PATCH update event
      await fetch(`${s.baseUrl}/api/state`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lightOn: true, acOn: true, acTargetTempC: 22 }),
      });
      const afterPatch = await readNextEvent();
      assert.equal(afterPatch.lightOn, true);
      assert.equal(afterPatch.acOn, true);
      assert.equal(afterPatch.acTargetTempC, 22);

      // 3. Temperature tick event
      s.instance.tick();
      const afterTick = await readNextEvent();
      assert.equal(afterTick.roomTempC, 27.5);

      controller.abort();
      await reader.cancel().catch(() => {});
    } finally {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
