// DOM HUD: always-visible volume meter with band markers, current band, timer/score, status line.
import type { GameConfig } from '../../../shared/config';
import type { Band } from '../../../shared/logic/volume';

const BAND_LABEL: Record<Band, string> = {
  silence: '침묵',
  whisper: '속삭임',
  talk: '말',
  shout: '고함',
};
const BAND_COLOR: Record<Band, string> = {
  silence: '#8a8a92',
  whisper: '#5fb85f',
  talk: '#e0a03c',
  shout: '#e05050',
};

export class Hud {
  private root: HTMLDivElement;
  private fill: HTMLDivElement;
  private bandEl: HTMLDivElement;
  private ticks: HTMLDivElement;
  private timerEl: HTMLDivElement;
  private statusEl: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.style.cssText =
      'position:absolute;top:10px;left:50%;transform:translateX(-50%);width:420px;text-align:center;pointer-events:none;z-index:5;';
    this.root.innerHTML = `
      <div style="position:relative;height:22px;background:#2a2a33;border-radius:11px;overflow:hidden;border:1px solid #444;">
        <div data-r="fill" style="position:absolute;left:0;top:0;bottom:0;width:0%;background:#5fb85f;transition:none;"></div>
        <div data-r="ticks" style="position:absolute;inset:0;"></div>
      </div>
      <div data-r="band" style="margin-top:4px;font-size:15px;font-weight:bold;">침묵</div>
      <div data-r="timer" style="margin-top:2px;font-size:14px;color:#ccc;"></div>
      <div data-r="status" style="margin-top:2px;font-size:12px;color:#888;"></div>
    `;
    parent.appendChild(this.root);
    this.fill = this.root.querySelector('[data-r=fill]')!;
    this.bandEl = this.root.querySelector('[data-r=band]')!;
    this.ticks = this.root.querySelector('[data-r=ticks]')!;
    this.timerEl = this.root.querySelector('[data-r=timer]')!;
    this.statusEl = this.root.querySelector('[data-r=status]')!;
  }

  update(v: number, band: Band, cfg: GameConfig): void {
    this.fill.style.width = `${(v * 100).toFixed(1)}%`;
    this.fill.style.background = BAND_COLOR[band];
    this.bandEl.textContent = BAND_LABEL[band];
    this.bandEl.style.color = BAND_COLOR[band];
    // band threshold tick marks
    if (!this.ticks.hasChildNodes()) {
      for (const t of [cfg.band.whisper, cfg.band.talk, cfg.band.shout]) {
        const tick = document.createElement('div');
        tick.style.cssText = `position:absolute;left:${t * 100}%;top:0;bottom:0;width:2px;background:#111;opacity:.7;`;
        this.ticks.appendChild(tick);
      }
    }
  }

  setTimer(remainSec: number | null, score: number): void {
    if (remainSec === null) {
      this.timerEl.textContent = '';
      return;
    }
    const m = Math.floor(Math.max(0, remainSec) / 60);
    const s = Math.floor(Math.max(0, remainSec) % 60);
    this.timerEl.textContent = `⏱ ${m}:${String(s).padStart(2, '0')}   점수 ${score}`;
  }

  setStatus(text: string): void {
    this.statusEl.textContent = text;
  }
}
