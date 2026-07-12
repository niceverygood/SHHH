// Scheduler regression tests: immediate acquisition, cadence, target hold, and reset behavior.
import { describe, expect, it } from 'vitest';
import { cloneConfig, defaultConfig } from '../shared/config';
import { SeekerHearingTracker } from '../client/src/audio/seeker-hearing';

const listener = { x: 0, y: 0 };
const cfg = cloneConfig(defaultConfig);

describe('SeekerHearingTracker', () => {
  it('cues a newly audible runner immediately then respects cadence', () => {
    const tracker = new SeekerHearingTracker();
    const runners = [{ id: 'runner', x: 100, y: 0, v: 0.5 }];
    expect(tracker.update(1_000, listener, runners, cfg)?.id).toBe('runner');
    expect(tracker.update(1_050, listener, runners, cfg)).toBeNull();
    expect(tracker.update(2_000, listener, runners, cfg)?.id).toBe('runner');
  });

  it('holds a target briefly instead of flickering toward a new loud voice', () => {
    const tracker = new SeekerHearingTracker();
    const first = [{ id: 'left', x: -80, y: 0, v: 0.6 }];
    expect(tracker.update(0, listener, first, cfg)?.id).toBe('left');

    const competing = [
      { id: 'left', x: -80, y: 0, v: 0.3 },
      { id: 'right', x: 80, y: 0, v: 0.9 },
    ];
    // Still locked, and the existing cue cadence prevents another pulse at this instant.
    expect(tracker.update(100, listener, competing, cfg)).toBeNull();
    expect(tracker.update(900, listener, competing, cfg)?.id).toBe('right');
  });

  it('reset makes the next voice acquisition immediate', () => {
    const tracker = new SeekerHearingTracker();
    const runners = [{ id: 'runner', x: 60, y: 0, v: 0.5 }];
    expect(tracker.update(1_000, listener, runners, cfg)).not.toBeNull();
    tracker.reset();
    expect(tracker.update(1_001, listener, runners, cfg)).not.toBeNull();
  });
});
