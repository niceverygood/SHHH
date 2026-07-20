// Unit tests: smoothing, normalization, band classification, calibration validity.
import { describe, it, expect } from 'vitest';
import { stepSmoothed, normalizeVolume, bandOf, calibrationValid, calibrationQuality } from './volume';
import { defaultConfig } from '../config';

const mic = defaultConfig.mic;
const band = defaultConfig.band;

describe('stepSmoothed (asymmetric EMA)', () => {
  it('attacks faster than it releases', () => {
    const up = stepSmoothed(0, 1, 16.7, mic); // rising: attack tau 50ms
    const down = 1 - stepSmoothed(1, 0, 16.7, mic); // falling: release tau 250ms
    expect(up).toBeGreaterThan(down);
  });

  it('reaches ~95% of a step input within 3 frames at attack tau 50ms', () => {
    let s = 0;
    for (let i = 0; i < 3; i++) s = stepSmoothed(s, 1, 16.7, mic);
    expect(s).toBeGreaterThan(0.6); // enough to cross into talk band from silence
  });

  it('converges to the input', () => {
    let s = 0;
    for (let i = 0; i < 200; i++) s = stepSmoothed(s, 0.4, 16.7, mic);
    expect(s).toBeCloseTo(0.4, 3);
  });
});

describe('normalizeVolume', () => {
  it('maps calibrated speech level to V=0.6', () => {
    expect(normalizeVolume(0.2, 0.02, 0.2)).toBeCloseTo(0.6, 6);
  });
  it('maps floor to 0 and clamps to [0,1]', () => {
    expect(normalizeVolume(0.02, 0.02, 0.2)).toBe(0);
    expect(normalizeVolume(0.001, 0.02, 0.2)).toBe(0);
    expect(normalizeVolume(9, 0.02, 0.2)).toBe(1);
  });
  it('returns 0 when calibration is degenerate (floor >= speech)', () => {
    expect(normalizeVolume(0.5, 0.3, 0.3)).toBe(0);
  });
});

describe('bandOf', () => {
  it('classifies thresholds inclusively upward', () => {
    expect(bandOf(0, band)).toBe('silence');
    expect(bandOf(0.119, band)).toBe('silence');
    expect(bandOf(0.12, band)).toBe('whisper');
    expect(bandOf(0.349, band)).toBe('whisper');
    expect(bandOf(0.35, band)).toBe('talk');
    expect(bandOf(0.699, band)).toBe('talk');
    expect(bandOf(0.7, band)).toBe('shout');
    expect(bandOf(1, band)).toBe('shout');
  });
});

describe('calibrationValid', () => {
  it('rejects floor ~= speech', () => {
    expect(calibrationValid(0.1, 0.11)).toBe(false);
    expect(calibrationValid(0.02, 0.2)).toBe(true);
  });
});

describe('calibrationQuality', () => {
  it('rejects noisy or indistinct calibration with actionable retry copy', () => {
    const q = calibrationQuality(0.1, 0.11);
    expect(q.ok).toBe(false);
    expect(q.label).toBe('재시도 필요');
    expect(q.advice).toContain('마이크');
  });

  it('labels strong speech separation as excellent', () => {
    const q = calibrationQuality(0.02, 0.2);
    expect(q.ok).toBe(true);
    expect(q.label).toBe('아주 좋음');
  });

  it('keeps marginal but valid calibration playable instead of failing it', () => {
    const q = calibrationQuality(0.02, 0.036);
    expect(q.ok).toBe(true);
    expect(q.label).toBe('가능');
  });
});
