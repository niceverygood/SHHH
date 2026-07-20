// Headless integration (Phase 6 gate): JSONL telemetry, spike detection, session APIs, and survey persistence.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { bootServer, TestClient } from './helpers';
import type { GameServer } from '../server/src/app';
import { cloneConfig, defaultConfig } from '../shared/config';

let server: GameServer;
let port: number;
let dataDir: string;

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shhh-telemetry-'));
  process.env.DATA_DIR = dataDir;
  ({ server, port } = await bootServer());
});

afterAll(async () => {
  await server.close();
  delete process.env.DATA_DIR;
  delete process.env.ADMIN_TOKEN;
});

describe('telemetry + logs API', () => {
  it('exposes a lightweight health endpoint with room/player counts', async () => {
    const empty = (await (await fetch(`http://localhost:${port}/api/health`)).json()) as {
      ok: boolean;
      rooms: number;
      maxRooms: number;
      roomCapacityUsed: number;
      players: number;
      connectedPlayers: number;
      reconnectingPlayers: number;
      openPlayerSlots: number;
      replaceablePlayerSlots: number;
      fullRooms: number;
      adminTokenEnabled: boolean;
      telemetry: {
        writable: boolean;
        sessionCount: number;
        latestSession: { bytes: number; mtime: string } | null;
        error: string | null;
      };
      warnings: string[];
      maxRoomAgeSec: number;
      maxRoomIdleSec: number;
      reconnectGraceMs: number;
      roomIdleTtlMs: number;
      roomIdleSweepMs: number;
      roomsDetail: Array<{ ageSec: number; idleSec: number; openSlots: number; replaceableSlots: number; full: boolean }>;
      byPhase: { lobby: number; running: number; ended: number };
      uptimeSec: number;
    };
    expect(empty.ok).toBe(true);
    expect(empty.rooms).toBe(0);
    expect(empty.maxRooms).toBeGreaterThanOrEqual(1);
    expect(empty.roomCapacityUsed).toBe(0);
    expect(empty.players).toBe(0);
    expect(empty.connectedPlayers).toBe(0);
    expect(empty.reconnectingPlayers).toBe(0);
    expect(empty.openPlayerSlots).toBe(0);
    expect(empty.replaceablePlayerSlots).toBe(0);
    expect(empty.fullRooms).toBe(0);
    expect(empty.adminTokenEnabled).toBe(false);
    expect(empty.telemetry.writable).toBe(true);
    expect(empty.telemetry.sessionCount).toBe(0);
    expect(empty.telemetry.latestSession).toBeNull();
    expect(empty.telemetry.error).toBeNull();
    expect(empty.warnings).toContain('admin-token-disabled');
    expect(empty.maxRoomAgeSec).toBe(0);
    expect(empty.maxRoomIdleSec).toBe(0);
    expect(empty.reconnectGraceMs).toBeGreaterThanOrEqual(10);
    expect(empty.roomIdleTtlMs).toBeGreaterThanOrEqual(1000);
    expect(empty.roomIdleSweepMs).toBeGreaterThanOrEqual(1000);
    expect(empty.roomsDetail).toEqual([]);
    expect(empty.byPhase).toEqual({ lobby: 0, running: 0, ended: 0 });
    expect(empty.uptimeSec).toBeGreaterThanOrEqual(0);

    const a = new TestClient(port);
    const b = new TestClient(port);
    await Promise.all([a.open(), b.open()]);
    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code: a.code, name: 'B' });
    await b.waitFor((m) => m.t === 'joined');

    const active = (await (await fetch(`http://localhost:${port}/api/health`)).json()) as {
      ok: boolean;
      rooms: number;
      maxRooms: number;
      roomCapacityUsed: number;
      players: number;
      totalPlayers: number;
      connectedPlayers: number;
      connectedHumans: number;
      bots: number;
      openPlayerSlots: number;
      replaceablePlayerSlots: number;
      fullRooms: number;
      adminTokenEnabled: boolean;
      telemetry: {
        writable: boolean;
        sessionCount: number;
        latestSession: { bytes: number; mtime: string } | null;
        error: string | null;
      };
      warnings: string[];
      maxRoomAgeSec: number;
      maxRoomIdleSec: number;
      reconnectGraceMs: number;
      roomIdleTtlMs: number;
      roomIdleSweepMs: number;
      roomsDetail: Array<{
        phase: 'lobby' | 'running' | 'ended';
        connectedPlayers: number;
        totalPlayers: number;
        maxPlayers: number;
        reconnectingPlayers: number;
        openSlots: number;
        replaceableSlots: number;
        full: boolean;
        ageSec: number;
        idleSec: number;
      }>;
      byPhase: { lobby: number; running: number; ended: number };
    };
    expect(active.ok).toBe(true);
    expect(active.rooms).toBeGreaterThanOrEqual(1);
    expect(active.maxRooms).toBeGreaterThanOrEqual(active.rooms);
    expect(active.roomCapacityUsed).toBeGreaterThan(0);
    expect(active.roomCapacityUsed).toBeLessThanOrEqual(1);
    expect(active.players).toBeGreaterThanOrEqual(2);
    expect(active.totalPlayers).toBeGreaterThanOrEqual(2);
    expect(active.connectedPlayers).toBeGreaterThanOrEqual(2);
    expect(active.connectedHumans).toBeGreaterThanOrEqual(2);
    expect(active.bots).toBe(0);
    expect(active.openPlayerSlots).toBeGreaterThanOrEqual(2);
    expect(active.replaceablePlayerSlots).toBe(0);
    expect(active.fullRooms).toBe(0);
    expect(active.adminTokenEnabled).toBe(false);
    expect(active.telemetry.writable).toBe(true);
    expect(active.telemetry.sessionCount).toBeGreaterThanOrEqual(0);
    expect(active.warnings).toContain('admin-token-disabled');
    expect(active.maxRoomAgeSec).toBeGreaterThanOrEqual(0);
    expect(active.maxRoomIdleSec).toBeGreaterThanOrEqual(0);
    expect(active.reconnectGraceMs).toBeGreaterThanOrEqual(10);
    expect(active.roomIdleTtlMs).toBeGreaterThanOrEqual(1000);
    expect(active.roomIdleSweepMs).toBeGreaterThanOrEqual(1000);
    expect(active.roomsDetail.some((room) => 'code' in room)).toBe(false);
    expect(active.roomsDetail.some((room) => room.connectedPlayers >= 2)).toBe(true);
    expect(active.roomsDetail.some((room) => room.maxPlayers === 4 && room.openSlots >= 2 && !room.full)).toBe(true);
    expect(active.byPhase.lobby).toBeGreaterThanOrEqual(1);

    await new Promise((r) => setTimeout(r, 1100));
    const idleBefore = (await (await fetch(`http://localhost:${port}/api/health`)).json()) as {
      roomsDetail: Array<{ connectedPlayers: number; idleSec: number }>;
    };
    expect(idleBefore.roomsDetail.find((room) => room.connectedPlayers >= 2)?.idleSec).toBeGreaterThanOrEqual(1);
    a.send({ t: 'selectMap', mapId: 'office' });
    await a.waitFor((m) => m.t === 'lobby' && m.mapId === 'office');
    const idleAfter = (await (await fetch(`http://localhost:${port}/api/health`)).json()) as {
      roomsDetail: Array<{ connectedPlayers: number; idleSec: number }>;
    };
    expect(idleAfter.roomsDetail.find((room) => room.connectedPlayers >= 2)?.idleSec).toBeLessThanOrEqual(1);

    a.close();
    b.close();
  });

  it('reports full rooms with replaceable bot or reconnect slots for join troubleshooting', async () => {
    const clients = [new TestClient(port), new TestClient(port), new TestClient(port)];
    await Promise.all(clients.map((client) => client.open()));
    const [host, guest, late] = clients;

    host.send({ t: 'create', name: 'DiagHost', clientId: 'diag-slot-host' });
    await host.waitFor((m) => m.t === 'joined');
    guest.send({ t: 'join', code: host.code, name: 'DiagGuest', clientId: 'diag-slot-guest' });
    await guest.waitFor((m) => m.t === 'joined');
    host.send({ t: 'addBot' });
    host.send({ t: 'addBot' });
    await host.waitFor((m) => m.t === 'lobby' && m.players.length === 4 && m.players.filter((p) => p.bot).length === 2);

    const fullWithBots = (await (await fetch(`http://localhost:${port}/api/health`)).json()) as {
      fullRooms: number;
      replaceablePlayerSlots: number;
      roomsDetail: Array<{ full: boolean; openSlots: number; replaceableSlots: number }>;
    };
    expect(fullWithBots.fullRooms).toBeGreaterThanOrEqual(1);
    expect(fullWithBots.replaceablePlayerSlots).toBeGreaterThanOrEqual(2);
    expect(fullWithBots.roomsDetail.some((room) => room.full && room.openSlots === 0 && room.replaceableSlots >= 2)).toBe(true);

    late.send({ t: 'join', code: host.code, name: 'DiagLate', clientId: 'diag-slot-late' });
    await late.waitFor((m) => m.t === 'joined' && m.players.filter((p) => p.bot).length === 1);
    guest.close();
    await guest.waitClosed();
    await new Promise((resolve) => setTimeout(resolve, 120));

    const withReconnect = (await (await fetch(`http://localhost:${port}/api/health`)).json()) as {
      reconnectingPlayers: number;
      replaceablePlayerSlots: number;
      roomsDetail: Array<{ reconnectingPlayers: number; replaceableSlots: number }>;
    };
    expect(withReconnect.reconnectingPlayers).toBeGreaterThanOrEqual(1);
    expect(withReconnect.replaceablePlayerSlots).toBeGreaterThanOrEqual(2);
    expect(withReconnect.roomsDetail.some((room) => room.reconnectingPlayers >= 1 && room.replaceableSlots >= 2)).toBe(true);

    host.close();
    late.close();
  });

  it('records V series + collective spike, exposes JSONL via API, stores surveys', async () => {
    const clients = [new TestClient(port), new TestClient(port), new TestClient(port)];
    await Promise.all(clients.map((client) => client.open()));
    const [a, b, c] = clients;
    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code: a.code, name: 'B' });
    c.send({ t: 'join', code: a.code, name: 'C' });
    await Promise.all([b.waitFor((m) => m.t === 'joined'), c.waitFor((m) => m.t === 'joined')]);

    const cfg = cloneConfig(defaultConfig);
    cfg.run.timerSec = 3;
    cfg.librarian.patrolSpeed = 0;
    cfg.librarian.investigateSpeed = 0;
    cfg.librarian.chaseEnabled = false;
    a.send({ t: 'config', config: cfg });
    a.send({ t: 'start' });
    await a.waitFor((m) => m.t === 'started');
    a.send({ t: 'markClip' });
    a.send({ t: 'markClip' }); // same-player spam should be cooldown-limited

    const pumps = clients.map((client, i) =>
      setInterval(() => client.send({ t: 'state', x: 600 + i * 50, y: 900, vx: 0, vy: 0, v: 0.9 }), 60),
    );
    const ended = await a.waitFor((m) => m.t === 'ended', 8000);
    pumps.forEach(clearInterval);
    if (ended.t !== 'ended') throw new Error('unreachable');

    expect(ended.summary.reason).toBe('timer');
    expect(ended.summary.spikeTimesSec.length).toBeGreaterThanOrEqual(1);
    expect(ended.summary.spikesPer10Min).toBeGreaterThan(0);
    expect(ended.summary.vSeries.length).toBeGreaterThan(2);
    expect(Math.max(...ended.summary.vSeries)).toBeGreaterThan(0.8);

    expect(ended.summary.awards.some((award) => award.title === '소음기계')).toBe(true);
    const spikeClips = ended.summary.clipMoments.filter((clip) => clip.label.includes('스파이크'));
    expect(spikeClips.length).toBe(ended.summary.spikeTimesSec.length);
    const manualClips = ended.summary.clipMoments.filter((clip) => clip.label.includes('수동 클립 마크'));
    expect(manualClips).toHaveLength(1);

    const list = (await (await fetch(`http://localhost:${port}/api/sessions`)).json()) as Array<{ id: string }>;
    expect(list.some((session) => session.id === ended.summary.sessionId)).toBe(true);

    const jsonl = await (await fetch(`http://localhost:${port}/api/sessions/${ended.summary.sessionId}`)).text();
    const lines = jsonl.trim().split('\n').map((line) => JSON.parse(line));
    expect(lines.find((line) => line.type === 'meta')?.code).toBe(a.code);
    const vLines = lines.filter((line) => line.type === 'v');
    expect(vLines.length).toBeGreaterThan(10);
    expect(Object.keys(vLines[vLines.length - 1].vols).length).toBe(3);
    expect(lines.some((line) => line.type === 'spike')).toBe(true);
    expect(lines.filter((line) => line.type === 'gevent' && line.ev?.kind === 'clipmark')).toHaveLength(1);
    expect(lines.some((line) => line.type === 'end')).toBe(true);

    const res = await fetch(`http://localhost:${port}/api/survey`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: ended.summary.sessionId,
        playerId: a.selfId,
        clipMoment: '지구본 떨어졌을 때 다같이 비명',
        fun: 5,
      }),
    });
    expect(res.status).toBe(200);
    const jsonl2 = fs.readFileSync(path.join(dataDir, ended.summary.sessionId + '.jsonl'), 'utf8');
    expect(jsonl2).toContain('"type":"survey"');
    expect(jsonl2).toContain('비명');

    const healthAfterRun = (await (await fetch(`http://localhost:${port}/api/health`)).json()) as {
      telemetry: { sessionCount: number; latestSession: { bytes: number; mtime: string; id?: string } | null };
    };
    expect(healthAfterRun.telemetry.sessionCount).toBeGreaterThanOrEqual(1);
    expect(healthAfterRun.telemetry.latestSession).toMatchObject({
      bytes: expect.any(Number),
      mtime: expect.any(String),
    });
    expect(healthAfterRun.telemetry.latestSession?.bytes).toBeGreaterThan(0);
    expect(healthAfterRun.telemetry.latestSession).not.toHaveProperty('id');

    clients.forEach((client) => client.close());
  });

  it('ADMIN_TOKEN guards session reads when set', async () => {
    process.env.ADMIN_TOKEN = 'sekrit';
    const noAuth = await fetch(`http://localhost:${port}/api/sessions`);
    expect(noAuth.status).toBe(401);
    const withAuth = await fetch(`http://localhost:${port}/api/sessions`, {
      headers: { 'x-admin-token': 'sekrit' },
    });
    expect(withAuth.status).toBe(200);
    delete process.env.ADMIN_TOKEN;
  });
});
