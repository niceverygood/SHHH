// NetClient mode-sync tests: authoritative lobby/snapshot/tag messages survive reconnect-oriented state changes.
import { describe, expect, it, vi } from 'vitest';
import { defaultConfig } from '../shared/config';
import type { ServerMsg, Snapshot } from '../shared/protocol';
import { NetClient } from '../client/src/net/client';

function receive(net: NetClient, message: ServerMsg): void {
  (net as unknown as { onMessage(raw: string): void }).onMessage(JSON.stringify(message));
}

function snapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    t: 'snap',
    at: 1_000,
    runStartedAt: 500,
    runPlayerCount: 2,
    players: [],
    lib: null,
    books: [],
    globe: null,
    remainSec: 299,
    score: 0,
    phase: 'running',
    mode: 'shift',
    seekerId: 'player-b',
    transferFreezeUntil: 1_500,
    ...overrides,
  };
}

describe('NetClient shift mode state', () => {
  it('keeps the joined and lobby mode authoritative even without a lobby handler', () => {
    const net = new NetClient();
    receive(net, {
      t: 'joined',
      code: 'ABCD',
      selfId: 'player-a',
      players: [{ id: 'player-a', name: 'A', bot: false }],
      hostId: 'player-a',
      config: defaultConfig,
      reconnectToken: 'resume-token',
      resumed: false,
      mode: 'shift',
    });
    expect(net.mode).toBe('shift');

    net.seekerId = 'player-a';
    net.transferFreezeUntil = 999;
    receive(net, {
      t: 'lobby',
      players: [{ id: 'player-a', name: 'A', bot: false }],
      hostId: 'player-a',
      mode: 'coop',
    });
    expect(net.mode).toBe('coop');
    expect(net.seekerId).toBeNull();
    expect(net.transferFreezeUntil).toBe(0);
  });

  it('updates seeker state from snapshots after reconnect', () => {
    const net = new NetClient();
    receive(net, snapshot());

    expect(net.mode).toBe('shift');
    expect(net.seekerId).toBe('player-b');
    expect(net.transferFreezeUntil).toBe(1_500);
    expect(net.runPlayerCount).toBe(2);
    expect(net.sample(100).snap?.seekerId).toBe('player-b');
  });

  it('withholds spatial consumers until the first fresh resume snapshot', () => {
    const net = new NetClient();
    receive(net, snapshot({ seekerId: 'player-a' }));
    expect(net.hasFreshSnapshot).toBe(true);

    receive(net, {
      t: 'joined',
      code: 'ABCD',
      selfId: 'player-a',
      players: [
        { id: 'player-a', name: 'A', bot: false },
        { id: 'player-b', name: 'B', bot: false },
      ],
      hostId: 'player-a',
      config: defaultConfig,
      reconnectToken: 'rotated-resume-token',
      resumed: true,
      mode: 'shift',
    });

    expect(net.hasFreshSnapshot).toBe(false);
    expect(net.sample(100).snap?.seekerId).toBe('player-a'); // retained visually while offline

    receive(net, snapshot({ seekerId: 'player-b', at: 2_000 }));
    expect(net.hasFreshSnapshot).toBe(true);
    expect(net.sample(100).snap?.seekerId).toBe('player-b');
  });

  it('publishes tag transfers immediately before the next snapshot', () => {
    const net = new NetClient();
    const onTag = vi.fn();
    net.handlers.onTag = onTag;

    receive(net, {
      t: 'tag',
      fromId: 'player-a',
      toId: 'player-b',
      x: 720,
      y: 460,
      at: 2_000,
      freezeUntil: 2_500,
    });

    expect(net.seekerId).toBe('player-b');
    expect(net.transferFreezeUntil).toBe(2_500);
    expect(onTag).toHaveBeenCalledWith('player-a', 'player-b', 720, 460, 2_000, 2_500);
  });
});
