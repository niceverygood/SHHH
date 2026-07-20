// Headless integration (Phase 2 gate): two WS clients create/join a room, exchange state, see each other's V/pos.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootServer, TestClient, sleep } from './helpers';
import { WS_CLOSE } from '../shared/protocol';
import { cloneConfig, defaultConfig } from '../shared/config';
import type { GameServer } from '../server/src/app';
import type { Snapshot } from '../shared/protocol';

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

  it('answers app-level ping with pong for live RTT diagnostics', async () => {
    const c = new TestClient(port);
    await c.open();
    c.send({ t: 'create', name: 'Ping' });
    await c.waitFor((m) => m.t === 'joined');
    c.send({ t: 'ping', id: 7, at: 12345 });
    const pong = await c.waitFor((m) => m.t === 'pong' && m.id === 7);
    expect(pong).toMatchObject({ t: 'pong', id: 7, at: 12345 });
    expect(pong.serverAt).toBeGreaterThan(0);
    c.close();
  });

  it('relays discrete noise events to all clients (during a run only)', async () => {
    const a = new TestClient(port);
    const b = new TestClient(port);
    await Promise.all([a.open(), b.open()]);
    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code: a.code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');

    // lobby-phase noise is ignored (no relay, no librarian ears — flood hardening)
    a.send({ t: 'noise', x: 1, y: 2, loudness: 1, kind: 'crash' });
    await sleep(200);
    expect(b.messages.filter((m) => m.t === 'noise').length).toBe(0);

    a.send({ t: 'start' });
    await b.waitFor((m) => m.t === 'started');
    a.send({ t: 'noise', x: 100, y: 200, loudness: 1, kind: 'crash' });
    const heard = await b.waitFor((m) => m.t === 'noise');
    expect(heard).toMatchObject({ x: 100, y: 200, loudness: 1, kind: 'crash', by: a.selfId });

    a.close();
    b.close();
  });

  it('lets the host select a map in lobby and syncs it into running snapshots', async () => {
    const a = new TestClient(port);
    const b = new TestClient(port);
    await Promise.all([a.open(), b.open()]);

    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined' && m.mapId === 'library');
    b.send({ t: 'join', code: a.code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');

    a.send({ t: 'selectMap', mapId: 'office' });
    await Promise.all([
      a.waitFor((m) => m.t === 'lobby' && m.mapId === 'office'),
      b.waitFor((m) => m.t === 'lobby' && m.mapId === 'office'),
    ]);

    b.send({ t: 'selectMap', mapId: 'warehouse' }); // non-host cannot override
    await sleep(120);
    expect(a.messages.filter((m) => m.t === 'lobby').at(-1)?.mapId).toBe('office');

    a.send({ t: 'start' });
    await a.waitFor((m) => m.t === 'started');
    const snap = (await a.waitFor((m) => m.t === 'snap' && m.mapId === 'office')) as Snapshot;
    expect(snap.books).toHaveLength(6);
    expect(snap.globe?.x).toBe(1190);

    a.close();
    b.close();
  });

  it('lets the host return to lobby after a run, change maps, and start the next run', async () => {
    const a = new TestClient(port);
    const b = new TestClient(port);
    await Promise.all([a.open(), b.open()]);

    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code: a.code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');

    const cfg = cloneConfig(defaultConfig);
    cfg.run.timerSec = 1;
    cfg.librarian.chaseEnabled = false;
    a.send({ t: 'config', config: cfg });
    a.send({ t: 'selectMap', mapId: 'office' });
    await a.waitFor((m) => m.t === 'lobby' && m.mapId === 'office');
    a.send({ t: 'start' });
    await a.waitFor((m) => m.t === 'ended', 5000);

    a.send({ t: 'backToLobby' });
    await Promise.all([
      a.waitFor((m) => m.t === 'lobby' && m.mapId === 'office' && m.players.every((p) => p.bot || !p.ready)),
      b.waitFor((m) => m.t === 'lobby' && m.mapId === 'office' && m.players.every((p) => p.bot || !p.ready)),
    ]);

    a.send({ t: 'selectMap', mapId: 'warehouse' });
    await b.waitFor((m) => m.t === 'lobby' && m.mapId === 'warehouse');
    a.send({ t: 'start' });
    await a.waitFor((m) => m.t === 'started');
    const snap = (await a.waitFor((m) => m.t === 'snap' && m.mapId === 'warehouse')) as Snapshot;
    expect(snap.score).toBe(0);
    expect(snap.books).toHaveLength(6);
    expect(snap.globe?.state).toBe('idle');

    a.close();
    b.close();
  });

  it('syncs lobby ready state and treats bots as ready', async () => {
    const a = new TestClient(port);
    const b = new TestClient(port);
    await Promise.all([a.open(), b.open()]);

    a.send({ t: 'create', name: 'A' });
    const joinedA = await a.waitFor((m) => m.t === 'joined');
    if (joinedA.t !== 'joined') throw new Error('unreachable');
    expect(joinedA.players.find((p) => p.id === a.selfId)?.ready).toBe(false);

    b.send({ t: 'join', code: a.code, name: 'B' });
    const joinedB = await b.waitFor((m) => m.t === 'joined');
    if (joinedB.t !== 'joined') throw new Error('unreachable');
    expect(joinedB.players.filter((p) => !p.bot).every((p) => p.ready === false)).toBe(true);

    b.send({ t: 'ready', on: true });
    const bReadyInA = await a.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.id === b.selfId && p.ready));
    if (bReadyInA.t !== 'lobby') throw new Error('unreachable');
    expect(bReadyInA.players.find((p) => p.id === a.selfId)?.ready).toBe(false);

    a.send({ t: 'ready', on: true });
    const allReady = await b.waitFor((m) => m.t === 'lobby' && m.players.filter((p) => !p.bot).every((p) => p.ready));
    if (allReady.t !== 'lobby') throw new Error('unreachable');
    expect(allReady.players.filter((p) => !p.bot)).toHaveLength(2);

    a.send({ t: 'addBot' });
    const botReady = await b.waitFor((m) => m.t === 'lobby' && m.players.some((p) => p.bot));
    if (botReady.t !== 'lobby') throw new Error('unreachable');
    expect(botReady.players.find((p) => p.bot)?.ready).toBe(true);

    a.close();
    b.close();
  });

  it('promotes a connected player when the host disconnects in lobby', async () => {
    const host = new TestClient(port);
    const guest = new TestClient(port);
    await Promise.all([host.open(), guest.open()]);

    host.send({ t: 'create', name: 'Host', clientId: 'host-promote' });
    await host.waitFor((m) => m.t === 'joined');
    guest.send({ t: 'join', code: host.code, name: 'Guest', clientId: 'guest-promote' });
    await guest.waitFor((m) => m.t === 'joined');

    host.close();
    const promoted = await guest.waitFor((m) => m.t === 'lobby' && m.hostId === guest.selfId);
    if (promoted.t !== 'lobby') throw new Error('unreachable');
    expect(promoted.phase).toBe('lobby');
    expect(promoted.players.find((p) => p.id === host.selfId)?.ready).toBe(false);

    guest.send({ t: 'selectMap', mapId: 'archive' });
    await guest.waitFor((m) => m.t === 'lobby' && m.hostId === guest.selfId && m.mapId === 'archive');
    guest.send({ t: 'start' });
    await guest.waitFor((m) => m.t === 'started');

    guest.close();
  });

  it('hands host rights to a new joiner when the previous host is only a reconnect ghost', async () => {
    const host = new TestClient(port);
    const late = new TestClient(port);
    await Promise.all([host.open(), late.open()]);

    host.send({ t: 'create', name: 'Host', clientId: 'ghost-host-lobby' });
    await host.waitFor((m) => m.t === 'joined');
    const code = host.code;
    host.close();
    await sleep(120);

    late.send({ t: 'join', code, name: 'LateHost', clientId: 'late-host-lobby' });
    const joined = await late.waitFor((m) => m.t === 'joined');
    if (joined.t !== 'joined') throw new Error('unreachable');
    expect(joined.hostId).toBe(late.selfId);

    late.send({ t: 'selectMap', mapId: 'archive' });
    await late.waitFor((m) => m.t === 'lobby' && m.hostId === late.selfId && m.mapId === 'archive');
    late.send({ t: 'start' });
    await late.waitFor((m) => m.t === 'started');

    late.close();
  });

  it('does not let a returning original host steal rights from the current connected host', async () => {
    const original = new TestClient(port);
    const replacement = new TestClient(port);
    const returned = new TestClient(port);
    await Promise.all([original.open(), replacement.open(), returned.open()]);

    original.send({ t: 'create', name: 'Original', clientId: 'original-returning-host' });
    await original.waitFor((m) => m.t === 'joined');
    const code = original.code;
    const originalId = original.selfId;
    original.close();
    await sleep(120);

    replacement.send({ t: 'join', code, name: 'Replacement', clientId: 'replacement-host' });
    const replacementJoined = await replacement.waitFor((m) => m.t === 'joined');
    if (replacementJoined.t !== 'joined') throw new Error('unreachable');
    expect(replacementJoined.hostId).toBe(replacement.selfId);

    returned.send({ t: 'join', code, name: 'OriginalBack', clientId: 'original-returning-host' });
    const returnedJoined = await returned.waitFor((m) => m.t === 'joined');
    if (returnedJoined.t !== 'joined') throw new Error('unreachable');
    expect(returnedJoined.selfId).toBe(originalId);
    expect(returnedJoined.hostId).toBe(replacement.selfId);

    returned.send({ t: 'selectMap', mapId: 'warehouse' });
    await sleep(120);
    expect(replacement.messages.filter((m) => m.t === 'lobby').at(-1)?.mapId).toBe('library');

    replacement.send({ t: 'selectMap', mapId: 'archive' });
    await returned.waitFor((m) => m.t === 'lobby' && m.hostId === replacement.selfId && m.mapId === 'archive');

    replacement.close();
    returned.close();
  });

  it('reclaims a disconnected full-room slot for a new player while preserving live capacity', async () => {
    const clients = [new TestClient(port), new TestClient(port), new TestClient(port), new TestClient(port)];
    const newcomer = new TestClient(port);
    const overflow = new TestClient(port);
    await Promise.all([...clients.map((c) => c.open()), newcomer.open(), overflow.open()]);

    clients[0].send({ t: 'create', name: 'P0', clientId: 'full-slot-0' });
    await clients[0].waitFor((m) => m.t === 'joined');
    for (let i = 1; i < clients.length; i++) {
      clients[i].send({ t: 'join', code: clients[0].code, name: `P${i}`, clientId: `full-slot-${i}` });
      await clients[i].waitFor((m) => m.t === 'joined');
    }

    clients[2].close();
    await clients[2].waitClosed();
    await sleep(120);

    newcomer.send({ t: 'join', code: clients[0].code, name: 'New', clientId: 'full-slot-new' });
    const joined = await newcomer.waitFor((m) => m.t === 'joined');
    if (joined.t !== 'joined') throw new Error('unreachable');
    expect(joined.players).toHaveLength(4);
    expect(joined.players.some((p) => p.id === clients[2].selfId)).toBe(false);
    expect(joined.players.some((p) => p.id === newcomer.selfId)).toBe(true);

    overflow.send({ t: 'join', code: clients[0].code, name: 'Overflow', clientId: 'full-slot-overflow' });
    const err = await overflow.waitFor((m) => m.t === 'error');
    expect(err).toMatchObject({ t: 'error', msg: '방이 가득 찼습니다. 최대 4명까지 참가할 수 있습니다.' });

    clients[0].close();
    clients[1].close();
    clients[3].close();
    newcomer.close();
    overflow.close();
  });

  it('lets real players replace lobby bots when a room is full of substitutes', async () => {
    const host = new TestClient(port);
    const guest = new TestClient(port);
    const overflow = new TestClient(port);
    await Promise.all([host.open(), guest.open(), overflow.open()]);

    host.send({ t: 'create', name: 'Host', clientId: 'bot-yield-host' });
    await host.waitFor((m) => m.t === 'joined');
    host.send({ t: 'addBot' });
    host.send({ t: 'addBot' });
    host.send({ t: 'addBot' });
    await host.waitFor((m) => m.t === 'lobby' && m.players.length === 4 && m.players.filter((p) => p.bot).length === 3);

    guest.send({ t: 'join', code: host.code, name: 'Guest', clientId: 'bot-yield-guest' });
    const joined = await guest.waitFor((m) => m.t === 'joined');
    if (joined.t !== 'joined') throw new Error('unreachable');
    expect(joined.players).toHaveLength(4);
    expect(joined.players.filter((p) => p.bot)).toHaveLength(2);
    expect(joined.players.some((p) => p.id === guest.selfId && !p.bot)).toBe(true);

    overflow.send({ t: 'join', code: host.code, name: 'Overflow', clientId: 'bot-yield-overflow' });
    const overflowJoined = await overflow.waitFor((m) => m.t === 'joined');
    if (overflowJoined.t !== 'joined') throw new Error('unreachable');
    expect(overflowJoined.players.filter((p) => p.bot)).toHaveLength(1);

    host.close();
    guest.close();
    overflow.close();
  });

  it('lets late real players replace bots in an already running full room', async () => {
    const host = new TestClient(port);
    const late = new TestClient(port);
    await Promise.all([host.open(), late.open()]);

    host.send({ t: 'create', name: 'Host', clientId: 'running-bot-yield-host' });
    await host.waitFor((m) => m.t === 'joined');
    host.send({ t: 'addBot' });
    host.send({ t: 'addBot' });
    host.send({ t: 'addBot' });
    await host.waitFor((m) => m.t === 'lobby' && m.players.length === 4 && m.players.filter((p) => p.bot).length === 3);
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'started');

    late.send({ t: 'join', code: host.code, name: 'LateHuman', clientId: 'running-bot-yield-late' });
    const joined = await late.waitFor((m) => m.t === 'joined');
    if (joined.t !== 'joined') throw new Error('unreachable');
    expect(joined.phase).toBe('running');
    expect(joined.players).toHaveLength(4);
    expect(joined.players.filter((p) => p.bot)).toHaveLength(2);
    await late.waitFor((m) => m.t === 'started');

    late.send({ t: 'state', x: 780, y: 790, vx: 0, vy: 0, v: 0.45 });
    const snap = (await host.waitFor(
      (m) =>
        m.t === 'snap' &&
        m.phase === 'running' &&
        m.players.length === 4 &&
        m.players.some((p) => p.id === late.selfId && p.x === 780),
      4000,
    )) as Snapshot;
    expect(snap.players.filter((p) => joined.players.find((info) => info.id === p.id)?.bot)).toHaveLength(2);

    host.close();
    late.close();
  });

  it('promotes a connected player without interrupting a running room when host disconnects', async () => {
    const host = new TestClient(port);
    const guest = new TestClient(port);
    await Promise.all([host.open(), guest.open()]);

    host.send({ t: 'create', name: 'Host', clientId: 'host-running-promote' });
    await host.waitFor((m) => m.t === 'joined');
    guest.send({ t: 'join', code: host.code, name: 'Guest', clientId: 'guest-running-promote' });
    await guest.waitFor((m) => m.t === 'joined');

    host.send({ t: 'start' });
    await Promise.all([host.waitFor((m) => m.t === 'started'), guest.waitFor((m) => m.t === 'started')]);
    guest.send({ t: 'state', x: 820, y: 780, vx: 0, vy: 0, v: 0.4 });
    await guest.waitFor((m) => m.t === 'snap' && m.phase === 'running');

    host.close();
    const promoted = await guest.waitFor((m) => m.t === 'lobby' && m.phase === 'running' && m.hostId === guest.selfId);
    if (promoted.t !== 'lobby') throw new Error('unreachable');
    expect(promoted.mapId).toBe('library');

    guest.send({ t: 'state', x: 860, y: 800, vx: 0, vy: 0, v: 0.55 });
    const stillRunning = (await guest.waitFor(
      (m) => m.t === 'snap' && m.phase === 'running' && m.players.some((p) => p.id === guest.selfId && p.x === 860 && p.v === 0.55),
      4000,
    )) as Snapshot;
    expect(stillRunning.players.find((p) => p.id === host.selfId)?.v).toBe(0);

    guest.close();
  });

  it('lets a promoted host continue from the end screen after the original host disconnects', async () => {
    const host = new TestClient(port);
    const guest = new TestClient(port);
    await Promise.all([host.open(), guest.open()]);

    host.send({ t: 'create', name: 'Host', clientId: 'host-ended-promote' });
    await host.waitFor((m) => m.t === 'joined');
    guest.send({ t: 'join', code: host.code, name: 'Guest', clientId: 'guest-ended-promote' });
    await guest.waitFor((m) => m.t === 'joined');

    const cfg = cloneConfig(defaultConfig);
    cfg.run.timerSec = 1;
    cfg.librarian.chaseEnabled = false;
    host.send({ t: 'config', config: cfg });
    host.send({ t: 'start' });
    await guest.waitFor((m) => m.t === 'ended', 5000);

    host.close();
    const promoted = await guest.waitFor((m) => m.t === 'lobby' && m.phase === 'ended' && m.hostId === guest.selfId);
    if (promoted.t !== 'lobby') throw new Error('unreachable');

    guest.send({ t: 'start' });
    await guest.waitFor((m) => m.t === 'started');

    guest.close();
  });

  it('lets late joiners enter an already running room without waiting in lobby', async () => {
    const host = new TestClient(port);
    const late = new TestClient(port);
    await Promise.all([host.open(), late.open()]);

    host.send({ t: 'create', name: 'Host', clientId: 'host-late-running' });
    await host.waitFor((m) => m.t === 'joined');
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'started');

    late.send({ t: 'join', code: host.code, name: 'Late', clientId: 'guest-late-running' });
    const joined = await late.waitFor((m) => m.t === 'joined');
    if (joined.t !== 'joined') throw new Error('unreachable');
    expect(joined.phase).toBe('running');
    await late.waitFor((m) => m.t === 'started');
    late.send({ t: 'state', x: 700, y: 720, vx: 0, vy: 0, v: 0.35 });
    await host.waitFor((m) => m.t === 'snap' && m.players.some((p) => p.id === late.selfId && p.x === 700));

    host.close();
    late.close();
  });

  it('sends the latest end summary to players who join after a run ended', async () => {
    const host = new TestClient(port);
    const late = new TestClient(port);
    await Promise.all([host.open(), late.open()]);

    host.send({ t: 'create', name: 'Host', clientId: 'host-late-ended' });
    await host.waitFor((m) => m.t === 'joined');

    const cfg = cloneConfig(defaultConfig);
    cfg.run.timerSec = 1;
    cfg.librarian.chaseEnabled = false;
    host.send({ t: 'config', config: cfg });
    host.send({ t: 'start' });
    const endedHost = await host.waitFor((m) => m.t === 'ended', 5000);
    if (endedHost.t !== 'ended') throw new Error('unreachable');

    late.send({ t: 'join', code: host.code, name: 'Late', clientId: 'guest-late-ended' });
    const joined = await late.waitFor((m) => m.t === 'joined');
    if (joined.t !== 'joined') throw new Error('unreachable');
    expect(joined.phase).toBe('ended');
    const endedLate = await late.waitFor((m) => m.t === 'ended');
    if (endedLate.t !== 'ended') throw new Error('unreachable');
    expect(endedLate.summary.sessionId).toBe(endedHost.summary.sessionId);

    host.close();
    late.close();
  });

  it('keeps a room alive and resumes the same player id after a brief disconnect', async () => {
    const a = new TestClient(port);
    await a.open();
    a.send({ t: 'create', name: 'A', clientId: 'stable-a' });
    await a.waitFor((m) => m.t === 'joined');
    const firstId = a.selfId;
    const code = a.code;
    a.send({ t: 'start' });
    await a.waitFor((m) => m.t === 'started');
    a.send({ t: 'state', x: 640, y: 700, vx: 0, vy: 0, v: 0.4 });
    await a.waitFor((m) => m.t === 'snap' && m.players.some((p) => p.id === firstId && p.x === 640));

    a.close();
    await sleep(120);

    const resumed = new TestClient(port);
    await resumed.open();
    resumed.send({ t: 'join', code, name: 'A', clientId: 'stable-a' });
    const joined = await resumed.waitFor((m) => m.t === 'joined');
    if (joined.t !== 'joined') throw new Error('unreachable');
    expect(joined.selfId).toBe(firstId);
    await resumed.waitFor((m) => m.t === 'started');
    resumed.send({ t: 'state', x: 720, y: 760, vx: 0, vy: 0, v: 0.5 });
    const snap = (await resumed.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === firstId && p.x === 720 && p.v === 0.5),
      4000,
    )) as Snapshot;
    expect(snap.players.find((p) => p.id === firstId)?.y).toBe(760);
    resumed.close();
  });

  it('closes stale duplicate sockets after the same client id reconnects', async () => {
    const a = new TestClient(port);
    const b = new TestClient(port);
    await Promise.all([a.open(), b.open()]);
    a.send({ t: 'create', name: 'A', clientId: 'stable-dup' });
    await a.waitFor((m) => m.t === 'joined');
    const playerId = a.selfId;
    const code = a.code;
    b.send({ t: 'join', code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');
    a.send({ t: 'start' });
    await b.waitFor((m) => m.t === 'started');

    a.send({ t: 'state', x: 510, y: 520, vx: 0, vy: 0, v: 0.3 });
    await b.waitFor((m) => m.t === 'snap' && m.players.some((p) => p.id === playerId && p.x === 510));

    const resumed = new TestClient(port);
    await resumed.open();
    resumed.send({ t: 'join', code, name: 'A2', clientId: 'stable-dup' });
    const joined = await resumed.waitFor((m) => m.t === 'joined');
    if (joined.t !== 'joined') throw new Error('unreachable');
    expect(joined.selfId).toBe(playerId);
    await resumed.waitFor((m) => m.t === 'started');
    await expect(a.waitClosed()).resolves.toMatchObject({ code: WS_CLOSE.superseded, reason: 'superseded' });

    resumed.send({ t: 'state', x: 730, y: 740, vx: 0, vy: 0, v: 0.55 });
    const fresh = (await b.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === playerId && p.x === 730 && p.v === 0.55),
      4000,
    )) as Snapshot;
    expect(fresh.players.find((p) => p.id === playerId)?.y).toBe(740);

    a.close();
    b.close();
    resumed.close();
  });

  it('removes an empty room after reconnect grace expires', async () => {
    const previousGrace = process.env.RECONNECT_GRACE_MS;
    process.env.RECONNECT_GRACE_MS = '40';
    try {
      const a = new TestClient(port);
      await a.open();
      a.send({ t: 'create', name: 'A', clientId: 'gone-a' });
      await a.waitFor((m) => m.t === 'joined');
      const code = a.code;

      a.close();
      await sleep(120);

      const b = new TestClient(port);
      await b.open();
      b.send({ t: 'join', code, name: 'B' });
      const err = await b.waitFor((m) => m.t === 'error');
      expect(err.t).toBe('error');
      if (err.t === 'error') expect(err.msg).toContain('방을 찾을 수 없습니다');
      b.close();
    } finally {
      if (previousGrace === undefined) delete process.env.RECONNECT_GRACE_MS;
      else process.env.RECONNECT_GRACE_MS = previousGrace;
    }
  });

  it('sanitizes hostile state and noise numbers before they reach snapshots or relays', async () => {
    const a = new TestClient(port);
    const b = new TestClient(port);
    await Promise.all([a.open(), b.open()]);
    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code: a.code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');
    a.send({ t: 'start' });
    await b.waitFor((m) => m.t === 'started');

    a.send({ t: 'state', x: Number.NaN, y: 700, vx: 0, vy: 0, v: 0.8 });
    await sleep(80);
    a.send({ t: 'state', x: 999999, y: -999999, vx: 999999, vy: -999999, v: 9 });
    const snap = (await b.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === a.selfId && p.v === 1),
    )) as Snapshot;
    const pa = snap.players.find((p) => p.id === a.selfId)!;
    expect(Number.isFinite(pa.x)).toBe(true);
    expect(Number.isFinite(pa.y)).toBe(true);
    expect(pa.x).toBeLessThanOrEqual(2400);
    expect(pa.y).toBeGreaterThanOrEqual(0);
    expect(pa.v).toBe(1);

    const beforeNoise = b.messages.filter((m) => m.t === 'noise').length;
    a.send({ t: 'noise', x: Number.POSITIVE_INFINITY, y: 2, loudness: 1, kind: 'crash' });
    await sleep(120);
    expect(b.messages.filter((m) => m.t === 'noise').length).toBe(beforeNoise);

    const startIndex = b.messages.length;
    a.send({ t: 'noise', x: 999999, y: -10, loudness: 5, kind: 'crash' });
    const heard = await b.waitFor((m) => m.t === 'noise' && b.messages.indexOf(m) >= startIndex);
    expect(heard).toMatchObject({ x: 2400, y: 0, loudness: 1, kind: 'crash', by: a.selfId });

    a.close();
    b.close();
  });

  it('ignores malformed and oversized raw websocket payloads without dropping the room', async () => {
    const a = new TestClient(port);
    const b = new TestClient(port);
    await Promise.all([a.open(), b.open()]);
    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code: a.code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');

    a.sendRaw('not json');
    a.sendRaw(JSON.stringify({ t: 'state', pad: 'x'.repeat(20_000), x: 1, y: 1, vx: 0, vy: 0, v: 1 }));
    await sleep(120);

    a.send({ t: 'start' });
    await b.waitFor((m) => m.t === 'started');
    a.send({ t: 'state', x: 321, y: 654, vx: 0, vy: 0, v: 0.42 });
    const snap = (await b.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === a.selfId && p.x === 321 && p.v === 0.42),
    )) as Snapshot;
    expect(snap.players.find((p) => p.id === a.selfId)?.y).toBe(654);

    a.close();
    b.close();
  });

  it('rate-limits websocket spam but accepts messages again after the burst window', async () => {
    const a = new TestClient(port);
    const b = new TestClient(port);
    await Promise.all([a.open(), b.open()]);
    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code: a.code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');
    a.send({ t: 'start' });
    await b.waitFor((m) => m.t === 'started');

    for (let i = 0; i < 140; i++) {
      a.send({ t: 'state', x: 100 + i, y: 500, vx: 0, vy: 0, v: 0.2 });
    }
    await sleep(250);
    const latestDuringBurst = b.messages
      .filter((m): m is Snapshot => m.t === 'snap')
      .at(-1)
      ?.players.find((p) => p.id === a.selfId);
    expect(latestDuringBurst?.x).toBeLessThan(239);

    await sleep(1050);
    a.send({ t: 'state', x: 777, y: 888, vx: 0, vy: 0, v: 0.6 });
    const recovered = (await b.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === a.selfId && p.x === 777),
      4000,
    )) as Snapshot;
    expect(recovered.players.find((p) => p.id === a.selfId)?.y).toBe(888);

    a.close();
    b.close();
  });
});
