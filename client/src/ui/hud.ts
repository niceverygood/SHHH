// DOM HUD: readable broadcast-layer UI for voice level, timer, librarian threat, and event feed.
import type { GameConfig } from '../../../shared/config';
import type { Band } from '../../../shared/logic/volume';
import type { LibMode } from '../../../shared/protocol';
import type { ConnectionStats } from '../net/client';

const BAND_LABEL: Record<Band, string> = {
  silence: '\uCE68\uBB35',
  whisper: '\uC18D\uC0AD\uC784',
  talk: '\uB9D0',
  shout: '\uACE0\uD568',
};

const BAND_COLOR: Record<Band, string> = {
  silence: '#8a8a92',
  whisper: '#5fb85f',
  talk: '#e0a03c',
  shout: '#e05050',
};

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export class Hud {
  private root: HTMLDivElement;
  private leftRailEl: HTMLDivElement;
  private fill: HTMLDivElement;
  private bandEl: HTMLDivElement;
  private ticks: HTMLDivElement;
  private timerEl: HTMLDivElement;
  private statusEl: HTMLDivElement;
  private voiceCoachEl: HTMLDivElement;
  private netEl: HTMLDivElement;
  private onboardingEl: HTMLDivElement;
  private rageRoot: HTMLDivElement;
  private rageFill: HTMLDivElement;
  private rageFace: HTMLDivElement;
  private comboEl: HTMLDivElement;
  private tickerEl: HTMLDivElement;
  private vuEl: HTMLDivElement;
  private highlightEl: HTMLDivElement;
  private clipCueEl: HTMLDivElement;
  private objectiveEl: HTMLDivElement;
  private objectiveTitle: HTMLDivElement;
  private waypointEl: HTMLDivElement;
  private momentumEl: HTMLDivElement;
  private radarCanvas: HTMLCanvasElement;
  private progressEl: HTMLDivElement;
  private objectiveBody: HTMLDivElement;
  private controlsEl: HTMLDivElement;
  private controlsExtraEl: HTMLSpanElement;
  private bannerEl: HTMLDivElement;
  private focusEl: HTMLDivElement;
  private helpEl: HTMLDivElement;
  private networkAlertEl: HTMLDivElement;
  private bannerTimer: number | null = null;
  private highlightTimer: number | null = null;
  private finale = false;
  private focusMode = false;
  private objectiveDanger = false;
  private tickKey = '';
  private vuRows = new Map<string, { row: HTMLDivElement; fill: HTMLSpanElement; glyph: HTMLSpanElement; name: HTMLSpanElement }>();

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.style.cssText =
      'position:absolute;top:10px;left:50%;transform:translateX(-50%);width:min(460px,42vw);text-align:center;pointer-events:none;z-index:5;color:#f6efe5;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;';
    this.root.innerHTML = `
      <div style="padding:7px 12px 8px;border:1px solid rgba(255,255,255,.12);border-radius:10px;background:linear-gradient(180deg,rgba(18,17,22,.72),rgba(8,8,12,.58));box-shadow:0 12px 32px rgba(0,0,0,.32);backdrop-filter:blur(8px);">
        <div style="position:relative;height:18px;background:#282831;border-radius:999px;overflow:hidden;border:1px solid rgba(255,255,255,.14);">
          <div data-r="fill" style="position:absolute;left:0;top:0;bottom:0;width:0%;background:#5fb85f;transition:none;"></div>
          <div data-r="ticks" style="position:absolute;inset:0;"></div>
        </div>
        <div data-r="band" style="margin-top:3px;font-size:15px;font-weight:900;">&#52840;&#47925;</div>
        <div data-r="timer" style="margin-top:1px;font-size:14px;color:#ddd;"></div>
        <div data-r="combo" style="margin-top:1px;font-size:14px;font-weight:900;color:#f0c040;"></div>
        <div data-r="voicecoach" style="margin-top:2px;font-size:12px;color:#7ab0e0;font-weight:900;"></div>
        <div data-r="status" style="margin-top:1px;font-size:12px;color:#b7a89a;"></div>
        <div data-r="net" style="margin-top:1px;font-size:11px;color:#7ab0e0;"></div>
        <div data-r="onboarding" style="display:none;margin-top:8px;text-align:left;"></div>
      </div>
    `;
    this.root.dataset.hudRole = 'voice';
    parent.appendChild(this.root);
    this.fill = this.root.querySelector('[data-r=fill]')!;
    this.bandEl = this.root.querySelector('[data-r=band]')!;
    this.ticks = this.root.querySelector('[data-r=ticks]')!;
    this.timerEl = this.root.querySelector('[data-r=timer]')!;
    this.comboEl = this.root.querySelector('[data-r=combo]')!;
    this.voiceCoachEl = this.root.querySelector('[data-r=voicecoach]')!;
    this.statusEl = this.root.querySelector('[data-r=status]')!;
    this.netEl = this.root.querySelector('[data-r=net]')!;
    this.onboardingEl = this.root.querySelector('[data-r=onboarding]')!;

    this.leftRailEl = document.createElement('div');
    this.leftRailEl.dataset.hudRole = 'left-rail';
    this.leftRailEl.style.cssText =
      'position:absolute;top:82px;left:14px;width:min(310px,25vw);display:flex;flex-direction:column;gap:8px;pointer-events:none;z-index:5;color:#f6efe5;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;';
    parent.appendChild(this.leftRailEl);
    this.onboardingEl.style.cssText = 'display:none;text-align:left;width:100%;';
    this.leftRailEl.appendChild(this.onboardingEl);

    this.rageRoot = document.createElement('div');
    this.rageRoot.dataset.hudRole = 'rage';
    this.rageRoot.style.cssText =
      'position:absolute;top:12px;right:14px;width:210px;pointer-events:none;z-index:5;text-align:center;color:#f6efe5;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;';
    this.rageRoot.innerHTML = `
      <div style="padding:7px 10px;border-radius:10px;border:1px solid rgba(255,120,140,.18);background:rgba(15,12,16,.62);box-shadow:0 10px 28px rgba(0,0,0,.28);backdrop-filter:blur(8px);">
        <div data-r="face" style="font-size:15px;color:#e08090;font-weight:900;">&#48120;&#49828; &#49759;</div>
        <div style="position:relative;height:11px;background:#292831;border-radius:999px;overflow:hidden;border:1px solid rgba(255,255,255,.12);margin-top:4px;">
          <div data-r="ragefill" style="position:absolute;left:0;top:0;bottom:0;width:0%;background:linear-gradient(90deg,#8a5060,#ff3030);"></div>
        </div>
      </div>`;
    parent.appendChild(this.rageRoot);
    this.rageFill = this.rageRoot.querySelector('[data-r=ragefill]')!;
    this.rageFace = this.rageRoot.querySelector('[data-r=face]')!;

    this.objectiveEl = document.createElement('div');
    this.objectiveEl.dataset.hudRole = 'objective';
    this.objectiveEl.style.cssText =
      'position:absolute;right:14px;bottom:14px;width:280px;pointer-events:none;z-index:5;color:#f6efe5;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;';
    this.objectiveEl.innerHTML = `
      <div style="border:1px solid rgba(255,226,188,.13);border-radius:10px;background:rgba(12,11,15,.68);box-shadow:0 12px 28px rgba(0,0,0,.28);backdrop-filter:blur(8px);padding:10px 12px;">
        <div data-r="otitle" style="font-size:12px;color:#f0c040;font-weight:900;margin-bottom:5px;">&#47785;&#54364;</div>
        <div data-r="momentum" style="display:none;margin-bottom:8px;border:1px solid rgba(122,176,224,.24);border-radius:8px;background:rgba(122,176,224,.08);padding:7px 8px;"></div>
        <div data-r="waypoint" style="display:none;margin-bottom:8px;border:1px solid rgba(240,192,64,.22);border-radius:8px;background:rgba(240,192,64,.08);padding:7px 8px;"></div>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;font-size:11px;color:#b7a89a;font-weight:900;">
          <span>작전 레이더</span><span>흰 점 = 나</span>
        </div>
        <canvas data-r="radar" width="256" height="136" style="width:100%;height:136px;display:block;border-radius:8px;background:rgba(5,5,9,.42);border:1px solid rgba(255,255,255,.08);margin-bottom:8px;"></canvas>
        <div data-r="progress" style="display:none;margin-bottom:8px;"></div>
        <div data-r="obody" style="font-size:13px;line-height:1.55;color:#e8ddd0;"></div>
      </div>`;
    parent.appendChild(this.objectiveEl);
    this.objectiveTitle = this.objectiveEl.querySelector('[data-r=otitle]')!;
    this.momentumEl = this.objectiveEl.querySelector('[data-r=momentum]')!;
    this.waypointEl = this.objectiveEl.querySelector('[data-r=waypoint]')!;
    this.radarCanvas = this.objectiveEl.querySelector('[data-r=radar]')!;
    this.progressEl = this.objectiveEl.querySelector('[data-r=progress]')!;
    this.objectiveBody = this.objectiveEl.querySelector('[data-r=obody]')!;

    this.tickerEl = document.createElement('div');
    this.tickerEl.style.cssText =
      'width:100%;pointer-events:none;font-size:13px;line-height:1.55;text-align:left;';
    this.leftRailEl.appendChild(this.tickerEl);

    this.highlightEl = document.createElement('div');
    this.highlightEl.style.cssText =
      'position:absolute;top:94px;right:14px;width:260px;opacity:0;transform:translateY(-6px) scale(.98);pointer-events:none;z-index:6;color:#f6efe5;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;transition:opacity .16s ease,transform .16s ease;';
    parent.appendChild(this.highlightEl);

    this.clipCueEl = document.createElement('div');
    this.clipCueEl.dataset.hudRole = 'clip-cues';
    this.clipCueEl.style.cssText =
      'width:100%;pointer-events:none;color:#f6efe5;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;';
    this.leftRailEl.appendChild(this.clipCueEl);

    this.vuEl = document.createElement('div');
    this.vuEl.dataset.hudRole = 'voice-party';
    this.vuEl.style.cssText =
      'position:absolute;bottom:14px;left:14px;width:250px;pointer-events:none;z-index:5;font-size:12px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;';
    parent.appendChild(this.vuEl);

    this.controlsEl = document.createElement('div');
    this.controlsEl.dataset.hudRole = 'controls';
    this.controlsEl.style.cssText =
      'position:absolute;left:50%;bottom:14px;transform:translateX(-50%);pointer-events:none;z-index:5;color:#d8cbbd;font-size:12px;font-weight:700;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;';
    this.controlsEl.innerHTML = `
      <div style="display:flex;gap:6px;align-items:center;background:rgba(10,9,12,.58);border:1px solid rgba(255,255,255,.08);border-radius:999px;padding:7px 11px;box-shadow:0 10px 24px rgba(0,0,0,.24);white-space:nowrap;">
        <span>WASD + &#47785;&#49548;&#47532;</span><span style="color:#806f61;">|</span>
        <span>Space &#50549;&#52964;</span><span style="color:#806f61;">|</span>
        <span>E &#52293; &#45912;&#51648;&#44592;</span>
        <span data-r="controls-extra" style="display:contents;">
          <span style="color:#806f61;">|</span><span>C 클립마크</span>
          <span style="color:#806f61;">|</span><span>H 도움말</span>
          <span style="color:#806f61;">|</span><span>&#96; &#54056;&#45328;</span>
        </span>
      </div>`;
    parent.appendChild(this.controlsEl);
    this.controlsExtraEl = this.controlsEl.querySelector('[data-r=controls-extra]')!;

    this.bannerEl = document.createElement('div');
    this.bannerEl.style.cssText =
      'position:absolute;top:118px;left:50%;transform:translate(-50%,-8px) scale(.98);opacity:0;pointer-events:none;z-index:7;max-width:min(720px,72vw);text-align:center;color:#fff;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;transition:opacity .16s ease,transform .16s ease;';
    parent.appendChild(this.bannerEl);

    this.networkAlertEl = document.createElement('div');
    this.networkAlertEl.style.cssText =
      'position:absolute;left:50%;bottom:58px;transform:translateX(-50%);display:none;pointer-events:none;z-index:6;color:#f6efe5;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;';
    parent.appendChild(this.networkAlertEl);

    this.focusEl = document.createElement('div');
    this.focusEl.style.cssText =
      'position:absolute;inset:0;display:none;place-items:center;pointer-events:none;z-index:9;background:rgba(4,4,8,.42);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;';
    this.focusEl.innerHTML = `
      <div style="max-width:min(520px,82vw);text-align:center;border:1px solid rgba(240,192,64,.45);border-radius:10px;background:rgba(14,12,15,.9);box-shadow:0 22px 70px rgba(0,0,0,.52),0 0 34px rgba(240,192,64,.12);padding:18px 22px;color:#f6efe5;">
        <div style="font-size:22px;font-weight:950;color:#f0c040;">창 포커스가 필요합니다</div>
        <div style="margin-top:6px;font-size:13px;line-height:1.55;color:#d8cbbd;">게임 화면을 클릭하면 WASD와 Space 입력이 다시 작동합니다. 디스코드는 켜두되 이 창을 앞에 두세요.</div>
      </div>`;
    parent.appendChild(this.focusEl);

    this.helpEl = document.createElement('div');
    this.helpEl.style.cssText =
      'position:absolute;inset:0;display:none;place-items:center;pointer-events:none;z-index:8;background:rgba(3,3,7,.34);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;';
    this.helpEl.innerHTML = `
      <div style="width:min(680px,calc(100vw - 44px));border:1px solid rgba(255,226,188,.22);border-radius:12px;background:linear-gradient(180deg,rgba(28,24,26,.94),rgba(9,9,13,.92));box-shadow:0 26px 90px rgba(0,0,0,.58);padding:18px 20px;color:#f6efe5;">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">
          <div>
            <div style="font-size:22px;font-weight:950;color:#f0c040;">빠른 도움말</div>
            <div style="margin-top:3px;font-size:12px;color:#b7a89a;font-weight:800;">H를 다시 누르면 닫힙니다</div>
          </div>
          <div style="font-size:12px;color:#7ab0e0;font-weight:900;border:1px solid rgba(122,176,224,.28);border-radius:999px;padding:5px 9px;background:rgba(122,176,224,.1);">목소리 = 추진력</div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:14px;">
          ${this.helpCard('이동', 'WASD로 방향을 잡고, 허밍/말하기로 추진합니다. 방향만 누르면 거의 움직이지 않습니다.', '#7ab0e0')}
          ${this.helpCard('소음', '크게 말할수록 빠르지만 소음 링도 커집니다. 링이 빨개지면 미스 쉿에게 닿는 중입니다.', '#ff8060')}
          ${this.helpCard('앵커', 'Space를 누르면 몸은 멈춥니다. 단, 말소리는 계속 퍼지니 진짜 은신 버튼은 아닙니다.', '#f0c040')}
          ${this.helpCard('책 미끼', '책을 들고 위험할 때 E로 던지면 미끼 소음을 만들 수 있습니다.', '#d8c05a')}
          ${this.helpCard('지구본', '근처 인원이 동시에 고함을 유지해야 들립니다. 운반 중 말소리가 낮아지면 떨어집니다.', '#5fb85f')}
          ${this.helpCard('복구', '창 포커스를 잃어도 방은 유지됩니다. 다시 클릭하면 입력이 복구됩니다.', '#b7a89a')}
        </div>
      </div>`;
    parent.appendChild(this.helpEl);
  }

  private helpCard(title: string, body: string, color: string): string {
    return `
      <div style="border:1px solid ${color}44;border-radius:9px;background:rgba(10,10,14,.54);padding:10px 11px;min-height:86px;">
        <div style="color:${color};font-size:13px;font-weight:950;">${escapeHtml(title)}</div>
        <div style="margin-top:5px;color:#e8ddd0;font-size:12px;line-height:1.48;">${escapeHtml(body)}</div>
      </div>`;
  }

  updateVu(rows: Array<{ id: string; name: string; color: string; v: number; band: Band; self: boolean }>): void {
    const alive = new Set(rows.map((r) => r.id));
    for (const [id, r] of this.vuRows) {
      if (!alive.has(id)) {
        r.row.remove();
        this.vuRows.delete(id);
      }
    }
    for (const r of rows) {
      let entry = this.vuRows.get(r.id);
      if (!entry) {
        const row = document.createElement('div');
        row.style.cssText =
          'display:flex;align-items:center;gap:7px;margin-top:5px;background:rgba(11,10,14,.68);border:1px solid rgba(255,255,255,.08);border-radius:8px;padding:5px 8px;box-shadow:0 8px 18px rgba(0,0,0,.22);';
        row.innerHTML = `
          <span style="width:10px;height:10px;border-radius:50%;background:${r.color};flex:0 0 auto;box-shadow:0 0 10px ${r.color};"></span>
          <span data-r="name" style="flex:0 0 76px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:${r.color};font-weight:800;"></span>
          <span style="flex:1;height:8px;background:#2a2a33;border-radius:999px;overflow:hidden;display:inline-block;">
            <span data-r="fill" style="display:block;height:100%;width:0%;background:${r.color};"></span>
          </span>
          <span data-r="glyph" style="flex:0 0 28px;text-align:center;color:#f6efe5;"></span>`;
        this.vuEl.appendChild(row);
        entry = {
          row,
          fill: row.querySelector('[data-r=fill]')!,
          glyph: row.querySelector('[data-r=glyph]')!,
          name: row.querySelector('[data-r=name]')!,
        };
        this.vuRows.set(r.id, entry);
      }
      entry.name.textContent = `${r.name}${r.self ? ' ★' : ''}`;
      entry.fill.style.width = `${Math.round(r.v * 100)}%`;
      entry.fill.style.background = r.band === 'shout' ? '#ff5050' : r.color;
      entry.glyph.textContent = r.band === 'shout' ? '\uACE0\uD568' : r.band === 'talk' ? '\uB9D0' : r.band === 'whisper' ? '\uC250' : '';
      entry.row.style.outline = r.band === 'shout' ? '1px solid rgba(255,80,80,.9)' : 'none';
    }
  }

  update(v: number, band: Band, cfg: GameConfig): void {
    this.fill.style.width = `${(v * 100).toFixed(1)}%`;
    this.fill.style.background = `linear-gradient(90deg, ${BAND_COLOR[band]}, ${band === 'shout' ? '#ff9a70' : BAND_COLOR[band]})`;
    this.bandEl.textContent = BAND_LABEL[band];
    this.bandEl.style.color = BAND_COLOR[band];
    const key = `${cfg.band.whisper}|${cfg.band.talk}|${cfg.band.shout}`;
    if (key !== this.tickKey) {
      this.tickKey = key;
      this.ticks.innerHTML = '';
      for (const t of [cfg.band.whisper, cfg.band.talk, cfg.band.shout]) {
        const tick = document.createElement('div');
        tick.style.cssText = `position:absolute;left:${t * 100}%;top:0;bottom:0;width:2px;background:#0b0b0e;opacity:.8;`;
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
    this.timerEl.textContent = `${this.finale ? '\uB9C8\uAC10 ' : ''}${m}:${String(s).padStart(2, '0')}  \uC810\uC218 ${score}`;
    this.timerEl.style.color = this.finale ? '#ff6048' : '#ddd';
    this.timerEl.style.fontWeight = this.finale ? '900' : '700';
  }

  setRage(heat: number | null, mode: LibMode | null, chasingMe: boolean): void {
    if (heat === null) {
      this.rageRoot.style.display = 'none';
      return;
    }
    this.rageRoot.style.display = 'block';
    this.rageFill.style.width = `${Math.round(heat * 100)}%`;
    const face = chasingMe
      ? '\uBC1C\uAC01!'
      : mode === 'CHASE'
        ? '\uCD94\uACA9 \uC911'
        : heat > 0.66
          ? '\uBBF8\uC2A4 \uC250!'
          : heat > 0.33
            ? '\uBBF8\uC2A4 \uC250...'
            : '\uBBF8\uC2A4 \uC250';
    this.rageFace.textContent = face;
    this.rageFace.style.color = chasingMe ? '#ff4040' : mode === 'CHASE' ? '#ff8060' : '#e08090';
  }

  setCombo(count: number, remainSec: number): void {
    if (count < 2) {
      this.comboEl.textContent = '';
      return;
    }
    this.comboEl.textContent = `\uBC18\uB0A9 \uCF64\uBCF4 x${count} (${Math.ceil(remainSec)}\uCD08)`;
  }

  setVoiceCoach(text: string, color = '#7ab0e0'): void {
    this.voiceCoachEl.textContent = text;
    this.voiceCoachEl.style.color = color;
  }

  setOnboardingChecklist(
    guide: { title: string; items: Array<{ label: string; done: boolean; active: boolean }> } | null,
  ): void {
    if (!guide) {
      this.onboardingEl.style.display = 'none';
      this.onboardingEl.innerHTML = '';
      return;
    }
    this.onboardingEl.style.display = 'block';
    this.onboardingEl.innerHTML = `
      <div style="border:1px solid rgba(122,176,224,.22);border-radius:8px;background:rgba(5,8,13,.34);padding:7px 8px;">
        <div style="font-size:10px;color:#7ab0e0;font-weight:950;letter-spacing:0;">${escapeHtml(guide.title)}</div>
        <div style="display:grid;gap:4px;margin-top:5px;">
          ${guide.items
            .map((item) => {
              const color = item.done ? '#5fb85f' : item.active ? '#f0c040' : '#b7a89a';
              const mark = item.done ? '✓' : item.active ? '▶' : '·';
              return `<div style="display:flex;align-items:center;gap:6px;font-size:11px;color:${color};font-weight:${item.active ? 950 : 800};line-height:1.25;">
                <span style="width:14px;text-align:center;">${mark}</span><span>${escapeHtml(item.label)}</span>
              </div>`;
            })
            .join('')}
        </div>
      </div>`;
  }

  setFinale(on: boolean): void {
    this.finale = on;
  }

  setFocusMode(on: boolean): void {
    const changed = this.focusMode !== on;
    this.focusMode = on;
    if (changed) {
      this.objectiveEl.style.width = on ? '258px' : '280px';
      this.radarCanvas.height = on ? 104 : 136;
      this.radarCanvas.style.height = on ? '104px' : '136px';
      this.controlsEl.style.opacity = on ? '.58' : '1';
      this.objectiveBody.style.display = on && !this.objectiveDanger ? 'none' : 'block';
    }
    this.controlsExtraEl.style.display = on || window.innerWidth < 1180 ? 'none' : 'contents';
  }

  setObjective(title: string, lines: string[], danger = false): void {
    this.objectiveDanger = danger;
    this.objectiveTitle.textContent = title;
    this.objectiveBody.innerHTML = lines.map((line) => `<div>${escapeHtml(line)}</div>`).join('');
    this.objectiveBody.style.display = this.focusMode && !danger ? 'none' : 'block';
    this.objectiveEl.style.borderColor = danger ? 'rgba(255,80,80,.35)' : 'transparent';
    this.objectiveEl.style.filter = danger ? 'drop-shadow(0 0 18px rgba(255,70,70,.18))' : 'none';
  }

  setMomentum(
    momentum: { label: string; detail: string; tone: 'safe' | 'warn' | 'danger' | 'hype'; meter: number } | null,
  ): void {
    if (!momentum) {
      this.momentumEl.style.display = 'none';
      this.momentumEl.innerHTML = '';
      return;
    }
    const color =
      momentum.tone === 'danger'
        ? '#ff5050'
        : momentum.tone === 'warn'
          ? '#f0c040'
          : momentum.tone === 'hype'
            ? '#5fb85f'
            : '#7ab0e0';
    const pct = Math.round(Math.max(0, Math.min(1, momentum.meter)) * 100);
    this.momentumEl.style.display = 'block';
    this.momentumEl.style.borderColor = `${color}66`;
    this.momentumEl.style.background = `${color}14`;
    this.momentumEl.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <div>
          <div style="font-size:10px;color:#b7a89a;font-weight:950;letter-spacing:0;">작전 페이스</div>
          <div style="font-size:15px;color:${color};font-weight:950;margin-top:1px;">${escapeHtml(momentum.label)}</div>
        </div>
        <div style="font-size:12px;color:#f6efe5;font-weight:950;font-variant-numeric:tabular-nums;">${pct}%</div>
      </div>
      <div style="height:6px;margin-top:6px;border-radius:999px;background:rgba(255,255,255,.09);overflow:hidden;border:1px solid rgba(255,255,255,.08);">
        <span style="display:block;height:100%;width:${pct}%;background:${color};box-shadow:0 0 12px ${color}66;"></span>
      </div>
      ${
        this.focusMode && momentum.tone !== 'danger'
          ? ''
          : `<div style="font-size:11px;color:#d8cbbd;line-height:1.35;margin-top:5px;">${escapeHtml(momentum.detail)}</div>`
      }`;
  }

  setWaypoint(
    waypoint: { label: string; arrow: string; distance: string; tone: 'safe' | 'warn' | 'danger' } | null,
  ): void {
    if (!waypoint) {
      this.waypointEl.style.display = 'none';
      this.waypointEl.innerHTML = '';
      return;
    }
    const color = waypoint.tone === 'danger' ? '#ff8060' : waypoint.tone === 'warn' ? '#f0c040' : '#7ab0e0';
    this.waypointEl.style.display = 'block';
    this.waypointEl.style.borderColor = `${color}66`;
    this.waypointEl.style.background = `${color}16`;
    this.waypointEl.innerHTML = `
      <div style="font-size:10px;color:#b7a89a;font-weight:950;letter-spacing:0;">다음 목적지</div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:2px;">
        <span style="font-size:18px;color:${color};font-weight:950;">${escapeHtml(waypoint.arrow)} ${escapeHtml(waypoint.label)}</span>
        <span style="font-size:12px;color:#f6efe5;font-weight:900;font-variant-numeric:tabular-nums;">${escapeHtml(waypoint.distance)}</span>
      </div>`;
  }

  setRadar(radar: {
    mapW: number;
    mapH: number;
    exit: { x: number; y: number; w: number; h: number };
    self: { x: number; y: number };
    books: Array<{ x: number; y: number }>;
    globe: { x: number; y: number; active: boolean } | null;
    librarian: { x: number; y: number; danger: boolean } | null;
  } | null): void {
    const ctx = this.radarCanvas.getContext('2d');
    if (!ctx) return;
    const w = this.radarCanvas.width;
    const h = this.radarCanvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(8,8,12,.96)';
    ctx.fillRect(0, 0, w, h);
    if (!radar) {
      ctx.fillStyle = '#8a8a92';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('작전 지도 수신 중', w / 2, h / 2 + 4);
      return;
    }

    const pad = 9;
    const sx = (x: number) => pad + (x / radar.mapW) * (w - pad * 2);
    const sy = (y: number) => pad + (y / radar.mapH) * (h - pad * 2);
    const dot = (x: number, y: number, r: number, color: string) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(sx(x), sy(y), r, 0, Math.PI * 2);
      ctx.fill();
    };

    ctx.strokeStyle = 'rgba(255,255,255,.12)';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);

    ctx.fillStyle = 'rgba(95,184,95,.25)';
    ctx.fillRect(sx(radar.exit.x), sy(radar.exit.y), (radar.exit.w / radar.mapW) * (w - pad * 2), (radar.exit.h / radar.mapH) * (h - pad * 2));
    ctx.strokeStyle = '#5fb85f';
    ctx.strokeRect(sx(radar.exit.x), sy(radar.exit.y), (radar.exit.w / radar.mapW) * (w - pad * 2), (radar.exit.h / radar.mapH) * (h - pad * 2));

    for (const b of radar.books) dot(b.x, b.y, 2.6, '#7ab0e0');
    if (radar.globe?.active) dot(radar.globe.x, radar.globe.y, 4.2, '#f0c040');
    if (radar.librarian) {
      dot(radar.librarian.x, radar.librarian.y, radar.librarian.danger ? 5 : 4, radar.librarian.danger ? '#ff5050' : '#e08090');
    }
    dot(radar.self.x, radar.self.y, 4.6, '#ffffff');

    ctx.fillStyle = '#b7a89a';
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('책', 10, h - 8);
    ctx.fillStyle = '#7ab0e0';
    ctx.fillRect(29, h - 14, 7, 7);
    ctx.fillStyle = '#b7a89a';
    ctx.fillText('출구', 45, h - 8);
    ctx.fillStyle = '#5fb85f';
    ctx.fillRect(75, h - 14, 7, 7);
    ctx.fillStyle = '#b7a89a';
    ctx.fillText('나', 94, h - 8);
    ctx.fillStyle = '#fff';
    ctx.fillRect(111, h - 14, 7, 7);
  }

  setRunProgress(progress: {
    booksBanked: number;
    totalBooks: number;
    globeLabel: string;
    globeProgress: number;
    urgency: number;
  } | null): void {
    if (!progress) {
      this.progressEl.style.display = 'none';
      this.progressEl.innerHTML = '';
      return;
    }
    const bookPct = progress.totalBooks > 0 ? Math.min(100, (progress.booksBanked / progress.totalBooks) * 100) : 0;
    const globePct = Math.min(100, Math.max(0, progress.globeProgress * 100));
    const urgent = progress.urgency > 0.78;
    const bar = (label: string, pct: number, color: string, compact = false) => `
      <div style="margin-top:${compact ? 4 : 5}px;min-width:0;">
        <div style="display:flex;justify-content:space-between;gap:6px;font-size:${compact ? 10 : 11}px;color:#b7a89a;font-weight:800;">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(label)}</span><span>${Math.round(pct)}%</span>
        </div>
        <div style="height:${compact ? 5 : 7}px;margin-top:3px;border-radius:999px;background:rgba(255,255,255,.09);overflow:hidden;border:1px solid rgba(255,255,255,.08);">
          <span style="display:block;height:100%;width:${pct}%;background:${color};box-shadow:0 0 12px ${color}66;"></span>
        </div>
      </div>`;
    this.progressEl.style.display = 'block';
    const heading = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;font-weight:900;color:${urgent ? '#ff8060' : '#d8cbbd'};">
        <span>반출 진행</span>
        <span>${progress.booksBanked}/${progress.totalBooks} 책</span>
      </div>`;
    this.progressEl.innerHTML = this.focusMode
      ? `${heading}<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;">
          ${bar('책 반납', bookPct, '#7ab0e0', true)}
          ${bar(progress.globeLabel, globePct, progress.globeProgress >= 1 ? '#5fb85f' : '#f0c040', true)}
        </div>`
      : `${heading}
          ${bar('책 반납', bookPct, '#7ab0e0')}
          ${bar(progress.globeLabel, globePct, progress.globeProgress >= 1 ? '#5fb85f' : '#f0c040')}`;
  }

  addTicker(text: string, color = '#ddd'): void {
    const line = document.createElement('div');
    line.textContent = text;
    line.style.cssText = `color:${color};text-shadow:0 1px 2px #000;transition:opacity 1.2s,transform .24s;background:rgba(12,11,16,.72);border:1px solid rgba(255,255,255,.08);border-radius:8px;padding:5px 10px;margin-bottom:5px;display:inline-block;box-shadow:0 8px 18px rgba(0,0,0,.22);`;
    this.tickerEl.prepend(line);
    while (this.tickerEl.children.length > 6) this.tickerEl.lastElementChild?.remove();
    requestAnimationFrame(() => (line.style.transform = 'translateX(0)'));
    setTimeout(() => {
      line.style.opacity = '0';
      setTimeout(() => line.remove(), 1300);
    }, 5200);
  }

  showBanner(title: string, subtitle = '', color = '#f0c040', ms = 1800): void {
    if (this.bannerTimer !== null) window.clearTimeout(this.bannerTimer);
    this.bannerEl.innerHTML = `
      <div style="display:inline-block;padding:12px 18px;border-radius:10px;border:1px solid ${color};background:linear-gradient(180deg,rgba(20,16,18,.9),rgba(8,8,12,.82));box-shadow:0 18px 54px rgba(0,0,0,.42),0 0 24px ${color}44;">
        <div style="font-size:22px;font-weight:950;color:${color};text-shadow:0 2px 3px #000;">${escapeHtml(title)}</div>
        ${subtitle ? `<div style="margin-top:4px;font-size:13px;color:#f6efe5;">${escapeHtml(subtitle)}</div>` : ''}
      </div>`;
    this.bannerEl.style.opacity = '1';
    this.bannerEl.style.transform = 'translate(-50%,0) scale(1)';
    this.bannerTimer = window.setTimeout(() => {
      this.bannerEl.style.opacity = '0';
      this.bannerEl.style.transform = 'translate(-50%,-8px) scale(.98)';
      this.bannerTimer = null;
    }, ms);
  }

  showHighlight(title: string, body: string, color = '#f0c040', ms = 2600): void {
    if (this.highlightTimer !== null) window.clearTimeout(this.highlightTimer);
    this.highlightEl.innerHTML = `
      <div style="border:1px solid ${color}88;border-radius:10px;background:linear-gradient(180deg,rgba(22,18,20,.86),rgba(8,8,12,.78));box-shadow:0 16px 42px rgba(0,0,0,.36),0 0 22px ${color}22;backdrop-filter:blur(8px);padding:10px 12px;">
        <div style="font-size:10px;color:#b7a89a;font-weight:950;letter-spacing:0;">하이라이트</div>
        <div style="margin-top:2px;font-size:17px;color:${color};font-weight:950;text-shadow:0 2px 3px #000;">${escapeHtml(title)}</div>
        <div style="margin-top:4px;font-size:12px;line-height:1.45;color:#f6efe5;">${escapeHtml(body)}</div>
      </div>`;
    this.highlightEl.style.opacity = '1';
    this.highlightEl.style.transform = 'translateY(0) scale(1)';
    this.highlightTimer = window.setTimeout(() => {
      this.highlightEl.style.opacity = '0';
      this.highlightEl.style.transform = 'translateY(-6px) scale(.98)';
      this.highlightTimer = null;
    }, ms);
  }

  addClipCue(title: string, detail: string, color = '#f0c040'): void {
    const item = document.createElement('div');
    item.style.cssText = `border:1px solid ${color}66;border-radius:9px;background:rgba(8,8,12,.72);box-shadow:0 12px 28px rgba(0,0,0,.28),0 0 18px ${color}1f;backdrop-filter:blur(8px);padding:8px 10px;margin-bottom:7px;opacity:1;transform:translateY(0);transition:opacity .36s ease,transform .36s ease;`;
    item.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <span style="font-size:10px;color:${color};font-weight:950;letter-spacing:0;">클립 후보</span>
        <span style="font-size:10px;color:#b7a89a;font-weight:900;">방금 전</span>
      </div>
      <div style="font-size:13px;color:#f6efe5;font-weight:950;line-height:1.25;margin-top:3px;">${escapeHtml(title)}</div>
      <div style="font-size:11px;color:#d8cbbd;line-height:1.35;margin-top:3px;">${escapeHtml(detail)}</div>`;
    this.clipCueEl.prepend(item);
    while (this.clipCueEl.children.length > 3) this.clipCueEl.lastElementChild?.remove();
    window.setTimeout(() => {
      item.style.opacity = '0';
      item.style.transform = 'translateY(-6px)';
      window.setTimeout(() => item.remove(), 420);
    }, 7600);
  }

  setStatus(text: string): void {
    this.statusEl.textContent = text;
  }

  setFocusWarning(on: boolean): void {
    this.focusEl.style.display = on ? 'grid' : 'none';
  }

  setHelpOpen(open: boolean): void {
    this.helpEl.style.display = open ? 'grid' : 'none';
  }

  setNetworkAlert(alert: { title: string; body: string; color: string } | null): void {
    if (!alert) {
      this.networkAlertEl.style.display = 'none';
      this.networkAlertEl.innerHTML = '';
      return;
    }
    this.networkAlertEl.style.display = 'block';
    this.networkAlertEl.innerHTML = `
      <div style="min-width:min(480px,76vw);border:1px solid ${alert.color}88;border-radius:10px;background:rgba(10,9,13,.86);box-shadow:0 18px 56px rgba(0,0,0,.42),0 0 22px ${alert.color}22;padding:10px 14px;text-align:center;">
        <div style="font-size:13px;color:${alert.color};font-weight:950;">${escapeHtml(alert.title)}</div>
        <div style="margin-top:3px;font-size:12px;color:#d8cbbd;line-height:1.45;">${escapeHtml(alert.body)}</div>
      </div>`;
  }

  setNetwork(stats: ConnectionStats): void {
    const age = stats.lastSnapshotAgeMs === null ? '--' : `${Math.round(stats.lastSnapshotAgeMs)}ms`;
    const rtt = stats.avgRttMs === null ? '--' : `${Math.round(stats.avgRttMs)}ms`;
    const loss = `${Math.round(stats.recentPingLossPct)}%`;
    if (stats.state === 'connected') {
      const stale =
        (stats.lastSnapshotAgeMs !== null && stats.lastSnapshotAgeMs > 600) ||
        (stats.avgRttMs !== null && stats.avgRttMs > 220) ||
        stats.recentPingLossPct >= 12;
      this.netEl.textContent = stale
        ? `네트워크 주의 · RTT ${rtt} · loss ${loss} · snap ${age} · 버퍼 ${stats.bufferedSnapshots}`
        : `네트워크 정상 · RTT ${rtt} · loss ${loss} · snap ${age} · 버퍼 ${stats.bufferedSnapshots}`;
      this.netEl.style.color = stale ? '#f0c040' : '#7ab0e0';
      return;
    }
    if (stats.state === 'reconnecting') {
      const delay = stats.nextReconnectDelayMs > 0 ? ` · retry ${Math.ceil(stats.nextReconnectDelayMs / 1000)}s` : '';
      this.netEl.textContent = `재접속 중${delay}`;
      this.netEl.style.color = '#f0c040';
      return;
    }
    this.netEl.textContent = '연결 끊김 · 자동 복구 시도';
    this.netEl.style.color = '#ff8060';
  }

  dispose(): void {
    if (this.bannerTimer !== null) {
      window.clearTimeout(this.bannerTimer);
      this.bannerTimer = null;
    }
    this.root.remove();
    this.leftRailEl.remove();
    this.rageRoot.remove();
    this.objectiveEl.remove();
    this.tickerEl.remove();
    this.vuEl.remove();
    this.clipCueEl.remove();
    this.controlsEl.remove();
    this.bannerEl.remove();
    this.networkAlertEl.remove();
    this.focusEl.remove();
    this.helpEl.remove();
    this.vuRows.clear();
  }
}
