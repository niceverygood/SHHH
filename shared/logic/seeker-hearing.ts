// Pure player-seeker hearing: choose the strongest audible runner without exposing raw audio or exact distance.
import type { GameConfig } from '../config';
import { effectiveLoudness } from './noise';

export interface HearingPoint {
  x: number;
  y: number;
}

export interface HearingRunner extends HearingPoint {
  id: string;
  v: number;
}

export interface AudibleRunner {
  id: string;
  sourceLoudness: number;
  effective: number;
  intensity: number;
  dx: number;
  dy: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

// Eight-way quantization makes the cue useful without becoming an exact off-screen radar.
export function quantizeHearingDirection(dx: number, dy: number, steps = 8): { dx: number; dy: number } {
  const distance = Math.hypot(dx, dy);
  if (distance <= 0 || steps < 1) return { dx: 0, dy: -1 };
  const slice = (Math.PI * 2) / steps;
  const angle = Math.round(Math.atan2(dy, dx) / slice) * slice;
  return { dx: Math.cos(angle), dy: Math.sin(angle) };
}

export function audibleRunners(
  listener: HearingPoint,
  runners: HearingRunner[],
  cfg: GameConfig,
  minEffective = cfg.shift.hearingMinEffective,
): AudibleRunner[] {
  const intensitySpan = Math.max(0.001, cfg.band.shout - minEffective);
  const audible: AudibleRunner[] = [];
  for (const runner of runners) {
    const worldDx = runner.x - listener.x;
    const worldDy = runner.y - listener.y;
    const effective = effectiveLoudness(runner.v, Math.hypot(worldDx, worldDy), cfg);
    // A host may tune the threshold to zero, but literal silence must never
    // become a directional clue.
    if (effective <= 0 || effective < minEffective) continue;
    const direction = quantizeHearingDirection(worldDx, worldDy);
    audible.push({
      id: runner.id,
      sourceLoudness: clamp01(runner.v),
      effective,
      intensity: clamp01((effective - minEffective) / intensitySpan),
      dx: direction.dx,
      dy: direction.dy,
    });
  }
  return audible.sort((a, b) => b.effective - a.effective || a.id.localeCompare(b.id));
}

// Keep the current voice target unless another runner is at least 15% stronger. This prevents
// stereo direction flicker when several people laugh at nearly the same level.
export function selectHearingTarget(candidates: AudibleRunner[], currentId: string | null): AudibleRunner | null {
  const strongest = candidates[0] ?? null;
  if (!strongest || !currentId) return strongest;
  const current = candidates.find((candidate) => candidate.id === currentId) ?? null;
  if (current && current.effective >= strongest.effective * 0.85) return current;
  return strongest;
}

export function hearingCueIntervalSec(
  effective: number,
  cfg: GameConfig,
  minEffective = cfg.shift.hearingMinEffective,
  cadenceScale = 1,
): number {
  const normalized = clamp01((effective - minEffective) / Math.max(0.001, cfg.band.shout - minEffective));
  return (
    cfg.shift.hearingCueMaxSec +
    (cfg.shift.hearingCueMinSec - cfg.shift.hearingCueMaxSec) * normalized
  ) * Math.max(0, cadenceScale);
}
