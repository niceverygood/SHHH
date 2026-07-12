// Player-count adaptive shift balance: derive one authoritative 2p/3p/4p profile from live-tunable baselines.
import type { GameConfig } from '../config';

export interface ShiftBalanceProfile {
  playerCount: 2 | 3 | 4;
  seekerSpeedFactor: number;
  formerGraceSec: number;
  timerSec: number;
  hearingMinEffective: number;
  hearingCadenceScale: number;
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

// Post-run target only; it is never shown during play and therefore cannot contaminate behavior.
export function shiftTagTargetRange(totalPlayers: number): { min: number; max: number } {
  const playerCount = supportedPlayerCount(totalPlayers);
  if (playerCount === 2) return { min: 3, max: 6 };
  if (playerCount === 3) return { min: 5, max: 8 };
  return { min: 6, max: 10 };
}
