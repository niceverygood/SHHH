// Unit tests: lift condition, hold timer, drop rule, carry fatigue threshold.
import { describe, it, expect } from 'vitest';
import { liftersInZone, stepLiftCharge, stepCarryDrop, carryCentroid, carryThreshold } from './lift';
import { defaultConfig as cfg } from '../config';

const globe = { x: 280, y: 230 };
const mk = (id: string, v: number, dx = 0, arrested = false, carrying = false) => ({
  id,
  x: globe.x + dx,
  y: globe.y,
  v,
  arrested,
  carrying,
});

describe('liftersInZone', () => {
  it('requires shout band inside radius, excludes arrested/encumbered', () => {
    const inZone = liftersInZone(
      [
        mk('a', 0.9, 0),
        mk('b', 0.9, 100),
        mk('c', 0.5, 0), // only talking
        mk('d', 0.9, 500), // too far
        mk('e', 0.9, 0, true), // arrested
        mk('f', 0.9, 0, false, true), // hands full
      ],
      globe,
      cfg,
    );
    expect(inZone.map((c) => c.id)).toEqual(['a', 'b']);
  });
});

describe('stepLiftCharge', () => {
  it('lifts after holdSec of simultaneous shouting', () => {
    let charge = 0;
    let lifted = false;
    for (let i = 0; i < 20 && !lifted; i++) {
      ({ charge, lifted } = stepLiftCharge(charge, 2, 1 / 30, cfg));
    }
    expect(lifted).toBe(true);
  });
  it('decays when the crew drops below the required count', () => {
    let r = stepLiftCharge(0.4, 2, 1 / 30, cfg);
    r = stepLiftCharge(r.charge, 1, 0.2, cfg);
    expect(r.charge).toBeLessThan(0.4);
    expect(r.lifted).toBe(false);
  });
});

describe('stepCarryDrop', () => {
  it('drops when a carrier stays below talk band for dropBelowTalkSec', () => {
    const below = new Map<string, number>();
    const carriers = [
      { id: 'a', v: 0.8, arrested: false },
      { id: 'b', v: 0.2, arrested: false },
    ];
    let r = { drop: false, culprit: null as string | null };
    for (let i = 0; i < 40 && !r.drop; i++) r = stepCarryDrop(below, carriers, 1 / 30, cfg);
    expect(r.drop).toBe(true);
    expect(r.culprit).toBe('b');
  });
  it('recovering above talk resets the timer', () => {
    const below = new Map<string, number>();
    stepCarryDrop(below, [{ id: 'a', v: 0.1, arrested: false }], 0.5, cfg);
    const r = stepCarryDrop(below, [{ id: 'a', v: 0.6, arrested: false }], 0.5, cfg);
    expect(r.drop).toBe(false);
    expect(below.get('a')).toBe(0);
  });
  it('arrested carrier drops immediately', () => {
    const r = stepCarryDrop(new Map(), [{ id: 'a', v: 0.9, arrested: true }], 1 / 30, cfg);
    expect(r).toEqual({ drop: true, culprit: 'a' });
  });
});

describe('carryCentroid', () => {
  it('averages carrier positions', () => {
    expect(carryCentroid([{ x: 0, y: 0 }, { x: 100, y: 200 }])).toEqual({ x: 50, y: 100 });
  });
});

describe('carry fatigue', () => {
  it('threshold starts at talk band and rises to fatigueMaxThreshold', () => {
    expect(carryThreshold(0, cfg)).toBeCloseTo(cfg.band.talk, 5);
    expect(carryThreshold(cfg.lift.fatigueSec / 2, cfg)).toBeCloseTo(
      (cfg.band.talk + cfg.lift.fatigueMaxThreshold) / 2,
      5,
    );
    expect(carryThreshold(cfg.lift.fatigueSec * 3, cfg)).toBeCloseTo(cfg.lift.fatigueMaxThreshold, 5);
  });

  it('a volume that was safe early in the carry drops the globe under late fatigue', () => {
    const v = (cfg.band.talk + cfg.lift.fatigueMaxThreshold) / 2; // between the two thresholds
    const carriers = [{ id: 'a', v, arrested: false }];
    // fresh carry: safe
    let r = { drop: false, culprit: null as string | null };
    const freshMap = new Map<string, number>();
    for (let i = 0; i < 60 && !r.drop; i++) r = stepCarryDrop(freshMap, carriers, 1 / 30, cfg, 0);
    expect(r.drop).toBe(false);
    // fully fatigued: same volume now fails
    const tiredMap = new Map<string, number>();
    r = { drop: false, culprit: null };
    for (let i = 0; i < 60 && !r.drop; i++) r = stepCarryDrop(tiredMap, carriers, 1 / 30, cfg, cfg.lift.fatigueSec);
    expect(r.drop).toBe(true);
    expect(r.culprit).toBe('a');
  });
});
