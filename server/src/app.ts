import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { BEDROOM_ROOM_ID, type HomeState } from '@smart-home/shared';
import {
  SESSION_COOKIE_NAME,
  generateSessionId,
  getValidSessionCookie,
  parsePositiveIntEnv,
  requireAllowedOrigin,
  resolveApiSessionId,
  setSessionCookie,
} from './httpHelpers.js';
import { SseHub } from './sseHub.js';
import {
  DEFAULT_SESSION_ID,
  DEFAULT_SESSION_TTL_MS,
  DEFAULT_TEMP_STEP_C,
  HomeStateStore,
} from './store.js';

export { SESSION_COOKIE_NAME, getValidSessionCookie, resolveApiSessionId };

export interface CreateAppOptions {
  dbPath?: string;
  tickIntervalMs?: number;
  keepAliveIntervalMs?: number;
  pruneIntervalMs?: number;
  checkpointIntervalMs?: number;
  sessionTtlMs?: number;
  tempStepC?: number;
  simMinutesPerTick?: number;
  maxTelemetrySamples?: number;
  maxSessions?: number;
  legacySimplePhysics?: boolean;
  startSimulation?: boolean;
  staticDir?: string;
}

export interface ServerInstance {
  app: express.Express;
  store: HomeStateStore;
  broadcast: (state: HomeState, sessionId?: string) => void;
  tick: (sessionId?: string) => { changed: boolean; state: HomeState };
  pruneIdleSessions: (nowMs?: number) => string[];
  closeStreams: () => void;
  close: () => void;
}

export const DEFAULT_DB_PATH = path.resolve(
  process.cwd(),
  'data',
  'smart-home.db',
);

export const DEFAULT_STATIC_DIR = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  'web',
  'dist',
);

export function createApp(options: CreateAppOptions = {}): ServerInstance {
  const rawDbPath = options.dbPath ?? process.env.DB_PATH ?? DEFAULT_DB_PATH;
  if (typeof rawDbPath !== 'string' || rawDbPath.trim().length === 0) {
    throw new Error('DB_PATH must be a non-empty file path or ":memory:".');
  }
  const dbPath = rawDbPath;
  const tickIntervalMs = options.tickIntervalMs ?? 1000;
  const keepAliveIntervalMs = options.keepAliveIntervalMs ?? 25000;
  const checkpointIntervalMs = options.checkpointIntervalMs ?? 15_000;
  const sessionTtlMs =
    options.sessionTtlMs ??
    parsePositiveIntEnv('SESSION_TTL_MS') ??
    DEFAULT_SESSION_TTL_MS;
  const pruneIntervalMs =
    options.pruneIntervalMs ?? Math.max(10, Math.min(sessionTtlMs, 60_000));
  const tempStepC = options.tempStepC ?? DEFAULT_TEMP_STEP_C;
  const startSimulation = options.startSimulation ?? true;
  const resolvedStaticDir =
    options.staticDir ??
    process.env.STATIC_DIR ??
    (process.env.NODE_ENV === 'production' ? DEFAULT_STATIC_DIR : undefined);

  const sseHub = new SseHub();
  const store = new HomeStateStore(dbPath, {
    tempStepC,
    sessionTtlMs,
    isSessionProtected: (sessionId) => sseHub.hasActiveClients(sessionId),
    ...(options.simMinutesPerTick !== undefined
      ? { simMinutesPerTick: options.simMinutesPerTick }
      : {}),
    ...(options.maxTelemetrySamples !== undefined
      ? { maxTelemetrySamples: options.maxTelemetrySamples }
      : {}),
    ...(options.maxSessions !== undefined
      ? { maxSessions: options.maxSessions }
      : {}),
    ...(options.legacySimplePhysics !== undefined
      ? { legacySimplePhysics: options.legacySimplePhysics }
      : {}),
  });

  const broadcast = (
    state: HomeState,
    sessionId: string = DEFAULT_SESSION_ID,
  ) => {
    sseHub.broadcast(state, sessionId);
  };

  const tick = (sessionId?: string): { changed: boolean; state: HomeState } => {
    if (sessionId !== undefined) {
      const result = store.tickTemperature(sessionId);
      if (result.changed) {
        broadcast(result.state, sessionId);
      }
      return result;
    }

    const results = store.tickAllSessions();
    let defaultResult: { changed: boolean; state: HomeState } | undefined;
    for (const item of results) {
      if (item.changed) {
        broadcast(item.state, item.sessionId);
      }
      if (item.sessionId === DEFAULT_SESSION_ID) {
        defaultResult = { changed: item.changed, state: item.state };
      }
    }
    return defaultResult ?? store.tickTemperature(DEFAULT_SESSION_ID);
  };

  const pruneIdleSessions = (nowMs: number = Date.now()): string[] => {
    return store.pruneIdleSessions(nowMs, {
      ttlMs: sessionTtlMs,
      protectedSessionIds: sseHub.getActiveSessionIds(),
    });
  };

  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.use(express.json());

  // Handle malformed JSON payloads with 400 Bad Request
  app.use(
    (err: unknown, _req: Request, res: Response, next: NextFunction) => {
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
    if (!store.ping()) {
      res.status(503).json({ ok: false, error: 'Database unavailable.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/home', (req, res) => {
    const sessionId = resolveApiSessionId(req);
    res.json(store.getState(sessionId));
  });

  app.patch('/api/devices/:id', requireAllowedOrigin, (req, res) => {
    const deviceId = String(req.params.id);
    const sessionId = resolveApiSessionId(req);
    const result = store.updateDevice(deviceId, req.body, sessionId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcast(result.state, sessionId);
    res.json(result.state);
  });

  app.patch('/api/sim', requireAllowedOrigin, (req, res) => {
    const sessionId = resolveApiSessionId(req);
    const result = store.updateSim(req.body, sessionId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcast(result.state, sessionId);
    res.json(result.state);
  });

  app.post('/api/scenes/:id/apply', requireAllowedOrigin, (req, res) => {
    const sceneId = String(req.params.id);
    const sessionId = resolveApiSessionId(req);
    const result = store.applyScene(sceneId, sessionId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcast(result.state, sessionId);
    res.json(result.state);
  });

  app.patch('/api/rules/:id', requireAllowedOrigin, (req, res) => {
    const ruleId = String(req.params.id);
    const sessionId = resolveApiSessionId(req);
    const result = store.updateRule(ruleId, req.body, sessionId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    broadcast(result.state, sessionId);
    res.json(result.state);
  });

  app.get('/api/history', (req, res) => {
    const sessionId = resolveApiSessionId(req);
    const rawRoomId = req.query.roomId;
    let roomId: string;
    if (rawRoomId === undefined) {
      roomId = BEDROOM_ROOM_ID;
    } else if (typeof rawRoomId === 'string' && rawRoomId.length > 0) {
      roomId = rawRoomId;
    } else {
      res.status(400).json({ error: '"roomId" must be a non-empty string.' });
      return;
    }
    const result = store.getHistory(roomId, sessionId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result.history);
  });

  app.get('/api/events', (req, res) => {
    const sessionId = resolveApiSessionId(req);
    if (!sseHub.canAccept(sessionId)) {
      res.status(429).json({ error: 'Too many active event streams.' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    sseHub.add(sessionId, res);
    sseHub.write(
      sessionId,
      res,
      `data: ${JSON.stringify(store.getState(sessionId))}\n\n`,
    );

    let closed = false;
    const onClose = () => {
      if (closed) return;
      closed = true;
      sseHub.remove(sessionId, res);
      if (!isClosing) {
        store.touchSession(sessionId);
      }
    };
    req.on('close', onClose);
    res.on('error', onClose);
  });

  // Unknown API routes return JSON 404 rather than SPA fallback HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  // Serve built SPA in production mode (or when staticDir is provided)
  const spaRoutes = new Set(['/', '/panel', '/scene']);
  if (resolvedStaticDir && fs.existsSync(resolvedStaticDir)) {
    const indexPath = path.join(resolvedStaticDir, 'index.html');
    app.use((req, res, next) => {
      if (req.path === '/index.html') {
        res.redirect(302, '/');
        return;
      }
      next();
    });
    app.use(express.static(resolvedStaticDir, { index: false }));

    if (fs.existsSync(indexPath)) {
      app.get('/{*splat}', (req, res) => {
        const normalizedPath =
          req.path.length > 1 ? req.path.replace(/\/+$/, '') : req.path;
        if (!spaRoutes.has(normalizedPath)) {
          res.status(404).type('text/plain').send('Not found.');
          return;
        }

        const existingSessionId = getValidSessionCookie(req);
        if (existingSessionId) {
          store.touchSession(existingSessionId);
        } else {
          const newSessionId = generateSessionId();
          setSessionCookie(req, res, newSessionId);
        }
        res.sendFile(indexPath);
      });
    }
  }

  // Terminal JSON error handler (handles 413 Payload Too Large, malformed URIs, and unexpected errors)
  app.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      void _next;
      const errObj = err as { status?: number; type?: string; message?: string };
      if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
        res.status(413).json({ error: 'Payload too large.' });
        return;
      }
      if (err instanceof URIError || errObj?.status === 400) {
        res.status(400).json({ error: 'Bad request.' });
        return;
      }
      console.error(
        '[server] Unhandled error:',
        err instanceof Error ? err.message : err,
      );
      res.status(500).json({ error: 'Internal server error.' });
    },
  );

  let isClosing = false;
  let simTimer: NodeJS.Timeout | undefined;
  let keepAliveTimer: NodeJS.Timeout | undefined;
  let pruneTimer: NodeJS.Timeout | undefined;
  let checkpointTimer: NodeJS.Timeout | undefined;

  if (startSimulation) {
    simTimer = setInterval(() => {
      try {
        tick();
      } catch (err) {
        console.error(
          '[server] Simulation tick error:',
          err instanceof Error ? err.message : err,
        );
      }
    }, tickIntervalMs);
    keepAliveTimer = setInterval(() => {
      sseHub.sendKeepAlive((sessionId) => {
        if (!isClosing) {
          store.touchExistingSession(sessionId);
        }
      });
    }, keepAliveIntervalMs);
    pruneTimer = setInterval(() => {
      try {
        pruneIdleSessions();
      } catch (err) {
        console.error(
          '[server] Prune error:',
          err instanceof Error ? err.message : err,
        );
      }
    }, pruneIntervalMs);
    checkpointTimer = setInterval(() => {
      try {
        store.checkpointAllSessions();
      } catch (err) {
        console.error(
          '[server] Checkpoint error:',
          err instanceof Error ? err.message : err,
        );
      }
    }, checkpointIntervalMs);
  }

  const closeStreams = () => {
    isClosing = true;
    if (simTimer) {
      clearInterval(simTimer);
      simTimer = undefined;
    }
    if (keepAliveTimer) {
      clearInterval(keepAliveTimer);
      keepAliveTimer = undefined;
    }
    if (pruneTimer) {
      clearInterval(pruneTimer);
      pruneTimer = undefined;
    }
    if (checkpointTimer) {
      clearInterval(checkpointTimer);
      checkpointTimer = undefined;
    }
    sseHub.closeAll();
  };

  const close = () => {
    closeStreams();
    store.close();
  };

  return { app, store, broadcast, tick, pruneIdleSessions, closeStreams, close };
}
