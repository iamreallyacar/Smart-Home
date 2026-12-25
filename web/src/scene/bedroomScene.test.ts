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
): BedroomSceneState {
  return { lightOn, acOn, blindState };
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

  if (state.lightOn) {
    assert.ok(
      visuals.ceilingLightIntensity > 0,
      'ceiling light should be illuminated when lightOn is true',
    );
    assert.ok(
      visuals.bulbEmissiveIntensity > 0.5,
      'bulb should glow when lightOn is true',
    );
  } else {
    assert.equal(
      visuals.ceilingLightIntensity,
      0,
      'ceiling light should be off when lightOn is false',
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

describe('Slice 3 — 3D bedroom diorama visual state', () => {
  it('illuminates and dims the bedroom when the room light toggles', () => {
    const diorama = buildBedroomDiorama();
    try {
      diorama.applyState(makeState(false, false, 'closed'));
      const lightOff = diorama.readVisuals();
      diorama.applyState(makeState(true, false, 'closed'));
      const lightOn = diorama.readVisuals();

      assert.ok(lightOn.ceilingLightIntensity > lightOff.ceilingLightIntensity + 20);
      assert.ok(lightOn.ambientIntensity > lightOff.ambientIntensity + 0.2);
      assert.ok(lightOn.bulbEmissiveIntensity > lightOff.bulbEmissiveIntensity * 10);
      assertVisualStateMatches(makeState(false, false, 'closed'), lightOff);
      assertVisualStateMatches(makeState(true, false, 'closed'), lightOn);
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
          acOn: rng() < 0.5,
          blindState: rng() < 0.5 ? 'open' : 'closed',
        });

        diorama.applyState(nextState);
        const visuals = diorama.readVisuals();
        assertVisualStateMatches(nextState, visuals);

        // Applying the same state twice must not drift visuals.
        diorama.applyState(nextState);
        assert.deepEqual(diorama.readVisuals(), visuals);

        // The diorama must behave as a memoryless projection of current state.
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

      // Closed blind is clickable (left side of window avoids the hanging pendant in the foreground)
      diorama.applyState(makeState(false, false, 'closed'));
      const blindPt = new THREE.Vector3(-2.35, 1.85, -2.6).project(diorama.camera);
      assert.equal(diorama.pickDevice(blindPt.x, blindPt.y), 'blind');

      // Open blind leaves window clickable so users can close it
      diorama.applyState(makeState(false, false, 'open'));
      assert.equal(diorama.pickDevice(blindPt.x, blindPt.y), 'blind');

      // Empty corner outside the room returns null
      assert.equal(diorama.pickDevice(-0.98, 0.98), null);

      // Hover tracking round-trips cleanly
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
      diorama.applyState(makeState(false, false, 'closed'));
      const start = diorama.readVisuals();
      const target = makeState(true, true, 'open');
      diorama.setTargetState(target);

      let keepGoing = diorama.stepAnimation(0.05);
      const mid = diorama.readVisuals();
      assert.equal(keepGoing, true);
      assert.ok(mid.ceilingLightIntensity > start.ceilingLightIntensity);
      assert.ok(mid.ceilingLightIntensity < 42);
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
});
