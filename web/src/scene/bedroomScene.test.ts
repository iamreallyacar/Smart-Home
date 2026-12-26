import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  buildBedroomDiorama,
  type BedroomSceneState,
  type BedroomVisualReadout,
} from './bedroomScene';

function makeState(
  lightOn: boolean,
  acOn: boolean,
  blindState: BedroomSceneState['blindState'],
  lightBrightness: number = 100,
): BedroomSceneState {
  return { lightOn, lightBrightness, acOn, blindState };
}

function assertVisualStateMatches(
  state: BedroomSceneState,
  visuals: BedroomVisualReadout,
): void {
  assert.ok(Number.isFinite(visuals.ceilingLightIntensity));
  assert.ok(Number.isFinite(visuals.ambientIntensity));
  assert.ok(Number.isFinite(visuals.bulbEmissiveIntensity));
  assert.ok(Number.isFinite(visuals.acLedEmissiveIntensity));
  assert.ok(Number.isFinite(visuals.blindCoverageFraction));
  assert.ok(
    visuals.blindCoverageFraction >= 0 && visuals.blindCoverageFraction <= 1,
  );

  if (state.lightOn && state.lightBrightness > 0) {
    assert.ok(
      visuals.ceilingLightIntensity > 0,
      'ceiling light should be illuminated when lightOn is true and brightness > 0',
    );
    assert.ok(
      visuals.bulbEmissiveIntensity > 0.04,
      'bulb should glow when lightOn is true and brightness > 0',
    );
  } else {
    assert.equal(
      visuals.ceilingLightIntensity,
      0,
      'ceiling light should be off when lightOn is false or brightness is 0',
    );
  }

  if (state.acOn) {
    assert.ok(
      visuals.acLedEmissiveIntensity > 0.5,
      'AC status LED should be lit when acOn is true',
    );
    const red = (visuals.acLedColorHex >> 16) & 0xff;
    const green = (visuals.acLedColorHex >> 8) & 0xff;
    const blue = visuals.acLedColorHex & 0xff;
    assert.ok(
      green > red && green > blue,
      'AC status LED should glow green when acOn is true',
    );
  } else {
    assert.ok(
      visuals.acLedEmissiveIntensity < 0.2,
      'AC status LED should be dark when acOn is false',
    );
  }

  if (state.blindState === 'closed') {
    assert.ok(
      visuals.blindCoverageFraction >= 0.99,
      'closed blind should cover the window',
    );
  } else {
    assert.ok(
      visuals.blindCoverageFraction <= 0.15,
      'open blind should reveal the window',
    );
  }
}

function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('V2 Slice 7 — 3D bedroom diorama visual state & dimmer intensity', () => {
  it('illuminates and scales bedroom light intensity smoothly with dimmer brightness', () => {
    const diorama = buildBedroomDiorama();
    try {
      diorama.applyState(makeState(false, false, 'closed', 100));
      const lightOff = diorama.readVisuals();

      diorama.applyState(makeState(true, false, 'closed', 0));
      const dimZero = diorama.readVisuals();

      diorama.applyState(makeState(true, false, 'closed', 50));
      const dimHalf = diorama.readVisuals();

      diorama.applyState(makeState(true, false, 'closed', 100));
      const dimFull = diorama.readVisuals();

      assert.equal(lightOff.ceilingLightIntensity, 0);
      assert.equal(dimZero.ceilingLightIntensity, 0);
      assert.ok(dimHalf.ceilingLightIntensity > dimZero.ceilingLightIntensity);
      assert.ok(dimFull.ceilingLightIntensity > dimHalf.ceilingLightIntensity);
      assert.ok(dimHalf.ambientIntensity > lightOff.ambientIntensity);
      assert.ok(dimFull.ambientIntensity > dimHalf.ambientIntensity);
      assert.ok(dimHalf.bulbEmissiveIntensity > lightOff.bulbEmissiveIntensity);
      assert.ok(dimFull.bulbEmissiveIntensity > dimHalf.bulbEmissiveIntensity);
      assert.ok(dimFull.ceilingLightIntensity > lightOff.ceilingLightIntensity + 20);

      assertVisualStateMatches(makeState(false, false, 'closed', 100), lightOff);
      assertVisualStateMatches(makeState(true, false, 'closed', 0), dimZero);
      assertVisualStateMatches(makeState(true, false, 'closed', 50), dimHalf);
      assertVisualStateMatches(makeState(true, false, 'closed', 100), dimFull);
    } finally {
      diorama.dispose();
    }
  });

  it('lights the AC status LED only while the air conditioner is on', () => {
    const diorama = buildBedroomDiorama();
    try {
      diorama.applyState(makeState(false, false, 'closed'));
      const acOff = diorama.readVisuals();
      diorama.applyState(makeState(false, true, 'closed'));
      const acOn = diorama.readVisuals();

      assertVisualStateMatches(makeState(false, false, 'closed'), acOff);
      assertVisualStateMatches(makeState(false, true, 'closed'), acOn);
      assert.ok(acOn.acLedEmissiveIntensity > acOff.acLedEmissiveIntensity * 10);
    } finally {
      diorama.dispose();
    }
  });

  it('closes the blind over the window and opens it to reveal the window', () => {
    const diorama = buildBedroomDiorama();
    try {
      diorama.applyState(makeState(false, false, 'open'));
      const open = diorama.readVisuals();
      diorama.applyState(makeState(false, false, 'closed'));
      const closed = diorama.readVisuals();

      assertVisualStateMatches(makeState(false, false, 'open'), open);
      assertVisualStateMatches(makeState(false, false, 'closed'), closed);
      assert.ok(closed.blindCoverageFraction >= 0.999);
      assert.ok(open.blindCoverageFraction <= 0.12);
      assert.ok(
        closed.blindCoverageFraction - open.blindCoverageFraction > 0.85,
      );
    } finally {
      diorama.dispose();
    }
  });

  it('preserves visual invariants and memoryless transitions under deterministic-seed state chaos', () => {
    const seed = 20261224;
    const rng = createRng(seed);
    const diorama = buildBedroomDiorama();
    const freshReference = buildBedroomDiorama();
    try {
      for (let step = 0; step < 250; step++) {
        const nextState: BedroomSceneState = Object.freeze({
          lightOn: rng() < 0.5,
          lightBrightness: Math.floor(rng() * 101),
          acOn: rng() < 0.5,
          blindState: rng() < 0.5 ? 'open' : 'closed',
        });

        diorama.applyState(nextState);
        const visuals = diorama.readVisuals();
        assertVisualStateMatches(nextState, visuals);

        diorama.applyState(nextState);
        assert.deepEqual(diorama.readVisuals(), visuals);

        if (step % 25 === 0) {
          freshReference.applyState(nextState);
          assert.deepEqual(freshReference.readVisuals(), visuals);
        }
      }
    } finally {
      diorama.dispose();
      freshReference.dispose();
    }
  });

  it('picks light, AC, and blind via raycasting (including open window for blind)', () => {
    const diorama = buildBedroomDiorama();
    try {
      const projectObjectCenter = (name: string) => {
        diorama.scene.updateMatrixWorld(true);
        diorama.camera.updateMatrixWorld(true);
        const obj = diorama.scene.getObjectByName(name);
        assert.ok(obj, `expected scene object "${name}"`);
        const center = new THREE.Box3().setFromObject(obj).getCenter(new THREE.Vector3());
        center.project(diorama.camera);
        return { x: center.x, y: center.y };
      };

      const lightPt = projectObjectCenter('light-bulb');
      assert.equal(diorama.pickDevice(lightPt.x, lightPt.y), 'light');

      const acPt = projectObjectCenter('air-conditioner');
      assert.equal(diorama.pickDevice(acPt.x, acPt.y), 'ac');

      diorama.applyState(makeState(false, false, 'closed'));
      const blindPt = new THREE.Vector3(-2.35, 1.85, -2.6).project(diorama.camera);
      assert.equal(diorama.pickDevice(blindPt.x, blindPt.y), 'blind');

      diorama.applyState(makeState(false, false, 'open'));
      assert.equal(diorama.pickDevice(blindPt.x, blindPt.y), 'blind');

      assert.equal(diorama.pickDevice(-0.98, 0.98), null);

      assert.equal(diorama.getHoveredDevice(), null);
      diorama.setHoveredDevice('ac');
      assert.equal(diorama.getHoveredDevice(), 'ac');
      diorama.setHoveredDevice(null);
      assert.equal(diorama.getHoveredDevice(), null);
    } finally {
      diorama.dispose();
    }
  });

  it('smoothly animates toward target state without overshoot and settles', () => {
    const diorama = buildBedroomDiorama();
    try {
      diorama.applyState(makeState(false, false, 'closed', 100));
      const start = diorama.readVisuals();
      const target = makeState(true, true, 'open', 80);
      diorama.setTargetState(target);

      let keepGoing = diorama.stepAnimation(0.05);
      const mid = diorama.readVisuals();
      assert.equal(keepGoing, true);
      assert.ok(mid.ceilingLightIntensity > start.ceilingLightIntensity);
      assert.ok(mid.ceilingLightIntensity < 42 * 0.8);
      assert.ok(mid.acLedEmissiveIntensity > start.acLedEmissiveIntensity);
      assert.ok(mid.blindCoverageFraction < start.blindCoverageFraction);

      for (let i = 0; i < 60 && keepGoing; i++) {
        keepGoing = diorama.stepAnimation(0.05);
      }
      assert.equal(keepGoing, false);
      assertVisualStateMatches(target, diorama.readVisuals());
    } finally {
      diorama.dispose();
    }
  });

  it('ties sunlight, sky tint, and window light shafts to the simulation clock and blind state', () => {
    const diorama = buildBedroomDiorama();
    try {
      // Midday (12:00) with blind open -> strong sun, bright sky, visible light shaft
      diorama.applyState({
        lightOn: false,
        lightBrightness: 100,
        acOn: false,
        blindState: 'open',
        simTimeMin: 12 * 60,
      });
      const noonOpen = diorama.readVisuals();

      // Midday (12:00) with blind closed -> reduced sun, zero light shaft
      diorama.applyState({
        lightOn: false,
        lightBrightness: 100,
        acOn: false,
        blindState: 'closed',
        simTimeMin: 12 * 60,
      });
      const noonClosed = diorama.readVisuals();

      // Midnight (00:00) with blind open -> dim moonlight, darker sky, zero light shaft
      diorama.applyState({
        lightOn: false,
        lightBrightness: 100,
        acOn: false,
        blindState: 'open',
        simTimeMin: 0,
      });
      const nightOpen = diorama.readVisuals();

      assert.ok(noonOpen.sunLightIntensity > noonClosed.sunLightIntensity);
      assert.ok(noonOpen.sunLightIntensity > nightOpen.sunLightIntensity * 3);
      assert.ok(noonOpen.lightShaftOpacity > 0.1);
      assert.equal(noonClosed.lightShaftOpacity, 0);
      assert.equal(nightOpen.lightShaftOpacity, 0);
      assert.notEqual(noonOpen.windowSkyColorHex, nightOpen.windowSkyColorHex);

      // Verify sunbeam connects flush to the floor sunlight patch (no mid-air gap)
      diorama.scene.updateMatrixWorld(true);
      const beam = diorama.scene.getObjectByName('window-light-beam');
      const patch = diorama.scene.getObjectByName('window-light-patch');
      assert.ok(beam && patch, 'expected window-light-beam and window-light-patch');
      const beamBox = new THREE.Box3().setFromObject(beam);
      const patchBox = new THREE.Box3().setFromObject(patch);
      assert.ok(
        Math.abs(beamBox.min.y - patchBox.min.y) < 0.001,
        `beam bottom (${beamBox.min.y}) must meet floor patch (${patchBox.min.y})`,
      );
      assert.ok(
        Math.abs(beamBox.max.z - patchBox.max.z) < 0.001,
        `beam max.z (${beamBox.max.z}) must meet floor patch max.z (${patchBox.max.z})`,
      );
      assert.ok(
        Math.abs(beamBox.max.x - patchBox.max.x) < 0.001,
        `beam max.x (${beamBox.max.x}) must meet floor patch max.x (${patchBox.max.x})`,
      );
    } finally {
      diorama.dispose();
    }
  });
});

describe('Slice 9 — Living Room, clickable connecting door & camera tweening', () => {
  it('updates Living Room devices, swings the connecting door, and tweens camera between rooms', () => {
    const diorama = buildBedroomDiorama();
    try {
      diorama.applyState({
        lightOn: false,
        lightBrightness: 100,
        acOn: false,
        blindState: 'closed',
        livingLightOn: false,
        livingLightBrightness: 100,
        livingAcOn: false,
        livingBlindState: 'open',
        doorState: 'closed',
        activeRoomId: 'bedroom',
      });
      const initial = diorama.readVisuals();
      assert.equal(initial.doorAngleRad, 0);
      assert.equal(initial.livingCeilingLightIntensity, 0);
      assert.ok(initial.livingAcLedEmissiveIntensity < 0.2);
      assert.ok(initial.livingBlindCoverageFraction <= 0.15);
      assert.equal(diorama.getActiveRoom(), 'bedroom');

      // Apply open door + active Living Room devices
      diorama.setTargetState({
        lightOn: false,
        lightBrightness: 100,
        acOn: false,
        blindState: 'closed',
        livingLightOn: true,
        livingLightBrightness: 75,
        livingAcOn: true,
        livingBlindState: 'closed',
        doorState: 'open',
        activeRoomId: 'living-room',
      });
      assert.equal(diorama.getActiveRoom(), 'living-room');

      // First step moves smoothly partway (tweening, not snapping)
      const keepGoing = diorama.stepAnimation(0.05);
      assert.equal(keepGoing, true);
      const mid = diorama.readVisuals();
      assert.ok(mid.cameraTargetX > initial.cameraTargetX);
      assert.ok(mid.doorAngleRad < 0);
      assert.ok(mid.livingCeilingLightIntensity > 0);
      assert.ok(mid.livingBlindCoverageFraction > initial.livingBlindCoverageFraction);

      // Settle animation
      let more = true;
      for (let i = 0; i < 80 && more; i++) {
        more = diorama.stepAnimation(0.05);
      }
      assert.equal(more, false);
      const settled = diorama.readVisuals();
      assert.ok(settled.cameraTargetX > 7.0);
      assert.ok(settled.doorAngleRad < -1.0);
      assert.ok(settled.livingCeilingLightIntensity > 20);
      assert.ok(settled.livingAcLedEmissiveIntensity > 1.0);
      assert.ok(settled.livingBlindCoverageFraction >= 0.99);
    } finally {
      diorama.dispose();
    }
  });

  it('picks the connecting door and Living Room devices via raycasting', () => {
    const diorama = buildBedroomDiorama();
    try {
      diorama.applyState({
        lightOn: false,
        lightBrightness: 100,
        acOn: false,
        blindState: 'closed',
        doorState: 'closed',
        activeRoomId: 'bedroom',
      });
      const projectCenter = (name: string) => {
        diorama.scene.updateMatrixWorld(true);
        diorama.camera.updateMatrixWorld(true);
        const obj = diorama.scene.getObjectByName(name);
        assert.ok(obj, `expected scene object "${name}"`);
        const center = new THREE.Box3().setFromObject(obj).getCenter(new THREE.Vector3());
        center.project(diorama.camera);
        return { x: center.x, y: center.y };
      };

      const doorPt = projectCenter('connecting-door-panel');
      assert.equal(diorama.pickDevice(doorPt.x, doorPt.y), 'door');

      // Switch camera to Living Room and pick living-room devices
      diorama.setActiveRoom('living-room', { immediate: true });
      const livingLightPt = projectCenter('living-light-bulb');
      assert.equal(diorama.pickDevice(livingLightPt.x, livingLightPt.y), 'living-light');

      const livingAcPt = projectCenter('living-air-conditioner');
      assert.equal(diorama.pickDevice(livingAcPt.x, livingAcPt.y), 'living-ac');
    } finally {
      diorama.dispose();
    }
  });

  it('shows a flush sunlight ray from the Living Room window tied to its own blind state and sim clock', () => {
    const diorama = buildBedroomDiorama();
    try {
      diorama.applyState({
        lightOn: false,
        lightBrightness: 100,
        acOn: false,
        blindState: 'closed',
        livingBlindState: 'open',
        simTimeMin: 12 * 60,
      });
      const openNoon = diorama.readVisuals();
      assert.equal(openNoon.lightShaftOpacity, 0);
      assert.ok(openNoon.livingLightShaftOpacity > 0.1);

      diorama.applyState({
        lightOn: false,
        lightBrightness: 100,
        acOn: false,
        blindState: 'closed',
        livingBlindState: 'closed',
        simTimeMin: 12 * 60,
      });
      assert.equal(diorama.readVisuals().livingLightShaftOpacity, 0);

      diorama.applyState({
        lightOn: false,
        lightBrightness: 100,
        acOn: false,
        blindState: 'closed',
        livingBlindState: 'open',
        simTimeMin: 0,
      });
      assert.equal(diorama.readVisuals().livingLightShaftOpacity, 0);

      diorama.scene.updateMatrixWorld(true);
      const beam = diorama.scene.getObjectByName('living-window-light-beam');
      const patch = diorama.scene.getObjectByName('living-window-light-patch');
      assert.ok(beam && patch, 'expected living-window-light-beam and living-window-light-patch');
      const beamBox = new THREE.Box3().setFromObject(beam);
      const patchBox = new THREE.Box3().setFromObject(patch);
      assert.ok(Math.abs(beamBox.min.y - patchBox.min.y) < 0.001);
      assert.ok(Math.abs(beamBox.max.z - patchBox.max.z) < 0.001);
      assert.ok(Math.abs(beamBox.max.x - patchBox.max.x) < 0.001);
    } finally {
      diorama.dispose();
    }
  });

  it('keeps Bedroom and Living Room AC geometry consistent and scales sun intensity with both blinds', () => {
    const diorama = buildBedroomDiorama();
    try {
      const bedroomAc = diorama.scene.getObjectByName('air-conditioner');
      const livingAc = diorama.scene.getObjectByName('living-air-conditioner');
      assert.ok(bedroomAc && livingAc, 'expected both AC groups');
      assert.equal(
        livingAc.children.length,
        bedroomAc.children.length,
        'Living Room AC should have the same louver slats as Bedroom AC',
      );

      diorama.applyState({
        lightOn: false,
        lightBrightness: 100,
        acOn: false,
        blindState: 'open',
        livingBlindState: 'open',
        simTimeMin: 12 * 60,
      });
      const bothOpen = diorama.readVisuals().sunLightIntensity;

      diorama.applyState({
        lightOn: false,
        lightBrightness: 100,
        acOn: false,
        blindState: 'closed',
        livingBlindState: 'open',
        simTimeMin: 12 * 60,
      });
      const livingOnlyOpen = diorama.readVisuals().sunLightIntensity;

      diorama.applyState({
        lightOn: false,
        lightBrightness: 100,
        acOn: false,
        blindState: 'closed',
        livingBlindState: 'closed',
        simTimeMin: 12 * 60,
      });
      const bothClosed = diorama.readVisuals().sunLightIntensity;

      assert.ok(
        bothOpen > livingOnlyOpen && livingOnlyOpen > bothClosed,
        `expected bothOpen (${bothOpen}) > livingOnlyOpen (${livingOnlyOpen}) > bothClosed (${bothClosed})`,
      );
    } finally {
      diorama.dispose();
    }
  });
});
