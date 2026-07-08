// Room management + authoritative game state (librarian/loot/timer/score arrive in later phases).
// Player movement is client-authoritative: the server just relays positions in snapshots.
import type { WebSocket } from 'ws';
import { customAlphabet } from 'nanoid';
import { cloneConfig, defaultConfig, type GameConfig } from '../../shared/config';
import type { ClientMsg, ServerMsg, PlayerInfo, Snapshot, PlayerSnap, NoiseKind } from '../../shared/protocol';
import { entrance } from '../../shared/map';

const genCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ', 4);
const genId = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 8);

const TICK_MS = 1000 / 30;
const SNAP_MS = 1000 / 15;
const MAX_PLAYERS = 4;

export interface PlayerConn {
  id: string;
  name: string;
  bot: boolean;
  ws: WebSocket | null; // null for bots
  x: number;
  y: number;
  vx: number;
  vy: number;
  v: number;
  carrying: 'book' | 'globe' | null;
  arrested: boolean;
}

export class Room {
  code = genCode();
  config: GameConfig = cloneConfig(defaultConfig);
  players = new Map<string, PlayerConn>();
  hostId: string | null = null;
  phase: 'lobby' | 'running' | 'ended' = 'lobby';
  private tickTimer: NodeJS.Timeout | null = null;
  private snapAcc = 0;
  private startedAt = 0;

  constructor(private onEmpty: (room: Room) => void) {}

  get infos(): PlayerInfo[] {
    return [...this.players.values()].map((p) => ({ id: p.id, name: p.name, bot: p.bot }));
  }

  addPlayer(ws: WebSocket | null, name: string, bot = false): PlayerConn | null {
    if (this.players.size >= MAX_PLAYERS) return null;
    const p: PlayerConn = {
      id: genId(),
      name,
      bot,
      ws,
      x: entrance.x,
      y: entrance.y,
      vx: 0,
      vy: 0,
      v: 0,
      carrying: null,
      arrested: false,
    };
    this.players.set(p.id, p);
    if (!bot && this.hostId === null) this.hostId = p.id;
    this.broadcastLobby();
    return p;
  }

  removePlayer(id: string): void {
    this.players.delete(id);
    if (this.hostId === id) {
      const nextHuman = [...this.players.values()].find((p) => !p.bot);
      this.hostId = nextHuman?.id ?? null;
    }
    const humans = [...this.players.values()].filter((p) => !p.bot);
    if (humans.length === 0) {
      this.stop();
      this.onEmpty(this);
      return;
    }
    this.broadcastLobby();
  }

  handleMsg(p: PlayerConn, msg: ClientMsg): void {
    switch (msg.t) {
      case 'state':
        p.x = msg.x;
        p.y = msg.y;
        p.vx = msg.vx;
        p.vy = msg.vy;
        p.v = Math.min(1, Math.max(0, msg.v));
        break;
      case 'noise':
        this.onNoise(msg.x, msg.y, msg.loudness, msg.kind, p.id);
        break;
      case 'domino':
        // relay trigger only — each client replays the cascade with local physics
        this.broadcast({ t: 'domino', rowId: msg.rowId, index: msg.index, dir: msg.dir, by: p.id });
        break;
      case 'start':
        if (p.id === this.hostId && this.phase !== 'running') this.startRun();
        break;
      case 'config':
        if (p.id === this.hostId) {
          this.config = msg.config;
          this.broadcast({ t: 'config', config: this.config });
        }
        break;
      case 'addBot':
        if (p.id === this.hostId && this.phase === 'lobby') this.addPlayer(null, `봇${this.players.size}`, true);
        break;
      case 'botsShout':
        // Phase 4: force all bots to shout (co-op lift testing)
        this.botsShouting = msg.on;
        break;
      case 'respawned':
        p.arrested = false;
        break;
    }
  }

  botsShouting = false;

  // Discrete noise event: relay to everyone; the librarian AI consumes it (Phase 3).
  onNoise(x: number, y: number, loudness: number, kind: NoiseKind, by: string): void {
    this.broadcast({ t: 'noise', x, y, loudness: Math.min(1, Math.max(0, loudness)), kind, by });
  }

  startRun(): void {
    this.phase = 'running';
    this.startedAt = Date.now();
    for (const p of this.players.values()) {
      p.arrested = false;
      p.carrying = null;
    }
    this.broadcast({ t: 'started', at: this.startedAt });
    if (!this.tickTimer) {
      let last = Date.now();
      this.tickTimer = setInterval(() => {
        const now = Date.now();
        const dt = (now - last) / 1000;
        last = now;
        this.tick(dt, now);
      }, TICK_MS);
    }
  }

  private tick(dtSec: number, nowMs: number): void {
    if (this.phase !== 'running') return;
    // (Phase 3+: librarian AI, arrests, loot, lift, spike detection hook in here)
    this.snapAcc += dtSec * 1000;
    if (this.snapAcc >= SNAP_MS) {
      this.snapAcc = 0;
      this.broadcast(this.makeSnapshot(nowMs));
    }
  }

  makeSnapshot(nowMs: number): Snapshot {
    const players: PlayerSnap[] = [...this.players.values()].map((p) => ({
      id: p.id,
      x: p.x,
      y: p.y,
      vx: p.vx,
      vy: p.vy,
      v: p.v,
      carrying: p.carrying,
      arrested: p.arrested,
    }));
    return {
      t: 'snap',
      at: nowMs,
      players,
      lib: null,
      books: [],
      globe: null,
      remainSec: Math.max(0, this.config.run.timerSec - (nowMs - this.startedAt) / 1000),
      score: 0,
      phase: this.phase,
    };
  }

  broadcast(msg: ServerMsg): void {
    const raw = JSON.stringify(msg);
    for (const p of this.players.values()) {
      if (p.ws && p.ws.readyState === p.ws.OPEN) p.ws.send(raw);
    }
  }

  broadcastLobby(): void {
    this.broadcast({ t: 'lobby', players: this.infos, hostId: this.hostId ?? '' });
  }

  stop(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
  }
}

export class RoomManager {
  rooms = new Map<string, Room>();

  handleConnection(ws: WebSocket): void {
    let room: Room | null = null;
    let player: PlayerConn | null = null;

    ws.on('message', (data) => {
      let msg: ClientMsg | null = null;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (!msg) return;

      if (msg.t === 'create' && !room) {
        const r = new Room((empty) => this.rooms.delete(empty.code));
        this.rooms.set(r.code, r);
        room = r;
        player = r.addPlayer(ws, sanitizeName(msg.name))!;
        send(ws, { t: 'joined', code: r.code, selfId: player.id, players: r.infos, hostId: r.hostId!, config: r.config });
        r.broadcastLobby();
        return;
      }
      if (msg.t === 'join' && !room) {
        const r = this.rooms.get(msg.code.toUpperCase());
        if (!r) return send(ws, { t: 'error', msg: '방을 찾을 수 없습니다: ' + msg.code });
        const p = r.addPlayer(ws, sanitizeName(msg.name));
        if (!p) return send(ws, { t: 'error', msg: '방이 가득 찼습니다 (최대 4인)' });
        room = r;
        player = p;
        send(ws, { t: 'joined', code: r.code, selfId: p.id, players: r.infos, hostId: r.hostId!, config: r.config });
        r.broadcastLobby();
        return;
      }
      if (room && player) room.handleMsg(player, msg);
    });

    ws.on('close', () => {
      if (room && player) room.removePlayer(player.id);
    });
  }
}

function sanitizeName(name: string): string {
  const n = String(name).trim().slice(0, 12);
  return n.length > 0 ? n : '플레이어';
}

function send(ws: WebSocket, msg: ServerMsg): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}
