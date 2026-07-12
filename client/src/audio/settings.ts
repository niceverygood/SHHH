// Persistent audio preferences and same-tab/cross-tab change notifications for the Web Audio mixer.

// Shared with ui/settings.ts so its sliders drive the mixer without either module owning the other.
export const AUDIO_SETTINGS_STORAGE_KEY = 'shhh:settings:v1';
export const AUDIO_SETTINGS_EVENT = 'shhh:settingschange';

export interface AudioSettings {
  master: number;
  music: number;
  sfx: number;
  muted: boolean;
}

export const DEFAULT_AUDIO_SETTINGS: Readonly<AudioSettings> = Object.freeze({
  master: 0.9,
  music: 0.55,
  sfx: 0.85,
  muted: false,
});

type AudioSettingsInput = Partial<AudioSettings> | null | undefined;

function finiteUnit(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function sanitizeAudioSettings(
  input: AudioSettingsInput | unknown,
  fallback: Readonly<AudioSettings> = DEFAULT_AUDIO_SETTINGS,
): AudioSettings {
  const value = isRecord(input) ? input : {};
  return {
    master: finiteUnit(value.master ?? value.masterVolume, fallback.master),
    music: finiteUnit(value.music ?? value.musicVolume, fallback.music),
    sfx: finiteUnit(value.sfx ?? value.sfxVolume, fallback.sfx),
    muted:
      typeof value.muted === 'boolean'
        ? value.muted
        : typeof value.audioMuted === 'boolean'
          ? value.audioMuted
          : fallback.muted,
  };
}

export function parseAudioSettings(
  serialized: string | null,
  fallback: Readonly<AudioSettings> = DEFAULT_AUDIO_SETTINGS,
): AudioSettings {
  if (!serialized) return { ...fallback };
  try {
    return sanitizeAudioSettings(JSON.parse(serialized) as unknown, fallback);
  } catch {
    return { ...fallback };
  }
}

export function readAudioSettings(): AudioSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_AUDIO_SETTINGS };
  try {
    return parseAudioSettings(window.localStorage.getItem(AUDIO_SETTINGS_STORAGE_KEY));
  } catch {
    // Storage can be unavailable in privacy modes; audio still works with defaults.
    return { ...DEFAULT_AUDIO_SETTINGS };
  }
}

export function writeAudioSettings(patch: Partial<AudioSettings>): AudioSettings {
  const next = sanitizeAudioSettings(patch, readAudioSettings());
  if (typeof window === 'undefined') return next;
  let stored: Record<string, unknown> = {};
  try {
    const raw = window.localStorage.getItem(AUDIO_SETTINGS_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (isRecord(parsed)) stored = parsed;
  } catch {
    // Invalid/blocked storage falls back to a complete event payload below.
  }
  const payload: Record<string, unknown> = {
    screenShake: true,
    reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
    hudScale: 1,
    ...stored,
    masterVolume: next.master,
    musicVolume: next.music,
    sfxVolume: next.sfx,
    audioMuted: next.muted,
  };
  try {
    window.localStorage.setItem(AUDIO_SETTINGS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // A same-tab event still lets the live mixer update when persistence is blocked.
  }
  window.dispatchEvent(new CustomEvent(AUDIO_SETTINGS_EVENT, { detail: payload }));
  return next;
}

export function subscribeAudioSettings(listener: (settings: AudioSettings) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const onCustom = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    listener(sanitizeAudioSettings(detail, readAudioSettings()));
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === AUDIO_SETTINGS_STORAGE_KEY) listener(parseAudioSettings(event.newValue));
  };

  window.addEventListener(AUDIO_SETTINGS_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(AUDIO_SETTINGS_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}
