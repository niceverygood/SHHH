// Unit tests for distance attenuation, fair direction disclosure, target hysteresis, and cue cadence.
import { describe, expect, it } from 'vitest';
import { cloneConfig, defaultConfig } from '../config';
import {
  audibleRunners,
  hearingCueIntervalSec,
  quantizeHearingDirection,
  selectHearingTarget,
} from './seeker-hearing';

describe('player-seeker hearing', () => {
  it('hears a nearby talking runner but not one outside the shared noise range', () => {
    const heard = audibleRunners(
      { x: 0, y: 0 },
      [
        { id: 'near', x: 180, y: 0, v: 0.35 },
        { id: 'far', x: 500, y: 0, v: 0.35 },
      ],
      defaultConfig,
    );

    expect(heard.map((runner) => runner.id)).toEqual(['near']);
    expect(heard[0].dx).toBeCloseTo(1, 6);
    expect(heard[0].dy).toBeCloseTo(0, 6);
  });

  it('hears sub-whisper propulsion nearby and ranks by effective sound, not raw V', () => {
    const heard = audibleRunners(
      { x: 0, y: 0 },
      [
        { id: 'tiny-hum', x: 45, y: 0, v: 0.08 },
        { id: 'near-hum', x: 20, y: 0, v: 0.2 },
        { id: 'far-shout', x: 800, y: 0, v: 0.7 },
      ],
      defaultConfig,
    );

    expect(heard.map((runner) => runner.id)).toEqual(['near-hum', 'far-shout', 'tiny-hum']);
  });

  it('quantizes visual/audio direction to eight sectors', () => {
    const direction = quantizeHearingDirection(10, 4);
    expect(direction.dx).toBeCloseTo(1, 6);
    expect(direction.dy).toBeCloseTo(0, 6);
  });

  it('keeps the current runner until another voice is materially stronger', () => {
    const candidates = [
      { id: 'a', effective: 0.4, intensity: 0.5, sourceLoudness: 0.5, dx: 1, dy: 0 },
      { id: 'b', effective: 0.36, intensity: 0.45, sourceLoudness: 0.5, dx: -1, dy: 0 },
    ];
    expect(selectHearingTarget(candidates, 'b')?.id).toBe('b');
    expect(selectHearingTarget([{ ...candidates[0], effective: 0.5 }, candidates[1]], 'b')?.id).toBe('a');
  });

  it('repeats loud nearby voices faster than faint voices', () => {
    const quiet = hearingCueIntervalSec(0.04, defaultConfig);
    const loud = hearingCueIntervalSec(0.7, defaultConfig);
    expect(loud).toBeCloseTo(defaultConfig.shift.hearingCueMinSec, 6);
    expect(quiet).toBeGreaterThan(loud);
    expect(quiet).toBeLessThanOrEqual(defaultConfig.shift.hearingCueMaxSec);
  });

  it('honors a host-tuned minimum effective loudness', () => {
    const cfg = cloneConfig(defaultConfig);
    cfg.shift.hearingMinEffective = 0.3;
    expect(audibleRunners({ x: 0, y: 0 }, [{ id: 'quiet', x: 10, y: 0, v: 0.2 }], cfg)).toEqual([]);
  });

  it('never reveals a silent runner even when the host threshold is zero', () => {
    const cfg = cloneConfig(defaultConfig);
    cfg.shift.hearingMinEffective = 0;
    expect(audibleRunners({ x: 0, y: 0 }, [{ id: 'silent', x: 10, y: 0, v: 0 }], cfg)).toEqual([]);
  });

  it('supports a quieter and slower two-player hearing profile', () => {
    const runner = [{ id: 'edge-hum', x: 260, y: 0, v: 0.2 }];
    expect(audibleRunners({ x: 0, y: 0 }, runner, defaultConfig)).toHaveLength(1);
    expect(audibleRunners({ x: 0, y: 0 }, runner, defaultConfig, 0.03)).toHaveLength(0);
    const normalCadence = hearingCueIntervalSec(0.2, defaultConfig, 0.02, 1);
    const duoCadence = hearingCueIntervalSec(0.2, defaultConfig, 0.03, 1.25);
    expect(duoCadence).toBeGreaterThan(normalCadence);
  });
});
