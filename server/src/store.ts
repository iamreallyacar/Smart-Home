import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import {
  BEDROOM_ROOM_ID,
  BUILT_IN_SCENES,
  DEFAULT_AMBIENT_TEMP_C,
  DEFAULT_MAX_TELEMETRY_SAMPLES,
  DEFAULT_SIM_MINUTES_PER_TICK,
  HOME_SCHEMA_VERSION,
  MANUAL_OVERRIDE_COOLDOWN_SIM_MIN,
  applyDevicePatch,
  computeOutdoorTempC,
  findRoomDevice,
  type BlindState,
  type DeviceOverride,
  type DoorSensorDevice,
  type HistoryResponse,
  type HomeState,
  type SceneId,
  type SimState,
  type TelemetrySample,
} from '@smart-home/shared';
import {
  advanceEnergyState,
  appendActivityLog,
  evaluateAutomations,
  refreshPowerWatts,
  ruleIdForDevice,
} from './automations.js';
import {
  DEFAULT_DEVICE_BY_ID,
  DEFAULT_LIGHT_BRIGHTNESS,
  KNOWN_ROOM_IDS,
  KNOWN_RULE_IDS,
  cloneDevice,
  cloneEnergyState,
  cloneHomeState,
  createDefaultPersistedHome,
  fromLegacyRow,
  hydrateHomeState,
  toPersistedDocument,
  type PersistedHomeDocument,
} from './defaults.js';
import {
  DEFAULT_TEMP_STEP_C,
  stepRoomTemp,
  stepRoomTempCoupled,
  stepRoomsTempCoupled,
  type CoupledThermalInput,
  type MultiRoomThermalInput,
} from './physics.js';
import {
  validateDevicePatch,
  validateRulePatch,
  validateSimPatch,
  type RuleValidationResult,
  type SimValidationResult,
  type ValidationResult,
} from './validation.js';

export {
  DEFAULT_LIGHT_BRIGHTNESS,
  DEFAULT_TEMP_STEP_C,
  createDefaultPersistedHome,
  stepRoomTemp,
  stepRoomTempCoupled,
  stepRoomsTempCoupled,
  validateDevicePatch,
  validateRulePatch,
  validateSimPatch,
  type CoupledThermalInput,
  type MultiRoomThermalInput,
  type PersistedHomeDocument,
  type RuleValidationResult,
  type SimValidationResult,
  type ValidationResult,
};

export const TELEMETRY_MIGRATION_VERSION = 3;
export const INDEX_MIGRATION_VERSION = 4;
export const DEFAULT_MAX_SESSIONS = 500;
export const DEFAULT_SESSION_ID = 'default';
export const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

interface SessionEntry {
  state: HomeState;
  lastSeenAt: number;
  dirty: boolean;
}

export type UpdateDeviceResult =
  | { ok: true; state: HomeState }
  | { ok: false; status: 400 | 404; error: string };

export type UpdateSimResult =
  | { ok: true; state: HomeState }
  | { ok: false; status: 400; error: string };

export type ApplySceneResult =
  | { ok: true; state: HomeState }
  | { ok: false; status: 404; error: string };

export type UpdateRuleResult =
  | { ok: true; state: HomeState }
  | { ok: false; status: 400 | 404; error: string };

export type GetHistoryResult =
  | { ok: true; history: HistoryResponse }
  | { ok: false; status: 404; error: string };

export interface HomeStateStoreOptions {
  ambientTempC?: number;
  tempStepC?: number;
  sessionTtlMs?: number;
  simMinutesPerTick?: number;
  maxTelemetrySamples?: number;
  maxSessions?: number;
  legacySimplePhysics?: boolean;
  isSessionProtected?: (sessionId: string) => boolean;
}

export class HomeStateStore {
  private readonly db: DatabaseSync;
  private readonly sessions = new Map<string, SessionEntry>();
  private readonly ambientTempC: number;
  private readonly tempStepC: number;
  private readonly sessionTtlMs: number;
  private readonly simMinutesPerTick: number;
  private readonly maxTelemetrySamples: number;
  private readonly maxSessions: number;
  private readonly legacySimplePhysics: boolean;
  private readonly isSessionProtected: ((sessionId: string) => boolean) | undefined;
  private isClosed = false;
  private inTransaction = false;

  // Cached prepared statements initialized once after schema migration
  private readonly stmtSelectSession: StatementSync;
  private readonly stmtInsertSession: StatementSync;
  private readonly stmtUpdateSession: StatementSync;
  private readonly stmtTouchSession: StatementSync;
  private readonly stmtHasSession: StatementSync;
  private readonly stmtSelectExpiredSessions: StatementSync;
  private readonly stmtDeleteSession: StatementSync;
  private readonly stmtInsertTelemetry: StatementSync;
  private readonly stmtSelectHistory: StatementSync;
  private readonly stmtCapTelemetry: StatementSync;
  private readonly stmtDeleteSessionTelemetry: StatementSync;
  private readonly stmtSelectTelemetryRooms: StatementSync;

  constructor(dbPath: string, options?: HomeStateStoreOptions) {
    this.ambientTempC = options?.ambientTempC ?? DEFAULT_AMBIENT_TEMP_C;
    this.tempStepC = options?.tempStepC ?? DEFAULT_TEMP_STEP_C;
    this.sessionTtlMs = options?.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    this.simMinutesPerTick =
      options?.simMinutesPerTick ?? DEFAULT_SIM_MINUTES_PER_TICK;
    this.maxTelemetrySamples =
      options?.maxTelemetrySamples ?? DEFAULT_MAX_TELEMETRY_SAMPLES;
    this.maxSessions = options?.maxSessions ?? DEFAULT_MAX_SESSIONS;
    this.legacySimplePhysics = options?.legacySimplePhysics ?? false;
    this.isSessionProtected = options?.isSessionProtected;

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
    this.stmtInsertTelemetry = this.db.prepare(
      `INSERT OR REPLACE INTO telemetry_samples
         (session_id, room_id, sim_timestamp, room_temp_c, outdoor_temp_c)
       VALUES (?, ?, ?, ?, ?)`,
    );
    this.stmtSelectHistory = this.db.prepare(
      `SELECT room_id, sim_timestamp, room_temp_c, outdoor_temp_c
       FROM (
         SELECT room_id, sim_timestamp, room_temp_c, outdoor_temp_c
         FROM telemetry_samples
         WHERE session_id = ? AND room_id = ?
         ORDER BY sim_timestamp DESC
         LIMIT ?
       )
       ORDER BY sim_timestamp ASC`,
    );
    this.stmtCapTelemetry = this.db.prepare(
      `DELETE FROM telemetry_samples
       WHERE session_id = ? AND room_id = ? AND sim_timestamp NOT IN (
         SELECT sim_timestamp
         FROM telemetry_samples
         WHERE session_id = ? AND room_id = ?
         ORDER BY sim_timestamp DESC
         LIMIT ?
       )`,
    );
    this.stmtDeleteSessionTelemetry = this.db.prepare(
      `DELETE FROM telemetry_samples WHERE session_id = ?`,
    );
    this.stmtSelectTelemetryRooms = this.db.prepare(
      `SELECT session_id, room_id
       FROM telemetry_samples
       GROUP BY session_id, room_id
       HAVING COUNT(*) > ?`,
    );

    // Ensure default session is initialized immediately on startup
    this.ensureSession(DEFAULT_SESSION_ID);
  }

  private withTransaction<T>(fn: () => T): T {
    if (this.inTransaction) {
      return fn();
    }
    this.db.exec('BEGIN IMMEDIATE');
    this.inTransaction = true;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    } finally {
      this.inTransaction = false;
    }
  }

  private commitSessionState(
    sessionId: string,
    entry: SessionEntry,
    patch: Partial<
      Pick<
        HomeState,
        'rooms' | 'devices' | 'sim' | 'rules' | 'overrides' | 'activityLog' | 'energy'
      >
    >,
    nowMs: number,
    options?: { updateLastSeen?: boolean; persist?: boolean },
  ): HomeState {
    const updateLastSeen = options?.updateLastSeen ?? true;
    const persist = options?.persist ?? true;
    const next: HomeState = {
      schemaVersion: HOME_SCHEMA_VERSION,
      rooms: patch.rooms ?? entry.state.rooms.map((r) => ({ ...r })),
      devices: patch.devices ?? entry.state.devices.map(cloneDevice),
      sim: patch.sim ?? { ...entry.state.sim },
      rules: patch.rules ?? entry.state.rules.map((r) => ({ ...r })),
      overrides: patch.overrides ?? entry.state.overrides.map((o) => ({ ...o })),
      activityLog:
        patch.activityLog ?? entry.state.activityLog.map((e) => ({ ...e })),
      energy: patch.energy ?? cloneEnergyState(entry.state.energy),
      revision: entry.state.revision + 1,
      updatedAt: new Date(nowMs).toISOString(),
    };

    const nextLastSeen = updateLastSeen ? nowMs : entry.lastSeenAt;
    if (persist) {
      const persisted = toPersistedDocument(next);
      this.stmtUpdateSession.run(
        HOME_SCHEMA_VERSION,
        JSON.stringify(persisted),
        nextLastSeen,
        sessionId,
      );
      entry.dirty = false;
    } else {
      entry.dirty = true;
    }
    entry.state = next;
    entry.lastSeenAt = nextLastSeen;
    return next;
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

    const now = Date.now();
    if (!applied.has(HOME_SCHEMA_VERSION)) {
      this.withTransaction(() => {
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
      });
    }

    if (!applied.has(TELEMETRY_MIGRATION_VERSION)) {
      this.withTransaction(() => {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS telemetry_samples (
            session_id TEXT NOT NULL,
            room_id TEXT NOT NULL,
            sim_timestamp INTEGER NOT NULL,
            room_temp_c REAL NOT NULL,
            outdoor_temp_c REAL NOT NULL,
            PRIMARY KEY (session_id, room_id, sim_timestamp)
          );
        `);

        this.db
          .prepare(
            `INSERT OR IGNORE INTO schema_migrations (version, applied_at)
             VALUES (?, ?)`,
          )
          .run(TELEMETRY_MIGRATION_VERSION, now);
      });
    }

    if (!applied.has(INDEX_MIGRATION_VERSION)) {
      this.withTransaction(() => {
        this.db.exec(`
          CREATE INDEX IF NOT EXISTS idx_home_sessions_last_seen_at
          ON home_sessions (last_seen_at);
        `);

        this.db
          .prepare(
            `INSERT OR IGNORE INTO schema_migrations (version, applied_at)
             VALUES (?, ?)`,
          )
          .run(INDEX_MIGRATION_VERSION, now);
      });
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
      let parsed: PersistedHomeDocument | null = null;
      try {
        const raw = JSON.parse(row.state_json) as unknown;
        if (
          raw &&
          typeof raw === 'object' &&
          Array.isArray((raw as PersistedHomeDocument).rooms) &&
          Array.isArray((raw as PersistedHomeDocument).devices)
        ) {
          parsed = raw as PersistedHomeDocument;
        }
      } catch {
        parsed = null;
      }

      if (parsed) {
        state = hydrateHomeState(parsed, this.ambientTempC, nowMs);
        if (touch) {
          this.stmtTouchSession.run(nowMs, sessionId);
        }
      } else {
        // Reset corrupt persisted session document safely
        console.warn(`[store] Resetting corrupt session document for "${sessionId}".`);
        const doc = createDefaultPersistedHome(this.ambientTempC);
        this.stmtUpdateSession.run(
          HOME_SCHEMA_VERSION,
          JSON.stringify(doc),
          nowMs,
          sessionId,
        );
        state = hydrateHomeState(doc, this.ambientTempC, nowMs);
      }
    } else {
      const doc = createDefaultPersistedHome(this.ambientTempC);
      state = hydrateHomeState(doc, this.ambientTempC, nowMs);

      this.withTransaction(() => {
        // Enforce maxSessions cap by evicting oldest idle non-default, non-protected session
        if (this.sessions.size >= this.maxSessions && sessionId !== DEFAULT_SESSION_ID) {
          let oldestId: string | undefined;
          let oldestSeen = Infinity;
          for (const [id, s] of this.sessions.entries()) {
            if (id === DEFAULT_SESSION_ID) continue;
            if (this.isSessionProtected?.(id)) continue;
            if (s.lastSeenAt < oldestSeen) {
              oldestSeen = s.lastSeenAt;
              oldestId = id;
            }
          }
          if (oldestId) {
            this.stmtDeleteSessionTelemetry.run(oldestId);
            this.stmtDeleteSession.run(oldestId);
            this.sessions.delete(oldestId);
          }
        }

        this.stmtInsertSession.run(
          sessionId,
          HOME_SCHEMA_VERSION,
          JSON.stringify(doc),
          nowMs,
        );
        for (const room of state.rooms) {
          this.recordTelemetrySample(
            sessionId,
            room.id,
            state.sim.simTimeMin,
            room.roomTempC,
            state.sim.outdoorTempC,
          );
        }
      });
    }

    const entry: SessionEntry = { state, lastSeenAt: nowMs, dirty: false };
    this.sessions.set(sessionId, entry);
    return entry;
  }

  private recordTelemetrySample(
    sessionId: string,
    roomId: string,
    simTimestamp: number,
    roomTempC: number,
    outdoorTempC: number,
  ): void {
    this.stmtInsertTelemetry.run(
      sessionId,
      roomId,
      simTimestamp,
      roomTempC,
      outdoorTempC,
    );
    this.stmtCapTelemetry.run(
      sessionId,
      roomId,
      sessionId,
      roomId,
      this.maxTelemetrySamples,
    );
  }

  checkpointSession(sessionId: string = DEFAULT_SESSION_ID): void {
    const entry = this.sessions.get(sessionId);
    if (!entry || !entry.dirty) return;
    const persisted = toPersistedDocument(entry.state);
    this.stmtUpdateSession.run(
      HOME_SCHEMA_VERSION,
      JSON.stringify(persisted),
      entry.lastSeenAt,
      sessionId,
    );
    entry.dirty = false;
  }

  checkpointAllSessions(): void {
    let hasDirty = false;
    for (const entry of this.sessions.values()) {
      if (entry.dirty) {
        hasDirty = true;
        break;
      }
    }
    if (!hasDirty) return;

    this.withTransaction(() => {
      for (const sessionId of this.sessions.keys()) {
        this.checkpointSession(sessionId);
      }
    });
  }

  getHistory(
    roomId: string = BEDROOM_ROOM_ID,
    sessionId: string = DEFAULT_SESSION_ID,
  ): GetHistoryResult {
    if (!KNOWN_ROOM_IDS.has(roomId)) {
      return {
        ok: false,
        status: 404,
        error: `Unknown room: "${roomId}".`,
      };
    }

    this.ensureSession(sessionId, Date.now(), true);

    const rows = this.stmtSelectHistory.all(
      sessionId,
      roomId,
      this.maxTelemetrySamples,
    ) as Array<{
      room_id: string;
      sim_timestamp: number;
      room_temp_c: number;
      outdoor_temp_c: number;
    }>;

    const samples: TelemetrySample[] = rows.map((row) => ({
      roomId: row.room_id,
      simTimestamp: row.sim_timestamp,
      roomTempC: row.room_temp_c,
      outdoorTempC: row.outdoor_temp_c,
    }));

    return { ok: true, history: { roomId, samples } };
  }

  getTelemetryRowCount(sessionId: string, roomId?: string): number {
    if (roomId !== undefined) {
      const row = this.db
        .prepare(
          'SELECT COUNT(*) as count FROM telemetry_samples WHERE session_id = ? AND room_id = ?',
        )
        .get(sessionId, roomId) as { count: number };
      return row.count;
    }
    const row = this.db
      .prepare('SELECT COUNT(*) as count FROM telemetry_samples WHERE session_id = ?')
      .get(sessionId) as { count: number };
    return row.count;
  }

  updateSim(
    body: unknown,
    sessionId: string = DEFAULT_SESSION_ID,
  ): UpdateSimResult {
    const nowMs = Date.now();
    const validation = validateSimPatch(body);
    if (!validation.ok) {
      return { ok: false, status: 400, error: validation.error };
    }

    const entry = this.ensureSession(sessionId, nowMs, false);
    const nextSim: SimState = {
      ...entry.state.sim,
      ...(validation.patch.speed !== undefined
        ? { speed: validation.patch.speed }
        : {}),
    };
    const next = this.commitSessionState(
      sessionId,
      entry,
      { sim: nextSim },
      nowMs,
    );
    return { ok: true, state: cloneHomeState(next) };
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
    const defaultDevice = DEFAULT_DEVICE_BY_ID.get(deviceId);
    if (!defaultDevice) {
      return {
        ok: false,
        status: 404,
        error: `Unknown device: "${deviceId}".`,
      };
    }
    const preValidation = validateDevicePatch(defaultDevice, body);
    if (!preValidation.ok) {
      return {
        ok: false,
        status: 400,
        error: preValidation.error,
      };
    }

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
    const updatedDevice = applyDevicePatch(currentDevice, preValidation.patch);
    const nextDevices = entry.state.devices.map((device, index) =>
      index === deviceIndex ? updatedDevice : cloneDevice(device),
    );

    const nextOverrides = entry.state.overrides
      .filter((o) => o.untilSimTimeMin > entry.state.sim.simTimeMin)
      .map((o) => ({ ...o }));
    let nextActivityLog = entry.state.activityLog.map((e) => ({ ...e }));
    const governedRuleId = ruleIdForDevice(currentDevice);
    if (governedRuleId) {
      const governedRule = entry.state.rules.find(
        (r) => r.id === governedRuleId && r.enabled,
      );
      if (governedRule) {
        const filtered = nextOverrides.filter((o) => o.deviceId !== deviceId);
        filtered.push({
          deviceId,
          ruleId: governedRuleId,
          untilSimTimeMin:
            entry.state.sim.simTimeMin + MANUAL_OVERRIDE_COOLDOWN_SIM_MIN,
        });
        nextOverrides.length = 0;
        nextOverrides.push(...filtered);
        nextActivityLog = appendActivityLog(nextActivityLog, {
          simTimeMin: entry.state.sim.simTimeMin,
          source: 'user',
          ruleId: governedRuleId,
          summary: `Manual override on ${currentDevice.label} paused "${governedRule.name}" for ${MANUAL_OVERRIDE_COOLDOWN_SIM_MIN}m`,
        });
      }
    }

    const nextRooms = entry.state.rooms.map((room) => ({ ...room }));
    const nextEnergy = refreshPowerWatts(
      entry.state.energy,
      nextRooms,
      nextDevices,
    );

    const next = this.commitSessionState(
      sessionId,
      entry,
      {
        rooms: nextRooms,
        devices: nextDevices,
        overrides: nextOverrides,
        activityLog: nextActivityLog,
        energy: nextEnergy,
      },
      nowMs,
    );
    return { ok: true, state: cloneHomeState(next) };
  }

  applyScene(
    sceneId: string,
    sessionId: string = DEFAULT_SESSION_ID,
  ): ApplySceneResult {
    const scene = BUILT_IN_SCENES.find((s) => s.id === sceneId);
    if (!scene) {
      return {
        ok: false,
        status: 404,
        error: `Unknown scene: "${sceneId}".`,
      };
    }

    const nowMs = Date.now();
    const entry = this.ensureSession(sessionId, nowMs, false);
    const updateMap = new Map(scene.updates.map((u) => [u.deviceId, u.patch]));

    const nextDevices = entry.state.devices.map((device) => {
      const patch = updateMap.get(device.id);
      if (!patch) return cloneDevice(device);
      return applyDevicePatch(device, patch);
    });

    const nextOverrides = entry.state.overrides
      .filter((o) => o.untilSimTimeMin > entry.state.sim.simTimeMin)
      .map((o) => ({ ...o }));
    for (const update of scene.updates) {
      const device = nextDevices.find((d) => d.id === update.deviceId);
      if (!device) continue;
      const governedRuleId = ruleIdForDevice(device);
      if (!governedRuleId) continue;
      const ruleEnabled = entry.state.rules.some(
        (r) => r.id === governedRuleId && r.enabled,
      );
      if (!ruleEnabled) continue;
      const idx = nextOverrides.findIndex((o) => o.deviceId === device.id);
      const overrideEntry: DeviceOverride = {
        deviceId: device.id,
        ruleId: governedRuleId,
        untilSimTimeMin:
          entry.state.sim.simTimeMin + MANUAL_OVERRIDE_COOLDOWN_SIM_MIN,
      };
      if (idx >= 0) {
        nextOverrides[idx] = overrideEntry;
      } else {
        nextOverrides.push(overrideEntry);
      }
    }

    const nextRooms = entry.state.rooms.map((room) => ({ ...room }));
    const nextEnergy = refreshPowerWatts(
      entry.state.energy,
      nextRooms,
      nextDevices,
    );
    const nextActivityLog = appendActivityLog(entry.state.activityLog, {
      simTimeMin: entry.state.sim.simTimeMin,
      source: 'scene',
      sceneId: scene.id as SceneId,
      summary: `Applied scene "${scene.name}" (${scene.description})`,
    });

    const next = this.commitSessionState(
      sessionId,
      entry,
      {
        rooms: nextRooms,
        devices: nextDevices,
        overrides: nextOverrides,
        activityLog: nextActivityLog,
        energy: nextEnergy,
      },
      nowMs,
    );
    return { ok: true, state: cloneHomeState(next) };
  }

  updateRule(
    ruleId: string,
    body: unknown,
    sessionId: string = DEFAULT_SESSION_ID,
  ): UpdateRuleResult {
    if (!KNOWN_RULE_IDS.has(ruleId)) {
      return {
        ok: false,
        status: 404,
        error: `Unknown rule: "${ruleId}".`,
      };
    }

    const validation = validateRulePatch(body);
    if (!validation.ok) {
      return {
        ok: false,
        status: 400,
        error: validation.error,
      };
    }

    const nowMs = Date.now();
    const entry = this.ensureSession(sessionId, nowMs, false);
    const ruleIndex = entry.state.rules.findIndex((r) => r.id === ruleId);
    if (ruleIndex === -1) {
      return {
        ok: false,
        status: 404,
        error: `Unknown rule: "${ruleId}".`,
      };
    }

    const targetRule = entry.state.rules[ruleIndex]!;
    const nextRules = entry.state.rules.map((rule, index) =>
      index === ruleIndex ? { ...rule, enabled: validation.enabled } : { ...rule },
    );

    const nextOverrides = validation.enabled
      ? entry.state.overrides
          .filter((o) => o.untilSimTimeMin > entry.state.sim.simTimeMin)
          .map((o) => ({ ...o }))
      : entry.state.overrides
          .filter(
            (o) =>
              o.ruleId !== ruleId &&
              o.untilSimTimeMin > entry.state.sim.simTimeMin,
          )
          .map((o) => ({ ...o }));

    const nextActivityLog = appendActivityLog(entry.state.activityLog, {
      simTimeMin: entry.state.sim.simTimeMin,
      source: 'user',
      ruleId: targetRule.id,
      summary: `${validation.enabled ? 'Enabled' : 'Disabled'} automation rule "${targetRule.name}"`,
    });

    const next = this.commitSessionState(
      sessionId,
      entry,
      {
        rules: nextRules,
        overrides: nextOverrides,
        activityLog: nextActivityLog,
      },
      nowMs,
    );
    return { ok: true, state: cloneHomeState(next) };
  }

  tickTemperature(
    sessionId: string = DEFAULT_SESSION_ID,
  ): { changed: boolean; state: HomeState } {
    const nowMs = Date.now();
    const entry = this.ensureSession(sessionId, nowMs, false);
    const bedroomIndex = entry.state.rooms.findIndex((r) => r.id === BEDROOM_ROOM_ID);
    if (bedroomIndex === -1) {
      return { changed: false, state: cloneHomeState(entry.state) };
    }

    const bedroom = entry.state.rooms[bedroomIndex]!;
    const ac = findRoomDevice(entry.state.devices, BEDROOM_ROOM_ID, 'ac');

    if (this.legacySimplePhysics) {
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
      const next = this.commitSessionState(
        sessionId,
        entry,
        { rooms: nextRooms },
        nowMs,
        { updateLastSeen: false, persist: false },
      );
      return { changed: true, state: cloneHomeState(next) };
    }

    const deltaSimMinutes = entry.state.sim.speed * this.simMinutesPerTick;
    const prevSimTimeMin = entry.state.sim.simTimeMin;
    const nextSimTimeMin = prevSimTimeMin + deltaSimMinutes;
    const nextOutdoorTempC = computeOutdoorTempC(nextSimTimeMin);

    const doorDevices = entry.state.devices.filter(
      (d): d is DoorSensorDevice => d.type === 'door_sensor',
    );
    const nextTemps = stepRoomsTempCoupled({
      rooms: entry.state.rooms.map((room) => {
        const roomAc = findRoomDevice(entry.state.devices, room.id, 'ac');
        const roomBlind = findRoomDevice(entry.state.devices, room.id, 'blind');
        return {
          id: room.id,
          currentTempC: room.roomTempC,
          acOn: roomAc?.on ?? false,
          acTargetTempC: roomAc?.targetTempC ?? this.ambientTempC,
          blindState: roomBlind?.state ?? 'closed',
        };
      }),
      doors: doorDevices.map((d) => ({
        state: d.state,
        connectsRoomIds: [d.connectsRoomIds[0], d.connectsRoomIds[1]],
      })),
      simTimeMin: prevSimTimeMin,
      deltaSimMinutes,
    });

    const nextRooms = entry.state.rooms.map((room) => ({
      ...room,
      roomTempC: nextTemps[room.id] ?? room.roomTempC,
    }));
    const nextSim: SimState = {
      simTimeMin: nextSimTimeMin,
      speed: entry.state.sim.speed,
      outdoorTempC: nextOutdoorTempC,
    };

    const automationResult = evaluateAutomations({
      rooms: nextRooms,
      devices: entry.state.devices,
      rules: entry.state.rules,
      overrides: entry.state.overrides,
      activityLog: entry.state.activityLog,
      nextSimTimeMin,
      nextOutdoorTempC,
    });

    // Accrue kWh from the pre-rule devices that actually ran during this interval,
    // then refresh live wattage to reflect any automation transitions.
    const accruedEnergy = advanceEnergyState(
      entry.state.energy,
      nextRooms,
      entry.state.devices,
      nextSimTimeMin,
      deltaSimMinutes,
    );
    const nextEnergy = refreshPowerWatts(
      accruedEnergy,
      nextRooms,
      automationResult.devices,
    );

    const nextState = this.withTransaction(() => {
      for (const room of nextRooms) {
        this.recordTelemetrySample(
          sessionId,
          room.id,
          nextSimTimeMin,
          room.roomTempC,
          nextOutdoorTempC,
        );
      }
      return this.commitSessionState(
        sessionId,
        entry,
        {
          rooms: nextRooms,
          devices: automationResult.devices,
          sim: nextSim,
          overrides: automationResult.overrides,
          activityLog: automationResult.activityLog,
          energy: nextEnergy,
        },
        nowMs,
        { updateLastSeen: false, persist: true },
      );
    });

    return { changed: true, state: cloneHomeState(nextState) };
  }

  tickAllSessions(): Array<{
    sessionId: string;
    changed: boolean;
    state: HomeState;
  }> {
    return this.withTransaction(() => {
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
    });
  }

  hasSessionInDb(sessionId: string): boolean {
    const row = this.stmtHasSession.get(sessionId);
    return row !== undefined;
  }

  touchSession(sessionId: string, nowMs: number = Date.now()): void {
    this.ensureSession(sessionId, nowMs, true);
  }

  touchExistingSession(sessionId: string, nowMs: number = Date.now()): boolean {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      existing.lastSeenAt = nowMs;
      this.stmtTouchSession.run(nowMs, sessionId);
      return true;
    }
    if (this.hasSessionInDb(sessionId)) {
      this.stmtTouchSession.run(nowMs, sessionId);
      return true;
    }
    return false;
  }

  ping(): boolean {
    if (this.isClosed) return false;
    try {
      this.db.prepare('SELECT 1').get();
      return true;
    } catch {
      return false;
    }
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

    const pruned = Array.from(prunedSet);
    this.withTransaction(() => {
      for (const sessionId of pruned) {
        this.stmtDeleteSessionTelemetry.run(sessionId);
        this.stmtDeleteSession.run(sessionId);
        this.sessions.delete(sessionId);
      }

      // Enforce per-session, per-room telemetry retention cap only for over-cap groups
      const roomsWithTelemetry = this.stmtSelectTelemetryRooms.all(
        this.maxTelemetrySamples,
      ) as Array<{
        session_id: string;
        room_id: string;
      }>;
      for (const row of roomsWithTelemetry) {
        this.stmtCapTelemetry.run(
          row.session_id,
          row.room_id,
          row.session_id,
          row.room_id,
          this.maxTelemetrySamples,
        );
      }
    });

    return pruned;
  }

  close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.checkpointAllSessions();
    this.db.close();
  }
}
