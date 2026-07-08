// Room management + authoritative game state (librarian/loot/timer/score arrive in later phases).
// Player movement is client-authoritative: the server just relays positions in snapshots.
import type { WebSocket } from 'ws';
import { customAlphabet } from 'nanoid';
import { cloneConfig, defaultConfig, type GameConfig } from '../../shared/config';
import type { ClientMsg, ServerMsg, PlayerInfo, Snapshot, PlayerSnap, NoiseKind } from '../../shared/protocol';
import { entrance, patrolWaypoints, bookSpawns, globeSpawn, exitZone, pointInRect } from '../../shared/map';
import { createLibrarian, librarianStep, type LibrarianState, type HeardSound } from '../../shared/logic/librarian';
import { liftersInZone, stepLiftCharge, stepCarryDrop, carryCentroid } from '../../shared/logic/lift';
import { propulsionSpeed } from '../../shared/logic/propulsion';
import { SpikeDetector, spikeMinPlayers } from '../../shared/logic/spike';
import { SessionLog } from './telemetry';
import type { EndSummary, BookSnap, GlobeSnap } from '../../shared/protocol';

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
  graceUntil: number; // ms clock — arrest immunity (respawn grace)
  heldBookId: number | null;
  brain?: BotBrain; // present only for bots
}

// Wandering bot with a random volume pattern (self-verification harness; ghosts through shelves on purpose).
interface BotBrain {
  targetX: number;
  targetY: number;
  mode: 'quiet' | 'talk' | 'shout';
  remain: number; // sec left in current mode
}

export class Room {
  code = genCode();
  config: GameConfig = cloneConfig(defaultConfig);
  players = new Map<string, PlayerConn>();
  hostId: string | null = null;
  phase: 'lobby' | 'running' | 'ended' = 'lobby';
  lib: LibrarianState | null = null;
  books: Array<{ id: number; x: number; y: number; state: 'floor' | 'held' | 'banked'; holder: string | null }> = [];
  globe = {
    x: globeSpawn.x,
    y: globeSpawn.y,
    state: 'idle' as 'idle' | 'held' | 'banked',
    charge: 0,
    carriers: [] as string[],
    belowTalk: new Map<string, number>(),
  };
  score = 0;
  private spikes = new SpikeDetector();
  private log: SessionLog | null = null;
  private vLogAcc = 0; // 10Hz downsampled V time series
  private vSeriesAcc = 0; // 2Hz group-max V for the end-screen sparkline
  private vSeries: number[] = [];
  private recentSounds: Array<HeardSound & { at: number }> = [];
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
      graceUntil: 0,
      heldBookId: null,
    };
    if (bot) p.brain = { targetX: entrance.x, targetY: entrance.y, mode: 'quiet', remain: 1 };
    this.players.set(p.id, p);
    if (!bot && this.hostId === null) this.hostId = p.id;
    this.broadcastLobby();
    return p;
  }

  removePlayer(id: string): void {
    const leaving = this.players.get(id);
    if (leaving?.carrying) this.dropCarried(leaving, Date.now());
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
        p.graceUntil = Date.now() + this.config.arrest.graceSec * 1000; // post-respawn immunity
        break;
    }
  }

  botsShouting = false;

  // Discrete noise event: relay to everyone AND feed the librarian's ears.
  onNoise(x: number, y: number, loudness: number, kind: NoiseKind, by: string): void {
    const L = Math.min(1, Math.max(0, loudness));
    this.recentSounds.push({ x, y, loudness: L, at: Date.now() });
    if (this.phase === 'running') {
      this.log?.write({ type: 'noise', t: this.tSec(), x, y, loudness: L, kind, by });
    }
    this.broadcast({ t: 'noise', x, y, loudness: L, kind, by });
  }

  private tSec(): number {
    return Math.round(((Date.now() - this.startedAt) / 1000) * 100) / 100;
  }

  startRun(): void {
    this.phase = 'running';
    this.startedAt = Date.now();
    this.lib = createLibrarian(patrolWaypoints);
    this.recentSounds = [];
    this.books = bookSpawns.map((b, i) => ({ id: i, x: b.x, y: b.y, state: 'floor', holder: null }));
    this.globe = { x: globeSpawn.x, y: globeSpawn.y, state: 'idle', charge: 0, carriers: [], belowTalk: new Map() };
    this.score = 0;
    this.arrests = 0;
    this.spikes = new SpikeDetector();
    this.vSeries = [];
    this.log?.close();
    this.log = new SessionLog(`${this.code}-${this.startedAt}`);
    this.log.write({
      type: 'meta',
      code: this.code,
      startedAt: this.startedAt,
      players: this.infos,
      config: this.config,
    });
    for (const p of this.players.values()) {
      p.arrested = false;
      p.carrying = null;
      p.heldBookId = null;
      p.graceUntil = 0;
      if (p.brain) {
        p.x = entrance.x;
        p.y = entrance.y;
        p.v = 0;
      }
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

    this.updateBots(dtSec);

    // continuous voice noise: every player's V at their position feeds the librarian
    for (const p of this.players.values()) {
      if (!p.arrested && p.v > 0.02) {
        this.recentSounds.push({ x: p.x, y: p.y, loudness: p.v, at: nowMs });
      }
    }
    const memMs = this.config.librarian.soundMemorySec * 1000;
    this.recentSounds = this.recentSounds.filter((s) => nowMs - s.at <= memMs);

    if (this.lib) {
      this.lib = librarianStep(this.lib, this.recentSounds, dtSec, this.config, patrolWaypoints);
      // arrest on contact (server authority)
      for (const p of this.players.values()) {
        if (p.arrested || nowMs < p.graceUntil) continue;
        if (Math.hypot(p.x - this.lib.x, p.y - this.lib.y) <= this.config.librarian.arrestRadius + this.config.world.playerRadius) {
          this.arrest(p, nowMs);
        }
      }
    }

    this.updateLoot(dtSec, nowMs);
    this.updateTelemetry(dtSec, nowMs);

    // run end conditions: timer or heavy loot banked
    if ((nowMs - this.startedAt) / 1000 >= this.config.run.timerSec) this.endRun('timer', nowMs);

    this.snapAcc += dtSec * 1000;
    if (this.snapAcc >= SNAP_MS) {
      this.snapAcc = 0;
      this.broadcast(this.makeSnapshot(nowMs));
    }
  }

  private updateBots(dtSec: number): void {
    for (const p of this.players.values()) {
      const b = p.brain;
      if (!b || p.arrested) continue;
      // volume pattern state machine (or forced full shout for lift testing)
      b.remain -= dtSec;
      if (this.botsShouting) {
        p.v = 0.9;
      } else {
        if (b.remain <= 0) {
          const r = Math.random();
          if (r < 0.55) (b.mode = 'quiet'), (b.remain = 2 + Math.random() * 3);
          else if (r < 0.92) (b.mode = 'talk'), (b.remain = 1 + Math.random() * 2);
          else (b.mode = 'shout'), (b.remain = 0.5 + Math.random() * 0.5);
        }
        p.v = b.mode === 'quiet' ? 0.05 : b.mode === 'talk' ? 0.5 : 0.85;
      }
      // steering: shout-mode bots converge on the globe (usable as lift crew), else wander
      if (this.botsShouting) {
        const dest = this.globe.state === 'held' && p.carrying === 'globe'
          ? { x: exitZone.x + exitZone.w / 2, y: exitZone.y + exitZone.h / 2 }
          : { x: this.globe.x, y: this.globe.y };
        b.targetX = dest.x;
        b.targetY = dest.y;
      } else if (Math.hypot(b.targetX - p.x, b.targetY - p.y) < 30) {
        b.targetX = 150 + Math.random() * 2100;
        b.targetY = 150 + Math.random() * 1300;
      }
      let speed = propulsionSpeed(p.v, this.config.move);
      if (p.carrying === 'globe') speed *= this.config.lift.carrySpeedFactor;
      const dx = b.targetX - p.x;
      const dy = b.targetY - p.y;
      const d = Math.hypot(dx, dy);
      if (d > 20 && speed > 0) {
        // bots ghost through shelves — greybox tradeoff, they only exist for harness testing
        p.x += (dx / d) * speed * dtSec;
        p.y += (dy / d) * speed * dtSec;
        p.vx = (dx / d) * speed;
        p.vy = (dy / d) * speed;
      } else {
        p.vx = 0;
        p.vy = 0;
      }
    }
  }

  private updateLoot(dtSec: number, nowMs: number): void {
    const inExit = (x: number, y: number) => pointInRect({ x, y }, exitZone);

    // light books: walk-over pickup (one per player), auto-bank in the exit zone
    for (const p of this.players.values()) {
      if (p.arrested) continue;
      if (!p.carrying) {
        for (const b of this.books) {
          if (b.state !== 'floor') continue;
          if (Math.hypot(b.x - p.x, b.y - p.y) <= this.config.world.pickupRadius) {
            b.state = 'held';
            b.holder = p.id;
            p.carrying = 'book';
            p.heldBookId = b.id;
            break;
          }
        }
      } else if (p.carrying === 'book' && inExit(p.x, p.y)) {
        const b = this.books.find((bk) => bk.id === p.heldBookId);
        if (b) {
          b.state = 'banked';
          b.holder = null;
        }
        p.carrying = null;
        p.heldBookId = null;
        this.score += this.config.run.lightBookScore;
      }
    }
    // held books track their holder (so an arrest drop lands at the right spot)
    for (const b of this.books) {
      if (b.state === 'held' && b.holder) {
        const holder = this.players.get(b.holder);
        if (holder) {
          b.x = holder.x;
          b.y = holder.y;
        }
      }
    }

    // golden globe: co-op lift
    const g = this.globe;
    if (g.state === 'idle') {
      const cands = [...this.players.values()].map((p) => ({
        id: p.id,
        x: p.x,
        y: p.y,
        v: p.v,
        arrested: p.arrested,
        carrying: p.carrying !== null,
      }));
      const lifters = liftersInZone(cands, g, this.config);
      const r = stepLiftCharge(g.charge, lifters.length, dtSec, this.config);
      g.charge = r.charge;
      if (r.lifted) {
        g.state = 'held';
        g.carriers = lifters.map((l) => l.id);
        g.belowTalk = new Map();
        for (const l of lifters) {
          const p = this.players.get(l.id)!;
          p.carrying = 'globe';
        }
      }
    } else if (g.state === 'held') {
      const carriers = g.carriers
        .map((id) => this.players.get(id))
        .filter((p): p is PlayerConn => !!p);
      if (carriers.length < this.config.lift.players) {
        this.dropGlobe(carriers, nowMs);
        return;
      }
      const c = carryCentroid(carriers);
      g.x = c.x;
      g.y = c.y;
      const dropCheck = stepCarryDrop(
        g.belowTalk,
        carriers.map((p) => ({ id: p.id, v: p.v, arrested: p.arrested })),
        dtSec,
        this.config,
      );
      if (dropCheck.drop) {
        this.dropGlobe(carriers, nowMs);
        return;
      }
      if (inExit(g.x, g.y)) {
        g.state = 'banked';
        for (const p of carriers) p.carrying = null;
        g.carriers = [];
        this.score += this.config.run.globeScore;
        this.endRun('globe-banked', nowMs);
      }
    }
  }

  private updateTelemetry(dtSec: number, nowMs: number): void {
    const tSec = (nowMs - this.startedAt) / 1000;
    // spikes count humans only — bot volume patterns must not pollute the laughter proxy.
    const humans = [...this.players.values()].filter((p) => !p.bot);
    const vols = humans.map((p) => ({ id: p.id, v: p.v }));
    const fired = this.spikes.update(tSec, vols, spikeMinPlayers(humans.length, this.config), this.config);
    if (fired) {
      // deliberately NO in-game indication (would contaminate behavior) — end screen only
      this.log?.write({ type: 'spike', t: this.tSec() });
    }

    this.vLogAcc += dtSec;
    if (this.vLogAcc >= 0.1) {
      this.vLogAcc = 0;
      const volsAll: Record<string, number> = {};
      for (const p of this.players.values()) volsAll[p.id] = Math.round(p.v * 1000) / 1000;
      this.log?.write({ type: 'v', t: this.tSec(), vols: volsAll });
    }
    this.vSeriesAcc += dtSec;
    if (this.vSeriesAcc >= 0.5) {
      this.vSeriesAcc = 0;
      this.vSeries.push(Math.round(Math.max(0, ...vols.map((x) => x.v)) * 1000) / 1000);
    }
  }

  // The designed catastrophe: dropping the globe is a loudness-1.0 discrete noise event.
  private dropGlobe(carriers: PlayerConn[], nowMs: number): void {
    const g = this.globe;
    g.state = 'idle';
    g.charge = 0;
    for (const p of carriers) if (p.carrying === 'globe') p.carrying = null;
    g.carriers = [];
    g.belowTalk = new Map();
    this.onNoise(g.x, g.y, this.config.lift.dropCrashLoudness, 'drop', 'server');
  }

  endedAt = 0;

  endRun(reason: 'timer' | 'globe-banked', nowMs: number): void {
    if (this.phase !== 'running') return;
    this.phase = 'ended';
    this.endedAt = nowMs;
    const summary = this.makeSummary(reason, nowMs);
    this.log?.write({ type: 'end', t: this.tSec(), summary });
    this.log?.close();
    this.log = null;
    this.broadcast(this.makeSnapshot(nowMs));
    this.broadcast({ t: 'ended', summary });
  }

  protected makeSummary(reason: 'timer' | 'globe-banked', nowMs: number): EndSummary {
    const durationSec = (nowMs - this.startedAt) / 1000;
    return {
      sessionId: this.code + '-' + this.startedAt,
      score: this.score,
      arrests: this.arrests,
      spikeTimesSec: this.spikes.spikeTimesSec.map((t) => Math.round(t * 10) / 10),
      spikesPer10Min: durationSec > 0 ? (this.spikes.spikeTimesSec.length / durationSec) * 600 : 0,
      durationSec,
      reason,
      vSeries: this.vSeries,
      vSeriesHz: 2,
    };
  }

  arrests = 0;

  private arrest(p: PlayerConn, nowMs: number): void {
    p.arrested = true;
    this.arrests++;
    // immunity covers the client-driven arrest sequence; 'respawned' re-arms proper grace
    p.graceUntil = nowMs + (this.config.arrest.sequenceSec + this.config.arrest.graceSec) * 1000;
    // dropped loot crashes loudly where they stood (Phase 4 fills loot state changes)
    if (p.carrying) {
      this.dropCarried(p, nowMs);
    }
    this.log?.write({ type: 'arrest', t: this.tSec(), playerId: p.id, x: p.x, y: p.y });
    this.broadcast({ t: 'arrest', playerId: p.id, x: p.x, y: p.y });
    if (p.bot) {
      // bots have no client to run the sequence: teleport home after a delay
      setTimeout(() => {
        p.x = entrance.x;
        p.y = entrance.y;
        p.arrested = false;
        p.graceUntil = Date.now() + this.config.arrest.graceSec * 1000;
      }, this.config.arrest.sequenceSec * 1000);
    }
  }

  // Arrested player drops whatever they held, right where they stood (loud discrete noise).
  protected dropCarried(p: PlayerConn, nowMs: number): void {
    if (p.carrying === 'book' && p.heldBookId !== null) {
      const b = this.books.find((bk) => bk.id === p.heldBookId);
      if (b) {
        b.state = 'floor';
        b.holder = null;
        b.x = p.x;
        b.y = p.y;
      }
      this.onNoise(p.x, p.y, 0.6, 'drop', p.id);
    } else if (p.carrying === 'globe') {
      const carriers = this.globe.carriers
        .map((id) => this.players.get(id))
        .filter((c): c is PlayerConn => !!c);
      this.dropGlobe(carriers, nowMs);
    }
    p.carrying = null;
    p.heldBookId = null;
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
      lib: this.lib ? { x: this.lib.x, y: this.lib.y, mode: this.lib.mode } : null,
      books: this.books.map((b): BookSnap => ({ id: b.id, x: b.x, y: b.y, state: b.state, holder: b.holder })),
      globe: {
        x: this.globe.x,
        y: this.globe.y,
        state: this.globe.state,
        holdProgress: Math.min(1, this.globe.charge / this.config.lift.holdSec),
        inZone: this.globe.state === 'idle'
          ? liftersInZone(
              [...this.players.values()].map((p) => ({
                id: p.id,
                x: p.x,
                y: p.y,
                v: p.v,
                arrested: p.arrested,
                carrying: p.carrying !== null,
              })),
              this.globe,
              this.config,
            ).length
          : 0,
        carriers: this.globe.carriers,
      } satisfies GlobeSnap,
      remainSec: Math.max(0, this.config.run.timerSec - (nowMs - this.startedAt) / 1000),
      score: this.score,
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
    this.log?.close();
    this.log = null;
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
