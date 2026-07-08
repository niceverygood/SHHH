// Headless integration (Phase 6 gate): JSONL telemetry (V series, spike, arrest events), spike detection
// with 3 shouting humans, /api/sessions listing + download, survey POST, ADMIN_TOKEN guard.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { bootServer, TestClient, sleep } from './helpers';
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
  it('records V series + collective spike, exposes JSONL via API, stores surveys', async () => {
    const clients = [new TestClient(port), new TestClient(port), new TestClient(port)];
    await Promise.all(clients.map((c) => c.open()));
    const [a, b, c] = clients;
    a.send({ t: 'create', name: 'A' });
    await a.waitFor((m) => m.t === 'joined');
    b.send({ t: 'join', code: a.code, name: 'B' });
    c.send({ t: 'join', code: a.code, name: 'C' });
    await Promise.all([b.waitFor((m) => m.t === 'joined'), c.waitFor((m) => m.t === 'joined')]);

    // short run + parked librarian (no arrests polluting the test)
    const cfg = cloneConfig(defaultConfig);
    cfg.run.timerSec = 3;
    cfg.librarian.patrolSpeed = 0;
    cfg.librarian.investigateSpeed = 0;
    a.send({ t: 'config', config: cfg });
    a.send({ t: 'start' });
    await a.waitFor((m) => m.t === 'started');

    // all three humans shout simultaneously -> one collective spike (refractory blocks repeats)
    const pumps = clients.map((cl, i) =>
      setInterval(() => cl.send({ t: 'state', x: 600 + i * 50, y: 900, vx: 0, vy: 0, v: 0.9 }), 60),
    );
    const ended = await a.waitFor((m) => m.t === 'ended', 8000);
    pumps.forEach(clearInterval);
    if (ended.t !== 'ended') throw new Error('unreachable');

    expect(ended.summary.reason).toBe('timer');
    expect(ended.summary.spikeTimesSec.length).toBeGreaterThanOrEqual(1);
    expect(ended.summary.spikesPer10Min).toBeGreaterThan(0);
    expect(ended.summary.vSeries.length).toBeGreaterThan(2);
    expect(Math.max(...ended.summary.vSeries)).toBeGreaterThan(0.8);

    // sessions API: list + download JSONL
    const list = (await (await fetch(`http://localhost:${port}/api/sessions`)).json()) as Array<{ id: string }>;
    expect(list.some((s) => s.id === ended.summary.sessionId)).toBe(true);

    const jsonl = await (await fetch(`http://localhost:${port}/api/sessions/${ended.summary.sessionId}`)).text();
    const lines = jsonl.trim().split('\n').map((l) => JSON.parse(l));
    expect(lines.find((l) => l.type === 'meta')?.code).toBe(a.code);
    const vLines = lines.filter((l) => l.type === 'v');
    expect(vLines.length).toBeGreaterThan(10); // ~10Hz over 3s
    expect(Object.keys(vLines[vLines.length - 1].vols).length).toBe(3);
    expect(lines.some((l) => l.type === 'spike')).toBe(true);
    expect(lines.some((l) => l.type === 'end')).toBe(true);

    // survey POST appends to the session file
    const res = await fetch(`http://localhost:${port}/api/survey`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: ended.summary.sessionId,
        playerId: a.selfId,
        clipMoment: '지구본 떨어뜨렸을 때 다같이 비명',
        fun: 5,
      }),
    });
    expect(res.status).toBe(200);
    const jsonl2 = fs.readFileSync(path.join(dataDir, ended.summary.sessionId + '.jsonl'), 'utf8');
    expect(jsonl2).toContain('"type":"survey"');
    expect(jsonl2).toContain('비명');

    clients.forEach((cl) => cl.close());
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
