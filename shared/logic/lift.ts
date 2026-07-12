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

// Scale the configured four-player target to the number of usable carriers. In shift mode one
// seat is always the seeker, and the full-lobby target is one lower so a spare runner can bait.
export function liftPlayersForMode(configured: number, mode: 'coop' | 'shift', totalPlayers: number): number {
  const activeCarriers = Math.max(1, totalPlayers - (mode === 'shift' ? 1 : 0));
  const fullCrewSize = mode === 'shift' ? 3 : 4;
  const fullCrewTarget = mode === 'shift' ? Math.max(1, configured - 1) : configured;
  const scaled = Math.round((fullCrewTarget * activeCarriers) / fullCrewSize);
  return Math.max(1, Math.min(activeCarriers, scaled));
}

export function carrySpeedFactorForMode(
  cfg: GameConfig,
  mode: 'coop' | 'shift',
  totalPlayers: number,
): number {
  if (mode === 'shift' && totalPlayers === 2) {
    return Math.max(cfg.lift.carrySpeedFactor, cfg.shift.duoCarrySpeedFactor);
  }
  return cfg.lift.carrySpeedFactor;
}

// Only the required number become carriers. Extra shouters stay free to bait the seeker;
// nearest-first makes the selection legible and independent of connection order.
export function selectLiftCarriers(
  candidates: LiftCandidate[],
  globe: { x: number; y: number },
  requiredPlayers: number,
): LiftCandidate[] {
  return [...candidates]
    .sort((a, b) => {
      const distanceDelta = Math.hypot(a.x - globe.x, a.y - globe.y) - Math.hypot(b.x - globe.x, b.y - globe.y);
      return distanceDelta || a.id.localeCompare(b.id);
    })
    .slice(0, Math.max(0, requiredPlayers));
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
