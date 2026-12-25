export const AC_MIN_TEMP_C = 16;
export const AC_MAX_TEMP_C = 30;
export const LIGHT_MIN_BRIGHTNESS = 0;
export const LIGHT_MAX_BRIGHTNESS = 100;
export const DEFAULT_AMBIENT_TEMP_C = 28;
export const HOME_SCHEMA_VERSION = 2;

export const BEDROOM_ROOM_ID = 'bedroom';
export const BEDROOM_LIGHT_ID = 'bedroom-light';
export const BEDROOM_AC_ID = 'bedroom-ac';
export const BEDROOM_BLIND_ID = 'bedroom-blind';

export type BlindState = 'open' | 'closed';
export type DoorState = 'open' | 'closed';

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
