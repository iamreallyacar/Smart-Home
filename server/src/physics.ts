import {
  DEFAULT_AMBIENT_TEMP_C,
  ROOM_MAX_TEMP_C,
  ROOM_MIN_TEMP_C,
  computeOutdoorTempC,
  computeSolarFactor,
  type BlindState,
  type DoorState,
} from '@smart-home/shared';

export const DEFAULT_TEMP_STEP_C = 0.5;

const DRIFT_RATE_PER_MIN = 0.03;
const SOLAR_AMBIENT_OFFSET_C = 2.5;
const AC_COOL_RATE_CLOSED_PER_MIN = 0.25;
const AC_OPEN_BLIND_EFFICIENCY = 0.68;
const AC_SOLAR_OPPOSITION_PER_MIN = 0.04;
const DOOR_BLEED_RATE_PER_MIN = 0.06;

export function clampRoomTemp(tempC: number): number {
  return Math.min(ROOM_MAX_TEMP_C, Math.max(ROOM_MIN_TEMP_C, tempC));
}

export function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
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
