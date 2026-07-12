// Pure tests for durable audio-setting parsing, clamping, and partial updates.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AUDIO_SETTINGS,
  parseAudioSettings,
  sanitizeAudioSettings,
} from '../client/src/audio/settings';

describe('audio settings', () => {
  it('uses commercial mix defaults for absent or invalid storage', () => {
    expect(parseAudioSettings(null)).toEqual(DEFAULT_AUDIO_SETTINGS);
    expect(parseAudioSettings('{bad json')).toEqual(DEFAULT_AUDIO_SETTINGS);
  });

  it('clamps finite bus values and preserves valid mute state', () => {
    expect(sanitizeAudioSettings({ master: 3, music: -2, sfx: 0.45, muted: true })).toEqual({
      master: 1,
      music: 0,
      sfx: 0.45,
      muted: true,
    });
  });

  it('merges partial settings into the supplied live mix', () => {
    expect(
      sanitizeAudioSettings(
        { music: 0.6, master: Number.NaN },
        { master: 0.4, music: 0.2, sfx: 0.7, muted: true },
      ),
    ).toEqual({ master: 0.4, music: 0.6, sfx: 0.7, muted: true });
  });

  it('reads the presentation settings field names used by the settings dialog', () => {
    expect(
      parseAudioSettings(
        JSON.stringify({ masterVolume: 0.65, musicVolume: 0.2, sfxVolume: 0.95, screenShake: false }),
      ),
    ).toEqual({ master: 0.65, music: 0.2, sfx: 0.95, muted: false });
  });
});
