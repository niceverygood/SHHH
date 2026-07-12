// Pure co-op lift ("yeongcha!") evaluation: N players shouting together near the globe, sustained hold,
// and the carry-drop rule (any carrier below talk band too long -> catastrophic drop).
import type { GameConfig } from '../config';

export interface LiftCandidate {
  id: string;
  x: number;
  y: number;
  v: number;
  arrested: boolean;
  carrying: boolean; // already holding something else
}

// Players currently satisfying the lift condition: in radius AND in shout band.
export function liftersInZone(
  cands: LiftCandidate[],
  globe: { x: number; y: number },
  cfg: GameConfig,
): LiftCandidate[] {
  return cands.filter(
    (c) =>
      !c.arrested &&
      !c.carrying &&
      c.v >= cfg.band.shout &&
      Math.hypot(c.x - globe.x, c.y - globe.y) <= cfg.lift.radius,
  );
}

// Accumulates the simultaneous-shout hold timer. Charge decays quickly when the crew breaks.
export function stepLiftCharge(
  charge: number,
  lifterCount: number,
  dtSec: number,
  cfg: GameConfig,
  requiredPlayers = cfg.lift.players,
): { charge: number; lifted: boolean } {
  if (lifterCount >= requiredPlayers) {
    const next = charge + dtSec;
    return { charge: next, lifted: next >= cfg.lift.holdSec };
  }
  return { charge: Math.max(0, charge - dtSec * 3), lifted: false };
}

// In rotating-seeker mode one seat is always unable to carry loot. Keep the heavy objective
// achievable in a valid two-player match without weakening the configured crew size at 3–4 players.
export function liftPlayersForMode(configured: number, mode: 'coop' | 'shift', totalPlayers: number): number {
  if (mode === 'coop') return configured;
  return Math.max(1, Math.min(configured, totalPlayers - 1));
}

// Tracks per-carrier below-talk time; returns which carrier (if any) caused a drop.
export function stepCarryDrop(
  belowTalkSec: Map<string, number>,
  carriers: Array<{ id: string; v: number; arrested: boolean }>,
  dtSec: number,
  cfg: GameConfig,
): { drop: boolean; culprit: string | null } {
  for (const c of carriers) {
    if (c.arrested) return { drop: true, culprit: c.id };
    const t = c.v < cfg.band.talk ? (belowTalkSec.get(c.id) ?? 0) + dtSec : 0;
    belowTalkSec.set(c.id, t);
    if (t >= cfg.lift.dropBelowTalkSec) return { drop: true, culprit: c.id };
  }
  return { drop: false, culprit: null };
}

// Carried globe follows the carriers' centroid (no real physics — greybox).
export function carryCentroid(carriers: Array<{ x: number; y: number }>): { x: number; y: number } {
  const n = Math.max(1, carriers.length);
  return {
    x: carriers.reduce((s, c) => s + c.x, 0) / n,
    y: carriers.reduce((s, c) => s + c.y, 0) / n,
  };
}
