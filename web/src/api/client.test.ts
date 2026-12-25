import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { HomeState } from '@smart-home/shared';
import {
  beginOptimisticMutation,
  createOptimisticHomeState,
  fetchHomeState,
  mergeHomeState,
  patchHomeState,
  projectHomeState,
  receiveServerState,
  reconcileServerSnapshot,
  resolveOptimisticMutation,
  rollbackOptimisticMutation,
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

  it('applies optimistic mutations immediately and rolls back only the failed mutation', () => {
    const initial = makeHomeState({ lightOn: false, acOn: false, revision: 1 });
    let store = createOptimisticHomeState(initial);

    const m1 = beginOptimisticMutation(store, { lightOn: true });
    store = m1.store;
    const m2 = beginOptimisticMutation(store, { acOn: true });
    store = m2.store;

    assert.equal(projectHomeState(store)?.lightOn, true);
    assert.equal(projectHomeState(store)?.acOn, true);
    assert.equal(projectHomeState(store)?.revision, 1);

    // m1 fails -> rolls back lightOn, keeps optimistic acOn
    store = rollbackOptimisticMutation(store, m1.id);
    assert.equal(projectHomeState(store)?.lightOn, false);
    assert.equal(projectHomeState(store)?.acOn, true);

    // m2 resolves with server revision 2
    const serverAfterM2 = makeHomeState({ lightOn: false, acOn: true, revision: 2 });
    store = resolveOptimisticMutation(store, m2.id, serverAfterM2);
    assert.deepEqual(projectHomeState(store), serverAfterM2);
    assert.equal(store.pending.length, 0);
  });

  it('preserves monotonic revision and converges on reconnect under deterministic-seed chaos', () => {
    let seed = 20261225 >>> 0;
    const nextRand = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    let serverState = makeHomeState({ revision: 1 });
    let store = createOptimisticHomeState(serverState);
    const inFlight: Array<{ id: number; patch: Record<string, unknown>; response: HomeState; fail: boolean }> = [];
    const seenConfirmedRevisions: number[] = [serverState.revision];

    for (let step = 0; step < 300; step++) {
      const roll = nextRand();
      if (roll < 0.4) {
        // User issues optimistic mutation
        const patch =
          nextRand() < 0.33
            ? { lightOn: nextRand() < 0.5 }
            : nextRand() < 0.5
              ? { acOn: nextRand() < 0.5 }
              : { blindState: nextRand() < 0.5 ? ('open' as const) : ('closed' as const) };
        const started = beginOptimisticMutation(store, patch);
        store = started.store;
        const fail = nextRand() < 0.35;
        if (!fail) {
          serverState = {
            ...serverState,
            ...patch,
            revision: serverState.revision + 1,
          };
        }
        inFlight.push({ id: started.id, patch, response: serverState, fail });
      } else if (roll < 0.7 && inFlight.length > 0) {
        // Resolve/fail an arbitrary in-flight request (out of order)
        const idx = Math.floor(nextRand() * inFlight.length);
        const [item] = inFlight.splice(idx, 1);
        assert.ok(item);
        store = item.fail
          ? rollbackOptimisticMutation(store, item.id)
          : resolveOptimisticMutation(store, item.id, item.response);
      } else if (roll < 0.9) {
        // Deliver a stale or current SSE frame
        const staleRev = Math.max(0, serverState.revision - Math.floor(nextRand() * 4));
        const frame = { ...serverState, revision: staleRev, lightOn: staleRev === serverState.revision ? serverState.lightOn : !serverState.lightOn };
        store = receiveServerState(store, frame);
      } else {
        // Simulate thermostat tick on server
        serverState = {
          ...serverState,
          roomTempC: Number((20 + nextRand() * 8).toFixed(1)),
          revision: serverState.revision + 1,
        };
        store = receiveServerState(store, serverState);
      }

      const confirmed = store.confirmed!;
      const prevMax = seenConfirmedRevisions[seenConfirmedRevisions.length - 1] ?? 0;
      assert.ok(
        confirmed.revision >= prevMax,
        `revision must never go backwards (${confirmed.revision} < ${prevMax})`,
      );
      seenConfirmedRevisions.push(confirmed.revision);
    }

    // Drain remaining in-flight mutations, then simulate SSE reconnect full snapshot
    while (inFlight.length > 0) {
      const item = inFlight.pop()!;
      store = item.fail
        ? rollbackOptimisticMutation(store, item.id)
        : resolveOptimisticMutation(store, item.id, item.response);
    }
    store = receiveServerState(store, serverState);

    assert.equal(store.pending.length, 0);
    assert.deepEqual(projectHomeState(store), serverState);
  });

  it('reconciles SSE reconnect snapshots and subsequent PATCH responses after a server restart resets revision to 0', () => {
    // Client is at pre-restart revision 5
    const preRestart = makeHomeState({ lightOn: true, roomTempC: 24, revision: 5 });
    let store = createOptimisticHomeState(preRestart);

    // Server restarts -> SSE reconnect delivers authoritative snapshot at revision 0
    const reconnectSnap = makeHomeState({ lightOn: true, roomTempC: 28, revision: 0 });
    store = reconcileServerSnapshot(store, reconnectSnap);
    assert.deepEqual(projectHomeState(store), reconnectSnap);

    // User toggles light off -> server responds with revision 1
    const started = beginOptimisticMutation(store, { lightOn: false }, 42);
    store = started.store;
    assert.equal(started.id, 42);
    assert.equal(projectHomeState(store)?.lightOn, false);

    const afterPatch = makeHomeState({ lightOn: false, roomTempC: 28, revision: 1 });
    store = resolveOptimisticMutation(store, started.id, afterPatch);
    assert.deepEqual(projectHomeState(store), afterPatch);
    assert.equal(store.pending.length, 0);

    // If a PATCH races ahead of SSE reconnect after server restart, allowRevisionReset accepts rev 1
    let racingStore = createOptimisticHomeState(preRestart);
    const racing = beginOptimisticMutation(racingStore, { lightOn: false }, 99);
    racingStore = resolveOptimisticMutation(racing.store, racing.id, afterPatch, {
      allowRevisionReset: true,
    });
    assert.deepEqual(projectHomeState(racingStore), afterPatch);
  });
});
