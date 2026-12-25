import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import {
  AC_MAX_TEMP_C,
  AC_MIN_TEMP_C,
  BEDROOM_AC_ID,
  BEDROOM_BLIND_ID,
  BEDROOM_LIGHT_ID,
  BEDROOM_ROOM_ID,
  DEFAULT_AMBIENT_TEMP_C,
  HOME_SCHEMA_VERSION,
  LIGHT_MAX_BRIGHTNESS,
  LIGHT_MIN_BRIGHTNESS,
  type AcDevice,
  type AcPatch,
  type BlindDevice,
  type BlindPatch,
  type BlindState,
  type Device,
  type DevicePatch,
  type DimmableLightDevice,
  type DimmableLightPatch,
  type DoorSensorDevice,
  type DoorSensorPatch,
  type HomeState,
  type RoomState,
} from '@smart-home/shared';

export interface PersistedHomeDocument {
  schemaVersion: number;
  rooms: Array<{
    id: string;
    name: string;
  }>;
  devices: Device[];
}

export const DEFAULT_TEMP_STEP_C = 0.5;
export const DEFAULT_SESSION_ID = 'default';
export const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_LIGHT_BRIGHTNESS = 100;

export function createDefaultPersistedHome(): PersistedHomeDocument {
  return {
    schemaVersion: HOME_SCHEMA_VERSION,
    rooms: [
      {
        id: BEDROOM_ROOM_ID,
        name: 'Bedroom',
      },
    ],
    devices: [
      {
        id: BEDROOM_LIGHT_ID,
        roomId: BEDROOM_ROOM_ID,
        type: 'light_dimmable',
        label: 'Room Light',
        on: false,
        brightness: DEFAULT_LIGHT_BRIGHTNESS,
      },
      {
        id: BEDROOM_AC_ID,
        roomId: BEDROOM_ROOM_ID,
        type: 'ac',
        label: 'Air Conditioner',
        on: false,
        targetTempC: 24,
      },
      {
        id: BEDROOM_BLIND_ID,
        roomId: BEDROOM_ROOM_ID,
        type: 'blind',
        label: 'Window Blind',
        state: 'closed',
      },
    ],
  };
}

function fromLegacyRow(row: {
  light_on: number;
  ac_on: number;
  ac_target_temp_c: number;
  blind_state: BlindState;
}): PersistedHomeDocument {
  const doc = createDefaultPersistedHome();
  for (const device of doc.devices) {
    if (device.id === BEDROOM_LIGHT_ID && device.type === 'light_dimmable') {
      device.on = Boolean(row.light_on);
    } else if (device.id === BEDROOM_AC_ID && device.type === 'ac') {
      device.on = Boolean(row.ac_on);
      device.targetTempC = row.ac_target_temp_c;
    } else if (device.id === BEDROOM_BLIND_ID && device.type === 'blind') {
      device.state = row.blind_state;
    }
  }
  return doc;
}

function cloneDevice(device: Device): Device {
  if (device.type === 'door_sensor') {
    return {
      ...device,
      connectsRoomIds: [device.connectsRoomIds[0], device.connectsRoomIds[1]],
    };
  }
  return { ...device };
}

function cloneHomeState(state: HomeState): HomeState {
  return {
    ...state,
    rooms: state.rooms.map((room) => ({ ...room })),
    devices: state.devices.map(cloneDevice),
  };
}

function toPersistedDocument(state: HomeState): PersistedHomeDocument {
  return {
    schemaVersion: HOME_SCHEMA_VERSION,
    rooms: state.rooms.map((room) => ({ id: room.id, name: room.name })),
    devices: state.devices.map(cloneDevice),
  };
}

function hydrateHomeState(
  doc: PersistedHomeDocument,
  ambientTempC: number,
  nowMs: number,
): HomeState {
  const rooms: RoomState[] = doc.rooms.map((room) => ({
    id: room.id,
    name: room.name,
    roomTempC: ambientTempC,
  }));
  return {
    schemaVersion: HOME_SCHEMA_VERSION,
    rooms,
    devices: doc.devices.map(cloneDevice),
    revision: 0,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

interface SessionEntry {
  state: HomeState;
  lastSeenAt: number;
}

export type ValidationResult =
  | { ok: true; patch: DevicePatch }
  | { ok: false; error: string };

export function validateDevicePatch(device: Device, body: unknown): ValidationResult {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const record = body as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0) {
    return { ok: false, error: 'Request body must include at least one field to update.' };
  }

  if (device.type === 'light_dimmable') {
    for (const key of keys) {
      if (key !== 'on' && key !== 'brightness') {
        return { ok: false, error: `Unknown or read-only field: "${key}".` };
      }
    }
    const patch: DimmableLightPatch = {};
    if ('on' in record) {
      if (typeof record.on !== 'boolean') {
        return { ok: false, error: '"on" must be a boolean.' };
      }
      patch.on = record.on;
    }
    if ('brightness' in record) {
      const val = record.brightness;
      if (typeof val !== 'number' || !Number.isInteger(val)) {
        return { ok: false, error: '"brightness" must be an integer.' };
      }
      if (val < LIGHT_MIN_BRIGHTNESS || val > LIGHT_MAX_BRIGHTNESS) {
        return {
          ok: false,
          error: `"brightness" must be between ${LIGHT_MIN_BRIGHTNESS} and ${LIGHT_MAX_BRIGHTNESS}.`,
        };
      }
      patch.brightness = val;
    }
    return { ok: true, patch };
  }

  if (device.type === 'ac') {
    for (const key of keys) {
      if (key !== 'on' && key !== 'targetTempC') {
        return { ok: false, error: `Unknown or read-only field: "${key}".` };
      }
    }
    const patch: AcPatch = {};
    if ('on' in record) {
      if (typeof record.on !== 'boolean') {
        return { ok: false, error: '"on" must be a boolean.' };
      }
      patch.on = record.on;
    }
    if ('targetTempC' in record) {
      const val = record.targetTempC;
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        return { ok: false, error: '"targetTempC" must be a finite number.' };
      }
      if (val < AC_MIN_TEMP_C || val > AC_MAX_TEMP_C) {
        return {
          ok: false,
          error: `"targetTempC" must be between ${AC_MIN_TEMP_C} and ${AC_MAX_TEMP_C}.`,
        };
      }
      if (Math.round(val * 2) !== val * 2) {
        return {
          ok: false,
          error: '"targetTempC" must be an integer or half-degree value.',
        };
      }
      patch.targetTempC = val;
    }
    return { ok: true, patch };
  }

  if (device.type === 'blind') {
    for (const key of keys) {
      if (key !== 'state') {
        return { ok: false, error: `Unknown or read-only field: "${key}".` };
      }
    }
    if (record.state !== 'open' && record.state !== 'closed') {
      return { ok: false, error: '"state" must be "open" or "closed".' };
    }
    const patch: BlindPatch = { state: record.state };
    return { ok: true, patch };
  }

  // door_sensor
  for (const key of keys) {
    if (key !== 'state') {
      return { ok: false, error: `Unknown or read-only field: "${key}".` };
    }
  }
  if (record.state !== 'open' && record.state !== 'closed') {
    return { ok: false, error: '"state" must be "open" or "closed".' };
  }
  const patch: DoorSensorPatch = { state: record.state };
  return { ok: true, patch };
}

function applyPatchToDevice(device: Device, patch: DevicePatch): Device {
  if (device.type === 'light_dimmable') {
    const p = patch as DimmableLightPatch;
    return {
      ...device,
      ...(p.on !== undefined ? { on: p.on } : {}),
      ...(p.brightness !== undefined ? { brightness: p.brightness } : {}),
    } satisfies DimmableLightDevice;
  }
  if (device.type === 'ac') {
    const p = patch as AcPatch;
    return {
      ...device,
      ...(p.on !== undefined ? { on: p.on } : {}),
      ...(p.targetTempC !== undefined ? { targetTempC: p.targetTempC } : {}),
    } satisfies AcDevice;
  }
  if (device.type === 'blind') {
    const p = patch as BlindPatch;
    return {
      ...device,
      ...(p.state !== undefined ? { state: p.state } : {}),
    } satisfies BlindDevice;
  }
  const p = patch as DoorSensorPatch;
  return {
    ...device,
    connectsRoomIds: [device.connectsRoomIds[0], device.connectsRoomIds[1]],
    ...(p.state !== undefined ? { state: p.state } : {}),
  } satisfies DoorSensorDevice;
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

export type UpdateDeviceResult =
  | { ok: true; state: HomeState }
  | { ok: false; status: 400 | 404; error: string };

export class HomeStateStore {
  private readonly db: DatabaseSync;
  private readonly sessions = new Map<string, SessionEntry>();
  private readonly ambientTempC: number;
  private readonly tempStepC: number;
  private readonly sessionTtlMs: number;

  // Cached prepared statements initialized once after schema migration
  private readonly stmtSelectSession: StatementSync;
  private readonly stmtInsertSession: StatementSync;
  private readonly stmtUpdateSession: StatementSync;
  private readonly stmtTouchSession: StatementSync;
  private readonly stmtHasSession: StatementSync;
  private readonly stmtSelectExpiredSessions: StatementSync;
  private readonly stmtDeleteSession: StatementSync;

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
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.initSchema();

    this.stmtSelectSession = this.db.prepare(
      `SELECT schema_version, state_json
       FROM home_sessions
       WHERE session_id = ?`,
    );
    this.stmtInsertSession = this.db.prepare(
      `INSERT INTO home_sessions (session_id, schema_version, state_json, last_seen_at)
       VALUES (?, ?, ?, ?)`,
    );
    this.stmtUpdateSession = this.db.prepare(
      `UPDATE home_sessions
       SET schema_version = ?, state_json = ?, last_seen_at = ?
       WHERE session_id = ?`,
    );
    this.stmtTouchSession = this.db.prepare(
      `UPDATE home_sessions SET last_seen_at = ? WHERE session_id = ?`,
    );
    this.stmtHasSession = this.db.prepare(
      `SELECT 1 FROM home_sessions WHERE session_id = ?`,
    );
    this.stmtSelectExpiredSessions = this.db.prepare(
      `SELECT session_id FROM home_sessions
       WHERE session_id != ? AND last_seen_at <= ?`,
    );
    this.stmtDeleteSession = this.db.prepare(
      `DELETE FROM home_sessions WHERE session_id = ?`,
    );

    // Ensure default session is initialized immediately on startup
    this.ensureSession(DEFAULT_SESSION_ID);
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at INTEGER NOT NULL
      );
    `);

    const applied = new Set(
      (
        this.db.prepare('SELECT version FROM schema_migrations').all() as Array<{
          version: number;
        }>
      ).map((row) => row.version),
    );

    if (applied.has(HOME_SCHEMA_VERSION)) {
      return;
    }

    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS home_sessions (
          session_id TEXT PRIMARY KEY,
          schema_version INTEGER NOT NULL,
          state_json TEXT NOT NULL,
          last_seen_at INTEGER NOT NULL
        );
      `);

      const legacyCols = this.db
        .prepare('PRAGMA table_info(appliance_state)')
        .all() as Array<{ name: string }>;

      if (legacyCols.length > 0) {
        const hasSessionId = legacyCols.some((col) => col.name === 'session_id');
        const insertMigrated = this.db.prepare(
          `INSERT OR IGNORE INTO home_sessions (session_id, schema_version, state_json, last_seen_at)
           VALUES (?, ?, ?, ?)`,
        );

        if (hasSessionId) {
          const legacyRows = this.db
            .prepare(
              `SELECT session_id, light_on, ac_on, ac_target_temp_c, blind_state, last_seen_at
               FROM appliance_state`,
            )
            .all() as Array<{
            session_id: string;
            light_on: number;
            ac_on: number;
            ac_target_temp_c: number;
            blind_state: BlindState;
            last_seen_at: number;
          }>;

          for (const row of legacyRows) {
            const doc = fromLegacyRow(row);
            insertMigrated.run(
              row.session_id,
              HOME_SCHEMA_VERSION,
              JSON.stringify(doc),
              row.last_seen_at,
            );
          }
        } else {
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

          if (legacyRow) {
            const doc = fromLegacyRow(legacyRow);
            insertMigrated.run(
              DEFAULT_SESSION_ID,
              HOME_SCHEMA_VERSION,
              JSON.stringify(doc),
              now,
            );
          }
        }

        this.db.exec('DROP TABLE appliance_state;');
      }

      this.db
        .prepare(
          `INSERT OR IGNORE INTO schema_migrations (version, applied_at)
           VALUES (?, ?)`,
        )
        .run(HOME_SCHEMA_VERSION, now);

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
        this.stmtTouchSession.run(nowMs, sessionId);
      }
      return existing;
    }

    const row = this.stmtSelectSession.get(sessionId) as
      | { schema_version: number; state_json: string }
      | undefined;

    let state: HomeState;
    if (row) {
      const parsed = JSON.parse(row.state_json) as PersistedHomeDocument;
      state = hydrateHomeState(parsed, this.ambientTempC, nowMs);
      if (touch) {
        this.stmtTouchSession.run(nowMs, sessionId);
      }
    } else {
      const doc = createDefaultPersistedHome();
      this.stmtInsertSession.run(
        sessionId,
        HOME_SCHEMA_VERSION,
        JSON.stringify(doc),
        nowMs,
      );
      state = hydrateHomeState(doc, this.ambientTempC, nowMs);
    }

    const entry: SessionEntry = { state, lastSeenAt: nowMs };
    this.sessions.set(sessionId, entry);
    return entry;
  }

  getState(sessionId: string = DEFAULT_SESSION_ID): HomeState {
    const entry = this.ensureSession(sessionId, Date.now(), true);
    return cloneHomeState(entry.state);
  }

  updateDevice(
    deviceId: string,
    body: unknown,
    sessionId: string = DEFAULT_SESSION_ID,
  ): UpdateDeviceResult {
    const nowMs = Date.now();
    const entry = this.ensureSession(sessionId, nowMs, false);
    const deviceIndex = entry.state.devices.findIndex((d) => d.id === deviceId);
    if (deviceIndex === -1) {
      return {
        ok: false,
        status: 404,
        error: `Unknown device: "${deviceId}".`,
      };
    }

    const currentDevice = entry.state.devices[deviceIndex]!;
    const validation = validateDevicePatch(currentDevice, body);
    if (!validation.ok) {
      return {
        ok: false,
        status: 400,
        error: validation.error,
      };
    }

    const nextDevices = entry.state.devices.map((device, index) =>
      index === deviceIndex
        ? applyPatchToDevice(device, validation.patch)
        : cloneDevice(device),
    );

    const next: HomeState = {
      schemaVersion: HOME_SCHEMA_VERSION,
      rooms: entry.state.rooms.map((room) => ({ ...room })),
      devices: nextDevices,
      revision: entry.state.revision + 1,
      updatedAt: new Date(nowMs).toISOString(),
    };

    const persisted = toPersistedDocument(next);
    this.stmtUpdateSession.run(
      HOME_SCHEMA_VERSION,
      JSON.stringify(persisted),
      nowMs,
      sessionId,
    );

    entry.state = next;
    entry.lastSeenAt = nowMs;
    return { ok: true, state: cloneHomeState(next) };
  }

  tickTemperature(
    sessionId: string = DEFAULT_SESSION_ID,
  ): { changed: boolean; state: HomeState } {
    const entry = this.ensureSession(sessionId, Date.now(), false);
    const bedroomIndex = entry.state.rooms.findIndex((r) => r.id === BEDROOM_ROOM_ID);
    if (bedroomIndex === -1) {
      return { changed: false, state: cloneHomeState(entry.state) };
    }

    const bedroom = entry.state.rooms[bedroomIndex]!;
    const ac = entry.state.devices.find(
      (d): d is AcDevice => d.roomId === BEDROOM_ROOM_ID && d.type === 'ac',
    );
    const nextTemp = stepRoomTemp(
      bedroom.roomTempC,
      ac?.on ?? false,
      ac?.targetTempC ?? this.ambientTempC,
      this.ambientTempC,
      this.tempStepC,
    );

    if (nextTemp === bedroom.roomTempC) {
      return { changed: false, state: cloneHomeState(entry.state) };
    }

    const nextRooms = entry.state.rooms.map((room, index) =>
      index === bedroomIndex ? { ...room, roomTempC: nextTemp } : { ...room },
    );
    entry.state = {
      ...entry.state,
      rooms: nextRooms,
      revision: entry.state.revision + 1,
      updatedAt: new Date().toISOString(),
    };

    return { changed: true, state: cloneHomeState(entry.state) };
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

  hasSessionInDb(sessionId: string): boolean {
    const row = this.stmtHasSession.get(sessionId);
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

    const expiredInDb = this.stmtSelectExpiredSessions.all(
      DEFAULT_SESSION_ID,
      cutoff,
    ) as Array<{ session_id: string }>;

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

    const pruned = Array.from(prunedSet);
    for (const sessionId of pruned) {
      this.stmtDeleteSession.run(sessionId);
      this.sessions.delete(sessionId);
    }

    return pruned;
  }

  close(): void {
    this.db.close();
  }
}
