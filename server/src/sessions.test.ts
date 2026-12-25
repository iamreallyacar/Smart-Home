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
  DEFAULT_AMBIENT_TEMP_C,
  type AcDevice,
  type BlindDevice,
  type DimmableLightDevice,
  type HomeState,
} from '@smart-home/shared';
import { createApp, SESSION_COOKIE_NAME } from './app.js';
import { DEFAULT_SESSION_ID } from './store.js';

function makeTempDir(prefix = 'smart-home-s4-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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

function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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
  return { instance, baseUrl, port, stop };
}

function extractCookieValue(setCookie: string | null, name: string): string | undefined {
  if (!setCookie) return undefined;
  const prefix = `${name}=`;
  const part = setCookie
    .split(';')
    .map((p) => p.trim())
    .find((p) => p.startsWith(prefix));
  return part ? decodeURIComponent(part.slice(prefix.length)) : undefined;
}

interface SseReader {
  next: (timeoutMs?: number) => Promise<HomeState>;
  close: () => Promise<void>;
}

async function openSseReader(baseUrl: string, cookie?: string): Promise<SseReader> {
  const controller = new AbortController();
  const headers: Record<string, string> = {};
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${baseUrl}/api/events`, {
    headers,
    signal: controller.signal,
  });
  assert.equal(res.status, 200);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const next = async (timeoutMs = 2000): Promise<HomeState> => {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const sep = buffer.indexOf('\n\n');
      if (sep !== -1) {
        const frame = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const dataLine = frame.split('\n').find((l) => l.startsWith('data: '));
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

describe('V2 Slice 7 — Isolated Visitor Sessions, Migrations & Production Serving', () => {
  it('migrates a legacy v1 single-row SQLite DB cleanly into home_sessions', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'legacy-v1.db');
    try {
      const legacyDb = new DatabaseSync(dbPath);
      legacyDb.exec(`
        CREATE TABLE appliance_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          light_on INTEGER NOT NULL,
          ac_on INTEGER NOT NULL,
          ac_target_temp_c REAL NOT NULL,
          blind_state TEXT NOT NULL CHECK (blind_state IN ('open', 'closed'))
        );
        INSERT INTO appliance_state (id, light_on, ac_on, ac_target_temp_c, blind_state)
        VALUES (1, 1, 1, 19.5, 'open');
      `);
      legacyDb.close();

      const s = await startTestServer({ dbPath, startSimulation: false });
      try {
        const res = await fetch(`${s.baseUrl}/api/home`);
        assert.equal(res.status, 200);
        const state = (await res.json()) as HomeState;
        assert.equal(getLight(state).on, true);
        assert.equal(getLight(state).brightness, 100);
        assert.equal(getAc(state).on, true);
        assert.equal(getAc(state).targetTempC, 19.5);
        assert.equal(getBlind(state).state, 'open');
        assert.equal(getBedroom(state).roomTempC, DEFAULT_AMBIENT_TEMP_C);
      } finally {
        await s.stop();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('migrates a legacy v1.5 multi-session SQLite DB cleanly into home_sessions', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'legacy-v15.db');
    const sid = 'migrated_session_alpha_01';
    try {
      const legacyDb = new DatabaseSync(dbPath);
      const now = Date.now();
      legacyDb.exec(`
        CREATE TABLE appliance_state (
          session_id TEXT PRIMARY KEY,
          light_on INTEGER NOT NULL,
          ac_on INTEGER NOT NULL,
          ac_target_temp_c REAL NOT NULL,
          blind_state TEXT NOT NULL CHECK (blind_state IN ('open', 'closed')),
          last_seen_at INTEGER NOT NULL
        );
        INSERT INTO appliance_state (session_id, light_on, ac_on, ac_target_temp_c, blind_state, last_seen_at)
        VALUES ('default', 0, 1, 22.0, 'closed', ${now}),
               ('${sid}', 1, 0, 25.5, 'open', ${now});
      `);
      legacyDb.close();

      const s = await startTestServer({ dbPath, startSimulation: false });
      try {
        const defState = (await (await fetch(`${s.baseUrl}/api/home`)).json()) as HomeState;
        assert.equal(getLight(defState).on, false);
        assert.equal(getAc(defState).on, true);
        assert.equal(getAc(defState).targetTempC, 22);
        assert.equal(getBlind(defState).state, 'closed');

        const userState = (await (await fetch(`${s.baseUrl}/api/home`, {
          headers: { Cookie: `${SESSION_COOKIE_NAME}=${sid}` },
        })).json()) as HomeState;
        assert.equal(getLight(userState).on, true);
        assert.equal(getAc(userState).on, false);
        assert.equal(getAc(userState).targetTempC, 25.5);
        assert.equal(getBlind(userState).state, 'open');
      } finally {
        await s.stop();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('serves built SPA routes, issues opaque HttpOnly SameSite=Lax cookies, and returns 404 for unknown API routes', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'spa.db');
    const staticDir = path.join(dir, 'dist');
    fs.mkdirSync(path.join(staticDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><title>Smart Home</title>');
    fs.writeFileSync(path.join(staticDir, 'assets', 'app.js'), 'console.log("ok");');

    const s = await startTestServer({
      dbPath,
      staticDir,
      startSimulation: false,
    });
    try {
      const rootRes = await fetch(`${s.baseUrl}/`);
      assert.equal(rootRes.status, 200);
      assert.match(await rootRes.text(), /<title>Smart Home<\/title>/);
      const setCookie = rootRes.headers.get('set-cookie');
      assert.ok(setCookie, 'expected Set-Cookie header on SPA root');
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /SameSite=Lax/i);
      assert.match(setCookie, /Path=\//i);
      assert.doesNotMatch(setCookie, /;\s*Secure/i);
      const sid = extractCookieValue(setCookie, SESSION_COOKIE_NAME);
      assert.ok(sid && sid.length >= 16, 'expected opaque session id');

      const httpsRes = await fetch(`${s.baseUrl}/panel`, {
        headers: { 'x-forwarded-proto': 'https' },
      });
      assert.equal(httpsRes.status, 200);
      const httpsCookie = httpsRes.headers.get('set-cookie');
      assert.ok(httpsCookie);
      assert.match(httpsCookie, /;\s*Secure/i);

      const sceneRes = await fetch(`${s.baseUrl}/scene`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${sid}` },
      });
      assert.equal(sceneRes.status, 200);
      assert.equal(sceneRes.headers.get('set-cookie'), null);

      const assetRes = await fetch(`${s.baseUrl}/assets/app.js`);
      assert.equal(assetRes.status, 200);

      const missingApi = await fetch(`${s.baseUrl}/api/does-not-exist`);
      assert.equal(missingApi.status, 404);
      assert.match(missingApi.headers.get('content-type') ?? '', /application\/json/);

      for (const badPath of ['/robots.txt', '/favicon.ico', '/wp-login.php']) {
        const res = await fetch(`${s.baseUrl}${badPath}`);
        assert.equal(res.status, 404, `expected 404 for ${badPath}`);
        assert.equal(res.headers.get('set-cookie'), null, `expected no cookie for ${badPath}`);
      }

      assert.equal(s.instance.store.hasSessionInDb(sid), true);
      const freshRes = await fetch(`${s.baseUrl}/`);
      const freshSid = extractCookieValue(freshRes.headers.get('set-cookie'), SESSION_COOKIE_NAME);
      assert.ok(freshSid);
      assert.equal(s.instance.store.hasSessionInDb(freshSid), false);
    } finally {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('isolates REST state, SSE fan-out, temperature ticks, and persistence across visitor sessions', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'iso.db');
    const sidA = 'visitor_session_alpha_0001';
    const sidB = 'visitor_session_bravo_0002';
    const cookieA = `${SESSION_COOKIE_NAME}=${sidA}`;
    const cookieB = `${SESSION_COOKIE_NAME}=${sidB}`;

    try {
      const s1 = await startTestServer({
        dbPath,
        startSimulation: false,
        tempStepC: 1,
        legacySimplePhysics: true,
      });
      try {
        const sseDefault = await openSseReader(s1.baseUrl);
        const sseA = await openSseReader(s1.baseUrl, cookieA);
        const sseB = await openSseReader(s1.baseUrl, cookieB);

        try {
          await sseDefault.next();
          await sseA.next();
          await sseB.next();

          // Mutate session A only
          await fetch(`${s1.baseUrl}/api/devices/${BEDROOM_LIGHT_ID}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Cookie: cookieA },
            body: JSON.stringify({ on: true, brightness: 55 }),
          });
          await sseA.next();
          const patchA = await fetch(`${s1.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Cookie: cookieA },
            body: JSON.stringify({ on: true, targetTempC: 20 }),
          });
          assert.equal(patchA.status, 200);
          const eventA = await sseA.next();
          assert.equal(getLight(eventA).on, true);
          assert.equal(getLight(eventA).brightness, 55);
          assert.equal(getAc(eventA).on, true);
          assert.equal(getAc(eventA).targetTempC, 20);

          // Session B and default remain untouched
          const stateB = (await (await fetch(`${s1.baseUrl}/api/home`, {
            headers: { Cookie: cookieB },
          })).json()) as HomeState;
          assert.equal(getLight(stateB).on, false);
          assert.equal(getAc(stateB).on, false);

          const stateDefault = (await (await fetch(`${s1.baseUrl}/api/home`)).json()) as HomeState;
          assert.equal(getLight(stateDefault).on, false);
          assert.equal(getAc(stateDefault).on, false);

          // Tick all sessions: only A should cool down and emit an SSE event
          s1.instance.tick();
          const tickA = await sseA.next();
          assert.equal(getBedroom(tickA).roomTempC, 27);

          // Mutate B and default independently
          const patchB = await fetch(`${s1.baseUrl}/api/devices/${BEDROOM_BLIND_ID}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Cookie: cookieB },
            body: JSON.stringify({ state: 'open' }),
          });
          assert.equal(patchB.status, 200);
          const eventB = await sseB.next();
          assert.equal(getBlind(eventB).state, 'open');
          assert.equal(getLight(eventB).on, false);
          assert.equal(getBedroom(eventB).roomTempC, DEFAULT_AMBIENT_TEMP_C);

          const patchDef = await fetch(`${s1.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ targetTempC: 22 }),
          });
          assert.equal(patchDef.status, 200);
          const eventDef = await sseDefault.next();
          assert.equal(getAc(eventDef).targetTempC, 22);
          assert.equal(getLight(eventDef).on, false);
          assert.equal(getBlind(eventDef).state, 'closed');
        } finally {
          await sseDefault.close();
          await sseA.close();
          await sseB.close();
        }
      } finally {
        await s1.stop();
      }

      const s2 = await startTestServer({ dbPath, startSimulation: false });
      try {
        const restoredDef = (await (await fetch(`${s2.baseUrl}/api/home`)).json()) as HomeState;
        const restoredA = (await (await fetch(`${s2.baseUrl}/api/home`, {
          headers: { Cookie: cookieA },
        })).json()) as HomeState;
        const restoredB = (await (await fetch(`${s2.baseUrl}/api/home`, {
          headers: { Cookie: cookieB },
        })).json()) as HomeState;

        assert.equal(getAc(restoredDef).targetTempC, 22);
        assert.equal(getLight(restoredDef).on, false);

        assert.equal(getLight(restoredA).on, true);
        assert.equal(getLight(restoredA).brightness, 55);
        assert.equal(getAc(restoredA).on, true);
        assert.equal(getAc(restoredA).targetTempC, 20);
        // Checkpointed on graceful shutdown so restart preserves roomTempC
        assert.equal(getBedroom(restoredA).roomTempC, 27);

        assert.equal(getBlind(restoredB).state, 'open');
        assert.equal(getLight(restoredB).on, false);
      } finally {
        await s2.stop();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('allows same-origin PATCH requests on deployed hosts and rejects cross-origin PATCH requests', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'origin.db');
    const s = await startTestServer({ dbPath, startSimulation: false });
    try {
      const sendPatchWithHeaders = (headers: Record<string, string>) =>
        new Promise<number>((resolve, reject) => {
          const body = JSON.stringify({ on: true });
          const req = http.request(
            {
              hostname: '127.0.0.1',
              port: s.port,
              path: `/api/devices/${BEDROOM_LIGHT_ID}`,
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                'Content-Length': String(Buffer.byteLength(body)),
                ...headers,
              },
            },
            (res) => {
              res.resume();
              res.on('end', () => resolve(res.statusCode ?? 0));
            },
          );
          req.on('error', reject);
          req.write(body);
          req.end();
        });

      assert.equal(
        await sendPatchWithHeaders({
          Host: 'demo.example.com',
          Origin: 'https://demo.example.com',
        }),
        200,
      );
      assert.equal(
        await sendPatchWithHeaders({
          Host: 'demo.example.com',
          Origin: 'https://evil.example.com',
        }),
        403,
      );
      assert.equal(
        await sendPatchWithHeaders({
          Host: 'demo.example.com',
          Origin: 'http://localhost:5173',
        }),
        200,
      );
      assert.equal(
        await sendPatchWithHeaders({
          Host: 'demo.example.com',
          'X-Forwarded-Proto': 'https',
          Origin: 'http://demo.example.com',
        }),
        403,
      );
      assert.equal(
        await sendPatchWithHeaders({
          Host: 'demo.example.com',
          'X-Forwarded-Proto': 'https',
          Origin: 'https://demo.example.com',
        }),
        200,
      );
    } finally {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prunes idle non-default sessions on TTL while protecting default and active SSE sessions', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'ttl.db');
    const ttlMs = 100;
    const idleSid = 'idle_visitor_session_0001';
    const liveSid = 'live_visitor_session_0002';

    const s = await startTestServer({
      dbPath,
      sessionTtlMs: ttlMs,
      startSimulation: false,
    });
    try {
      s.instance.store.updateDevice(BEDROOM_LIGHT_ID, { on: true }, idleSid);
      s.instance.store.updateDevice(BEDROOM_AC_ID, { on: true }, liveSid);
      assert.equal(s.instance.store.hasSessionInDb(idleSid), true);
      assert.equal(s.instance.store.hasSessionInDb(liveSid), true);

      const liveReader = await openSseReader(
        s.baseUrl,
        `${SESSION_COOKIE_NAME}=${liveSid}`,
      );
      try {
        await liveReader.next();

        const futureMs = Date.now() + ttlMs + 500;
        const pruned = s.instance.pruneIdleSessions(futureMs);
        assert.deepEqual(pruned, [idleSid]);

        assert.equal(s.instance.store.hasSessionInDb(DEFAULT_SESSION_ID), true);
        assert.equal(s.instance.store.hasSessionInDb(liveSid), true);
        assert.equal(s.instance.store.hasSessionInDb(idleSid), false);
      } finally {
        await liveReader.close();
      }

      await new Promise((r) => setTimeout(r, 30));
      assert.deepEqual(s.instance.pruneIdleSessions(Date.now()), []);
      assert.equal(s.instance.store.hasSessionInDb(liveSid), true);

      let prunedAfterClose: string[] = [];
      const deadline = Date.now() + 500;
      while (Date.now() < deadline) {
        prunedAfterClose = s.instance.pruneIdleSessions(Date.now() + ttlMs + 500);
        if (prunedAfterClose.length > 0) break;
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.deepEqual(prunedAfterClose, [liveSid]);
      assert.equal(s.instance.store.hasSessionInDb(liveSid), false);
      assert.equal(s.instance.store.hasSessionInDb(DEFAULT_SESSION_ID), true);
    } finally {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('preserves multi-session isolation, revision monotonicity, bounds, and TTL pruning under deterministic-seed chaos', async () => {
    const seeds = [20261225, 9001];
    const minPossibleTemp = Math.min(AC_MIN_TEMP_C, DEFAULT_AMBIENT_TEMP_C);
    const maxPossibleTemp = Math.max(AC_MAX_TEMP_C, DEFAULT_AMBIENT_TEMP_C);

    for (const seed of seeds) {
      const rng = createRng(seed);
      const dir = makeTempDir('smart-home-s4-chaos-');
      const dbPath = path.join(dir, 'chaos.db');
      const sessionIds = [
        'chaos_session_one_000001',
        'chaos_session_two_000002',
        'chaos_session_three_0003',
        'chaos_session_four_00004',
      ];
      const expected = new Map<
        string,
        {
          lightOn: boolean;
          brightness: number;
          acOn: boolean;
          targetTempC: number;
          blindState: 'open' | 'closed';
        }
      >();
      for (const sid of sessionIds) {
        expected.set(sid, {
          lightOn: false,
          brightness: 100,
          acOn: false,
          targetTempC: 24,
          blindState: 'closed',
        });
      }
      const lastRevision = new Map<string, number>();

      const s = await startTestServer({
        dbPath,
        sessionTtlMs: 200,
        startSimulation: false,
        tempStepC: 0.5,
        legacySimplePhysics: true,
      });

      const sseReaders = new Map<string, SseReader>();
      try {
        for (const sid of sessionIds.slice(0, 2)) {
          const reader = await openSseReader(s.baseUrl, `${SESSION_COOKIE_NAME}=${sid}`);
          const init = await reader.next();
          lastRevision.set(sid, init.revision);
          sseReaders.set(sid, reader);
        }

        const rounds = 25;
        for (let round = 0; round < rounds; round++) {
          const ops: Promise<void>[] = [];
          const perSessionEvents = new Map<string, number>();

          for (const sid of sessionIds) {
            perSessionEvents.set(sid, 0);
            if (rng() < 0.2) {
              ops.push(
                fetch(`${s.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
                  method: 'PATCH',
                  headers: {
                    'Content-Type': 'application/json',
                    Cookie: `${SESSION_COOKIE_NAME}=${sid}`,
                  },
                  body: JSON.stringify({ targetTempC: 42 }),
                }).then((res) => {
                  assert.equal(res.status, 400);
                }),
              );
              continue;
            }

            const exp = expected.get(sid)!;
            const pick = rng();
            let deviceId: string;
            let body: Record<string, unknown>;
            if (pick < 0.34) {
              deviceId = BEDROOM_LIGHT_ID;
              const on = rng() < 0.5;
              const brightness = Math.floor(rng() * 101);
              body = { on, brightness };
              exp.lightOn = on;
              exp.brightness = brightness;
            } else if (pick < 0.67) {
              deviceId = BEDROOM_AC_ID;
              const on = rng() < 0.5;
              const halfSteps = Math.floor(rng() * ((AC_MAX_TEMP_C - AC_MIN_TEMP_C) * 2 + 1));
              const targetTempC = AC_MIN_TEMP_C + halfSteps * 0.5;
              body = { on, targetTempC };
              exp.acOn = on;
              exp.targetTempC = targetTempC;
            } else {
              deviceId = BEDROOM_BLIND_ID;
              const state = rng() < 0.5 ? ('open' as const) : ('closed' as const);
              body = { state };
              exp.blindState = state;
            }

            perSessionEvents.set(sid, 1);
            ops.push(
              fetch(`${s.baseUrl}/api/devices/${deviceId}`, {
                method: 'PATCH',
                headers: {
                  'Content-Type': 'application/json',
                  Cookie: `${SESSION_COOKIE_NAME}=${sid}`,
                },
                body: JSON.stringify(body),
              }).then(async (res) => {
                assert.equal(res.status, 200);
                const state = (await res.json()) as HomeState;
                const temp = getBedroom(state).roomTempC;
                assert.ok(temp >= minPossibleTemp && temp <= maxPossibleTemp);
              }),
            );
          }

          await Promise.all(ops);

          for (const sid of sessionIds) {
            const before = s.instance.store.getState(sid);
            const beforeAc = getAc(before);
            const beforeTemp = getBedroom(before).roomTempC;
            const target = beforeAc.on ? beforeAc.targetTempC : DEFAULT_AMBIENT_TEMP_C;
            const res = s.instance.tick(sid);
            const afterTemp = getBedroom(res.state).roomTempC;
            assert.ok(afterTemp >= minPossibleTemp && afterTemp <= maxPossibleTemp);
            if (beforeTemp < target) {
              assert.ok(afterTemp >= beforeTemp && afterTemp <= target);
            } else if (beforeTemp > target) {
              assert.ok(afterTemp <= beforeTemp && afterTemp >= target);
            } else {
              assert.equal(afterTemp, target);
            }
            if (res.changed) {
              perSessionEvents.set(sid, (perSessionEvents.get(sid) ?? 0) + 1);
            }
          }

          for (const [sid, reader] of sseReaders.entries()) {
            const count = perSessionEvents.get(sid) ?? 0;
            for (let i = 0; i < count; i++) {
              const evt = await reader.next();
              const prevRev = lastRevision.get(sid) ?? -1;
              assert.ok(
                evt.revision > prevRev,
                `seed ${seed} round ${round} ${sid}: expected revision ${evt.revision} > ${prevRev}`,
              );
              lastRevision.set(sid, evt.revision);
            }
          }
        }

        for (const sid of sessionIds) {
          const actual = (await (await fetch(`${s.baseUrl}/api/home`, {
            headers: { Cookie: `${SESSION_COOKIE_NAME}=${sid}` },
          })).json()) as HomeState;
          const exp = expected.get(sid)!;
          assert.equal(getLight(actual).on, exp.lightOn);
          assert.equal(getLight(actual).brightness, exp.brightness);
          assert.equal(getAc(actual).on, exp.acOn);
          assert.equal(getAc(actual).targetTempC, exp.targetTempC);
          assert.equal(getBlind(actual).state, exp.blindState);
        }

        const pruned = s.instance.pruneIdleSessions(Date.now() + 10_000);
        assert.deepEqual(pruned.sort(), sessionIds.slice(2).sort());
        assert.equal(s.instance.store.hasSessionInDb(DEFAULT_SESSION_ID), true);
        for (const sid of sessionIds.slice(0, 2)) {
          assert.equal(s.instance.store.hasSessionInDb(sid), true);
        }
        for (const sid of sessionIds.slice(2)) {
          assert.equal(s.instance.store.hasSessionInDb(sid), false);
        }
      } finally {
        for (const reader of sseReaders.values()) {
          await reader.close();
        }
        await s.stop();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});
