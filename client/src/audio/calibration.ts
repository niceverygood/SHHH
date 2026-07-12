// Calibration flow: 3s silence -> robust floor, 3s comfortable speech -> trimmed voiced reference.
import { calibrationValid } from '../../../shared/logic/volume';
import type { RealMic } from './mic';
import { defaultConfig } from '../../../shared/config';

export interface CalibUi {
  setMessage(msg: string): void;
  setProgress(pct: number): void; // 0..100
  setLevel(rms: number): void;
}

// Samples mic.rawRms for durMs; the mic's own rAF-driven update() must already be running.
function sample(mic: RealMic, durMs: number, ui: CalibUi): Promise<number[]> {
  return new Promise((resolve) => {
    const samples: number[] = [];
    const t0 = performance.now();
    const tick = () => {
      const el = performance.now() - t0;
      samples.push(mic.rawRms);
      ui.setProgress(Math.min(100, (el / durMs) * 100));
      ui.setLevel(mic.rawRms);
      if (el >= durMs) resolve(samples);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function sortedFinite(samples: number[]): number[] {
  return samples.filter((sample) => Number.isFinite(sample) && sample >= 0).sort((a, b) => a - b);
}

function percentile(samples: number[], ratio: number): number {
  const sorted = sortedFinite(samples);
  if (sorted.length === 0) return 0;
  const index = Math.max(0, Math.min(sorted.length - 1, (sorted.length - 1) * ratio));
  const lo = Math.floor(index);
  const hi = Math.ceil(index);
  const mix = index - lo;
  return sorted[lo] * (1 - mix) + sorted[hi] * mix;
}

// Ignore the first ~350ms so the user's reaction to a changed instruction does not contaminate
// the previous stage. A 60th-percentile floor ignores isolated clicks while retaining steady hum.
export function estimateNoiseFloor(samples: number[]): number {
  const settled = samples.slice(Math.floor(samples.length * 0.12));
  return percentile(settled, 0.6);
}

// Average the middle of frames that clearly clear the measured floor. Trimming the quietest 20%
// removes speech gaps while trimming the loudest 10% preserves headroom for a real shout. The old
// upper-half average over-weighted peaks; a plain median made ordinary emphasis trigger false dashes.
export function estimateSpeechLevel(samples: number[], floor: number): number {
  const settled = samples.slice(Math.floor(samples.length * 0.12));
  const gate = floor + Math.max(0.002, floor * 0.25);
  const voiced = sortedFinite(settled.filter((sample) => Number.isFinite(sample) && sample >= gate));
  if (voiced.length === 0) return 0;
  const start = Math.floor(voiced.length * 0.2);
  const end = Math.max(start + 1, Math.ceil(voiced.length * 0.9));
  const trimmed = voiced.slice(start, end);
  return trimmed.reduce((sum, sample) => sum + sample, 0) / trimmed.length;
}

export async function runCalibration(mic: RealMic, ui: CalibUi): Promise<boolean> {
  ui.setMessage('1/2 — 3초간 조용히 하세요…');
  const floorSamples = await sample(mic, 3000, ui);
  const floor = estimateNoiseFloor(floorSamples);

  ui.setMessage('2/2 — 일부러 크게 말하지 말고, 편한 목소리로 문장을 반복하세요…');
  const speechSamples = await sample(mic, 3000, ui);
  const calibSpeech = estimateSpeechLevel(speechSamples, floor);

  if (!calibrationValid(floor, calibSpeech)) {
    ui.setMessage('목소리가 주변 소음과 충분히 구분되지 않습니다. 입력 마이크를 확인하고 다시 시도해주세요.');
    return false;
  }
  mic.floor = floor;
  mic.calibSpeech = calibSpeech;
  // Do not carry the final spoken calibration phrase into gameplay as a phantom throttle burst.
  mic.smoothed = floor;
  mic.calibrated = true;
  ui.setMessage(
    `완료! 편한 말소리 범위에 맞춰 감도를 조정했습니다. 작은 허밍부터 바로 움직일 수 있어요. ` +
      `(속삭임<${defaultConfig.band.talk} 말<${defaultConfig.band.shout} 고함)`,
  );
  return true;
}
