import * as THREE from 'three';
import {
  AC_LED_OFF_COLOR,
  AC_LED_OFF_INTENSITY,
  BLIND_TOP_Y,
  BLIND_WIDTH,
  BULB_OFF_EMISSIVE,
  DOOR_CENTER_Z,
  DOOR_HEIGHT,
  DOOR_WIDTH,
  HOVER_COLOR_DOOR,
  HOVER_COLOR_LIGHT,
  LIVING_CENTER_X,
  PARTITION_X,
  ROOM_DEPTH,
  ROOM_WIDTH,
  WALL_HEIGHT,
  WALL_THICKNESS,
  WINDOW,
  WINDOW_MAX_Y,
  WINDOW_MIN_Y,
  addBox,
} from './sceneConstants';

export interface SharedPalette {
  wallMaterial: THREE.MeshStandardMaterial;
  floorMaterial: THREE.MeshStandardMaterial;
  floorboardMaterial: THREE.MeshStandardMaterial;
  trimMaterial: THREE.MeshStandardMaterial;
  darkWoodMaterial: THREE.MeshStandardMaterial;
  woodMaterial: THREE.MeshStandardMaterial;
  mattressMaterial: THREE.MeshStandardMaterial;
  blanketMaterial: THREE.MeshStandardMaterial;
  pillowMaterial: THREE.MeshStandardMaterial;
  metalMaterial: THREE.MeshStandardMaterial;
  leafMaterial: THREE.MeshStandardMaterial;
}

export function createSharedPalette(): SharedPalette {
  return {
    wallMaterial: new THREE.MeshStandardMaterial({
      color: '#d8d2c6',
      roughness: 0.92,
      metalness: 0,
    }),
    floorMaterial: new THREE.MeshStandardMaterial({
      color: '#9a6a41',
      roughness: 0.78,
      metalness: 0,
    }),
    floorboardMaterial: new THREE.MeshStandardMaterial({
      color: '#84572f',
      roughness: 0.85,
      metalness: 0,
    }),
    trimMaterial: new THREE.MeshStandardMaterial({
      color: '#f4f1ea',
      roughness: 0.8,
      metalness: 0,
    }),
    darkWoodMaterial: new THREE.MeshStandardMaterial({
      color: '#4a3729',
      roughness: 0.82,
      metalness: 0,
    }),
    woodMaterial: new THREE.MeshStandardMaterial({
      color: '#6b4e38',
      roughness: 0.8,
      metalness: 0,
    }),
    mattressMaterial: new THREE.MeshStandardMaterial({
      color: '#f4efe4',
      roughness: 0.95,
      metalness: 0,
    }),
    blanketMaterial: new THREE.MeshStandardMaterial({
      color: '#3f6b8c',
      roughness: 0.95,
      metalness: 0,
    }),
    pillowMaterial: new THREE.MeshStandardMaterial({
      color: '#fffaf0',
      roughness: 0.95,
      metalness: 0,
    }),
    metalMaterial: new THREE.MeshStandardMaterial({
      color: '#334155',
      roughness: 0.45,
      metalness: 0.4,
    }),
    leafMaterial: new THREE.MeshStandardMaterial({
      color: '#3f7a4c',
      roughness: 0.8,
    }),
  };
}

const SHAFT_WINDOW_Z = -ROOM_DEPTH / 2 + 0.08;
const SHAFT_FLOOR_Y = 0.025;
const RAY_SLOPE_X = 0.16;
const RAY_SLOPE_Z = 1.05;

function projectToFloor(x: number, y: number): [number, number, number] {
  const dropY = y - SHAFT_FLOOR_Y;
  return [x + dropY * RAY_SLOPE_X, SHAFT_FLOOR_Y, SHAFT_WINDOW_Z + dropY * RAY_SLOPE_Z];
}

function pushQuad(
  target: number[],
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
): void {
  target.push(...a, ...b, ...c, ...a, ...c, ...d);
}

function buildWindowLightShaft(
  minX: number,
  maxX: number,
  prefix: string,
): { group: THREE.Group; material: THREE.MeshBasicMaterial } {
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

  const wBL: [number, number, number] = [minX, WINDOW_MIN_Y, SHAFT_WINDOW_Z];
  const wBR: [number, number, number] = [maxX, WINDOW_MIN_Y, SHAFT_WINDOW_Z];
  const wTR: [number, number, number] = [maxX, WINDOW_MAX_Y, SHAFT_WINDOW_Z];
  const wTL: [number, number, number] = [minX, WINDOW_MAX_Y, SHAFT_WINDOW_Z];

  const fBL = projectToFloor(minX, WINDOW_MIN_Y);
  const fBR = projectToFloor(maxX, WINDOW_MIN_Y);
  const fTR = projectToFloor(maxX, WINDOW_MAX_Y);
  const fTL = projectToFloor(minX, WINDOW_MAX_Y);

  const beamPositions: number[] = [];
  pushQuad(beamPositions, wTL, wTR, fTR, fTL);
  pushQuad(beamPositions, wBL, wBR, fBR, fBL);
  pushQuad(beamPositions, wBL, wTL, fTL, fBL);
  pushQuad(beamPositions, wBR, wTR, fTR, fBR);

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
}

export interface WindowRig {
  group: THREE.Group;
  skyMaterial: THREE.MeshStandardMaterial;
  linenMaterial: THREE.MeshStandardMaterial;
  blindPanel: THREE.Mesh;
  blindRail: THREE.Mesh;
  windowSky: THREE.Mesh;
  lightShaftGroup: THREE.Group;
  lightShaftMaterial: THREE.MeshBasicMaterial;
}

export function buildWindowWithBlind(
  parent: THREE.Object3D,
  palette: SharedPalette,
  options: {
    centerX: number;
    initialBlindHeight: number;
    namePrefix: string;
    shaftPrefix: string;
  },
): WindowRig {
  const { centerX, initialBlindHeight, namePrefix, shaftPrefix } = options;
  const minX = centerX - WINDOW.width / 2;
  const maxX = centerX + WINDOW.width / 2;
  const p = namePrefix ? `${namePrefix}-` : '';

  const group = new THREE.Group();
  group.name = `${p}window`;
  parent.add(group);

  const skyMaterial = new THREE.MeshStandardMaterial({
    color: '#9bd7ef',
    emissive: '#60a5fa',
    emissiveIntensity: 0.45,
    roughness: 0.4,
    metalness: 0,
  });
  const windowSky = addBox(
    group,
    [WINDOW.width, WINDOW.height, 0.02],
    [centerX, WINDOW.centerY, -ROOM_DEPTH / 2 + 0.012],
    skyMaterial,
    { castShadow: false, receiveShadow: false, name: `${p}window-sky` },
  );

  const frameZ = -ROOM_DEPTH / 2 + 0.06;
  const frameBar = 0.11;
  addBox(group, [WINDOW.width + frameBar * 2, frameBar, 0.13], [centerX, WINDOW_MAX_Y + frameBar / 2, frameZ], palette.trimMaterial, { castShadow: false });
  addBox(group, [WINDOW.width + frameBar * 2, frameBar, 0.13], [centerX, WINDOW_MIN_Y - frameBar / 2, frameZ], palette.trimMaterial, { castShadow: false });
  addBox(group, [frameBar, WINDOW.height, 0.13], [minX - frameBar / 2, WINDOW.centerY, frameZ], palette.trimMaterial, { castShadow: false });
  addBox(group, [frameBar, WINDOW.height, 0.13], [maxX + frameBar / 2, WINDOW.centerY, frameZ], palette.trimMaterial, { castShadow: false });
  addBox(group, [0.055, WINDOW.height, 0.07], [centerX, WINDOW.centerY, frameZ + 0.01], palette.trimMaterial, { castShadow: false });
  addBox(group, [WINDOW.width, 0.055, 0.07], [centerX, WINDOW.centerY, frameZ + 0.01], palette.trimMaterial, { castShadow: false });
  addBox(group, [WINDOW.width + 0.3, 0.09, 0.24], [centerX, WINDOW_MIN_Y - frameBar - 0.04, -ROOM_DEPTH / 2 + 0.13], palette.trimMaterial, { castShadow: false });

  const linenMaterial = new THREE.MeshStandardMaterial({
    color: '#e7dcc8',
    roughness: 0.95,
    metalness: 0,
  });
  const blindZ = -ROOM_DEPTH / 2 + 0.15;
  const blindPanel = new THREE.Mesh(
    new THREE.BoxGeometry(BLIND_WIDTH, 1, 0.045),
    linenMaterial,
  );
  blindPanel.name = `${p}blind-panel`;
  blindPanel.position.set(centerX, BLIND_TOP_Y - initialBlindHeight / 2, blindZ);
  blindPanel.scale.y = initialBlindHeight;
  blindPanel.castShadow = true;
  blindPanel.receiveShadow = true;
  group.add(blindPanel);

  const blindRail = addBox(
    group,
    [BLIND_WIDTH + 0.02, 0.055, 0.07],
    [centerX, 0, blindZ + 0.025],
    palette.woodMaterial,
    { castShadow: false, name: `${p}blind-rail` },
  );

  addBox(
    group,
    [BLIND_WIDTH + 0.08, 0.14, 0.11],
    [centerX, WINDOW_MAX_Y + 0.13, blindZ + 0.04],
    linenMaterial,
    { castShadow: false },
  );

  const { group: lightShaftGroup, material: lightShaftMaterial } =
    buildWindowLightShaft(minX, maxX, shaftPrefix);
  group.add(lightShaftGroup);

  return {
    group,
    skyMaterial,
    linenMaterial,
    blindPanel,
    blindRail,
    windowSky,
    lightShaftGroup,
    lightShaftMaterial,
  };
}

export interface AcUnitRig {
  group: THREE.Group;
  bodyMaterial: THREE.MeshStandardMaterial;
  ledMaterial: THREE.MeshStandardMaterial;
}

export function buildAcUnit(
  parent: THREE.Object3D,
  palette: SharedPalette,
  options: { centerX: number; namePrefix: string },
): AcUnitRig {
  const { centerX, namePrefix } = options;
  const p = namePrefix ? `${namePrefix}-` : '';

  const group = new THREE.Group();
  group.name = `${p}air-conditioner`;
  parent.add(group);

  const bodyMaterial = new THREE.MeshStandardMaterial({
    color: '#f8fafc',
    roughness: 0.45,
    metalness: 0.05,
  });
  addBox(group, [1.65, 0.46, 0.26], [centerX, 2.98, -2.62], bodyMaterial);
  addBox(
    group,
    [1.42, 0.075, 0.03],
    [centerX, 2.82, -2.48],
    new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.6 }),
    { castShadow: false },
  );
  // 5 louver slats across the vent on every AC unit
  for (let i = -2; i <= 2; i++) {
    addBox(
      group,
      [0.24, 0.022, 0.012],
      [centerX - 0.24 + i * 0.29, 2.82, -2.46],
      palette.trimMaterial,
      { castShadow: false, receiveShadow: false },
    );
  }

  const ledMaterial = new THREE.MeshStandardMaterial({
    color: AC_LED_OFF_COLOR,
    emissive: AC_LED_OFF_COLOR,
    emissiveIntensity: AC_LED_OFF_INTENSITY,
    roughness: 0.3,
    metalness: 0,
  });
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 12), ledMaterial);
  led.name = `${p}ac-status-led`;
  led.position.set(centerX + 0.69, 3.03, -2.475);
  group.add(led);

  return { group, bodyMaterial, ledMaterial };
}

export interface PendantLightRig {
  light: THREE.PointLight;
  rod: THREE.Mesh;
  shade: THREE.Mesh;
  bulb: THREE.Mesh;
  shadeMaterial: THREE.MeshStandardMaterial;
  bulbMaterial: THREE.MeshStandardMaterial;
}

export function buildPendantLight(
  parent: THREE.Object3D,
  palette: SharedPalette,
  options: { x: number; z: number; castShadow: boolean; namePrefix: string },
): PendantLightRig {
  const { x, z, castShadow, namePrefix } = options;
  const p = namePrefix ? `${namePrefix}-` : '';

  const light = new THREE.PointLight('#ffd9a0', 0, 16, 2);
  light.name = `${p}ceiling-light`;
  light.position.set(x, 2.95, z);
  light.castShadow = castShadow;
  if (castShadow) {
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.bias = -0.002;
    light.shadow.radius = 4;
  }
  parent.add(light);

  const rod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.028, 0.86, 12),
    palette.metalMaterial,
  );
  rod.position.set(x, 3.58, z);
  rod.castShadow = castShadow;
  parent.add(rod);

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
  shade.name = `${p}light-shade`;
  shade.position.set(x, 3.25, z);
  shade.castShadow = castShadow;
  parent.add(shade);

  const bulbMaterial = new THREE.MeshStandardMaterial({
    color: '#fff4d6',
    emissive: '#ffb347',
    emissiveIntensity: BULB_OFF_EMISSIVE,
    roughness: 0.35,
    metalness: 0,
  });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 16), bulbMaterial);
  bulb.name = `${p}light-bulb`;
  bulb.position.set(x, 3.06, z);
  parent.add(bulb);

  return { light, rod, shade, bulb, shadeMaterial, bulbMaterial };
}

export interface ConnectingDoorRig {
  doorPivot: THREE.Group;
  doorPanel: THREE.Mesh;
  doorHandleBedroom: THREE.Mesh;
  doorHandleLiving: THREE.Mesh;
  doorMaterial: THREE.MeshStandardMaterial;
}

export function buildConnectingDoor(
  parent: THREE.Object3D,
  palette: SharedPalette,
): ConnectingDoorRig {
  const doorMinZ = DOOR_CENTER_Z - DOOR_WIDTH / 2;
  const doorMaxZ = DOOR_CENTER_Z + DOOR_WIDTH / 2;
  const backWallSpan = doorMinZ - -ROOM_DEPTH / 2;
  const frontWallSpan = ROOM_DEPTH / 2 - doorMaxZ;
  const headerHeight = WALL_HEIGHT - DOOR_HEIGHT;

  addBox(
    parent,
    [WALL_THICKNESS, WALL_HEIGHT, backWallSpan],
    [PARTITION_X, WALL_HEIGHT / 2, -ROOM_DEPTH / 2 + backWallSpan / 2],
    palette.wallMaterial,
    { castShadow: false, receiveShadow: true, name: 'partition-wall-back' },
  );
  addBox(
    parent,
    [WALL_THICKNESS, WALL_HEIGHT, frontWallSpan],
    [PARTITION_X, WALL_HEIGHT / 2, doorMaxZ + frontWallSpan / 2],
    palette.wallMaterial,
    { castShadow: false, receiveShadow: true, name: 'partition-wall-front' },
  );
  addBox(
    parent,
    [WALL_THICKNESS, headerHeight, DOOR_WIDTH],
    [PARTITION_X, DOOR_HEIGHT + headerHeight / 2, DOOR_CENTER_Z],
    palette.wallMaterial,
    { castShadow: false, receiveShadow: true, name: 'partition-wall-header' },
  );
  addBox(parent, [WALL_THICKNESS + 0.06, 0.1, DOOR_WIDTH + 0.16], [PARTITION_X, DOOR_HEIGHT + 0.05, DOOR_CENTER_Z], palette.trimMaterial, { castShadow: false });
  addBox(parent, [WALL_THICKNESS + 0.06, DOOR_HEIGHT, 0.08], [PARTITION_X, DOOR_HEIGHT / 2, doorMinZ - 0.04], palette.trimMaterial, { castShadow: false });
  addBox(parent, [WALL_THICKNESS + 0.06, DOOR_HEIGHT, 0.08], [PARTITION_X, DOOR_HEIGHT / 2, doorMaxZ + 0.04], palette.trimMaterial, { castShadow: false });

  const doorPivot = new THREE.Group();
  doorPivot.name = 'connecting-door-pivot';
  doorPivot.position.set(PARTITION_X, 0, doorMinZ);
  parent.add(doorPivot);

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

  return { doorPivot, doorPanel, doorHandleBedroom, doorHandleLiving, doorMaterial };
}

export function buildBedroomShellAndFurniture(
  scene: THREE.Scene,
  palette: SharedPalette,
): void {
  const base = addBox(
    scene,
    [ROOM_WIDTH + 0.5, 0.28, ROOM_DEPTH + 0.4],
    [0, -0.22, 0],
    new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.85 }),
    { castShadow: false, receiveShadow: true, name: 'diorama-base' },
  );
  base.receiveShadow = true;

  addBox(scene, [ROOM_WIDTH, 0.16, ROOM_DEPTH], [0, -0.08, 0], palette.floorMaterial, {
    castShadow: false,
    receiveShadow: true,
    name: 'floor',
  });
  for (let i = -2; i <= 2; i++) {
    addBox(scene, [ROOM_WIDTH, 0.006, 0.025], [0, 0.004, i * 1.05], palette.floorboardMaterial, {
      castShadow: false,
      receiveShadow: true,
    });
  }
  addBox(
    scene,
    [ROOM_WIDTH + WALL_THICKNESS, WALL_HEIGHT, WALL_THICKNESS],
    [0, WALL_HEIGHT / 2, -ROOM_DEPTH / 2 - WALL_THICKNESS / 2],
    palette.wallMaterial,
    { castShadow: false, receiveShadow: true, name: 'back-wall' },
  );
  addBox(
    scene,
    [WALL_THICKNESS, WALL_HEIGHT, ROOM_DEPTH],
    [-ROOM_WIDTH / 2 - WALL_THICKNESS / 2, WALL_HEIGHT / 2, 0],
    palette.wallMaterial,
    { castShadow: false, receiveShadow: true, name: 'left-wall' },
  );
  addBox(scene, [ROOM_WIDTH, 0.2, 0.05], [0, 0.1, -ROOM_DEPTH / 2 + 0.025], palette.trimMaterial, {
    castShadow: false,
  });
  addBox(scene, [0.05, 0.2, ROOM_DEPTH], [-ROOM_WIDTH / 2 + 0.025, 0.1, 0], palette.trimMaterial, {
    castShadow: false,
  });

  // Rug
  addBox(scene, [3.0, 0.026, 1.9], [0.8, 0.015, 1.15], new THREE.MeshStandardMaterial({ color: '#d8c9b2', roughness: 0.98 }), {
    castShadow: false,
    receiveShadow: true,
  });
  addBox(scene, [2.72, 0.032, 1.64], [0.8, 0.02, 1.15], new THREE.MeshStandardMaterial({ color: '#365d68', roughness: 0.98 }), {
    castShadow: false,
    receiveShadow: true,
  });

  // Bed
  const bedGroup = new THREE.Group();
  bedGroup.name = 'bed';
  scene.add(bedGroup);
  addBox(bedGroup, [2.1, 0.36, 2.3], [0.85, 0.28, -1.18], palette.darkWoodMaterial);
  for (const x of [0.0, 1.7]) {
    for (const z of [-2.2, -0.2]) {
      addBox(bedGroup, [0.14, 0.12, 0.14], [x, 0.06, z], palette.darkWoodMaterial);
    }
  }
  addBox(bedGroup, [2.16, 1.08, 0.14], [0.85, 0.82, -2.34], palette.darkWoodMaterial);
  addBox(bedGroup, [1.78, 0.66, 0.09], [0.85, 0.86, -2.255], palette.woodMaterial, { castShadow: false });
  addBox(bedGroup, [1.94, 0.27, 2.1], [0.85, 0.59, -1.18], palette.mattressMaterial);
  addBox(bedGroup, [1.99, 0.11, 1.32], [0.85, 0.755, -0.73], palette.blanketMaterial);
  addBox(bedGroup, [2.0, 0.12, 0.2], [0.85, 0.76, -1.33], palette.blanketMaterial, { castShadow: false });
  const leftPillow = addBox(bedGroup, [0.74, 0.17, 0.43], [0.4, 0.81, -1.92], palette.pillowMaterial);
  leftPillow.rotation.y = 0.06;
  const rightPillow = addBox(bedGroup, [0.74, 0.17, 0.43], [1.3, 0.81, -1.92], palette.pillowMaterial);
  rightPillow.rotation.y = -0.05;

  // Nightstand, books, plant
  const nightstandX = -1.82;
  addBox(scene, [0.86, 0.62, 0.54], [nightstandX, 0.31, -2.34], palette.woodMaterial);
  addBox(scene, [0.94, 0.07, 0.62], [nightstandX, 0.655, -2.34], palette.darkWoodMaterial);
  addBox(scene, [0.66, 0.2, 0.03], [nightstandX, 0.44, -2.06], palette.darkWoodMaterial, { castShadow: false });
  const knob = new THREE.Mesh(
    new THREE.SphereGeometry(0.035, 12, 10),
    new THREE.MeshStandardMaterial({ color: '#d6b98c', roughness: 0.35, metalness: 0.6 }),
  );
  knob.position.set(nightstandX, 0.44, -2.04);
  scene.add(knob);

  addBox(scene, [0.36, 0.055, 0.26], [-2.02, 0.718, -2.35], new THREE.MeshStandardMaterial({ color: '#8b3a3a', roughness: 0.85 }), { castShadow: false });
  addBox(scene, [0.32, 0.05, 0.24], [-2.0, 0.77, -2.35], new THREE.MeshStandardMaterial({ color: '#2f5d50', roughness: 0.85 }), { castShadow: false });
  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.09, 0.2, 16),
    new THREE.MeshStandardMaterial({ color: '#bf7649', roughness: 0.85 }),
  );
  pot.position.set(-1.47, 0.79, -2.34);
  pot.castShadow = true;
  scene.add(pot);
  for (const [dx, dy, dz, scale] of [
    [0, 0.19, 0, 1],
    [0.09, 0.15, 0.04, 0.75],
    [-0.08, 0.16, -0.03, 0.7],
    [0.02, 0.14, -0.09, 0.65],
  ] as const) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.11 * scale, 12, 10), palette.leafMaterial);
    leaf.position.set(-1.47 + dx, 0.81 + dy, -2.34 + dz);
    leaf.scale.set(0.75, 1.35, 0.75);
    leaf.castShadow = true;
    scene.add(leaf);
  }

  // Wall frame decor
  const labelMaterial = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.5 });
  addBox(scene, [0.62, 0.82, 0.04], [2.72, 2.25, -ROOM_DEPTH / 2 + 0.02], palette.darkWoodMaterial, { castShadow: false });
  addBox(scene, [0.5, 0.7, 0.03], [2.72, 2.25, -ROOM_DEPTH / 2 + 0.045], labelMaterial, { castShadow: false });
}

export function buildLivingShellAndFurniture(
  livingGroup: THREE.Group,
  palette: SharedPalette,
): void {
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
      palette.floorboardMaterial,
      { castShadow: false, receiveShadow: true },
    );
  }
  addBox(
    livingGroup,
    [ROOM_WIDTH + WALL_THICKNESS, WALL_HEIGHT, WALL_THICKNESS],
    [LIVING_CENTER_X, WALL_HEIGHT / 2, -ROOM_DEPTH / 2 - WALL_THICKNESS / 2],
    palette.wallMaterial,
    { castShadow: false, receiveShadow: true, name: 'living-back-wall' },
  );
  addBox(
    livingGroup,
    [ROOM_WIDTH, 0.2, 0.05],
    [LIVING_CENTER_X, 0.1, -ROOM_DEPTH / 2 + 0.025],
    palette.trimMaterial,
    { castShadow: false },
  );

  // Area rug
  addBox(livingGroup, [3.8, 0.026, 2.3], [LIVING_CENTER_X + 0.2, 0.015, 0.8], new THREE.MeshStandardMaterial({ color: '#d8c9b2', roughness: 0.98 }), {
    castShadow: false,
    receiveShadow: true,
  });
  addBox(livingGroup, [3.45, 0.032, 1.98], [LIVING_CENTER_X + 0.2, 0.02, 0.8], new THREE.MeshStandardMaterial({ color: '#5c4b3c', roughness: 0.98 }), {
    castShadow: false,
    receiveShadow: true,
  });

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
  addBox(livingGroup, [1.65, 0.08, 0.85], [LIVING_CENTER_X - 0.3, 0.44, 0.55], palette.darkWoodMaterial);
  for (const dx of [-0.7, 0.7]) {
    for (const dz of [-0.32, 0.32]) {
      addBox(livingGroup, [0.08, 0.4, 0.08], [LIVING_CENTER_X - 0.3 + dx, 0.2, 0.55 + dz], palette.darkWoodMaterial);
    }
  }

  // Potted floor plant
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
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.14 * scale, 12, 10), palette.leafMaterial);
    leaf.position.set(LIVING_CENTER_X + 2.85 + dx, 0.24 + dy, -2.05 + dz);
    leaf.scale.set(0.8, 1.4, 0.8);
    leaf.castShadow = true;
    livingGroup.add(leaf);
  }
}
