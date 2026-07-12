// Run-reset tests: client-local event objects return to clean state before the next round.
import Matter from 'matter-js';
import { describe, expect, it, vi } from 'vitest';
import { Parrot } from '../client/src/audio/parrot';
import type { Sfx } from '../client/src/audio/sfx';
import { Dominoes } from '../client/src/game/dominoes';
import { World } from '../client/src/game/world';
import { cloneConfig, defaultConfig } from '../shared/config';
import { dominoRows, parrotPerch } from '../shared/map';

describe('next-run resets', () => {
  it('restores domino positions and angles after a local cascade replay', () => {
    const world = new World();
    const playerBody = Matter.Bodies.circle(1200, 800, defaultConfig.world.playerRadius);
    world.add(playerBody);
    const dominoes = new Dominoes(world, playerBody, vi.fn(), vi.fn());
    const initial = dominoes.views();
    const row = dominoRows[0];

    dominoes.applyRemoteTrigger(row.id, 0, 1);
    for (let i = 0; i < 20; i++) world.step(1000 / 60);
    expect(dominoes.views().some((view, i) => Math.hypot(view.x - initial[i].x, view.y - initial[i].y) > 1)).toBe(true);

    dominoes.reset();
    const reset = dominoes.views();
    expect(reset).toHaveLength(initial.length);
    for (let i = 0; i < reset.length; i++) {
      expect(reset[i].x).toBeCloseTo(initial[i].x);
      expect(reset[i].y).toBeCloseTo(initial[i].y);
      expect(reset[i].angle).toBeCloseTo(0);
    }
  });

  it('cancels parrot playback and clears its next-trigger cooldown', () => {
    const cfg = cloneConfig(defaultConfig);
    const squawk = vi.fn();
    const parrot = new Parrot(null, { squawk } as unknown as Sfx, cfg.parrot.bufferSec);
    const sendNoise = vi.fn();
    const showMemorized = vi.fn();

    expect(parrot.update(0, parrotPerch, 'talk', cfg, sendNoise, showMemorized)).toBe(cfg.parrot.delaySec);
    parrot.reset();
    expect(parrot.update(cfg.parrot.delaySec * 1000 + 1, { x: 0, y: 0 }, 'silence', cfg, sendNoise, showMemorized)).toBeNull();
    expect(squawk).not.toHaveBeenCalled();
    expect(sendNoise).not.toHaveBeenCalled();

    parrot.update(20_000, parrotPerch, 'talk', cfg, sendNoise, showMemorized);
    parrot.update(20_000 + cfg.parrot.delaySec * 1000, parrotPerch, 'talk', cfg, sendNoise, showMemorized);
    expect(squawk).toHaveBeenCalledOnce();
    parrot.reset();
    expect(parrot.update(20_001 + cfg.parrot.delaySec * 1000, parrotPerch, 'talk', cfg, sendNoise, showMemorized)).toBe(cfg.parrot.delaySec);
  });
});
