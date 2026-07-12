// Debug/tuning panel (` key): every config parameter as slider/toggle, live-synced by the host to
// everyone via the server. Also: latency readout, recalibration, bot controls.
import { cloneConfig, type GameConfig } from '../../../shared/config';
import { CONFIG_BOUNDS, isGameConfigWithinBounds } from '../../../shared/config-validation';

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
        const bounds = CONFIG_BOUNDS[fullPath] ?? { min: 0, max: 1, step: 0.1 };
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
    if (!isGameConfigWithinBounds(next)) {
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
