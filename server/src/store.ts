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
  CONNECTING_DOOR_ID,
  DEFAULT_AMBIENT_TEMP_C,
  DEFAULT_MAX_TELEMETRY_SAMPLES,
  DEFAULT_SIM_MINUTES_PER_TICK,
  DEFAULT_SIM_START_MINUTES,
  HOME_SCHEMA_VERSION,
  LIGHT_MAX_BRIGHTNESS,
  LIGHT_MIN_BRIGHTNESS,
  LIVING_AC_ID,
  LIVING_BLIND_ID,
  LIVING_LIGHT_ID,
  LIVING_ROOM_ID,
  ROOM_MAX_TEMP_C,
  ROOM_MIN_TEMP_C,
  SIM_SPEEDS,
  computeOutdoorTempC,
  computeSolarFactor,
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
  type DoorState,
  type HistoryResponse,
  type HomeState,
  type RoomState,
  type SimPatch,
  type SimSpeed,
  type SimState,
  type TelemetrySample,
} from '@smart-home/shared';

export const TELEMETRY_MIGRATION_VERSION = 3;

export interface PersistedHomeDocument {
  schemaVersion: number;
  rooms: Array<{
    id: string;
    name: string;
    roomTempC?: number;
  }>;
  devices: Device[];
  sim?: {
    simTimeMin: number;
    speed: SimSpeed;
  };
}

export const DEFAULT_TEMP_STEP_C = 0.5;
export const DEFAULT_SESSION_ID = 'default';
export const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_LIGHT_BRIGHTNESS = 100;

function isValidSimSpeed(value: unknown): value is SimSpeed {
  return (
    typeof value === 'number' &&
    (SIM_SPEEDS as readonly number[]).includes(value)
  );
}

function clampRoomTemp(tempC: number): number {
  return Math.min(ROOM_MAX_TEMP_C, Math.max(ROOM_MIN_TEMP_C, tempC));
}

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

export function createDefaultPersistedHome(
  ambientTempC: number = DEFAULT_AMBIENT_TEMP_C,
): PersistedHomeDocument {
  return {
    schemaVersion: HOME_SCHEMA_VERSION,
    rooms: [
      {
        id: BEDROOM_ROOM_ID,
        name: 'Bedroom',
        roomTempC: ambientTempC,
      },
      {
        id: LIVING_ROOM_ID,
        name: 'Living Room',
        roomTempC: ambientTempC,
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
      {
        id: LIVING_LIGHT_ID,
        roomId: LIVING_ROOM_ID,
        type: 'light_dimmable',
        label: 'Living Light',
        on: false,
        brightness: DEFAULT_LIGHT_BRIGHTNESS,
      },
      {
        id: LIVING_AC_ID,
        roomId: LIVING_ROOM_ID,
        type: 'ac',
        label: 'Living AC',
        on: false,
        targetTempC: 23,
      },
      {
        id: LIVING_BLIND_ID,
        roomId: LIVING_ROOM_ID,
        type: 'blind',
        label: 'Living Blind',
        state: 'open',
      },
      {
        id: CONNECTING_DOOR_ID,
        roomId: BEDROOM_ROOM_ID,
        type: 'door_sensor',
        label: 'Connecting Door',
        state: 'closed',
        connectsRoomIds: [BEDROOM_ROOM_ID, LIVING_ROOM_ID],
      },
    ],
    sim: {
      simTimeMin: DEFAULT_SIM_START_MINUTES,
      speed: 1,
    },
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
    sim: { ...state.sim },
  };
}

function toPersistedDocument(state: HomeState): PersistedHomeDocument {
  return {
    schemaVersion: HOME_SCHEMA_VERSION,
    rooms: state.rooms.map((room) => ({
      id: room.id,
      name: room.name,
      roomTempC: room.roomTempC,
    })),
    devices: state.devices.map(cloneDevice),
    sim: {
      simTimeMin: state.sim.simTimeMin,
      speed: state.sim.speed,
    },
  };
}

function hydrateHomeState(
  doc: PersistedHomeDocument,
  ambientTempC: number,
  nowMs: number,
): HomeState {
  const simTimeMin =
    doc.sim && Number.isFinite(doc.sim.simTimeMin) && doc.sim.simTimeMin >= 0
      ? Math.floor(doc.sim.simTimeMin)
      : DEFAULT_SIM_START_MINUTES;
  const speed: SimSpeed =
    doc.sim && isValidSimSpeed(doc.sim.speed) ? doc.sim.speed : 1;
  const sim: SimState = {
    simTimeMin,
    speed,
    outdoorTempC: computeOutdoorTempC(simTimeMin),
  };
  const defaults = createDefaultPersistedHome(ambientTempC);
  const rooms: RoomState[] = doc.rooms.map((room) => ({
    id: room.id,
    name: room.name,
    roomTempC:
      typeof room.roomTempC === 'number' && Number.isFinite(room.roomTempC)
        ? roundToTenth(clampRoomTemp(room.roomTempC))
        : ambientTempC,
  }));
  const existingRoomIds = new Set(rooms.map((r) => r.id));
  for (const defaultRoom of defaults.rooms) {
    if (!existingRoomIds.has(defaultRoom.id)) {
      rooms.push({
        id: defaultRoom.id,
        name: defaultRoom.name,
        roomTempC: defaultRoom.roomTempC ?? ambientTempC,
      });
    }
  }

  const devices: Device[] = doc.devices.map(cloneDevice);
  const existingDeviceIds = new Set(devices.map((d) => d.id));
  for (const defaultDevice of defaults.devices) {
    if (!existingDeviceIds.has(defaultDevice.id)) {
      devices.push(cloneDevice(defaultDevice));
    }
  }

  return {
    schemaVersion: HOME_SCHEMA_VERSION,
    rooms,
    devices,
    sim,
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

export type SimValidationResult =
  | { ok: true; patch: SimPatch }
  | { ok: false; error: string };

export function validateSimPatch(body: unknown): SimValidationResult {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const record = body as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0) {
    return { ok: false, error: 'Request body must include at least one field to update.' };
  }
  for (const key of keys) {
    if (key !== 'speed') {
      return { ok: false, error: `Unknown or read-only field: "${key}".` };
    }
  }
  if (!isValidSimSpeed(record.speed)) {
    return {
      ok: false,
      error: `"speed" must be one of ${SIM_SPEEDS.join(', ')}.`,
    };
  }
  return { ok: true, patch: { speed: record.speed } };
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
  if (currentTempC < target) {
    return Math.min(target, roundToTenth(currentTempC + stepC));
  }
  return Math.max(target, roundToTenth(currentTempC - stepC));
}

export interface CoupledThermalInput {
  currentTempC: number;
  acOn: boolean;
  acTargetTempC: number;
  blindState: BlindState;
  simTimeMin: number;
  deltaSimMinutes: number;
}

const DRIFT_RATE_PER_MIN = 0.03;
const SOLAR_AMBIENT_OFFSET_C = 2.5;
const AC_COOL_RATE_CLOSED_PER_MIN = 0.25;
const AC_OPEN_BLIND_EFFICIENCY = 0.68;
const AC_SOLAR_OPPOSITION_PER_MIN = 0.04;
const DOOR_BLEED_RATE_PER_MIN = 0.06;

function advanceSingleRoomTemp(
  temp: number,
  acOn: boolean,
  acTargetTempC: number,
  blindState: BlindState,
  tMin: number,
  dt: number,
): number {
  const outdoorTempC = computeOutdoorTempC(tMin);
  const solarFactor = computeSolarFactor(tMin);
  const blindOpen = blindState === 'open';
  let next = temp;

  if (acOn) {
    const rate =
      AC_COOL_RATE_CLOSED_PER_MIN * (blindOpen ? AC_OPEN_BLIND_EFFICIENCY : 1);
    const maxDelta = rate * dt;
    const diff = acTargetTempC - next;
    if (Math.abs(diff) <= maxDelta) {
      next = acTargetTempC;
    } else {
      next += Math.sign(diff) * maxDelta;
    }
    if (blindOpen && solarFactor > 0) {
      // Daytime solar gain pushes temperature upward against AC cooling
      next += AC_SOLAR_OPPOSITION_PER_MIN * solarFactor * dt;
    }
  } else {
    const effectiveAmbient =
      outdoorTempC + (blindOpen ? SOLAR_AMBIENT_OFFSET_C * solarFactor : 0);
    const driftAlpha = 1 - Math.exp(-DRIFT_RATE_PER_MIN * dt);
    next += (effectiveAmbient - next) * driftAlpha;
  }

  return clampRoomTemp(next);
}

export function stepRoomTempCoupled(input: CoupledThermalInput): number {
  const steps = Math.max(1, Math.ceil(input.deltaSimMinutes));
  const dt = input.deltaSimMinutes / steps;
  let temp = input.currentTempC;

  for (let i = 0; i < steps; i++) {
    const tMin = input.simTimeMin + i * dt;
    temp = advanceSingleRoomTemp(
      temp,
      input.acOn,
      input.acTargetTempC,
      input.blindState,
      tMin,
      dt,
    );
  }

  return roundToTenth(clampRoomTemp(temp));
}

export interface MultiRoomThermalInput {
  rooms: Array<{
    id: string;
    currentTempC: number;
    acOn: boolean;
    acTargetTempC: number;
    blindState: BlindState;
  }>;
  doors: Array<{
    state: DoorState;
    connectsRoomIds: [string, string];
  }>;
  simTimeMin: number;
  deltaSimMinutes: number;
}

export function stepRoomsTempCoupled(
  input: MultiRoomThermalInput,
): Record<string, number> {
  const steps = Math.max(1, Math.ceil(input.deltaSimMinutes));
  const dt = input.deltaSimMinutes / steps;
  const temps = new Map<string, number>();
  for (const room of input.rooms) {
    temps.set(room.id, room.currentTempC);
  }

  const bleedAlpha = 0.5 * (1 - Math.exp(-DOOR_BLEED_RATE_PER_MIN * dt));

  for (let i = 0; i < steps; i++) {
    const tMin = input.simTimeMin + i * dt;
    for (const room of input.rooms) {
      const current = temps.get(room.id)!;
      temps.set(
        room.id,
        advanceSingleRoomTemp(
          current,
          room.acOn,
          room.acTargetTempC,
          room.blindState,
          tMin,
          dt,
        ),
      );
    }

    // Apply symmetric inter-room heat bleed across open connecting doors
    for (const door of input.doors) {
      if (door.state !== 'open') continue;
      const [roomA, roomB] = door.connectsRoomIds;
      const tempA = temps.get(roomA);
      const tempB = temps.get(roomB);
      if (tempA === undefined || tempB === undefined) continue;
      const bleed = (tempB - tempA) * bleedAlpha;
      temps.set(roomA, clampRoomTemp(tempA + bleed));
      temps.set(roomB, clampRoomTemp(tempB - bleed));
    }
  }

  const result: Record<string, number> = {};
  for (const [roomId, temp] of temps.entries()) {
    result[roomId] = roundToTenth(clampRoomTemp(temp));
  }
  return result;
}

export type UpdateDeviceResult =
  | { ok: true; state: HomeState }
  | { ok: false; status: 400 | 404; error: string };

export type UpdateSimResult =
  | { ok: true; state: HomeState }
  | { ok: false; status: 400; error: string };

export type GetHistoryResult =
  | { ok: true; history: HistoryResponse }
  | { ok: false; status: 404; error: string };

export class HomeStateStore {
  private readonly db: DatabaseSync;
  private readonly sessions = new Map<string, SessionEntry>();
  private readonly ambientTempC: number;
  private readonly tempStepC: number;
  private readonly sessionTtlMs: number;
  private readonly simMinutesPerTick: number;
  private readonly maxTelemetrySamples: number;
  private readonly legacySimplePhysics: boolean;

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

  constructor(
    dbPath: string,
    options?: {
      ambientTempC?: number;
      tempStepC?: number;
      sessionTtlMs?: number;
      simMinutesPerTick?: number;
      maxTelemetrySamples?: number;
      legacySimplePhysics?: boolean;
    },
  ) {
    this.ambientTempC = options?.ambientTempC ?? DEFAULT_AMBIENT_TEMP_C;
    this.tempStepC = options?.tempStepC ?? DEFAULT_TEMP_STEP_C;
    this.sessionTtlMs = options?.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
    this.simMinutesPerTick =
      options?.simMinutesPerTick ?? DEFAULT_SIM_MINUTES_PER_TICK;
    this.maxTelemetrySamples =
      options?.maxTelemetrySamples ?? DEFAULT_MAX_TELEMETRY_SAMPLES;
    this.legacySimplePhysics = options?.legacySimplePhysics ?? false;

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
      `SELECT DISTINCT session_id, room_id FROM telemetry_samples`,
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

    const now = Date.now();
    if (!applied.has(HOME_SCHEMA_VERSION)) {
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

    if (!applied.has(TELEMETRY_MIGRATION_VERSION)) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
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

        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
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
      const doc = createDefaultPersistedHome(this.ambientTempC);
      this.stmtInsertSession.run(
        sessionId,
        HOME_SCHEMA_VERSION,
        JSON.stringify(doc),
        nowMs,
      );
      state = hydrateHomeState(doc, this.ambientTempC, nowMs);
      for (const room of state.rooms) {
        this.recordTelemetrySample(
          sessionId,
          room.id,
          state.sim.simTimeMin,
          room.roomTempC,
          state.sim.outdoorTempC,
        );
      }
    }

    const entry: SessionEntry = { state, lastSeenAt: nowMs };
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
    if (!entry) return;
    const persisted = toPersistedDocument(entry.state);
    this.stmtUpdateSession.run(
      HOME_SCHEMA_VERSION,
      JSON.stringify(persisted),
      entry.lastSeenAt,
      sessionId,
    );
  }

  checkpointAllSessions(): void {
    for (const sessionId of this.sessions.keys()) {
      this.checkpointSession(sessionId);
    }
  }

  getHistory(
    roomId: string = BEDROOM_ROOM_ID,
    sessionId: string = DEFAULT_SESSION_ID,
  ): GetHistoryResult {
    const entry = this.ensureSession(sessionId, Date.now(), true);
    if (!entry.state.rooms.some((r) => r.id === roomId)) {
      return {
        ok: false,
        status: 404,
        error: `Unknown room: "${roomId}".`,
      };
    }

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
    const next: HomeState = {
      ...entry.state,
      rooms: entry.state.rooms.map((r) => ({ ...r })),
      devices: entry.state.devices.map(cloneDevice),
      sim: nextSim,
      revision: entry.state.revision + 1,
      updatedAt: new Date(nowMs).toISOString(),
    };

    entry.state = next;
    entry.lastSeenAt = nowMs;
    this.checkpointSession(sessionId);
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
      sim: { ...entry.state.sim },
      revision: entry.state.revision + 1,
      updatedAt: new Date(nowMs).toISOString(),
    };

    entry.state = next;
    entry.lastSeenAt = nowMs;
    this.checkpointSession(sessionId);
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
    const ac = entry.state.devices.find(
      (d): d is AcDevice => d.roomId === BEDROOM_ROOM_ID && d.type === 'ac',
    );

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
      entry.state = {
        ...entry.state,
        rooms: nextRooms,
        revision: entry.state.revision + 1,
        updatedAt: new Date(nowMs).toISOString(),
      };
      return { changed: true, state: cloneHomeState(entry.state) };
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
        const roomAc = entry.state.devices.find(
          (d): d is AcDevice => d.roomId === room.id && d.type === 'ac',
        );
        const roomBlind = entry.state.devices.find(
          (d): d is BlindDevice => d.roomId === room.id && d.type === 'blind',
        );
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

    entry.state = {
      ...entry.state,
      rooms: nextRooms,
      sim: nextSim,
      revision: entry.state.revision + 1,
      updatedAt: new Date(nowMs).toISOString(),
    };

    for (const room of entry.state.rooms) {
      this.recordTelemetrySample(
        sessionId,
        room.id,
        nextSimTimeMin,
        room.roomTempC,
        nextOutdoorTempC,
      );
    }
    this.checkpointSession(sessionId);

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

    const pruned = Array.from(prunedSet);
    if (pruned.length > 0) {
      for (const sessionId of pruned) {
        this.stmtDeleteSessionTelemetry.run(sessionId);
        this.stmtDeleteSession.run(sessionId);
        this.sessions.delete(sessionId);
      }
    }

    // Enforce per-session, per-room telemetry retention cap during prune sweeps
    const roomsWithTelemetry = this.stmtSelectTelemetryRooms.all() as Array<{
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

    return pruned;
  }

  close(): void {
    this.checkpointAllSessions();
    this.db.close();
  }
}
