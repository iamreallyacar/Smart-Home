import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AC_MIN_TEMP_C, AC_MAX_TEMP_C } from '@smart-home/shared';

describe('shared constants', () => {
  it('defines a valid AC temperature range', () => {
    assert.ok(AC_MIN_TEMP_C < AC_MAX_TEMP_C);
  });
});
