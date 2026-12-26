import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import {
  BEDROOM_AC_ID,
  BEDROOM_BLIND_ID,
  BEDROOM_LIGHT_ID,
  BEDROOM_ROOM_ID,
  LIVING_AC_ID,
  LIVING_ROOM_ID,
  type AcDevice,
  type BlindDevice,
  type HomeState,
} from '@smart-home/shared';
import { createApp, SESSION_COOKIE_NAME } from './app.js';

function createTempDbPath(prefix: string): { dir: string; dbPath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return { dir, dbPath: path.join(dir, 'test.db') };
}

async function startTestServer(options: Parameters<typeof createApp>[0] = {}) {
  const instance = createApp({ startSimulation: false, ...options });
  const server = await new Promise<ReturnType<typeof instance.app.listen>>(
    (resolve) => {
      const s = instance.app.listen(0, '127.0.0.1', () => resolve(s));
    },
  );
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const close = async () => {
    instance.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return { instance, baseUrl, close };
}

describe('Audit regression suite — energy, hysteresis, persistence, bounds & HTTP contract', () => {
  it('H-01 & L-10: accrues tick energy from pre-rule devices and splits midnight rollover', async () => {
    const { dir, dbPath } = createTempDbPath('sh-energy-');
    const srv = await startTestServer({ dbPath });
    try {
      // Enable Auto-Cool and set speed to 60x; both ACs start OFF at 28C
      await fetch(`${srv.baseUrl}/api/rules/auto-cool`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      });
      await fetch(`${srv.baseUrl}/api/sim`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ speed: 60 }),
      });

      // Tick 1: ACs were OFF for the entire elapsed hour; Auto-Cool turns them ON at end of tick
      const t1 = srv.instance.tick();
      assert.equal(t1.state.energy.dailyKwh, 0, 'Must not bill pre-activation interval');
      assert.equal(t1.state.energy.totalWatts, 2400, 'Live watts reflect post-rule active ACs');

      // Tick 2: ACs ran for the full simulated hour -> 1.2 kWh per room = 2.4 kWh total
      const t2 = srv.instance.tick();
      assert.equal(t2.state.energy.roomDailyKwh[BEDROOM_ROOM_ID], 1.2);
      assert.equal(t2.state.energy.roomDailyKwh[LIVING_ROOM_ID], 1.2);
      assert.equal(t2.state.energy.dailyKwh, 2.4);

      // Turn off ACs, turn on Bedroom light at 50% (6W), advance across midnight (Day 1 -> Day 2)
      await fetch(`${srv.baseUrl}/api/rules/auto-cool`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      await fetch(`${srv.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: false }),
      });
      await fetch(`${srv.baseUrl}/api/devices/${LIVING_AC_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: false }),
      });
      const lightRes = await fetch(`${srv.baseUrl}/api/devices/${BEDROOM_LIGHT_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: true, brightness: 50 }),
      });
      const lightState = (await lightRes.json()) as HomeState;
      assert.equal(lightState.energy.totalWatts, 6);

      // Advance from 12:00 (720) to 24:00 (1440) -> 12 ticks of 60 min
      let state = lightState;
      for (let i = 0; i < 12; i++) {
        state = srv.instance.tick().state;
      }
      assert.equal(state.energy.dayIndex, 1);
      // At exact 24:00 (1440), 0 minutes have elapsed in Day 2
      assert.equal(state.energy.dailyKwh, 0);
    } finally {
      await srv.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('H-07 & manual override log: exercises hysteresis firing, override log/expiry, and rule-disable clearing', async () => {
    const { dir, dbPath } = createTempDbPath('sh-rules-');
    const srv = await startTestServer({ dbPath });
    try {
      // Enable Auto-Cool and tick -> Bedroom is 28C (>= 26.5C) so Auto-Cool turns AC ON and logs automation
      await fetch(`${srv.baseUrl}/api/rules/auto-cool`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      });
      const t1 = srv.instance.tick().state;
      const ac1 = t1.devices.find((d): d is AcDevice => d.id === BEDROOM_AC_ID)!;
      assert.equal(ac1.on, true);
      assert.ok(
        t1.activityLog.some((e) => e.source === 'automation' && e.ruleId === 'auto-cool'),
        'Auto-Cool must log an automation entry',
      );

      // Manual override: turn Bedroom AC OFF -> creates override AND appends to activityLog
      const logCountBefore = t1.activityLog.length;
      const overrideRes = await fetch(`${srv.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: false }),
      });
      const overrideState = (await overrideRes.json()) as HomeState;
      assert.ok(overrideState.overrides.some((o) => o.deviceId === BEDROOM_AC_ID));
      assert.equal(overrideState.activityLog.length, logCountBefore + 1);
      assert.match(overrideState.activityLog[0]!.summary, /Manual override/);

      // While override is active (1 min tick), Auto-Cool must not turn AC back ON
      const t2 = srv.instance.tick().state;
      assert.equal(
        t2.devices.find((d): d is AcDevice => d.id === BEDROOM_AC_ID)!.on,
        false,
      );

      // Advance 60m at 60x -> override expires and Auto-Cool resumes
      await fetch(`${srv.baseUrl}/api/sim`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ speed: 60 }),
      });
      const t3 = srv.instance.tick().state;
      assert.equal(
        t3.devices.find((d): d is AcDevice => d.id === BEDROOM_AC_ID)!.on,
        true,
      );

      // Create another override then disable rule -> override must be cleared
      await fetch(`${srv.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: false }),
      });
      const disableRes = await fetch(`${srv.baseUrl}/api/rules/auto-cool`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      const disabledState = (await disableRes.json()) as HomeState;
      assert.equal(
        disabledState.overrides.some((o) => o.ruleId === 'auto-cool'),
        false,
      );

      // Solar Blind Guard: open blind at midday heat -> rule closes it
      await fetch(`${srv.baseUrl}/api/devices/${BEDROOM_BLIND_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: 'open' }),
      });
      await fetch(`${srv.baseUrl}/api/rules/solar-blind-guard`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      });
      const t4 = srv.instance.tick().state;
      const blind4 = t4.devices.find((d): d is BlindDevice => d.id === BEDROOM_BLIND_ID)!;
      assert.equal(blind4.state, 'closed');
      assert.ok(
        t4.activityLog.some((e) => e.source === 'automation' && e.ruleId === 'solar-blind-guard'),
      );
    } finally {
      await srv.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('M-12: persists rules, overrides, activityLog, and energy across restarts', async () => {
    const { dir, dbPath } = createTempDbPath('sh-persist-v2-');
    const srv1 = await startTestServer({ dbPath });
    let saved: HomeState;
    try {
      await fetch(`${srv1.baseUrl}/api/rules/auto-cool`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      });
      await fetch(`${srv1.baseUrl}/api/devices/${BEDROOM_AC_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on: true }),
      });
      saved = srv1.instance.tick().state;
    } finally {
      await srv1.close();
    }

    const srv2 = await startTestServer({ dbPath });
    try {
      const restored = (await (await fetch(`${srv2.baseUrl}/api/home`)).json()) as HomeState;
      assert.deepEqual(restored.rules, saved.rules);
      assert.deepEqual(restored.overrides, saved.overrides);
      assert.deepEqual(restored.activityLog, saved.activityLog);
      assert.deepEqual(restored.energy, saved.energy);
    } finally {
      await srv2.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('L-06, L-07, M-08, L-03, L-13, M-09 & M-10: validates HTTP errors, headers, health, corrupt rows & idempotent close', async () => {
    const { dir, dbPath } = createTempDbPath('sh-http-');
    const srv = await startTestServer({ dbPath });
    try {
      // L-06: rejected PATCH for fresh session must not persist a session row
      const freshSid = 'fresh_invalid_session_1234';
      const badRes = await fetch(`${srv.baseUrl}/api/devices/${BEDROOM_LIGHT_ID}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${freshSid}`,
        },
        body: JSON.stringify({ brightness: 999 }),
      });
      assert.equal(badRes.status, 400);
      assert.equal(srv.instance.store.hasSessionInDb(freshSid), false);

      // L-07: duplicate/empty roomId returns 400
      const dupHist = await fetch(`${srv.baseUrl}/api/history?roomId=bedroom&roomId=living-room`);
      assert.equal(dupHist.status, 400);
      const emptyHist = await fetch(`${srv.baseUrl}/api/history?roomId=`);
      assert.equal(emptyHist.status, 400);

      // M-08 & L-03: >100KB payload returns JSON 413; security headers set & x-powered-by absent
      const bigBody = JSON.stringify({ on: true, pad: 'x'.repeat(120_000) });
      const bigRes = await fetch(`${srv.baseUrl}/api/devices/${BEDROOM_LIGHT_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: bigBody,
      });
      assert.equal(bigRes.status, 413);
      assert.match(bigRes.headers.get('content-type') ?? '', /application\/json/);
      assert.equal(bigRes.headers.get('x-powered-by'), null);
      assert.equal(bigRes.headers.get('x-content-type-options'), 'nosniff');

      // L-13: /api/health returns 200 while open
      const healthOk = await fetch(`${srv.baseUrl}/api/health`);
      assert.equal(healthOk.status, 200);

      // M-09: corrupt persisted session JSON resets safely instead of 500ing
      const corruptSid = 'corrupt_session_id_123456';
      const rawDb = new DatabaseSync(dbPath);
      rawDb
        .prepare(
          'INSERT INTO home_sessions (session_id, schema_version, state_json, last_seen_at) VALUES (?, ?, ?, ?)',
        )
        .run(corruptSid, 2, '{not-valid-json', Date.now());
      rawDb.close();

      const recoveredRes = await fetch(`${srv.baseUrl}/api/home`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${corruptSid}` },
      });
      assert.equal(recoveredRes.status, 200);
      const recovered = (await recoveredRes.json()) as HomeState;
      assert.equal(recovered.rooms.length, 2);

      // M-10: double close is idempotent
      srv.instance.store.close();
      srv.instance.store.close();
      const healthDown = await fetch(`${srv.baseUrl}/api/health`);
      assert.equal(healthDown.status, 503);
    } finally {
      await srv.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('protects active SSE sessions from maxSessions eviction when new sessions arrive', async () => {
    const { dir, dbPath } = createTempDbPath('sh-evict-sse-');
    const srv = await startTestServer({ dbPath, maxSessions: 3 });
    const ac = new AbortController();
    try {
      const sseSid = 'active_sse_session_12345';
      // Connect SSE for sseSid and mutate its light so we can detect eviction/reset
      const sseRes = await fetch(`${srv.baseUrl}/api/events`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${sseSid}` },
        signal: ac.signal,
      });
      assert.equal(sseRes.status, 200);
      await fetch(`${srv.baseUrl}/api/devices/${BEDROOM_LIGHT_ID}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `${SESSION_COOKIE_NAME}=${sseSid}`,
        },
        body: JSON.stringify({ on: true, brightness: 42 }),
      });

      // Create enough other idle sessions to trigger maxSessions eviction
      for (let i = 0; i < 4; i++) {
        const idleSid = `idle_session_evict_${i}_12345`;
        const res = await fetch(`${srv.baseUrl}/api/home`, {
          headers: { Cookie: `${SESSION_COOKIE_NAME}=${idleSid}` },
        });
        assert.equal(res.status, 200);
      }

      // Active SSE session must still exist in DB with its mutated state intact
      assert.equal(srv.instance.store.hasSessionInDb(sseSid), true);
      const afterRes = await fetch(`${srv.baseUrl}/api/home`, {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${sseSid}` },
      });
      const afterState = (await afterRes.json()) as HomeState;
      const light = afterState.devices.find((d) => d.id === BEDROOM_LIGHT_ID);
      assert.ok(light && light.type === 'light_dimmable');
      assert.equal(light.on, true);
      assert.equal(light.brightness, 42);
    } finally {
      ac.abort();
      await srv.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
