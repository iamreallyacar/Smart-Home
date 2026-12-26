export const AC_MIN_TEMP_C = 16;
export const AC_MAX_TEMP_C = 30;
export const ROOM_MIN_TEMP_C = 16;
export const ROOM_MAX_TEMP_C = 32;
export const LIGHT_MIN_BRIGHTNESS = 0;
export const LIGHT_MAX_BRIGHTNESS = 100;
export const DEFAULT_AMBIENT_TEMP_C = 28;
export const OUTDOOR_MEAN_TEMP_C = 25;
export const OUTDOOR_AMPLITUDE_TEMP_C = 5;
export const HOME_SCHEMA_VERSION = 2;

export const MINUTES_PER_DAY = 24 * 60;
export const DEFAULT_SIM_START_MINUTES = 10 * 60; // 10:00 AM
export const DEFAULT_SIM_MINUTES_PER_TICK = 1;
export const SIM_SPEEDS = [1, 10, 60] as const;
export type SimSpeed = (typeof SIM_SPEEDS)[number];

export const DEFAULT_MAX_TELEMETRY_SAMPLES = 120;
export const DEFAULT_ACTIVITY_LOG_MAX = 40;
export const MANUAL_OVERRIDE_COOLDOWN_SIM_MIN = 30;

export const LIGHT_MAX_WATTS = 12;
export const AC_ACTIVE_WATTS = 1200;

export const AUTO_COOL_ON_TEMP_C = 26.5;
export const AUTO_COOL_OFF_TEMP_C = 23.5;
export const SOLAR_BLIND_CLOSE_FACTOR = 0.7;
export const SOLAR_BLIND_CLOSE_OUTDOOR_TEMP_C = 27.5;
export const SOLAR_BLIND_OPEN_FACTOR = 0.35;
export const SOLAR_BLIND_OPEN_OUTDOOR_TEMP_C = 25.5;

export const BEDROOM_ROOM_ID = 'bedroom';
export const BEDROOM_LIGHT_ID = 'bedroom-light';
export const BEDROOM_AC_ID = 'bedroom-ac';
export const BEDROOM_BLIND_ID = 'bedroom-blind';

export const LIVING_ROOM_ID = 'living-room';
export const LIVING_LIGHT_ID = 'living-light';
export const LIVING_AC_ID = 'living-ac';
export const LIVING_BLIND_ID = 'living-blind';

export const CONNECTING_DOOR_ID = 'connecting-door';

export type BlindState = 'open' | 'closed';
export type DoorState = 'open' | 'closed';

export interface SimState {
  simTimeMin: number;
  speed: SimSpeed;
  outdoorTempC: number;
}

export interface SimPatch {
  speed?: SimSpeed;
}

export interface TelemetrySample {
  roomId: string;
  simTimestamp: number;
  roomTempC: number;
  outdoorTempC: number;
}

export interface HistoryResponse {
  roomId: string;
  samples: TelemetrySample[];
}

export function getSimHourOfDay(simTimeMin: number): number {
  const mod = ((simTimeMin % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return mod / 60;
}

export function computeOutdoorTempC(simTimeMin: number): number {
  const hour = getSimHourOfDay(simTimeMin);
  // Peak at 15:00 (OUTDOOR_MEAN_TEMP_C + AMP), trough at 03:00 (MEAN - AMP)
  const raw =
    OUTDOOR_MEAN_TEMP_C +
    OUTDOOR_AMPLITUDE_TEMP_C * Math.sin(((hour - 9) / 24) * Math.PI * 2);
  return Math.round(raw * 10) / 10;
}

export function computeSolarFactor(simTimeMin: number): number {
  const hour = getSimHourOfDay(simTimeMin);
  if (hour <= 6 || hour >= 18) {
    return 0;
  }
  return Math.sin(((hour - 6) / 12) * Math.PI);
}

export function formatSimClock(simTimeMin: number): string {
  const safeMin = Math.max(0, Math.floor(simTimeMin));
  const day = Math.floor(safeMin / MINUTES_PER_DAY) + 1;
  const minOfDay = safeMin % MINUTES_PER_DAY;
  const hours = Math.floor(minOfDay / 60);
  const mins = minOfDay % 60;
  return `Day ${day} · ${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export interface RoomState {
  id: string;
  name: string;
  roomTempC: number;
}

export interface DimmableLightDevice {
  id: string;
  roomId: string;
  type: 'light_dimmable';
  label: string;
  on: boolean;
  brightness: number;
}

export interface AcDevice {
  id: string;
  roomId: string;
  type: 'ac';
  label: string;
  on: boolean;
  targetTempC: number;
}

export interface BlindDevice {
  id: string;
  roomId: string;
  type: 'blind';
  label: string;
  state: BlindState;
}

export interface DoorSensorDevice {
  id: string;
  roomId: string;
  type: 'door_sensor';
  label: string;
  state: DoorState;
  connectsRoomIds: [string, string];
}

export type Device =
  | DimmableLightDevice
  | AcDevice
  | BlindDevice
  | DoorSensorDevice;

export const SCENE_IDS = ['sleep', 'away', 'home'] as const;
export type SceneId = (typeof SCENE_IDS)[number];

export interface SceneDeviceUpdate {
  deviceId: string;
  patch: DevicePatch;
}

export interface SceneDefinition {
  id: SceneId;
  name: string;
  description: string;
  updates: SceneDeviceUpdate[];
}

export const BUILT_IN_SCENES: readonly SceneDefinition[] = [
  {
    id: 'sleep',
    name: 'Sleep',
    description: 'Lights off, blinds closed, door closed, Bedroom AC at 22°C',
    updates: [
      { deviceId: BEDROOM_LIGHT_ID, patch: { on: false } },
      { deviceId: LIVING_LIGHT_ID, patch: { on: false } },
      { deviceId: BEDROOM_AC_ID, patch: { on: true, targetTempC: 22 } },
      { deviceId: LIVING_AC_ID, patch: { on: false } },
      { deviceId: BEDROOM_BLIND_ID, patch: { state: 'closed' } },
      { deviceId: LIVING_BLIND_ID, patch: { state: 'closed' } },
      { deviceId: CONNECTING_DOOR_ID, patch: { state: 'closed' } },
    ],
  },
  {
    id: 'away',
    name: 'Away',
    description: 'All lights and ACs off, blinds and door closed',
    updates: [
      { deviceId: BEDROOM_LIGHT_ID, patch: { on: false } },
      { deviceId: LIVING_LIGHT_ID, patch: { on: false } },
      { deviceId: BEDROOM_AC_ID, patch: { on: false } },
      { deviceId: LIVING_AC_ID, patch: { on: false } },
      { deviceId: BEDROOM_BLIND_ID, patch: { state: 'closed' } },
      { deviceId: LIVING_BLIND_ID, patch: { state: 'closed' } },
      { deviceId: CONNECTING_DOOR_ID, patch: { state: 'closed' } },
    ],
  },
  {
    id: 'home',
    name: 'Home',
    description: 'Lights on, blinds and door open, both ACs at 23°C',
    updates: [
      { deviceId: BEDROOM_LIGHT_ID, patch: { on: true, brightness: 75 } },
      { deviceId: LIVING_LIGHT_ID, patch: { on: true, brightness: 100 } },
      { deviceId: BEDROOM_AC_ID, patch: { on: true, targetTempC: 23 } },
      { deviceId: LIVING_AC_ID, patch: { on: true, targetTempC: 23 } },
      { deviceId: BEDROOM_BLIND_ID, patch: { state: 'open' } },
      { deviceId: LIVING_BLIND_ID, patch: { state: 'open' } },
      { deviceId: CONNECTING_DOOR_ID, patch: { state: 'open' } },
    ],
  },
];

export const RULE_IDS = ['auto-cool', 'solar-blind-guard'] as const;
export type RuleId = (typeof RULE_IDS)[number];

export interface AutomationRule {
  id: RuleId;
  name: string;
  description: string;
  enabled: boolean;
}

export interface RulePatch {
  enabled: boolean;
}

export interface DeviceOverride {
  deviceId: string;
  ruleId: RuleId;
  untilSimTimeMin: number;
}

export type ActivitySource = 'user' | 'scene' | 'automation';

export interface ActivityLogEntry {
  id: number;
  simTimeMin: number;
  source: ActivitySource;
  summary: string;
  ruleId?: RuleId;
  sceneId?: SceneId;
}

export interface EnergyState {
  totalWatts: number;
  roomWatts: Record<string, number>;
  dailyKwh: number;
  roomDailyKwh: Record<string, number>;
  dayIndex: number;
}

export function createDefaultRules(): AutomationRule[] {
  return [
    {
      id: 'auto-cool',
      name: 'Auto-Cool',
      description: `Turns AC on at ≥${AUTO_COOL_ON_TEMP_C}°C and off at ≤${AUTO_COOL_OFF_TEMP_C}°C`,
      enabled: false,
    },
    {
      id: 'solar-blind-guard',
      name: 'Solar Blind Guard',
      description: `Closes blinds in peak heat (≥${SOLAR_BLIND_CLOSE_OUTDOOR_TEMP_C}°C) and reopens when cooler`,
      enabled: false,
    },
  ];
}

export function computeDeviceWatts(device: Device): number {
  if (device.type === 'light_dimmable') {
    if (!device.on || device.brightness <= 0) return 0;
    return Math.round(LIGHT_MAX_WATTS * (device.brightness / 100) * 10) / 10;
  }
  if (device.type === 'ac') {
    return device.on ? AC_ACTIVE_WATTS : 0;
  }
  return 0;
}

export function computePowerSnapshot(
  rooms: readonly RoomState[],
  devices: readonly Device[],
): { totalWatts: number; roomWatts: Record<string, number> } {
  const roomWatts: Record<string, number> = {};
  for (const room of rooms) {
    roomWatts[room.id] = 0;
  }
  let totalWatts = 0;
  for (const device of devices) {
    const watts = computeDeviceWatts(device);
    roomWatts[device.roomId] =
      Math.round(((roomWatts[device.roomId] ?? 0) + watts) * 10) / 10;
    totalWatts += watts;
  }
  return {
    totalWatts: Math.round(totalWatts * 10) / 10,
    roomWatts,
  };
}

export function createInitialEnergyState(
  rooms: readonly RoomState[],
  devices: readonly Device[],
  simTimeMin: number,
): EnergyState {
  const { totalWatts, roomWatts } = computePowerSnapshot(rooms, devices);
  const roomDailyKwh: Record<string, number> = {};
  for (const room of rooms) {
    roomDailyKwh[room.id] = 0;
  }
  return {
    totalWatts,
    roomWatts,
    dailyKwh: 0,
    roomDailyKwh,
    dayIndex: Math.floor(Math.max(0, simTimeMin) / MINUTES_PER_DAY),
  };
}

export interface HomeState {
  schemaVersion: number;
  rooms: RoomState[];
  devices: Device[];
  sim: SimState;
  rules: AutomationRule[];
  overrides: DeviceOverride[];
  activityLog: ActivityLogEntry[];
  energy: EnergyState;
  revision: number;
  updatedAt: string;
}

export interface DimmableLightPatch {
  on?: boolean;
  brightness?: number;
}

export interface AcPatch {
  on?: boolean;
  targetTempC?: number;
}

export interface BlindPatch {
  state?: BlindState;
}

export interface DoorSensorPatch {
  state?: DoorState;
}

export type DevicePatch =
  | DimmableLightPatch
  | AcPatch
  | BlindPatch
  | DoorSensorPatch;

export function applyDevicePatch(device: Device, patch: DevicePatch): Device {
  if (device.type === 'light_dimmable') {
    const p = patch as DimmableLightPatch;
    return {
      ...device,
      ...(p.on !== undefined ? { on: p.on } : {}),
      ...(p.brightness !== undefined ? { brightness: p.brightness } : {}),
    };
  }
  if (device.type === 'ac') {
    const p = patch as AcPatch;
    return {
      ...device,
      ...(p.on !== undefined ? { on: p.on } : {}),
      ...(p.targetTempC !== undefined ? { targetTempC: p.targetTempC } : {}),
    };
  }
  if (device.type === 'blind') {
    const p = patch as BlindPatch;
    return {
      ...device,
      ...(p.state !== undefined ? { state: p.state } : {}),
    };
  }
  const p = patch as DoorSensorPatch;
  return {
    ...device,
    connectsRoomIds: [device.connectsRoomIds[0], device.connectsRoomIds[1]],
    ...(p.state !== undefined ? { state: p.state } : {}),
  };
}

export function findDeviceById<T extends Device['type']>(
  devices: readonly Device[],
  id: string,
  type: T,
): Extract<Device, { type: T }> | undefined {
  return devices.find(
    (d): d is Extract<Device, { type: T }> => d.id === id && d.type === type,
  );
}

export function findRoomDevice<T extends Device['type']>(
  devices: readonly Device[],
  roomId: string,
  type: T,
): Extract<Device, { type: T }> | undefined {
  return devices.find(
    (d): d is Extract<Device, { type: T }> =>
      d.roomId === roomId && d.type === type,
  );
}
