import * as THREE from 'three';
import {
  BEDROOM_ROOM_ID,
  LIVING_ROOM_ID,
  type BlindState,
  type DoorState,
} from '@smart-home/shared';

export interface BedroomSceneState {
  lightOn: boolean;
  lightBrightness: number;
  acOn: boolean;
  blindState: BlindState;
  simTimeMin?: number;
  livingLightOn?: boolean;
  livingLightBrightness?: number;
  livingAcOn?: boolean;
  livingBlindState?: BlindState;
  doorState?: DoorState;
  activeRoomId?: string;
}

export type InteractiveDevice =
  | 'light'
  | 'ac'
  | 'blind'
  | 'door'
  | 'living-light'
  | 'living-ac'
  | 'living-blind';

export interface BedroomVisualReadout {
  ceilingLightIntensity: number;
  ambientIntensity: number;
  bulbEmissiveIntensity: number;
  acLedEmissiveIntensity: number;
  acLedColorHex: number;
  blindCoverageFraction: number;
  sunLightIntensity: number;
  sunColorHex: number;
  windowSkyColorHex: number;
  lightShaftOpacity: number;
  doorAngleRad: number;
  cameraTargetX: number;
  livingCeilingLightIntensity: number;
  livingAcLedEmissiveIntensity: number;
  livingBlindCoverageFraction: number;
  livingLightShaftOpacity: number;
}

export interface BedroomDiorama {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  applyState(state: BedroomSceneState): void;
  setTargetState(state: BedroomSceneState): void;
  setActiveRoom(roomId: string, options?: { immediate?: boolean }): void;
  getActiveRoom(): string;
  setViewportSize(width: number, height: number): void;
  stepAnimation(dtSeconds: number): boolean;
  pickDevice(ndcX: number, ndcY: number): InteractiveDevice | null;
  setHoveredDevice(device: InteractiveDevice | null): void;
  getHoveredDevice(): InteractiveDevice | null;
  readVisuals(): BedroomVisualReadout;
  dispose(): void;
}

export const ROOM_WIDTH = 7;
export const ROOM_DEPTH = 5.5;
export const WALL_HEIGHT = 3.6;
export const WALL_THICKNESS = 0.16;

export const WINDOW = {
  centerX: -1.8,
  centerY: 2.0,
  width: 1.9,
  height: 1.45,
} as const;

export const WINDOW_MIN_X = WINDOW.centerX - WINDOW.width / 2;
export const WINDOW_MAX_X = WINDOW.centerX + WINDOW.width / 2;
export const WINDOW_MIN_Y = WINDOW.centerY - WINDOW.height / 2;
export const WINDOW_MAX_Y = WINDOW.centerY + WINDOW.height / 2;

export const BLIND_TOP_Y = WINDOW_MAX_Y + 0.02;
export const BLIND_WIDTH = WINDOW.width + 0.08;
export const BLIND_CLOSED_HEIGHT = WINDOW.height + 0.04;
export const BLIND_OPEN_HEIGHT = 0.13;

export const LIGHT_ON_POINT_INTENSITY = 42;
export const LIGHT_ON_AMBIENT_INTENSITY = 0.62;
export const LIGHT_OFF_AMBIENT_INTENSITY = 0.24;
export const BULB_ON_EMISSIVE = 2.8;
export const BULB_OFF_EMISSIVE = 0.04;
export const AC_LED_ON_INTENSITY = 2.6;
export const AC_LED_OFF_INTENSITY = 0.03;
export const AC_LED_GREEN = '#22c55e';
export const AC_LED_OFF_COLOR = '#475569';
export const ANIM_SPEED = 10;
export const HOVER_COLOR_LIGHT = '#fbbf24';
export const HOVER_COLOR_AC = '#38bdf8';
export const HOVER_COLOR_BLIND = '#93c5fd';
export const HOVER_COLOR_DOOR = '#f59e0b';
export const HOVER_EMISSIVE_LIGHT = 0.28;
export const HOVER_EMISSIVE_DEFAULT = 0.22;

export const PARTITION_X = ROOM_WIDTH / 2 + WALL_THICKNESS / 2;
export const LIVING_CENTER_X = ROOM_WIDTH + WALL_THICKNESS;
export const DOOR_CENTER_Z = 0.1;
export const DOOR_WIDTH = 1.25;
export const DOOR_HEIGHT = 2.35;
export const DOOR_OPEN_ANGLE_RAD = -Math.PI * 0.45;
export const LIVING_WINDOW_CENTER_X = LIVING_CENTER_X + 1.5;
export const LIVING_WINDOW_MIN_X = LIVING_WINDOW_CENTER_X - WINDOW.width / 2;
export const LIVING_WINDOW_MAX_X = LIVING_WINDOW_CENTER_X + WINDOW.width / 2;
export const CAMERA_SPEED = 7;

export const CAMERA_TARGET_BEDROOM = new THREE.Vector3(0.05, 1.5, -0.25);
export const CAMERA_BASE_POS_BEDROOM = new THREE.Vector3(7.4, 5.4, 8.8);
export const CAMERA_TARGET_LIVING = new THREE.Vector3(LIVING_CENTER_X, 1.5, -0.25);
export const CAMERA_BASE_POS_LIVING = new THREE.Vector3(LIVING_CENTER_X + 7.35, 5.4, 8.8);

export function getCameraRig(roomId: string): {
  target: THREE.Vector3;
  basePos: THREE.Vector3;
} {
  if (roomId === LIVING_ROOM_ID) {
    return { target: CAMERA_TARGET_LIVING, basePos: CAMERA_BASE_POS_LIVING };
  }
  return { target: CAMERA_TARGET_BEDROOM, basePos: CAMERA_BASE_POS_BEDROOM };
}

export function computeCameraPosition(
  target: THREE.Vector3,
  basePos: THREE.Vector3,
  width: number,
  height: number,
): THREE.Vector3 {
  const aspect = Math.max(width, 1) / Math.max(height, 1);
  const distanceScale = Math.max(1, 1.45 / Math.max(aspect, 0.45));
  return basePos
    .clone()
    .sub(target)
    .multiplyScalar(distanceScale)
    .add(target);
}

export function frameBedroomCamera(
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  roomId: string = BEDROOM_ROOM_ID,
): void {
  const aspect = Math.max(width, 1) / Math.max(height, 1);
  const rig = getCameraRig(roomId);
  camera.aspect = aspect;
  camera.position.copy(computeCameraPosition(rig.target, rig.basePos, width, height));
  camera.lookAt(rig.target);
  camera.updateProjectionMatrix();
}

export function addBox(
  parent: THREE.Object3D,
  size: [number, number, number],
  position: [number, number, number],
  material: THREE.MeshStandardMaterial,
  options?: { castShadow?: boolean; receiveShadow?: boolean; name?: string },
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  mesh.castShadow = options?.castShadow ?? true;
  mesh.receiveShadow = options?.receiveShadow ?? true;
  if (options?.name) mesh.name = options.name;
  parent.add(mesh);
  return mesh;
}

export function computeBlindCoverage(
  scene: THREE.Scene,
  blindPanel: THREE.Mesh,
  windowMinX: number = WINDOW_MIN_X,
  windowMaxX: number = WINDOW_MAX_X,
): number {
  scene.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(blindPanel);
  if (bounds.isEmpty()) return 0;

  const overlapX = Math.max(
    0,
    Math.min(bounds.max.x, windowMaxX) - Math.max(bounds.min.x, windowMinX),
  );
  const overlapY = Math.max(
    0,
    Math.min(bounds.max.y, WINDOW_MAX_Y) - Math.max(bounds.min.y, WINDOW_MIN_Y),
  );
  const coverage = (overlapX * overlapY) / (WINDOW.width * WINDOW.height);
  return Math.min(1, Math.max(0, coverage));
}
