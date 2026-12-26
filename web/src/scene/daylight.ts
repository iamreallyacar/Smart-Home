import * as THREE from 'three';
import {
  DEFAULT_SIM_START_MINUTES,
  computeSolarFactor,
  getSimHourOfDay,
} from '@smart-home/shared';
import type { BedroomSceneState } from './sceneConstants';

export interface DaylightTargets {
  solar: number;
  sunColor: THREE.Color;
  skyColor: THREE.Color;
  bgColor: THREE.Color;
  sunIntensity: number;
  skyEmissiveIntensity: number;
  shaftOpacity: number;
  livingShaftOpacity: number;
  sunX: number;
  sunY: number;
}

export function createDaylightComputer(): (state: BedroomSceneState) => DaylightTargets {
  const bgNightColor = new THREE.Color('#090f1d');
  const bgDawnColor = new THREE.Color('#273552');
  const bgDayColor = new THREE.Color('#1f3b5c');
  const skyNightColor = new THREE.Color('#172554');
  const skyDawnColor = new THREE.Color('#f59e0b');
  const skyDayColor = new THREE.Color('#9bd7ef');
  const sunNightColor = new THREE.Color('#64748b');
  const sunDawnColor = new THREE.Color('#fdba74');
  const sunDayColor = new THREE.Color('#fff7ed');

  // Reused scratch colors — zero per-frame allocations
  const sunColor = new THREE.Color();
  const skyColor = new THREE.Color();
  const bgColor = new THREE.Color();

  const targets: DaylightTargets = {
    solar: 0,
    sunColor,
    skyColor,
    bgColor,
    sunIntensity: 0.12,
    skyEmissiveIntensity: 0.08,
    shaftOpacity: 0,
    livingShaftOpacity: 0,
    sunX: -2.2,
    sunY: 2.8,
  };

  return (state: BedroomSceneState): DaylightTargets => {
    const simTimeMin = state.simTimeMin ?? DEFAULT_SIM_START_MINUTES;
    const hour = getSimHourOfDay(simTimeMin);
    const solar = computeSolarFactor(simTimeMin);
    const dawnFactor =
      Math.max(0, 1 - Math.abs(solar - 0.35) / 0.35) * (solar > 0 ? 1 : 0);

    sunColor.copy(sunNightColor);
    if (solar > 0) {
      sunColor.lerp(sunDawnColor, Math.min(1, solar * 1.4));
      sunColor.lerp(sunDayColor, Math.min(1, Math.max(0, (solar - 0.25) / 0.75)));
    }

    skyColor.copy(skyNightColor);
    if (solar > 0) {
      skyColor.lerp(skyDawnColor, dawnFactor * 0.85);
      skyColor.lerp(skyDayColor, Math.min(1, solar * 1.15));
    }

    bgColor.copy(bgNightColor);
    if (solar > 0) {
      bgColor.lerp(bgDawnColor, Math.min(1, solar * 1.2));
      bgColor.lerp(bgDayColor, Math.max(0, (solar - 0.3) / 0.7));
    }

    const blindOpen = state.blindState === 'open';
    const livingBlindOpen = (state.livingBlindState ?? 'open') === 'open';
    const openBlindCount = (blindOpen ? 1 : 0) + (livingBlindOpen ? 1 : 0);
    const sunIntensity =
      0.12 + solar * (0.48 + (openBlindCount / 2) * (1.55 - 0.48));
    const skyEmissiveIntensity = 0.08 + solar * 0.72;
    const shaftOpacity = blindOpen ? solar * 0.22 : 0;
    const livingShaftOpacity = livingBlindOpen ? solar * 0.22 : 0;

    // Arc sunlight direction from east (06:00) through high south-behind-window (12:00) to west (18:00)
    const dayProgress = Math.min(1, Math.max(0, (hour - 6) / 12));
    const sunX = solar > 0 ? THREE.MathUtils.lerp(-4.5, 1.8, dayProgress) : -2.2;
    const sunY = solar > 0 ? 1.6 + solar * 4.4 : 2.8;

    targets.solar = solar;
    targets.sunIntensity = sunIntensity;
    targets.skyEmissiveIntensity = skyEmissiveIntensity;
    targets.shaftOpacity = shaftOpacity;
    targets.livingShaftOpacity = livingShaftOpacity;
    targets.sunX = sunX;
    targets.sunY = sunY;
    return targets;
  };
}
