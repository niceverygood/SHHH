// Pure volume math: asymmetric EMA smoothing, calibration normalization, band classification.
import type { GameConfig } from '../config';

export type Band = 'silence' | 'whisper' | 'talk' | 'shout';

// Asymmetric EMA: fast attack (voice onset must move the character within ~3 frames),
// slow release (so speech gaps don't stall movement).
export function stepSmoothed(
  smoothed: number,
  rms: number,
  dtMs: number,
  mic: GameConfig['mic'],
): number {
  const tau = rms > smoothed ? mic.attackTauMs : mic.releaseTauMs;
  return smoothed + (rms - smoothed) * (1 - Math.exp(-dtMs / tau));
}

// Calibration maps the player's normal speaking level to V=0.6 (inside the talk band).
export function volumeScale(floor: number, calibSpeech: number): number {
  return (calibSpeech - floor) / 0.6;
}

export function normalizeVolume(smoothed: number, floor: number, calibSpeech: number): number {
  const scale = volumeScale(floor, calibSpeech);
  if (scale <= 0) return 0;
  const v = (smoothed - floor) / scale;
  return Math.min(1, Math.max(0, v));
}

export function bandOf(v: number, band: GameConfig['band']): Band {
  if (v >= band.shout) return 'shout';
  if (v >= band.talk) return 'talk';
  if (v >= band.whisper) return 'whisper';
  return 'silence';
}

// Calibration sanity: floor and speech level must be separable.
export function calibrationValid(floor: number, calibSpeech: number): boolean {
  return calibSpeech > floor * 1.5 + 0.005;
}
