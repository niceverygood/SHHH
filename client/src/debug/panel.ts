// Debug/tuning panel (` key): every config parameter as slider/toggle, live-synced by the host to
// everyone via the server. Also: latency readout, recalibration, bot controls.
import { cloneConfig, type GameConfig } from '../../../shared/config';

type Leaf = { path: string[]; key: string; value: number | boolean };

function collectLeaves(obj: Record<string, unknown>, path: string[] = []): Leaf[] {
  const out: Leaf[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number' || typeof v === 'boolean') out.push({ path, key: k, value: v });
    else if (v && typeof v === 'object') out.push(...collectLeaves(v as Record<string, unknown>, [...path, k]));
  }
  return out;
}

function getAt(cfg: GameConfig, path: string[], key: string): number | boolean {
  let o: unknown = cfg;
  for (const p of path) o = (o as Record<string, unknown>)[p];
  return (o as Record<string, number | boolean>)[key];
}

function setAt(cfg: GameConfig, path: string[], key: string, value: number | boolean): void {
  let o: unknown = cfg;
  for (const p of path) o = (o as Record<string, unknown>)[p];
  (o as Record<string, number | boolean>)[key] = value;
}

interface NumericBounds {
  min: number;
  max: number;
  step: number;
}

const BOUNDS: Record<string, NumericBounds> = {
  'mic.attackTauMs': { min: 5, max: 1000, step: 5 },
  'mic.releaseTauMs': { min: 5, max: 1500, step: 5 },
  'band.whisper': { min: 0, max: 1, step: 0.01 },
  'band.talk': { min: 0, max: 1, step: 0.01 },
  'band.shout': { min: 0, max: 1, step: 0.01 },
  'move.deadzone': { min: 0, max: 0.95, step: 0.01 },
  'move.gamma': { min: 0.1, max: 4, step: 0.05 },
  'move.maxSpeed': { min: 0, max: 800, step: 5 },
  'move.dashImpulse': { min: 0, max: 1200, step: 10 },
  'move.dashDecaySec': { min: 0.05, max: 3, step: 0.05 },
  'move.dashCooldownSec': { min: 0, max: 6, step: 0.05 },
  'move.silentWalkSpeed': { min: 0, max: 200, step: 5 },
  'noise.rangeWhisper': { min: 0, max: 2000, step: 10 },
  'noise.rangeTalk': { min: 0, max: 2000, step: 10 },
  'noise.rangeShout': { min: 0, max: 2400, step: 10 },
  'librarian.patrolSpeed': { min: 0, max: 500, step: 5 },
  'librarian.investigateSpeed': { min: 0, max: 700, step: 5 },
  'librarian.lingerSec': { min: 0, max: 20, step: 0.1 },
  'librarian.forgetSec': { min: 0, max: 30, step: 0.1 },
  'librarian.arrestRadius': { min: 1, max: 120, step: 1 },
  'librarian.soundMemorySec': { min: 0.1, max: 10, step: 0.1 },
  'arrest.graceSec': { min: 0, max: 20, step: 0.1 },
  'arrest.sequenceSec': { min: 0.1, max: 6, step: 0.1 },
  'lift.players': { min: 1, max: 4, step: 1 },
  'lift.radius': { min: 10, max: 500, step: 5 },
  'lift.holdSec': { min: 0.1, max: 5, step: 0.05 },
  'lift.carrySpeedFactor': { min: 0, max: 1, step: 0.05 },
  'lift.dropBelowTalkSec': { min: 0, max: 5, step: 0.05 },
  'lift.dropCrashLoudness': { min: 0, max: 1, step: 0.05 },
  'parrot.bufferSec': { min: 1, max: 10, step: 0.5 },
  'parrot.delaySec': { min: 0, max: 30, step: 0.5 },
  'parrot.triggerRadius': { min: 10, max: 500, step: 5 },
  'spike.windowSec': { min: 0.1, max: 10, step: 0.1 },
  'spike.threshold': { min: 0, max: 1, step: 0.05 },
  'spike.refractorySec': { min: 0, max: 30, step: 0.5 },
  'spike.minPlayersCap': { min: 1, max: 4, step: 1 },
  'run.timerSec': { min: 10, max: 1200, step: 10 },
  'run.lightBookScore': { min: 0, max: 2000, step: 50 },
  'run.globeScore': { min: 0, max: 3000, step: 50 },
  'net.sendHz': { min: 1, max: 60, step: 1 },
  'net.interpBufferMs': { min: 0, max: 500, step: 10 },
  'world.playerRadius': { min: 5, max: 50, step: 1 },
  'world.mapW': { min: 500, max: 5000, step: 100 },
  'world.mapH': { min: 500, max: 5000, step: 100 },
  'world.pickupRadius': { min: 5, max: 100, step: 1 },
};

function valuesAreSafe(cfg: GameConfig): boolean {
  if (cfg.mic.attackTauMs <= 0 || cfg.mic.releaseTauMs <= 0) return false;
  if (!(cfg.band.whisper < cfg.band.talk && cfg.band.talk < cfg.band.shout)) return false;
  if (cfg.move.deadzone >= 1 || cfg.move.gamma <= 0 || cfg.move.dashDecaySec <= 0) return false;
  if (!(cfg.noise.rangeWhisper <= cfg.noise.rangeTalk && cfg.noise.rangeTalk <= cfg.noise.rangeShout)) return false;
  if (!Number.isInteger(cfg.lift.players) || cfg.lift.players < 1 || cfg.lift.players > 4 || cfg.lift.holdSec <= 0) return false;
  if (cfg.lift.dropCrashLoudness > 1 || cfg.parrot.bufferSec <= 0) return false;
  if (cfg.spike.windowSec <= 0 || cfg.spike.threshold > 1) return false;
  if (!Number.isInteger(cfg.spike.minPlayersCap) || cfg.spike.minPlayersCap < 1 || cfg.spike.minPlayersCap > 4) return false;
  if (cfg.net.sendHz <= 0 || cfg.net.sendHz > 60 || cfg.run.timerSec <= 0) return false;
  return true;
}

export class DebugPanel {
  private el: HTMLDivElement;
  private visible = false;
  private inputs: Array<{ leaf: Leaf; input: HTMLInputElement; label: HTMLElement }> = [];
  private latencyEl: HTMLElement;
  private errorEl!: HTMLElement;
  onChange: ((cfg: GameConfig) => void) | null = null; // host: send to server
  onRecalibrate: (() => void) | null = null;
  onBotsShout: ((on: boolean) => void) | null = null;
  onAddBot: (() => void) | null = null;

  constructor(
    root: HTMLElement,
    private getCfg: () => GameConfig,
    private isHost: () => boolean,
    private canRecalibrate: boolean,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'debug-panel';
    this.el.style.display = 'none';
    root.appendChild(this.el);
    this.build();
    this.latencyEl = this.el.querySelector('[data-r=latency]')!;
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Backquote') {
        e.preventDefault();
        this.toggle();
      }
    });
  }

  private build(): void {
    const cfg = this.getCfg();
    const host = this.isHost();
    this.el.innerHTML = `
      <h3 style="margin:0 0 6px;">튜닝 패널 (\`)</h3>
      <div style="color:${host ? '#5fb85f' : '#e0a03c'};margin-bottom:8px;">
        ${host ? '호스트: 변경 즉시 전원+서버 반영' : '읽기 전용 (호스트만 수정 가능)'}
      </div>
      <div data-r="latency" style="color:#7ab0e0;margin-bottom:8px;"></div>
      <div data-r="error" class="debug-error" role="status"></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
        ${this.canRecalibrate ? '<button data-b="recal" style="cursor:pointer;">🎤 재캘리브레이션</button>' : ''}
        <button data-b="addbot" style="cursor:pointer;" ${host ? '' : 'disabled'}>봇 추가</button>
        <label style="cursor:pointer;"><input data-b="botshout" type="checkbox" ${host ? '' : 'disabled'}/> 봇 전원 shout</label>
      </div>
      <div data-r="params"></div>`;

    this.errorEl = this.el.querySelector('[data-r=error]')!;

    const params = this.el.querySelector('[data-r=params]')!;
    this.inputs = [];
    let lastGroup = '';
    for (const leaf of collectLeaves(cfg as unknown as Record<string, unknown>)) {
      const group = leaf.path.join('.');
      if (group !== lastGroup) {
        lastGroup = group;
        const h = document.createElement('div');
        h.style.cssText = 'margin:10px 0 2px;color:#f0c040;font-weight:bold;';
        h.textContent = group;
        params.appendChild(h);
      }
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:6px;';
      const label = document.createElement('span');
      label.style.cssText = 'flex:0 0 150px;color:#bbb;';
      const input = document.createElement('input');
      const fullPath = [...leaf.path, leaf.key].join('.');
      input.dataset.path = fullPath;
      input.disabled = !this.isHost();
      if (typeof leaf.value === 'boolean') {
        input.type = 'checkbox';
        input.checked = leaf.value;
        label.textContent = leaf.key;
        input.addEventListener('change', () => this.apply(leaf, input.checked, label));
      } else {
        input.type = 'range';
        input.style.flex = '1';
        const bounds = BOUNDS[fullPath] ?? { min: 0, max: Math.max(1, Math.ceil(Math.abs(leaf.value) * 4)), step: 0.1 };
        input.min = String(bounds.min);
        input.max = String(bounds.max);
        input.step = String(bounds.step);
        input.value = String(leaf.value);
        label.textContent = `${leaf.key} = ${leaf.value}`;
        input.addEventListener('input', () => this.apply(leaf, Number(input.value), label, input));
      }
      row.appendChild(label);
      row.appendChild(input);
      params.appendChild(row);
      this.inputs.push({ leaf, input, label });
    }

    this.el.querySelector('[data-b=recal]')?.addEventListener('click', () => this.onRecalibrate?.());
    this.el.querySelector('[data-b=addbot]')?.addEventListener('click', () => this.onAddBot?.());
    this.el.querySelector('[data-b=botshout]')?.addEventListener('change', (e) =>
      this.onBotsShout?.((e.target as HTMLInputElement).checked),
    );
  }

  private apply(leaf: Leaf, value: number | boolean, label: HTMLElement, input?: HTMLInputElement): void {
    const current = this.getCfg();
    const next = cloneConfig(current);
    setAt(next, leaf.path, leaf.key, value);
    if (!valuesAreSafe(next)) {
      const oldValue = getAt(current, leaf.path, leaf.key);
      if (input) input.value = String(oldValue);
      label.textContent = typeof oldValue === 'number' ? `${leaf.key} = ${oldValue}` : leaf.key;
      this.errorEl.textContent = '서로 의존하는 값의 순서를 확인하세요. 변경을 적용하지 않았습니다.';
      return;
    }
    this.errorEl.textContent = '';
    if (typeof value === 'number') label.textContent = `${leaf.key} = ${value}`;
    this.onChange?.(next);
  }

  // Reflect config changes that arrived from the network.
  refresh(): void {
    const cfg = this.getCfg();
    this.errorEl.textContent = '';
    for (const { leaf, input, label } of this.inputs) {
      const v = getAt(cfg, leaf.path, leaf.key);
      if (typeof v === 'boolean') input.checked = v;
      else if (document.activeElement !== input) {
        input.value = String(v);
        label.textContent = `${leaf.key} = ${v}`;
      }
    }
  }

  setLatencyText(text: string): void {
    this.latencyEl.textContent = text;
  }

  toggle(): void {
    this.visible = !this.visible;
    this.el.style.display = this.visible ? 'block' : 'none';
  }
}
