import { createApp } from './app.js';

const rawPort = process.env.PORT ?? '3001';
const PORT = Number(rawPort);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`[server] Invalid PORT: "${rawPort}". Must be an integer between 1 and 65535.`);
  process.exit(1);
}
const HOST = process.env.HOST ?? '127.0.0.1';
const instance = createApp();

let shuttingDown = false;
const shutdown = (exitCode = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  const forceExitTimer = setTimeout(() => {
    try {
      instance.close();
    } catch {
      // ignore close errors on forced exit
    }
    process.exit(exitCode);
  }, 5000);
  forceExitTimer.unref();

  // End open SSE streams and stop timers first so server.close() drains promptly
  instance.closeStreams();

  server.close(() => {
    clearTimeout(forceExitTimer);
    try {
      instance.close();
    } catch (err) {
      console.error('[server] Error closing store:', err instanceof Error ? err.message : err);
    }
    process.exit(exitCode);
  });
};

const server = instance.app.listen(PORT, HOST, (err?: Error) => {
  if (err) {
    console.error(`[server] Failed to bind http://${HOST}:${PORT}: ${err.message}`);
    instance.close();
    process.exit(1);
  }
  const addr = server.address();
  const boundPort = typeof addr === 'object' && addr ? addr.port : PORT;
  console.log(`[server] listening on http://${HOST}:${boundPort}`);
});

server.on('error', (err: Error) => {
  console.error(`[server] Server error on http://${HOST}:${PORT}: ${err.message}`);
  instance.close();
  process.exit(1);
});

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
