// Calibration estimator regression tests: ordinary voiced frames, not loud peaks, define sensitivity.
import { describe, expect, it } from 'vitest';
import { estimateNoiseFloor, estimateSpeechLevel } from '../client/src/audio/calibration';
import { bandOf, normalizeVolume, stepSmoothed } from '../shared/logic/volume';
import { defaultConfig } from '../shared/config';

describe('microphone calibration estimators', () => {
  it('ignores isolated silence-stage clicks when estimating the noise floor', () => {
    const samples = [
      ...Array.from({ length: 12 }, () => 0.08), // discarded reaction window
      ...Array.from({ length: 82 }, () => 0.01),
      ...Array.from({ length: 5 }, () => 0.012),
      0.2,
    ];

    expect(estimateNoiseFloor(samples)).toBeCloseTo(0.01, 3);
  });

  it('keeps comfortable speech in talk while preserving shout headroom', () => {
    const floor = 0.01;
    const samples = [
      ...Array.from({ length: 12 }, () => floor), // discarded reaction window
      ...Array.from({ length: 35 }, () => floor), // natural speech gaps
      ...Array.from({ length: 40 }, () => 0.03), // comfortable speech
      ...Array.from({ length: 13 }, () => 0.08), // emphatic syllable peaks
    ];
    const speech = estimateSpeechLevel(samples, floor);
    const comfortableV = normalizeVolume(0.03, floor, speech);
    const oneFrameEmphasis = stepSmoothed(0.03, 0.08, 16.7, defaultConfig.mic);
    const emphasisV = normalizeVolume(oneFrameEmphasis, floor, speech);

    expect(speech).toBeGreaterThan(0.04);
    expect(speech).toBeLessThan(0.042);
    expect(bandOf(comfortableV, defaultConfig.band)).toBe('talk');
    expect(bandOf(emphasisV, defaultConfig.band)).not.toBe('shout');
  });

  it('returns an invalid floor-level estimate when no voice clears the gate', () => {
    const floor = 0.02;
    const speech = estimateSpeechLevel(Array.from({ length: 100 }, () => 0.021), floor);

    expect(speech).toBe(0);
  });
});
