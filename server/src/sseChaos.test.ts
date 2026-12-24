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
  assert.equal(typeof state.lightOn, 'boolean', context);
  assert.equal(typeof state.acOn, 'boolean', context);
  assert.equal(typeof state.acTargetTempC, 'number', context);
  assert.equal(typeof state.roomTempC, 'number', context);
  assert.ok(state.blindState === 'open' || state.blindState === 'closed', context);
  assert.ok(Number.isFinite(state.roomTempC), context);
  assert.ok(
    state.roomTempC >= AC_MIN_TEMP_C && state.roomTempC <= AC_MAX_TEMP_C,
    `${context}: roomTempC ${state.roomTempC} outside [${AC_MIN_TEMP_C}, ${AC_MAX_TEMP_C}]`,
  );
  assert.ok(
    state.acTargetTempC >= AC_MIN_TEMP_C &&
      state.acTargetTempC <= AC_MAX_TEMP_C,
    context,
  );
  assert.ok(
    Number.isInteger(Math.round(state.acTargetTempC * 2)) &&
      state.acTargetTempC * 2 === Math.round(state.acTargetTempC * 2),
    context,
  );
  assert.ok(Number.isFinite(Date.parse(state.updatedAt)), context);
}

describe('Slice 3 — deterministic-seed SSE live-sync fuzz/chaos test', () => {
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
        assert.equal(initial.roomTempC, DEFAULT_AMBIENT_TEMP_C);
        histories[i]!.push(initial);
      }
      // All streams must start from the same initial snapshot.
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
            const badBody =
              rng() < 0.5
                ? { acTargetTempC: 99 }
                : { blindState: 'half-closed' };
            requests.push(
              fetch(`${baseUrl}/api/state`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(badBody),
              }).then(async (res) => {
                assert.equal(res.status, 400);
                await res.text();
              }),
            );
            continue;
          }

          const patch: Record<string, unknown> = {};
          if (rng() < 0.6) patch.lightOn = rng() < 0.5;
          if (rng() < 0.6) patch.acOn = rng() < 0.5;
          if (rng() < 0.6) {
            const halfSteps = Math.floor(
              rng() * ((AC_MAX_TEMP_C - AC_MIN_TEMP_C) * 2 + 1),
            );
            patch.acTargetTempC = AC_MIN_TEMP_C + halfSteps * 0.5;
          }
          if (rng() < 0.6) patch.blindState = rng() < 0.5 ? 'open' : 'closed';
          if (Object.keys(patch).length === 0) {
            patch.acOn = rng() < 0.5;
          }
          validUpdates += 1;
          requests.push(
            fetch(`${baseUrl}/api/state`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(patch),
            }).then(async (res) => {
              assert.equal(res.status, 200);
              const body = (await res.json()) as HomeState;
              assertValidHomeState(body, `round ${round} patch response`);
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

        // Every subscriber must observe the exact same ordered events.
        for (let s = 1; s < streamCount; s++) {
          assert.deepEqual(perStreamRoundEvents[s], perStreamRoundEvents[0]);
        }

        await Promise.all(requests);

        // The latest SSE frame on every stream must match the current REST state.
        const liveRes = await fetch(`${baseUrl}/api/state`);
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
