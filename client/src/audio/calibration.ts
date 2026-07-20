// Calibration flow: 3s silence -> floor, 3s normal speech -> calibSpeech (mapped to V=0.6).
import { calibrationQuality, calibrationValid } from '../../../shared/logic/volume';
import type { RealMic } from './mic';
import { defaultConfig } from '../../../shared/config';

export interface CalibUi {
  setMessage(msg: string): void;
  setProgress(pct: number): void; // 0..100
  setLevel(rms: number): void;
  setStats?(stats: {
    floor?: number;
    speech?: number;
    quality?: string;
    advice?: string;
    ok?: boolean;
    step?: 'quiet' | 'speech' | 'done' | 'fail';
  }): void;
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

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

export async function runCalibration(mic: RealMic, ui: CalibUi): Promise<boolean> {
  ui.setMessage('1/2 — 3초간 조용히 하세요…');
  ui.setStats?.({
    quality: '바닥 측정 중',
    advice: '키보드, 의자, 디스코드 소리가 들어가지 않게 3초만 멈춰주세요.',
    step: 'quiet',
  });
  const floorSamples = await sample(mic, 3000, ui);
  const floor = avg(floorSamples);
  ui.setStats?.({
    floor,
    quality: '바닥 소음 측정 완료',
    advice: '좋습니다. 이제 평소 대화 볼륨으로 아무 말이나 계속 말하세요.',
    step: 'speech',
  });

  ui.setMessage('2/2 — 평소 목소리로 3초간 아무 말이나 하세요…');
  const speechSamples = await sample(mic, 3000, ui);
  // Use the upper half of speech samples: speech has gaps, we want the sustained level.
  const sorted = [...speechSamples].sort((a, b) => a - b);
  const calibSpeech = avg(sorted.slice(Math.floor(sorted.length / 2)));
  const quality = calibrationQuality(floor, calibSpeech);
  ui.setStats?.({
    floor,
    speech: calibSpeech,
    quality: quality.label,
    advice: quality.advice,
    ok: quality.ok,
    step: quality.ok ? 'done' : 'fail',
  });

  if (!calibrationValid(floor, calibSpeech)) {
    ui.setMessage('마이크 입력이 소음과 잘 구분되지 않습니다.');
    return false;
  }
  mic.floor = floor;
  mic.calibSpeech = calibSpeech;
  mic.calibrated = true;
  ui.setMessage(
    `완료! (바닥 ${floor.toFixed(4)}, 말소리 ${calibSpeech.toFixed(4)} → V≈0.6, ` +
      `속삭임<${defaultConfig.band.talk} 말<${defaultConfig.band.shout} 고함)`,
  );
  return true;
}
