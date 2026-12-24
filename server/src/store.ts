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
  private state: HomeState;
  private readonly ambientTempC: number;
  private readonly tempStepC: number;

  constructor(
    dbPath: string,
    options?: { ambientTempC?: number; tempStepC?: number },
  ) {
    this.ambientTempC = options?.ambientTempC ?? DEFAULT_AMBIENT_TEMP_C;
    this.tempStepC = options?.tempStepC ?? DEFAULT_TEMP_STEP_C;

    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }

    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS appliance_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        light_on INTEGER NOT NULL,
        ac_on INTEGER NOT NULL,
        ac_target_temp_c REAL NOT NULL,
        blind_state TEXT NOT NULL CHECK (blind_state IN ('open', 'closed'))
      );
    `);

    const row = this.db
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

    if (row) {
      this.state = {
        lightOn: Boolean(row.light_on),
        acOn: Boolean(row.ac_on),
        acTargetTempC: row.ac_target_temp_c,
        blindState: row.blind_state,
        roomTempC: this.ambientTempC,
        revision: 0,
        updatedAt: new Date().toISOString(),
      };
    } else {
      this.db
        .prepare(
          `INSERT INTO appliance_state (id, light_on, ac_on, ac_target_temp_c, blind_state)
           VALUES (1, ?, ?, ?, ?)`,
        )
        .run(
          DEFAULT_APPLIANCE_STATE.lightOn ? 1 : 0,
          DEFAULT_APPLIANCE_STATE.acOn ? 1 : 0,
          DEFAULT_APPLIANCE_STATE.acTargetTempC,
          DEFAULT_APPLIANCE_STATE.blindState,
        );

      this.state = {
        ...DEFAULT_APPLIANCE_STATE,
        roomTempC: this.ambientTempC,
        revision: 0,
        updatedAt: new Date().toISOString(),
      };
    }
  }

  getState(): HomeState {
    return { ...this.state };
  }

  applyPatch(patch: PatchHomeStateRequest): HomeState {
    const next: HomeState = {
      ...this.state,
      ...(patch.lightOn !== undefined ? { lightOn: patch.lightOn } : {}),
      ...(patch.acOn !== undefined ? { acOn: patch.acOn } : {}),
      ...(patch.acTargetTempC !== undefined
        ? { acTargetTempC: patch.acTargetTempC }
        : {}),
      ...(patch.blindState !== undefined ? { blindState: patch.blindState } : {}),
      revision: this.state.revision + 1,
      updatedAt: new Date().toISOString(),
    };

    this.db
      .prepare(
        `UPDATE appliance_state
         SET light_on = ?, ac_on = ?, ac_target_temp_c = ?, blind_state = ?
         WHERE id = 1`,
      )
      .run(
        next.lightOn ? 1 : 0,
        next.acOn ? 1 : 0,
        next.acTargetTempC,
        next.blindState,
      );

    this.state = next;
    return this.getState();
  }

  tickTemperature(): { changed: boolean; state: HomeState } {
    const nextTemp = stepRoomTemp(
      this.state.roomTempC,
      this.state.acOn,
      this.state.acTargetTempC,
      this.ambientTempC,
      this.tempStepC,
    );

    if (nextTemp === this.state.roomTempC) {
      return { changed: false, state: this.getState() };
    }

    this.state = {
      ...this.state,
      roomTempC: nextTemp,
      revision: this.state.revision + 1,
      updatedAt: new Date().toISOString(),
    };

    return { changed: true, state: this.getState() };
  }

  close(): void {
    this.db.close();
  }
}
