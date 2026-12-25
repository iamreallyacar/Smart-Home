import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { BEDROOM_ROOM_ID, type HomeState } from '@smart-home/shared';
import {
  DEFAULT_SESSION_ID,
  DEFAULT_SESSION_TTL_MS,
  DEFAULT_TEMP_STEP_C,
  HomeStateStore,
} from './store.js';

export const SESSION_COOKIE_NAME = 'smarthome_sid';
const SESSION_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_SSE_CLIENTS_PER_SESSION = 20;
const MAX_SSE_CLIENTS_TOTAL = 200;
const MAX_SSE_BUFFER_BYTES = 256 * 1024;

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

function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex === -1) continue;
    const key = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawValue);
    } catch {
      result[key] = rawValue;
    }
  }
  return result;
}

export function getValidSessionCookie(req: Request): string | undefined {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[SESSION_COOKIE_NAME];
  if (typeof sid === 'string' && SESSION_ID_RE.test(sid)) {
    return sid;
  }
  return undefined;
}

export function resolveApiSessionId(req: Request): string {
  return getValidSessionCookie(req) ?? DEFAULT_SESSION_ID;
}

function generateSessionId(): string {
  return crypto.randomBytes(24).toString('base64url');
}

function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    const first = proto.split(',')[0]?.trim().toLowerCase();
    return first === 'https';
  }
  return false;
}

function setSessionCookie(req: Request, res: Response, sessionId: string): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (isSecureRequest(req)) {
    parts.push('Secure');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function parsePositiveIntEnv(name: string): number | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0) {
    return Math.floor(num);
  }
  return undefined;
}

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

  const store = new HomeStateStore(dbPath, {
    tempStepC,
    sessionTtlMs,
    ...(options.simMinutesPerTick !== undefined
      ? { simMinutesPerTick: options.simMinutesPerTick }
      : {}),
    ...(options.maxTelemetrySamples !== undefined
      ? { maxTelemetrySamples: options.maxTelemetrySamples }
      : {}),
    ...(options.legacySimplePhysics !== undefined
      ? { legacySimplePhysics: options.legacySimplePhysics }
      : {}),
  });
  const sseClientsBySession = new Map<string, Set<Response>>();

  const addSseClient = (sessionId: string, client: Response) => {
    let clients = sseClientsBySession.get(sessionId);
    if (!clients) {
      clients = new Set<Response>();
      sseClientsBySession.set(sessionId, clients);
    }
    clients.add(client);
  };

  const removeSseClient = (sessionId: string, client: Response) => {
    const clients = sseClientsBySession.get(sessionId);
    if (!clients) return;
    clients.delete(client);
    if (clients.size === 0) {
      sseClientsBySession.delete(sessionId);
    }
  };

  const getTotalSseClients = (): number => {
    let total = 0;
    for (const clients of sseClientsBySession.values()) {
      total += clients.size;
    }
    return total;
  };

  const writeSse = (sessionId: string, client: Response, payload: string) => {
    if (client.writableEnded || client.destroyed) {
      removeSseClient(sessionId, client);
      return;
    }
    if (client.writableLength > MAX_SSE_BUFFER_BYTES) {
      removeSseClient(sessionId, client);
      client.destroy();
      return;
    }
    try {
      client.write(payload);
    } catch {
      removeSseClient(sessionId, client);
    }
  };

  const broadcast = (
    state: HomeState,
    sessionId: string = DEFAULT_SESSION_ID,
  ) => {
    const clients = sseClientsBySession.get(sessionId);
    if (!clients) return;
    const payload = `data: ${JSON.stringify(state)}\n\n`;
    for (const client of clients) {
      writeSse(sessionId, client, payload);
    }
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
    const protectedSessionIds = new Set<string>(sseClientsBySession.keys());
    return store.pruneIdleSessions(nowMs, {
      ttlMs: sessionTtlMs,
      protectedSessionIds,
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

  // Reject cross-origin state-changing requests (allow localhost dev and same-origin deployed host)
  const isAllowedOrigin = (origin: string, req: Request): boolean => {
    try {
      const parsed = new URL(origin);
      if (
        parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname === '[::1]'
      ) {
        return true;
      }
      const host = req.headers.host;
      if (typeof host === 'string' && host.length > 0 && parsed.host === host) {
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return false;
        }
        if (isSecureRequest(req) && parsed.protocol !== 'https:') {
          return false;
        }
        return true;
      }
      return false;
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

  app.patch('/api/devices/:id', (req, res) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && !isAllowedOrigin(origin, req)) {
      res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
      return;
    }

    const deviceId = req.params.id;
    const sessionId = resolveApiSessionId(req);
    const result = store.updateDevice(deviceId, req.body, sessionId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    broadcast(result.state, sessionId);
    res.json(result.state);
  });

  app.patch('/api/sim', (req, res) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && !isAllowedOrigin(origin, req)) {
      res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
      return;
    }

    const sessionId = resolveApiSessionId(req);
    const result = store.updateSim(req.body, sessionId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    broadcast(result.state, sessionId);
    res.json(result.state);
  });

  app.post('/api/scenes/:id/apply', (req, res) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && !isAllowedOrigin(origin, req)) {
      res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
      return;
    }

    const sceneId = req.params.id;
    const sessionId = resolveApiSessionId(req);
    const result = store.applyScene(sceneId, sessionId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    broadcast(result.state, sessionId);
    res.json(result.state);
  });

  app.patch('/api/rules/:id', (req, res) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && !isAllowedOrigin(origin, req)) {
      res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
      return;
    }

    const ruleId = req.params.id;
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
    const sessionClients = sseClientsBySession.get(sessionId);
    if (
      (sessionClients && sessionClients.size >= MAX_SSE_CLIENTS_PER_SESSION) ||
      getTotalSseClients() >= MAX_SSE_CLIENTS_TOTAL
    ) {
      res.status(429).json({ error: 'Too many active event streams.' });
      return;
    }
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    addSseClient(sessionId, res);
    writeSse(
      sessionId,
      res,
      `data: ${JSON.stringify(store.getState(sessionId))}\n\n`,
    );

    let closed = false;
    const onClose = () => {
      if (closed) return;
      closed = true;
      removeSseClient(sessionId, res);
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
    (
      err: unknown,
      _req: Request,
      res: Response,
      _next: NextFunction,
    ) => {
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
      console.error('[server] Unhandled error:', err instanceof Error ? err.message : err);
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
        console.error('[server] Simulation tick error:', err instanceof Error ? err.message : err);
      }
    }, tickIntervalMs);
    keepAliveTimer = setInterval(() => {
      for (const [sessionId, clients] of sseClientsBySession.entries()) {
        for (const client of clients) {
          writeSse(sessionId, client, ': keep-alive\n\n');
        }
      }
    }, keepAliveIntervalMs);
    pruneTimer = setInterval(() => {
      try {
        pruneIdleSessions();
      } catch (err) {
        console.error('[server] Prune error:', err instanceof Error ? err.message : err);
      }
    }, pruneIntervalMs);
    checkpointTimer = setInterval(() => {
      try {
        store.checkpointAllSessions();
      } catch (err) {
        console.error('[server] Checkpoint error:', err instanceof Error ? err.message : err);
      }
    }, checkpointIntervalMs);
  }

  const close = () => {
    isClosing = true;
    if (simTimer) clearInterval(simTimer);
    if (keepAliveTimer) clearInterval(keepAliveTimer);
    if (pruneTimer) clearInterval(pruneTimer);
    if (checkpointTimer) clearInterval(checkpointTimer);
    for (const clients of sseClientsBySession.values()) {
      for (const client of clients) {
        client.end();
      }
    }
    sseClientsBySession.clear();
    store.close();
  };

  return { app, store, broadcast, tick, pruneIdleSessions, close };
}
