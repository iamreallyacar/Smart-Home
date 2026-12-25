import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BEDROOM_AC_ID,
  BEDROOM_LIGHT_ID,
  BEDROOM_ROOM_ID,
  DEFAULT_SIM_START_MINUTES,
  HOME_SCHEMA_VERSION,
  computeOutdoorTempC,
  createDefaultRules,
  createInitialEnergyState,
  type HomeState,
} from '@smart-home/shared';
import {
  beginOptimisticMutation,
  createOptimisticHomeState,
  projectHomeState,
} from './client';

function makeState(): HomeState {
  const rooms = [{ id: BEDROOM_ROOM_ID, name: 'Bedroom', roomTempC: 28 }];
  const devices: HomeState['devices'] = [
    {
      id: BEDROOM_LIGHT_ID,
      roomId: BEDROOM_ROOM_ID,
      type: 'light_dimmable',
      label: 'Room Light',
      on: false,
      brightness: 50,
    },
    {
      id: BEDROOM_AC_ID,
      roomId: BEDROOM_ROOM_ID,
      type: 'ac',
      label: 'Air Conditioner',
      on: false,
      targetTempC: 24,
    },
  ];
  return {
    schemaVersion: HOME_SCHEMA_VERSION,
    rooms,
    devices,
    sim: {
      simTimeMin: DEFAULT_SIM_START_MINUTES,
      speed: 1,
      outdoorTempC: computeOutdoorTempC(DEFAULT_SIM_START_MINUTES),
    },
    rules: createDefaultRules(),
    overrides: [],
    activityLog: [],
    energy: createInitialEnergyState(rooms, devices, DEFAULT_SIM_START_MINUTES),
    revision: 1,
    updatedAt: '2026-12-25T00:00:00.000Z',
  };
}

describe('Audit regressions — optimistic energy projection', () => {
  it('M-15: recomputes live totalWatts and roomWatts optimistically during pending mutations', () => {
    let store = createOptimisticHomeState(makeState());
    assert.equal(projectHomeState(store)!.energy.totalWatts, 0);

    store = beginOptimisticMutation(store, BEDROOM_LIGHT_ID, { on: true }).store;
    assert.equal(projectHomeState(store)!.energy.totalWatts, 6);
    assert.equal(projectHomeState(store)!.energy.roomWatts[BEDROOM_ROOM_ID], 6);

    store = beginOptimisticMutation(store, BEDROOM_AC_ID, { on: true }).store;
    assert.equal(projectHomeState(store)!.energy.totalWatts, 1206);
    assert.equal(projectHomeState(store)!.energy.roomWatts[BEDROOM_ROOM_ID], 1206);
  });
});
