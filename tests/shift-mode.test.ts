// Headless regression coverage for the optional player-controlled rotating-seeker mode.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameServer } from '../server/src/app';
import { cloneConfig, defaultConfig } from '../shared/config';
import { bookSpawns, entrance } from '../shared/map';
import type { Snapshot } from '../shared/protocol';
import { bootServer, sleep, TestClient } from './helpers';

let server: GameServer;
let port: number;

beforeAll(async () => {
  ({ server, port } = await bootServer());
});

afterAll(async () => {
  await server.close();
});

function shiftTestConfig() {
  const cfg = cloneConfig(defaultConfig);
  cfg.run.timerSec = 2;
  cfg.shift.tagRadius = 70;
  cfg.shift.transferFreezeSec = 0.1;
  cfg.shift.formerGraceSec = 0.4;
  cfg.shift.duoFormerGraceSec = 0.4;
  cfg.shift.bystanderGraceSec = 0.1;
  cfg.shift.disconnectTransferSec = 0;
  return cfg;
}

describe('사서 교대 근무 server authority', () => {
  it('syncs mode, rejects non-host/running changes, omits AI, and requires two players', async () => {
    const solo = new TestClient(port);
    await solo.open();
    solo.send({ t: 'create', name: 'SOLO' });
    const soloJoined = await solo.waitFor((m) => m.t === 'joined');
    expect(soloJoined).toMatchObject({ mode: 'coop' });
    solo.send({ t: 'setMode', mode: 'shift' });
    await solo.waitFor((m) => m.t === 'lobby' && m.mode === 'shift');
    solo.send({ t: 'start' });
    const minError = await solo.waitFor((m) => m.t === 'error');
    expect(minError).toMatchObject({ t: 'error' });
    if (minError.t === 'error') expect(minError.msg).toContain('최소 2명');
    expect(solo.messages.some((m) => m.t === 'started')).toBe(false);
    solo.close();

    const host = new TestClient(port);
    const guest = new TestClient(port);
    await Promise.all([host.open(), guest.open()]);
    host.send({ t: 'create', name: 'HOST' });
    const joined = await host.waitFor((m) => m.t === 'joined');
    expect(joined).toMatchObject({ mode: 'coop' });
    guest.send({ t: 'join', code: host.code, name: 'GUEST' });
    await guest.waitFor((m) => m.t === 'joined');

    guest.send({ t: 'setMode', mode: 'shift' });
    await sleep(80);
    expect(guest.messages.filter((m) => m.t === 'lobby').at(-1)).toMatchObject({ mode: 'coop' });

    host.send({ t: 'setMode', mode: 'shift' });
    await Promise.all([
      host.waitFor((m) => m.t === 'lobby' && m.mode === 'shift'),
      guest.waitFor((m) => m.t === 'lobby' && m.mode === 'shift'),
    ]);
    host.send({ t: 'config', config: shiftTestConfig() });
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'started');
    const first = (await host.waitFor(
      (m) => m.t === 'snap' && m.phase === 'running' && m.mode === 'shift',
    )) as Snapshot;
    expect(first.lib).toBeNull();
    expect(first.seekerId).toBe(host.selfId); // deterministic, human-first initial assignment
    expect(first.players.find((p) => p.id === host.selfId)?.role).toBe('seeker');

    host.send({ t: 'setMode', mode: 'coop' });
    await sleep(120);
    const room = server.rooms.rooms.get(host.code)!;
    expect(room.mode).toBe('shift');

    host.close();
    guest.close();
  });

  it('passes the role on contact, drops seeker-ineligible loot, grants grace, and resets next run', async () => {
    const host = new TestClient(port);
    const guest = new TestClient(port);
    await Promise.all([host.open(), guest.open()]);
    host.send({ t: 'create', name: 'HOST' });
    await host.waitFor((m) => m.t === 'joined');
    guest.send({ t: 'join', code: host.code, name: 'GUEST' });
    await guest.waitFor((m) => m.t === 'joined');
    host.send({ t: 'setMode', mode: 'shift' });
    host.send({ t: 'config', config: shiftTestConfig() });
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'started');

    const b0 = bookSpawns[0];
    // The initial seeker can stand on loot but can never pick it up.
    const seekerOnBook = setInterval(() => {
      host.send({ t: 'state', x: b0.x, y: b0.y, vx: 0, vy: 0, v: 0.4 });
      guest.send({ t: 'state', x: 1200, y: 1000, vx: 0, vy: 0, v: 0.2 });
    }, 25);
    await sleep(260);
    clearInterval(seekerOnBook);
    const room = server.rooms.rooms.get(host.code)!;
    expect(room.books[0].state).toBe('floor');
    expect(room.players.get(host.selfId)?.carrying).toBeNull();

    // A runner picks it up normally, then drops it atomically when becoming the new seeker.
    const runnerPickup = setInterval(() => {
      host.send({ t: 'state', x: 900, y: 900, vx: 0, vy: 0, v: 0.4 });
      guest.send({ t: 'state', x: b0.x, y: b0.y, vx: 0, vy: 0, v: 0.4 });
    }, 25);
    await guest.waitFor(
      (m) => m.t === 'snap' && m.players.some((p) => p.id === guest.selfId && p.carrying === 'book'),
      1500,
    );
    await sleep(220); // opening runner grace has now elapsed
    clearInterval(runnerPickup);

    const collide = setInterval(() => {
      host.send({ t: 'state', x: b0.x, y: b0.y, vx: 0, vy: 0, v: 0.7 });
      guest.send({ t: 'state', x: b0.x, y: b0.y, vx: 0, vy: 0, v: 0.4 });
    }, 20);
    const tag = await host.waitFor((m) => m.t === 'tag' && m.toId === guest.selfId, 2000);
    clearInterval(collide);
    if (tag.t !== 'tag') throw new Error('unreachable');
    expect(tag.fromId).toBe(host.selfId);

    const passed = (await host.waitFor(
      (m) =>
        m.t === 'snap' &&
        m.seekerId === guest.selfId &&
        m.players.some((p) => p.id === host.selfId && p.x === entrance.x && p.y === entrance.y),
      1500,
    )) as Snapshot;
    expect(passed.lib).toBeNull();
    expect(passed.players.find((p) => p.id === guest.selfId)).toMatchObject({
      role: 'seeker',
      carrying: null,
    });
    expect(passed.players.find((p) => p.id === host.selfId)!.tagImmuneUntil).toBeGreaterThan(tag.at);
    expect(passed.books[0].state).toBe('floor');

    // Even after the global freeze ends, former-seeker grace prevents an instant ping-pong tag.
    const tagCount = host.messages.filter((m) => m.t === 'tag').length;
    const revenge = setInterval(() => {
      host.send({ t: 'state', x: entrance.x, y: entrance.y, vx: 0, vy: 0, v: 0.4 });
      guest.send({ t: 'state', x: entrance.x, y: entrance.y, vx: 0, vy: 0, v: 0.7 });
    }, 20);
    await sleep(230);
    clearInterval(revenge);
    expect(host.messages.filter((m) => m.t === 'tag')).toHaveLength(tagCount);

    const stayApart = setInterval(() => {
      host.send({ t: 'state', x: 400, y: 1200, vx: 0, vy: 0, v: 0.2 });
      guest.send({ t: 'state', x: 1600, y: 400, vx: 0, vy: 0, v: 0.2 });
    }, 25);
    const ended = await host.waitFor((m) => m.t === 'ended', 4000);
    clearInterval(stayApart);
    if (ended.t !== 'ended') throw new Error('unreachable');
    expect(ended.summary).toMatchObject({ mode: 'shift', tags: 1 });
    expect(ended.summary.tagCounts[host.selfId]).toBe(1);
    expect(ended.summary.seekerTimesSec[host.selfId]).toBeGreaterThan(0);
    expect(ended.summary.seekerTimesSec[guest.selfId]).toBeGreaterThan(0);
    expect(ended.summary.playerNames).toMatchObject({
      [host.selfId]: 'HOST',
      [guest.selfId]: 'GUEST',
    });
    expect(ended.summary.playerBots).toMatchObject({
      [host.selfId]: false,
      [guest.selfId]: false,
    });

    // The result screen may select the next run's mode; only an active run is immutable.
    const lobbiesBefore = host.messages.filter((m) => m.t === 'lobby').length;
    host.send({ t: 'setMode', mode: 'coop' });
    while (host.messages.filter((m) => m.t === 'lobby').length === lobbiesBefore) await sleep(10);
    expect(host.messages.filter((m) => m.t === 'lobby').at(-1)).toMatchObject({ mode: 'coop' });

    const previousStartedAt = room.makeSnapshot(Date.now()).runStartedAt;
    const startsBefore = host.messages.filter((m) => m.t === 'started').length;
    host.send({ t: 'start' });
    while (host.messages.filter((m) => m.t === 'started').length === startsBefore) await sleep(10);
    const fresh = (await host.waitFor(
      (m) => m.t === 'snap' && m.phase === 'running' && m.runStartedAt !== previousStartedAt,
      1500,
    )) as Snapshot;
    expect(fresh.mode).toBe('coop');
    expect(fresh.lib).not.toBeNull();
    expect(fresh.seekerId).toBeNull();
    expect(fresh.score).toBe(0);
    expect(fresh.books.every((book) => book.state === 'floor')).toBe(true);
    expect(room.tags).toBe(0);
    expect([...room.tagCounts.values()].every((count) => count === 0)).toBe(true);
    expect([...room.seekerTimesMs.values()].every((ms) => ms === 0)).toBe(true);

    host.close();
    guest.close();
  });

  it('gives bystanders time to disperse instead of chaining frozen tags', async () => {
    const host = new TestClient(port);
    const guestB = new TestClient(port);
    const guestC = new TestClient(port);
    await Promise.all([host.open(), guestB.open(), guestC.open()]);
    host.send({ t: 'create', name: 'HOST' });
    await host.waitFor((m) => m.t === 'joined');
    guestB.send({ t: 'join', code: host.code, name: 'B' });
    await guestB.waitFor((m) => m.t === 'joined');
    guestC.send({ t: 'join', code: host.code, name: 'C' });
    await guestC.waitFor((m) => m.t === 'joined');

    const cfg = shiftTestConfig();
    cfg.run.timerSec = 4;
    cfg.shift.formerGraceSec = 0.8;
    cfg.shift.duoFormerGraceSec = 0.8;
    cfg.shift.bystanderGraceSec = 0.8;
    cfg.shift.transferFreezeSec = 0.1;
    host.send({ t: 'setMode', mode: 'shift' });
    host.send({ t: 'config', config: cfg });
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'started');

    const cluster = { x: 1200, y: 800 };
    let firstPassed = false;
    const pump = setInterval(() => {
      host.send({
        t: 'state',
        x: firstPassed ? entrance.x : cluster.x,
        y: firstPassed ? entrance.y : cluster.y,
        vx: 0,
        vy: 0,
        v: 0.7,
      });
      guestB.send({ t: 'state', ...cluster, vx: 0, vy: 0, v: 0.7 });
      guestC.send({ t: 'state', ...cluster, vx: 0, vy: 0, v: 0.7 });
    }, 20);

    try {
      const firstTag = await host.waitFor((m) => m.t === 'tag' && m.toId === guestB.selfId, 2500);
      if (firstTag.t !== 'tag') throw new Error('unreachable');
      firstPassed = true;
      const tagsAfterFirst = host.messages.filter((m) => m.t === 'tag').length;
      await sleep(400); // global freeze ended, but C still owns bystander grace
      expect(host.messages.filter((m) => m.t === 'tag')).toHaveLength(tagsAfterFirst);

      const secondTag = await host.waitFor((m) => m.t === 'tag' && m.toId === guestC.selfId, 1200);
      expect(secondTag).toMatchObject({ fromId: guestB.selfId, toId: guestC.selfId });
    } finally {
      clearInterval(pump);
      host.close();
      guestB.close();
      guestC.close();
    }
  });

  it('keeps an extra four-player runner free as bait and restarts balance after a permanent exit', async () => {
    const host = new TestClient(port);
    await host.open();
    host.send({ t: 'create', name: 'HOST' });
    await host.waitFor((m) => m.t === 'joined');
    host.send({ t: 'addBot' });
    host.send({ t: 'addBot' });
    host.send({ t: 'addBot' });
    await host.waitFor((m) => m.t === 'lobby' && m.players.length === 4);

    const cfg = shiftTestConfig();
    cfg.run.timerSec = 10;
    cfg.move.maxSpeed = 800;
    cfg.shift.formerGraceSec = 1;
    cfg.shift.duoFormerGraceSec = 1;
    host.send({ t: 'setMode', mode: 'shift' });
    host.send({ t: 'config', config: cfg });
    host.send({ t: 'start' });
    await host.waitFor((m) => m.t === 'started');
    const pump = setInterval(() => {
      host.send({ t: 'state', x: 2200, y: 1400, vx: 0, vy: 0, v: 0 });
    }, 40);
    host.send({ t: 'botsShout', on: true });

    try {
      const held = (await host.waitFor((m) => m.t === 'snap' && m.globe?.state === 'held', 6000)) as Snapshot;
      expect(held.globe?.requiredPlayers).toBe(2);
      expect(held.globe?.carriers).toHaveLength(2);
      expect(held.seekerId).toBe(host.selfId);
      const botRunners = held.players.filter((player) => player.id !== host.selfId && player.role === 'runner');
      expect(botRunners).toHaveLength(3);
      expect(botRunners.filter((player) => player.carrying === 'globe')).toHaveLength(2);
      const freeRunners = botRunners.filter((player) => player.carrying === null);
      expect(freeRunners).toHaveLength(1);

      // Do not silently turn the remaining match into a 3p/4p hybrid. Once the slot is really
      // gone, close the run so the next one can lock a coherent three-player profile.
      server.rooms.rooms.get(host.code)!.removePlayer(freeRunners[0].id);
      const ended = await host.waitFor((m) => m.t === 'ended', 1500);
      expect(ended).toMatchObject({
        t: 'ended',
        summary: { reason: 'insufficient-players', runPlayerCount: 4 },
      });
    } finally {
      clearInterval(pump);
      host.send({ t: 'botsShout', on: false });
      host.close();
    }
  });

  it('does not begin a new profile while a disconnected result-screen slot is reserved', async () => {
    const host = new TestClient(port);
    const guest = new TestClient(port);
    await Promise.all([host.open(), guest.open()]);
    host.send({ t: 'create', name: 'HOST' });
    await host.waitFor((m) => m.t === 'joined');
    guest.send({ t: 'join', code: host.code, name: 'GUEST' });
    await guest.waitFor((m) => m.t === 'joined');
    host.send({ t: 'setMode', mode: 'shift' });
    host.send({ t: 'config', config: shiftTestConfig() });
    host.send({ t: 'start' });
    const started = await host.waitFor((m) => m.t === 'started');
    expect(started).toMatchObject({ t: 'started', runPlayerCount: 2 });

    const room = server.rooms.rooms.get(host.code)!;
    room.endRun('timer', Date.now());
    await host.waitFor((m) => m.t === 'ended');
    guest.ws.terminate();
    await sleep(40);
    expect(room.players.get(guest.selfId)?.ws).toBeNull();

    const startsBefore = host.messages.filter((message) => message.t === 'started').length;
    host.send({ t: 'start' });
    const error = await host.waitFor((message) => message.t === 'error', 1500);
    expect(error).toMatchObject({ t: 'error' });
    if (error.t === 'error') expect(error.msg).toContain('재접속 대기');
    expect(host.messages.filter((message) => message.t === 'started')).toHaveLength(startsBefore);

    room.removePlayer(guest.selfId);
    host.close();
    guest.close();
  });

  it('hands a disconnected seeker to an active runner instead of stalling the run', async () => {
    const host = new TestClient(port);
    const guest = new TestClient(port);
    await Promise.all([host.open(), guest.open()]);
    host.send({ t: 'create', name: 'HOST' });
    await host.waitFor((m) => m.t === 'joined');
    guest.send({ t: 'join', code: host.code, name: 'GUEST' });
    await guest.waitFor((m) => m.t === 'joined');
    host.send({ t: 'setMode', mode: 'shift' });
    host.send({ t: 'config', config: shiftTestConfig() });
    host.send({ t: 'start' });
    await guest.waitFor((m) => m.t === 'snap' && m.seekerId === host.selfId);

    host.ws.terminate();
    const transfer = await guest.waitFor((m) => m.t === 'tag' && m.toId === guest.selfId, 1500);
    expect(transfer).toMatchObject({ fromId: host.selfId, toId: guest.selfId });
    const recovered = (await guest.waitFor(
      (m) => m.t === 'snap' && m.seekerId === guest.selfId,
      1500,
    )) as Snapshot;
    expect(recovered.players.find((p) => p.id === guest.selfId)?.role).toBe('seeker');

    // Once the reconnect reservation is actually removed, a two-player shift cannot leave the
    // survivor trapped as a loot-ineligible seeker for the rest of the timer.
    const room = server.rooms.rooms.get(guest.code)!;
    room.removePlayer(host.selfId);
    const ended = await guest.waitFor((m) => m.t === 'ended', 1500);
    expect(ended).toMatchObject({
      t: 'ended',
      summary: { mode: 'shift', reason: 'insufficient-players' },
    });

    guest.close();
  });
});
