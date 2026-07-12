// Unit tests: audible range interpolation and distance attenuation.
import { describe, it, expect } from 'vitest';
import { noiseRange, effectiveLoudness } from './noise';
import { defaultConfig as cfg } from '../config';

describe('noiseRange', () => {
  it('hits the anchor points from the spec table', () => {
    expect(noiseRange(cfg.band.whisper, cfg)).toBeCloseTo(250, 6);
    expect(noiseRange(cfg.band.talk, cfg)).toBeCloseTo(400, 6);
    expect(noiseRange(cfg.band.shout, cfg)).toBeCloseTo(1000, 6);
    expect(noiseRange(1, cfg)).toBeCloseTo(1000, 6);
  });
  it('is zero at zero loudness and monotonic', () => {
    expect(noiseRange(0, cfg)).toBe(0);
    let prev = -1;
    for (let l = 0; l <= 1.001; l += 0.05) {
      const r = noiseRange(Math.min(1, l), cfg);
      expect(r).toBeGreaterThanOrEqual(prev);
      prev = r;
    }
  });
});

describe('effectiveLoudness', () => {
  it('is full loudness at distance 0 and zero beyond range', () => {
    expect(effectiveLoudness(1, 0, cfg)).toBe(1);
    expect(effectiveLoudness(1, 1000, cfg)).toBe(0);
    expect(effectiveLoudness(1, 2000, cfg)).toBe(0);
  });
  it('attenuates linearly', () => {
    expect(effectiveLoudness(1, 500, cfg)).toBeCloseTo(0.5, 6);
  });
  it('quiet sounds are inaudible at moderate distance', () => {
    expect(effectiveLoudness(0.1, 250, cfg)).toBe(0);
  });
});
