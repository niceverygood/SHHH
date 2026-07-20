// WS client: room join, 15Hz state send, snapshot interpolation buffer (100ms) for remote entities.
import type {
  ClientMsg,
  ServerMsg,
  PlayerInfo,
  Snapshot,
  PlayerSnap,
  EndSummary,
  NoiseKind,
  LibMode,
  GameEvent,
} from '../../../shared/protocol';
import { WS_CLOSE } from '../../../shared/protocol';
import type { GameConfig } from '../../../shared/config';
import type { MapId } from '../../../shared/map';

export interface InterpolatedState {
  players: Map<string, PlayerSnap>;
  lib: { x: number; y: number; mode: LibMode; heat: number; chaseTargetId: string | null } | null;
  snap: Snapshot | null; // latest raw snapshot (books/globe/timer/score read directly)
}

export type ConnectionState = 'connected' | 'reconnecting' | 'offline';

export interface ConnectionStats {
  state: ConnectionState;
  reconnectAttempt: number;
  nextReconnectDelayMs: number;
  lastSnapshotAgeMs: number | null;
  rttMs: number | null;
  avgRttMs: number | null;
  sentPings: number;
  lostPings: number;
  recentPingLossPct: number;
  pendingPings: number;
  bufferedSnapshots: number;
}

export interface ServerEndpointInfo {
  input: string;
  ws: string;
  http: string;
  label: string;
}

export interface NetHandlers {
  onLobby?(players: PlayerInfo[], hostId: string, mapId: MapId, phase: Snapshot['phase']): void;
  onStarted?(): void;
  onNoise?(x: number, y: number, loudness: number, kind: NoiseKind, by: string): void;
  onDomino?(rowId: string, index: number, dir: number, by: string): void;
  onArrest?(playerId: string, x: number, y: number): void;
  onGameEvent?(ev: GameEvent): void;
  onConfig?(config: GameConfig): void;
  onEnded?(summary: EndSummary): void;
  onError?(msg: string): void;
  onConnection?(state: ConnectionState): void;
}

// Normalize a user-entered server address ("play.example.com", "wss://x", "http://ip:8787", "")
// into { ws, http } endpoints. Empty input = the origin that served this page (web default).
export function resolveServer(input: string): { ws: string; http: string; label: string } {
  const raw = input.trim();
  if (!raw) {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return { ws: `${proto}://${location.host}/ws`, http: '', label: location.host };
  }
  let host = raw.replace(/\/+$/, '');
  let secure = !/^(ws|http):\/\//i.test(host); // bare host defaults to secure (public deployments)
  host = host.replace(/^(wss?|https?):\/\//i, (m) => {
    secure = m.toLowerCase().startsWith('wss') || m.toLowerCase().startsWith('https');
    return '';
  });
  if (/^(localhost|127\.|192\.168\.|10\.)/.test(host)) secure = false; // local nets are plain ws
  return {
    ws: `${secure ? 'wss' : 'ws'}://${host}/ws`,
    http: `${secure ? 'https' : 'http'}://${host}`,
    label: host,
  };
}

export class NetClient {
  ws: WebSocket | null = null;
  selfId = '';
  code = '';
  hostId = '';
  mapId: MapId = 'library';
  players: PlayerInfo[] = [];
  config: GameConfig | null = null;
  phase: Snapshot['phase'] = 'lobby';
  endedSummary: EndSummary | null = null;
  handlers: NetHandlers = {};
  private buffer: Array<{ rxAt: number; snap: Snapshot }> = [];
  private lastSend = 0;
  private httpBase = ''; // REST base for the connected game server ('' = same origin)
  private serverInput = '';
  private clientId = stableClientId();
  private currentName = '';
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private reconnectDelayMs = 0;
  private intentionalClose = false;
  private connectionState: ConnectionState = 'offline';
  private lastSnapshotRxAt = 0;
  private socketSeq = 0;
  private pingSeq = 0;
  private lastPingAt = 0;
  private pendingPings = new Map<number, number>();
  private rttMs: number | null = null;
  private avgRttMs: number | null = null;
  private sentPings = 0;
  private lostPings = 0;
  private recentPingResults: boolean[] = [];

  connect(server = ''): Promise<void> {
    this.serverInput = server;
    const r = resolveServer(server);
    this.httpBase = r.http;
    this.intentionalClose = false;
    this.resetLatencyStats();
    this.socketSeq++;
    const socketId = this.socketSeq;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      this.ws.close();
    }
    const ws = new WebSocket(r.ws);
    this.ws = ws;
    return new Promise((resolve, reject) => {
      let opened = false;
      let settled = false;
      const fail = () => {
        if (socketId !== this.socketSeq) return;
        if (settled) return;
        settled = true;
        reject(new Error(`서버에 연결할 수 없습니다: ${r.label}`));
      };
      ws.addEventListener('open', () => {
        if (socketId !== this.socketSeq) return;
        if (settled) return;
        settled = true;
        opened = true;
        this.reconnectAttempt = 0;
        this.reconnectDelayMs = 0;
        this.resetLatencyStats();
        this.setConnectionState('connected');
        resolve();
      });
      ws.addEventListener('error', () => {
        if (socketId !== this.socketSeq) return;
        if (!opened) fail();
      });
      ws.addEventListener('close', (ev) => {
        if (socketId !== this.socketSeq) return;
        if (!opened) fail();
        this.onClose(opened, socketId, ev.code);
      });
      ws.addEventListener('message', (ev) => {
        if (socketId === this.socketSeq) this.onMessage(ev.data as string);
      });
    });
  }

  // REST endpoints (survey/telemetry) must follow the GAME server, not the page origin.
  apiUrl(path: string): string {
    return this.httpBase + path;
  }

  endpointInfo(): ServerEndpointInfo {
    const resolved = resolveServer(this.serverInput);
    return {
      input: this.serverInput,
      ws: resolved.ws,
      http: resolved.http || location.origin,
      label: resolved.label,
    };
  }

  private send(msg: ClientMsg): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  createRoom(name: string): Promise<void> {
    this.currentName = name;
    const p = this.waitJoined();
    if (!this.send({ t: 'create', name, clientId: this.clientId })) {
      this.rejectPendingJoin(new Error('서버에 연결되어 있지 않습니다.'));
    }
    return p;
  }

  joinRoom(code: string, name: string): Promise<void> {
    this.currentName = name;
    this.code = code.toUpperCase();
    const p = this.waitJoined();
    if (!this.send({ t: 'join', code: this.code, name, clientId: this.clientId })) {
      this.rejectPendingJoin(new Error('서버에 연결되어 있지 않습니다.'));
    }
    return p;
  }

  private waitJoined(): Promise<void> {
    if (this.pendingJoin) this.rejectPendingJoin(new Error('이전 방 요청이 취소되었습니다.'));
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.rejectPendingJoin(new Error('방 요청 시간이 초과되었습니다. 서버 상태와 방 코드를 확인하세요.'));
      }, 8000);
      this.pendingJoin = { resolve, reject, timer };
    });
  }
  private pendingJoin: { resolve: () => void; reject: (e: Error) => void; timer: number } | null = null;

  private resolvePendingJoin(): void {
    if (!this.pendingJoin) return;
    window.clearTimeout(this.pendingJoin.timer);
    this.pendingJoin.resolve();
    this.pendingJoin = null;
  }

  private rejectPendingJoin(error: Error): void {
    if (!this.pendingJoin) return;
    window.clearTimeout(this.pendingJoin.timer);
    this.pendingJoin.reject(error);
    this.pendingJoin = null;
  }

  start(): void {
    this.send({ t: 'start' });
  }
  backToLobby(): void {
    this.send({ t: 'backToLobby' });
  }
  addBot(): void {
    this.send({ t: 'addBot' });
  }
  setReady(on: boolean): void {
    this.send({ t: 'ready', on });
  }
  botsShout(on: boolean): void {
    this.send({ t: 'botsShout', on });
  }
  selectMap(mapId: MapId): void {
    this.mapId = mapId;
    this.send({ t: 'selectMap', mapId });
  }
  sendConfig(config: GameConfig): void {
    this.send({ t: 'config', config });
  }
  sendNoise(x: number, y: number, loudness: number, kind: NoiseKind): void {
    this.send({ t: 'noise', x, y, loudness, kind });
  }
  sendDomino(rowId: string, index: number, dir: number): void {
    this.send({ t: 'domino', rowId, index, dir });
  }
  sendVase(id: number): void {
    this.send({ t: 'vase', id });
  }
  sendThrowBook(tx: number, ty: number): void {
    this.send({ t: 'throwBook', tx, ty });
  }
  sendMarkClip(): void {
    this.send({ t: 'markClip' });
  }
  sendRespawned(): void {
    this.send({ t: 'respawned' });
  }

  // Throttled to cfg.net.sendHz by the caller's frame loop.
  maybeSendState(nowMs: number, x: number, y: number, vx: number, vy: number, v: number, sendHz: number): void {
    if (nowMs - this.lastSend < 1000 / sendHz) return;
    this.lastSend = nowMs;
    this.send({ t: 'state', x, y, vx, vy, v });
  }

  private onMessage(raw: string): void {
    let msg: ServerMsg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    switch (msg.t) {
      case 'joined':
        this.selfId = msg.selfId;
        this.code = msg.code;
        this.players = msg.players;
        this.hostId = msg.hostId;
        this.config = msg.config;
        this.mapId = msg.mapId;
        this.phase = msg.phase;
        this.reconnectAttempt = 0;
        this.reconnectDelayMs = 0;
        this.setConnectionState('connected');
        this.resolvePendingJoin();
        break;
      case 'lobby':
        this.players = msg.players;
        this.hostId = msg.hostId;
        this.mapId = msg.mapId;
        this.phase = msg.phase;
        this.handlers.onLobby?.(msg.players, msg.hostId, msg.mapId, msg.phase);
        break;
      case 'started':
        this.buffer = [];
        this.phase = 'running';
        this.endedSummary = null;
        this.handlers.onStarted?.();
        break;
      case 'snap':
        this.phase = msg.phase;
        this.lastSnapshotRxAt = performance.now();
        this.buffer.push({ rxAt: this.lastSnapshotRxAt, snap: msg });
        if (this.buffer.length > 40) this.buffer.shift();
        break;
      case 'noise':
        this.handlers.onNoise?.(msg.x, msg.y, msg.loudness, msg.kind, msg.by);
        break;
      case 'domino':
        this.handlers.onDomino?.(msg.rowId, msg.index, msg.dir, msg.by);
        break;
      case 'arrest':
        this.handlers.onArrest?.(msg.playerId, msg.x, msg.y);
        break;
      case 'gevent':
        this.handlers.onGameEvent?.(msg);
        break;
      case 'config':
        this.config = msg.config;
        this.handlers.onConfig?.(msg.config);
        break;
      case 'ended':
        this.phase = 'ended';
        this.endedSummary = msg.summary;
        this.handlers.onEnded?.(msg.summary);
        break;
      case 'pong':
        this.onPong(msg.id, msg.at);
        break;
      case 'error':
        this.rejectPendingJoin(new Error(msg.msg));
        this.handlers.onError?.(msg.msg);
        break;
    }
  }

  private onPong(id: number, sentAt: number): void {
    const startedAt = this.pendingPings.get(id);
    this.pendingPings.delete(id);
    if (startedAt === undefined || !Number.isFinite(startedAt) || Math.abs(startedAt - sentAt) > 2) return;
    this.recordPingResult(true);
    const rtt = Math.max(0, performance.now() - startedAt);
    this.rttMs = rtt;
    this.avgRttMs = this.avgRttMs === null ? rtt : this.avgRttMs * 0.82 + rtt * 0.18;
  }

  get isHost(): boolean {
    return this.selfId === this.hostId;
  }

  private onClose(hadOpened: boolean, socketId: number, closeCode: number): void {
    if (socketId !== this.socketSeq) return;
    this.expireAllPendingPings();
    this.setConnectionState('offline');
    if (this.pendingJoin) {
      this.rejectPendingJoin(new Error('서버 연결이 끊겼습니다.'));
    }
    if (closeCode === WS_CLOSE.superseded) {
      this.intentionalClose = true;
      this.handlers.onError?.('다른 창에서 같은 플레이어로 접속해 이 창의 연결을 종료했습니다.');
      return;
    }
    if (!hadOpened || this.intentionalClose || !this.code || !this.currentName) return;
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    const delay = Math.min(5000, 400 * 2 ** this.reconnectAttempt);
    this.reconnectDelayMs = delay;
    this.setConnectionState('reconnecting');
    this.reconnectAttempt++;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect(this.serverInput)
        .then(() => {
          this.send({ t: 'join', code: this.code, name: this.currentName, clientId: this.clientId });
        })
        .catch(() => this.scheduleReconnect());
    }, delay);
  }

  private setConnectionState(state: ConnectionState): void {
    if (this.connectionState === state) return;
    this.connectionState = state;
    this.handlers.onConnection?.(state);
  }

  connectionStats(): ConnectionStats {
    return {
      state: this.connectionState,
      reconnectAttempt: this.reconnectAttempt,
      nextReconnectDelayMs: this.reconnectTimer === null ? 0 : this.reconnectDelayMs,
      lastSnapshotAgeMs: this.lastSnapshotRxAt > 0 ? performance.now() - this.lastSnapshotRxAt : null,
      rttMs: this.rttMs,
      avgRttMs: this.avgRttMs,
      sentPings: this.sentPings,
      lostPings: this.lostPings,
      recentPingLossPct: this.recentPingLossPct(),
      pendingPings: this.pendingPings.size,
      bufferedSnapshots: this.buffer.length,
    };
  }

  pollLatency(nowMs: number): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.expireOldPings(nowMs);
    if (nowMs - this.lastPingAt < 2000) return;
    this.lastPingAt = nowMs;
    const id = ++this.pingSeq;
    this.pendingPings.set(id, nowMs);
    this.sentPings++;
    if (this.pendingPings.size > 6) {
      const oldest = this.pendingPings.keys().next().value;
      if (typeof oldest === 'number') {
        this.pendingPings.delete(oldest);
        this.recordPingResult(false);
      }
    }
    this.send({ t: 'ping', id, at: nowMs });
  }

  private resetLatencyStats(): void {
    this.pendingPings.clear();
    this.sentPings = 0;
    this.lostPings = 0;
    this.recentPingResults = [];
    this.rttMs = null;
    this.avgRttMs = null;
    this.lastPingAt = 0;
  }

  private expireOldPings(nowMs: number): void {
    for (const [id, startedAt] of this.pendingPings) {
      if (nowMs - startedAt <= 6500) continue;
      this.pendingPings.delete(id);
      this.recordPingResult(false);
    }
  }

  private expireAllPendingPings(): void {
    const pending = this.pendingPings.size;
    this.pendingPings.clear();
    for (let i = 0; i < pending; i++) this.recordPingResult(false);
  }

  private recordPingResult(ok: boolean): void {
    if (!ok) this.lostPings++;
    this.recentPingResults.push(ok);
    if (this.recentPingResults.length > 20) this.recentPingResults.shift();
  }

  private recentPingLossPct(): number {
    if (this.recentPingResults.length === 0) return 0;
    const lost = this.recentPingResults.filter((ok) => !ok).length;
    return (lost / this.recentPingResults.length) * 100;
  }

  // Render remote entities interpBufferMs in the past, lerped between surrounding snapshots.
  sample(interpBufferMs: number): InterpolatedState {
    const latest = this.buffer[this.buffer.length - 1]?.snap ?? null;
    const target = performance.now() - interpBufferMs;
    let a = this.buffer[0];
    let b = this.buffer[this.buffer.length - 1];
    for (let i = 0; i < this.buffer.length - 1; i++) {
      if (this.buffer[i].rxAt <= target && this.buffer[i + 1].rxAt >= target) {
        a = this.buffer[i];
        b = this.buffer[i + 1];
        break;
      }
    }
    const players = new Map<string, PlayerSnap>();
    let lib: InterpolatedState['lib'] = null;
    if (a && b) {
      const span = b.rxAt - a.rxAt;
      const k = span > 0 ? Math.min(1, Math.max(0, (target - a.rxAt) / span)) : 1;
      for (const pb of b.snap.players) {
        const pa = a.snap.players.find((p) => p.id === pb.id) ?? pb;
        players.set(pb.id, {
          ...pb,
          x: pa.x + (pb.x - pa.x) * k,
          y: pa.y + (pb.y - pa.y) * k,
          v: pa.v + (pb.v - pa.v) * k,
        });
      }
      if (b.snap.lib) {
        const la = a.snap.lib ?? b.snap.lib;
        lib = {
          x: la.x + (b.snap.lib.x - la.x) * k,
          y: la.y + (b.snap.lib.y - la.y) * k,
          mode: b.snap.lib.mode,
          heat: b.snap.lib.heat,
          chaseTargetId: b.snap.lib.chaseTargetId,
        };
      }
    }
    return { players, lib, snap: latest };
  }
}

function stableClientId(): string {
  const key = 'shhh-client-id';
  const hit = localStorage.getItem(key);
  if (hit) return hit;
  const id =
    globalThis.crypto?.randomUUID?.().replace(/-/g, '') ??
    Math.random().toString(36).slice(2) + Date.now().toString(36);
  localStorage.setItem(key, id);
  return id;
}
