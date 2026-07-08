// Unit tests: collective spike detection window, min players, refractory period.
import { describe, it, expect } from 'vitest';
import { SpikeDetector, spikeMinPlayers } from './spike';
import { defaultConfig as cfg } from '../config';

describe('spikeMinPlayers', () => {
  it('is min(3, player count), at least 1', () => {
    expect(spikeMinPlayers(1, cfg)).toBe(1);
    expect(spikeMinPlayers(2, cfg)).toBe(2);
    expect(spikeMinPlayers(3, cfg)).toBe(3);
    expect(spikeMinPlayers(4, cfg)).toBe(3);
  });
});

describe('SpikeDetector', () => {
  it('fires when 3 players cross the threshold within the window', () => {
    const d = new SpikeDetector();
    // staggered but within 1.5s
    expect(d.update(10.0, [{ id: 'a', v: 0.8 }, { id: 'b', v: 0.1 }, { id: 'c', v: 0.1 }], 3, cfg)).toBe(false);
    expect(d.update(10.5, [{ id: 'a', v: 0.2 }, { id: 'b', v: 0.9 }, { id: 'c', v: 0.1 }], 3, cfg)).toBe(false);
    expect(d.update(11.0, [{ id: 'a', v: 0.2 }, { id: 'b', v: 0.2 }, { id: 'c', v: 0.75 }], 3, cfg)).toBe(true);
    expect(d.spikeTimesSec).toEqual([11.0]);
  });

  it('does not fire when crossings are spread wider than the window', () => {
    const d = new SpikeDetector();
    d.update(10, [{ id: 'a', v: 0.8 }, { id: 'b', v: 0 }, { id: 'c', v: 0 }], 3, cfg);
    d.update(12, [{ id: 'a', v: 0 }, { id: 'b', v: 0.8 }, { id: 'c', v: 0 }], 3, cfg);
    const fired = d.update(14, [{ id: 'a', v: 0 }, { id: 'b', v: 0 }, { id: 'c', v: 0.8 }], 3, cfg);
    expect(fired).toBe(false);
    expect(d.spikeTimesSec).toEqual([]);
  });

  it('respects the 5s refractory period', () => {
    const d = new SpikeDetector();
    const loud = [{ id: 'a', v: 0.9 }, { id: 'b', v: 0.9 }, { id: 'c', v: 0.9 }];
    expect(d.update(10, loud, 3, cfg)).toBe(true);
    expect(d.update(12, loud, 3, cfg)).toBe(false); // still refractory
    expect(d.update(15.1, loud, 3, cfg)).toBe(true);
    expect(d.spikeTimesSec.length).toBe(2);
  });
});
