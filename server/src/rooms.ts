// Room management + authoritative game state (librarian/loot/timer/score arrive in later phases).
// Player movement is client-authoritative: the server just relays positions in snapshots.
import type { RawData, WebSocket } from 'ws';
import { customAlphabet } from 'nanoid';
import { cloneConfig, defaultConfig, type GameConfig } from '../../shared/config';
import { isGameConfigWithinBounds } from '../../shared/config-validation';
import type { ClientMsg, ServerMsg, PlayerInfo, Snapshot, PlayerSnap, NoiseKind, GameMode } from '../../shared/protocol';
import {
  entrance,
  patrolWaypoints,
  bookSpawns,
  globeSpawn,
  exitZone,
  pointInRect,
  dominoRows,
  MAP_W,
  MAP_H,
} from '../../shared/map';
import { createLibrarian, librarianStep, type LibrarianState, type HeardSound } from '../../shared/logic/librarian';
import {
  liftersInZone,
  stepLiftCharge,
  stepCarryDrop,
  carryCentroid,
  liftPlayersForMode,
  carrySpeedFactorForMode,
  selectLiftCarriers,
} from '../../shared/logic/lift';
import { propulsionSpeed } from '../../shared/logic/propulsion';
import { shiftBalanceProfile } from '../../shared/logic/shift-balance';
import { SpikeDetector, spikeMinPlayers } from '../../shared/logic/spike';
import { SessionLog } from './telemetry';
import type { EndSummary, BookSnap, GlobeSnap } from '../../shared/protocol';

const genCode = customAlphabet('ABCDEFGHJKLMNPQRSTUVWXYZ', 4);
const genId = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 8);
const genReconnectToken = customAlphabet('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', 32);

const TICK_MS = 1000 / 30;
const SNAP_MS = 1000 / 15;
export const RECONNECT_GRACE_MS = 15_000;
export const HEARTBEAT_INTERVAL_MS = 5_000;
const MAX_PLAYERS = 4;
const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_STATE_SPEED = 100_000;
const NOISE_KINDS = new Set<NoiseKind>(['domino', 'drop', 'squawk', 'crash']);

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
  reconnectToken: string | null; // humans only; never contains microphone/audio data
  reconnectUntil: number;
  reconnectTimer: NodeJS.Timeout | null;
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
  mode: GameMode = 'coop';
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
  seekerId: string | null = null;
  transferFreezeUntil = 0;
  tags = 0;
  tagCounts = new Map<string, number>();
  seekerTimesMs = new Map<string, number>();
  private seekerSinceMs = 0;
  private seekerDisconnectedAt = 0;
  private seekerCursor = 0;
  // A shift's adaptive rules are locked to the active roster at the opening bell. If somebody
  // permanently leaves after the reconnect window, the run ends instead of mixing 4p and 3p rules.
  private runPlayerCount = 0;
  private runPlayerNames = new Map<string, string>();
  private runPlayerBots = new Map<string, boolean>();
  lastSummary: EndSummary | null = null;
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
      reconnectToken: bot ? null : genReconnectToken(),
      reconnectUntil: 0,
      reconnectTimer: null,
    };
    if (bot) p.brain = { targetX: entrance.x, targetY: entrance.y, mode: 'quiet', remain: 1 };
    this.players.set(p.id, p);
    if (!bot && this.hostId === null) this.hostId = p.id;
    this.broadcastLobby();
    return p;
  }

  removePlayer(id: string): void {
    const nowMs = Date.now();
    const leaving = this.players.get(id);
    if (leaving?.reconnectTimer) clearTimeout(leaving.reconnectTimer);
    if (leaving?.carrying) this.dropCarried(leaving, nowMs);
    const wasSeeker = this.mode === 'shift' && this.seekerId === id;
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
    // Disconnected records still own their bounded reconnect reservation. Only end once a slot is
    // actually removed, so a second player who is also reconnecting keeps the full grace window.
    if (
      this.mode === 'shift' &&
      this.phase === 'running' &&
      this.runPlayerCount > 0 &&
      this.players.size < this.runPlayerCount
    ) {
      if (wasSeeker) {
        this.commitSeekerTime(id, nowMs);
        this.seekerId = null;
        this.seekerSinceMs = 0;
        this.seekerDisconnectedAt = 0;
        this.transferFreezeUntil = 0;
      }
      this.endRun('insufficient-players', nowMs);
    } else if (wasSeeker) {
      this.transferDisconnectedSeeker(leaving ?? null, nowMs);
    }
    this.broadcastLobby();
  }

  // Keep the full authoritative player record reserved while a browser reconnects. In particular,
  // hostId, loot ownership, position and the in-progress run survive a transient network loss.
  disconnectPlayer(id: string, socket: WebSocket): void {
    const p = this.players.get(id);
    if (!p || p.bot || p.ws !== socket) return; // stale close from a replaced duplicate socket
    p.ws = null;
    p.v = 0; // a disconnected microphone must never remain an infinite noise source
    p.vx = 0;
    p.vy = 0;
    if (this.mode === 'shift' && this.phase === 'running' && this.seekerId === id) {
      this.seekerDisconnectedAt = Date.now();
    }
    p.reconnectUntil = Date.now() + RECONNECT_GRACE_MS;
    if (p.reconnectTimer) clearTimeout(p.reconnectTimer);
    p.reconnectTimer = setTimeout(() => {
      const current = this.players.get(id);
      if (current && current.ws === null && Date.now() >= current.reconnectUntil) this.removePlayer(id);
    }, RECONNECT_GRACE_MS + 10);
    p.reconnectTimer.unref();
  }

  // A valid token may also replace an already-active duplicate connection (for example after a
  // browser network handoff). Rotating the token makes the superseded socket unable to take back
  // the slot, and assigning the new socket before terminating the old one makes its close harmless.
  reconnectPlayer(ws: WebSocket, token: string): PlayerConn | null {
    const now = Date.now();
    const p = [...this.players.values()].find(
      (candidate) =>
        !candidate.bot &&
        candidate.reconnectToken === token &&
        (candidate.ws !== null || candidate.reconnectUntil >= now),
    );
    if (!p) return null;

    const replaced = p.ws;
    if (p.reconnectTimer) clearTimeout(p.reconnectTimer);
    p.reconnectTimer = null;
    p.reconnectUntil = 0;
    p.reconnectToken = genReconnectToken();
    p.ws = ws;
    if (p.id === this.seekerId) this.seekerDisconnectedAt = 0;
    if (replaced && replaced !== ws) replaced.terminate();
    return p;
  }

  handleMsg(p: PlayerConn, msg: ClientMsg): void {
    switch (msg.t) {
      case 'state':
        // During a role-transfer beat the server position wins. This prevents an in-flight
        // client-authoritative packet from undoing the former seeker's entrance teleport.
        if (!(this.mode === 'shift' && this.phase === 'running' && Date.now() < this.transferFreezeUntil)) {
          p.x = msg.x;
          p.y = msg.y;
          p.vx = msg.vx;
          p.vy = msg.vy;
        } else {
          p.vx = 0;
          p.vy = 0;
        }
        p.v = Math.min(1, Math.max(0, msg.v));
        break;
      case 'noise':
        this.onNoise(msg.x, msg.y, msg.loudness, msg.kind, p.id);
        break;
      case 'domino':
        // relay trigger only — each client replays the cascade with local physics
        if (this.phase === 'running') {
          this.broadcast({ t: 'domino', rowId: msg.rowId, index: msg.index, dir: msg.dir, by: p.id });
        }
        break;
      case 'start':
        if (p.id === this.hostId && this.phase !== 'running') {
          const activePlayers = [...this.players.values()].filter((candidate) => candidate.bot || candidate.ws !== null);
          const awaitingReconnect = [...this.players.values()].some((candidate) => !candidate.bot && candidate.ws === null);
          if (awaitingReconnect) {
            if (p.ws) send(p.ws, { t: 'error', msg: '재접속 대기 중인 플레이어가 있습니다. 최대 15초 뒤 다시 시작해주세요.' });
          } else if (this.mode === 'shift' && activePlayers.length < 2) {
            if (p.ws) send(p.ws, { t: 'error', msg: '사서 교대 근무는 최소 2명이 필요합니다.' });
          } else {
            this.startRun();
          }
        }
        break;
      case 'setMode':
        // Mode selection is a host-owned lobby/result-screen decision. A running match is never
        // rewritten underneath clients, while the result screen may tee up a different next run.
        if (p.id === this.hostId && this.phase !== 'running') {
          this.mode = msg.mode;
          this.broadcastLobby();
        }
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
        if (p.id === this.hostId) this.botsShouting = msg.on;
        break;
      case 'respawned':
        if (p.arrested) {
          p.arrested = false;
          p.graceUntil = Date.now() + this.config.arrest.graceSec * 1000; // post-respawn immunity
        }
        break;
    }
  }

  botsShouting = false;

  // Discrete noise event: relay to everyone AND feed the librarian's ears.
  onNoise(x: number, y: number, loudness: number, kind: NoiseKind, by: string): void {
    if (this.phase === 'ended') return;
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

  private activeRunTimerSec(): number {
    if (this.mode !== 'shift') return this.config.run.timerSec;
    return shiftBalanceProfile(this.config, this.balancePlayerCount()).timerSec;
  }

  private balancePlayerCount(): number {
    // Co-op keeps its original live-roster lift scaling. Only rotating-seeker mode must lock every
    // adaptive rule to one roster so timer, pursuit, hearing, grace and lift never disagree.
    if (this.mode !== 'shift') return this.players.size;
    if (this.runPlayerCount > 0) return this.runPlayerCount;
    return [...this.players.values()].filter((player) => player.bot || player.ws !== null).length;
  }

  startRun(): void {
    const runPlayers = [...this.players.values()].filter((player) => player.bot || player.ws !== null);
    this.phase = 'running';
    this.startedAt = Date.now();
    this.lib = this.mode === 'coop' ? createLibrarian(patrolWaypoints) : null;
    this.recentSounds = [];
    this.books = bookSpawns.map((b, i) => ({ id: i, x: b.x, y: b.y, state: 'floor', holder: null }));
    this.globe = { x: globeSpawn.x, y: globeSpawn.y, state: 'idle', charge: 0, carriers: [], belowTalk: new Map() };
    this.score = 0;
    this.lastSummary = null;
    this.arrests = 0;
    this.tags = 0;
    this.runPlayerCount = runPlayers.length;
    this.tagCounts = new Map(runPlayers.map((player) => [player.id, 0]));
    this.seekerTimesMs = new Map(runPlayers.map((player) => [player.id, 0]));
    this.runPlayerNames = new Map(runPlayers.map((player) => [player.id, player.name]));
    this.runPlayerBots = new Map(runPlayers.map((player) => [player.id, player.bot]));
    this.seekerId = null;
    this.seekerSinceMs = 0;
    this.seekerDisconnectedAt = 0;
    this.transferFreezeUntil = 0;
    this.spikes = new SpikeDetector();
    this.vSeries = [];
    this.log?.close();
    this.log = new SessionLog(`${this.code}-${this.startedAt}`);
    this.log.write({
      type: 'meta',
      code: this.code,
      startedAt: this.startedAt,
      players: runPlayers.map((player) => ({ id: player.id, name: player.name, bot: player.bot })),
      config: this.config,
      mode: this.mode,
      shiftBalance: this.mode === 'shift' ? shiftBalanceProfile(this.config, this.runPlayerCount) : null,
    });
    for (const p of this.players.values()) {
      p.arrested = false;
      p.carrying = null;
      p.heldBookId = null;
      p.graceUntil = 0;
      // Reset humans too, so a disconnected client cannot leak its old-run position into a new run.
      p.x = entrance.x;
      p.y = entrance.y;
      p.vx = 0;
      p.vy = 0;
      p.v = 0;
    }
    if (this.mode === 'shift') {
      const balance = shiftBalanceProfile(this.config, this.runPlayerCount);
      this.seekerId = this.selectInitialSeeker();
      this.seekerSinceMs = this.startedAt;
      // Every runner starts protected long enough to leave the shared entrance spawn. Without
      // this short opening grace the first server tick would tag someone before anyone can move.
      for (const p of this.players.values()) {
        if (p.id !== this.seekerId) p.graceUntil = this.startedAt + balance.formerGraceSec * 1000;
      }
      this.transferFreezeUntil = this.startedAt + this.config.shift.transferFreezeSec * 1000;
    }
    this.broadcast({ t: 'started', at: this.startedAt, runPlayerCount: this.runPlayerCount });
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

    if (this.mode === 'shift') {
      this.updateShift(nowMs);
    } else if (this.lib) {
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
    if ((nowMs - this.startedAt) / 1000 >= this.activeRunTimerSec()) this.endRun('timer', nowMs);

    this.snapAcc += dtSec * 1000;
    if (this.snapAcc >= SNAP_MS) {
      this.snapAcc = 0;
      this.broadcast(this.makeSnapshot(nowMs));
    }
  }

  private selectInitialSeeker(): string | null {
    const humans = [...this.players.values()].filter((p) => !p.bot && p.ws !== null);
    const pool = humans.length > 0 ? humans : [...this.players.values()].filter((p) => p.bot);
    if (pool.length === 0) return null;
    const selected = pool[this.seekerCursor % pool.length];
    this.seekerCursor = (this.seekerCursor + 1) % Math.max(1, pool.length);
    return selected.id;
  }

  private activeRunners(excludeId?: string): PlayerConn[] {
    const eligible = [...this.players.values()].filter(
      (p) => p.id !== excludeId && !p.arrested && (p.bot || p.ws !== null),
    );
    // A human should inherit the starring role before a harness bot. Map insertion order keeps
    // the choice deterministic for integration tests and repeatable live sessions.
    return [
      ...eligible.filter((p) => !p.bot),
      ...eligible.filter((p) => p.bot),
    ];
  }

  private updateShift(nowMs: number): void {
    if (!this.seekerId) {
      const replacement = this.activeRunners()[0];
      if (replacement) {
        this.seekerId = replacement.id;
        this.seekerSinceMs = nowMs;
      }
      return;
    }

    const seeker = this.players.get(this.seekerId);
    if (!seeker) {
      this.transferDisconnectedSeeker(null, nowMs);
      return;
    }
    if (!seeker.bot && seeker.ws === null) {
      if (this.seekerDisconnectedAt === 0) this.seekerDisconnectedAt = nowMs;
      if (nowMs - this.seekerDisconnectedAt >= this.config.shift.disconnectTransferSec * 1000) {
        this.transferDisconnectedSeeker(seeker, nowMs);
      }
      return;
    }
    this.seekerDisconnectedAt = 0;
    if (nowMs < this.transferFreezeUntil) return;

    for (const runner of this.activeRunners(seeker.id)) {
      if (nowMs < runner.graceUntil) continue;
      if (Math.hypot(runner.x - seeker.x, runner.y - seeker.y) <= this.config.shift.tagRadius) {
        this.passSeekerRole(seeker, runner, nowMs);
        return;
      }
    }
  }

  private passSeekerRole(former: PlayerConn, next: PlayerConn, nowMs: number): void {
    const tagX = next.x;
    const tagY = next.y;
    if (next.carrying) this.dropCarried(next, nowMs);

    this.commitSeekerTime(former.id, nowMs);
    this.tags++;
    this.tagCounts.set(former.id, (this.tagCounts.get(former.id) ?? 0) + 1);

    former.x = entrance.x;
    former.y = entrance.y;
    former.vx = 0;
    former.vy = 0;
    former.graceUntil = nowMs + shiftBalanceProfile(this.config, this.balancePlayerCount()).formerGraceSec * 1000;
    next.vx = 0;
    next.vy = 0;
    next.graceUntil = 0;
    this.seekerId = next.id;
    this.seekerSinceMs = nowMs;
    this.transferFreezeUntil = nowMs + this.config.shift.transferFreezeSec * 1000;
    this.grantBystanderGrace(former.id, next.id, nowMs);

    this.log?.write({ type: 'tag', t: this.tSec(), fromId: former.id, toId: next.id, x: tagX, y: tagY });
    this.broadcast({
      t: 'tag',
      fromId: former.id,
      toId: next.id,
      x: tagX,
      y: tagY,
      at: nowMs,
      freezeUntil: this.transferFreezeUntil,
    });
  }

  private transferDisconnectedSeeker(former: PlayerConn | null, nowMs: number): void {
    const formerId = former?.id ?? this.seekerId;
    if (formerId) this.commitSeekerTime(formerId, nowMs);
    const replacement = this.activeRunners(formerId ?? undefined)[0] ?? null;
    this.seekerDisconnectedAt = 0;
    if (!replacement) {
      this.seekerId = null;
      this.seekerSinceMs = 0;
      this.transferFreezeUntil = 0;
      return;
    }
    if (replacement.carrying) this.dropCarried(replacement, nowMs);
    if (former) {
      former.x = entrance.x;
      former.y = entrance.y;
      former.vx = 0;
      former.vy = 0;
      former.graceUntil = nowMs + shiftBalanceProfile(this.config, this.balancePlayerCount()).formerGraceSec * 1000;
    }
    replacement.graceUntil = 0;
    this.seekerId = replacement.id;
    this.seekerSinceMs = nowMs;
    this.transferFreezeUntil = nowMs + this.config.shift.transferFreezeSec * 1000;
    this.grantBystanderGrace(formerId ?? null, replacement.id, nowMs);
    this.log?.write({
      type: 'tag',
      reason: 'disconnect',
      t: this.tSec(),
      fromId: formerId ?? 'server',
      toId: replacement.id,
      x: replacement.x,
      y: replacement.y,
    });
    this.broadcast({
      t: 'tag',
      fromId: formerId ?? 'server',
      toId: replacement.id,
      x: replacement.x,
      y: replacement.y,
      at: nowMs,
      freezeUntil: this.transferFreezeUntil,
    });
  }

  private commitSeekerTime(playerId: string, nowMs: number): void {
    if (this.seekerSinceMs <= 0) return;
    const elapsed = Math.max(0, nowMs - this.seekerSinceMs);
    this.seekerTimesMs.set(playerId, (this.seekerTimesMs.get(playerId) ?? 0) + elapsed);
  }

  private grantBystanderGrace(formerId: string | null, newSeekerId: string, nowMs: number): void {
    const until = nowMs + this.config.shift.bystanderGraceSec * 1000;
    for (const player of this.players.values()) {
      if (player.id === formerId || player.id === newSeekerId || player.arrested) continue;
      player.graceUntil = Math.max(player.graceUntil, until);
    }
  }

  private updateBots(dtSec: number): void {
    for (const p of this.players.values()) {
      const b = p.brain;
      if (!b || p.arrested) continue;
      const isSeeker = this.mode === 'shift' && p.id === this.seekerId;
      // volume pattern state machine (or forced full shout for lift testing)
      b.remain -= dtSec;
      if (isSeeker) {
        // A bot seeker continuously calls out and pursues the closest runner. It remains a
        // microphone-volume-driven actor rather than receiving a separate movement system.
        p.v = 0.85;
      } else if (this.botsShouting) {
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
      if (Date.now() < this.transferFreezeUntil) {
        p.vx = 0;
        p.vy = 0;
        continue;
      }
      // The seeker tracks the nearest active runner. Harness bots otherwise converge on the
      // globe when forced to shout, or keep their existing random wandering behavior.
      if (isSeeker) {
        const nearest = this.activeRunners(p.id).sort(
          (a, z) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(z.x - p.x, z.y - p.y),
        )[0];
        if (nearest) {
          b.targetX = nearest.x;
          b.targetY = nearest.y;
        }
      } else if (this.botsShouting) {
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
      if (isSeeker) speed *= shiftBalanceProfile(this.config, this.balancePlayerCount()).seekerSpeedFactor;
      if (p.carrying === 'globe') {
        speed *= carrySpeedFactorForMode(this.config, this.mode, this.balancePlayerCount());
      }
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
      if (p.arrested || (this.mode === 'shift' && p.id === this.seekerId)) continue;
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
    const requiredLiftPlayers = liftPlayersForMode(this.config.lift.players, this.mode, this.balancePlayerCount());
    if (g.state === 'idle') {
      const cands = [...this.players.values()].map((p) => ({
        id: p.id,
        x: p.x,
        y: p.y,
        v: p.v,
        // The player-controlled librarian cannot help the thieves lift their objective.
        arrested: p.arrested || (this.mode === 'shift' && p.id === this.seekerId),
        carrying: p.carrying !== null,
      }));
      const lifters = liftersInZone(cands, g, this.config);
      const r = stepLiftCharge(g.charge, lifters.length, dtSec, this.config, requiredLiftPlayers);
      g.charge = r.charge;
      if (r.lifted) {
        const carriers = selectLiftCarriers(lifters, g, requiredLiftPlayers);
        g.state = 'held';
        g.carriers = carriers.map((carrier) => carrier.id);
        g.belowTalk = new Map();
        for (const carrier of carriers) {
          const p = this.players.get(carrier.id)!;
          p.carrying = 'globe';
        }
      }
    } else if (g.state === 'held') {
      const carriers = g.carriers
        .map((id) => this.players.get(id))
        .filter((p): p is PlayerConn => !!p && !(this.mode === 'shift' && p.id === this.seekerId));
      if (carriers.length < requiredLiftPlayers) {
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
    const humans = [...this.players.values()].filter((p) => !p.bot && p.ws !== null);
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

  endRun(reason: 'timer' | 'globe-banked' | 'insufficient-players', nowMs: number): void {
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

  protected makeSummary(reason: 'timer' | 'globe-banked' | 'insufficient-players', nowMs: number): EndSummary {
    const durationSec = (nowMs - this.startedAt) / 1000;
    const seekerTimesMs = new Map(this.seekerTimesMs);
    if (this.mode === 'shift' && this.seekerId && this.seekerSinceMs > 0) {
      seekerTimesMs.set(
        this.seekerId,
        (seekerTimesMs.get(this.seekerId) ?? 0) + Math.max(0, nowMs - this.seekerSinceMs),
      );
    }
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
      mode: this.mode,
      runPlayerCount: this.runPlayerCount,
      tags: this.tags,
      tagCounts: Object.fromEntries(this.tagCounts),
      seekerTimesSec: Object.fromEntries(
        [...seekerTimesMs].map(([id, ms]) => [id, Math.round((ms / 1000) * 10) / 10]),
      ),
      playerNames: Object.fromEntries(this.runPlayerNames),
      playerBots: Object.fromEntries(this.runPlayerBots),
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
      role: this.mode === 'shift' && p.id === this.seekerId ? 'seeker' : 'runner',
      tagImmuneUntil: this.mode === 'shift' ? p.graceUntil : 0,
    }));
    return {
      t: 'snap',
      at: nowMs,
      runStartedAt: this.startedAt > 0 ? this.startedAt : null,
      runPlayerCount: this.runPlayerCount || this.players.size,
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
                arrested: p.arrested || (this.mode === 'shift' && p.id === this.seekerId),
                carrying: p.carrying !== null,
              })),
              this.globe,
              this.config,
            ).length
          : 0,
        requiredPlayers: liftPlayersForMode(this.config.lift.players, this.mode, this.balancePlayerCount()),
        carriers: this.globe.carriers,
      } satisfies GlobeSnap,
      remainSec: Math.max(0, this.activeRunTimerSec() - (nowMs - this.startedAt) / 1000),
      score: this.score,
      phase: this.phase,
      mode: this.mode,
      seekerId: this.mode === 'shift' ? this.seekerId : null,
      transferFreezeUntil: this.mode === 'shift' ? this.transferFreezeUntil : 0,
    };
  }

  broadcast(msg: ServerMsg): void {
    const raw = JSON.stringify(msg);
    for (const p of this.players.values()) {
      if (p.ws && p.ws.readyState === p.ws.OPEN) p.ws.send(raw);
    }
  }

  broadcastLobby(): void {
    this.broadcast({ t: 'lobby', players: this.infos, hostId: this.hostId ?? '', mode: this.mode });
  }

  stop(): void {
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
    for (const p of this.players.values()) {
      if (p.reconnectTimer) clearTimeout(p.reconnectTimer);
      p.reconnectTimer = null;
    }
    this.log?.close();
    this.log = null;
  }
}

export class RoomManager {
  rooms = new Map<string, Room>();

  handleConnection(ws: WebSocket): void {
    let room: Room | null = null;
    let player: PlayerConn | null = null;
    let heartbeatAlive = true;

    // Browser WebSockets answer ping frames automatically. Terminating a half-open socket makes
    // its player enter the same bounded reconnect grace path as any other abnormal disconnect.
    ws.on('pong', () => {
      heartbeatAlive = true;
    });
    ws.on('error', () => {
      // close/heartbeat owns cleanup; consuming the EventEmitter error avoids a process crash.
    });
    const heartbeat = setInterval(() => {
      if (ws.readyState !== ws.OPEN) return;
      if (!heartbeatAlive) {
        ws.terminate();
        return;
      }
      heartbeatAlive = false;
      ws.ping();
    }, HEARTBEAT_INTERVAL_MS);
    heartbeat.unref();

    ws.on('message', (data, isBinary) => {
      // Once a reconnect token replaces this socket, it cannot mutate the shared player record.
      if (room && player && player.ws !== ws) return;
      const withinLimit = rawDataByteLength(data) <= MAX_MESSAGE_BYTES;
      const msg = !isBinary && withinLimit ? normalizeClientMsg(rawDataToString(data)) : null;
      if (!msg) {
        send(ws, { t: 'error', msg: '잘못된 WebSocket 메시지입니다.' });
        return;
      }

      if (msg.t === 'create' && !room) {
        const r = new Room((empty) => this.rooms.delete(empty.code));
        this.rooms.set(r.code, r);
        room = r;
        player = r.addPlayer(ws, sanitizeName(msg.name))!;
        sendJoined(ws, r, player, false);
        r.broadcastLobby();
        return;
      }
      if (msg.t === 'join' && !room) {
        const r = this.rooms.get(msg.code);
        if (!r) return send(ws, { t: 'error', msg: '방을 찾을 수 없습니다: ' + msg.code });
        if (r.phase === 'running') {
          return send(ws, { t: 'error', msg: '이미 게임이 진행 중입니다. 다음 판에 참가해주세요.' });
        }
        const p = r.addPlayer(ws, sanitizeName(msg.name));
        if (!p) return send(ws, { t: 'error', msg: '방이 가득 찼습니다 (최대 4인)' });
        room = r;
        player = p;
        sendJoined(ws, r, p, false);
        r.broadcastLobby();
        return;
      }
      if (msg.t === 'reconnect' && !room) {
        const r = this.rooms.get(msg.code);
        const p = r?.reconnectPlayer(ws, msg.token) ?? null;
        if (!r || !p) {
          send(ws, { t: 'error', msg: '재접속 시간이 만료되었거나 인증 정보가 올바르지 않습니다.' });
          return;
        }
        room = r;
        player = p;
        sendJoined(ws, r, p, true);
        // Do not emit `started`: an in-place reconnect must not reset the client's current run.
        // A fresh snapshot is enough to close the interpolation gap and works in every phase.
        send(ws, r.makeSnapshot(Date.now()));
        if (p.arrested) send(ws, { t: 'arrest', playerId: p.id, x: p.x, y: p.y });
        if (r.phase === 'ended' && r.lastSummary) send(ws, { t: 'ended', summary: r.lastSummary });
        r.broadcastLobby();
        return;
      }
      if (room && player) room.handleMsg(player, msg);
    });

    ws.on('close', () => {
      clearInterval(heartbeat);
      if (room && player) room.disconnectPlayer(player.id, ws);
    });
  }
}

function sanitizeName(name: string): string {
  const n = String(name).trim().slice(0, 12);
  return n.length > 0 ? n : '플레이어';
}

// Public WebSocket input is untrusted. Rebuild each supported message from validated primitives so
// malformed JSON, non-finite numbers, and partial config objects never reach the room tick.
function normalizeClientMsg(raw: string): ClientMsg | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || typeof value.t !== 'string') return null;

  switch (value.t) {
    case 'create':
      return typeof value.name === 'string' ? { t: 'create', name: value.name } : null;
    case 'join': {
      if (typeof value.code !== 'string' || typeof value.name !== 'string') return null;
      const code = value.code.trim().toUpperCase();
      return /^[A-HJ-NP-Z]{4}$/.test(code) ? { t: 'join', code, name: value.name } : null;
    }
    case 'reconnect': {
      if (typeof value.code !== 'string' || typeof value.token !== 'string') return null;
      const code = value.code.trim().toUpperCase();
      if (!/^[A-HJ-NP-Z]{4}$/.test(code) || !/^[A-Za-z0-9]{32}$/.test(value.token)) return null;
      return { t: 'reconnect', code, token: value.token };
    }
    case 'addBot':
      return { t: 'addBot' };
    case 'botsShout':
      return typeof value.on === 'boolean' ? { t: 'botsShout', on: value.on } : null;
    case 'setMode':
      return value.mode === 'coop' || value.mode === 'shift' ? { t: 'setMode', mode: value.mode } : null;
    case 'start':
      return { t: 'start' };
    case 'state': {
      const { x, y, vx, vy, v } = value;
      if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(vx) || !isFiniteNumber(vy) || !isFiniteNumber(v)) {
        return null;
      }
      return {
        t: 'state',
        // The arrest throw briefly travels outside the map, so retain a generous finite margin.
        x: clamp(x, -MAP_W, MAP_W * 2),
        y: clamp(y, -MAP_H, MAP_H * 2),
        vx: clamp(vx, -MAX_STATE_SPEED, MAX_STATE_SPEED),
        vy: clamp(vy, -MAX_STATE_SPEED, MAX_STATE_SPEED),
        v: clamp(v, 0, 1),
      };
    }
    case 'noise': {
      const { x, y, loudness } = value;
      if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(loudness)) return null;
      if (typeof value.kind !== 'string' || !NOISE_KINDS.has(value.kind as NoiseKind)) return null;
      return {
        t: 'noise',
        x: clamp(x, -MAP_W, MAP_W * 2),
        y: clamp(y, -MAP_H, MAP_H * 2),
        loudness: clamp(loudness, 0, 1),
        kind: value.kind as NoiseKind,
      };
    }
    case 'domino': {
      if (typeof value.rowId !== 'string' || !isIntegerNumber(value.index) || !isFiniteNumber(value.dir)) return null;
      const row = dominoRows.find((r) => r.id === value.rowId);
      if (!row || value.index < 0 || value.index >= row.count || value.dir === 0) return null;
      return { t: 'domino', rowId: row.id, index: value.index, dir: Math.sign(value.dir) };
    }
    case 'config': {
      const config = normalizeConfig(value.config);
      return config ? { t: 'config', config } : null;
    }
    case 'respawned':
      return { t: 'respawned' };
    default:
      return null;
  }
}

function normalizeConfig(value: unknown): GameConfig | null {
  const copied = copyConfigShape(value, defaultConfig);
  if (copied === INVALID) return null;
  const cfg = copied as GameConfig;
  return isGameConfigWithinBounds(cfg) ? cfg : null;
}

const INVALID = Symbol('invalid-config');

function copyConfigShape(value: unknown, template: unknown): unknown | typeof INVALID {
  if (typeof template === 'number') return isFiniteNumber(value) ? value : INVALID;
  if (typeof template === 'boolean') return typeof value === 'boolean' ? value : INVALID;
  if (!isRecord(template) || !isRecord(value)) return INVALID;

  const out: Record<string, unknown> = {};
  for (const [key, expected] of Object.entries(template)) {
    const copied = copyConfigShape(value[key], expected);
    if (copied === INVALID) return INVALID;
    out[key] = copied;
  }
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isIntegerNumber(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function rawDataByteLength(data: RawData): number {
  return Array.isArray(data) ? data.reduce((sum, chunk) => sum + chunk.byteLength, 0) : data.byteLength;
}

function rawDataToString(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return data.toString('utf8');
}

function send(ws: WebSocket, msg: ServerMsg): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function sendJoined(ws: WebSocket, room: Room, player: PlayerConn, resumed: boolean): void {
  // Bots never own sockets, so a human reaching this helper always has a reconnect token.
  if (!player.reconnectToken) return;
  send(ws, {
    t: 'joined',
    code: room.code,
    selfId: player.id,
    players: room.infos,
    hostId: room.hostId ?? '',
    config: room.config,
    reconnectToken: player.reconnectToken,
    resumed,
    mode: room.mode,
  });
}
