// Player-count adaptive shift balance: derive one authoritative 2p/3p/4p profile from live-tunable baselines.
import type { GameConfig } from '../config';
import { liftPlayersForMode } from './lift';

export interface ShiftBalanceProfile {
  playerCount: 2 | 3 | 4;
  seekerSpeedFactor: number;
  formerGraceSec: number;
  timerSec: number;
  hearingMinEffective: number;
  hearingCadenceScale: number;
}

export type ShiftPartyStatus = 'waiting' | 'duel' | 'good' | 'best';

export interface ShiftPartyGuidance {
  totalPlayers: number;
  humanPlayers: number;
  botPlayers: number;
  canStart: boolean;
  recommended: boolean;
  status: ShiftPartyStatus;
  badge: '인원 필요' | '연습전' | '좋은 조합' | '최고 추천';
  missingHumans: number;
  seekerCount: number;
  runnerCount: number;
  carrierCount: number;
  baitCount: number;
}

export interface ShiftRoleCoverage {
  status: 'complete' | 'uncovered';
  allCovered: boolean;
  playerCount: number;
  coveredCount: number;
  idealSharePct: number;
  uncoveredIds: string[];
}

function supportedPlayerCount(totalPlayers: number): 2 | 3 | 4 {
  if (totalPlayers <= 2) return 2;
  if (totalPlayers >= 4) return 4;
  return 3;
}

export function shiftBalanceProfile(cfg: GameConfig, totalPlayers: number): ShiftBalanceProfile {
  const playerCount = supportedPlayerCount(totalPlayers);
  const progress = (playerCount - 2) / 2;
  const lerp = (duo: number, full: number) => Math.round((duo + (full - duo) * progress) * 1000) / 1000;
  return {
    playerCount,
    seekerSpeedFactor: lerp(cfg.shift.duoSeekerSpeedFactor, cfg.shift.seekerSpeedFactor),
    formerGraceSec: lerp(cfg.shift.duoFormerGraceSec, cfg.shift.formerGraceSec),
    timerSec: playerCount === 2
      ? Math.min(cfg.shift.duoTimerSec, cfg.run.timerSec)
      : playerCount === 3
        ? Math.min(cfg.shift.trioTimerSec, cfg.run.timerSec)
        : cfg.run.timerSec,
    hearingMinEffective: lerp(cfg.shift.duoHearingMinEffective, cfg.shift.hearingMinEffective),
    hearingCadenceScale: lerp(cfg.shift.duoHearingCadenceScale, 1),
  };
}

// Four actual people are the fun target. Bots can exercise the mechanics but cannot create the
// laughter/voice-chaos hypothesis, so they never count toward the recommendation badge.
export function shiftPartyGuidance(
  totalPlayers: number,
  botPlayers = 0,
  configuredLiftPlayers = 3,
): ShiftPartyGuidance {
  const total = Math.max(0, Math.min(4, Math.round(totalPlayers)));
  const bots = Math.max(0, Math.min(total, Math.round(botPlayers)));
  const humans = total - bots;
  const canStart = total >= 2;
  const status: ShiftPartyStatus = humans >= 4
    ? 'best'
    : humans === 3
      ? 'good'
      : humans === 2
        ? 'duel'
        : 'waiting';
  const runnerCount = canStart ? total - 1 : 0;
  const carrierCount = canStart ? liftPlayersForMode(configuredLiftPlayers, 'shift', total) : 0;
  return {
    totalPlayers: total,
    humanPlayers: humans,
    botPlayers: bots,
    canStart,
    recommended: status === 'best',
    status,
    badge: status === 'best'
      ? '최고 추천'
      : status === 'good'
        ? '좋은 조합'
        : status === 'duel'
          ? '연습전'
          : '인원 필요',
    missingHumans: Math.max(0, 4 - humans),
    seekerCount: canStart ? 1 : 0,
    runnerCount,
    carrierCount,
    baitCount: Math.max(0, runnerCount - carrierCount),
  };
}

// Result-screen feedback keeps role rotation social rather than forcing invisible tag immunity.
export function shiftRoleCoverage(
  seekerTimesSec: Record<string, number>,
  playerIds: string[],
  playerBots: Record<string, boolean> = {},
): ShiftRoleCoverage {
  const uniqueIds = [...new Set(playerIds)].filter((id) => !playerBots[id]);
  const uncoveredIds = uniqueIds.filter((id) => (seekerTimesSec[id] ?? 0) <= 0);
  return {
    status: uncoveredIds.length === 0 ? 'complete' : 'uncovered',
    allCovered: uncoveredIds.length === 0,
    playerCount: uniqueIds.length,
    coveredCount: uniqueIds.length - uncoveredIds.length,
    idealSharePct: uniqueIds.length > 0 ? 100 / uniqueIds.length : 0,
    uncoveredIds,
  };
}

// Post-run target only; it is never shown during play and therefore cannot contaminate behavior.
export function shiftTagTargetRange(totalPlayers: number): { min: number; max: number } {
  const playerCount = supportedPlayerCount(totalPlayers);
  if (playerCount === 2) return { min: 3, max: 6 };
  if (playerCount === 3) return { min: 5, max: 8 };
  return { min: 6, max: 10 };
}
