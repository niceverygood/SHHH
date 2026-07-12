// In-game DOM HUD: live voice bands, run metrics, persistent controls, and temporary event toasts.
import type { GameConfig } from '../../../shared/config';
import type { Band } from '../../../shared/logic/volume';

const BAND_LABEL: Record<Band, string> = {
  silence: '침묵',
  whisper: '속삭임',
  talk: '말',
  shout: '고함',
};

const BAND_COLOR: Record<Band, string> = {
  silence: '#aeb9cc',
  whisper: '#70dfb2',
  talk: '#ffd166',
  shout: '#ff6b6b',
};

const TICK_LABELS = ['속삭임', '말', '고함'] as const;

export class Hud {
  private root: HTMLDivElement;
  private fill: HTMLDivElement;
  private bandEl: HTMLDivElement;
  private track: HTMLDivElement;
  private tickEls: HTMLDivElement[];
  private runEl: HTMLDivElement;
  private timerEl: HTMLSpanElement;
  private scoreEl: HTMLSpanElement;
  private helpEl: HTMLDivElement;
  private toastEl: HTMLDivElement;
  private roleEl: HTMLDivElement;
  private roleTitleEl: HTMLElement;
  private roleDetailEl: HTMLSpanElement;
  private lastRoleKey = '';
  private toastTimer: number | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'game-hud';
    this.root.innerHTML = `
      <section class="hud-voice" aria-label="내 마이크 볼륨">
        <div class="voice-heading">
          <span class="voice-title">내 목소리 · 이동 동력 / 소음</span>
          <span class="voice-band" data-r="band">침묵</span>
        </div>
        <div class="voice-track" data-r="track" role="meter" aria-label="정규화된 마이크 볼륨"
          aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <div class="voice-fill" data-r="fill"></div>
          <div class="voice-ticks" aria-hidden="true">
            ${TICK_LABELS.map((label) => `<div class="voice-tick"><span>${label}</span></div>`).join('')}
          </div>
        </div>
      </section>

      <section class="hud-run" data-r="run" aria-label="런 상태" hidden>
        <div class="run-stat"><span class="run-label">남은 시간</span><span class="run-value" data-r="timer">0:00</span></div>
        <div class="run-stat"><span class="run-label">점수</span><span class="run-value run-value--score" data-r="score">0</span></div>
      </section>

      <section data-r="role" role="status" aria-live="polite" hidden>
        <strong data-r="role-title"></strong>
        <span data-r="role-detail"></span>
      </section>

      <div class="hud-help" data-r="help" aria-label="조작 도움말"></div>
      <div class="hud-menu-hint" aria-label="Escape 키로 개인 메뉴 열기"><kbd>ESC</kbd><span>개인 메뉴</span></div>
      <div class="hud-toast" data-r="toast" role="status" aria-live="polite" hidden></div>
    `;
    parent.appendChild(this.root);

    this.fill = this.root.querySelector('[data-r=fill]')!;
    this.bandEl = this.root.querySelector('[data-r=band]')!;
    this.track = this.root.querySelector('[data-r=track]')!;
    this.tickEls = Array.from(this.root.querySelectorAll<HTMLDivElement>('.voice-tick'));
    this.runEl = this.root.querySelector('[data-r=run]')!;
    this.timerEl = this.root.querySelector('[data-r=timer]')!;
    this.scoreEl = this.root.querySelector('[data-r=score]')!;
    this.helpEl = this.root.querySelector('[data-r=help]')!;
    this.toastEl = this.root.querySelector('[data-r=toast]')!;
    this.roleEl = this.root.querySelector('[data-r=role]')!;
    this.roleTitleEl = this.root.querySelector('[data-r=role-title]')!;
    this.roleDetailEl = this.root.querySelector('[data-r=role-detail]')!;
    Object.assign(this.roleEl.style, {
      position: 'absolute',
      top: 'auto',
      bottom: '64px',
      left: '50%',
      transform: 'translateX(-50%)',
      width: 'min(420px, calc(100vw - 560px))',
      minWidth: '280px',
      maxWidth: 'min(620px, calc(100vw - 32px))',
      padding: '10px 22px 11px',
      borderRadius: '18px',
      border: '1px solid rgba(255,255,255,.18)',
      background: 'rgba(7,16,22,.88)',
      boxShadow: '0 12px 34px rgba(0,0,0,.3)',
      backdropFilter: 'blur(14px)',
      textAlign: 'center',
      pointerEvents: 'none',
    });
    Object.assign(this.roleTitleEl.style, {
      display: 'block',
      fontSize: '14px',
      fontWeight: '900',
      letterSpacing: '.08em',
    });
    Object.assign(this.roleDetailEl.style, {
      display: 'block',
      marginTop: '2px',
      color: '#c8d5dc',
      fontSize: '12px',
      fontWeight: '700',
    });
  }

  update(v: number, band: Band, cfg: GameConfig): void {
    const clampedV = Math.max(0, Math.min(1, v));
    const color = BAND_COLOR[band];
    this.fill.style.width = `${(clampedV * 100).toFixed(1)}%`;
    this.fill.style.background = color;
    this.fill.style.color = color;
    this.bandEl.textContent = BAND_LABEL[band];
    this.bandEl.style.color = color;
    this.track.setAttribute('aria-valuenow', String(Math.round(clampedV * 100)));
    this.track.setAttribute('aria-valuetext', `${BAND_LABEL[band]} ${(clampedV * 100).toFixed(0)}%`);

    // Host tuning can move thresholds at any moment, so tick positions update live.
    const thresholds = [cfg.band.whisper, cfg.band.talk, cfg.band.shout];
    this.tickEls.forEach((tick, index) => {
      const threshold = Math.max(0, Math.min(1, thresholds[index]));
      tick.style.left = `${threshold * 100}%`;
      tick.title = `${TICK_LABELS[index]} ${threshold.toFixed(2)}`;
    });
  }

  setTimer(remainSec: number | null, score: number): void {
    if (remainSec === null) {
      this.runEl.hidden = true;
      return;
    }
    const safeRemainSec = Math.max(0, remainSec);
    const minutes = Math.floor(safeRemainSec / 60);
    const seconds = Math.floor(safeRemainSec % 60);
    this.timerEl.textContent = `${minutes}:${String(seconds).padStart(2, '0')}`;
    this.scoreEl.textContent = String(score);
    this.runEl.hidden = false;
  }

  setRole(
    mode: 'coop' | 'shift',
    selfIsSeeker: boolean,
    seekerName: string | null,
    immunityRemainSec = 0,
  ): void {
    if (mode !== 'shift') {
      this.roleEl.hidden = true;
      this.lastRoleKey = '';
      return;
    }
    const immunitySec = Math.max(0, Math.ceil(immunityRemainSec));
    const roleKey = `${selfIsSeeker}:${seekerName ?? ''}:${immunitySec}`;
    if (roleKey === this.lastRoleKey) return;
    this.lastRoleKey = roleKey;
    this.roleEl.hidden = false;
    this.roleTitleEl.textContent = selfIsSeeker ? '🔴 내가 반납 당번' : `🏃 ${seekerName ?? '???'} 님이 반납 당번`;
    if (selfIsSeeker) {
      this.roleDetailEl.textContent = '헤드폰으로 방향음을 듣고 추격하세요 · 큰 소리는 더 자주 들립니다';
      this.roleEl.style.borderColor = 'rgba(255,91,105,.72)';
      this.roleEl.style.boxShadow = '0 12px 38px rgba(167,28,48,.34), inset 0 0 28px rgba(255,63,78,.08)';
      this.roleTitleEl.style.color = '#ff818c';
    } else {
      this.roleDetailEl.textContent = immunitySec > 0
        ? `교대 면역 ${immunitySec}초 · 말하면 당번이 방향을 듣습니다`
        : '전리품을 반출하세요 · 말하면 당번에게 방향음이 들립니다';
      this.roleEl.style.borderColor = immunitySec > 0 ? 'rgba(112,223,178,.7)' : 'rgba(255,255,255,.18)';
      this.roleEl.style.boxShadow = '0 12px 34px rgba(0,0,0,.3)';
      this.roleTitleEl.style.color = immunitySec > 0 ? '#70dfb2' : '#f1f5f7';
    }
  }

  setHelp(text: string): void {
    this.helpEl.textContent = text;
  }

  showToast(text: string, durationMs = 4200): void {
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastEl.textContent = text;
    this.toastEl.hidden = !text;
    if (!text) return;
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.hidden = true;
      this.toastTimer = null;
    }, durationMs);
  }

  // Existing GameScene calls this for both its initial controls and later events.
  setStatus(text: string): void {
    if (/WASD|FAKEMIC|Space|튜닝패널/.test(text)) this.setHelp(text);
    else this.showToast(text, text.includes('5초') ? 5200 : 4200);
  }
}
