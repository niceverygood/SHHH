// Balance-contract tests: protect the intended risk/reward envelope across movement, noise, pursuit, and objectives.
import { describe, expect, it } from 'vitest';
import { defaultConfig as cfg } from '../config';
import { entrance, exitZone, globeSpawn } from '../map';
import { hearingCueIntervalSec } from './seeker-hearing';
import { carrySpeedFactorForMode, liftPlayersForMode } from './lift';
import { noiseRange } from './noise';
import { propulsionSpeed } from './propulsion';

describe('balanced default profile', () => {
  it('makes quiet humming responsive without flattening the voice curve', () => {
    expect(propulsionSpeed(0.08, cfg.move)).toBeGreaterThanOrEqual(13);
    expect(propulsionSpeed(cfg.band.whisper, cfg.move)).toBeGreaterThanOrEqual(24);
    expect(propulsionSpeed(0.2, cfg.move)).toBeGreaterThanOrEqual(45);
    expect(propulsionSpeed(0.6, cfg.move)).toBeGreaterThanOrEqual(155);
    expect(propulsionSpeed(0.6, cfg.move)).toBeLessThanOrEqual(165);
  });

  it('keeps ordinary speech more time-efficient than low humming despite its larger noise', () => {
    const humEfficiency = propulsionSpeed(0.2, cfg.move) / noiseRange(0.2, cfg);
    const speechEfficiency = propulsionSpeed(0.6, cfg.move) / noiseRange(0.6, cfg);
    expect(speechEfficiency).toBeGreaterThanOrEqual(humEfficiency * 1.2);
  });

  it('lets the librarian pressure speech while leaving a shout escape window', () => {
    expect(cfg.librarian.patrolSpeed).toBeGreaterThan(propulsionSpeed(cfg.band.talk, cfg.move));
    expect(cfg.librarian.investigateSpeed).toBeGreaterThan(propulsionSpeed(cfg.band.shout, cfg.move));
    expect(cfg.librarian.investigateSpeed).toBeGreaterThan(propulsionSpeed(0.85, cfg.move));
    expect(cfg.librarian.investigateSpeed).toBeLessThan(
      propulsionSpeed(0.85, cfg.move) + cfg.move.dashImpulse,
    );
  });

  it('pulses faint seeker clues instead of leaving an always-on direction radar', () => {
    expect(cfg.shift.hearingVisualSec).toBeLessThanOrEqual(cfg.shift.hearingCueMaxSec * 0.7);
    expect(cfg.shift.hearingVisualSec).toBeGreaterThan(cfg.shift.hearingCueMinSec);
    expect(hearingCueIntervalSec(cfg.shift.hearingMinEffective, cfg)).toBeCloseTo(
      cfg.shift.hearingCueMaxSec,
      6,
    );
  });

  it('keeps a normal-voice globe route meaningful inside the four-minute run', () => {
    const exitCenter = { x: exitZone.x + exitZone.w / 2, y: exitZone.y + exitZone.h / 2 };
    const speechSpeed = propulsionSpeed(0.6, cfg.move);
    const approachSec = Math.hypot(globeSpawn.x - entrance.x, globeSpawn.y - entrance.y) / speechSpeed;
    const carrySec = Math.hypot(exitCenter.x - globeSpawn.x, exitCenter.y - globeSpawn.y) /
      (speechSpeed * cfg.lift.carrySpeedFactor);
    const duoCarrySec = Math.hypot(exitCenter.x - globeSpawn.x, exitCenter.y - globeSpawn.y) /
      (speechSpeed * carrySpeedFactorForMode(cfg, 'shift', 2));
    expect(approachSec + carrySec).toBeGreaterThanOrEqual(30);
    expect(approachSec + carrySec).toBeLessThanOrEqual(45);
    expect(duoCarrySec).toBeLessThan(carrySec);
    expect(duoCarrySec).toBeLessThanOrEqual(23);
    expect(cfg.run.timerSec).toBe(240);
  });

  it('scales the heavy objective and keeps high-speed tags server-detectable', () => {
    expect([1, 2, 3, 4].map((count) => liftPlayersForMode(cfg.lift.players, 'coop', count))).toEqual([1, 2, 2, 3]);
    expect([2, 3, 4].map((count) => liftPlayersForMode(cfg.lift.players, 'shift', count))).toEqual([1, 1, 2]);
    const runnerPeakSpeed = cfg.move.maxSpeed + cfg.move.dashImpulse;
    const seekerPeakSpeed = runnerPeakSpeed * cfg.shift.seekerSpeedFactor;
    const halfFrameCrossing = ((runnerPeakSpeed + seekerPeakSpeed) / cfg.net.sendHz) * 0.5;
    expect(cfg.shift.tagRadius).toBeGreaterThanOrEqual(halfFrameCrossing);
    // The thinnest wall is 30px; two 18px bodies on opposite faces remain at least 66px apart.
    expect(cfg.shift.tagRadius).toBeLessThan(cfg.world.playerRadius * 2 + 30);
  });
});
