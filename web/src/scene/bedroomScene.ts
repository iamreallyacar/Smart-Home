import * as THREE from 'three';
import {
  BEDROOM_ROOM_ID,
  DEFAULT_SIM_START_MINUTES,
  LIVING_ROOM_ID,
} from '@smart-home/shared';
import { createDaylightComputer } from './daylight';
import {
  buildAcUnit,
  buildBedroomShellAndFurniture,
  buildConnectingDoor,
  buildLivingShellAndFurniture,
  buildPendantLight,
  buildWindowWithBlind,
  createSharedPalette,
  type AcUnitRig,
  type PendantLightRig,
  type WindowRig,
} from './deviceBuilders';
import {
  AC_LED_GREEN,
  AC_LED_OFF_COLOR,
  AC_LED_OFF_INTENSITY,
  AC_LED_ON_INTENSITY,
  ANIM_SPEED,
  BLIND_CLOSED_HEIGHT,
  BLIND_OPEN_HEIGHT,
  BLIND_TOP_Y,
  BULB_OFF_EMISSIVE,
  BULB_ON_EMISSIVE,
  CAMERA_BASE_POS_BEDROOM,
  CAMERA_SPEED,
  CAMERA_TARGET_BEDROOM,
  DOOR_OPEN_ANGLE_RAD,
  HOVER_COLOR_AC,
  HOVER_COLOR_BLIND,
  HOVER_COLOR_DOOR,
  HOVER_COLOR_LIGHT,
  HOVER_EMISSIVE_DEFAULT,
  HOVER_EMISSIVE_LIGHT,
  LIGHT_OFF_AMBIENT_INTENSITY,
  LIGHT_ON_AMBIENT_INTENSITY,
  LIGHT_ON_POINT_INTENSITY,
  LIVING_CENTER_X,
  LIVING_WINDOW_CENTER_X,
  LIVING_WINDOW_MAX_X,
  LIVING_WINDOW_MIN_X,
  WINDOW,
  computeBlindCoverage,
  computeCameraPosition,
  frameBedroomCamera,
  getCameraRig,
  type BedroomDiorama,
  type BedroomSceneState,
  type BedroomVisualReadout,
  type InteractiveDevice,
} from './sceneConstants';

export {
  frameBedroomCamera,
  type BedroomDiorama,
  type BedroomSceneState,
  type BedroomVisualReadout,
  type InteractiveDevice,
};

interface RoomRigs {
  windowRig: WindowRig;
  acRig: AcUnitRig;
  pendantRig: PendantLightRig;
  currentBlindHeight: number;
}

function setRoomBlindHeight(room: RoomRigs, height: number): void {
  room.currentBlindHeight = height;
  room.windowRig.blindPanel.scale.y = height;
  room.windowRig.blindPanel.position.y = BLIND_TOP_Y - height / 2;
  room.windowRig.blindRail.position.y = BLIND_TOP_Y - height - 0.02;
}

export function buildBedroomDiorama(): BedroomDiorama {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b1220');

  const camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 100);
  frameBedroomCamera(camera, 1600, 900);

  const palette = createSharedPalette();

  // --- Bedroom ---
  buildBedroomShellAndFurniture(scene, palette);
  const bedroomRoom: RoomRigs = {
    windowRig: buildWindowWithBlind(scene, palette, {
      centerX: WINDOW.centerX,
      initialBlindHeight: BLIND_CLOSED_HEIGHT,
      namePrefix: '',
      shaftPrefix: 'window-light',
    }),
    acRig: buildAcUnit(scene, palette, { centerX: 1.0, namePrefix: '' }),
    pendantRig: buildPendantLight(scene, palette, {
      x: 0.8,
      z: 0.55,
      castShadow: true,
      namePrefix: '',
    }),
    currentBlindHeight: BLIND_CLOSED_HEIGHT,
  };

  // --- Global scene lights ---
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

  // --- Partition wall & connecting door ---
  const doorRig = buildConnectingDoor(scene, palette);

  // --- Living Room ---
  const livingGroup = new THREE.Group();
  livingGroup.name = 'living-room';
  scene.add(livingGroup);
  buildLivingShellAndFurniture(livingGroup, palette);
  const livingRoom: RoomRigs = {
    windowRig: buildWindowWithBlind(livingGroup, palette, {
      centerX: LIVING_WINDOW_CENTER_X,
      initialBlindHeight: BLIND_OPEN_HEIGHT,
      namePrefix: 'living',
      shaftPrefix: 'living-window-light',
    }),
    acRig: buildAcUnit(livingGroup, palette, {
      centerX: LIVING_CENTER_X - 1.15,
      namePrefix: 'living',
    }),
    pendantRig: buildPendantLight(livingGroup, palette, {
      x: LIVING_CENTER_X + 0.1,
      z: 0.45,
      castShadow: false,
      namePrefix: 'living',
    }),
    currentBlindHeight: BLIND_OPEN_HEIGHT,
  };

  // --- Interactive device tagging & raycasting ---
  const interactiveMeshes: THREE.Object3D[] = [];
  const tagDevice = (object: THREE.Object3D, device: InteractiveDevice) => {
    object.userData.device = device;
    interactiveMeshes.push(object);
  };
  const tagRoomDevices = (
    room: RoomRigs,
    lightDev: InteractiveDevice,
    acDev: InteractiveDevice,
    blindDev: InteractiveDevice,
  ) => {
    tagDevice(room.pendantRig.rod, lightDev);
    tagDevice(room.pendantRig.shade, lightDev);
    tagDevice(room.pendantRig.bulb, lightDev);
    room.acRig.group.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        tagDevice(object, acDev);
      }
    });
    tagDevice(room.windowRig.blindPanel, blindDev);
    tagDevice(room.windowRig.blindRail, blindDev);
    tagDevice(room.windowRig.windowSky, blindDev);
  };

  tagRoomDevices(bedroomRoom, 'light', 'ac', 'blind');
  tagRoomDevices(livingRoom, 'living-light', 'living-ac', 'living-blind');
  tagDevice(doorRig.doorPanel, 'door');
  tagDevice(doorRig.doorHandleBedroom, 'door');
  tagDevice(doorRig.doorHandleLiving, 'door');

  const hoverTargets: Array<{
    device: InteractiveDevice;
    material: THREE.MeshStandardMaterial;
    color: string;
    intensity: number;
  }> = [
    { device: 'light', material: bedroomRoom.pendantRig.shadeMaterial, color: HOVER_COLOR_LIGHT, intensity: HOVER_EMISSIVE_LIGHT },
    { device: 'ac', material: bedroomRoom.acRig.bodyMaterial, color: HOVER_COLOR_AC, intensity: HOVER_EMISSIVE_DEFAULT },
    { device: 'blind', material: bedroomRoom.windowRig.linenMaterial, color: HOVER_COLOR_BLIND, intensity: HOVER_EMISSIVE_DEFAULT },
    { device: 'door', material: doorRig.doorMaterial, color: HOVER_COLOR_DOOR, intensity: HOVER_EMISSIVE_DEFAULT },
    { device: 'living-light', material: livingRoom.pendantRig.shadeMaterial, color: HOVER_COLOR_LIGHT, intensity: HOVER_EMISSIVE_LIGHT },
    { device: 'living-ac', material: livingRoom.acRig.bodyMaterial, color: HOVER_COLOR_AC, intensity: HOVER_EMISSIVE_DEFAULT },
    { device: 'living-blind', material: livingRoom.windowRig.linenMaterial, color: HOVER_COLOR_BLIND, intensity: HOVER_EMISSIVE_DEFAULT },
  ];

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let hoveredDevice: InteractiveDevice | null = null;

  const setHoveredDevice = (device: InteractiveDevice | null): void => {
    hoveredDevice = device;
    for (const target of hoverTargets) {
      target.material.emissive.set(target.color);
      target.material.emissiveIntensity =
        device === target.device ? target.intensity : 0;
    }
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
      if (device) return device;
    }
    return null;
  };

  // --- Animation & camera tweening state ---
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

  const computeDaylightTargets = createDaylightComputer();

  const ambientOnColor = new THREE.Color('#ffe8c7');
  const ambientOffColor = new THREE.Color('#9db3d1');
  const bulbOnColor = new THREE.Color('#fff7e6');
  const bulbOffColor = new THREE.Color('#cbd5e1');
  const acLedOnColor = new THREE.Color(AC_LED_GREEN);
  const acLedOffColor = new THREE.Color(AC_LED_OFF_COLOR);

  // Pre-allocated scratch colors for stepAnimation (zero per-frame allocations)
  const scratchAmbientColor = new THREE.Color();
  const scratchBulbColor = new THREE.Color();
  const scratchLivingBulbColor = new THREE.Color();

  const getLightLevel = (on: boolean | undefined, brightness: number | undefined): number => {
    if (!on) return 0;
    return Math.min(1, Math.max(0, (brightness ?? 100) / 100));
  };

  const setDoorAngle = (angle: number): void => {
    currentDoorAngle = angle;
    doorRig.doorPivot.rotation.y = angle;
  };

  const applyRoomState = (
    room: RoomRigs,
    lightLevel: number,
    acOn: boolean,
    blindOpen: boolean,
    skyColor: THREE.Color,
    skyEmissiveIntensity: number,
    sunColor: THREE.Color,
    shaftOpacity: number,
  ) => {
    room.pendantRig.light.intensity = LIGHT_ON_POINT_INTENSITY * lightLevel;
    room.pendantRig.bulbMaterial.emissiveIntensity = THREE.MathUtils.lerp(
      BULB_OFF_EMISSIVE,
      BULB_ON_EMISSIVE,
      lightLevel,
    );
    room.pendantRig.bulbMaterial.color.copy(bulbOffColor).lerp(bulbOnColor, lightLevel);

    const ledColor = acOn ? acLedOnColor : acLedOffColor;
    room.acRig.ledMaterial.color.copy(ledColor);
    room.acRig.ledMaterial.emissive.copy(ledColor);
    room.acRig.ledMaterial.emissiveIntensity = acOn
      ? AC_LED_ON_INTENSITY
      : AC_LED_OFF_INTENSITY;

    room.windowRig.skyMaterial.color.copy(skyColor);
    room.windowRig.skyMaterial.emissive.copy(skyColor);
    room.windowRig.skyMaterial.emissiveIntensity = skyEmissiveIntensity;

    room.windowRig.lightShaftMaterial.color.copy(sunColor);
    room.windowRig.lightShaftMaterial.opacity = shaftOpacity;
    room.windowRig.lightShaftGroup.visible = shaftOpacity > 0.002;

    setRoomBlindHeight(room, blindOpen ? BLIND_OPEN_HEIGHT : BLIND_CLOSED_HEIGHT);
  };

  const applyState = (state: BedroomSceneState): void => {
    targetState = { ...state };
    const lightLevel = getLightLevel(state.lightOn, state.lightBrightness);
    const livingLightLevel = getLightLevel(state.livingLightOn, state.livingLightBrightness);
    const maxLightLevel = Math.max(lightLevel, livingLightLevel);
    const daylight = computeDaylightTargets(state);

    ambientLight.intensity = THREE.MathUtils.lerp(
      LIGHT_OFF_AMBIENT_INTENSITY + daylight.solar * 0.18,
      LIGHT_ON_AMBIENT_INTENSITY + daylight.solar * 0.1,
      maxLightLevel,
    );
    ambientLight.color.copy(ambientOffColor).lerp(ambientOnColor, maxLightLevel);

    windowLight.intensity = daylight.sunIntensity;
    windowLight.color.copy(daylight.sunColor);
    windowLight.position.set(daylight.sunX, daylight.sunY, -5.5);

    if (scene.background instanceof THREE.Color) {
      scene.background.copy(daylight.bgColor);
    }

    applyRoomState(
      bedroomRoom,
      lightLevel,
      state.acOn,
      state.blindState === 'open',
      daylight.skyColor,
      daylight.skyEmissiveIntensity,
      daylight.sunColor,
      daylight.shaftOpacity,
    );
    applyRoomState(
      livingRoom,
      livingLightLevel,
      Boolean(state.livingAcOn),
      (state.livingBlindState ?? 'open') === 'open',
      daylight.skyColor,
      daylight.skyEmissiveIntensity,
      daylight.sunColor,
      daylight.livingShaftOpacity,
    );

    setDoorAngle(state.doorState === 'open' ? DOOR_OPEN_ANGLE_RAD : 0);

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

  const stepRoomAnimation = (
    room: RoomRigs,
    lightLevel: number,
    acOn: boolean,
    blindOpen: boolean,
    shaftOpacity: number,
    skyColor: THREE.Color,
    skyEmissiveIntensity: number,
    sunColor: THREE.Color,
    bulbScratch: THREE.Color,
    alpha: number,
    eps: number,
  ): boolean => {
    const targetCeiling = LIGHT_ON_POINT_INTENSITY * lightLevel;
    const targetBulb = THREE.MathUtils.lerp(BULB_OFF_EMISSIVE, BULB_ON_EMISSIVE, lightLevel);
    const targetAcLed = acOn ? AC_LED_ON_INTENSITY : AC_LED_OFF_INTENSITY;
    const targetBlind = blindOpen ? BLIND_OPEN_HEIGHT : BLIND_CLOSED_HEIGHT;

    const nextCeiling = THREE.MathUtils.lerp(room.pendantRig.light.intensity, targetCeiling, alpha);
    const nextBulb = THREE.MathUtils.lerp(room.pendantRig.bulbMaterial.emissiveIntensity, targetBulb, alpha);
    const nextAcLed = THREE.MathUtils.lerp(room.acRig.ledMaterial.emissiveIntensity, targetAcLed, alpha);
    const nextBlind = THREE.MathUtils.lerp(room.currentBlindHeight, targetBlind, alpha);
    const nextSkyEmissive = THREE.MathUtils.lerp(
      room.windowRig.skyMaterial.emissiveIntensity,
      skyEmissiveIntensity,
      alpha,
    );
    const nextShaft = THREE.MathUtils.lerp(
      room.windowRig.lightShaftMaterial.opacity,
      shaftOpacity,
      alpha,
    );

    bulbScratch.copy(bulbOffColor).lerp(bulbOnColor, lightLevel);
    const ledColor = acOn ? acLedOnColor : acLedOffColor;

    room.pendantRig.light.intensity = nextCeiling;
    room.pendantRig.bulbMaterial.emissiveIntensity = nextBulb;
    room.pendantRig.bulbMaterial.color.lerp(bulbScratch, alpha);
    room.acRig.ledMaterial.emissiveIntensity = nextAcLed;
    room.acRig.ledMaterial.color.lerp(ledColor, alpha);
    room.acRig.ledMaterial.emissive.lerp(ledColor, alpha);

    room.windowRig.skyMaterial.color.lerp(skyColor, alpha);
    room.windowRig.skyMaterial.emissive.lerp(skyColor, alpha);
    room.windowRig.skyMaterial.emissiveIntensity = nextSkyEmissive;

    room.windowRig.lightShaftMaterial.color.lerp(sunColor, alpha);
    room.windowRig.lightShaftMaterial.opacity = nextShaft;
    room.windowRig.lightShaftGroup.visible = nextShaft > 0.002;

    setRoomBlindHeight(room, nextBlind);

    return (
      Math.abs(nextCeiling - targetCeiling) < 0.05 &&
      Math.abs(nextBulb - targetBulb) < eps &&
      Math.abs(nextAcLed - targetAcLed) < eps &&
      Math.abs(nextBlind - targetBlind) < eps &&
      Math.abs(nextShaft - shaftOpacity) < eps
    );
  };

  const stepAnimation = (dtSeconds: number): boolean => {
    const dt = Math.max(0, dtSeconds);
    const alpha = Math.min(1, 1 - Math.exp(-dt * ANIM_SPEED));
    const camAlpha = Math.min(1, 1 - Math.exp(-dt * CAMERA_SPEED));
    const eps = 0.004;

    const lightLevel = getLightLevel(targetState.lightOn, targetState.lightBrightness);
    const livingLightLevel = getLightLevel(
      targetState.livingLightOn,
      targetState.livingLightBrightness,
    );
    const maxLightLevel = Math.max(lightLevel, livingLightLevel);
    const daylight = computeDaylightTargets(targetState);

    const targetAmbient = THREE.MathUtils.lerp(
      LIGHT_OFF_AMBIENT_INTENSITY + daylight.solar * 0.18,
      LIGHT_ON_AMBIENT_INTENSITY + daylight.solar * 0.1,
      maxLightLevel,
    );
    const targetDoorAngle =
      targetState.doorState === 'open' ? DOOR_OPEN_ANGLE_RAD : 0;

    const nextAmbient = THREE.MathUtils.lerp(ambientLight.intensity, targetAmbient, alpha);
    const nextDoorAngle = THREE.MathUtils.lerp(currentDoorAngle, targetDoorAngle, alpha);
    const nextSun = THREE.MathUtils.lerp(windowLight.intensity, daylight.sunIntensity, alpha);

    scratchAmbientColor.copy(ambientOffColor).lerp(ambientOnColor, maxLightLevel);
    ambientLight.intensity = nextAmbient;
    ambientLight.color.lerp(scratchAmbientColor, alpha);

    windowLight.intensity = nextSun;
    windowLight.color.lerp(daylight.sunColor, alpha);
    windowLight.position.x = THREE.MathUtils.lerp(windowLight.position.x, daylight.sunX, alpha);
    windowLight.position.y = THREE.MathUtils.lerp(windowLight.position.y, daylight.sunY, alpha);

    if (scene.background instanceof THREE.Color) {
      scene.background.lerp(daylight.bgColor, alpha);
    }

    const bedroomSettled = stepRoomAnimation(
      bedroomRoom,
      lightLevel,
      targetState.acOn,
      targetState.blindState === 'open',
      daylight.shaftOpacity,
      daylight.skyColor,
      daylight.skyEmissiveIntensity,
      daylight.sunColor,
      scratchBulbColor,
      alpha,
      eps,
    );
    const livingSettled = stepRoomAnimation(
      livingRoom,
      livingLightLevel,
      Boolean(targetState.livingAcOn),
      (targetState.livingBlindState ?? 'open') === 'open',
      daylight.livingShaftOpacity,
      daylight.skyColor,
      daylight.skyEmissiveIntensity,
      daylight.sunColor,
      scratchLivingBulbColor,
      alpha,
      eps,
    );

    setDoorAngle(nextDoorAngle);

    currentCameraTarget.lerp(desiredCameraTarget, camAlpha);
    currentCameraPos.lerp(desiredCameraPos, camAlpha);
    applyCameraNow();

    const cameraDist =
      currentCameraTarget.distanceTo(desiredCameraTarget) +
      currentCameraPos.distanceTo(desiredCameraPos);

    const settled =
      bedroomSettled &&
      livingSettled &&
      Math.abs(nextAmbient - targetAmbient) < eps &&
      Math.abs(nextDoorAngle - targetDoorAngle) < eps &&
      Math.abs(nextSun - daylight.sunIntensity) < eps &&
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
    ceilingLightIntensity: bedroomRoom.pendantRig.light.intensity,
    ambientIntensity: ambientLight.intensity,
    bulbEmissiveIntensity: bedroomRoom.pendantRig.bulbMaterial.emissiveIntensity,
    acLedEmissiveIntensity: bedroomRoom.acRig.ledMaterial.emissiveIntensity,
    acLedColorHex: bedroomRoom.acRig.ledMaterial.emissive.getHex(),
    blindCoverageFraction: computeBlindCoverage(scene, bedroomRoom.windowRig.blindPanel),
    sunLightIntensity: windowLight.intensity,
    sunColorHex: windowLight.color.getHex(),
    windowSkyColorHex: bedroomRoom.windowRig.skyMaterial.color.getHex(),
    lightShaftOpacity: bedroomRoom.windowRig.lightShaftMaterial.opacity,
    doorAngleRad: currentDoorAngle,
    cameraTargetX: currentCameraTarget.x,
    livingCeilingLightIntensity: livingRoom.pendantRig.light.intensity,
    livingAcLedEmissiveIntensity: livingRoom.acRig.ledMaterial.emissiveIntensity,
    livingBlindCoverageFraction: computeBlindCoverage(
      scene,
      livingRoom.windowRig.blindPanel,
      LIVING_WINDOW_MIN_X,
      LIVING_WINDOW_MAX_X,
    ),
    livingLightShaftOpacity: livingRoom.windowRig.lightShaftMaterial.opacity,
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
