// Debug/tuning panel (` key): live config sliders, host-only sync controls, bot tools, recalibration.
import type { GameConfig } from '../../../shared/config';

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

export class DebugPanel {
  private el: HTMLDivElement;
  private visible = false;
  private inputs: Array<{ leaf: Leaf; input: HTMLInputElement; label: HTMLElement; value: HTMLElement }> = [];
  private latencyEl: HTMLElement;
  onChange: ((cfg: GameConfig) => void) | null = null;
  onRecalibrate: (() => void) | null = null;
  onBotsShout: ((on: boolean) => void) | null = null;
  onAddBot: (() => void) | null = null;
  onCopyDiagnostics: (() => Promise<string>) | null = null;
  onAudioVolume: ((volume: number) => void) | null = null;
  getAudioVolume: (() => number) | null = null;
  private onKeyDown = (e: KeyboardEvent) => {
    if (e.code === 'Backquote') {
      e.preventDefault();
      this.toggle();
    }
  };

  constructor(
    root: HTMLElement,
    private getCfg: () => GameConfig,
    private isHost: () => boolean,
    private canRecalibrate: boolean,
  ) {
    this.el = document.createElement('div');
    this.el.style.cssText =
      'position:absolute;top:12px;right:12px;bottom:12px;width:380px;box-sizing:border-box;display:none;z-index:30;' +
      'padding:14px;overflow:auto;color:#f6efe5;background:linear-gradient(180deg,rgba(28,24,26,.96),rgba(11,11,15,.96));' +
      'border:1px solid rgba(255,226,188,.16);border-radius:12px;box-shadow:0 28px 90px rgba(0,0,0,.5);backdrop-filter:blur(12px);' +
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;font-size:12px;line-height:1.45;';
    root.appendChild(this.el);
    this.build();
    this.latencyEl = this.el.querySelector('[data-r=latency]')!;
    window.addEventListener('keydown', this.onKeyDown);
  }

  private build(): void {
    const cfg = this.getCfg();
    const host = this.isHost();
    this.el.innerHTML = `
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:10px;">
        <div>
          <div style="font-size:18px;font-weight:900;">튜닝 패널</div>
          <div style="color:#b7a89a;margin-top:2px;">실험값을 즉시 바꿔 플레이 감각을 확인합니다.</div>
        </div>
        <div style="padding:5px 8px;border-radius:999px;background:${host ? 'rgba(95,184,95,.16)' : 'rgba(224,160,60,.14)'};color:${host ? '#7fe08b' : '#e0a03c'};font-weight:900;">
          ${host ? '호스트' : '읽기 전용'}
        </div>
      </div>
      <div data-r="latency" style="color:#7ab0e0;margin-bottom:10px;padding:7px 9px;background:rgba(10,10,14,.5);border:1px solid rgba(255,255,255,.08);border-radius:8px;"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
        ${this.canRecalibrate ? '<button data-b="recal" class="panel-btn">마이크 재캘리브레이션</button>' : ''}
        <button data-b="addbot" class="panel-btn" ${host ? '' : 'disabled'}>봇 추가</button>
        <button data-b="diag" class="panel-btn">진단 복사</button>
        <label style="display:flex;align-items:center;gap:6px;padding:8px 10px;border-radius:8px;background:rgba(255,255,255,.06);cursor:pointer;">
          <input data-b="botshout" type="checkbox" ${host ? '' : 'disabled'}/> 봇 전원 고함
        </label>
      </div>
      <div style="margin:-2px 0 12px;padding:9px 10px;border:1px solid rgba(255,255,255,.08);border-radius:8px;background:rgba(10,10,14,.42);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;color:#d9cdbf;font-weight:900;margin-bottom:6px;">
          <span>게임 오디오</span>
          <span data-r="audioValue" style="color:#b7a89a;font-variant-numeric:tabular-nums;">100%</span>
        </div>
        <input data-b="audio" type="range" min="0" max="100" step="5" value="100" style="width:100%;accent-color:#7ab0e0;"/>
        <div style="margin-top:4px;color:#8f8379;font-size:11px;">SFX와 긴장 앰비언스만 조절합니다. 마이크 입력에는 영향을 주지 않습니다.</div>
      </div>
      <div data-r="diag" style="min-height:16px;margin:-4px 0 10px;color:#5fb85f;font-size:12px;white-space:pre-wrap;word-break:break-word;"></div>
      <style>
        .panel-btn {
          border:1px solid rgba(255,255,255,.13);
          border-radius:8px;
          padding:8px 10px;
          background:linear-gradient(180deg,rgba(74,70,78,.95),rgba(36,34,42,.95));
          color:#f6efe5;
          font-weight:800;
          cursor:pointer;
        }
        .panel-btn:disabled { opacity:.45; cursor:not-allowed; }
        .panel-row {
          display:grid;
          grid-template-columns: 126px 1fr 52px;
          align-items:center;
          gap:8px;
          padding:5px 0;
          border-bottom:1px solid rgba(255,255,255,.045);
        }
        .panel-row input[type="range"] { width:100%; accent-color:#f0c040; }
        .panel-row input[type="checkbox"] { accent-color:#f0c040; }
      </style>
      <div data-r="params"></div>`;

    const params = this.el.querySelector('[data-r=params]')!;
    this.inputs = [];
    let lastGroup = '';
    for (const leaf of collectLeaves(cfg as unknown as Record<string, unknown>)) {
      const group = leaf.path.join('.');
      if (group !== lastGroup) {
        lastGroup = group;
        const h = document.createElement('div');
        h.style.cssText =
          'position:sticky;top:-14px;margin:12px -2px 4px;padding:7px 4px 5px;color:#f0c040;font-weight:900;background:linear-gradient(180deg,rgba(28,24,26,.98),rgba(28,24,26,.88));';
        h.textContent = group || 'root';
        params.appendChild(h);
      }
      const row = document.createElement('div');
      row.className = 'panel-row';
      const label = document.createElement('span');
      label.style.cssText = 'color:#d9cdbf;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      label.title = [...leaf.path, leaf.key].join('.');
      label.textContent = leaf.key;
      const value = document.createElement('span');
      value.style.cssText = 'font-variant-numeric:tabular-nums;color:#b7a89a;text-align:right;';
      const input = document.createElement('input');
      input.disabled = !this.isHost();
      if (typeof leaf.value === 'boolean') {
        input.type = 'checkbox';
        input.checked = leaf.value;
        value.textContent = leaf.value ? 'ON' : 'OFF';
        input.addEventListener('change', () => this.apply(leaf, input.checked, value));
      } else {
        input.type = 'range';
        const mag = Math.abs(leaf.value) || 1;
        input.min = '0';
        input.max = String(leaf.value <= 1 ? 1 : Math.ceil(mag * 4));
        input.step = String(leaf.value <= 1 ? 0.01 : mag >= 50 ? 5 : 0.1);
        input.value = String(leaf.value);
        value.textContent = this.formatValue(leaf.value);
        input.addEventListener('input', () => this.apply(leaf, Number(input.value), value));
      }
      row.appendChild(label);
      row.appendChild(input);
      row.appendChild(value);
      params.appendChild(row);
      this.inputs.push({ leaf, input, label, value });
    }

    this.el.querySelector('[data-b=recal]')?.addEventListener('click', () => this.onRecalibrate?.());
    this.el.querySelector('[data-b=addbot]')?.addEventListener('click', () => this.onAddBot?.());
    this.el.querySelector('[data-b=diag]')?.addEventListener('click', () => void this.copyDiagnostics());
    this.el.querySelector('[data-b=botshout]')?.addEventListener('change', (e) =>
      this.onBotsShout?.((e.target as HTMLInputElement).checked),
    );
    this.el.querySelector('[data-b=audio]')?.addEventListener('input', (e) => {
      const volume = Number((e.target as HTMLInputElement).value) / 100;
      this.setAudioValue(volume);
      this.onAudioVolume?.(volume);
    });
    this.setAudioValue(this.getAudioVolume?.() ?? 1);
  }

  private async copyDiagnostics(): Promise<void> {
    const output = this.el.querySelector('[data-r=diag]') as HTMLElement | null;
    try {
      const text = this.onCopyDiagnostics ? await this.onCopyDiagnostics() : 'SHHH 진단 콜백이 연결되지 않았습니다.';
      await navigator.clipboard.writeText(text);
      if (output) {
        output.textContent = '진단 정보가 복사되었습니다.';
        output.style.color = '#5fb85f';
      }
    } catch (error) {
      if (output) {
        output.textContent = `진단 복사 실패: ${String(error)}`;
        output.style.color = '#f0c040';
      }
    }
  }

  private apply(leaf: Leaf, value: number | boolean, valueEl: HTMLElement): void {
    const cfg = this.getCfg();
    setAt(cfg, leaf.path, leaf.key, value);
    valueEl.textContent = typeof value === 'boolean' ? (value ? 'ON' : 'OFF') : this.formatValue(value);
    this.onChange?.(cfg);
  }

  refresh(): void {
    const cfg = this.getCfg();
    for (const { leaf, input, value } of this.inputs) {
      const v = getAt(cfg, leaf.path, leaf.key);
      if (typeof v === 'boolean') {
        input.checked = v;
        value.textContent = v ? 'ON' : 'OFF';
      } else if (document.activeElement !== input) {
        input.value = String(v);
        value.textContent = this.formatValue(v);
      }
    }
    this.setAudioValue(this.getAudioVolume?.() ?? 1);
  }

  private setAudioValue(volume: number): void {
    const v = Math.max(0, Math.min(1, volume));
    const input = this.el.querySelector('[data-b=audio]') as HTMLInputElement | null;
    const label = this.el.querySelector('[data-r=audioValue]') as HTMLElement | null;
    if (input && document.activeElement !== input) input.value = String(Math.round(v * 100));
    if (label) label.textContent = `${Math.round(v * 100)}%`;
  }

  setLatencyText(text: string): void {
    this.latencyEl.textContent = text || 'latency: --';
  }

  toggle(): void {
    this.visible = !this.visible;
    this.el.style.display = this.visible ? 'block' : 'none';
    if (this.visible) this.refresh();
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.el.remove();
  }

  private formatValue(v: number): string {
    return Math.abs(v) >= 100 ? String(Math.round(v)) : String(Math.round(v * 100) / 100);
  }
}
