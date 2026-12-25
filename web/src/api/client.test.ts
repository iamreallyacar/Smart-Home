import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BEDROOM_AC_ID,
  BEDROOM_BLIND_ID,
  BEDROOM_LIGHT_ID,
  BEDROOM_ROOM_ID,
  DEFAULT_SIM_START_MINUTES,
  HOME_SCHEMA_VERSION,
  computeOutdoorTempC,
  createDefaultRules,
  createInitialEnergyState,
  type AcDevice,
  type BlindDevice,
  type DimmableLightDevice,
  type HomeState,
  type TelemetrySample,
} from '@smart-home/shared';
import {
  appendTelemetrySample,
  beginOptimisticMutation,
  createOptimisticHomeState,
  fetchHistory,
  fetchHomeState,
  mergeHomeState,
  patchDeviceState,
  patchSimState,
  projectHomeState,
  receiveServerState,
  reconcileServerSnapshot,
  resolveOptimisticMutation,
  rollbackOptimisticMutation,
  subscribeHomeState,
} from './client';

function makeHomeState(overrides?: {
  lightOn?: boolean;
  lightBrightness?: number;
  acOn?: boolean;
  acTargetTempC?: number;
  blindState?: 'open' | 'closed';
  roomTempC?: number;
  revision?: number;
  updatedAt?: string;
}): HomeState {
  const rooms = [
    {
      id: BEDROOM_ROOM_ID,
      name: 'Bedroom',
      roomTempC: overrides?.roomTempC ?? 28,
    },
  ];
  const devices: HomeState['devices'] = [
    {
      id: BEDROOM_LIGHT_ID,
      roomId: BEDROOM_ROOM_ID,
      type: 'light_dimmable',
      label: 'Room Light',
      on: overrides?.lightOn ?? false,
      brightness: overrides?.lightBrightness ?? 100,
    },
    {
      id: BEDROOM_AC_ID,
      roomId: BEDROOM_ROOM_ID,
      type: 'ac',
      label: 'Air Conditioner',
      on: overrides?.acOn ?? false,
      targetTempC: overrides?.acTargetTempC ?? 24,
    },
    {
      id: BEDROOM_BLIND_ID,
      roomId: BEDROOM_ROOM_ID,
      type: 'blind',
      label: 'Window Blind',
      state: overrides?.blindState ?? 'closed',
    },
  ];
  return {
    schemaVersion: HOME_SCHEMA_VERSION,
    rooms,
    devices,
    sim: {
      simTimeMin: DEFAULT_SIM_START_MINUTES,
      speed: 1,
      outdoorTempC: computeOutdoorTempC(DEFAULT_SIM_START_MINUTES),
    },
    rules: createDefaultRules(),
    overrides: [],
    activityLog: [],
    energy: createInitialEnergyState(rooms, devices, DEFAULT_SIM_START_MINUTES),
    revision: overrides?.revision ?? 0,
    updatedAt: overrides?.updatedAt ?? '2026-12-24T00:00:00.000Z',
  };
}

function getLight(state: HomeState): DimmableLightDevice {
  return state.devices.find((d) => d.id === BEDROOM_LIGHT_ID) as DimmableLightDevice;
}

function getAc(state: HomeState): AcDevice {
  return state.devices.find((d) => d.id === BEDROOM_AC_ID) as AcDevice;
}

function getBlind(state: HomeState): BlindDevice {
  return state.devices.find((d) => d.id === BEDROOM_BLIND_ID) as BlindDevice;
}

describe('web/src/api/client — V2 state ordering and HTTP/SSE transport', () => {
  it('ignores stale HTTP snapshots with lower revision than current state', () => {
    const newer = makeHomeState({ lightOn: true, revision: 5 });
    const stale = makeHomeState({ lightOn: false, revision: 2 });
    const next = makeHomeState({ lightOn: false, revision: 6 });

    assert.deepEqual(mergeHomeState(null, stale), stale);
    assert.deepEqual(mergeHomeState(newer, stale), newer);
    assert.deepEqual(mergeHomeState(newer, newer), newer);
    assert.deepEqual(mergeHomeState(newer, next), next);
  });

  it('fetches /api/home and patches /api/devices/:id with JSON error messages', async () => {
    const originalFetch = globalThis.fetch;
    try {
      const expected = makeHomeState({ lightOn: true, lightBrightness: 65, revision: 1 });
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        if (input === '/api/home' && (!init || !init.method)) {
          return new Response(JSON.stringify(expected), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (input === `/api/devices/${BEDROOM_LIGHT_ID}` && init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          if (body.brightness === 150) {
            return new Response(
              JSON.stringify({ error: '"brightness" must be between 0 and 100.' }),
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

      const patched = await patchDeviceState(BEDROOM_LIGHT_ID, {
        on: true,
        brightness: 65,
      });
      assert.deepEqual(patched, expected);

      await assert.rejects(
        () => patchDeviceState(BEDROOM_LIGHT_ID, { brightness: 150 }),
        /"brightness" must be between 0 and 100\./,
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

  it('applies optimistic device mutations immediately and rolls back only the failed mutation', () => {
    const initial = makeHomeState({ lightOn: false, lightBrightness: 100, acOn: false, revision: 1 });
    let store = createOptimisticHomeState(initial);

    const m1 = beginOptimisticMutation(store, BEDROOM_LIGHT_ID, {
      on: true,
      brightness: 40,
    });
    store = m1.store;
    const m2 = beginOptimisticMutation(store, BEDROOM_AC_ID, { on: true });
    store = m2.store;

    const mid = projectHomeState(store)!;
    assert.equal(getLight(mid).on, true);
    assert.equal(getLight(mid).brightness, 40);
    assert.equal(getAc(mid).on, true);
    assert.equal(mid.revision, 1);

    // m1 fails -> rolls back light, keeps optimistic acOn
    store = rollbackOptimisticMutation(store, m1.id);
    const afterRollback = projectHomeState(store)!;
    assert.equal(getLight(afterRollback).on, false);
    assert.equal(getLight(afterRollback).brightness, 100);
    assert.equal(getAc(afterRollback).on, true);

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
    const inFlight: Array<{ id: number; response: HomeState; fail: boolean }> = [];
    const seenConfirmedRevisions: number[] = [serverState.revision];

    for (let step = 0; step < 300; step++) {
      const roll = nextRand();
      if (roll < 0.4) {
        const pick = nextRand();
        let deviceId: string;
        let patch: Record<string, unknown>;
        if (pick < 0.33) {
          deviceId = BEDROOM_LIGHT_ID;
          patch = { on: nextRand() < 0.5, brightness: Math.floor(nextRand() * 101) };
        } else if (pick < 0.66) {
          deviceId = BEDROOM_AC_ID;
          patch = { on: nextRand() < 0.5 };
        } else {
          deviceId = BEDROOM_BLIND_ID;
          patch = { state: nextRand() < 0.5 ? 'open' : 'closed' };
        }

        const started = beginOptimisticMutation(store, deviceId, patch);
        store = started.store;
        const fail = nextRand() < 0.35;
        if (!fail) {
          serverState = {
            ...serverState,
            devices: serverState.devices.map((d) =>
              d.id === deviceId ? ({ ...d, ...patch } as typeof d) : d,
            ),
            revision: serverState.revision + 1,
          };
        }
        inFlight.push({ id: started.id, response: serverState, fail });
      } else if (roll < 0.7 && inFlight.length > 0) {
        const idx = Math.floor(nextRand() * inFlight.length);
        const [item] = inFlight.splice(idx, 1);
        assert.ok(item);
        store = item.fail
          ? rollbackOptimisticMutation(store, item.id)
          : resolveOptimisticMutation(store, item.id, item.response);
      } else if (roll < 0.9) {
        const staleRev = Math.max(0, serverState.revision - Math.floor(nextRand() * 4));
        const frame = { ...serverState, revision: staleRev };
        store = receiveServerState(store, frame);
      } else {
        serverState = {
          ...serverState,
          rooms: serverState.rooms.map((r) => ({
            ...r,
            roomTempC: Number((20 + nextRand() * 8).toFixed(1)),
          })),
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

    while (inFlight.length > 0) {
      const item = inFlight.pop()!;
      store = item.fail
        ? rollbackOptimisticMutation(store, item.id)
        : resolveOptimisticMutation(store, item.id, item.response);
    }
    store = receiveServerState(store, serverState);

    assert.equal(store.pending.length, 0);
    const finalProjected = projectHomeState(store)!;
    assert.deepEqual(getLight(finalProjected), getLight(serverState));
    assert.deepEqual(getAc(finalProjected), getAc(serverState));
    assert.deepEqual(getBlind(finalProjected), getBlind(serverState));
    assert.deepEqual(finalProjected, serverState);
  });

  it('reconciles SSE reconnect snapshots and subsequent PATCH responses after a server restart resets revision to 0', () => {
    const preRestart = makeHomeState({ lightOn: true, roomTempC: 24, revision: 5 });
    let store = createOptimisticHomeState(preRestart);

    const reconnectSnap = makeHomeState({ lightOn: true, roomTempC: 28, revision: 0 });
    store = reconcileServerSnapshot(store, reconnectSnap);
    assert.deepEqual(projectHomeState(store), reconnectSnap);

    const started = beginOptimisticMutation(store, BEDROOM_LIGHT_ID, { on: false }, 42);
    store = started.store;
    assert.equal(started.id, 42);
    assert.equal(getLight(projectHomeState(store)!).on, false);

    const afterPatch = makeHomeState({ lightOn: false, roomTempC: 28, revision: 1 });
    store = resolveOptimisticMutation(store, started.id, afterPatch);
    assert.deepEqual(projectHomeState(store), afterPatch);
    assert.equal(store.pending.length, 0);

    let racingStore = createOptimisticHomeState(preRestart);
    const racing = beginOptimisticMutation(racingStore, BEDROOM_LIGHT_ID, { on: false }, 99);
    racingStore = resolveOptimisticMutation(racing.store, racing.id, afterPatch, {
      allowRevisionReset: true,
    });
    assert.deepEqual(projectHomeState(racingStore), afterPatch);
  });

  it('appends bounded telemetry samples monotonically and calls /api/history and /api/sim', async () => {
    const base: TelemetrySample[] = [];
    const s1: TelemetrySample = { roomId: BEDROOM_ROOM_ID, simTimestamp: 600, roomTempC: 28, outdoorTempC: 26.3 };
    const s2: TelemetrySample = { roomId: BEDROOM_ROOM_ID, simTimestamp: 601, roomTempC: 27.8, outdoorTempC: 26.4 };
    const s3: TelemetrySample = { roomId: BEDROOM_ROOM_ID, simTimestamp: 602, roomTempC: 27.5, outdoorTempC: 26.4 };
    const s4: TelemetrySample = { roomId: BEDROOM_ROOM_ID, simTimestamp: 603, roomTempC: 27.2, outdoorTempC: 26.5 };

    let list = appendTelemetrySample(base, s1, 3);
    list = appendTelemetrySample(list, s1, 3); // exact duplicate -> unchanged ref
    list = appendTelemetrySample(list, s2, 3);
    // out-of-order older sample ignored
    assert.deepEqual(
      appendTelemetrySample(list, { ...s1, simTimestamp: 599 }, 3),
      list,
    );
    list = appendTelemetrySample(list, s3, 3);
    list = appendTelemetrySample(list, s4, 3); // caps to 3
    assert.deepEqual(list, [s2, s3, s4]);

    const originalFetch = globalThis.fetch;
    try {
      const expected = makeHomeState({ revision: 2 });
      expected.sim.speed = 60;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        if (input === `/api/history?roomId=${BEDROOM_ROOM_ID}` && (!init || !init.method)) {
          return new Response(
            JSON.stringify({ roomId: BEDROOM_ROOM_ID, samples: list }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (input === '/api/sim' && init?.method === 'PATCH') {
          return new Response(JSON.stringify(expected), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('Not Found', { status: 404 });
      }) as typeof fetch;

      const hist = await fetchHistory(BEDROOM_ROOM_ID);
      assert.deepEqual(hist.samples, list);

      const simUpdated = await patchSimState({ speed: 60 });
      assert.equal(simUpdated.sim.speed, 60);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
