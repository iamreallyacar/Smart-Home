import {
  AUTO_COOL_OFF_TEMP_C,
  AUTO_COOL_ON_TEMP_C,
  DEFAULT_ACTIVITY_LOG_MAX,
  MINUTES_PER_DAY,
  SOLAR_BLIND_CLOSE_FACTOR,
  SOLAR_BLIND_CLOSE_OUTDOOR_TEMP_C,
  SOLAR_BLIND_OPEN_FACTOR,
  SOLAR_BLIND_OPEN_OUTDOOR_TEMP_C,
  computePowerSnapshot,
  computeSolarFactor,
  type ActivityLogEntry,
  type AutomationRule,
  type Device,
  type DeviceOverride,
  type EnergyState,
  type RoomState,
  type RuleId,
} from '@smart-home/shared';
import { cloneDevice } from './defaults.js';

function roundToTenThousandth(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function refreshPowerWatts(
  current: EnergyState,
  rooms: readonly RoomState[],
  devices: readonly Device[],
): EnergyState {
  const { totalWatts, roomWatts } = computePowerSnapshot(rooms, devices);
  return {
    ...current,
    totalWatts,
    roomWatts,
    roomDailyKwh: { ...current.roomDailyKwh },
  };
}

export function advanceEnergyState(
  current: EnergyState,
  rooms: readonly RoomState[],
  devices: readonly Device[],
  nextSimTimeMin: number,
  deltaSimMinutes: number,
): EnergyState {
  const { totalWatts, roomWatts } = computePowerSnapshot(rooms, devices);
  const safeDelta = Math.max(0, deltaSimMinutes);
  const prevSimTimeMin = Math.max(0, nextSimTimeMin - safeDelta);
  const nextDayIndex = Math.floor(Math.max(0, nextSimTimeMin) / MINUTES_PER_DAY);
  const rolledOver = nextDayIndex > current.dayIndex;

  // When crossing midnight, only the portion after midnight belongs to the new day.
  let effectiveMinutesForNewDay = safeDelta;
  if (rolledOver) {
    const midnightMin = nextDayIndex * MINUTES_PER_DAY;
    effectiveMinutesForNewDay = Math.max(
      0,
      nextSimTimeMin - Math.max(prevSimTimeMin, midnightMin),
    );
  }
  const deltaHours = effectiveMinutesForNewDay / 60;

  const roomDailyKwh: Record<string, number> = {};
  let dailyKwh = 0;
  for (const room of rooms) {
    const base = rolledOver ? 0 : (current.roomDailyKwh[room.id] ?? 0);
    const added = ((roomWatts[room.id] ?? 0) * deltaHours) / 1000;
    const nextRoomKwh = roundToTenThousandth(base + added);
    roomDailyKwh[room.id] = nextRoomKwh;
    dailyKwh += nextRoomKwh;
  }

  return {
    totalWatts,
    roomWatts,
    dailyKwh: roundToTenThousandth(dailyKwh),
    roomDailyKwh,
    dayIndex: nextDayIndex,
  };
}

export function appendActivityLog(
  existing: readonly ActivityLogEntry[],
  entry: Omit<ActivityLogEntry, 'id'>,
  maxEntries: number = DEFAULT_ACTIVITY_LOG_MAX,
): ActivityLogEntry[] {
  const maxId = existing.reduce((acc, item) => Math.max(acc, item.id), 0);
  const nextEntry: ActivityLogEntry = {
    id: maxId + 1,
    ...entry,
  };
  return [nextEntry, ...existing].slice(0, maxEntries);
}

export function ruleIdForDevice(device: Device): RuleId | undefined {
  if (device.type === 'ac') return 'auto-cool';
  if (device.type === 'blind') return 'solar-blind-guard';
  return undefined;
}

export function evaluateAutomations(params: {
  rooms: readonly RoomState[];
  devices: readonly Device[];
  rules: readonly AutomationRule[];
  overrides: readonly DeviceOverride[];
  activityLog: readonly ActivityLogEntry[];
  nextSimTimeMin: number;
  nextOutdoorTempC: number;
}): {
  devices: Device[];
  overrides: DeviceOverride[];
  activityLog: ActivityLogEntry[];
} {
  const { rooms, devices, rules, overrides, activityLog, nextSimTimeMin, nextOutdoorTempC } =
    params;

  // Prune expired manual-override cooldowns
  const nextOverrides = overrides
    .filter((o) => o.untilSimTimeMin > nextSimTimeMin)
    .map((o) => ({ ...o }));
  const activeOverrideDeviceIds = new Set(nextOverrides.map((o) => o.deviceId));

  const autoCoolEnabled = rules.some((r) => r.id === 'auto-cool' && r.enabled);
  const solarGuardEnabled = rules.some(
    (r) => r.id === 'solar-blind-guard' && r.enabled,
  );
  const nextSolarFactor = computeSolarFactor(nextSimTimeMin);
  const roomById = new Map(rooms.map((r) => [r.id, r]));

  let nextActivityLog = activityLog.map((e) => ({ ...e }));
  const nextDevices = devices.map((device) => {
    if (
      autoCoolEnabled &&
      device.type === 'ac' &&
      !activeOverrideDeviceIds.has(device.id)
    ) {
      const room = roomById.get(device.roomId);
      if (room) {
        if (!device.on && room.roomTempC >= AUTO_COOL_ON_TEMP_C) {
          nextActivityLog = appendActivityLog(nextActivityLog, {
            simTimeMin: nextSimTimeMin,
            source: 'automation',
            ruleId: 'auto-cool',
            summary: `Auto-Cool turned ${device.label} ON (${room.name} reached ${room.roomTempC.toFixed(1)}°C ≥ ${AUTO_COOL_ON_TEMP_C}°C)`,
          });
          return { ...device, on: true };
        }
        if (device.on && room.roomTempC <= AUTO_COOL_OFF_TEMP_C) {
          nextActivityLog = appendActivityLog(nextActivityLog, {
            simTimeMin: nextSimTimeMin,
            source: 'automation',
            ruleId: 'auto-cool',
            summary: `Auto-Cool turned ${device.label} OFF (${room.name} cooled to ${room.roomTempC.toFixed(1)}°C ≤ ${AUTO_COOL_OFF_TEMP_C}°C)`,
          });
          return { ...device, on: false };
        }
      }
    }

    if (
      solarGuardEnabled &&
      device.type === 'blind' &&
      !activeOverrideDeviceIds.has(device.id)
    ) {
      const room = roomById.get(device.roomId);
      const roomName = room?.name ?? device.roomId;
      if (
        device.state === 'open' &&
        nextSolarFactor >= SOLAR_BLIND_CLOSE_FACTOR &&
        nextOutdoorTempC >= SOLAR_BLIND_CLOSE_OUTDOOR_TEMP_C
      ) {
        nextActivityLog = appendActivityLog(nextActivityLog, {
          simTimeMin: nextSimTimeMin,
          source: 'automation',
          ruleId: 'solar-blind-guard',
          summary: `Solar Blind Guard closed ${device.label} in ${roomName} (outdoor ${nextOutdoorTempC.toFixed(1)}°C)`,
        });
        return { ...device, state: 'closed' as const };
      }
      if (
        device.state === 'closed' &&
        (nextSolarFactor <= SOLAR_BLIND_OPEN_FACTOR ||
          nextOutdoorTempC <= SOLAR_BLIND_OPEN_OUTDOOR_TEMP_C)
      ) {
        nextActivityLog = appendActivityLog(nextActivityLog, {
          simTimeMin: nextSimTimeMin,
          source: 'automation',
          ruleId: 'solar-blind-guard',
          summary: `Solar Blind Guard opened ${device.label} in ${roomName} (outdoor ${nextOutdoorTempC.toFixed(1)}°C)`,
        });
        return { ...device, state: 'open' as const };
      }
    }

    return cloneDevice(device);
  });

  return {
    devices: nextDevices,
    overrides: nextOverrides,
    activityLog: nextActivityLog,
  };
}
