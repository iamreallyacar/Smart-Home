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

// Deterministic Mulberry32 PRNG
function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Deterministic-seed fuzz/chaos test for timers & concurrent updates', () => {
  it('preserves temperature bounds, no-overshoot, and SQLite persistence invariants under concurrent chaos', async () => {
    const seed = 20261224;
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
      const rounds = 40;
      for (let round = 0; round < rounds; round++) {
        // Launch a batch of concurrent valid and invalid PATCH requests
        const batchSize = 1 + Math.floor(rng() * 5);
        const requests: Promise<void>[] = [];

        for (let i = 0; i < batchSize; i++) {
          const isInvalid = rng() < 0.25;
          if (isInvalid) {
            const badBody =
              rng() < 0.5
                ? { acTargetTempC: 99 }
                : { blindState: 'broken', roomTempC: 10 };
            requests.push(
              fetch(`${baseUrl}/api/state`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(badBody),
              }).then((res) => {
                assert.equal(res.status, 400);
              }),
            );
          } else {
            const patch: Record<string, unknown> = {};
            if (rng() < 0.5) patch.lightOn = rng() < 0.5;
            if (rng() < 0.5) patch.acOn = rng() < 0.5;
            if (rng() < 0.5) {
              // Random half-degree between 16 and 30
              const halfSteps = Math.floor(rng() * ((AC_MAX_TEMP_C - AC_MIN_TEMP_C) * 2 + 1));
              patch.acTargetTempC = AC_MIN_TEMP_C + halfSteps * 0.5;
            }
            if (rng() < 0.5) patch.blindState = rng() < 0.5 ? 'open' : 'closed';
            if (Object.keys(patch).length === 0) {
              patch.lightOn = rng() < 0.5;
            }

            requests.push(
              fetch(`${baseUrl}/api/state`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(patch),
              }).then(async (res) => {
                assert.equal(res.status, 200);
                const body = (await res.json()) as HomeState;
                assert.ok(Number.isFinite(body.roomTempC));
                assert.ok(
                  body.roomTempC >= minPossibleTemp && body.roomTempC <= maxPossibleTemp,
                );
              }),
            );
          }
        }

        // Interleave simulation ticks while requests are in-flight
        const ticksThisRound = 1 + Math.floor(rng() * 4);
        for (let t = 0; t < ticksThisRound; t++) {
          const before = instance.store.getState();
          const target = before.acOn ? before.acTargetTempC : DEFAULT_AMBIENT_TEMP_C;
          const { state: after } = instance.tick();

          assert.ok(Number.isFinite(after.roomTempC));
          assert.ok(
            after.roomTempC >= minPossibleTemp && after.roomTempC <= maxPossibleTemp,
          );
          // No-overshoot invariant
          if (before.roomTempC < target) {
            assert.ok(after.roomTempC >= before.roomTempC && after.roomTempC <= target);
          } else if (before.roomTempC > target) {
            assert.ok(after.roomTempC <= before.roomTempC && after.roomTempC >= target);
          } else {
            assert.equal(after.roomTempC, target);
          }
        }

        await Promise.all(requests);
      }

      // Final state from live server
      const liveRes = await fetch(`${baseUrl}/api/state`);
      assert.equal(liveRes.status, 200);
      const finalLive = (await liveRes.json()) as HomeState;

      // Close and reopen against the same SQLite DB to verify persistence matches
      instance.close();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );

      const restarted = createApp({ dbPath, startSimulation: false });
      try {
        const restored = restarted.store.getState();
        assert.equal(restored.lightOn, finalLive.lightOn);
        assert.equal(restored.acOn, finalLive.acOn);
        assert.equal(restored.acTargetTempC, finalLive.acTargetTempC);
        assert.equal(restored.blindState, finalLive.blindState);
        assert.equal(restored.roomTempC, DEFAULT_AMBIENT_TEMP_C);
      } finally {
        restarted.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
