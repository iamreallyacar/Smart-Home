import { createApp } from './app.js';

const PORT = Number(process.env.PORT ?? 3001);
const instance = createApp();

const server = instance.app.listen(PORT, () => {
  console.log(`[server] listening on http://localhost:${PORT}`);
});

const shutdown = () => {
  instance.close();
  server.close(() => {
    process.exit(0);
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
