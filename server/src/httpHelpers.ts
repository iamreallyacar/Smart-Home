import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { DEFAULT_SESSION_ID } from './store.js';

export const SESSION_COOKIE_NAME = 'smarthome_sid';
const SESSION_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

export function parseCookies(header: string | undefined): Record<string, string> {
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

export function generateSessionId(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    const first = proto.split(',')[0]?.trim().toLowerCase();
    return first === 'https';
  }
  return false;
}

export function setSessionCookie(
  req: Request,
  res: Response,
  sessionId: string,
): void {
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

export function isAllowedOrigin(origin: string, req: Request): boolean {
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
}

export function requireAllowedOrigin(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && !isAllowedOrigin(origin, req)) {
    res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
    return;
  }
  next();
}

export function parsePositiveIntEnv(name: string): number | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0) {
    return Math.floor(num);
  }
  return undefined;
}
