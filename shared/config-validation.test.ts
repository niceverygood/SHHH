// Unit tests for the server/client shared live-tuning safety envelope.
import { describe, expect, it } from 'vitest';
import { cloneConfig, defaultConfig } from './config';
import { isGameConfigWithinBounds } from './config-validation';

describe('game config validation', () => {
  it('accepts the authored defaults', () => {
    expect(isGameConfigWithinBounds(defaultConfig)).toBe(true);
  });

  it('rejects memory and render exhaustion values', () => {
    const hugeBuffer = cloneConfig(defaultConfig);
    hugeBuffer.parrot.bufferSec = 1_000_000;
    expect(isGameConfigWithinBounds(hugeBuffer)).toBe(false);

    const hugeRadius = cloneConfig(defaultConfig);
    hugeRadius.world.playerRadius = 1_000_000;
    expect(isGameConfigWithinBounds(hugeRadius)).toBe(false);
  });

  it('rejects invalid threshold ordering and fractional player counts', () => {
    const bands = cloneConfig(defaultConfig);
    bands.band.talk = bands.band.whisper;
    expect(isGameConfigWithinBounds(bands)).toBe(false);

    const players = cloneConfig(defaultConfig);
    players.lift.players = 2.5;
    expect(isGameConfigWithinBounds(players)).toBe(false);
  });
});
