// Persistent local presentation settings and an accessible settings dialog shared by every client screen.

export const GAME_SETTINGS_STORAGE_KEY = 'shhh:settings:v1';
export const GAME_SETTINGS_EVENT = 'shhh:settingschange';

export interface GameSettings {
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  screenShake: boolean;
  reducedMotion: boolean;
  hudScale: number;
}

const DEFAULT_SETTINGS: GameSettings = {
  masterVolume: 0.9,
  musicVolume: 0.55,
  sfxVolume: 0.85,
  screenShake: true,
  reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  hudScale: 1,
};

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function sanitize(value: unknown): GameSettings {
  const candidate = value && typeof value === 'object' ? (value as Partial<GameSettings>) : {};
  return {
    masterVolume: clamp(candidate.masterVolume, DEFAULT_SETTINGS.masterVolume, 0, 1),
    musicVolume: clamp(candidate.musicVolume, DEFAULT_SETTINGS.musicVolume, 0, 1),
    sfxVolume: clamp(candidate.sfxVolume, DEFAULT_SETTINGS.sfxVolume, 0, 1),
    screenShake:
      typeof candidate.screenShake === 'boolean' ? candidate.screenShake : DEFAULT_SETTINGS.screenShake,
    reducedMotion:
      typeof candidate.reducedMotion === 'boolean' ? candidate.reducedMotion : DEFAULT_SETTINGS.reducedMotion,
    hudScale: clamp(candidate.hudScale, DEFAULT_SETTINGS.hudScale, 0.8, 1.2),
  };
}

function loadSettings(): GameSettings {
  try {
    const stored = localStorage.getItem(GAME_SETTINGS_STORAGE_KEY);
    return stored ? sanitize(JSON.parse(stored)) : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

let currentSettings = loadSettings();

function applyPresentationSettings(settings: GameSettings): void {
  const root = document.documentElement;
  root.style.setProperty('--hud-scale', settings.hudScale.toFixed(2));
  root.dataset.reducedMotion = settings.reducedMotion ? 'on' : 'off';
  root.dataset.screenShake = settings.screenShake && !settings.reducedMotion ? 'on' : 'off';
}

function persistAndBroadcast(settings: GameSettings): void {
  currentSettings = sanitize(settings);
  applyPresentationSettings(currentSettings);
  try {
    localStorage.setItem(GAME_SETTINGS_STORAGE_KEY, JSON.stringify(currentSettings));
  } catch {
    // Private browsing or a full storage quota should not prevent the game from running.
  }
  window.dispatchEvent(
    new CustomEvent<GameSettings>(GAME_SETTINGS_EVENT, { detail: { ...currentSettings } }),
  );
}

/** GameScene/audio/render code can read this at construction time. */
export function readGameSettings(): Readonly<GameSettings> {
  return { ...currentSettings };
}

/** GameScene/audio/render code can subscribe without knowing the localStorage representation. */
export function subscribeGameSettings(listener: (settings: Readonly<GameSettings>) => void): () => void {
  const handler = (event: Event) => {
    currentSettings = sanitize((event as CustomEvent<GameSettings>).detail);
    applyPresentationSettings(currentSettings);
    listener({ ...currentSettings });
  };
  window.addEventListener(GAME_SETTINGS_EVENT, handler);
  return () => window.removeEventListener(GAME_SETTINGS_EVENT, handler);
}

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export class SettingsDialog {
  private readonly dialog: HTMLDialogElement;
  private readonly inputs = new Map<keyof GameSettings, HTMLInputElement>();
  private readonly outputs = new Map<keyof GameSettings, HTMLOutputElement>();

  constructor(parent: HTMLElement = document.body) {
    this.dialog = document.createElement('dialog');
    this.dialog.className = 'product-dialog settings-dialog';
    this.dialog.setAttribute('aria-labelledby', 'settings-title');
    this.dialog.innerHTML = `
      <div class="modal-card modal-card--settings">
        <header class="modal-header">
          <div>
            <p class="eyebrow">내 기기 설정</p>
            <h2 class="modal-title" id="settings-title">설정</h2>
          </div>
          <button class="modal-close" type="button" data-action="close" aria-label="설정 닫기">×</button>
        </header>

        <section class="settings-section" aria-labelledby="settings-audio-title">
          <div class="settings-section-heading">
            <h3 id="settings-audio-title">오디오</h3>
            <span>이 기기에만 적용</span>
          </div>
          ${this.sliderRow('masterVolume', '전체 음량', '모든 게임 사운드의 최대 음량', 0, 1, 0.05)}
          ${this.sliderRow('musicVolume', '음악', '배경 음악 음량', 0, 1, 0.05)}
          ${this.sliderRow('sfxVolume', '효과음', '미스 쉿, 충돌, 체포 효과음', 0, 1, 0.05)}
        </section>

        <section class="settings-section" aria-labelledby="settings-video-title">
          <div class="settings-section-heading">
            <h3 id="settings-video-title">화면과 움직임</h3>
            <span>언제든 즉시 변경 가능</span>
          </div>
          ${this.toggleRow('screenShake', '화면 흔들림', '충돌과 체포 순간의 카메라 반응')}
          ${this.toggleRow('reducedMotion', '움직임 줄이기', '화면 흔들림과 장식 전환 효과 최소화')}
          ${this.sliderRow('hudScale', 'HUD 크기', '목소리 미터와 게임 정보 크기', 0.8, 1.2, 0.05)}
        </section>

        <footer class="modal-actions modal-actions--split">
          <button class="ui-button ui-button--secondary" type="button" data-action="reset">기본값 복원</button>
          <button class="ui-button" type="button" data-action="close">완료</button>
        </footer>
      </div>`;
    parent.appendChild(this.dialog);

    this.dialog.querySelectorAll<HTMLInputElement>('[data-setting]').forEach((input) => {
      const key = input.dataset.setting as keyof GameSettings;
      this.inputs.set(key, input);
      const output = this.dialog.querySelector<HTMLOutputElement>(`[data-output="${key}"]`);
      if (output) this.outputs.set(key, output);
      input.addEventListener('input', () => this.applyFromForm());
      input.addEventListener('change', () => this.applyFromForm());
    });
    this.dialog.querySelectorAll<HTMLButtonElement>('[data-action="close"]').forEach((button) => {
      button.addEventListener('click', () => this.close());
    });
    this.dialog.querySelector<HTMLButtonElement>('[data-action="reset"]')?.addEventListener('click', () => {
      persistAndBroadcast({ ...DEFAULT_SETTINGS });
      this.syncForm();
    });
    this.dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.close();
    });
  }

  open(): void {
    if (this.dialog.open) return;
    this.syncForm();
    this.dialog.showModal();
    this.dialog.querySelector<HTMLInputElement>('[data-setting="masterVolume"]')?.focus();
  }

  close(): void {
    if (this.dialog.open) this.dialog.close();
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  private sliderRow(
    key: keyof GameSettings,
    label: string,
    description: string,
    min: number,
    max: number,
    step: number,
  ): string {
    return `<label class="setting-row setting-row--slider">
      <span class="setting-copy"><strong>${label}</strong><small>${description}</small></span>
      <span class="setting-control">
        <input type="range" min="${min}" max="${max}" step="${step}" data-setting="${key}"
          aria-label="${label}" />
        <output data-output="${key}"></output>
      </span>
    </label>`;
  }

  private toggleRow(key: keyof GameSettings, label: string, description: string): string {
    return `<label class="setting-row">
      <span class="setting-copy"><strong>${label}</strong><small>${description}</small></span>
      <span class="toggle-control">
        <input type="checkbox" data-setting="${key}" />
        <span class="toggle-track" aria-hidden="true"><span></span></span>
      </span>
    </label>`;
  }

  private syncForm(): void {
    const settings = readGameSettings();
    for (const [key, input] of this.inputs) {
      const value = settings[key];
      if (input.type === 'checkbox') input.checked = Boolean(value);
      else input.value = String(value);
      const output = this.outputs.get(key);
      if (output && typeof value === 'number') output.textContent = percent(value);
    }
  }

  private applyFromForm(): void {
    const previous = readGameSettings();
    const next: GameSettings = { ...previous };
    for (const [key, input] of this.inputs) {
      const value: number | boolean = input.type === 'checkbox' ? input.checked : Number(input.value);
      (next as unknown as Record<keyof GameSettings, number | boolean>)[key] = value;
    }
    persistAndBroadcast(next);
    this.syncForm();
  }
}

applyPresentationSettings(currentSettings);

window.addEventListener('storage', (event) => {
  if (event.key !== GAME_SETTINGS_STORAGE_KEY) return;
  try {
    currentSettings = event.newValue ? sanitize(JSON.parse(event.newValue)) : { ...DEFAULT_SETTINGS };
  } catch {
    currentSettings = { ...DEFAULT_SETTINGS };
  }
  applyPresentationSettings(currentSettings);
  window.dispatchEvent(new CustomEvent<GameSettings>(GAME_SETTINGS_EVENT, { detail: { ...currentSettings } }));
});
