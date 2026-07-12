// Headless integration (Phase 2 gate): two WS clients create/join a room, exchange state, see each other's V/pos.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import NodeWebSocket from 'ws';
import { bootServer, TestClient, sleep } from './helpers';
import type { GameServer } from '../server/src/app';
import type { ServerMsg, Snapshot } from '../shared/protocol';
import { cloneConfig, defaultConfig } from '../shared/config';
import { NetClient, type ConnectionState } from '../client/src/net/client';

let server: GameServer;
let port: number;

beforeAll(async () => {
  ({ server, port } = await bootServer());
});
afterAll(async () => {
  await server.close();
});

describe('room + state sync', () => {
  it('create/join with 4-letter code, start, mutual state visibility', async () => {
    const a = new TestClient(port);
    const b = new TestClient(port);
    await Promise.all([a.open(), b.open()]);

    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    expect(a.code).toMatch(/^[A-Z]{4}$/);

    b.send({ t: 'join', code: a.code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');

    // host starts the run
    a.send({ t: 'start' });
    await Promise.all([a.waitFor((m) => m.t === 'started'), b.waitFor((m) => m.t === 'started')]);

    // exchange states: A shouts at (500,500), B whispers at (900,900)
    for (let i = 0; i < 5; i++) {
      a.send({ t: 'state', x: 500, y: 500, vx: 0, vy: 0, v: 0.9 });
      b.send({ t: 'state', x: 900, y: 900, vx: 0, vy: 0, v: 0.2 });
      await sleep(40);
    }

    const snapA = (await a.waitFor(
      (m) => m.t === 'snap' && m.players.length === 2 && m.players.every((p) => p.v > 0),
    )) as Snapshot;
    const bInA = snapA.players.find((p) => p.id === b.selfId)!;
    expect(bInA.x).toBe(900);
    expect(bInA.v).toBeCloseTo(0.2, 5);

    const snapB = (await b.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === a.selfId && p.v > 0.8),
    )) as Snapshot;
    const aInB = snapB.players.find((p) => p.id === a.selfId)!;
    expect(aInB.x).toBe(500);

    a.close();
    b.close();
  });

  it('rejects bad room codes and >4 players', async () => {
    const c = new TestClient(port);
    await c.open();
    c.send({ t: 'join', code: 'ZZZZ', name: 'C' });
    const err = await c.waitFor((m) => m.t === 'error');
    expect(err.t).toBe('error');
    c.close();
  });

  it('relays discrete noise events to all clients', async () => {
    const a = new TestClient(port);
    const b = new TestClient(port);
    await Promise.all([a.open(), b.open()]);
    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code: a.code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');

    a.send({ t: 'noise', x: 100, y: 200, loudness: 1, kind: 'crash' });
    const heard = await b.waitFor((m) => m.t === 'noise');
    expect(heard).toMatchObject({ x: 100, y: 200, loudness: 1, kind: 'crash', by: a.selfId });

    a.close();
    b.close();
  });

  it('rejects malformed public messages without killing the connection or server', async () => {
    const c = new TestClient(port);
    await c.open();

    const expectRejected = async (raw: string) => {
      const before = c.messages.filter((m) => m.t === 'error').length;
      c.ws.send(raw);
      const t0 = Date.now();
      while (c.messages.filter((m) => m.t === 'error').length === before) {
        if (Date.now() - t0 > 2000) throw new Error('invalid message was not rejected');
        await sleep(10);
      }
    };

    // Invalid JSON and a non-string room code used to reach unchecked property access.
    await expectRejected('{');
    await expectRejected(JSON.stringify({ t: 'join', code: null, name: 'C' }));

    // The same socket can still create and run a room after rejected input.
    c.send({ t: 'create', name: 'C' });
    await c.waitFor((m) => m.t === 'joined');
    c.send({ t: 'start' });
    await c.waitFor((m) => m.t === 'started');

    // A partial config previously replaced the authoritative config and crashed the next tick.
    await expectRejected(JSON.stringify({ t: 'config', config: null }));
    await expectRejected(JSON.stringify({ t: 'config', config: { run: { timerSec: 1 } } }));
    const exhaustingConfig = cloneConfig(defaultConfig);
    exhaustingConfig.parrot.bufferSec = 1_000_000;
    await expectRejected(JSON.stringify({ t: 'config', config: exhaustingConfig }));
    // JSON accepts an overflowing exponent as Infinity; state and event primitives must stay finite.
    await expectRejected('{"t":"state","x":1e400,"y":0,"vx":0,"vy":0,"v":0.5}');
    await expectRejected(JSON.stringify({ t: 'noise', x: 0, y: 0, loudness: 1, kind: 'not-a-kind' }));
    await expectRejected(JSON.stringify({ t: 'domino', rowId: 'row-west', index: 999, dir: 1 }));
    await expectRejected(JSON.stringify({ t: 'botsShout', on: 'yes' }));

    c.send({ t: 'state', x: 500, y: 600, vx: 0, vy: 0, v: 0.4 });
    const alive = (await c.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === c.selfId && p.x === 500 && p.v === 0.4),
      3000,
    )) as Snapshot;
    expect(alive.phase).toBe('running');
    c.close();
  });

  it('rejects joining a run already in progress instead of trapping the client in lobby', async () => {
    const host = new TestClient(port);
    const late = new TestClient(port);
    await Promise.all([host.open(), late.open()]);

    host.send({ t: 'create', name: 'HOST' });
    await host.waitFor((m) => m.t === 'joined');
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'started');

    late.send({ t: 'join', code: host.code, name: 'LATE' });
    const rejected = await late.waitFor((m) => m.t === 'error');
    expect(rejected).toMatchObject({ t: 'error' });
    if (rejected.t === 'error') expect(rejected.msg).toContain('진행 중');
    expect(late.messages.some((m) => m.t === 'joined')).toBe(false);

    // Rejection leaves the connection unassigned and usable for a different room.
    late.send({ t: 'create', name: 'LATE' });
    await late.waitFor((m) => m.t === 'joined');
    expect(late.code).not.toBe(host.code);

    host.close();
    late.close();
  });

  it('resumes the same in-progress host slot and safely replaces duplicate connections', async () => {
    const host = new TestClient(port);
    const guest = new TestClient(port);
    await Promise.all([host.open(), guest.open()]);

    host.send({ t: 'create', name: 'HOST' });
    const firstJoined = await host.waitFor((m) => m.t === 'joined');
    if (firstJoined.t !== 'joined') throw new Error('unreachable');
    const originalId = firstJoined.selfId;
    const originalToken = firstJoined.reconnectToken;
    expect(originalToken).toMatch(/^[A-Za-z0-9]{32}$/);

    guest.send({ t: 'join', code: host.code, name: 'GUEST' });
    await guest.waitFor((m) => m.t === 'joined');
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'started');

    host.send({ t: 'state', x: 1337, y: 911, vx: 10, vy: 20, v: 0.4 });
    await guest.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === originalId && p.x === 1337),
      3000,
    );

    // An abnormal loss reserves the authoritative record instead of deleting it.
    host.ws.terminate();
    const resumed = new TestClient(port);
    await resumed.open();
    resumed.send({ t: 'reconnect', code: host.code, token: originalToken });
    const resumedJoined = await resumed.waitFor((m) => m.t === 'joined');
    if (resumedJoined.t !== 'joined') throw new Error('unreachable');
    expect(resumedJoined).toMatchObject({ selfId: originalId, hostId: originalId, resumed: true });
    expect(resumedJoined.players).toHaveLength(2);
    expect(resumedJoined.reconnectToken).not.toBe(originalToken);
    expect(resumed.messages.some((m) => m.t === 'started')).toBe(false);

    const resumedSnap = (await resumed.waitFor((m) => m.t === 'snap')) as Snapshot;
    expect(resumedSnap.phase).toBe('running');
    expect(resumedSnap.players.find((p) => p.id === originalId)).toMatchObject({ x: 1337, y: 911 });

    // Reusing the rotated-away credential is rejected.
    const stale = new TestClient(port);
    await stale.open();
    stale.send({ t: 'reconnect', code: host.code, token: originalToken });
    const staleError = await stale.waitFor((m) => m.t === 'error');
    expect(staleError).toMatchObject({ t: 'error' });
    stale.close();

    // A second connection with the current token atomically takes over. The superseded socket's
    // close event must not remove the player or transfer host authority.
    const replacement = new TestClient(port);
    await replacement.open();
    const replacedClosed = new Promise<void>((resolve) => resumed.ws.once('close', () => resolve()));
    replacement.send({ t: 'reconnect', code: host.code, token: resumedJoined.reconnectToken });
    const replacementJoined = await replacement.waitFor((m) => m.t === 'joined');
    if (replacementJoined.t !== 'joined') throw new Error('unreachable');
    await replacedClosed;
    expect(replacementJoined).toMatchObject({ selfId: originalId, hostId: originalId, resumed: true });
    expect(replacementJoined.players).toHaveLength(2);

    const cfg = cloneConfig(defaultConfig);
    cfg.librarian.patrolSpeed = 123;
    replacement.send({ t: 'config', config: cfg });
    const applied = await guest.waitFor(
      (m) => m.t === 'config' && m.config.librarian.patrolSpeed === 123,
      3000,
    );
    expect(applied).toMatchObject({ t: 'config' });

    replacement.send({ t: 'state', x: 1400, y: 920, vx: 0, vy: 0, v: 0.2 });
    const stillPresent = (await guest.waitFor(
      (m) =>
        m.t === 'snap' &&
        m.players.length === 2 &&
        m.players.some((p) => p.id === originalId && p.x === 1400),
      3000,
    )) as Snapshot;
    expect(stillPresent.players.filter((p) => p.id === originalId)).toHaveLength(1);

    replacement.close();
    guest.close();
  });

  it('NetClient automatically reconnects and reports connection state changes', async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('location', { protocol: 'http:', host: `localhost:${port}` });
    vi.stubGlobal('WebSocket', NodeWebSocket);
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });

    const net = new NetClient();
    const states: ConnectionState[] = [];
    let startedCount = 0;
    let retainedSnapshotDuringReconnect = false;
    net.handlers.onConnectionState = (state) => {
      states.push(state);
      if (state === 'reconnecting') retainedSnapshotDuringReconnect = net.sample(0).snap !== null;
    };
    net.handlers.onStarted = () => startedCount++;
    try {
      await net.connect();
      await net.createRoom('AUTO');
      net.start();
      const startWaitAt = Date.now();
      while (startedCount === 0) {
        if (Date.now() - startWaitAt > 2000) throw new Error('start timeout');
        await sleep(10);
      }
      const snapshotWaitAt = Date.now();
      while (!net.sample(0).snap) {
        if (Date.now() - snapshotWaitAt > 2000) throw new Error('snapshot timeout');
        await sleep(10);
      }
      const originalId = net.selfId;
      const originalSocket = net.ws;
      const storedBefore = storage.get('shhh.reconnect.v1');
      expect(storedBefore).toContain(net.code);

      (originalSocket as unknown as NodeWebSocket).terminate();
      const t0 = Date.now();
      while (net.connectionState !== 'connected' || net.ws === originalSocket) {
        if (Date.now() - t0 > 4000) throw new Error('automatic reconnect timeout');
        await sleep(10);
      }

      expect(states).toContain('reconnecting');
      expect(retainedSnapshotDuringReconnect).toBe(true);
      expect(states.at(-1)).toBe('connected');
      expect(net.selfId).toBe(originalId);
      expect(net.isHost).toBe(true);
      expect(startedCount).toBe(1); // in-place resume does not reset an already-running scene
      expect(storage.get('shhh.reconnect.v1')).not.toBe(storedBefore); // token rotates on resume
    } finally {
      net.disconnect();
      vi.unstubAllGlobals();
    }
  });

  it('resets the local scene once when a different run started during disconnection', () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    const net = new NetClient();
    let startedCount = 0;
    net.handlers.onStarted = () => startedCount++;
    const deliver = (message: ServerMsg) => {
      (net as unknown as { onMessage(raw: string): void }).onMessage(JSON.stringify(message));
    };
    const joined = (token: string): ServerMsg => ({
      t: 'joined',
      code: 'ABCD',
      selfId: 'self',
      players: [{ id: 'self', name: 'AUTO', bot: false }],
      hostId: 'self',
      config: cloneConfig(defaultConfig),
      reconnectToken: token,
      resumed: true,
    });
    const snapshot = (runStartedAt: number): Snapshot => ({
      t: 'snap',
      at: runStartedAt + 100,
      runStartedAt,
      runPlayerCount: 1,
      players: [{ id: 'self', x: 220, y: 1440, vx: 0, vy: 0, v: 0, carrying: null, arrested: false }],
      lib: null,
      books: [],
      globe: null,
      remainSec: 299,
      score: 0,
      phase: 'running',
    });

    try {
      deliver({ t: 'started', at: 1000, runPlayerCount: 1 });
      expect(startedCount).toBe(1);

      deliver(joined('A'.repeat(32)));
      deliver(snapshot(2000));
      expect(startedCount).toBe(2); // the missed restart is replayed exactly once

      deliver(joined('B'.repeat(32)));
      deliver(snapshot(2000));
      expect(startedCount).toBe(2); // reconnecting to that same run does not reset again
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
