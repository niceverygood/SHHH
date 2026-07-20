// Pure volume math: asymmetric EMA smoothing, calibration normalization, band classification.
import type { GameConfig } from '../config';

export type Band = 'silence' | 'whisper' | 'talk' | 'shout';
export type CalibrationQuality = { label: '아주 좋음' | '좋음' | '가능' | '재시도 필요'; advice: string; ok: boolean };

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

export function calibrationQuality(floor: number, calibSpeech: number): CalibrationQuality {
  const gap = calibSpeech - floor;
  const ratio = calibSpeech / Math.max(0.0001, floor);
  if (!calibrationValid(floor, calibSpeech)) {
    return {
      label: '재시도 필요',
      advice:
        gap < 0.008
          ? '말소리와 바닥 소음 차이가 작습니다. 마이크를 더 가까이 두거나 조용한 상태에서 다시 시도하세요.'
          : '입력 레벨이 불안정합니다. 헤드셋 마이크를 선택하고 평소 말소리로 다시 시도하세요.',
      ok: false,
    };
  }
  if (ratio >= 4 || gap >= 0.08) {
    return { label: '아주 좋음', advice: '속삭임/말/고함 차이가 또렷하게 잡혔습니다.', ok: true };
  }
  if (ratio >= 2.2 || gap >= 0.035) {
    return { label: '좋음', advice: '플레이 가능한 입력입니다. 고함과 말소리 차이를 의식하면 더 잘 움직입니다.', ok: true };
  }
  return { label: '가능', advice: '플레이는 가능하지만 배경 소음이 조금 큽니다. 헤드폰과 마이크 위치를 확인하세요.', ok: true };
}
