import * as THREE from 'three';
import {
  DEFAULT_SIM_START_MINUTES,
  computeSolarFactor,
  getSimHourOfDay,
  type BlindState,
} from '@smart-home/shared';

export interface BedroomSceneState {
  lightOn: boolean;
  lightBrightness: number;
  acOn: boolean;
  blindState: BlindState;
  simTimeMin?: number;
}

export type InteractiveDevice = 'light' | 'ac' | 'blind';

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
}

export interface BedroomDiorama {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  applyState(state: BedroomSceneState): void;
  setTargetState(state: BedroomSceneState): void;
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
const HOVER_EMISSIVE_LIGHT = 0.28;
const HOVER_EMISSIVE_DEFAULT = 0.22;

const CAMERA_TARGET = new THREE.Vector3(0.05, 1.5, -0.25);
const CAMERA_BASE_POSITION = new THREE.Vector3(7.4, 5.4, 8.8);

export function frameBedroomCamera(
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
): void {
  const aspect = Math.max(width, 1) / Math.max(height, 1);
  const distanceScale = Math.max(1, 1.45 / Math.max(aspect, 0.45));
  camera.aspect = aspect;
  camera.position
    .copy(CAMERA_BASE_POSITION)
    .sub(CAMERA_TARGET)
    .multiplyScalar(distanceScale)
    .add(CAMERA_TARGET);
  camera.lookAt(CAMERA_TARGET);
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

function computeBlindCoverage(scene: THREE.Scene, blindPanel: THREE.Mesh): number {
  scene.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(blindPanel);
  if (bounds.isEmpty()) return 0;

  const overlapX = Math.max(
    0,
    Math.min(bounds.max.x, WINDOW_MAX_X) - Math.max(bounds.min.x, WINDOW_MIN_X),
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

  // Subtle translucent sunlight shaft entering through the window when open during daytime
  const lightShaftMaterial = new THREE.MeshBasicMaterial({
    color: '#ffe8a8',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const lightShaftGroup = new THREE.Group();
  lightShaftGroup.name = 'window-light-shaft';

  const shaftWindowZ = -ROOM_DEPTH / 2 + 0.08;
  const shaftFloorY = 0.025;
  const raySlopeX = 0.16;
  const raySlopeZ = 1.05;

  const projectToFloor = (x: number, y: number): [number, number, number] => {
    const dropY = y - shaftFloorY;
    return [x + dropY * raySlopeX, shaftFloorY, shaftWindowZ + dropY * raySlopeZ];
  };

  // Exact 4 window corners -> exact 4 matching corners on the floor
  const wBL: [number, number, number] = [WINDOW_MIN_X, WINDOW_MIN_Y, shaftWindowZ];
  const wBR: [number, number, number] = [WINDOW_MAX_X, WINDOW_MIN_Y, shaftWindowZ];
  const wTR: [number, number, number] = [WINDOW_MAX_X, WINDOW_MAX_Y, shaftWindowZ];
  const wTL: [number, number, number] = [WINDOW_MIN_X, WINDOW_MAX_Y, shaftWindowZ];

  const fBL = projectToFloor(WINDOW_MIN_X, WINDOW_MIN_Y);
  const fBR = projectToFloor(WINDOW_MAX_X, WINDOW_MIN_Y);
  const fTR = projectToFloor(WINDOW_MAX_X, WINDOW_MAX_Y);
  const fTL = projectToFloor(WINDOW_MIN_X, WINDOW_MAX_Y);

  const pushQuad = (
    target: number[],
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
  ) => {
    target.push(...a, ...b, ...c, ...a, ...c, ...d);
  };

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
  const beamMesh = new THREE.Mesh(beamGeometry, lightShaftMaterial);
  beamMesh.name = 'window-light-beam';
  lightShaftGroup.add(beamMesh);

  const floorPatchPositions: number[] = [];
  pushQuad(floorPatchPositions, fBL, fBR, fTR, fTL);
  const floorPatchGeometry = new THREE.BufferGeometry();
  floorPatchGeometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(floorPatchPositions, 3),
  );
  floorPatchGeometry.computeVertexNormals();
  const floorPatchMesh = new THREE.Mesh(floorPatchGeometry, lightShaftMaterial);
  floorPatchMesh.name = 'window-light-patch';
  lightShaftGroup.add(floorPatchMesh);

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
      if (device === 'light' || device === 'ac' || device === 'blind') {
        return device;
      }
    }
    return null;
  };

  // --- Animation state ---
  let currentBlindHeight = BLIND_CLOSED_HEIGHT;
  let targetState: BedroomSceneState = {
    lightOn: false,
    lightBrightness: 100,
    acOn: false,
    blindState: 'closed',
    simTimeMin: DEFAULT_SIM_START_MINUTES,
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
    const sunIntensity =
      0.12 + solar * (blindOpen ? 1.55 : 0.48);
    const skyEmissiveIntensity = 0.08 + solar * 0.72;
    const shaftOpacity = blindOpen ? solar * 0.22 : 0;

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
      sunX,
      sunY,
    };
  };

  const getLightLevel = (state: BedroomSceneState): number => {
    if (!state.lightOn) return 0;
    return Math.min(1, Math.max(0, state.lightBrightness / 100));
  };

  const setBlindHeight = (height: number): void => {
    currentBlindHeight = height;
    blindPanel.scale.y = height;
    blindPanel.position.y = BLIND_TOP_Y - height / 2;
    blindRail.position.y = BLIND_TOP_Y - height - 0.02;
  };

  const applyState = (state: BedroomSceneState): void => {
    targetState = { ...state };
    const lightLevel = getLightLevel(state);
    const daylight = computeDaylightTargets(state);

    ceilingLight.intensity = LIGHT_ON_POINT_INTENSITY * lightLevel;
    ambientLight.intensity = THREE.MathUtils.lerp(
      LIGHT_OFF_AMBIENT_INTENSITY + daylight.solar * 0.18,
      LIGHT_ON_AMBIENT_INTENSITY + daylight.solar * 0.1,
      lightLevel,
    );
    ambientLight.color
      .copy(ambientOffColor)
      .lerp(ambientOnColor, lightLevel);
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

    windowLight.intensity = daylight.sunIntensity;
    windowLight.color.copy(daylight.sunColor);
    windowLight.position.set(daylight.sunX, daylight.sunY, -5.5);

    skyMaterial.color.copy(daylight.skyColor);
    skyMaterial.emissive.copy(daylight.skyColor);
    skyMaterial.emissiveIntensity = daylight.skyEmissiveIntensity;

    if (scene.background instanceof THREE.Color) {
      scene.background.copy(daylight.bgColor);
    }

    lightShaftMaterial.color.copy(daylight.sunColor);
    lightShaftMaterial.opacity = daylight.shaftOpacity;
    lightShaftGroup.visible = daylight.shaftOpacity > 0.002;

    const blindHeight =
      state.blindState === 'open' ? BLIND_OPEN_HEIGHT : BLIND_CLOSED_HEIGHT;
    setBlindHeight(blindHeight);
  };

  const setTargetState = (state: BedroomSceneState): void => {
    targetState = { ...state };
  };

  const stepAnimation = (dtSeconds: number): boolean => {
    const dt = Math.max(0, dtSeconds);
    const alpha = Math.min(1, 1 - Math.exp(-dt * ANIM_SPEED));

    const lightLevel = getLightLevel(targetState);
    const daylight = computeDaylightTargets(targetState);
    const targetCeiling = LIGHT_ON_POINT_INTENSITY * lightLevel;
    const targetAmbient = THREE.MathUtils.lerp(
      LIGHT_OFF_AMBIENT_INTENSITY + daylight.solar * 0.18,
      LIGHT_ON_AMBIENT_INTENSITY + daylight.solar * 0.1,
      lightLevel,
    );
    const targetBulb = THREE.MathUtils.lerp(
      BULB_OFF_EMISSIVE,
      BULB_ON_EMISSIVE,
      lightLevel,
    );
    const targetAmbientColor = ambientOffColor
      .clone()
      .lerp(ambientOnColor, lightLevel);
    const targetBulbColor = bulbOffColor.clone().lerp(bulbOnColor, lightLevel);
    const targetAcLed = targetState.acOn ? AC_LED_ON_INTENSITY : AC_LED_OFF_INTENSITY;
    const targetBlind =
      targetState.blindState === 'open' ? BLIND_OPEN_HEIGHT : BLIND_CLOSED_HEIGHT;

    const eps = 0.004;
    const nextCeiling = THREE.MathUtils.lerp(ceilingLight.intensity, targetCeiling, alpha);
    const nextAmbient = THREE.MathUtils.lerp(ambientLight.intensity, targetAmbient, alpha);
    const nextBulb = THREE.MathUtils.lerp(bulbMaterial.emissiveIntensity, targetBulb, alpha);
    const nextAcLed = THREE.MathUtils.lerp(acLedMaterial.emissiveIntensity, targetAcLed, alpha);
    const nextBlind = THREE.MathUtils.lerp(currentBlindHeight, targetBlind, alpha);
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

    ceilingLight.intensity = nextCeiling;
    ambientLight.intensity = nextAmbient;
    ambientLight.color.lerp(targetAmbientColor, alpha);
    bulbMaterial.emissiveIntensity = nextBulb;
    bulbMaterial.color.lerp(targetBulbColor, alpha);
    acLedMaterial.emissiveIntensity = nextAcLed;
    acLedMaterial.color.lerp(targetState.acOn ? acLedOnColor : acLedOffColor, alpha);
    acLedMaterial.emissive.lerp(targetState.acOn ? acLedOnColor : acLedOffColor, alpha);

    windowLight.intensity = nextSun;
    windowLight.color.lerp(daylight.sunColor, alpha);
    windowLight.position.x = THREE.MathUtils.lerp(windowLight.position.x, daylight.sunX, alpha);
    windowLight.position.y = THREE.MathUtils.lerp(windowLight.position.y, daylight.sunY, alpha);

    skyMaterial.color.lerp(daylight.skyColor, alpha);
    skyMaterial.emissive.lerp(daylight.skyColor, alpha);
    skyMaterial.emissiveIntensity = nextSkyEmissive;

    if (scene.background instanceof THREE.Color) {
      scene.background.lerp(daylight.bgColor, alpha);
    }

    lightShaftMaterial.color.lerp(daylight.sunColor, alpha);
    lightShaftMaterial.opacity = nextShaft;
    lightShaftGroup.visible = nextShaft > 0.002;

    setBlindHeight(nextBlind);

    const settled =
      Math.abs(nextCeiling - targetCeiling) < 0.05 &&
      Math.abs(nextAmbient - targetAmbient) < eps &&
      Math.abs(nextBulb - targetBulb) < eps &&
      Math.abs(nextAcLed - targetAcLed) < eps &&
      Math.abs(nextBlind - targetBlind) < eps &&
      Math.abs(nextSun - daylight.sunIntensity) < eps &&
      Math.abs(nextShaft - daylight.shaftOpacity) < eps;

    if (settled) {
      applyState(targetState);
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
    stepAnimation,
    pickDevice,
    setHoveredDevice,
    getHoveredDevice,
    readVisuals,
    dispose,
  };
}
