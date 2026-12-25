import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  AC_MAX_TEMP_C,
  AC_MIN_TEMP_C,
  DEFAULT_AMBIENT_TEMP_C,
  type BlindState,
  type HomeState,
  type PatchHomeStateRequest,
} from '@smart-home/shared';

export interface PersistedApplianceState {
  lightOn: boolean;
  acOn: boolean;
  acTargetTempC: number;
  blindState: BlindState;
}

export const DEFAULT_APPLIANCE_STATE: PersistedApplianceState = {
  lightOn: false,
  acOn: false,
  acTargetTempC: 24,
  blindState: 'closed',
};

export const DEFAULT_TEMP_STEP_C = 0.5;
export const DEFAULT_SESSION_ID = 'default';
export const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

interface SessionEntry {
  state: HomeState;
  lastSeenAt: number;
}

const ALLOWED_PATCH_KEYS = new Set([
  'lightOn',
  'acOn',
  'acTargetTempC',
  'blindState',
]);

export type ValidationResult =
  | { ok: true; patch: PatchHomeStateRequest }
  | { ok: false; error: string };

export function validatePatchRequest(body: unknown): ValidationResult {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const record = body as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0) {
    return { ok: false, error: 'Request body must include at least one field to update.' };
  }

  for (const key of keys) {
    if (!ALLOWED_PATCH_KEYS.has(key)) {
      return { ok: false, error: `Unknown or read-only field: "${key}".` };
    }
  }

  const patch: PatchHomeStateRequest = {};

  if ('lightOn' in record) {
    if (typeof record.lightOn !== 'boolean') {
      return { ok: false, error: '"lightOn" must be a boolean.' };
    }
    patch.lightOn = record.lightOn;
  }

  if ('acOn' in record) {
    if (typeof record.acOn !== 'boolean') {
      return { ok: false, error: '"acOn" must be a boolean.' };
    }
    patch.acOn = record.acOn;
  }

  if ('acTargetTempC' in record) {
    const val = record.acTargetTempC;
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return { ok: false, error: '"acTargetTempC" must be a finite number.' };
    }
    if (val < AC_MIN_TEMP_C || val > AC_MAX_TEMP_C) {
      return {
        ok: false,
        error: `"acTargetTempC" must be between ${AC_MIN_TEMP_C} and ${AC_MAX_TEMP_C}.`,
      };
    }
    if (Math.round(val * 2) !== val * 2) {
      return {
        ok: false,
        error: '"acTargetTempC" must be an integer or half-degree value.',
      };
    }
    patch.acTargetTempC = val;
  }

  if ('blindState' in record) {
    if (record.blindState !== 'open' && record.blindState !== 'closed') {
      return { ok: false, error: '"blindState" must be "open" or "closed".' };
    }
    patch.blindState = record.blindState;
  }

  return { ok: true, patch };
}

export function stepRoomTemp(
  currentTempC: number,
  acOn: boolean,
  acTargetTempC: number,
  ambientTempC: number = DEFAULT_AMBIENT_TEMP_C,
  stepC: number = DEFAULT_TEMP_STEP_C,
): number {
  const target = acOn ? acTargetTempC : ambientTempC;
  if (currentTempC === target) {
    return currentTempC;
  }
  const roundToTenth = (n: number) => Math.round(n * 10) / 10;
  if (currentTempC < target) {
    return Math.min(target, roundToTenth(currentTempC + stepC));
  }
  return Math.max(target, roundToTenth(currentTempC - stepC));
}

export class HomeStateStore {
  private readonly db: DatabaseSync;
  private readonly sessions = new Map<string, SessionEntry>();
  private readonly ambientTempC: number;
  private readonly tempStepC: number;
  private readonly sessionTtlMs: number;

  constructor(
    dbPath: string,
    options?: {
      ambientTempC?: number;
      tempStepC?: number;
      sessionTtlMs?: number;
    },
  ) {
    this.ambientTempC = options?.ambientTempC ?? DEFAULT_AMBIENT_TEMP_C;
    this.tempStepC = options?.tempStepC ?? DEFAULT_TEMP_STEP_C;
    this.sessionTtlMs = options?.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;

    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }

    this.db = new DatabaseSync(dbPath);
    this.initSchema();
    // Ensure default session is initialized immediately on startup
    this.ensureSession(DEFAULT_SESSION_ID);
  }

  private initSchema(): void {
    const cols = this.db
      .prepare('PRAGMA table_info(appliance_state)')
      .all() as Array<{ name: string }>;

    if (cols.length === 0) {
      this.db.exec(`
        CREATE TABLE appliance_state (
          session_id TEXT PRIMARY KEY,
          light_on INTEGER NOT NULL,
          ac_on INTEGER NOT NULL,
          ac_target_temp_c REAL NOT NULL,
          blind_state TEXT NOT NULL CHECK (blind_state IN ('open', 'closed')),
          last_seen_at INTEGER NOT NULL
        );
      `);
      return;
    }

    const hasSessionId = cols.some((col) => col.name === 'session_id');
    if (hasSessionId) {
      return;
    }

    // Migrate legacy v1 single-row table (id = 1) into session-keyed schema
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const legacyRow = this.db
        .prepare(
          'SELECT light_on, ac_on, ac_target_temp_c, blind_state FROM appliance_state WHERE id = 1',
        )
        .get() as
        | {
            light_on: number;
            ac_on: number;
            ac_target_temp_c: number;
            blind_state: BlindState;
          }
        | undefined;

      this.db.exec(`
        DROP TABLE appliance_state;
        CREATE TABLE appliance_state (
          session_id TEXT PRIMARY KEY,
          light_on INTEGER NOT NULL,
          ac_on INTEGER NOT NULL,
          ac_target_temp_c REAL NOT NULL,
          blind_state TEXT NOT NULL CHECK (blind_state IN ('open', 'closed')),
          last_seen_at INTEGER NOT NULL
        );
      `);

      if (legacyRow) {
        this.db
          .prepare(
            `INSERT INTO appliance_state (session_id, light_on, ac_on, ac_target_temp_c, blind_state, last_seen_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            DEFAULT_SESSION_ID,
            legacyRow.light_on,
            legacyRow.ac_on,
            legacyRow.ac_target_temp_c,
            legacyRow.blind_state,
            now,
          );
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private ensureSession(
    sessionId: string,
    nowMs: number = Date.now(),
    touch: boolean = true,
  ): SessionEntry {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      if (touch) {
        existing.lastSeenAt = nowMs;
        this.db
          .prepare('UPDATE appliance_state SET last_seen_at = ? WHERE session_id = ?')
          .run(nowMs, sessionId);
      }
      return existing;
    }

    const row = this.db
      .prepare(
        `SELECT light_on, ac_on, ac_target_temp_c, blind_state
         FROM appliance_state
         WHERE session_id = ?`,
      )
      .get(sessionId) as
      | {
          light_on: number;
          ac_on: number;
          ac_target_temp_c: number;
          blind_state: BlindState;
        }
      | undefined;

    let state: HomeState;
    if (row) {
      state = {
        lightOn: Boolean(row.light_on),
        acOn: Boolean(row.ac_on),
        acTargetTempC: row.ac_target_temp_c,
        blindState: row.blind_state,
        roomTempC: this.ambientTempC,
        revision: 0,
        updatedAt: new Date(nowMs).toISOString(),
      };
      if (touch) {
        this.db
          .prepare('UPDATE appliance_state SET last_seen_at = ? WHERE session_id = ?')
          .run(nowMs, sessionId);
      }
    } else {
      this.db
        .prepare(
          `INSERT INTO appliance_state (session_id, light_on, ac_on, ac_target_temp_c, blind_state, last_seen_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          sessionId,
          DEFAULT_APPLIANCE_STATE.lightOn ? 1 : 0,
          DEFAULT_APPLIANCE_STATE.acOn ? 1 : 0,
          DEFAULT_APPLIANCE_STATE.acTargetTempC,
          DEFAULT_APPLIANCE_STATE.blindState,
          nowMs,
        );

      state = {
        ...DEFAULT_APPLIANCE_STATE,
        roomTempC: this.ambientTempC,
        revision: 0,
        updatedAt: new Date(nowMs).toISOString(),
      };
    }

    const entry: SessionEntry = { state, lastSeenAt: nowMs };
    this.sessions.set(sessionId, entry);
    return entry;
  }

  getState(sessionId: string = DEFAULT_SESSION_ID): HomeState {
    const entry = this.ensureSession(sessionId, Date.now(), true);
    return { ...entry.state };
  }

  applyPatch(
    patch: PatchHomeStateRequest,
    sessionId: string = DEFAULT_SESSION_ID,
  ): HomeState {
    const nowMs = Date.now();
    const entry = this.ensureSession(sessionId, nowMs, false);
    const next: HomeState = {
      ...entry.state,
      ...(patch.lightOn !== undefined ? { lightOn: patch.lightOn } : {}),
      ...(patch.acOn !== undefined ? { acOn: patch.acOn } : {}),
      ...(patch.acTargetTempC !== undefined
        ? { acTargetTempC: patch.acTargetTempC }
        : {}),
      ...(patch.blindState !== undefined ? { blindState: patch.blindState } : {}),
      revision: entry.state.revision + 1,
      updatedAt: new Date(nowMs).toISOString(),
    };

    this.db
      .prepare(
        `UPDATE appliance_state
         SET light_on = ?, ac_on = ?, ac_target_temp_c = ?, blind_state = ?, last_seen_at = ?
         WHERE session_id = ?`,
      )
      .run(
        next.lightOn ? 1 : 0,
        next.acOn ? 1 : 0,
        next.acTargetTempC,
        next.blindState,
        nowMs,
        sessionId,
      );

    entry.state = next;
    entry.lastSeenAt = nowMs;
    return { ...entry.state };
  }

  tickTemperature(
    sessionId: string = DEFAULT_SESSION_ID,
  ): { changed: boolean; state: HomeState } {
    const entry = this.ensureSession(sessionId, Date.now(), false);
    const nextTemp = stepRoomTemp(
      entry.state.roomTempC,
      entry.state.acOn,
      entry.state.acTargetTempC,
      this.ambientTempC,
      this.tempStepC,
    );

    if (nextTemp === entry.state.roomTempC) {
      return { changed: false, state: { ...entry.state } };
    }

    entry.state = {
      ...entry.state,
      roomTempC: nextTemp,
      revision: entry.state.revision + 1,
      updatedAt: new Date().toISOString(),
    };

    return { changed: true, state: { ...entry.state } };
  }

  tickAllSessions(): Array<{
    sessionId: string;
    changed: boolean;
    state: HomeState;
  }> {
    const results: Array<{
      sessionId: string;
      changed: boolean;
      state: HomeState;
    }> = [];
    for (const sessionId of this.sessions.keys()) {
      const result = this.tickTemperature(sessionId);
      results.push({ sessionId, ...result });
    }
    return results;
  }

  getActiveSessionIds(): string[] {
    return Array.from(this.sessions.keys());
  }

  hasSessionInDb(sessionId: string): boolean {
    const row = this.db
      .prepare('SELECT 1 FROM appliance_state WHERE session_id = ?')
      .get(sessionId);
    return row !== undefined;
  }

  touchSession(sessionId: string, nowMs: number = Date.now()): void {
    this.ensureSession(sessionId, nowMs, true);
  }

  pruneIdleSessions(
    nowMs: number = Date.now(),
    options?: {
      ttlMs?: number;
      protectedSessionIds?: ReadonlySet<string>;
    },
  ): string[] {
    const ttlMs = options?.ttlMs ?? this.sessionTtlMs;
    const cutoff = nowMs - ttlMs;
    const protectedIds = options?.protectedSessionIds;

    const expiredInDb = this.db
      .prepare(
        `SELECT session_id FROM appliance_state
         WHERE session_id != ? AND last_seen_at <= ?`,
      )
      .all(DEFAULT_SESSION_ID, cutoff) as Array<{ session_id: string }>;

    const prunedSet = new Set<string>();
    for (const row of expiredInDb) {
      if (protectedIds?.has(row.session_id)) {
        continue;
      }
      prunedSet.add(row.session_id);
    }

    for (const [sessionId, entry] of this.sessions.entries()) {
      if (sessionId === DEFAULT_SESSION_ID) continue;
      if (protectedIds?.has(sessionId)) continue;
      if (entry.lastSeenAt <= cutoff) {
        prunedSet.add(sessionId);
      }
    }

    if (prunedSet.size === 0) {
      return [];
    }

    const deleteStmt = this.db.prepare(
      'DELETE FROM appliance_state WHERE session_id = ?',
    );
    const pruned = Array.from(prunedSet);
    for (const sessionId of pruned) {
      deleteStmt.run(sessionId);
      this.sessions.delete(sessionId);
    }

    return pruned;
  }

  close(): void {
    this.db.close();
  }
}
