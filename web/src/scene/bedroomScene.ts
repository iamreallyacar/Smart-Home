import * as THREE from 'three';
import {
  BEDROOM_ROOM_ID,
  DEFAULT_SIM_START_MINUTES,
  LIVING_ROOM_ID,
  computeSolarFactor,
  getSimHourOfDay,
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

const ROOM_WIDTH = 7;
const ROOM_DEPTH = 5.5;
const WALL_HEIGHT = 3.6;
const WALL_THICKNESS = 0.16;

const WINDOW = {
  centerX: -1.8,
  centerY: 2.0,
  width: 1.9,
  height: 1.45,
} as const;

const WINDOW_MIN_X = WINDOW.centerX - WINDOW.width / 2;
const WINDOW_MAX_X = WINDOW.centerX + WINDOW.width / 2;
const WINDOW_MIN_Y = WINDOW.centerY - WINDOW.height / 2;
const WINDOW_MAX_Y = WINDOW.centerY + WINDOW.height / 2;

const BLIND_TOP_Y = WINDOW_MAX_Y + 0.02;
const BLIND_WIDTH = WINDOW.width + 0.08;
const BLIND_CLOSED_HEIGHT = WINDOW.height + 0.04;
const BLIND_OPEN_HEIGHT = 0.13;

const LIGHT_ON_POINT_INTENSITY = 42;
const LIGHT_ON_AMBIENT_INTENSITY = 0.62;
const LIGHT_OFF_AMBIENT_INTENSITY = 0.24;
const BULB_ON_EMISSIVE = 2.8;
const BULB_OFF_EMISSIVE = 0.04;
const AC_LED_ON_INTENSITY = 2.6;
const AC_LED_OFF_INTENSITY = 0.03;
const AC_LED_GREEN = '#22c55e';
const AC_LED_OFF_COLOR = '#475569';
const ANIM_SPEED = 10;
const HOVER_COLOR_LIGHT = '#fbbf24';
const HOVER_COLOR_AC = '#38bdf8';
const HOVER_COLOR_BLIND = '#93c5fd';
const HOVER_COLOR_DOOR = '#f59e0b';
const HOVER_EMISSIVE_LIGHT = 0.28;
const HOVER_EMISSIVE_DEFAULT = 0.22;

const PARTITION_X = ROOM_WIDTH / 2 + WALL_THICKNESS / 2;
const LIVING_CENTER_X = ROOM_WIDTH + WALL_THICKNESS;
const DOOR_CENTER_Z = 0.1;
const DOOR_WIDTH = 1.25;
const DOOR_HEIGHT = 2.35;
const DOOR_OPEN_ANGLE_RAD = -Math.PI * 0.45;
const LIVING_WINDOW_CENTER_X = LIVING_CENTER_X + 1.5;
const LIVING_WINDOW_MIN_X = LIVING_WINDOW_CENTER_X - WINDOW.width / 2;
const LIVING_WINDOW_MAX_X = LIVING_WINDOW_CENTER_X + WINDOW.width / 2;
const CAMERA_SPEED = 7;

const CAMERA_TARGET_BEDROOM = new THREE.Vector3(0.05, 1.5, -0.25);
const CAMERA_BASE_POS_BEDROOM = new THREE.Vector3(7.4, 5.4, 8.8);
const CAMERA_TARGET_LIVING = new THREE.Vector3(LIVING_CENTER_X, 1.5, -0.25);
const CAMERA_BASE_POS_LIVING = new THREE.Vector3(LIVING_CENTER_X + 7.35, 5.4, 8.8);

function getCameraRig(roomId: string): {
  target: THREE.Vector3;
  basePos: THREE.Vector3;
} {
  if (roomId === LIVING_ROOM_ID) {
    return { target: CAMERA_TARGET_LIVING, basePos: CAMERA_BASE_POS_LIVING };
  }
  return { target: CAMERA_TARGET_BEDROOM, basePos: CAMERA_BASE_POS_BEDROOM };
}

function computeCameraPosition(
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

function addBox(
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

function computeBlindCoverage(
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

export function buildBedroomDiorama(): BedroomDiorama {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b1220');

  const camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 100);
  frameBedroomCamera(camera, 1600, 900);

  // --- Shared materials ---
  const wallMaterial = new THREE.MeshStandardMaterial({
    color: '#d8d2c6',
    roughness: 0.92,
    metalness: 0,
  });
  const floorMaterial = new THREE.MeshStandardMaterial({
    color: '#9a6a41',
    roughness: 0.78,
    metalness: 0,
  });
  const trimMaterial = new THREE.MeshStandardMaterial({
    color: '#f4f1ea',
    roughness: 0.8,
    metalness: 0,
  });
  const darkWoodMaterial = new THREE.MeshStandardMaterial({
    color: '#4a3729',
    roughness: 0.82,
    metalness: 0,
  });
  const woodMaterial = new THREE.MeshStandardMaterial({
    color: '#6b4e38',
    roughness: 0.8,
    metalness: 0,
  });
  const linenMaterial = new THREE.MeshStandardMaterial({
    color: '#e7dcc8',
    roughness: 0.95,
    metalness: 0,
  });
  const mattressMaterial = new THREE.MeshStandardMaterial({
    color: '#f4efe4',
    roughness: 0.95,
    metalness: 0,
  });
  const blanketMaterial = new THREE.MeshStandardMaterial({
    color: '#3f6b8c',
    roughness: 0.95,
    metalness: 0,
  });
  const pillowMaterial = new THREE.MeshStandardMaterial({
    color: '#fffaf0',
    roughness: 0.95,
    metalness: 0,
  });
  const metalMaterial = new THREE.MeshStandardMaterial({
    color: '#334155',
    roughness: 0.45,
    metalness: 0.4,
  });

  // --- Diorama base and room shell ---
  const base = addBox(
    scene,
    [ROOM_WIDTH + 0.5, 0.28, ROOM_DEPTH + 0.4],
    [0, -0.22, 0],
    new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.85 }),
    { castShadow: false, receiveShadow: true, name: 'diorama-base' },
  );
  base.receiveShadow = true;

  addBox(
    scene,
    [ROOM_WIDTH, 0.16, ROOM_DEPTH],
    [0, -0.08, 0],
    floorMaterial,
    { castShadow: false, receiveShadow: true, name: 'floor' },
  );

  // Thin floorboards for a bit of visual texture
  const floorboardMaterial = new THREE.MeshStandardMaterial({
    color: '#84572f',
    roughness: 0.85,
    metalness: 0,
  });
  for (let i = -2; i <= 2; i++) {
    addBox(
      scene,
      [ROOM_WIDTH, 0.006, 0.025],
      [0, 0.004, i * 1.05],
      floorboardMaterial,
      { castShadow: false, receiveShadow: true },
    );
  }

  addBox(
    scene,
    [ROOM_WIDTH + WALL_THICKNESS, WALL_HEIGHT, WALL_THICKNESS],
    [0, WALL_HEIGHT / 2, -ROOM_DEPTH / 2 - WALL_THICKNESS / 2],
    wallMaterial,
    { castShadow: false, receiveShadow: true, name: 'back-wall' },
  );
  addBox(
    scene,
    [WALL_THICKNESS, WALL_HEIGHT, ROOM_DEPTH],
    [-ROOM_WIDTH / 2 - WALL_THICKNESS / 2, WALL_HEIGHT / 2, 0],
    wallMaterial,
    { castShadow: false, receiveShadow: true, name: 'left-wall' },
  );

  // Baseboards
  addBox(scene, [ROOM_WIDTH, 0.2, 0.05], [0, 0.1, -ROOM_DEPTH / 2 + 0.025], trimMaterial, {
    castShadow: false,
  });
  addBox(
    scene,
    [0.05, 0.2, ROOM_DEPTH],
    [-ROOM_WIDTH / 2 + 0.025, 0.1, 0],
    trimMaterial,
    { castShadow: false },
  );

  // Rug
  addBox(
    scene,
    [3.0, 0.026, 1.9],
    [0.8, 0.015, 1.15],
    new THREE.MeshStandardMaterial({ color: '#d8c9b2', roughness: 0.98 }),
    { castShadow: false, receiveShadow: true },
  );
  addBox(
    scene,
    [2.72, 0.032, 1.64],
    [0.8, 0.02, 1.15],
    new THREE.MeshStandardMaterial({ color: '#365d68', roughness: 0.98 }),
    { castShadow: false, receiveShadow: true },
  );

  // --- Window with blind ---
  const windowGroup = new THREE.Group();
  windowGroup.name = 'window';
  scene.add(windowGroup);

  const skyMaterial = new THREE.MeshStandardMaterial({
    color: '#9bd7ef',
    emissive: '#60a5fa',
    emissiveIntensity: 0.45,
    roughness: 0.4,
    metalness: 0,
  });
  addBox(
    windowGroup,
    [WINDOW.width, WINDOW.height, 0.02],
    [WINDOW.centerX, WINDOW.centerY, -ROOM_DEPTH / 2 + 0.012],
    skyMaterial,
    { castShadow: false, receiveShadow: false, name: 'window-sky' },
  );

  // Window frame
  const frameZ = -ROOM_DEPTH / 2 + 0.06;
  const frameBar = 0.11;
  addBox(windowGroup, [WINDOW.width + frameBar * 2, frameBar, 0.13], [WINDOW.centerX, WINDOW_MAX_Y + frameBar / 2, frameZ], trimMaterial, { castShadow: false });
  addBox(windowGroup, [WINDOW.width + frameBar * 2, frameBar, 0.13], [WINDOW.centerX, WINDOW_MIN_Y - frameBar / 2, frameZ], trimMaterial, { castShadow: false });
  addBox(windowGroup, [frameBar, WINDOW.height, 0.13], [WINDOW_MIN_X - frameBar / 2, WINDOW.centerY, frameZ], trimMaterial, { castShadow: false });
  addBox(windowGroup, [frameBar, WINDOW.height, 0.13], [WINDOW_MAX_X + frameBar / 2, WINDOW.centerY, frameZ], trimMaterial, { castShadow: false });
  // Mullions
  addBox(windowGroup, [0.055, WINDOW.height, 0.07], [WINDOW.centerX, WINDOW.centerY, frameZ + 0.01], trimMaterial, { castShadow: false });
  addBox(windowGroup, [WINDOW.width, 0.055, 0.07], [WINDOW.centerX, WINDOW.centerY, frameZ + 0.01], trimMaterial, { castShadow: false });
  // Sill
  addBox(windowGroup, [WINDOW.width + 0.3, 0.09, 0.24], [WINDOW.centerX, WINDOW_MIN_Y - frameBar - 0.04, -ROOM_DEPTH / 2 + 0.13], trimMaterial, { castShadow: false });

  const blindZ = -ROOM_DEPTH / 2 + 0.15;
  const blindPanel = new THREE.Mesh(
    new THREE.BoxGeometry(BLIND_WIDTH, 1, 0.045),
    linenMaterial,
  );
  blindPanel.name = 'blind-panel';
  blindPanel.position.set(WINDOW.centerX, BLIND_TOP_Y - BLIND_CLOSED_HEIGHT / 2, blindZ);
  blindPanel.scale.y = BLIND_CLOSED_HEIGHT;
  blindPanel.castShadow = true;
  blindPanel.receiveShadow = true;
  windowGroup.add(blindPanel);

  const blindRail = addBox(
    windowGroup,
    [BLIND_WIDTH + 0.02, 0.055, 0.07],
    [WINDOW.centerX, 0, blindZ + 0.025],
    woodMaterial,
    { castShadow: false },
  );
  blindRail.name = 'blind-rail';

  // Valance above the window opening
  addBox(
    windowGroup,
    [BLIND_WIDTH + 0.08, 0.14, 0.11],
    [WINDOW.centerX, WINDOW_MAX_Y + 0.13, blindZ + 0.04],
    linenMaterial,
    { castShadow: false },
  );

  // Reusable helper for translucent sunlight shafts entering through a window when open during daytime
  const shaftWindowZ = -ROOM_DEPTH / 2 + 0.08;
  const shaftFloorY = 0.025;
  const raySlopeX = 0.16;
  const raySlopeZ = 1.05;

  const projectToFloor = (x: number, y: number): [number, number, number] => {
    const dropY = y - shaftFloorY;
    return [x + dropY * raySlopeX, shaftFloorY, shaftWindowZ + dropY * raySlopeZ];
  };

  const pushQuad = (
    target: number[],
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ) => {
    target.push(...a, ...b, ...c, ...a, ...c, ...d);
  };

  const buildWindowLightShaft = (
    minX: number,
    maxX: number,
    prefix: string,
  ): { group: THREE.Group; material: THREE.MeshBasicMaterial } => {
    const material = new THREE.MeshBasicMaterial({
      color: '#ffe8a8',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const group = new THREE.Group();
    group.name = `${prefix}-shaft`;

    const wBL: [number, number, number] = [minX, WINDOW_MIN_Y, shaftWindowZ];
    const wBR: [number, number, number] = [maxX, WINDOW_MIN_Y, shaftWindowZ];
    const wTR: [number, number, number] = [maxX, WINDOW_MAX_Y, shaftWindowZ];
    const wTL: [number, number, number] = [minX, WINDOW_MAX_Y, shaftWindowZ];

    const fBL = projectToFloor(minX, WINDOW_MIN_Y);
    const fBR = projectToFloor(maxX, WINDOW_MIN_Y);
    const fTR = projectToFloor(maxX, WINDOW_MAX_Y);
    const fTL = projectToFloor(minX, WINDOW_MAX_Y);

    const beamPositions: number[] = [];
    pushQuad(beamPositions, wTL, wTR, fTR, fTL); // top face of sunbeam
    pushQuad(beamPositions, wBL, wBR, fBR, fBL); // bottom face of sunbeam
    pushQuad(beamPositions, wBL, wTL, fTL, fBL); // left side of sunbeam
    pushQuad(beamPositions, wBR, wTR, fTR, fBR); // right side of sunbeam

    const beamGeometry = new THREE.BufferGeometry();
    beamGeometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(beamPositions, 3),
    );
    beamGeometry.computeVertexNormals();
    const beamMesh = new THREE.Mesh(beamGeometry, material);
    beamMesh.name = `${prefix}-beam`;
    group.add(beamMesh);

    const floorPatchPositions: number[] = [];
    pushQuad(floorPatchPositions, fBL, fBR, fTR, fTL);
    const floorPatchGeometry = new THREE.BufferGeometry();
    floorPatchGeometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(floorPatchPositions, 3),
    );
    floorPatchGeometry.computeVertexNormals();
    const floorPatchMesh = new THREE.Mesh(floorPatchGeometry, material);
    floorPatchMesh.name = `${prefix}-patch`;
    group.add(floorPatchMesh);

    return { group, material };
  };

  const { group: lightShaftGroup, material: lightShaftMaterial } =
    buildWindowLightShaft(WINDOW_MIN_X, WINDOW_MAX_X, 'window-light');
  windowGroup.add(lightShaftGroup);

  // --- Bed ---
  const bedGroup = new THREE.Group();
  bedGroup.name = 'bed';
  scene.add(bedGroup);

  addBox(bedGroup, [2.1, 0.36, 2.3], [0.85, 0.28, -1.18], darkWoodMaterial);
  // Legs
  for (const x of [0.0, 1.7]) {
    for (const z of [-2.2, -0.2]) {
      addBox(bedGroup, [0.14, 0.12, 0.14], [x, 0.06, z], darkWoodMaterial);
    }
  }
  // Headboard
  addBox(bedGroup, [2.16, 1.08, 0.14], [0.85, 0.82, -2.34], darkWoodMaterial);
  addBox(bedGroup, [1.78, 0.66, 0.09], [0.85, 0.86, -2.255], woodMaterial, {
    castShadow: false,
  });
  // Mattress, blanket, pillows
  addBox(bedGroup, [1.94, 0.27, 2.1], [0.85, 0.59, -1.18], mattressMaterial);
  addBox(bedGroup, [1.99, 0.11, 1.32], [0.85, 0.755, -0.73], blanketMaterial);
  addBox(bedGroup, [2.0, 0.12, 0.2], [0.85, 0.76, -1.33], blanketMaterial, {
    castShadow: false,
  });
  const leftPillow = addBox(bedGroup, [0.74, 0.17, 0.43], [0.4, 0.81, -1.92], pillowMaterial);
  leftPillow.rotation.y = 0.06;
  const rightPillow = addBox(bedGroup, [0.74, 0.17, 0.43], [1.3, 0.81, -1.92], pillowMaterial);
  rightPillow.rotation.y = -0.05;

  // --- Nightstand, books, plant ---
  const nightstandX = -1.82;
  addBox(scene, [0.86, 0.62, 0.54], [nightstandX, 0.31, -2.34], woodMaterial);
  addBox(scene, [0.94, 0.07, 0.62], [nightstandX, 0.655, -2.34], darkWoodMaterial);
  addBox(scene, [0.66, 0.2, 0.03], [nightstandX, 0.44, -2.06], darkWoodMaterial, {
    castShadow: false,
  });
  const knob = new THREE.Mesh(
    new THREE.SphereGeometry(0.035, 12, 10),
    new THREE.MeshStandardMaterial({ color: '#d6b98c', roughness: 0.35, metalness: 0.6 }),
  );
  knob.position.set(nightstandX, 0.44, -2.04);
  scene.add(knob);

  // Books
  addBox(scene, [0.36, 0.055, 0.26], [-2.02, 0.718, -2.35], new THREE.MeshStandardMaterial({ color: '#8b3a3a', roughness: 0.85 }), { castShadow: false });
  addBox(scene, [0.32, 0.05, 0.24], [-2.0, 0.77, -2.35], new THREE.MeshStandardMaterial({ color: '#2f5d50', roughness: 0.85 }), { castShadow: false });
  // Plant
  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.09, 0.2, 16),
    new THREE.MeshStandardMaterial({ color: '#bf7649', roughness: 0.85 }),
  );
  pot.position.set(-1.47, 0.79, -2.34);
  pot.castShadow = true;
  scene.add(pot);
  const leafMaterial = new THREE.MeshStandardMaterial({ color: '#3f7a4c', roughness: 0.8 });
  for (const [dx, dy, dz, scale] of [
    [0, 0.19, 0, 1],
    [0.09, 0.15, 0.04, 0.75],
    [-0.08, 0.16, -0.03, 0.7],
    [0.02, 0.14, -0.09, 0.65],
  ] as const) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.11 * scale, 12, 10), leafMaterial);
    leaf.position.set(-1.47 + dx, 0.81 + dy, -2.34 + dz);
    leaf.scale.set(0.75, 1.35, 0.75);
    leaf.castShadow = true;
    scene.add(leaf);
  }

  // --- Air conditioner unit + status LED ---
  const acGroup = new THREE.Group();
  acGroup.name = 'air-conditioner';
  scene.add(acGroup);
  const acBodyMaterial = new THREE.MeshStandardMaterial({
    color: '#f8fafc',
    roughness: 0.45,
    metalness: 0.05,
  });
  addBox(acGroup, [1.65, 0.46, 0.26], [1.0, 2.98, -2.62], acBodyMaterial);
  addBox(
    acGroup,
    [1.42, 0.075, 0.03],
    [1.0, 2.82, -2.48],
    new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.6 }),
    { castShadow: false },
  );
  for (let i = -2; i <= 2; i++) {
    addBox(
      acGroup,
      [0.24, 0.022, 0.012],
      [0.76 + i * 0.29, 2.82, -2.46],
      trimMaterial,
      { castShadow: false, receiveShadow: false },
    );
  }
  const acLedMaterial = new THREE.MeshStandardMaterial({
    color: AC_LED_OFF_COLOR,
    emissive: AC_LED_OFF_COLOR,
    emissiveIntensity: AC_LED_OFF_INTENSITY,
    roughness: 0.3,
    metalness: 0,
  });
  const acLed = new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 12), acLedMaterial);
  acLed.name = 'ac-status-led';
  acLed.position.set(1.69, 3.03, -2.475);
  acGroup.add(acLed);

  // --- Lighting ---
  const ambientLight = new THREE.AmbientLight('#9db3d1', LIGHT_OFF_AMBIENT_INTENSITY);
  ambientLight.name = 'ambient-light';
  scene.add(ambientLight);

  const fillLight = new THREE.DirectionalLight('#cfe2ff', 0.5);
  fillLight.name = 'fill-light';
  fillLight.position.set(6, 8, 7);
  scene.add(fillLight);

  const windowLight = new THREE.DirectionalLight('#93c5fd', 0.32);
  windowLight.name = 'window-light';
  windowLight.position.set(-2.2, 3.0, -5.5);
  scene.add(windowLight);

  const ceilingLight = new THREE.PointLight(
    '#ffd9a0',
    0,
    16,
    2,
  );
  ceilingLight.name = 'ceiling-light';
  ceilingLight.position.set(0.8, 2.95, 0.55);
  ceilingLight.castShadow = true;
  ceilingLight.shadow.mapSize.set(1024, 1024);
  ceilingLight.shadow.bias = -0.002;
  ceilingLight.shadow.radius = 4;
  scene.add(ceilingLight);

  // Pendant fixture
  const fixtureRod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.028, 0.86, 12),
    metalMaterial,
  );
  fixtureRod.position.set(0.8, 3.58, 0.55);
  fixtureRod.castShadow = true;
  scene.add(fixtureRod);

  const shadeMaterial = new THREE.MeshStandardMaterial({
    color: '#efe4cf',
    emissive: HOVER_COLOR_LIGHT,
    emissiveIntensity: 0,
    roughness: 0.82,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const shade = new THREE.Mesh(
    new THREE.ConeGeometry(0.46, 0.34, 32, 1, true),
    shadeMaterial,
  );
  shade.name = 'light-shade';
  shade.position.set(0.8, 3.25, 0.55);
  shade.castShadow = true;
  scene.add(shade);

  const bulbMaterial = new THREE.MeshStandardMaterial({
    color: '#fff4d6',
    emissive: '#ffb347',
    emissiveIntensity: BULB_OFF_EMISSIVE,
    roughness: 0.35,
    metalness: 0,
  });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 16), bulbMaterial);
  bulb.name = 'light-bulb';
  bulb.position.set(0.8, 3.06, 0.55);
  scene.add(bulb);

  const labelMaterial = new THREE.MeshStandardMaterial({
    color: '#e2e8f0',
    roughness: 0.5,
  });
  // Small wall frame decor on back wall, right of AC
  addBox(scene, [0.62, 0.82, 0.04], [2.72, 2.25, -ROOM_DEPTH / 2 + 0.02], darkWoodMaterial, {
    castShadow: false,
  });
  addBox(scene, [0.5, 0.7, 0.03], [2.72, 2.25, -ROOM_DEPTH / 2 + 0.045], labelMaterial, {
    castShadow: false,
  });

  // --- Partition wall & clickable connecting door (between Bedroom and Living Room) ---
  const doorMinZ = DOOR_CENTER_Z - DOOR_WIDTH / 2;
  const doorMaxZ = DOOR_CENTER_Z + DOOR_WIDTH / 2;
  const backWallSpan = doorMinZ - -ROOM_DEPTH / 2;
  const frontWallSpan = ROOM_DEPTH / 2 - doorMaxZ;
  const headerHeight = WALL_HEIGHT - DOOR_HEIGHT;

  // Back segment of partition wall
  addBox(
    scene,
    [WALL_THICKNESS, WALL_HEIGHT, backWallSpan],
    [PARTITION_X, WALL_HEIGHT / 2, -ROOM_DEPTH / 2 + backWallSpan / 2],
    wallMaterial,
    { castShadow: false, receiveShadow: true, name: 'partition-wall-back' },
  );
  // Front segment of partition wall
  addBox(
    scene,
    [WALL_THICKNESS, WALL_HEIGHT, frontWallSpan],
    [PARTITION_X, WALL_HEIGHT / 2, doorMaxZ + frontWallSpan / 2],
    wallMaterial,
    { castShadow: false, receiveShadow: true, name: 'partition-wall-front' },
  );
  // Header above doorway
  addBox(
    scene,
    [WALL_THICKNESS, headerHeight, DOOR_WIDTH],
    [PARTITION_X, DOOR_HEIGHT + headerHeight / 2, DOOR_CENTER_Z],
    wallMaterial,
    { castShadow: false, receiveShadow: true, name: 'partition-wall-header' },
  );
  // Door casing trim
  addBox(scene, [WALL_THICKNESS + 0.06, 0.1, DOOR_WIDTH + 0.16], [PARTITION_X, DOOR_HEIGHT + 0.05, DOOR_CENTER_Z], trimMaterial, { castShadow: false });
  addBox(scene, [WALL_THICKNESS + 0.06, DOOR_HEIGHT, 0.08], [PARTITION_X, DOOR_HEIGHT / 2, doorMinZ - 0.04], trimMaterial, { castShadow: false });
  addBox(scene, [WALL_THICKNESS + 0.06, DOOR_HEIGHT, 0.08], [PARTITION_X, DOOR_HEIGHT / 2, doorMaxZ + 0.04], trimMaterial, { castShadow: false });

  // Hinged connecting door
  const doorPivot = new THREE.Group();
  doorPivot.name = 'connecting-door-pivot';
  doorPivot.position.set(PARTITION_X, 0, doorMinZ);
  scene.add(doorPivot);

  const doorMaterial = new THREE.MeshStandardMaterial({
    color: '#7c563a',
    emissive: HOVER_COLOR_DOOR,
    emissiveIntensity: 0,
    roughness: 0.72,
    metalness: 0.05,
  });
  const doorPanel = addBox(
    doorPivot,
    [0.08, DOOR_HEIGHT - 0.02, DOOR_WIDTH - 0.02],
    [0, (DOOR_HEIGHT - 0.02) / 2, DOOR_WIDTH / 2],
    doorMaterial,
    { castShadow: true, receiveShadow: true, name: 'connecting-door-panel' },
  );
  const doorHandleMat = new THREE.MeshStandardMaterial({
    color: '#e2c286',
    roughness: 0.35,
    metalness: 0.65,
  });
  const doorHandleBedroom = new THREE.Mesh(
    new THREE.SphereGeometry(0.055, 12, 10),
    doorHandleMat,
  );
  doorHandleBedroom.name = 'connecting-door-handle-a';
  doorHandleBedroom.position.set(-0.075, 1.05, DOOR_WIDTH - 0.18);
  doorPivot.add(doorHandleBedroom);
  const doorHandleLiving = new THREE.Mesh(
    new THREE.SphereGeometry(0.055, 12, 10),
    doorHandleMat,
  );
  doorHandleLiving.name = 'connecting-door-handle-b';
  doorHandleLiving.position.set(0.075, 1.05, DOOR_WIDTH - 0.18);
  doorPivot.add(doorHandleLiving);

  // --- Living Room (adjacent to the right of Bedroom) ---
  const livingGroup = new THREE.Group();
  livingGroup.name = 'living-room';
  scene.add(livingGroup);

  addBox(
    livingGroup,
    [ROOM_WIDTH + 0.5, 0.28, ROOM_DEPTH + 0.4],
    [LIVING_CENTER_X, -0.22, 0],
    new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.85 }),
    { castShadow: false, receiveShadow: true, name: 'living-diorama-base' },
  );
  addBox(
    livingGroup,
    [ROOM_WIDTH, 0.16, ROOM_DEPTH],
    [LIVING_CENTER_X, -0.08, 0],
    new THREE.MeshStandardMaterial({ color: '#a57649', roughness: 0.78 }),
    { castShadow: false, receiveShadow: true, name: 'living-floor' },
  );
  for (let i = -2; i <= 2; i++) {
    addBox(
      livingGroup,
      [ROOM_WIDTH, 0.006, 0.025],
      [LIVING_CENTER_X, 0.004, i * 1.05],
      floorboardMaterial,
      { castShadow: false, receiveShadow: true },
    );
  }
  // Living room back wall & right wall
  addBox(
    livingGroup,
    [ROOM_WIDTH + WALL_THICKNESS, WALL_HEIGHT, WALL_THICKNESS],
    [LIVING_CENTER_X, WALL_HEIGHT / 2, -ROOM_DEPTH / 2 - WALL_THICKNESS / 2],
    wallMaterial,
    { castShadow: false, receiveShadow: true, name: 'living-back-wall' },
  );
  addBox(
    livingGroup,
    [ROOM_WIDTH, 0.2, 0.05],
    [LIVING_CENTER_X, 0.1, -ROOM_DEPTH / 2 + 0.025],
    trimMaterial,
    { castShadow: false },
  );
  // Area rug
  addBox(
    livingGroup,
    [3.8, 0.026, 2.3],
    [LIVING_CENTER_X + 0.2, 0.015, 0.8],
    new THREE.MeshStandardMaterial({ color: '#d8c9b2', roughness: 0.98 }),
    { castShadow: false, receiveShadow: true },
  );
  addBox(
    livingGroup,
    [3.45, 0.032, 1.98],
    [LIVING_CENTER_X + 0.2, 0.02, 0.8],
    new THREE.MeshStandardMaterial({ color: '#5c4b3c', roughness: 0.98 }),
    { castShadow: false, receiveShadow: true },
  );

  // Sofa
  const sofaMat = new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.92 });
  const cushionMat = new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.92 });
  const sofaAccentMat = new THREE.MeshStandardMaterial({ color: '#c27849', roughness: 0.9 });
  addBox(livingGroup, [2.8, 0.42, 0.92], [LIVING_CENTER_X - 1.1, 0.25, -1.75], sofaMat);
  addBox(livingGroup, [2.8, 0.56, 0.24], [LIVING_CENTER_X - 1.1, 0.68, -2.1], sofaMat);
  addBox(livingGroup, [0.22, 0.45, 0.92], [LIVING_CENTER_X - 2.39, 0.56, -1.75], sofaMat);
  addBox(livingGroup, [0.22, 0.45, 0.92], [LIVING_CENTER_X + 0.19, 0.56, -1.75], sofaMat);
  addBox(livingGroup, [0.78, 0.16, 0.72], [LIVING_CENTER_X - 1.88, 0.5, -1.68], cushionMat);
  addBox(livingGroup, [0.78, 0.16, 0.72], [LIVING_CENTER_X - 1.1, 0.5, -1.68], cushionMat);
  addBox(livingGroup, [0.78, 0.16, 0.72], [LIVING_CENTER_X - 0.32, 0.5, -1.68], cushionMat);
  addBox(livingGroup, [0.38, 0.36, 0.14], [LIVING_CENTER_X - 2.02, 0.72, -1.92], sofaAccentMat);

  // Coffee table
  addBox(livingGroup, [1.65, 0.08, 0.85], [LIVING_CENTER_X - 0.3, 0.44, 0.55], darkWoodMaterial);
  for (const dx of [-0.7, 0.7]) {
    for (const dz of [-0.32, 0.32]) {
      addBox(livingGroup, [0.08, 0.4, 0.08], [LIVING_CENTER_X - 0.3 + dx, 0.2, 0.55 + dz], darkWoodMaterial);
    }
  }
  // Small potted floor plant
  const livingPot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.19, 0.14, 0.34, 16),
    new THREE.MeshStandardMaterial({ color: '#b46f43', roughness: 0.85 }),
  );
  livingPot.position.set(LIVING_CENTER_X + 2.85, 0.17, -2.05);
  livingPot.castShadow = true;
  livingGroup.add(livingPot);
  for (const [dx, dy, dz, scale] of [
    [0, 0.35, 0, 1.3],
    [0.14, 0.28, 0.06, 0.95],
    [-0.12, 0.3, -0.05, 0.9],
  ] as const) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.14 * scale, 12, 10), leafMaterial);
    leaf.position.set(LIVING_CENTER_X + 2.85 + dx, 0.24 + dy, -2.05 + dz);
    leaf.scale.set(0.8, 1.4, 0.8);
    leaf.castShadow = true;
    livingGroup.add(leaf);
  }

  // Living Room window + blind
  const livingWindowGroup = new THREE.Group();
  livingWindowGroup.name = 'living-window';
  livingGroup.add(livingWindowGroup);

  const livingSkyMaterial = new THREE.MeshStandardMaterial({
    color: '#9bd7ef',
    emissive: '#60a5fa',
    emissiveIntensity: 0.45,
    roughness: 0.4,
    metalness: 0,
  });
  addBox(
    livingWindowGroup,
    [WINDOW.width, WINDOW.height, 0.02],
    [LIVING_WINDOW_CENTER_X, WINDOW.centerY, -ROOM_DEPTH / 2 + 0.012],
    livingSkyMaterial,
    { castShadow: false, receiveShadow: false, name: 'living-window-sky' },
  );
  addBox(livingWindowGroup, [WINDOW.width + frameBar * 2, frameBar, 0.13], [LIVING_WINDOW_CENTER_X, WINDOW_MAX_Y + frameBar / 2, frameZ], trimMaterial, { castShadow: false });
  addBox(livingWindowGroup, [WINDOW.width + frameBar * 2, frameBar, 0.13], [LIVING_WINDOW_CENTER_X, WINDOW_MIN_Y - frameBar / 2, frameZ], trimMaterial, { castShadow: false });
  addBox(livingWindowGroup, [frameBar, WINDOW.height, 0.13], [LIVING_WINDOW_MIN_X - frameBar / 2, WINDOW.centerY, frameZ], trimMaterial, { castShadow: false });
  addBox(livingWindowGroup, [frameBar, WINDOW.height, 0.13], [LIVING_WINDOW_MAX_X + frameBar / 2, WINDOW.centerY, frameZ], trimMaterial, { castShadow: false });
  addBox(livingWindowGroup, [0.055, WINDOW.height, 0.07], [LIVING_WINDOW_CENTER_X, WINDOW.centerY, frameZ + 0.01], trimMaterial, { castShadow: false });
  addBox(livingWindowGroup, [WINDOW.width, 0.055, 0.07], [LIVING_WINDOW_CENTER_X, WINDOW.centerY, frameZ + 0.01], trimMaterial, { castShadow: false });
  addBox(livingWindowGroup, [WINDOW.width + 0.3, 0.09, 0.24], [LIVING_WINDOW_CENTER_X, WINDOW_MIN_Y - frameBar - 0.04, -ROOM_DEPTH / 2 + 0.13], trimMaterial, { castShadow: false });

  const livingLinenMaterial = linenMaterial.clone();
  const livingBlindPanel = new THREE.Mesh(
    new THREE.BoxGeometry(BLIND_WIDTH, 1, 0.045),
    livingLinenMaterial,
  );
  livingBlindPanel.name = 'living-blind-panel';
  livingBlindPanel.position.set(LIVING_WINDOW_CENTER_X, BLIND_TOP_Y - BLIND_OPEN_HEIGHT / 2, blindZ);
  livingBlindPanel.scale.y = BLIND_OPEN_HEIGHT;
  livingBlindPanel.castShadow = true;
  livingBlindPanel.receiveShadow = true;
  livingWindowGroup.add(livingBlindPanel);

  const livingBlindRail = addBox(
    livingWindowGroup,
    [BLIND_WIDTH + 0.02, 0.055, 0.07],
    [LIVING_WINDOW_CENTER_X, 0, blindZ + 0.025],
    woodMaterial,
    { castShadow: false, name: 'living-blind-rail' },
  );
  addBox(
    livingWindowGroup,
    [BLIND_WIDTH + 0.08, 0.14, 0.11],
    [LIVING_WINDOW_CENTER_X, WINDOW_MAX_Y + 0.13, blindZ + 0.04],
    livingLinenMaterial,
    { castShadow: false },
  );

  const { group: livingLightShaftGroup, material: livingLightShaftMaterial } =
    buildWindowLightShaft(
      LIVING_WINDOW_MIN_X,
      LIVING_WINDOW_MAX_X,
      'living-window-light',
    );
  livingWindowGroup.add(livingLightShaftGroup);

  // Living Room AC unit + status LED
  const livingAcGroup = new THREE.Group();
  livingAcGroup.name = 'living-air-conditioner';
  livingGroup.add(livingAcGroup);
  const livingAcBodyMaterial = acBodyMaterial.clone();
  addBox(livingAcGroup, [1.65, 0.46, 0.26], [LIVING_CENTER_X - 1.15, 2.98, -2.62], livingAcBodyMaterial);
  addBox(
    livingAcGroup,
    [1.42, 0.075, 0.03],
    [LIVING_CENTER_X - 1.15, 2.82, -2.48],
    new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.6 }),
    { castShadow: false },
  );
  const livingAcLedMaterial = new THREE.MeshStandardMaterial({
    color: AC_LED_OFF_COLOR,
    emissive: AC_LED_OFF_COLOR,
    emissiveIntensity: AC_LED_OFF_INTENSITY,
    roughness: 0.3,
    metalness: 0,
  });
  const livingAcLed = new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 12), livingAcLedMaterial);
  livingAcLed.name = 'living-ac-status-led';
  livingAcLed.position.set(LIVING_CENTER_X - 0.46, 3.03, -2.475);
  livingAcGroup.add(livingAcLed);

  // Living Room pendant light fixture
  const livingCeilingLight = new THREE.PointLight('#ffd9a0', 0, 16, 2);
  livingCeilingLight.name = 'living-ceiling-light';
  livingCeilingLight.position.set(LIVING_CENTER_X + 0.1, 2.95, 0.45);
  livingCeilingLight.castShadow = false;
  livingGroup.add(livingCeilingLight);

  const livingFixtureRod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.028, 0.86, 12),
    metalMaterial,
  );
  livingFixtureRod.position.set(LIVING_CENTER_X + 0.1, 3.58, 0.45);
  livingGroup.add(livingFixtureRod);

  const livingShadeMaterial = shadeMaterial.clone();
  const livingShade = new THREE.Mesh(
    new THREE.ConeGeometry(0.46, 0.34, 32, 1, true),
    livingShadeMaterial,
  );
  livingShade.name = 'living-light-shade';
  livingShade.position.set(LIVING_CENTER_X + 0.1, 3.25, 0.45);
  livingGroup.add(livingShade);

  const livingBulbMaterial = bulbMaterial.clone();
  const livingBulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 16), livingBulbMaterial);
  livingBulb.name = 'living-light-bulb';
  livingBulb.position.set(LIVING_CENTER_X + 0.1, 3.06, 0.45);
  livingGroup.add(livingBulb);

  // --- Interactive device tagging for raycasting ---
  const interactiveMeshes: THREE.Object3D[] = [];
  const tagDevice = (object: THREE.Object3D, device: InteractiveDevice) => {
    object.userData.device = device;
    interactiveMeshes.push(object);
  };
  tagDevice(fixtureRod, 'light');
  tagDevice(shade, 'light');
  tagDevice(bulb, 'light');
  acGroup.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      tagDevice(object, 'ac');
    }
  });
  tagDevice(blindPanel, 'blind');
  tagDevice(blindRail, 'blind');
  const windowSky = windowGroup.getObjectByName('window-sky');
  if (windowSky) {
    tagDevice(windowSky, 'blind');
  }

  tagDevice(doorPanel, 'door');
  tagDevice(doorHandleBedroom, 'door');
  tagDevice(doorHandleLiving, 'door');

  tagDevice(livingFixtureRod, 'living-light');
  tagDevice(livingShade, 'living-light');
  tagDevice(livingBulb, 'living-light');
  livingAcGroup.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      tagDevice(object, 'living-ac');
    }
  });
  tagDevice(livingBlindPanel, 'living-blind');
  tagDevice(livingBlindRail, 'living-blind');
  const livingWindowSky = livingWindowGroup.getObjectByName('living-window-sky');
  if (livingWindowSky) {
    tagDevice(livingWindowSky, 'living-blind');
  }

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let hoveredDevice: InteractiveDevice | null = null;

  const setHoveredDevice = (device: InteractiveDevice | null): void => {
    hoveredDevice = device;
    shadeMaterial.emissive.set(HOVER_COLOR_LIGHT);
    shadeMaterial.emissiveIntensity = device === 'light' ? HOVER_EMISSIVE_LIGHT : 0;

    acBodyMaterial.emissive.set(HOVER_COLOR_AC);
    acBodyMaterial.emissiveIntensity = device === 'ac' ? HOVER_EMISSIVE_DEFAULT : 0;

    linenMaterial.emissive.set(HOVER_COLOR_BLIND);
    linenMaterial.emissiveIntensity = device === 'blind' ? HOVER_EMISSIVE_DEFAULT : 0;

    doorMaterial.emissive.set(HOVER_COLOR_DOOR);
    doorMaterial.emissiveIntensity = device === 'door' ? HOVER_EMISSIVE_DEFAULT : 0;

    livingShadeMaterial.emissive.set(HOVER_COLOR_LIGHT);
    livingShadeMaterial.emissiveIntensity =
      device === 'living-light' ? HOVER_EMISSIVE_LIGHT : 0;

    livingAcBodyMaterial.emissive.set(HOVER_COLOR_AC);
    livingAcBodyMaterial.emissiveIntensity =
      device === 'living-ac' ? HOVER_EMISSIVE_DEFAULT : 0;

    livingLinenMaterial.emissive.set(HOVER_COLOR_BLIND);
    livingLinenMaterial.emissiveIntensity =
      device === 'living-blind' ? HOVER_EMISSIVE_DEFAULT : 0;
  };

  const getHoveredDevice = (): InteractiveDevice | null => hoveredDevice;

  const pickDevice = (ndcX: number, ndcY: number): InteractiveDevice | null => {
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    pointerNdc.set(ndcX, ndcY);
    raycaster.setFromCamera(pointerNdc, camera);
    const hits = raycaster.intersectObjects(interactiveMeshes, false);
    for (const hit of hits) {
      const device = hit.object.userData.device as InteractiveDevice | undefined;
      if (device) {
        return device;
      }
    }
    return null;
  };

  // --- Animation & camera tweening state ---
  let currentBlindHeight = BLIND_CLOSED_HEIGHT;
  let currentLivingBlindHeight = BLIND_OPEN_HEIGHT;
  let currentDoorAngle = 0;
  let activeRoomId = BEDROOM_ROOM_ID;
  let viewportWidth = 1600;
  let viewportHeight = 900;
  const currentCameraTarget = CAMERA_TARGET_BEDROOM.clone();
  const currentCameraPos = computeCameraPosition(
    CAMERA_TARGET_BEDROOM,
    CAMERA_BASE_POS_BEDROOM,
    viewportWidth,
    viewportHeight,
  );
  const desiredCameraTarget = currentCameraTarget.clone();
  const desiredCameraPos = currentCameraPos.clone();

  const updateDesiredCamera = () => {
    const rig = getCameraRig(activeRoomId);
    desiredCameraTarget.copy(rig.target);
    desiredCameraPos.copy(
      computeCameraPosition(rig.target, rig.basePos, viewportWidth, viewportHeight),
    );
  };

  const applyCameraNow = () => {
    camera.aspect = Math.max(viewportWidth, 1) / Math.max(viewportHeight, 1);
    camera.position.copy(currentCameraPos);
    camera.lookAt(currentCameraTarget);
    camera.updateProjectionMatrix();
  };

  const setActiveRoom = (
    roomId: string,
    options?: { immediate?: boolean },
  ): void => {
    activeRoomId = roomId === LIVING_ROOM_ID ? LIVING_ROOM_ID : BEDROOM_ROOM_ID;
    updateDesiredCamera();
    if (options?.immediate) {
      currentCameraTarget.copy(desiredCameraTarget);
      currentCameraPos.copy(desiredCameraPos);
      applyCameraNow();
    }
  };

  const getActiveRoom = (): string => activeRoomId;

  const setViewportSize = (width: number, height: number): void => {
    viewportWidth = Math.max(1, width);
    viewportHeight = Math.max(1, height);
    updateDesiredCamera();
    currentCameraTarget.copy(desiredCameraTarget);
    currentCameraPos.copy(desiredCameraPos);
    applyCameraNow();
  };

  let targetState: BedroomSceneState = {
    lightOn: false,
    lightBrightness: 100,
    acOn: false,
    blindState: 'closed',
    simTimeMin: DEFAULT_SIM_START_MINUTES,
    livingLightOn: false,
    livingLightBrightness: 100,
    livingAcOn: false,
    livingBlindState: 'open',
    doorState: 'closed',
    activeRoomId: BEDROOM_ROOM_ID,
  };

  const ambientOnColor = new THREE.Color('#ffe8c7');
  const ambientOffColor = new THREE.Color('#9db3d1');
  const bulbOnColor = new THREE.Color('#fff7e6');
  const bulbOffColor = new THREE.Color('#cbd5e1');
  const acLedOnColor = new THREE.Color(AC_LED_GREEN);
  const acLedOffColor = new THREE.Color(AC_LED_OFF_COLOR);

  const bgNightColor = new THREE.Color('#090f1d');
  const bgDawnColor = new THREE.Color('#273552');
  const bgDayColor = new THREE.Color('#1f3b5c');
  const skyNightColor = new THREE.Color('#172554');
  const skyDawnColor = new THREE.Color('#f59e0b');
  const skyDayColor = new THREE.Color('#9bd7ef');
  const sunNightColor = new THREE.Color('#64748b');
  const sunDawnColor = new THREE.Color('#fdba74');
  const sunDayColor = new THREE.Color('#fff7ed');

  const computeDaylightTargets = (state: BedroomSceneState) => {
    const simTimeMin = state.simTimeMin ?? DEFAULT_SIM_START_MINUTES;
    const hour = getSimHourOfDay(simTimeMin);
    const solar = computeSolarFactor(simTimeMin);
    const dawnFactor = Math.max(0, 1 - Math.abs(solar - 0.35) / 0.35) * (solar > 0 ? 1 : 0);

    const sunColor = sunNightColor.clone();
    if (solar > 0) {
      sunColor.lerp(sunDawnColor, Math.min(1, solar * 1.4));
      sunColor.lerp(sunDayColor, Math.min(1, Math.max(0, (solar - 0.25) / 0.75)));
    }

    const skyColor = skyNightColor.clone();
    if (solar > 0) {
      skyColor.lerp(skyDawnColor, dawnFactor * 0.85);
      skyColor.lerp(skyDayColor, Math.min(1, solar * 1.15));
    }

    const bgColor = bgNightColor.clone();
    if (solar > 0) {
      bgColor.lerp(bgDawnColor, Math.min(1, solar * 1.2));
      bgColor.lerp(bgDayColor, Math.max(0, (solar - 0.3) / 0.7));
    }

    const blindOpen = state.blindState === 'open';
    const livingBlindOpen = (state.livingBlindState ?? 'open') === 'open';
    const sunIntensity =
      0.12 + solar * (blindOpen ? 1.55 : 0.48);
    const skyEmissiveIntensity = 0.08 + solar * 0.72;
    const shaftOpacity = blindOpen ? solar * 0.22 : 0;
    const livingShaftOpacity = livingBlindOpen ? solar * 0.22 : 0;

    // Arc sunlight direction from east (06:00) through high south-behind-window (12:00) to west (18:00)
    const dayProgress = Math.min(1, Math.max(0, (hour - 6) / 12));
    const sunX = solar > 0 ? THREE.MathUtils.lerp(-4.5, 1.8, dayProgress) : -2.2;
    const sunY = solar > 0 ? 1.6 + solar * 4.4 : 2.8;

    return {
      solar,
      sunColor,
      skyColor,
      bgColor,
      sunIntensity,
      skyEmissiveIntensity,
      shaftOpacity,
      livingShaftOpacity,
      sunX,
      sunY,
    };
  };

  const getLightLevel = (state: BedroomSceneState): number => {
    if (!state.lightOn) return 0;
    return Math.min(1, Math.max(0, state.lightBrightness / 100));
  };

  const getLivingLightLevel = (state: BedroomSceneState): number => {
    if (!state.livingLightOn) return 0;
    const b = state.livingLightBrightness ?? 100;
    return Math.min(1, Math.max(0, b / 100));
  };

  const setBlindHeight = (height: number): void => {
    currentBlindHeight = height;
    blindPanel.scale.y = height;
    blindPanel.position.y = BLIND_TOP_Y - height / 2;
    blindRail.position.y = BLIND_TOP_Y - height - 0.02;
  };

  const setLivingBlindHeight = (height: number): void => {
    currentLivingBlindHeight = height;
    livingBlindPanel.scale.y = height;
    livingBlindPanel.position.y = BLIND_TOP_Y - height / 2;
    livingBlindRail.position.y = BLIND_TOP_Y - height - 0.02;
  };

  const setDoorAngle = (angle: number): void => {
    currentDoorAngle = angle;
    doorPivot.rotation.y = angle;
  };

  const applyState = (state: BedroomSceneState): void => {
    targetState = { ...state };
    const lightLevel = getLightLevel(state);
    const livingLightLevel = getLivingLightLevel(state);
    const daylight = computeDaylightTargets(state);

    ceilingLight.intensity = LIGHT_ON_POINT_INTENSITY * lightLevel;
    ambientLight.intensity = THREE.MathUtils.lerp(
      LIGHT_OFF_AMBIENT_INTENSITY + daylight.solar * 0.18,
      LIGHT_ON_AMBIENT_INTENSITY + daylight.solar * 0.1,
      Math.max(lightLevel, livingLightLevel),
    );
    ambientLight.color
      .copy(ambientOffColor)
      .lerp(ambientOnColor, Math.max(lightLevel, livingLightLevel));
    bulbMaterial.emissiveIntensity = THREE.MathUtils.lerp(
      BULB_OFF_EMISSIVE,
      BULB_ON_EMISSIVE,
      lightLevel,
    );
    bulbMaterial.color.copy(bulbOffColor).lerp(bulbOnColor, lightLevel);

    acLedMaterial.color.copy(state.acOn ? acLedOnColor : acLedOffColor);
    acLedMaterial.emissive.copy(state.acOn ? acLedOnColor : acLedOffColor);
    acLedMaterial.emissiveIntensity = state.acOn
      ? AC_LED_ON_INTENSITY
      : AC_LED_OFF_INTENSITY;

    // Living room devices
    livingCeilingLight.intensity = LIGHT_ON_POINT_INTENSITY * livingLightLevel;
    livingBulbMaterial.emissiveIntensity = THREE.MathUtils.lerp(
      BULB_OFF_EMISSIVE,
      BULB_ON_EMISSIVE,
      livingLightLevel,
    );
    livingBulbMaterial.color.copy(bulbOffColor).lerp(bulbOnColor, livingLightLevel);

    const livingAcOn = Boolean(state.livingAcOn);
    livingAcLedMaterial.color.copy(livingAcOn ? acLedOnColor : acLedOffColor);
    livingAcLedMaterial.emissive.copy(livingAcOn ? acLedOnColor : acLedOffColor);
    livingAcLedMaterial.emissiveIntensity = livingAcOn
      ? AC_LED_ON_INTENSITY
      : AC_LED_OFF_INTENSITY;

    windowLight.intensity = daylight.sunIntensity;
    windowLight.color.copy(daylight.sunColor);
    windowLight.position.set(daylight.sunX, daylight.sunY, -5.5);

    skyMaterial.color.copy(daylight.skyColor);
    skyMaterial.emissive.copy(daylight.skyColor);
    skyMaterial.emissiveIntensity = daylight.skyEmissiveIntensity;
    livingSkyMaterial.color.copy(daylight.skyColor);
    livingSkyMaterial.emissive.copy(daylight.skyColor);
    livingSkyMaterial.emissiveIntensity = daylight.skyEmissiveIntensity;

    if (scene.background instanceof THREE.Color) {
      scene.background.copy(daylight.bgColor);
    }

    lightShaftMaterial.color.copy(daylight.sunColor);
    lightShaftMaterial.opacity = daylight.shaftOpacity;
    lightShaftGroup.visible = daylight.shaftOpacity > 0.002;

    livingLightShaftMaterial.color.copy(daylight.sunColor);
    livingLightShaftMaterial.opacity = daylight.livingShaftOpacity;
    livingLightShaftGroup.visible = daylight.livingShaftOpacity > 0.002;

    const blindHeight =
      state.blindState === 'open' ? BLIND_OPEN_HEIGHT : BLIND_CLOSED_HEIGHT;
    setBlindHeight(blindHeight);

    const livingBlindState = state.livingBlindState ?? 'open';
    const livingBlindHeight =
      livingBlindState === 'open' ? BLIND_OPEN_HEIGHT : BLIND_CLOSED_HEIGHT;
    setLivingBlindHeight(livingBlindHeight);

    const doorAngle =
      state.doorState === 'open' ? DOOR_OPEN_ANGLE_RAD : 0;
    setDoorAngle(doorAngle);

    if (state.activeRoomId) {
      setActiveRoom(state.activeRoomId, { immediate: true });
    }
  };

  const setTargetState = (state: BedroomSceneState): void => {
    targetState = { ...state };
    if (state.activeRoomId) {
      setActiveRoom(state.activeRoomId);
    }
  };

  const stepAnimation = (dtSeconds: number): boolean => {
    const dt = Math.max(0, dtSeconds);
    const alpha = Math.min(1, 1 - Math.exp(-dt * ANIM_SPEED));
    const camAlpha = Math.min(1, 1 - Math.exp(-dt * CAMERA_SPEED));

    const lightLevel = getLightLevel(targetState);
    const livingLightLevel = getLivingLightLevel(targetState);
    const maxLightLevel = Math.max(lightLevel, livingLightLevel);
    const daylight = computeDaylightTargets(targetState);
    const targetCeiling = LIGHT_ON_POINT_INTENSITY * lightLevel;
    const targetLivingCeiling = LIGHT_ON_POINT_INTENSITY * livingLightLevel;
    const targetAmbient = THREE.MathUtils.lerp(
      LIGHT_OFF_AMBIENT_INTENSITY + daylight.solar * 0.18,
      LIGHT_ON_AMBIENT_INTENSITY + daylight.solar * 0.1,
      maxLightLevel,
    );
    const targetBulb = THREE.MathUtils.lerp(
      BULB_OFF_EMISSIVE,
      BULB_ON_EMISSIVE,
      lightLevel,
    );
    const targetLivingBulb = THREE.MathUtils.lerp(
      BULB_OFF_EMISSIVE,
      BULB_ON_EMISSIVE,
      livingLightLevel,
    );
    const targetAmbientColor = ambientOffColor
      .clone()
      .lerp(ambientOnColor, maxLightLevel);
    const targetBulbColor = bulbOffColor.clone().lerp(bulbOnColor, lightLevel);
    const targetLivingBulbColor = bulbOffColor
      .clone()
      .lerp(bulbOnColor, livingLightLevel);
    const targetAcLed = targetState.acOn ? AC_LED_ON_INTENSITY : AC_LED_OFF_INTENSITY;
    const livingAcOn = Boolean(targetState.livingAcOn);
    const targetLivingAcLed = livingAcOn ? AC_LED_ON_INTENSITY : AC_LED_OFF_INTENSITY;
    const targetBlind =
      targetState.blindState === 'open' ? BLIND_OPEN_HEIGHT : BLIND_CLOSED_HEIGHT;
    const targetLivingBlind =
      (targetState.livingBlindState ?? 'open') === 'open'
        ? BLIND_OPEN_HEIGHT
        : BLIND_CLOSED_HEIGHT;
    const targetDoorAngle =
      targetState.doorState === 'open' ? DOOR_OPEN_ANGLE_RAD : 0;

    const eps = 0.004;
    const nextCeiling = THREE.MathUtils.lerp(ceilingLight.intensity, targetCeiling, alpha);
    const nextLivingCeiling = THREE.MathUtils.lerp(
      livingCeilingLight.intensity,
      targetLivingCeiling,
      alpha,
    );
    const nextAmbient = THREE.MathUtils.lerp(ambientLight.intensity, targetAmbient, alpha);
    const nextBulb = THREE.MathUtils.lerp(bulbMaterial.emissiveIntensity, targetBulb, alpha);
    const nextLivingBulb = THREE.MathUtils.lerp(
      livingBulbMaterial.emissiveIntensity,
      targetLivingBulb,
      alpha,
    );
    const nextAcLed = THREE.MathUtils.lerp(acLedMaterial.emissiveIntensity, targetAcLed, alpha);
    const nextLivingAcLed = THREE.MathUtils.lerp(
      livingAcLedMaterial.emissiveIntensity,
      targetLivingAcLed,
      alpha,
    );
    const nextBlind = THREE.MathUtils.lerp(currentBlindHeight, targetBlind, alpha);
    const nextLivingBlind = THREE.MathUtils.lerp(
      currentLivingBlindHeight,
      targetLivingBlind,
      alpha,
    );
    const nextDoorAngle = THREE.MathUtils.lerp(currentDoorAngle, targetDoorAngle, alpha);
    const nextSun = THREE.MathUtils.lerp(windowLight.intensity, daylight.sunIntensity, alpha);
    const nextSkyEmissive = THREE.MathUtils.lerp(
      skyMaterial.emissiveIntensity,
      daylight.skyEmissiveIntensity,
      alpha,
    );
    const nextShaft = THREE.MathUtils.lerp(
      lightShaftMaterial.opacity,
      daylight.shaftOpacity,
      alpha,
    );
    const nextLivingShaft = THREE.MathUtils.lerp(
      livingLightShaftMaterial.opacity,
      daylight.livingShaftOpacity,
      alpha,
    );

    ceilingLight.intensity = nextCeiling;
    livingCeilingLight.intensity = nextLivingCeiling;
    ambientLight.intensity = nextAmbient;
    ambientLight.color.lerp(targetAmbientColor, alpha);
    bulbMaterial.emissiveIntensity = nextBulb;
    bulbMaterial.color.lerp(targetBulbColor, alpha);
    livingBulbMaterial.emissiveIntensity = nextLivingBulb;
    livingBulbMaterial.color.lerp(targetLivingBulbColor, alpha);
    acLedMaterial.emissiveIntensity = nextAcLed;
    acLedMaterial.color.lerp(targetState.acOn ? acLedOnColor : acLedOffColor, alpha);
    acLedMaterial.emissive.lerp(targetState.acOn ? acLedOnColor : acLedOffColor, alpha);
    livingAcLedMaterial.emissiveIntensity = nextLivingAcLed;
    livingAcLedMaterial.color.lerp(livingAcOn ? acLedOnColor : acLedOffColor, alpha);
    livingAcLedMaterial.emissive.lerp(livingAcOn ? acLedOnColor : acLedOffColor, alpha);

    windowLight.intensity = nextSun;
    windowLight.color.lerp(daylight.sunColor, alpha);
    windowLight.position.x = THREE.MathUtils.lerp(windowLight.position.x, daylight.sunX, alpha);
    windowLight.position.y = THREE.MathUtils.lerp(windowLight.position.y, daylight.sunY, alpha);

    skyMaterial.color.lerp(daylight.skyColor, alpha);
    skyMaterial.emissive.lerp(daylight.skyColor, alpha);
    skyMaterial.emissiveIntensity = nextSkyEmissive;
    livingSkyMaterial.color.lerp(daylight.skyColor, alpha);
    livingSkyMaterial.emissive.lerp(daylight.skyColor, alpha);
    livingSkyMaterial.emissiveIntensity = nextSkyEmissive;

    if (scene.background instanceof THREE.Color) {
      scene.background.lerp(daylight.bgColor, alpha);
    }

    lightShaftMaterial.color.lerp(daylight.sunColor, alpha);
    lightShaftMaterial.opacity = nextShaft;
    lightShaftGroup.visible = nextShaft > 0.002;

    livingLightShaftMaterial.color.lerp(daylight.sunColor, alpha);
    livingLightShaftMaterial.opacity = nextLivingShaft;
    livingLightShaftGroup.visible = nextLivingShaft > 0.002;

    setBlindHeight(nextBlind);
    setLivingBlindHeight(nextLivingBlind);
    setDoorAngle(nextDoorAngle);

    // Camera tween toward active room
    currentCameraTarget.lerp(desiredCameraTarget, camAlpha);
    currentCameraPos.lerp(desiredCameraPos, camAlpha);
    applyCameraNow();

    const cameraDist =
      currentCameraTarget.distanceTo(desiredCameraTarget) +
      currentCameraPos.distanceTo(desiredCameraPos);

    const settled =
      Math.abs(nextCeiling - targetCeiling) < 0.05 &&
      Math.abs(nextLivingCeiling - targetLivingCeiling) < 0.05 &&
      Math.abs(nextAmbient - targetAmbient) < eps &&
      Math.abs(nextBulb - targetBulb) < eps &&
      Math.abs(nextLivingBulb - targetLivingBulb) < eps &&
      Math.abs(nextAcLed - targetAcLed) < eps &&
      Math.abs(nextLivingAcLed - targetLivingAcLed) < eps &&
      Math.abs(nextBlind - targetBlind) < eps &&
      Math.abs(nextLivingBlind - targetLivingBlind) < eps &&
      Math.abs(nextDoorAngle - targetDoorAngle) < eps &&
      Math.abs(nextSun - daylight.sunIntensity) < eps &&
      Math.abs(nextShaft - daylight.shaftOpacity) < eps &&
      Math.abs(nextLivingShaft - daylight.livingShaftOpacity) < eps &&
      cameraDist < 0.02;

    if (settled) {
      applyState(targetState);
      currentCameraTarget.copy(desiredCameraTarget);
      currentCameraPos.copy(desiredCameraPos);
      applyCameraNow();
      return false;
    }
    return true;
  };

  const readVisuals = (): BedroomVisualReadout => ({
    ceilingLightIntensity: ceilingLight.intensity,
    ambientIntensity: ambientLight.intensity,
    bulbEmissiveIntensity: bulbMaterial.emissiveIntensity,
    acLedEmissiveIntensity: acLedMaterial.emissiveIntensity,
    acLedColorHex: acLedMaterial.emissive.getHex(),
    blindCoverageFraction: computeBlindCoverage(scene, blindPanel),
    sunLightIntensity: windowLight.intensity,
    sunColorHex: windowLight.color.getHex(),
    windowSkyColorHex: skyMaterial.color.getHex(),
    lightShaftOpacity: lightShaftMaterial.opacity,
    doorAngleRad: currentDoorAngle,
    cameraTargetX: currentCameraTarget.x,
    livingCeilingLightIntensity: livingCeilingLight.intensity,
    livingAcLedEmissiveIntensity: livingAcLedMaterial.emissiveIntensity,
    livingBlindCoverageFraction: computeBlindCoverage(
      scene,
      livingBlindPanel,
      LIVING_WINDOW_MIN_X,
      LIVING_WINDOW_MAX_X,
    ),
    livingLightShaftOpacity: livingLightShaftMaterial.opacity,
  });

  const dispose = (): void => {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        geometries.add(object.geometry);
        const material = object.material;
        if (Array.isArray(material)) {
          material.forEach((item) => materials.add(item));
        } else {
          materials.add(material);
        }
      }
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
  };

  applyState({
    lightOn: false,
    lightBrightness: 100,
    acOn: false,
    blindState: 'closed',
  });

  return {
    scene,
    camera,
    applyState,
    setTargetState,
    setActiveRoom,
    getActiveRoom,
    setViewportSize,
    stepAnimation,
    pickDevice,
    setHoveredDevice,
    getHoveredDevice,
    readVisuals,
    dispose,
  };
}
