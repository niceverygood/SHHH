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
): { charge: number; lifted: boolean } {
  if (lifterCount >= cfg.lift.players) {
    const next = charge + dtSec;
    return { charge: next, lifted: next >= cfg.lift.holdSec };
  }
  return { charge: Math.max(0, charge - dtSec * 3), lifted: false };
}

// Carry fatigue: the volume needed to keep holding rises with accumulated carry time, so every
// globe run ends in a mechanically-forced screaming climax. Fatigue persists across drops within
// a run (each retry is LOUDER) and resets only when the globe is banked.
export function carryThreshold(carrySec: number, cfg: GameConfig): number {
  const k = Math.min(1, Math.max(0, carrySec / Math.max(0.001, cfg.lift.fatigueSec)));
  return cfg.band.talk + (cfg.lift.fatigueMaxThreshold - cfg.band.talk) * k;
}

// Tracks per-carrier below-threshold time; returns which carrier (if any) caused a drop.
export function stepCarryDrop(
  belowTalkSec: Map<string, number>,
  carriers: Array<{ id: string; v: number; arrested: boolean }>,
  dtSec: number,
  cfg: GameConfig,
  carrySec = 0, // accumulated carry time for the fatigue threshold (0 = plain talk band)
): { drop: boolean; culprit: string | null } {
  const threshold = carryThreshold(carrySec, cfg);
  for (const c of carriers) {
    if (c.arrested) return { drop: true, culprit: c.id };
    const t = c.v < threshold ? (belowTalkSec.get(c.id) ?? 0) + dtSec : 0;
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
