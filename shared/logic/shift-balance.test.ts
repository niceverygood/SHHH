// Unit tests for the adaptive 2p/3p/4p seeker speed, grace, duration, and post-run density targets.
import { describe, expect, it } from 'vitest';
import { cloneConfig, defaultConfig } from '../config';
import {
  shiftBalanceProfile,
  shiftPartyGuidance,
  shiftRoleCoverage,
  shiftTagTargetRange,
} from './shift-balance';

describe('shift player-count balance', () => {
  it('uses the designed 2p, 3p, and 4p profiles', () => {
    expect(shiftBalanceProfile(defaultConfig, 2)).toMatchObject({
      playerCount: 2,
      seekerSpeedFactor: 1.12,
      formerGraceSec: 4,
      timerSec: 180,
      hearingMinEffective: 0.03,
      hearingCadenceScale: 1.25,
    });
    expect(shiftBalanceProfile(defaultConfig, 3)).toMatchObject({
      playerCount: 3,
      seekerSpeedFactor: 1.15,
      formerGraceSec: 4.5,
      timerSec: 180,
      hearingMinEffective: 0.025,
      hearingCadenceScale: 1.125,
    });
    expect(shiftBalanceProfile(defaultConfig, 4)).toMatchObject({
      playerCount: 4,
      seekerSpeedFactor: 1.18,
      formerGraceSec: 5,
      timerSec: 240,
      hearingMinEffective: 0.02,
      hearingCadenceScale: 1,
    });
  });

  it('clamps unsupported counts to the supported lobby range', () => {
    expect(shiftBalanceProfile(defaultConfig, 0)).toEqual(shiftBalanceProfile(defaultConfig, 2));
    expect(shiftBalanceProfile(defaultConfig, 99)).toEqual(shiftBalanceProfile(defaultConfig, 4));
  });

  it('keeps host tuning as the three-player baseline and four-player duration', () => {
    const cfg = cloneConfig(defaultConfig);
    cfg.shift.duoSeekerSpeedFactor = 1.1;
    cfg.shift.seekerSpeedFactor = 1.3;
    cfg.shift.duoFormerGraceSec = 3;
    cfg.shift.formerGraceSec = 7;
    cfg.shift.duoTimerSec = 120;
    cfg.shift.trioTimerSec = 210;
    cfg.shift.duoHearingMinEffective = 0.04;
    cfg.shift.hearingMinEffective = 0.02;
    cfg.shift.duoHearingCadenceScale = 1.5;
    cfg.run.timerSec = 300;
    expect(shiftBalanceProfile(cfg, 2)).toMatchObject({
      seekerSpeedFactor: 1.1,
      formerGraceSec: 3,
      timerSec: 120,
      hearingMinEffective: 0.04,
      hearingCadenceScale: 1.5,
    });
    expect(shiftBalanceProfile(cfg, 3)).toMatchObject({
      seekerSpeedFactor: 1.2,
      formerGraceSec: 5,
      timerSec: 210,
      hearingMinEffective: 0.03,
      hearingCadenceScale: 1.25,
    });
    expect(shiftBalanceProfile(cfg, 4)).toMatchObject({
      seekerSpeedFactor: 1.3,
      formerGraceSec: 7,
      timerSec: 300,
      hearingMinEffective: 0.02,
      hearingCadenceScale: 1,
    });
  });

  it('publishes increasing tag-density targets for larger groups', () => {
    expect(shiftTagTargetRange(2)).toEqual({ min: 3, max: 6 });
    expect(shiftTagTargetRange(3)).toEqual({ min: 5, max: 8 });
    expect(shiftTagTargetRange(4)).toEqual({ min: 6, max: 10 });
  });

  it('recommends four actual people without blocking supported smaller or bot sessions', () => {
    expect(shiftPartyGuidance(1)).toMatchObject({
      canStart: false,
      recommended: false,
      status: 'waiting',
    });
    expect(shiftPartyGuidance(2)).toMatchObject({
      canStart: true,
      recommended: false,
      status: 'duel',
      seekerCount: 1,
      runnerCount: 1,
      carrierCount: 1,
      baitCount: 0,
    });
    expect(shiftPartyGuidance(3)).toMatchObject({
      canStart: true,
      recommended: false,
      status: 'good',
      carrierCount: 1,
      baitCount: 1,
    });
    expect(shiftPartyGuidance(4)).toMatchObject({
      canStart: true,
      recommended: true,
      status: 'best',
      badge: '최고 추천',
      seekerCount: 1,
      runnerCount: 3,
      carrierCount: 2,
      baitCount: 1,
    });
    expect(shiftPartyGuidance(4, 3)).toMatchObject({
      canStart: true,
      recommended: false,
      humanPlayers: 1,
      botPlayers: 3,
      status: 'waiting',
    });
    expect(shiftPartyGuidance(4, 0, 4)).toMatchObject({
      carrierCount: 3,
      baitCount: 0,
    });
  });

  it('reports whether everybody experienced the seeker role', () => {
    expect(shiftRoleCoverage({ a: 60, b: 60, c: 60, d: 60 }, ['a', 'b', 'c', 'd'])).toEqual({
      status: 'complete',
      allCovered: true,
      playerCount: 4,
      coveredCount: 4,
      idealSharePct: 25,
      uncoveredIds: [],
    });
    expect(shiftRoleCoverage({ a: 100, b: 80, c: 60, d: 0 }, ['a', 'b', 'c', 'd'])).toMatchObject({
      status: 'uncovered',
      allCovered: false,
      coveredCount: 3,
      idealSharePct: 25,
      uncoveredIds: ['d'],
    });
    expect(
      shiftRoleCoverage(
        { human: 80, bot: 0 },
        ['human', 'bot'],
        { human: false, bot: true },
      ),
    ).toMatchObject({
      allCovered: true,
      playerCount: 1,
      coveredCount: 1,
      uncoveredIds: [],
    });
  });
});
