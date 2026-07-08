// Pure noise math: loudness -> audible range (px), distance attenuation, effective loudness at a listener.
import type { GameConfig } from '../config';

// Piecewise-linear interpolation anchored at band thresholds:
// L=whisper -> rangeWhisper, L=talk -> rangeTalk, L=shout..1 -> rangeShout.
export function noiseRange(loudness: number, cfg: GameConfig): number {
  const { whisper, talk, shout } = cfg.band;
  const { rangeWhisper, rangeTalk, rangeShout } = cfg.noise;
  const L = Math.min(1, Math.max(0, loudness));
  if (L <= 0) return 0;
  if (L <= whisper) return (L / whisper) * rangeWhisper;
  if (L <= talk) return rangeWhisper + ((L - whisper) / (talk - whisper)) * (rangeTalk - rangeWhisper);
  if (L <= shout) return rangeTalk + ((L - talk) / (shout - talk)) * (rangeShout - rangeTalk);
  return rangeShout;
}

// Effective loudness heard at distance `dist`: L * max(0, 1 - dist/range(L)).
export function effectiveLoudness(loudness: number, dist: number, cfg: GameConfig): number {
  const range = noiseRange(loudness, cfg);
  if (range <= 0) return 0;
  return loudness * Math.max(0, 1 - dist / range);
}
