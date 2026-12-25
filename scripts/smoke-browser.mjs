import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.SMOKE_PORT ?? '3411');
const BASE_URL = `http://127.0.0.1:${PORT}`;

async function waitForHealth(url, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/api/home`);
      if (res.ok) return;
    } catch {
      // Server not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for server at ${url}`);
}

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smart-home-smoke-'));
  const dbPath = path.join(tmpDir, 'smoke.db');

  const server = spawn('node', ['server/dist/index.js'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(PORT),
      DB_PATH: dbPath,
      STATIC_DIR: path.join(ROOT_DIR, 'web', 'dist'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let serverLogs = '';
  server.stdout.on('data', (chunk) => {
    serverLogs += chunk.toString();
  });
  server.stderr.on('data', (chunk) => {
    serverLogs += chunk.toString();
  });

  let browser;
  try {
    await waitForHealth(BASE_URL);

    browser = await chromium.launch({
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
      ],
    });

    // Visitor A on split view (/)
    const ctxA = await browser.newContext();
    const pageA = await ctxA.newPage();
    const errorsA = [];
    pageA.on('pageerror', (err) => errorsA.push(err.message));

    await pageA.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await pageA.getByRole('heading', { name: 'Smart Home Control Panel' }).waitFor();
    await pageA.getByRole('heading', { name: 'Bedroom Diorama' }).waitFor();
    await pageA.getByRole('button', { name: 'Turn Light On' }).waitFor();
    await pageA.getByText('Connected', { exact: true }).waitFor();

    const cookiesA = await ctxA.cookies(BASE_URL);
    const sidA = cookiesA.find((c) => c.name === 'smarthome_sid');
    assert.ok(sidA, 'Visitor A should receive smarthome_sid cookie');
    assert.equal(sidA.httpOnly, true, 'smarthome_sid cookie must be HttpOnly');

    // Toggle light on and verify persistence across reload
    const patchDone = pageA.waitForResponse(
      (res) => res.url().includes('/api/devices/bedroom-light') && res.request().method() === 'PATCH' && res.status() === 200,
    );
    await pageA.getByRole('button', { name: 'Turn Light On' }).click();
    await patchDone;
    await pageA.getByRole('button', { name: 'Turn Light Off' }).waitFor();
    await pageA.reload({ waitUntil: 'domcontentloaded' });
    await pageA.getByRole('button', { name: 'Turn Light Off' }).waitFor();

    // Standalone /panel and /scene routes for Visitor A
    await pageA.goto(`${BASE_URL}/panel`, { waitUntil: 'domcontentloaded' });
    await pageA.getByRole('button', { name: 'Turn Light Off' }).waitFor();

    await pageA.goto(`${BASE_URL}/scene`, { waitUntil: 'domcontentloaded' });
    await pageA.getByRole('heading', { name: 'Bedroom Diorama' }).waitFor();

    // Visitor B gets an isolated session with default lightOff state
    const ctxB = await browser.newContext();
    const pageB = await ctxB.newPage();
    const errorsB = [];
    pageB.on('pageerror', (err) => errorsB.push(err.message));

    await pageB.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await pageB.getByRole('button', { name: 'Turn Light On' }).waitFor();

    const cookiesB = await ctxB.cookies(BASE_URL);
    const sidB = cookiesB.find((c) => c.name === 'smarthome_sid');
    assert.ok(sidB, 'Visitor B should receive smarthome_sid cookie');
    assert.notEqual(sidA.value, sidB.value, 'Visitors must have distinct session IDs');

    assert.deepEqual(errorsA, [], `Unexpected page errors for Visitor A: ${errorsA.join('; ')}`);
    assert.deepEqual(errorsB, [], `Unexpected page errors for Visitor B: ${errorsB.join('; ')}`);

    console.log('smoke-browser: PASS (split view, reload persistence, /panel, /scene, session isolation)');
  } catch (err) {
    console.error('smoke-browser: FAIL');
    if (serverLogs) {
      console.error('--- Server logs ---\n' + serverLogs);
    }
    throw err;
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
    await new Promise((resolve) => {
      server.once('exit', resolve);
      setTimeout(resolve, 2000).unref();
    });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
