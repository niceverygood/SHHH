// Unit tests: lift condition, hold timer, drop rule.
import { describe, it, expect } from 'vitest';
import {
  liftersInZone,
  stepLiftCharge,
  stepCarryDrop,
  carryCentroid,
  liftPlayersForMode,
  carrySpeedFactorForMode,
  selectLiftCarriers,
} from './lift';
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
      ({ charge, lifted } = stepLiftCharge(charge, cfg.lift.players, 1 / 30, cfg));
    }
    expect(lifted).toBe(true);
  });
  it('decays when the crew drops below the required count', () => {
    let r = stepLiftCharge(0.4, cfg.lift.players, 1 / 30, cfg);
    r = stepLiftCharge(r.charge, cfg.lift.players - 1, 0.2, cfg);
    expect(r.charge).toBeLessThan(0.4);
    expect(r.lifted).toBe(false);
  });
});

describe('selectLiftCarriers', () => {
  it('keeps extra shouters free by selecting only the required nearest players', () => {
    const candidates = [mk('far', 0.9, 120), mk('near-b', 0.9, 20), mk('near-a', 0.9, -20)];
    expect(selectLiftCarriers(candidates, globe, 2).map((candidate) => candidate.id)).toEqual(['near-a', 'near-b']);
    expect(candidates).toHaveLength(3); // selection does not mutate the shared candidate list
  });
});

describe('liftPlayersForMode', () => {
  it('scales the four-player target without making smaller crews harder', () => {
    expect([1, 2, 3, 4].map((count) => liftPlayersForMode(3, 'coop', count))).toEqual([1, 2, 2, 3]);
    expect([2, 3, 4].map((count) => liftPlayersForMode(3, 'shift', count))).toEqual([1, 1, 2]);
  });

  it('preserves live tuning as the full-lobby difficulty target', () => {
    expect(liftPlayersForMode(2, 'coop', 4)).toBe(2);
    expect(liftPlayersForMode(4, 'coop', 4)).toBe(4);
    expect(liftPlayersForMode(4, 'shift', 4)).toBe(3);
  });

  it('only grants the no-decoy carry relief to a two-player shift room', () => {
    expect(carrySpeedFactorForMode(cfg, 'coop', 2)).toBe(cfg.lift.carrySpeedFactor);
    expect(carrySpeedFactorForMode(cfg, 'shift', 2)).toBe(cfg.shift.duoCarrySpeedFactor);
    expect(carrySpeedFactorForMode(cfg, 'shift', 3)).toBe(cfg.lift.carrySpeedFactor);
    expect(carrySpeedFactorForMode(cfg, 'shift', 4)).toBe(cfg.lift.carrySpeedFactor);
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
