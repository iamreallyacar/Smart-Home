import {
  AC_MAX_TEMP_C,
  AC_MIN_TEMP_C,
  LIGHT_MAX_BRIGHTNESS,
  LIGHT_MIN_BRIGHTNESS,
  SIM_SPEEDS,
  type AcPatch,
  type BlindPatch,
  type Device,
  type DevicePatch,
  type DimmableLightPatch,
  type DoorSensorPatch,
  type SimPatch,
  type SimSpeed,
} from '@smart-home/shared';

export function isValidSimSpeed(value: unknown): value is SimSpeed {
  return (
    typeof value === 'number' &&
    (SIM_SPEEDS as readonly number[]).includes(value)
  );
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

export type RuleValidationResult =
  | { ok: true; enabled: boolean }
  | { ok: false; error: string };

export function validateRulePatch(body: unknown): RuleValidationResult {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }
  const record = body as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0) {
    return { ok: false, error: 'Request body must include "enabled".' };
  }
  for (const key of keys) {
    if (key !== 'enabled') {
      return { ok: false, error: `Unknown or read-only field: "${key}".` };
    }
  }
  if (typeof record.enabled !== 'boolean') {
    return { ok: false, error: '"enabled" must be a boolean.' };
  }
  return { ok: true, enabled: record.enabled };
}
