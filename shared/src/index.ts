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

export const BEDROOM_ROOM_ID = 'bedroom';
export const BEDROOM_LIGHT_ID = 'bedroom-light';
export const BEDROOM_AC_ID = 'bedroom-ac';
export const BEDROOM_BLIND_ID = 'bedroom-blind';

export const LIVING_ROOM_ID = 'living-room';
export const LIVING_LIGHT_ID = 'living-light';
export const LIVING_AC_ID = 'living-ac';
export const LIVING_BLIND_ID = 'living-blind';

export const CONNECTING_DOOR_ID = 'connecting-door';

export const ROOM_IDS = [BEDROOM_ROOM_ID, LIVING_ROOM_ID] as const;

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

export type DeviceType = Device['type'];

export interface HomeState {
  schemaVersion: number;
  rooms: RoomState[];
  devices: Device[];
  sim: SimState;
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
