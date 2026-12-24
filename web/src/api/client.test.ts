import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { HomeState } from '@smart-home/shared';
import {
  fetchHomeState,
  mergeHomeState,
  patchHomeState,
  subscribeHomeState,
} from './client';

function makeHomeState(overrides: Partial<HomeState> = {}): HomeState {
  return {
    lightOn: false,
    acOn: false,
    acTargetTempC: 24,
    blindState: 'closed',
    roomTempC: 28,
    revision: 0,
    updatedAt: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
}

describe('web/src/api/client — state ordering and HTTP/SSE transport', () => {
  it('ignores stale HTTP snapshots with lower revision than current state', () => {
    const newer = makeHomeState({ lightOn: true, revision: 5 });
    const stale = makeHomeState({ lightOn: false, revision: 2 });
    const next = makeHomeState({ lightOn: false, revision: 6 });

    assert.deepEqual(mergeHomeState(null, stale), stale);
    assert.deepEqual(mergeHomeState(newer, stale), newer);
    assert.deepEqual(mergeHomeState(newer, newer), newer);
    assert.deepEqual(mergeHomeState(newer, next), next);
  });

  it('fetches and patches home state and surfaces JSON error messages', async () => {
    const originalFetch = globalThis.fetch;
    try {
      const expected = makeHomeState({ lightOn: true, revision: 1 });
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        if (input === '/api/state' && (!init || !init.method)) {
          return new Response(JSON.stringify(expected), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (input === '/api/state' && init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          if (body.acTargetTempC === 99) {
            return new Response(
              JSON.stringify({ error: '"acTargetTempC" must be between 16 and 30.' }),
              { status: 400, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(JSON.stringify(expected), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('Not Found', { status: 404 });
      }) as typeof fetch;

      const fetched = await fetchHomeState();
      assert.deepEqual(fetched, expected);

      const patched = await patchHomeState({ lightOn: true });
      assert.deepEqual(patched, expected);

      await assert.rejects(
        () => patchHomeState({ acTargetTempC: 99 }),
        /"acTargetTempC" must be between 16 and 30\./,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('subscribes to SSE frames, delivers parsed state, and closes cleanly', () => {
    const originalEventSource = globalThis.EventSource;
    let closed = false;

    class StubEventSource {
      static latest: StubEventSource | null = null;
      onopen: (() => void) | null = null;
      onmessage: ((event: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public url: string) {
        StubEventSource.latest = this;
      }
      close() {
        closed = true;
      }
    }

    try {
      globalThis.EventSource = StubEventSource as unknown as typeof EventSource;
      const received: HomeState[] = [];
      let opens = 0;
      let errors = 0;

      const unsubscribe = subscribeHomeState({
        onOpen: () => {
          opens += 1;
        },
        onState: (s) => {
          received.push(s);
        },
        onError: () => {
          errors += 1;
        },
      });

      const source = StubEventSource.latest;
      assert.ok(source);
      source.onopen?.();
      const s1 = makeHomeState({ acOn: true, revision: 3 });
      source.onmessage?.({ data: JSON.stringify(s1) });
      source.onmessage?.({ data: '{malformed-json' });
      source.onerror?.();

      assert.equal(opens, 1);
      assert.equal(errors, 1);
      assert.deepEqual(received, [s1]);

      unsubscribe();
      assert.equal(closed, true);
    } finally {
      globalThis.EventSource = originalEventSource;
    }
  });
});
