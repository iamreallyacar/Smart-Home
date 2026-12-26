import {
  BEDROOM_AC_ID,
  BEDROOM_BLIND_ID,
  BEDROOM_LIGHT_ID,
  BEDROOM_ROOM_ID,
  CONNECTING_DOOR_ID,
  DEFAULT_ACTIVITY_LOG_MAX,
  DEFAULT_AMBIENT_TEMP_C,
  DEFAULT_SIM_START_MINUTES,
  HOME_SCHEMA_VERSION,
  LIVING_AC_ID,
  LIVING_BLIND_ID,
  LIVING_LIGHT_ID,
  LIVING_ROOM_ID,
  RULE_IDS,
  computeOutdoorTempC,
  computePowerSnapshot,
  createDefaultRules,
  createInitialEnergyState,
  type ActivityLogEntry,
  type AutomationRule,
  type BlindState,
  type Device,
  type DeviceOverride,
  type EnergyState,
  type HomeState,
  type RoomState,
  type RuleId,
  type SimSpeed,
  type SimState,
} from '@smart-home/shared';
import { clampRoomTemp, roundToTenth } from './physics.js';
import { isValidSimSpeed } from './validation.js';

export const DEFAULT_LIGHT_BRIGHTNESS = 100;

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
  rules?: AutomationRule[];
  overrides?: DeviceOverride[];
  activityLog?: ActivityLogEntry[];
  energy?: EnergyState;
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

const STATIC_DEFAULT_HOME = createDefaultPersistedHome();

export const KNOWN_ROOM_IDS: ReadonlySet<string> = new Set(
  STATIC_DEFAULT_HOME.rooms.map((r) => r.id),
);

export const DEFAULT_DEVICE_BY_ID: ReadonlyMap<string, Device> = new Map(
  STATIC_DEFAULT_HOME.devices.map((d) => [d.id, d]),
);

export const KNOWN_RULE_IDS: ReadonlySet<string> = new Set<string>(RULE_IDS);

export function fromLegacyRow(row: {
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

export function cloneDevice(device: Device): Device {
  if (device.type === 'door_sensor') {
    return {
      ...device,
      connectsRoomIds: [device.connectsRoomIds[0], device.connectsRoomIds[1]],
    };
  }
  return { ...device };
}

export function cloneEnergyState(energy: EnergyState): EnergyState {
  return {
    totalWatts: energy.totalWatts,
    roomWatts: { ...energy.roomWatts },
    dailyKwh: energy.dailyKwh,
    roomDailyKwh: { ...energy.roomDailyKwh },
    dayIndex: energy.dayIndex,
  };
}

export function cloneHomeState(state: HomeState): HomeState {
  return {
    ...state,
    rooms: state.rooms.map((room) => ({ ...room })),
    devices: state.devices.map(cloneDevice),
    sim: { ...state.sim },
    rules: state.rules.map((rule) => ({ ...rule })),
    overrides: state.overrides.map((override) => ({ ...override })),
    activityLog: state.activityLog.map((entry) => ({ ...entry })),
    energy: cloneEnergyState(state.energy),
  };
}

export function toPersistedDocument(state: HomeState): PersistedHomeDocument {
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
    rules: state.rules.map((rule) => ({ ...rule })),
    overrides: state.overrides.map((override) => ({ ...override })),
    activityLog: state.activityLog
      .slice(0, DEFAULT_ACTIVITY_LOG_MAX)
      .map((entry) => ({ ...entry })),
    energy: cloneEnergyState(state.energy),
  };
}

export function hydrateHomeState(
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

  const defaultRules = createDefaultRules();
  const persistedRuleEnabled = new Map<RuleId, boolean>();
  if (Array.isArray(doc.rules)) {
    for (const rule of doc.rules) {
      if (rule && typeof rule.enabled === 'boolean') {
        persistedRuleEnabled.set(rule.id, rule.enabled);
      }
    }
  }
  const rules: AutomationRule[] = defaultRules.map((rule) => ({
    ...rule,
    enabled: persistedRuleEnabled.get(rule.id) ?? rule.enabled,
  }));

  const overrides: DeviceOverride[] = Array.isArray(doc.overrides)
    ? doc.overrides
        .filter(
          (o) =>
            o &&
            typeof o.deviceId === 'string' &&
            typeof o.ruleId === 'string' &&
            typeof o.untilSimTimeMin === 'number' &&
            Number.isFinite(o.untilSimTimeMin) &&
            o.untilSimTimeMin > simTimeMin,
        )
        .map((o) => ({ ...o }))
    : [];

  const activityLog: ActivityLogEntry[] = Array.isArray(doc.activityLog)
    ? doc.activityLog.slice(0, DEFAULT_ACTIVITY_LOG_MAX).map((e) => ({ ...e }))
    : [];

  let energy: EnergyState;
  if (doc.energy) {
    const cloned = cloneEnergyState(doc.energy);
    const { totalWatts, roomWatts } = computePowerSnapshot(rooms, devices);
    energy = {
      ...cloned,
      totalWatts,
      roomWatts,
    };
  } else {
    energy = createInitialEnergyState(rooms, devices, simTimeMin);
  }

  return {
    schemaVersion: HOME_SCHEMA_VERSION,
    rooms,
    devices,
    sim,
    rules,
    overrides,
    activityLog,
    energy,
    revision: 0,
    updatedAt: new Date(nowMs).toISOString(),
  };
}
