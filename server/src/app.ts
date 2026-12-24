import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { HomeState } from '@smart-home/shared';
import {
  DEFAULT_TEMP_STEP_C,
  HomeStateStore,
  validatePatchRequest,
} from './store.js';

export interface CreateAppOptions {
  dbPath?: string;
  tickIntervalMs?: number;
  keepAliveIntervalMs?: number;
  tempStepC?: number;
  startSimulation?: boolean;
}

export interface ServerInstance {
  app: express.Express;
  store: HomeStateStore;
  broadcast: (state: HomeState) => void;
  tick: () => { changed: boolean; state: HomeState };
  close: () => void;
}

export const DEFAULT_DB_PATH = path.resolve(
  process.cwd(),
  'data',
  'smart-home.db',
);

export function createApp(options: CreateAppOptions = {}): ServerInstance {
  const dbPath = options.dbPath ?? process.env.DB_PATH ?? DEFAULT_DB_PATH;
  const tickIntervalMs = options.tickIntervalMs ?? 2000;
  const keepAliveIntervalMs = options.keepAliveIntervalMs ?? 25000;
  const tempStepC = options.tempStepC ?? DEFAULT_TEMP_STEP_C;
  const startSimulation = options.startSimulation ?? true;

  const store = new HomeStateStore(dbPath, { tempStepC });
  const sseClients = new Set<Response>();

  const writeSse = (client: Response, payload: string) => {
    if (client.writableEnded || client.destroyed) {
      sseClients.delete(client);
      return;
    }
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  };

  const broadcast = (state: HomeState) => {
    const payload = `data: ${JSON.stringify(state)}\n\n`;
    for (const client of sseClients) {
      writeSse(client, payload);
    }
  };

  const tick = () => {
    const result = store.tickTemperature();
    if (result.changed) {
      broadcast(result.state);
    }
    return result;
  };

  const app = express();
  app.use(express.json());

  // Reject cross-origin state-changing requests (same-origin Vite proxy or localhost only)
  const isAllowedOrigin = (origin: string): boolean => {
    try {
      const parsed = new URL(origin);
      return (
        parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname === '[::1]'
      );
    } catch {
      return false;
    }
  };

  // Handle malformed JSON payloads with 400 Bad Request
  app.use(
    (
      err: unknown,
      _req: Request,
      res: Response,
      next: NextFunction,
    ) => {
      if (
        err instanceof SyntaxError &&
        'status' in err &&
        (err as { status?: number }).status === 400
      ) {
        res.status(400).json({ error: 'Invalid JSON payload.' });
        return;
      }
      next(err);
    },
  );

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/state', (_req, res) => {
    res.json(store.getState());
  });

  app.patch('/api/state', (req, res) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && !isAllowedOrigin(origin)) {
      res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
      return;
    }

    const validation = validatePatchRequest(req.body);
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const updated = store.applyPatch(validation.patch);
    broadcast(updated);
    res.json(updated);
  });

  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    sseClients.add(res);
    writeSse(res, `data: ${JSON.stringify(store.getState())}\n\n`);

    const removeClient = () => {
      sseClients.delete(res);
    };
    req.on('close', removeClient);
    res.on('error', removeClient);
  });

  let simTimer: NodeJS.Timeout | undefined;
  let keepAliveTimer: NodeJS.Timeout | undefined;

  if (startSimulation) {
    simTimer = setInterval(tick, tickIntervalMs);
    keepAliveTimer = setInterval(() => {
      for (const client of sseClients) {
        writeSse(client, ': keep-alive\n\n');
      }
    }, keepAliveIntervalMs);
  }

  const close = () => {
    if (simTimer) clearInterval(simTimer);
    if (keepAliveTimer) clearInterval(keepAliveTimer);
    for (const client of sseClients) {
      client.end();
    }
    sseClients.clear();
    store.close();
  };

  return { app, store, broadcast, tick, close };
}
