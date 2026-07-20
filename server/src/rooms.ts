// Room management + authoritative game state (librarian/loot/timer/score arrive in later phases).
// Player movement is client-authoritative: the server just relays positions in snapshots.
import type { WebSocket } from 'ws';
import { customAlphabet } from 'nanoid';
import { cloneConfig, defaultConfig, type GameConfig } from '../../shared/config';
import { WS_CLOSE, parseClientMsg, type ClientMsg, type ServerMsg, type PlayerInfo, type Snapshot, type PlayerSnap, type NoiseKind, type GameEvent } from '../../shared/protocol';
import { getMap, pointInRect, MAP_W, MAP_H, type MapId, type MapLayout } from '../../shared/map';
import { createLibrarian, librarianStep, type LibrarianState, type HeardSound } from '../../shared/logic/librarian';
import { liftersInZone, stepLiftCharge, stepCarryDrop, carryCentroid, carryThreshold } from '../../shared/logic/lift';
import { propulsionSpeed } from '../../shared/logic/propulsion';
import { SpikeDetector, spikeMinPlayers } from '../../shared/logic/spike';
import { SessionLog } from './telemetry';
import type { EndSummary, BookSnap, GlobeSnap, Award, ClipMoment } from '../../shared/protocol';

const genCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ', 4);
const genId = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 8);

// Sanitize an untrusted inbound config: start from the defaults and copy over only leaves that
// exist in the default shape with the same primitive type. A malformed/stale config can therefore
// never remove a leaf the tick loop reads (one bad {t:'config'} message used to crash the process).
export function sanitizeConfig(input: unknown): GameConfig {
  const out = cloneConfig(defaultConfig);
  const merge = (dst: Record<string, unknown>, src: unknown): void => {
    if (typeof src !== 'object' || src === null) return;
    for (const [k, dv] of Object.entries(dst)) {
      const sv = (src as Record<string, unknown>)[k];
      if (typeof dv === 'number') {
        if (typeof sv === 'number' && Number.isFinite(sv)) dst[k] = sv;
      } else if (typeof dv === 'boolean') {
        if (typeof sv === 'boolean') dst[k] = sv;
      } else if (typeof dv === 'object' && dv !== null) {
        merge(dv as Record<string, unknown>, sv);
      }
    }
  };
  merge(out as unknown as Record<string, unknown>, input);
  return out;
}

const TICK_MS = 1000 / 30;
const SNAP_MS = 1000 / 15;
const MAX_PLAYERS = 4;
const HEARTBEAT_MS = 10_000;
const MAX_CLIENT_MSG_BYTES = 16 * 1024;
const MSG_BURST_LIMIT = 80;
const MSG_BURST_WINDOW_MS = 1000;
const MANUAL_CLIP_COOLDOWN_MS = 5000;

export function maxRooms(): number {
  const n = Number(process.env.MAX_ROOMS ?? 100);
  return Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 100;
}

export function reconnectGraceMs(): number {
  const n = Number(process.env.RECONNECT_GRACE_MS ?? 30_000);
  return Number.isFinite(n) ? Math.max(10, Math.floor(n)) : 30_000;
}

export function roomIdleTtlMs(): number {
  const n = Number(process.env.ROOM_IDLE_TTL_MS ?? 2 * 60 * 60 * 1000);
  return Number.isFinite(n) ? Math.max(1_000, Math.floor(n)) : 2 * 60 * 60 * 1000;
}

export function roomIdleSweepMs(): number {
  const n = Number(process.env.ROOM_IDLE_SWEEP_MS ?? 60_000);
  return Number.isFinite(n) ? Math.max(1_000, Math.floor(n)) : 60_000;
}

function finiteNumber(n: unknown): number | null {
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function clampWorldX(n: number): number {
  return clamp(n, 0, MAP_W);
}

function clampWorldY(n: number): number {
  return clamp(n, 0, MAP_H);
}

export interface PlayerConn {
  id: string;
  clientId: string;
  name: string;
  bot: boolean;
  ready: boolean;
  ws: WebSocket | null; // null for bots
  disconnectedAt: number | null;
  disconnectTimer: NodeJS.Timeout | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  v: number;
  carrying: 'book' | 'globe' | null;
  arrested: boolean;
  graceUntil: number; // ms clock - arrest immunity (respawn grace)
  heldBookId: number | null;
  lastManualClipAt: number; // ms clock - manual clip marker anti-spam
  brain?: BotBrain; // present only for bots
}

// Wandering bot with a random volume pattern (self-verification harness; ghosts through shelves on purpose).
interface BotBrain {
  targetX: number;
  targetY: number;
  mode: 'quiet' | 'talk' | 'shout';
  remain: number; // sec left in current mode
}

// Per-player accumulators for the end-screen awards (kept even if the player disconnects mid-run).
interface PlayerStats {
  name: string;
  bot: boolean; // bots keep stats but never win awards
  volSum: number;
  volN: number;
  arrests: number;
  banked: number;
  points: number;
  dominoes: number;
  squawks: number;
  nearMisses: number;
}

function freshStats(name: string, bot: boolean): PlayerStats {
  return { name, bot, volSum: 0, volN: 0, arrests: 0, banked: 0, points: 0, dominoes: 0, squawks: 0, nearMisses: 0 };
}

export class Room {
  code = genCode();
  config: GameConfig = cloneConfig(defaultConfig);
  mapId: MapId = 'library';
  map: MapLayout = getMap(this.mapId);
  players = new Map<string, PlayerConn>();
  hostId: string | null = null;
  phase: 'lobby' | 'running' | 'ended' = 'lobby';
  lib: LibrarianState | null = null;
  books: Array<{ id: number; x: number; y: number; state: 'floor' | 'held' | 'banked'; holder: string | null }> = [];
  globe = {
    x: this.map.globeSpawn.x,
    y: this.map.globeSpawn.y,
    state: 'idle' as 'idle' | 'held' | 'banked',
    charge: 0,
    carriers: [] as string[],
    belowTalk: new Map<string, number>(),
    fatigueSec: 0, // accumulated carry time; every retry gets louder
    bankCharge: 0, // truck-finish scream gauge
  };
  score = 0;
  vases: boolean[] = this.map.vaseSpawns.map(() => false); // broken flags
  private spikes = new SpikeDetector();
  private log: SessionLog | null = null;
  private vLogAcc = 0; // 10Hz downsampled V time series
  private vSeriesAcc = 0; // 2Hz group-max V for the end-screen sparkline
  private vSeries: number[] = [];
  private recentSounds: Array<HeardSound & { at: number }> = [];
  private tickTimer: NodeJS.Timeout | null = null;
  private snapAcc = 0;
  private startedAt = 0;
  // streamability state: team bank combo, near-miss tracking, finale flag, per-player award stats
  private comboCount = 0;
  private comboLastAt = 0;
  private nearMiss = new Map<string, { inRadius: boolean; lastFiredAt: number }>();
  private finaleFired = false;
  private stats = new Map<string, PlayerStats>();
  private clipMoments: ClipMoment[] = [];
  private lastSummary: EndSummary | null = null;
  private readonly createdAt = Date.now();
  private lastActivityAt = this.createdAt;

  constructor(private onEmpty: (room: Room) => void) {}

  get infos(): PlayerInfo[] {
    return [...this.players.values()].map((p) => ({ id: p.id, name: p.name, bot: p.bot, ready: p.ready }));
  }

  get diagnostics(): {
    code: string;
    phase: 'lobby' | 'running' | 'ended';
    maxPlayers: number;
    totalPlayers: number;
    connectedPlayers: number;
    humans: number;
    connectedHumans: number;
    bots: number;
    reconnectingPlayers: number;
    openSlots: number;
    replaceableSlots: number;
    full: boolean;
    ageSec: number;
    idleSec: number;
  } {
    const players = [...this.players.values()];
    const bots = players.filter((p) => p.bot).length;
    const reconnectingPlayers = players.filter((p) => !p.bot && p.ws === null).length;
    const now = Date.now();
    return {
      code: this.code,
      phase: this.phase,
      maxPlayers: MAX_PLAYERS,
      totalPlayers: players.length,
      connectedPlayers: players.filter((p) => p.bot || p.ws !== null).length,
      humans: players.filter((p) => !p.bot).length,
      connectedHumans: players.filter((p) => !p.bot && p.ws !== null).length,
      bots,
      reconnectingPlayers,
      openSlots: Math.max(0, MAX_PLAYERS - players.length),
      replaceableSlots: reconnectingPlayers + bots,
      full: players.length >= MAX_PLAYERS,
      ageSec: Math.max(0, Math.round((now - this.createdAt) / 1000)),
      idleSec: Math.max(0, Math.round((now - this.lastActivityAt) / 1000)),
    };
  }

  touch(): void {
    this.lastActivityAt = Date.now();
  }

  idleMs(now = Date.now()): number {
    return Math.max(0, now - this.lastActivityAt);
  }

  addPlayer(ws: WebSocket | null, name: string, bot = false, clientId = genId()): PlayerConn | null {
    this.touch();
    if (!bot) {
      const existing = [...this.players.values()].find((p) => !p.bot && p.clientId === clientId);
      if (existing) {
        const staleWs = existing.ws;
        if (existing.disconnectTimer) clearTimeout(existing.disconnectTimer);
        existing.disconnectTimer = null;
        existing.disconnectedAt = null;
        existing.ws = ws;
        existing.name = name;
        existing.ready = false;
        existing.v = 0;
        existing.vx = 0;
        existing.vy = 0;
        this.statOf(existing).name = name;
        if (this.hostId === null) this.hostId = existing.id;
        this.broadcastLobby();
        if (staleWs && staleWs !== ws && staleWs.readyState === 1) {
          staleWs.close(WS_CLOSE.superseded, 'superseded');
        }
        return existing;
      }
    }
    if (!bot && this.players.size >= MAX_PLAYERS) this.releaseDisconnectedSlotForJoin();
    if (!bot && this.players.size >= MAX_PLAYERS) this.releaseBotSlotForHumanJoin();
    if (this.players.size >= MAX_PLAYERS) return null;
    const p: PlayerConn = {
      id: genId(),
      clientId,
      name,
      bot,
      ready: bot,
      ws,
      disconnectedAt: null,
      disconnectTimer: null,
      x: this.map.entrance.x,
      y: this.map.entrance.y,
      vx: 0,
      vy: 0,
      v: 0,
      carrying: null,
      arrested: false,
      graceUntil: 0,
      heldBookId: null,
      lastManualClipAt: 0,
    };
    if (bot) p.brain = { targetX: this.map.entrance.x, targetY: this.map.entrance.y, mode: 'quiet', remain: 1 };
    this.players.set(p.id, p);
    if (!bot && this.hostId === null) this.hostId = p.id;
    this.broadcastLobby();
    return p;
  }

  private electHost(): void {
    const humans = [...this.players.values()].filter((p) => !p.bot);
    const connected = humans.find((p) => p.ws !== null);
    this.hostId = connected?.id ?? null;
  }

  private releaseDisconnectedSlotForJoin(): void {
    const victim = [...this.players.values()]
      .filter((p) => !p.bot && p.ws === null)
      .sort((a, b) => (a.disconnectedAt ?? 0) - (b.disconnectedAt ?? 0))[0];
    if (!victim) return;
    if (victim.disconnectTimer) clearTimeout(victim.disconnectTimer);
    if (victim.carrying) this.dropCarried(victim, Date.now());
    this.players.delete(victim.id);
    if (this.hostId === victim.id) this.electHost();
  }

  private releaseBotSlotForHumanJoin(): void {
    const victim = [...this.players.values()].find((p) => p.bot);
    if (!victim) return;
    if (victim.carrying) this.dropCarried(victim, Date.now());
    this.players.delete(victim.id);
  }

  disconnectPlayer(id: string): void {
    const p = this.players.get(id);
    if (!p || p.bot) return;
    this.touch();
    p.ws = null;
    p.v = 0;
    p.vx = 0;
    p.vy = 0;
    p.disconnectedAt = Date.now();
    if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
    p.disconnectTimer = setTimeout(() => this.removePlayer(id), reconnectGraceMs());
    if (this.hostId === id) this.electHost();
    this.broadcastLobby();
  }

  removePlayer(id: string): void {
    this.touch();
    const leaving = this.players.get(id);
    if (leaving?.disconnectTimer) clearTimeout(leaving.disconnectTimer);
    if (leaving?.carrying) this.dropCarried(leaving, Date.now());
    this.players.delete(id);
    if (this.hostId === id) this.electHost();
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
      case 'ping':
        if (p.ws && Number.isFinite(msg.id) && Number.isFinite(msg.at)) {
          send(p.ws, { t: 'pong', id: Math.floor(msg.id), at: msg.at, serverAt: Date.now() });
        }
        break;
      case 'state':
        {
          const x = finiteNumber(msg.x);
          const y = finiteNumber(msg.y);
          const vx = finiteNumber(msg.vx);
          const vy = finiteNumber(msg.vy);
          const v = finiteNumber(msg.v);
          if (x === null || y === null || vx === null || vy === null || v === null) break;
          p.x = clampWorldX(x);
          p.y = clampWorldY(y);
          p.vx = clamp(vx, -2000, 2000);
          p.vy = clamp(vy, -2000, 2000);
          p.v = clamp(v, 0, 1);
        }
        break;
      case 'noise':
        // world-noise messages only mean anything during a run (also caps lobby-phase
        // recentSounds growth: the cleanup filter only runs inside the running tick)
        if (this.phase !== 'running') break;
        {
          const x = finiteNumber(msg.x);
          const y = finiteNumber(msg.y);
          const loudness = finiteNumber(msg.loudness);
          if (x === null || y === null || loudness === null) break;
          this.onNoise(clampWorldX(x), clampWorldY(y), loudness, msg.kind, p.id);
        }
        break;
      case 'domino':
        // relay trigger only; each client replays the cascade with local physics
        if (this.phase !== 'running') break;
        this.statOf(p).dominoes++;
        this.addClip(`${p.name} 도미노 대참사`);
        this.gevent({ t: 'gevent', kind: 'domino', playerId: p.id });
        this.broadcast({ t: 'domino', rowId: msg.rowId, index: msg.index, dir: msg.dir, by: p.id });
        break;
      case 'vase':
        // one-shot: first bumper breaks it for everyone, loud crash at the pedestal
        {
          const id = Number.isInteger(msg.id) ? msg.id : -1;
          if (this.phase === 'running' && id >= 0 && this.vases[id] === false) {
            this.vases[id] = true;
            const v = this.map.vaseSpawns[id];
            if (!v) break;
          this.addClip(`${p.name} 화분 파괴`);
          this.gevent({ t: 'gevent', kind: 'vase', playerId: p.id });
          this.onNoise(v.x, v.y, this.config.vase.crashLoudness, 'crash', p.id);
          }
        }
        break;
      case 'throwBook': {
        // the only DELIBERATE noise verb: throw your held book as a range-clamped decoy
        if (this.phase !== 'running' || p.carrying !== 'book' || p.heldBookId === null) break;
        if (!Number.isFinite(msg.tx) || !Number.isFinite(msg.ty)) break; // NaN/Infinity would poison book coords
        const b = this.books.find((bk) => bk.id === p.heldBookId);
        if (!b) break;
        const dx = msg.tx - p.x;
        const dy = msg.ty - p.y;
        const d = Math.hypot(dx, dy) || 1;
        const r = Math.min(d, this.config.throwBook.range);
        b.state = 'floor';
        b.holder = null;
        b.x = Math.max(60, Math.min(MAP_W - 60, p.x + (dx / d) * r));
        b.y = Math.max(60, Math.min(MAP_H - 60, p.y + (dy / d) * r));
        p.carrying = null;
        p.heldBookId = null;
        this.addClip(`${p.name} 책 투척 미끼`);
        this.gevent({ t: 'gevent', kind: 'throw', playerId: p.id });
        this.onNoise(b.x, b.y, this.config.throwBook.loudness, 'throw', p.id);
        break;
      }
      case 'markClip': {
        if (this.phase !== 'running' || p.bot) break;
        const now = Date.now();
        if (now - p.lastManualClipAt < MANUAL_CLIP_COOLDOWN_MS) break;
        p.lastManualClipAt = now;
        this.addClip(`${p.name} 수동 클립 마크`);
        this.gevent({ t: 'gevent', kind: 'clipmark', playerId: p.id });
        break;
      }
      case 'start':
        if (p.id === this.hostId && this.phase !== 'running') this.startRun();
        break;
      case 'backToLobby':
        if (p.id === this.hostId && this.phase === 'ended') this.backToLobby();
        break;
      case 'config':
        if (p.id === this.hostId) {
          // Never trust the wire shape; a stale/garbage config must not crash the tick loop.
          this.config = sanitizeConfig(msg.config);
          this.broadcast({ t: 'config', config: this.config });
        }
        break;
      case 'addBot':
        if (p.id === this.hostId && this.phase === 'lobby') this.addPlayer(null, `봇 ${this.players.size}`, true);
        break;
      case 'ready':
        if (!p.bot && this.phase === 'lobby') {
          p.ready = !!msg.on;
          this.broadcastLobby();
        }
        break;
      case 'selectMap':
        if (p.id === this.hostId && this.phase === 'lobby') {
          this.mapId = getMap(msg.mapId).id;
          this.map = getMap(this.mapId);
          this.globe.x = this.map.globeSpawn.x;
          this.globe.y = this.map.globeSpawn.y;
          this.vases = this.map.vaseSpawns.map(() => false);
          for (const member of this.players.values()) {
            if (member.brain) {
              member.x = this.map.entrance.x;
              member.y = this.map.entrance.y;
              member.brain.targetX = this.map.entrance.x;
              member.brain.targetY = this.map.entrance.y;
            }
          }
          this.broadcastLobby();
        }
        break;
      case 'botsShout':
        // Phase 4: force all bots to shout (co-op lift testing)
        this.botsShouting = msg.on;
        break;
      case 'respawned':
        // only meaningful while actually arrested; otherwise spamming this message would
        // grant permanent arrest/chase immunity (grace forever)
        if (!p.arrested) break;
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
    if (this.recentSounds.length > 400) this.recentSounds.shift(); // hard cap against message floods
    if (this.phase === 'running') {
      this.log?.write({ type: 'noise', t: this.tSec(), x, y, loudness: L, kind, by });
      if (kind === 'squawk') {
        const p = this.players.get(by);
        if (p) {
          this.statOf(p).squawks++;
          this.addClip(`앵무새가 ${p.name}의 말을 폭로`);
          this.gevent({ t: 'gevent', kind: 'squawk', playerId: p.id });
        }
      }
    }
    this.broadcast({ t: 'noise', x, y, loudness: L, kind, by });
  }

  // --- streamability helpers -------------------------------------------------

  private statOf(p: PlayerConn): PlayerStats {
    let s = this.stats.get(p.id);
    if (!s) {
      s = freshStats(p.name, p.bot);
      this.stats.set(p.id, s);
    }
    return s;
  }

  // Clip-candidate log for the end screen (streamers scrub their VOD to these timestamps).
  private addClip(label: string): void {
    if (this.phase !== 'running' || this.clipMoments.length >= 60) return;
    this.clipMoments.push({ tSec: Math.round(this.tSec() * 10) / 10, label });
  }

  private gevent(ev: GameEvent): void {
    if (this.phase === 'running') this.log?.write({ type: 'gevent', t: this.tSec(), ev });
    this.broadcast(ev);
  }

  private tSec(): number {
    return Math.round(((Date.now() - this.startedAt) / 1000) * 100) / 100;
  }

  startRun(): void {
    this.clearBotTimers();
    this.phase = 'running';
    this.lastSummary = null;
    this.startedAt = Date.now();
    this.lib = createLibrarian(this.map.patrolWaypoints);
    this.recentSounds = [];
    this.books = this.map.bookSpawns.map((b, i) => ({ id: i, x: b.x, y: b.y, state: 'floor', holder: null }));
    this.globe = {
      x: this.map.globeSpawn.x,
      y: this.map.globeSpawn.y,
      state: 'idle',
      charge: 0,
      carriers: [],
      belowTalk: new Map(),
      fatigueSec: 0,
      bankCharge: 0,
    };
    this.score = 0;
    this.arrests = 0;
    this.spikes = new SpikeDetector();
    this.vSeries = [];
    this.vases = this.map.vaseSpawns.map(() => false);
    this.comboCount = 0;
    this.comboLastAt = 0;
    this.nearMiss.clear();
    this.finaleFired = false;
    this.stats.clear();
    this.clipMoments = [];
    this.log?.close();
    this.log = new SessionLog(`${this.code}-${this.startedAt}`);
    this.log.write({
      type: 'meta',
      code: this.code,
      startedAt: this.startedAt,
      players: this.infos,
      config: this.config,
      mapId: this.mapId,
    });
    for (const p of this.players.values()) {
      p.arrested = false;
      p.carrying = null;
      p.heldBookId = null;
      p.graceUntil = 0;
      if (p.brain) {
        p.x = this.map.entrance.x;
        p.y = this.map.entrance.y;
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
        // backstop: one room's bad state must never take down the shared process (all rooms)
        try {
          this.tick(dt, now);
        } catch (e) {
          console.error(`[shhh] room ${this.code} tick error:`, e);
        }
      }, TICK_MS);
    }
  }

  private backToLobby(): void {
    if (this.phase !== 'ended') return;
    this.phase = 'lobby';
    this.lastSummary = null;
    this.lib = null;
    this.recentSounds = [];
    this.spikes = new SpikeDetector();
    this.vSeries = [];
    this.clipMoments = [];
    this.score = 0;
    this.arrests = 0;
    this.comboCount = 0;
    this.comboLastAt = 0;
    this.nearMiss.clear();
    this.finaleFired = false;
    for (const p of this.players.values()) {
      p.ready = p.bot;
      p.arrested = false;
      p.carrying = null;
      p.heldBookId = null;
      p.graceUntil = 0;
      p.lastManualClipAt = 0;
      p.x = this.map.entrance.x;
      p.y = this.map.entrance.y;
      p.vx = 0;
      p.vy = 0;
      p.v = 0;
    }
    this.broadcastLobby();
  }

  private tick(dtSec: number, nowMs: number): void {
    if (this.phase !== 'running') return;

    this.updateBots(dtSec);

    // continuous voice noise: every player's V at their position feeds the librarian
    for (const p of this.players.values()) {
      if (!p.arrested && p.v > 0.02) {
        this.recentSounds.push({ x: p.x, y: p.y, loudness: p.v, by: p.id, at: nowMs });
      }
    }
    const memMs = this.config.librarian.soundMemorySec * 1000;
    this.recentSounds = this.recentSounds.filter((s) => nowMs - s.at <= memMs);

    // finale ("closing time"): last N seconds the librarian's rage is clamped high
    const elapsedSec = (nowMs - this.startedAt) / 1000;
    const inFinale = this.config.run.timerSec - elapsedSec <= this.config.finale.lastSec;
    if (inFinale && !this.finaleFired) {
      this.finaleFired = true;
      this.addClip('마감 시간 돌입');
      this.gevent({ t: 'gevent', kind: 'finale' });
    }

    if (this.lib) {
      const prevMode = this.lib.mode;
      const prevTarget = this.lib.chaseTargetId;
      const chaseCands = [...this.players.values()].map((p) => ({
        id: p.id,
        x: p.x,
        y: p.y,
        v: p.v,
        arrested: p.arrested || nowMs < p.graceUntil, // grace players are unchaseable too
      }));
      this.lib = librarianStep(
        this.lib,
        this.recentSounds,
        dtSec,
        this.config,
        this.map.patrolWaypoints,
        Math.random,
        chaseCands,
        inFinale ? { heatFloor: this.config.finale.heatFloor } : {},
      );
      if (this.lib.mode === 'CHASE' && (prevMode !== 'CHASE' || prevTarget !== this.lib.chaseTargetId)) {
        const target = this.players.get(this.lib.chaseTargetId ?? '');
        if (target) {
          this.addClip(`미스 쉿이 ${target.name}을 추격`);
          this.gevent({ t: 'gevent', kind: 'chase', playerId: target.id });
        }
      }
      // arrest on contact (server authority)
      for (const p of this.players.values()) {
        if (p.arrested || nowMs < p.graceUntil) continue;
        if (Math.hypot(p.x - this.lib.x, p.y - this.lib.y) <= this.config.librarian.arrestRadius + this.config.world.playerRadius) {
          this.arrest(p, nowMs);
        }
      }
      this.updateNearMiss(nowMs);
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

  // "Almost caught": she swept within nearMiss.radius and left without an arrest.
  private updateNearMiss(nowMs: number): void {
    if (!this.lib) return;
    for (const p of this.players.values()) {
      const st = this.nearMiss.get(p.id) ?? { inRadius: false, lastFiredAt: 0 };
      if (p.arrested || nowMs < p.graceUntil) {
        st.inRadius = false;
        this.nearMiss.set(p.id, st);
        continue;
      }
      const d = Math.hypot(p.x - this.lib.x, p.y - this.lib.y);
      if (d <= this.config.nearMiss.radius) {
        st.inRadius = true;
      } else if (st.inRadius && d > this.config.nearMiss.radius * 1.5) {
        st.inRadius = false;
        if (nowMs - st.lastFiredAt >= this.config.nearMiss.refractorySec * 1000) {
          st.lastFiredAt = nowMs;
          this.statOf(p).nearMisses++;
          this.addClip(`${p.name} 아슬아슬 회피`);
          this.gevent({ t: 'gevent', kind: 'nearmiss', playerId: p.id });
        }
      }
      this.nearMiss.set(p.id, st);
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
          ? { x: this.map.exitZone.x + this.map.exitZone.w / 2, y: this.map.exitZone.y + this.map.exitZone.h / 2 }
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
        // bots ghost through shelves; greybox tradeoff, they only exist for harness testing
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
    const inExit = (x: number, y: number) => pointInRect({ x, y }, this.map.exitZone);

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
        // team combo: consecutive banks inside the window escalate the multiplier (risk = greed fuel)
        this.comboCount = nowMs - this.comboLastAt <= this.config.combo.windowSec * 1000 ? this.comboCount + 1 : 1;
        this.comboLastAt = nowMs;
        let mult = Math.min(this.comboCount, this.config.combo.maxMult);
        // daring bank: cashing in while she's practically breathing on you doubles it
        const daring =
          !!this.lib && Math.hypot(this.lib.x - p.x, this.lib.y - p.y) <= this.config.combo.daringRadius;
        if (daring) mult *= this.config.combo.daringMult;
        const points = this.config.run.lightBookScore * mult;
        this.score += points;
        const st = this.statOf(p);
        st.banked++;
        st.points += points;
        if (daring) this.addClip(`${p.name} 위험 반납 x${mult}!`);
        else if (mult > 1) this.addClip(`${p.name} 콤보 x${mult} 반납!`);
        this.gevent({ t: 'gevent', kind: 'bank', playerId: p.id, points, combo: mult, daring });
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
        this.addClip('영차! 지구본 들어올림');
        this.gevent({ t: 'gevent', kind: 'lifted', carriers: g.carriers });
      }
    } else if (g.state === 'held') {
      const carriers = g.carriers
        .map((id) => this.players.get(id))
        .filter((p): p is PlayerConn => !!p);
      if (carriers.length < this.config.lift.players) {
        this.dropGlobe(carriers, nowMs, null);
        return;
      }
      const c = carryCentroid(carriers);
      g.x = c.x;
      g.y = c.y;
      // carry fatigue: required volume floor rises over time (persists across drops in a run)
      g.fatigueSec += dtSec;
      const dropCheck = stepCarryDrop(
        g.belowTalk,
        carriers.map((p) => ({ id: p.id, v: p.v, arrested: p.arrested })),
        dtSec,
        this.config,
        g.fatigueSec,
      );
      if (dropCheck.drop) {
        this.dropGlobe(carriers, nowMs, dropCheck.culprit);
        return;
      }
      if (inExit(g.x, g.y)) {
        // truck finish: banking demands one final sustained group SCREAM in the exit zone.
        // Every win is a photo-finish while the noise summons her straight to the truck.
        const screaming = carriers.filter((p) => p.v >= this.config.band.shout).length;
        if (screaming >= Math.min(this.config.lift.players, carriers.length)) g.bankCharge += dtSec;
        else g.bankCharge = Math.max(0, g.bankCharge - dtSec * 0.5);
        if (g.bankCharge >= this.config.lift.bankHoldSec) {
          g.state = 'banked';
          for (const p of carriers) {
            p.carrying = null;
            // globe glory is split between the carriers for the MVP tally
            this.statOf(p).points += Math.round(this.config.run.globeScore / carriers.length);
          }
          g.carriers = [];
          this.score += this.config.run.globeScore;
          this.addClip('황금 지구본 반출 성공!');
          this.endRun('globe-banked', nowMs);
        }
      } else {
        g.bankCharge = Math.max(0, g.bankCharge - dtSec);
      }
    }
  }

  private updateTelemetry(dtSec: number, nowMs: number): void {
    const tSec = (nowMs - this.startedAt) / 1000;
    // spikes count humans only; bot volume patterns must not pollute the laughter proxy.
    const humans = [...this.players.values()].filter((p) => !p.bot);
    const vols = humans.map((p) => ({ id: p.id, v: p.v }));
    const fired = this.spikes.update(tSec, vols, spikeMinPlayers(humans.length, this.config), this.config);
    if (fired) {
      // deliberately NO in-game indication (would contaminate behavior); end screen only
      this.log?.write({ type: 'spike', t: this.tSec() });
      this.addClip('집단 웃음 스파이크');
    }

    this.vLogAcc += dtSec;
    if (this.vLogAcc >= 0.1) {
      this.vLogAcc = 0;
      const volsAll: Record<string, number> = {};
      for (const p of this.players.values()) {
        volsAll[p.id] = Math.round(p.v * 1000) / 1000;
        // award accumulators (10Hz avg-V basis)
        const st = this.statOf(p);
        st.volSum += p.v;
        st.volN++;
      }
      this.log?.write({ type: 'v', t: this.tSec(), vols: volsAll });
    }
    this.vSeriesAcc += dtSec;
    if (this.vSeriesAcc >= 0.5) {
      this.vSeriesAcc = 0;
      this.vSeries.push(Math.round(Math.max(0, ...vols.map((x) => x.v)) * 1000) / 1000);
    }
  }

  // The designed catastrophe: dropping the globe is a loudness-1.0 discrete noise event.
  // The culprit (the carrier who went quiet) is named publicly; that's half the comedy.
  private dropGlobe(carriers: PlayerConn[], nowMs: number, culprit: string | null): void {
    const g = this.globe;
    g.state = 'idle';
    g.charge = 0;
    g.bankCharge = 0;
    for (const p of carriers) if (p.carrying === 'globe') p.carrying = null;
    g.carriers = [];
    g.belowTalk = new Map();
    const culpritName = culprit ? this.players.get(culprit)?.name : null;
    this.addClip(culpritName ? `지구본 대참사 (범인: ${culpritName})` : '지구본 대참사');
    this.gevent({ t: 'gevent', kind: 'globedrop', culprit });
    this.onNoise(g.x, g.y, this.config.lift.dropCrashLoudness, 'drop', 'server');
  }

  endedAt = 0;

  endRun(reason: 'timer' | 'globe-banked', nowMs: number): void {
    if (this.phase !== 'running') return;
    this.phase = 'ended';
    this.endedAt = nowMs;
    const summary = this.makeSummary(reason, nowMs);
    this.lastSummary = summary;
    this.log?.write({ type: 'end', t: this.tSec(), summary });
    this.log?.close();
    this.log = null;
    this.broadcast(this.makeSnapshot(nowMs));
    this.broadcast({ t: 'ended', summary });
  }

  endSummary(): EndSummary | null {
    return this.lastSummary;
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
      awards: this.computeAwards(),
      clipMoments: this.clipMoments,
    };
  }

  // End-screen awards: superlatives streamers love to screenshot. Only awarded when earned.
  // Humans only; a bot winning a quietness award would make the board a joke in the wrong way.
  private computeAwards(): Award[] {
    const entries = [...this.stats.entries()].filter(([, s]) => s.volN > 0 && !s.bot);
    if (entries.length === 0) return [];
    const out: Award[] = [];
    const top = (
      score: (s: PlayerStats) => number,
      min: number,
      emoji: string,
      title: string,
      detail: (s: PlayerStats) => string,
    ) => {
      let best: [string, PlayerStats] | null = null;
      for (const e of entries) {
        if (score(e[1]) >= min && (!best || score(e[1]) > score(best[1]))) best = e;
      }
      if (best) out.push({ emoji, title, playerId: best[0], playerName: best[1].name, detail: detail(best[1]) });
    };
    const avgV = (s: PlayerStats) => s.volSum / Math.max(1, s.volN);
    top((s) => s.points, 1, 'MVP', 'MVP 도둑', (s) => `${s.points}점 획득`);
    top(avgV, 0, 'LOUD', '소음기계', (s) => `평균 볼륨 ${(avgV(s) * 100).toFixed(0)}%`);
    // ninja only makes sense as a contrast; skip it if the quietest IS the loudest (1p rooms)
    const noisiest = out.find((a) => a.title === '소음기계')?.playerId;
    if (entries.length > 1 || !noisiest) {
      top((s) => -avgV(s), -Infinity, 'SHH', '침묵의 도둑', (s) => `평균 볼륨 ${(avgV(s) * 100).toFixed(0)}%`);
      const ninja = out.find((a) => a.title === '침묵의 도둑');
      if (ninja && ninja.playerId === noisiest) out.splice(out.indexOf(ninja), 1);
    }
    top((s) => s.arrests, 1, 'STAMP', '체포왕', (s) => `${s.arrests}회 반납 처리`);
    top((s) => s.nearMisses, 1, 'GASP', '간발의 차이', (s) => `${s.nearMisses}번 아슬아슬`);
    top((s) => s.squawks, 1, 'PARROT', '앵무새 피해자', (s) => `앵무새 폭로 ${s.squawks}회`);
    top((s) => s.dominoes, 1, 'DOMINO', '도미노 파괴자', (s) => `${s.dominoes}회 전도`);
    return out;
  }

  arrests = 0;

  private arrest(p: PlayerConn, nowMs: number): void {
    p.arrested = true;
    this.arrests++;
    this.statOf(p).arrests++;
    this.addClip(`${p.name} 체포됨 (반납 처리)`);
    // catching someone VENTS her rage; the team gets a breather (pacing, not a death spiral)
    if (this.lib) this.lib.heat = Math.max(0, this.lib.heat - this.config.librarian.heatVentOnArrest);
    // immunity covers the client-driven arrest sequence; 'respawned' re-arms proper grace
    p.graceUntil = nowMs + (this.config.arrest.sequenceSec + this.config.arrest.graceSec) * 1000;
    // dropped loot crashes loudly where they stood (Phase 4 fills loot state changes)
    if (p.carrying) {
      this.dropCarried(p, nowMs);
    }
    this.log?.write({ type: 'arrest', t: this.tSec(), playerId: p.id, x: p.x, y: p.y });
    this.broadcast({ t: 'arrest', playerId: p.id, x: p.x, y: p.y });
    if (p.bot) {
      // bots have no client to run the sequence: teleport home after a delay.
      // The run that scheduled this must still be the current one when it fires (stale timers
      // from an ended/restarted run must not teleport bots or grant grace mid-run).
      const scheduledRun = this.startedAt;
      const timer = setTimeout(() => {
        this.botTimers.delete(timer);
        if (this.phase !== 'running' || this.startedAt !== scheduledRun) return;
        p.x = this.map.entrance.x;
        p.y = this.map.entrance.y;
        p.arrested = false;
        p.graceUntil = Date.now() + this.config.arrest.graceSec * 1000;
      }, this.config.arrest.sequenceSec * 1000);
      this.botTimers.add(timer);
    }
  }

  private botTimers = new Set<NodeJS.Timeout>();

  private clearBotTimers(): void {
    for (const t of this.botTimers) clearTimeout(t);
    this.botTimers.clear();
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
      this.dropGlobe(carriers, nowMs, p.id); // the arrested carrier takes the blame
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
      lib: this.lib
        ? {
            x: this.lib.x,
            y: this.lib.y,
            mode: this.lib.mode,
            heat: Math.round(this.lib.heat * 100) / 100,
            chaseTargetId: this.lib.chaseTargetId,
            investigatePos: this.lib.investigatePos ? { x: this.lib.investigatePos.x, y: this.lib.investigatePos.y } : null,
            causeId: this.lib.causeId,
          }
        : null,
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
        bankProgress: Math.min(1, this.globe.bankCharge / Math.max(0.001, this.config.lift.bankHoldSec)),
        fatigueThreshold: Math.round(carryThreshold(this.globe.fatigueSec, this.config) * 100) / 100,
      } satisfies GlobeSnap,
      vases: [...this.vases],
      combo: {
        count: nowMs - this.comboLastAt <= this.config.combo.windowSec * 1000 ? this.comboCount : 0,
        remainSec:
          this.comboCount > 0
            ? Math.max(0, this.config.combo.windowSec - (nowMs - this.comboLastAt) / 1000)
            : 0,
      },
      remainSec: Math.max(0, this.config.run.timerSec - (nowMs - this.startedAt) / 1000),
      score: this.score,
      phase: this.phase,
      mapId: this.mapId,
    };
  }

  broadcast(msg: ServerMsg): void {
    const raw = JSON.stringify(msg);
    for (const p of this.players.values()) {
      if (p.ws && p.ws.readyState === p.ws.OPEN) p.ws.send(raw);
    }
  }

  broadcastLobby(): void {
    this.broadcast({ t: 'lobby', players: this.infos, hostId: this.hostId ?? '', mapId: this.mapId, phase: this.phase });
  }

  stop(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
    this.clearBotTimers();
    for (const p of this.players.values()) {
      if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
      p.disconnectTimer = null;
    }
    this.log?.close();
    this.log = null;
  }

  closeSockets(code = 4000, reason = 'room closed'): void {
    for (const p of this.players.values()) {
      if (p.ws && p.ws.readyState === p.ws.OPEN) p.ws.close(code, reason);
    }
  }
}

export class RoomManager {
  rooms = new Map<string, Room>();
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.cleanupTimer = setInterval(() => this.pruneIdleRooms(), roomIdleSweepMs());
    this.cleanupTimer.unref();
  }

  pruneIdleRooms(now = Date.now()): number {
    const ttl = roomIdleTtlMs();
    let pruned = 0;
    for (const room of [...this.rooms.values()]) {
      if (room.phase === 'running') continue;
      if (room.idleMs(now) < ttl) continue;
      room.closeSockets(WS_CLOSE.roomIdle, 'idle timeout');
      room.stop();
      this.rooms.delete(room.code);
      pruned++;
    }
    return pruned;
  }

  dispose(): void {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
    for (const room of this.rooms.values()) {
      room.closeSockets(4000, 'server shutdown');
      room.stop();
    }
    this.rooms.clear();
  }

  handleConnection(ws: WebSocket): void {
    let room: Room | null = null;
    let player: PlayerConn | null = null;
    let alive = true;
    let msgWindowStarted = Date.now();
    let msgCount = 0;

    ws.on('pong', () => {
      alive = true;
    });

    const heartbeat = setInterval(() => {
      if (ws.readyState !== ws.OPEN) return;
      if (!alive) {
        // Half-open sockets keep ghosts in the room and stop friends from rejoining cleanly.
        // Terminating here routes through the normal close handler and preserves reconnect grace.
        ws.terminate();
        return;
      }
      alive = false;
      ws.ping();
    }, HEARTBEAT_MS);
    heartbeat.unref();

    ws.on('message', (data) => {
      const now = Date.now();
      if (now - msgWindowStarted > MSG_BURST_WINDOW_MS) {
        msgWindowStarted = now;
        msgCount = 0;
      }
      msgCount++;
      if (msgCount > MSG_BURST_LIMIT) return;

      const raw = data.toString();
      if (Buffer.byteLength(raw, 'utf8') > MAX_CLIENT_MSG_BYTES) return;
      const msg = parseClientMsg(raw);
      if (!msg) return;

      if (msg.t === 'create' && !room) {
        if (this.rooms.size >= maxRooms()) {
          return send(ws, { t: 'error', msg: '서버의 방이 가득 찼습니다. 잠시 후 다시 시도하세요.' });
        }
        const r = new Room((empty) => this.rooms.delete(empty.code));
        this.rooms.set(r.code, r);
        room = r;
        player = r.addPlayer(ws, sanitizeName(msg.name), false, sanitizeClientId(msg.clientId))!;
        send(ws, { t: 'joined', code: r.code, selfId: player.id, players: r.infos, hostId: r.hostId!, config: r.config, mapId: r.mapId, phase: r.phase });
        if (r.phase === 'running') send(ws, { t: 'started', at: Date.now() });
        if (r.phase === 'ended' && r.endSummary()) send(ws, { t: 'ended', summary: r.endSummary()! });
        r.broadcastLobby();
        return;
      }
      if (msg.t === 'join' && !room) {
        const r = this.rooms.get(msg.code.toUpperCase());
        if (!r) return send(ws, { t: 'error', msg: '방을 찾을 수 없습니다: ' + msg.code });
        const p = r.addPlayer(ws, sanitizeName(msg.name), false, sanitizeClientId(msg.clientId));
        if (!p) return send(ws, { t: 'error', msg: '방이 가득 찼습니다. 최대 4명까지 참가할 수 있습니다.' });
        room = r;
        player = p;
        send(ws, { t: 'joined', code: r.code, selfId: p.id, players: r.infos, hostId: r.hostId!, config: r.config, mapId: r.mapId, phase: r.phase });
        if (r.phase === 'running') send(ws, { t: 'started', at: Date.now() });
        if (r.phase === 'ended' && r.endSummary()) send(ws, { t: 'ended', summary: r.endSummary()! });
        r.broadcastLobby();
        return;
      }
      if (room && player && player.ws === ws) {
        room.touch();
        room.handleMsg(player, msg);
      }
    });

    ws.on('close', () => {
      clearInterval(heartbeat);
      if (room && player && player.ws === ws) room.disconnectPlayer(player.id);
    });
    ws.on('error', () => {
      clearInterval(heartbeat);
      if (room && player && player.ws === ws) room.disconnectPlayer(player.id);
    });
  }
}

function sanitizeName(name: string): string {
  const n = String(name).trim().slice(0, 12);
  return n.length > 0 ? n : '플레이어';
}

function sanitizeClientId(clientId: unknown): string {
  const raw = typeof clientId === 'string' ? clientId : '';
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  return clean || genId();
}

function send(ws: WebSocket, msg: ServerMsg): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

