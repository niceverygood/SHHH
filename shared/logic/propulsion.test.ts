// Unit tests: propulsion curve shape and shout-entry dash trigger.
import { describe, it, expect } from 'vitest';
import { propulsionSpeed, enteredShout } from './propulsion';
import { defaultConfig } from '../config';

const move = defaultConfig.move;

describe('propulsionSpeed', () => {
  it('is zero at or below deadzone', () => {
    expect(propulsionSpeed(0, move)).toBe(0);
    expect(propulsionSpeed(move.deadzone, move)).toBe(0);
  });
  it('reaches maxSpeed at V=1', () => {
    expect(propulsionSpeed(1, move)).toBeCloseTo(move.maxSpeed, 6);
  });
  it('is monotonically increasing', () => {
    let prev = -1;
    for (let v = 0; v <= 1.001; v += 0.05) {
      const s = propulsionSpeed(Math.min(v, 1), move);
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
  });
  it('keeps whisper movement visible without approaching full speed', () => {
    const whisper = propulsionSpeed(0.12, move);
    const hum = propulsionSpeed(0.2, move);
    const half = propulsionSpeed(0.5, move);
    expect(whisper).toBeGreaterThanOrEqual(12);
    expect(hum).toBeGreaterThanOrEqual(30);
    expect(half).toBeLessThan(move.maxSpeed * 0.5);
  });

  it('maps calibrated normal speech to a useful cruising speed', () => {
    expect(propulsionSpeed(0.6, move)).toBeGreaterThanOrEqual(155);
    expect(propulsionSpeed(0.6, move)).toBeLessThanOrEqual(165);
  });
});

describe('enteredShout', () => {
  it('fires only on transition into shout', () => {
    expect(enteredShout('talk', 'shout')).toBe(true);
    expect(enteredShout('silence', 'shout')).toBe(true);
    expect(enteredShout('shout', 'shout')).toBe(false);
    expect(enteredShout('shout', 'talk')).toBe(false);
  });
});
