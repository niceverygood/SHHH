// Networked game scene: local voice-propelled player + interpolated remotes + noise rings,
// plus the streamability layer: event ticker, chase/finale tension audio-visuals, creaks/vases,
// book-throw decoy, countdown, catastrophe stinger, VU stack, arrest spectacle for everyone.
import { bandOf } from '../../../shared/logic/volume';
import { effectiveLoudness } from '../../../shared/logic/noise';
import type { GameConfig } from '../../../shared/config';
import {
  entrance,
  creakZones,
  vaseSpawns,
  pointInRect,
  parrotPerch,
  MAP_W,
  MAP_H,
  operationPlanForMap,
  setActiveMap,
  type MapLayout,
} from '../../../shared/map';
import type { EndSummary, GameEvent } from '../../../shared/protocol';
import type { MicSource } from '../audio/mic';
import type { NetClient } from '../net/client';
import { World } from './world';
import { LocalPlayer } from './player';
import { Renderer, PLAYER_COLORS, type RenderState, type PlayerView, type PulseView } from './render';

// Both renderers speak the same protocol; the scene never knows which one is active.
type RendererLike = Pick<Renderer, 'draw' | 'addShake' | 'addPopup' | 'addStampAt' | 'dispose'>;
type RendererMode = '2d' | '3d' | 'fallback-2d';
import { Input } from './input';
import { Hud, escapeHtml } from '../ui/hud';
import { EndScreen } from '../ui/endscreen';
import { LatencyMeter } from '../debug/latency';
import { DebugPanel } from '../debug/panel';
import { Sfx } from '../audio/sfx';
import { Music } from '../audio/music';
import { Parrot } from '../audio/parrot';
import { Dominoes } from './dominoes';

const AUDIO_VOLUME_KEY = 'shhh-audio-volume';

function loadAudioVolume(): number {
  const raw = localStorage.getItem(AUDIO_VOLUME_KEY);
  const n = raw === null ? 1 : Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
}

function streamModeOn(): boolean {
  return new URLSearchParams(location.search).get('stream') === '1';
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export class GameScene {
  world: World;
  player: LocalPlayer;
  renderer: RendererLike;
  input: Input;
  hud: Hud;
  latency = new LatencyMeter();
  pulses: Array<PulseView & { life: number }> = [];
  cfg: GameConfig;
  running = true;
  arrestAnim: {
    t: number;
    phase: 'freeze' | 'fly' | 'walkback';
    fromX: number;
    fromY: number;
  } | null = null;
  onArrestSfx: (() => void) | null = null;
  endScreen = new EndScreen();
  panel: DebugPanel;
  sfx: Sfx;
  music!: Music;
  dominoes: Dominoes;
  parrot: Parrot;
  private parrotRemain: number | null = null;
  private prevLibMode: 'PATROL' | 'INVESTIGATE' | 'CHASE' | null = null;
  onFrameHooks: Array<(dtSec: number, nowMs: number) => void> = [];

  // streamability state
  // countdown starts immediately: the scene is constructed right when the first run begins
  // (restarts re-arm it via the onStarted handler)
  private countdownT: number | null = 0; // seconds since run start overlay began
  private lastCountLabel = '';
  private finaleAnnounced = false;
  private lastFinalTick = -1;
  private heartbeatNextMs = 0;
  private heelAcc = 0;
  private libPrev: { x: number; y: number } | null = null;
  private creakCooldown = 0;
  private throwWasDown = false;
  private recentBooms: Array<{ x: number; y: number; at: number }> = [];
  private catastropheCooldownUntil = 0;
  private shushUntilMs = 0;
  private voiceDangerWasOn = false;
  private map: MapLayout;
  private mapBriefingShown = false;
  private runIntroShown = false;
  private focused = true;
  private nextVoicePropulsionHintMs = 0;
  private lastV = 0;
  private netMood: 'ok' | 'lag' | 'reconnecting' | 'offline' = 'ok';
  private nextNetNoticeMs = 0;
  private shownBookCarryHint = false;
  private shownBookThrowHint = false;
  private shownGlobeCrewHint = false;
  private shownAnchorDangerHint = false;
  private shownExitBankHint = false;
  private firstMovedWithVoice = false;
  private firstPickedBook = false;
  private firstBankedBook = false;
  private firstSawGlobe = false;
  private audioVolume = loadAudioVolume();
  private streamMode = streamModeOn();
  private lastHostId: string;
  private lastSummary: EndSummary | null = null;
  onBackToLobby: (() => void) | null = null;
  private helpOpen = false;
  private menuOpen = false;
  private leaveConfirmUntil = 0;
  private sessionMenuEl: HTMLDivElement;
  private frameId: number | null = null;
  private onWindowFocus = () => this.setFocused(true);
  private onWindowBlur = () => this.setFocused(false);
  private onVisibilityChange = () => this.setFocused(document.visibilityState !== 'hidden' && document.hasFocus());
  private onHelpKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code !== 'KeyH') return;
    e.preventDefault();
    this.helpOpen = !this.helpOpen;
    this.hud.setHelpOpen(this.helpOpen);
    if (this.helpOpen) this.hud.addTicker('빠른 도움말 열림: H로 닫기', '#7ab0e0');
  };
  private onMenuKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code !== 'Escape' && e.code !== 'KeyM') return;
    e.preventDefault();
    this.setSessionMenuOpen(!this.menuOpen);
  };
  private onClipMarkKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code !== 'KeyC') return;
    e.preventDefault();
    this.net.sendMarkClip();
    this.hud.addTicker('클립 마크 요청: 종료 화면 타임라인에 남깁니다.', '#f0c040');
  };

  static async create(
    root: HTMLElement,
    mic: MicSource,
    net: NetClient,
    canvas: HTMLCanvasElement,
    onProgress: (message: string, detail?: string) => void = () => {},
  ): Promise<GameScene> {
    // Renderers build static geometry in their constructors, so select the lobby map first.
    setActiveMap(net.mapId);
    const want2d = new URLSearchParams(location.search).get('2d') === '1';
    if (want2d) {
      onProgress('2D 렌더러 준비 중', '요청한 2D 모드로 바로 시작합니다.');
      return new GameScene(root, mic, net, canvas, new Renderer(canvas), '2d');
    }
    try {
      if (new URLSearchParams(location.search).get('force2dfallback') === '1') {
        throw new Error('Forced 3D fallback smoke path');
      }
      onProgress('3D 렌더러 준비 중', '첫 실행에서는 렌더러 청크와 모델 로더를 불러오느라 잠시 걸릴 수 있습니다.');
      const { Renderer3D } = await withTimeout(import('./render3d'), 4000, '3D renderer load timeout');
      onProgress('맵 자산 배치 중', '카메라, 조명, 충돌 맵을 준비하고 있습니다.');
      return new GameScene(root, mic, net, canvas, new Renderer3D(canvas, net.mapId), '3d');
    } catch (e) {
      console.warn('[shhh] 3D renderer unavailable; falling back to 2D renderer.', e);
      onProgress('2D 안전 모드로 전환 중', '3D 초기화가 늦거나 실패해 플레이 가능한 2D 렌더러로 시작합니다.');
      return new GameScene(root, mic, net, canvas, new Renderer(canvas), 'fallback-2d');
    }
  }

  private constructor(
    private root: HTMLElement,
    public mic: MicSource,
    public net: NetClient,
    private canvas: HTMLCanvasElement,
    renderer: RendererLike,
    private rendererMode: RendererMode,
  ) {
    this.cfg = net.config!;
    this.lastHostId = net.hostId;
    this.map = setActiveMap(net.mapId);
    this.world = new World();
    this.player = new LocalPlayer(this.cfg, this.spawnPos());
    this.world.add(this.player.body);
    // default: 3D (three.js). ?2d=1 keeps the original top-down sprite renderer as a fallback.
    this.renderer = renderer;
    this.input = new Input();
    this.hud = new Hud(root);
    this.sessionMenuEl = this.createSessionMenu();
    this.hud.setStatus(mic.kind === 'fake' ? this.helpTextFake() : this.helpTextReal());
    this.installFocusWarning();
    window.addEventListener('keydown', this.onHelpKey);
    window.addEventListener('keydown', this.onMenuKey);
    window.addEventListener('keydown', this.onClipMarkKey);
    if (this.rendererMode === 'fallback-2d') {
      this.hud.addTicker('3D 렌더러를 사용할 수 없어 2D 모드로 전환했습니다.', '#f0c040');
    }
    this.showMapBriefing();
    this.showRunIntro();

    this.sfx = new Sfx(mic.getStreamNode()?.ctx);
    this.music = new Music(this.sfx.audioCtx);
    this.applyAudioVolume(this.audioVolume, false);
    this.dominoes = new Dominoes(
      this.world,
      this.player.body,
      (rowId, index, dir) => this.net.sendDomino(rowId, index, dir),
      (x, y, loudness) => this.net.sendNoise(x, y, loudness, 'domino'),
    );
    this.net.handlers.onDomino = (rowId, index, dir, by) => {
      if (by !== this.net.selfId) this.dominoes.applyRemoteTrigger(rowId, index, dir);
      this.hud.addTicker(`도미노 전도! ${this.nameOf(by)}`, this.colorOf(by));
    };
    this.parrot = new Parrot(mic.getStreamNode(), this.sfx, this.cfg.parrot.bufferSec);

    this.net.handlers.onNoise = (x, y, loudness, kind, by) => {
      this.pulses.push({ x, y, loudness, kind, age: 0, life: 1.2 });
      // per-kind audio + ticker lines (viewer legibility)
      if (kind === 'squawk') {
        if (by !== this.net.selfId) this.sfx.squawk(); // recorder hears their own playback instead
        this.hud.addTicker(`앵무새가 ${this.nameOf(by)}의 말을 폭로!`, '#c9a0f0');
      } else if (kind === 'crash') {
        this.sfx.crash();
        this.hud.addTicker(`화분 파괴! ${this.nameOf(by)}`, this.colorOf(by));
      } else if (kind === 'creak') {
        if (by !== this.net.selfId) this.sfx.creak();
      } else if (kind === 'throw') {
        this.sfx.thump();
        this.hud.addTicker(`책 투척 미끼! ${this.nameOf(by)}`, this.colorOf(by));
        this.renderer.addPopup(x, y, '털썩!', '#d8c05a', 18);
      } else if (kind === 'drop') {
        this.sfx.thump();
      }
      // screen shake scales with how loud it is where *I* stand
      const eff = effectiveLoudness(loudness, Math.hypot(x - this.player.pos.x, y - this.player.pos.y), this.cfg);
      if (eff > 0.1) this.renderer.addShake(eff * 14);
      // catastrophe detector fodder (big booms only)
      if (loudness >= 0.5) this.recentBooms.push({ x, y, at: performance.now() });
    };
    this.net.handlers.onGameEvent = (ev) => this.onGameEvent(ev);
    this.onArrestSfx = () => this.sfx.thump();
    this.panel = new DebugPanel(root, () => this.cfg, () => this.net.isHost, mic.kind === 'real');
    this.panel.onChange = (cfg) => {
      if (this.net.isHost) this.net.sendConfig(cfg); // server applies + rebroadcasts to everyone
    };
    this.panel.onBotsShout = (on) => this.net.botsShout(on);
    this.panel.onAddBot = () => this.net.addBot();
    this.panel.onCopyDiagnostics = () => this.gameDiagnosticsText();
    this.panel.getAudioVolume = () => this.audioVolume;
    this.panel.onAudioVolume = (volume) => this.applyAudioVolume(volume, true);

    this.net.handlers.onConfig = (config) => {
      this.cfg = config;
      this.panel.refresh();
    };
    this.net.handlers.onConnection = (state) => {
      if (state === 'connected') this.hud.setStatus(this.mic.kind === 'fake' ? this.helpTextFake() : this.helpTextReal());
      else if (state === 'reconnecting') this.hud.setStatus('서버 재접속 중... 잠시만 기다리세요.');
      else this.hud.setStatus('서버 연결이 끊겼습니다. 자동으로 복구를 시도합니다.');
    };
    this.net.handlers.onError = (msg) => {
      this.hud.setStatus(msg);
      this.hud.showBanner('연결 종료', msg, '#e05050', 3200);
    };
    this.net.handlers.onEnded = (summary) => {
      this.lastSummary = summary;
      this.showEndSummary(summary);
    };
    this.net.handlers.onLobby = (_, hostId, mapId, phase) => {
      this.map = setActiveMap(mapId);
      const hostChanged = hostId !== this.lastHostId;
      this.lastHostId = hostId;
      if (phase !== 'lobby') {
        if (phase === 'ended' && hostChanged && this.lastSummary) this.showEndSummary(this.lastSummary);
        if (hostChanged && hostId === this.net.selfId) {
          this.hud.showBanner('호스트 권한 승계', '이제 튜닝과 다음 판 진행 권한이 있습니다.', '#f0c040', 2800);
          this.hud.addTicker('호스트가 나가 권한을 이어받았습니다.', '#f0c040');
        } else if (hostChanged && hostId) {
          this.hud.addTicker(`호스트 권한이 ${this.nameOf(hostId)}에게 넘어갔습니다.`, '#f0c040');
        }
        return;
      }
      this.endScreen.hide();
      this.onBackToLobby?.();
    };
    this.net.handlers.onStarted = () => {
      // restart: fresh run + countdown overlay ("3, 2, 1, 시작!")
      this.endScreen.hide();
      this.pulses = [];
      this.arrestAnim = null;
      this.player.frozen = false;
      this.player.teleport(this.spawnPos().x, this.spawnPos().y);
      this.dominoes.reset(); // stand the shelves back up (client-local physics)
      this.lastSummary = null;
      this.countdownT = 0;
      this.lastCountLabel = '';
      this.finaleAnnounced = false;
      this.lastFinalTick = -1;
      this.recentBooms = [];
      this.mapBriefingShown = false;
      this.runIntroShown = false;
      this.resetOnboardingHints();
      this.showMapBriefing();
      this.showRunIntro();
    };
    this.net.handlers.onArrest = (playerId, x, y) => {
      // EVERYONE sees every arrest: world stamp + burst + shake (shared laugh > private shame)
      this.renderer.addStampAt(x, y);
      this.renderer.addShake(10);
      this.onArrestSfx?.();
      this.hud.addTicker(`체포됨! ${this.nameOf(playerId)}`, this.colorOf(playerId));
      if (playerId !== this.net.selfId) return;
      // arrest sequence: 0.5s freeze + stamp -> thrown out the window -> respawn at entrance
      this.arrestAnim = { t: 0, phase: 'freeze', fromX: this.player.pos.x, fromY: this.player.pos.y };
      this.player.frozen = true;
    };
    if (this.net.phase === 'ended' && this.net.endedSummary) {
      this.lastSummary = this.net.endedSummary;
      this.showEndSummary(this.net.endedSummary);
    }
  }

  private showEndSummary(summary: EndSummary): void {
    this.endScreen.onSurveySubmit = async (clipMoment, fun) => {
      try {
        const res = await fetch(this.net.apiUrl('/api/survey'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: summary.sessionId, playerId: this.net.selfId, clipMoment, fun }),
        });
        return res.ok;
      } catch {
        return false;
      }
    };
    this.endScreen.show(
      this.root,
      summary,
      this.net.isHost,
      () => this.net.start(),
      (id) => this.colorOf(id),
      this.net.apiUrl(`/api/sessions/${summary.sessionId}`),
      () => this.net.backToLobby(),
    );
  }

  private nameOf(id: string): string {
    if (id === 'server') return '';
    return this.net.players.find((p) => p.id === id)?.name ?? 'Unknown';
  }

  private helpTextFake(): string {
    return 'FAKEMIC: J=말 K=고함 · WASD 이동 · Space 앵커 · E 책 던지기 · C 클립마크 · ESC 메뉴 · ` 튜닝패널';
  }

  private helpTextReal(): string {
    return 'WASD 방향 + 목소리 = 이동 · Space 앵커 · E 책 던지기 · C 클립마크 · ESC 메뉴 · ` 튜닝패널';
  }

  private createSessionMenu(): HTMLDivElement {
    const el = document.createElement('div');
    el.style.cssText =
      'position:absolute;inset:0;display:none;place-items:center;z-index:12;background:rgba(3,3,8,.42);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Malgun Gothic",sans-serif;color:#f6efe5;';
    el.innerHTML = `
      <div style="width:min(680px,calc(100vw - 44px));border:1px solid rgba(255,226,188,.22);border-radius:12px;background:linear-gradient(180deg,rgba(28,24,26,.96),rgba(9,9,13,.94));box-shadow:0 26px 90px rgba(0,0,0,.62);padding:18px 20px;">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">
          <div>
            <div style="font-size:24px;font-weight:950;color:#f0c040;">세션 메뉴</div>
            <div style="margin-top:3px;font-size:12px;color:#b7a89a;font-weight:800;">ESC 또는 M으로 닫기 · 멀티플레이는 일시정지되지 않습니다</div>
          </div>
          <button data-b="close" class="shhh-btn secondary" style="font-size:13px;padding:6px 10px;pointer-events:auto;">닫기</button>
        </div>
        <div data-r="body" style="margin-top:14px;"></div>
        <div data-r="msg" style="height:18px;margin-top:10px;color:#5fb85f;font-size:12px;font-weight:800;"></div>
      </div>`;
    this.root.appendChild(el);
    el.querySelector('[data-b=close]')?.addEventListener('click', () => this.setSessionMenuOpen(false));
    return el;
  }

  private setSessionMenuOpen(open: boolean): void {
    this.menuOpen = open;
    this.sessionMenuEl.style.display = open ? 'grid' : 'none';
    if (open) {
      this.renderSessionMenu();
      this.hud.addTicker('세션 메뉴 열림: ESC로 닫기', '#7ab0e0');
    }
  }

  private renderSessionMenu(): void {
    const body = this.sessionMenuEl.querySelector('[data-r=body]') as HTMLElement;
    const stats = this.net.connectionStats();
    const snap = this.net.sample(this.cfg.net.interpBufferMs).snap;
    const code = this.net.code || '----';
    const displayCode = this.streamMode ? '****' : code;
    const invite = `${location.origin}${location.pathname}?join=${code}`;
    const displayInvite = this.streamMode ? '방송 모드: 초대 URL 숨김' : invite;
    const streamNote = this.streamMode
      ? '<div style="margin-top:8px;border:1px solid rgba(240,192,64,.28);border-radius:8px;background:rgba(240,192,64,.09);padding:7px 9px;font-size:12px;color:#f0c040;font-weight:900;">방송 모드: 화면에는 방 코드와 초대 링크를 숨깁니다. 친구 초대는 방송 전 로비에서 완료하세요.</div>'
      : '';
    const humans = this.net.players.filter((p) => !p.bot).length;
    const bots = this.net.players.length - humans;
    const plan = operationPlanForMap(this.map.id);
    const currentPlan = this.sessionCurrentPlan(snap);
    const quality = this.sessionQuality(stats);
    const volumePct = Math.round(this.audioVolume * 100);
    const fullscreenOn = !!document.fullscreenElement;
    body.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;">
        ${this.menuStat('방 코드', displayCode, '#f0c040')}
        ${this.menuStat('맵', this.map.name, '#7ab0e0')}
        ${this.menuStat('인원', `사람 ${humans} · 봇 ${bots}`, '#5fb85f')}
      </div>
      ${streamNote}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px;">
        <div style="border:1px solid rgba(122,176,224,.22);border-radius:10px;background:rgba(10,10,14,.52);padding:12px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="font-size:12px;color:#7ab0e0;font-weight:950;">현재 상태</div>
            <div style="font-size:11px;color:${quality.color};font-weight:950;border:1px solid ${quality.color}66;border-radius:999px;background:${quality.color}18;padding:3px 7px;">세션 품질 ${escapeHtml(quality.label)}</div>
          </div>
          <div style="font-size:12px;color:#d8cbbd;line-height:1.55;margin-top:6px;">
            <div>연결: ${this.connectionLabel(stats.state)} · RTT ${stats.avgRttMs === null ? '--' : `${Math.round(stats.avgRttMs)}ms`} · loss ${Math.round(stats.recentPingLossPct)}% · snap ${stats.lastSnapshotAgeMs === null ? '--' : `${Math.round(stats.lastSnapshotAgeMs)}ms`}</div>
            <div>점수: ${snap?.score ?? 0} · 남은 시간: ${snap ? Math.ceil(snap.remainSec) : '--'}초</div>
            <div>렌더러: ${this.rendererMode} · 마이크: ${this.mic.kind}</div>
            <div style="color:${quality.color};font-weight:900;">${escapeHtml(quality.action)}</div>
          </div>
        </div>
        <div style="border:1px solid rgba(240,192,64,.22);border-radius:10px;background:rgba(10,10,14,.52);padding:12px;">
          <div style="font-size:12px;color:#f0c040;font-weight:950;">빠른 조작</div>
          <div style="font-size:12px;color:#d8cbbd;line-height:1.55;margin-top:6px;">
            <div>WASD 방향 · 목소리 추진 · Space 앵커</div>
            <div>E 책 미끼 · C 클립마크 · H 도움말 · \` 튜닝 패널</div>
            <div>원본 음성은 전송하지 않고 볼륨 수치만 전송</div>
          </div>
        </div>
      </div>
      <div style="margin-top:10px;border:1px solid rgba(255,226,188,.16);border-radius:10px;background:rgba(10,10,14,.52);padding:12px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="font-size:12px;color:#f0c040;font-weight:950;">게임 설정</div>
            <div style="font-size:11px;color:#b7a89a;line-height:1.45;margin-top:3px;">방송/플레이 중 바로 조절합니다. 멀티플레이는 멈추지 않습니다.</div>
          </div>
          <button data-b="fullscreen" class="shhh-btn secondary" style="font-size:13px;padding:7px 11px;pointer-events:auto;">${fullscreenOn ? '전체화면 끄기' : '전체화면 켜기'}</button>
        </div>
        <div style="display:grid;grid-template-columns:120px 1fr 46px;align-items:center;gap:10px;margin-top:10px;">
          <label for="shhh-ingame-audio" style="font-size:12px;color:#d8cbbd;font-weight:900;">게임 오디오</label>
          <input id="shhh-ingame-audio" data-i="audio" type="range" min="0" max="100" step="5" value="${volumePct}" style="width:100%;accent-color:#f0c040;pointer-events:auto;"/>
          <span data-r="audiopct" style="font-size:12px;color:#f6efe5;font-weight:950;text-align:right;font-variant-numeric:tabular-nums;">${volumePct}%</span>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1.05fr .95fr;gap:10px;margin-top:10px;">
        <div style="border:1px solid rgba(95,184,95,.24);border-radius:10px;background:rgba(10,14,12,.52);padding:12px;">
          <div style="font-size:12px;color:#5fb85f;font-weight:950;">지금 할 일</div>
          <div style="font-size:17px;color:#f6efe5;font-weight:950;margin-top:4px;">${escapeHtml(currentPlan.title)}</div>
          <div style="font-size:12px;color:#d8cbbd;line-height:1.5;margin-top:5px;">${escapeHtml(currentPlan.body)}</div>
          <div style="font-size:11px;color:#b7a89a;line-height:1.45;margin-top:6px;">${escapeHtml(currentPlan.next)}</div>
        </div>
        <div style="border:1px solid rgba(122,176,224,.22);border-radius:10px;background:rgba(10,10,14,.52);padding:12px;">
          <div style="font-size:12px;color:#7ab0e0;font-weight:950;">맵 작전 요약</div>
          <div style="font-size:12px;color:#f6efe5;font-weight:900;line-height:1.45;margin-top:5px;">${escapeHtml(plan.opener)}</div>
          <div style="font-size:11px;color:#b7a89a;line-height:1.45;margin-top:6px;">책: ${escapeHtml(plan.bookRole)}</div>
          <div style="font-size:11px;color:#b7a89a;line-height:1.45;margin-top:3px;">지구본: ${escapeHtml(plan.globeRole)}</div>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:14px;">
        <button data-b="invite" class="shhh-btn" style="font-size:14px;padding:8px 12px;pointer-events:auto;">${this.streamMode ? '초대 숨김 확인' : '초대 문구 복사'}</button>
        <button data-b="diag" class="shhh-btn secondary" style="font-size:14px;padding:8px 12px;pointer-events:auto;">진단 복사</button>
        <button data-b="help" class="shhh-btn secondary" style="font-size:14px;padding:8px 12px;pointer-events:auto;">도움말 열기</button>
        <button data-b="leave" class="shhh-btn secondary" style="font-size:14px;padding:8px 12px;pointer-events:auto;">타이틀로 나가기</button>
      </div>
      <div style="margin-top:10px;font-size:11px;color:#b7a89a;line-height:1.45;text-align:center;word-break:break-word;">${escapeHtml(displayInvite)}</div>`;
    body.querySelector('[data-b=invite]')?.addEventListener('click', () => {
      if (this.streamMode) {
        void this.copySessionText('방송 모드에서는 세션 메뉴의 초대 복사를 막았습니다. 방 코드 노출을 피하려면 로비에서 미리 초대하세요.', '방송 모드: 초대 정보 숨김');
        return;
      }
      void this.copySessionText(
        `[SHHH!] 같이 하자!\n${invite}\n방 코드: ${code}\n헤드폰 필수, 디스코드 켜고 입장. 목소리 크기로 움직이는 잠입 코미디야.`,
      );
    });
    body.querySelector('[data-b=fullscreen]')?.addEventListener('click', () => {
      void this.toggleFullscreen().then(() => this.renderSessionMenu());
    });
    const audioSlider = body.querySelector('[data-i=audio]') as HTMLInputElement | null;
    const audioPct = body.querySelector('[data-r=audiopct]') as HTMLElement | null;
    audioSlider?.addEventListener('input', () => {
      const next = Math.max(0, Math.min(100, Number(audioSlider.value))) / 100;
      this.applyAudioVolume(next, true);
      if (audioPct) audioPct.textContent = `${Math.round(next * 100)}%`;
    });
    body.querySelector('[data-b=diag]')?.addEventListener('click', () =>
      void this.gameDiagnosticsText().then((text) => this.copySessionText(text, '진단 정보가 복사되었습니다.')),
    );
    body.querySelector('[data-b=help]')?.addEventListener('click', () => {
      this.helpOpen = true;
      this.hud.setHelpOpen(true);
      this.setSessionMenuOpen(false);
    });
    body.querySelector('[data-b=leave]')?.addEventListener('click', () => {
      const now = performance.now();
      if (now > this.leaveConfirmUntil) {
        this.leaveConfirmUntil = now + 4500;
        const msg = this.sessionMenuEl.querySelector('[data-r=msg]') as HTMLElement;
        msg.textContent = '한 번 더 누르면 현재 방을 떠나 타이틀로 돌아갑니다.';
        msg.style.color = '#f0c040';
        (body.querySelector('[data-b=leave]') as HTMLButtonElement).textContent = '정말 나가기';
        return;
      }
      location.reload();
    });
  }

  private async toggleFullscreen(): Promise<void> {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        this.hud.addTicker('전체화면을 해제했습니다.', '#7ab0e0');
        return;
      }
      await document.documentElement.requestFullscreen();
      this.hud.addTicker('전체화면으로 전환했습니다.', '#7ab0e0');
    } catch (error) {
      const msg = this.sessionMenuEl.querySelector('[data-r=msg]') as HTMLElement;
      msg.textContent = `전체화면 전환 실패: ${(error as Error).message}`;
      msg.style.color = '#f0c040';
    }
  }

  private menuStat(label: string, value: string, color: string): string {
    return `
      <div style="border:1px solid ${color}44;border-radius:9px;background:${color}12;padding:9px 10px;">
        <div style="font-size:11px;color:#b7a89a;font-weight:950;">${escapeHtml(label)}</div>
        <div style="font-size:15px;color:${color};font-weight:950;margin-top:2px;word-break:break-word;">${escapeHtml(value)}</div>
      </div>`;
  }

  private sessionCurrentPlan(snap: ReturnType<NetClient['sample']>['snap']): { title: string; body: string; next: string } {
    if (!snap || snap.phase !== 'running') {
      return {
        title: '카운트다운 후 출발',
        body: this.map.briefing[1] ?? 'WASD로 방향을 잡고 허밍으로 움직입니다.',
        next: '첫 20초는 가까운 책을 줍고 소음 링 감각을 익히세요.',
      };
    }
    const self = snap.players.find((p) => p.id === this.net.selfId);
    const booksBanked = snap.books.filter((b) => b.state === 'banked').length;
    const booksFloor = snap.books.filter((b) => b.state === 'floor').length;
    const lib = snap.lib;
    if (lib?.mode === 'CHASE' && lib.chaseTargetId === this.net.selfId) {
      return {
        title: '추격 회피',
        body: '소리를 줄이고 책상이나 서가 뒤로 꺾으세요. 출구 방향으로 직선 도망치면 오래 물립니다.',
        next: '책을 들고 있다면 위험할 때 E로 던져 미끼 소음을 만들 수 있습니다.',
      };
    }
    if (self?.carrying === 'globe' || snap.globe?.state === 'held') {
      return {
        title: '지구본 운반',
        body: '운반자는 말소리를 유지하며 출구로 이동하세요. 목소리가 talk 아래로 오래 떨어지면 큰 소리로 낙하합니다.',
        next: '출구에서는 다 같이 고함을 유지해 반출을 마무리하세요.',
      };
    }
    if (self?.carrying === 'book') {
      return {
        title: '책 반납',
        body: '초록 출구 존에 닿으면 들고 있는 책이 자동으로 반납됩니다.',
        next: '위험하면 E로 책을 던져 사서를 다른 곳으로 유도하세요.',
      };
    }
    if (booksFloor > 0) {
      return {
        title: `책 회수 ${booksBanked}/${snap.books.length}`,
        body: '가까운 책을 먼저 줍고 출구에 반납하세요. 책은 혼자서 빠르게 점수를 올리는 안전한 목표입니다.',
        next: '소음이 커지면 허밍으로 낮추고, 사서가 멀어졌을 때 다음 책으로 이동하세요.',
      };
    }
    if (snap.globe && snap.globe.state !== 'banked') {
      return {
        title: '지구본 팀 합류',
        body: `${this.cfg.lift.players}명이 지구본 근처에서 동시에 고함을 유지해야 들 수 있습니다.`,
        next: '팀원이 모이면 출구까지 말소리를 유지하며 같이 움직이세요.',
      };
    }
    return {
      title: '반출 마무리',
      body: '남은 시간 동안 출구 주변에 모여 마지막 소음과 체포를 피하세요.',
      next: '종료 화면에서 클립 후보와 다음 판 플랜을 확인합니다.',
    };
  }

  private connectionLabel(state: ReturnType<NetClient['connectionStats']>['state']): string {
    return state === 'connected' ? '정상' : state === 'reconnecting' ? '재접속 중' : '끊김';
  }

  private sessionQuality(stats: ReturnType<NetClient['connectionStats']>): { label: string; action: string; color: string } {
    if (stats.state === 'offline') {
      return {
        label: '위험',
        action: '창을 닫지 말고 자동 복구를 기다리세요. 복구가 안 되면 진단 복사를 보내세요.',
        color: '#ff8060',
      };
    }
    if (stats.state === 'reconnecting') {
      return {
        label: '복구 중',
        action: '방은 유지됩니다. 다음 재접속까지 기다리면 같은 플레이어로 돌아옵니다.',
        color: '#f0c040',
      };
    }
    const snapAge = stats.lastSnapshotAgeMs ?? 0;
    const rtt = stats.avgRttMs ?? 0;
    const loss = stats.recentPingLossPct;
    if (snapAge > 1500 || rtt > 450 || loss >= 35) {
      return {
        label: '위험',
        action: '원격 움직임이 많이 늦거나 패킷 손실이 큽니다. 녹화 테스트라면 방을 새로 만들거나 서버 위치를 바꾸세요.',
        color: '#ff8060',
      };
    }
    if (snapAge > 600 || rtt > 220 || loss >= 12) {
      return {
        label: '주의',
        action: '플레이는 가능하지만 친구 움직임이 늦거나 순간이동처럼 보일 수 있습니다.',
        color: '#f0c040',
      };
    }
    return {
      label: '좋음',
      action: '현재 네트워크는 플레이테스트를 계속 진행해도 좋습니다.',
      color: '#5fb85f',
    };
  }

  private async copySessionText(text: string, ok = '복사되었습니다.'): Promise<void> {
    const msg = this.sessionMenuEl.querySelector('[data-r=msg]') as HTMLElement;
    try {
      await navigator.clipboard?.writeText(text);
      msg.textContent = ok;
      msg.style.color = '#5fb85f';
    } catch {
      msg.textContent = text;
      msg.style.color = '#f0c040';
    }
  }

  private async gameDiagnosticsText(): Promise<string> {
    type HealthDiagnostics = {
      telemetry?: { sessionCount?: number; latestSession?: { bytes?: number; mtime?: string } | null; writable?: boolean };
    };
    let health = '확인 실패';
    let healthJson: HealthDiagnostics | null = null;
    try {
      const res = await fetch(this.net.apiUrl('/api/health'), { cache: 'no-store' });
      healthJson = (await res.json()) as HealthDiagnostics;
      health = JSON.stringify(healthJson, null, 2);
    } catch (error) {
      health = `health fetch failed: ${String(error)}`;
    }
    const snap = this.net.sample(this.cfg.net.interpBufferMs).snap;
    const stats = this.net.connectionStats();
    const endpoint = this.net.endpointInfo();
    const latestLog = healthJson?.telemetry?.latestSession;
    const telemetrySummary = `sessions=${healthJson?.telemetry?.sessionCount ?? '?'}, latest=${
      latestLog ? `${latestLog.mtime ?? 'unknown'}/${latestLog.bytes ?? '?'}B` : 'none'
    }, writable=${healthJson?.telemetry?.writable ?? 'unknown'}`;
    return [
      'SHHH 게임 진단 정보',
      `URL: ${location.href}`,
      `ServerInput: ${endpoint.input || 'default'}`,
      `ServerLabel: ${endpoint.label}`,
      `HTTP: ${endpoint.http}`,
      `WS: ${endpoint.ws}`,
      `Room: ${this.net.code || '?'}`,
      `Player: ${this.net.selfId || '?'}`,
      `Host: ${this.net.isHost ? 'yes' : 'no'}`,
      `Map: ${this.net.mapId}`,
      `Renderer: ${this.rendererMode}`,
      `Mic: ${this.mic.kind}`,
      `Band: ${bandOf(this.lastV, this.cfg.band)}`,
      `Volume: ${this.lastV.toFixed(3)}`,
      `Connection: ${stats.state}, attempt=${stats.reconnectAttempt}, nextRetryMs=${stats.nextReconnectDelayMs}, rttMs=${stats.rttMs ?? 'none'}, avgRttMs=${stats.avgRttMs ?? 'none'}, lossPct=${stats.recentPingLossPct.toFixed(1)}, sentPings=${stats.sentPings}, lostPings=${stats.lostPings}, pendingPings=${stats.pendingPings}, snapshotAgeMs=${stats.lastSnapshotAgeMs ?? 'none'}, buffered=${stats.bufferedSnapshots}`,
      `Players: ${this.net.players.map((p) => `${p.name}${p.bot ? '(bot)' : ''}`).join(', ') || 'none'}`,
      `Timer: ${snap ? snap.remainSec.toFixed(1) : 'none'}`,
      `Score: ${snap ? snap.score : 'none'}`,
      `Telemetry: ${telemetrySummary}`,
      `Online: ${navigator.onLine ? 'yes' : 'no'}, visibility=${document.visibilityState}, focus=${document.hasFocus() ? 'yes' : 'no'}, viewport=${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio || 1}`,
      `UserAgent: ${navigator.userAgent}`,
      'Health:',
      health,
    ].join('\n');
  }

  private colorOf(id: string): string {
    const idx = this.net.players.findIndex((p) => p.id === id);
    return PLAYER_COLORS[(idx < 0 ? 0 : idx) % PLAYER_COLORS.length];
  }

  private clipCue(title: string, detail: string, color = '#f0c040'): void {
    this.hud.addClipCue(title, detail, color);
  }

  private onGameEvent(ev: GameEvent): void {
    switch (ev.kind) {
      case 'nearmiss': {
        const name = this.nameOf(ev.playerId);
        this.hud.addTicker(`들킬 뻔! ${name}`, this.colorOf(ev.playerId));
        this.clipCue('간발의 회피', `${name}이 미스 쉿을 겨우 따돌린 순간`, '#ffffff');
        if (ev.playerId === this.net.selfId) {
          this.hud.showHighlight('간발의 차이', '미스 쉿을 따돌렸습니다. 이런 순간이 클립 후보입니다.', '#ffffff', 2800);
          this.hud.showBanner('아슬아슬 회피!', '소리를 줄이면 미스 쉿이 추적을 놓칩니다.', '#ffffff', 1500);
          this.renderer.addPopup(this.player.pos.x, this.player.pos.y, '휴... 들킬 뻔!', '#fff', 20);
          this.renderer.addShake(5);
          this.sfx.heartbeat(0.9);
        }
        break;
      }
      case 'bank': {
        const name = this.nameOf(ev.playerId);
        const daringOrCombo = ev.combo > 1 ? ` x${ev.combo}` : '';
        this.hud.addTicker(`반납 성공! ${name} +${ev.points}점${daringOrCombo}`, this.colorOf(ev.playerId));
        if (ev.daring || ev.combo > 1) {
          this.clipCue(ev.daring ? '위험 반납' : `반납 콤보 x${ev.combo}`, `${name} +${ev.points}점`, ev.daring ? '#ff8060' : '#ffdf70');
        }
        this.sfx.chime(ev.combo);
        const p = this.net.sample(this.cfg.net.interpBufferMs).snap?.players.find((q) => q.id === ev.playerId);
        const px = ev.playerId === this.net.selfId ? this.player.pos.x : (p?.x ?? 0);
        const py = ev.playerId === this.net.selfId ? this.player.pos.y : (p?.y ?? 0);
        this.renderer.addPopup(px, py, `+${ev.points}${daringOrCombo}`, '#f0c040', ev.combo > 1 ? 26 : 20);
        if (ev.daring || ev.combo > 1 || ev.playerId === this.net.selfId) {
          this.hud.showHighlight(
            ev.daring ? '위험 반납 보너스' : ev.combo > 1 ? `팀 콤보 x${ev.combo}` : '반납 성공',
            ev.daring
              ? `${name}이 미스 쉿 근처에서 +${ev.points}점을 챙겼습니다.`
              : ev.combo > 1
                ? `연속 반납으로 +${ev.points}점. 지금 몰아치면 점수가 크게 뜁니다.`
                : `${name} +${ev.points}점. 다음 책을 바로 이어가세요.`,
            ev.daring ? '#ff8060' : ev.combo > 1 ? '#ffdf70' : '#f0c040',
            ev.daring || ev.combo > 1 ? 3200 : 2400,
          );
          this.hud.showBanner(
            ev.daring ? '위험 반납!' : ev.combo > 1 ? `반납 콤보 x${ev.combo}` : '반납 성공!',
            ev.daring ? `${name} +${ev.points}점 · 미스 쉿 근처에서 성공` : `${name} +${ev.points}점`,
            ev.daring ? '#ff8060' : ev.combo > 1 ? '#ffdf70' : '#f0c040',
            ev.daring ? 2100 : ev.combo > 1 ? 1900 : 1300,
          );
        }
        break;
      }
      case 'lifted':
        this.hud.addTicker('영차! 지구본을 들었습니다!', '#f0c040');
        this.clipCue('지구본 운반 시작', '말소리가 끊기면 바로 대참사', '#f0c040');
        this.hud.showHighlight('지구본 운반 시작', '이제 말소리를 유지하며 출구까지 밀어붙이세요.', '#f0c040', 3000);
        this.hud.showBanner('영차!', '지구본 운반 중에는 말소리를 유지해야 합니다.', '#f0c040', 1800);
        this.sfx.chime(2);
        break;
      case 'globedrop': {
        const name = ev.culprit ? this.nameOf(ev.culprit) : null;
        this.hud.addTicker(name ? `지구본 낙하! 범인: ${name}` : '지구본 낙하!', '#ff5050');
        this.clipCue('지구본 대참사', name ? `범인: ${name}` : '큰 소음으로 사서가 반응', '#ff5050');
        this.hud.showHighlight('지구본 낙하', name ? `${name}의 목소리가 끊겨 대참사가 났습니다.` : '큰 소음으로 미스 쉿이 반응합니다.', '#ff5050', 3400);
        this.hud.showBanner('지구본 대참사!', name ? `${name}의 목소리가 꺼졌습니다.` : '미스 쉿이 이 소리를 들었습니다.', '#ff5050', 2200);
        this.renderer.addShake(16);
        if (ev.culprit === this.net.selfId) {
          this.renderer.addPopup(this.player.pos.x, this.player.pos.y, '내 탓이오...', '#ff8080', 22);
        }
        break;
      }
      case 'chase': {
        const name = this.nameOf(ev.playerId);
        this.hud.addTicker(`미스 쉿이 ${name} 추격 시작!`, '#ff5050');
        this.clipCue('추격 시작', `${name} 쪽으로 카메라를 보면 좋습니다`, '#ff5050');
        this.sfx.chaseSting();
        const lib = this.net.sample(this.cfg.net.interpBufferMs).snap?.lib;
        if (lib) this.renderer.addPopup(lib.x, lib.y, '!', '#ffffff', 30);
        if (ev.playerId === this.net.selfId) {
          this.hud.showHighlight('나를 추격 중', '소리를 줄이고 꺾어서 시야를 끊으면 살아나갈 수 있습니다.', '#ff5050', 3000);
          this.hud.showBanner('발각!', '조용히 움직이면 추적을 끊을 수 있습니다.', '#ff5050', 2100);
          this.hud.setStatus('도망쳐! 소리를 줄이고 시야를 벗어나세요.');
        } else {
          this.hud.showHighlight('추격 시작', `${name} 쪽에서 사고가 터졌습니다. 반대편은 지금 기회입니다.`, '#ff8060', 2600);
          this.hud.showBanner('추격 시작!', `${name} 쪽으로 미스 쉿이 달려갑니다.`, '#ff8060', 1600);
        }
        break;
      }
      case 'finale':
        this.hud.addTicker('마감 시간! 미스 쉿이 더 예민해졌습니다!', '#ff5050');
        this.clipCue('마지막 1분', '한 번 더 챙길지 탈출할지 갈리는 구간', '#ff5050');
        this.hud.showHighlight('마지막 1분', '이제 작은 소리에도 반응이 빨라집니다. 한 번 더 챙기거나 바로 빠지세요.', '#ff5050', 3400);
        this.hud.showBanner('마감 시간!', '마지막 1분, 모든 소리에 더 빠르게 반응합니다.', '#ff5050', 2400);
        this.sfx.finaleSting();
        break;
      case 'domino': {
        const name = this.nameOf(ev.playerId);
        this.clipCue('도미노 대참사', `${name}이 서가 연쇄 사고를 냈습니다`, '#ff8060');
        this.hud.showHighlight('서가 연쇄 사고', `${name}이 도미노 서가를 건드렸습니다. 이 소리는 멀리 갑니다.`, '#ff8060', 2800);
        this.hud.showBanner('도미노 대참사!', `${name}이 서가를 건드렸습니다.`, '#ff8060', 1800);
        this.renderer.addShake(10);
        break;
      }
      case 'vase': {
        const name = this.nameOf(ev.playerId);
        this.clipCue('충돌 사고', `${name}의 깨지는 소리가 퍼졌습니다`, '#ff8060');
        this.hud.showHighlight('깨지는 소리', `${name}의 충돌음이 미스 쉿을 부릅니다.`, '#ff8060', 2400);
        this.hud.showBanner('화분 파괴!', `${name}의 충돌음이 퍼졌습니다.`, '#ff8060', 1700);
        this.renderer.addShake(8);
        break;
      }
      case 'throw': {
        const name = this.nameOf(ev.playerId);
        this.clipCue('책 미끼', `${name}이 소리로 시선을 돌렸습니다`, '#d8c05a');
        this.hud.showHighlight('미끼 성공', `${name}이 책을 던져 사서의 귀를 속였습니다.`, '#d8c05a', 2400);
        this.hud.showBanner('책 미끼 투척!', `${name}이 미스 쉿의 시선을 돌렸습니다.`, '#d8c05a', 1500);
        break;
      }
      case 'squawk': {
        const name = this.nameOf(ev.playerId);
        this.clipCue('앵무새 폭로', `${name}의 말이 되돌아온 순간`, '#c9a0f0');
        this.hud.showHighlight('앵무새 폭로', `${name}의 말이 10초 뒤에 되돌아왔습니다.`, '#c9a0f0', 3200);
        this.hud.showBanner('앵무새 폭로!', `${name}의 말을 크게 따라합니다.`, '#c9a0f0', 2200);
        this.renderer.addShake(9);
        break;
      }
      case 'clipmark': {
        const name = this.nameOf(ev.playerId);
        this.hud.addTicker(`클립 마크! ${name}`, '#f0c040');
        this.clipCue('수동 클립 마크', `${name}이 방금 장면을 표시했습니다`, '#f0c040');
        if (ev.playerId === this.net.selfId) {
          this.hud.showHighlight('클립 마크 저장', '종료 화면의 클립 후보 타임라인에 이 시간이 남습니다.', '#f0c040', 2200);
        }
        break;
      }
    }
  }

  private spawnPos() {
    // stagger spawns near the entrance so players don't overlap
    const idx = Math.max(0, this.net.players.findIndex((p) => p.id === this.net.selfId));
    return { x: entrance.x + (idx % 4) * 44, y: entrance.y };
  }

  start(): void {
    if (this.frameId !== null) return;
    this.running = true;
    let last = performance.now();
    const frame = () => {
      if (!this.running) {
        this.frameId = null;
        return;
      }
      const now = performance.now();
      const dtMs = Math.min(100, now - last);
      last = now;
      this.update(dtMs, now);
      this.frameId = requestAnimationFrame(frame);
    };
    this.frameId = requestAnimationFrame(frame);
  }

  private update(dtMs: number, nowMs: number): void {
    const dtSec = dtMs / 1000;
    const v = this.mic.update(dtMs, this.cfg);
    this.lastV = v;

    if (this.arrestAnim) this.stepArrest(dtSec);

    this.world.step(dtMs, () => {
      this.player.update(1 / 60, { ...this.input.dir, anchor: this.input.anchor }, v, this.cfg);
    });
    this.latency.onFrame(this.mic.lastSpikeAtMs, this.player.speedPxs);

    // V + position sync at sendHz; the ONLY voice data that leaves this machine is the scalar v.
    this.net.maybeSendState(
      nowMs,
      this.player.pos.x,
      this.player.pos.y,
      this.player.body.velocity.x * 60,
      this.player.body.velocity.y * 60,
      v,
      this.cfg.net.sendHz,
    );

    for (const hook of this.onFrameHooks) hook(dtSec, nowMs);

    // age discrete pulses (renderer spawns a ring when it sees age===0)
    for (const p of this.pulses) p.age += dtSec;
    this.pulses = this.pulses.filter((p) => p.age < p.life);

    const interp = this.net.sample(this.cfg.net.interpBufferMs);
    const snap = interp.snap;
    const running = snap?.phase === 'running';

    // juice: librarian's synthesized "쉿!" + shushing pose the moment she starts investigating
    if (interp.lib && this.prevLibMode === 'PATROL' && interp.lib.mode !== 'PATROL') {
      this.sfx.shush();
      this.shushUntilMs = nowMs + 900;
    }
    this.prevLibMode = interp.lib?.mode ?? null;
    this.panel.setLatencyText(this.latency.text);

    // parrot: local-only mic buffer; squawk noise event syncs to everyone at fire time
    this.parrotRemain = this.parrot.update(
      nowMs,
      this.player.pos,
      this.player.band,
      this.cfg,
      () => this.net.sendNoise(parrotPerch.x, parrotPerch.y, 1, 'squawk'),
      () => this.hud.setStatus('앵무새가 당신의 말을 기억했습니다. 곧 폭로됩니다.'),
    );

    const selfSnap = snap?.players.find((p) => p.id === this.net.selfId);
    this.player.carrying = selfSnap?.carrying ?? null;

    if (running && !this.arrestAnim) {
      this.updateCreaks(dtSec);
      this.updateVases(snap!.vases);
      this.updateThrow();
    }
    // tension audio only during a live run; no heartbeat haunting the end screen
    this.updateTensionAudio(running ? interp.lib : null, dtSec, nowMs);
    this.updateCountdown(dtSec);

    // adaptive ambience: danger = how close she is OR how enraged she is, whichever is scarier
    const libDist = interp.lib
      ? Math.hypot(interp.lib.x - this.player.pos.x, interp.lib.y - this.player.pos.y)
      : Infinity;
    this.music.update({
      running: !!running,
      danger: Math.min(1, Math.max(interp.lib?.heat ?? 0, 1 - libDist / 900)),
      chase: interp.lib?.mode === 'CHASE' && interp.lib.chaseTargetId === this.net.selfId,
      finale: running ? (snap?.remainSec ?? Infinity) <= this.cfg.finale.lastSec : false,
    });

    // finale detection (server clamps her heat; client mirrors it with sight & sound)
    const finale = running && (snap?.remainSec ?? Infinity) <= this.cfg.finale.lastSec;
    this.hud.setFinale(finale);
    if (running && snap) {
      const rs = Math.floor(snap.remainSec);
      if (rs <= 10 && rs >= 0 && rs !== this.lastFinalTick) {
        this.lastFinalTick = rs;
        this.sfx.tick(rs <= 3);
      }
    }

    // catastrophe stinger: >=3 big booms clustered in 6s within 700px.
    this.recentBooms = this.recentBooms.filter((b) => nowMs - b.at < 6000);
    if (nowMs > this.catastropheCooldownUntil && this.recentBooms.length >= 3) {
      const cx = this.recentBooms.reduce((s, b) => s + b.x, 0) / this.recentBooms.length;
      const cy = this.recentBooms.reduce((s, b) => s + b.y, 0) / this.recentBooms.length;
      if (this.recentBooms.every((b) => Math.hypot(b.x - cx, b.y - cy) < 700)) {
        this.catastropheCooldownUntil = nowMs + 15000;
        this.renderer.addPopup(cx, cy, '대참사!!!', '#ff4040', 34);
        this.renderer.addShake(18);
        this.hud.addTicker('대참사 발생!!!', '#ff4040');
      }
    }

    const players: PlayerView[] = [];
    const selfIdx = Math.max(0, this.net.players.findIndex((p) => p.id === this.net.selfId));
    players.push({
      id: this.net.selfId,
      name: this.net.players.find((p) => p.id === this.net.selfId)?.name ?? '나',
      x: this.player.pos.x,
      y: this.player.pos.y,
      vx: this.player.body.velocity.x * 60,
      vy: this.player.body.velocity.y * 60,
      v,
      band: this.player.band,
      carrying: this.player.carrying,
      self: true,
      color: PLAYER_COLORS[selfIdx % PLAYER_COLORS.length],
      hatIdx: selfIdx,
      // arrest sequence: flying out the window, then the humiliating walk back
      animHint: this.arrestAnim
        ? this.arrestAnim.phase === 'walkback'
          ? 'return-walk'
          : 'thrown'
        : undefined,
    });
    for (const [id, ps] of interp.players) {
      if (id === this.net.selfId) continue;
      const idx = this.net.players.findIndex((p) => p.id === id);
      const info = idx >= 0 ? this.net.players[idx] : undefined;
      players.push({
        id,
        name: info?.name ?? 'Unknown',
        x: ps.x,
        y: ps.y,
        vx: ps.vx,
        vy: ps.vy,
        v: ps.v,
        band: bandOf(ps.v, this.cfg.band),
        carrying: ps.carrying,
        self: false,
        bot: info?.bot,
        color: PLAYER_COLORS[(idx < 0 ? 0 : idx) % PLAYER_COLORS.length],
        hatIdx: idx < 0 ? 0 : idx,
        arrested: ps.arrested,
      });
    }

    const chasingMe = interp.lib?.mode === 'CHASE' && interp.lib.chaseTargetId === this.net.selfId;
    const heardByLib =
      !!interp.lib &&
      effectiveLoudness(v, Math.hypot(this.player.pos.x - interp.lib.x, this.player.pos.y - interp.lib.y), this.cfg) >=
        this.cfg.librarian.chaseHearThreshold;
    if (heardByLib && !this.voiceDangerWasOn && !chasingMe) {
      this.hud.showBanner('소리가 닿았습니다!', '말을 줄이거나 앵커로 멈춰서 미스 쉿을 따돌리세요.', '#ff8060', 1500);
    }
    this.voiceDangerWasOn = heardByLib;
    // carrying the globe and sagging under the (rising) volume floor -> flashing warning
    const fatigueTh = snap?.globe?.fatigueThreshold ?? this.cfg.band.talk;
    const carryWarn = this.player.carrying === 'globe' && v < fatigueTh + 0.05;

    const state: RenderState = {
      players,
      librarian: interp.lib
        ? {
            ...interp.lib,
            investigatePos: snap?.lib?.investigatePos ?? null,
            causeId: snap?.lib?.causeId ?? null,
          }
        : null,
      books: snap?.books.map((b) => ({ x: b.x, y: b.y, state: b.state })) ?? [],
      globe: snap?.globe
        ? {
            x: snap.globe.x,
            y: snap.globe.y,
            held: snap.globe.state === 'held',
            banked: snap.globe.state === 'banked',
            holdProgress: snap.globe.holdProgress,
            inLiftZoneCount: snap.globe.inZone,
            bankProgress: snap.globe.bankProgress,
            fatigueThreshold: snap.globe.fatigueThreshold,
          }
        : null,
      vases: snap?.vases ?? [],
      pulses: this.pulses,
      dominoes: this.dominoes.views(),
      stampT:
        this.arrestAnim?.phase === 'freeze'
          ? Math.min(0.5, (this.arrestAnim.t / 0.5) * 0.5)
          : this.arrestAnim?.phase === 'fly'
            ? 0.5 + Math.min(0.5, (this.arrestAnim.t / 0.9) * 0.5)
            : null,
      parrotArmedRemainSec: this.parrotRemain,
      countdown: this.countdownLabel(),
      finale,
      chasingMe: !!chasingMe,
      carryWarn,
      libShushing: nowMs < this.shushUntilMs,
    };
    this.renderer.draw(state, this.cfg, dtSec);
    this.hud.update(v, bandOf(v, this.cfg.band), this.cfg);
    this.net.pollLatency(nowMs);
    const netStats = this.net.connectionStats();
    this.hud.setNetwork(netStats);
    this.hud.setNetworkAlert(this.networkAlert(netStats));
    this.updateNetworkNotice(netStats, nowMs);
    this.hud.setTimer(snap?.remainSec ?? null, snap?.score ?? 0);
    this.hud.setRage(interp.lib?.heat ?? null, interp.lib?.mode ?? null, !!chasingMe);
    this.hud.setCombo(snap?.combo?.count ?? 0, snap?.combo?.remainSec ?? 0);
    const [voiceCoach, voiceCoachColor] = this.voiceCoachText(running, v, !!chasingMe, carryWarn, heardByLib);
    this.hud.setVoiceCoach(voiceCoach, voiceCoachColor);
    this.updateFirstRunChecklist(snap, !!running, v);
    this.updateVoicePropulsionHint(running, v, nowMs);
    this.updateContextHints(snap, !!running, v, heardByLib);
    const runElapsedSec = snap?.phase === 'running' ? Math.max(0, this.cfg.run.timerSec - snap.remainSec) : 0;
    this.hud.setFocusMode(!!running && !!snap && (runElapsedSec >= 15 || this.firstMovedWithVoice));
    this.hud.setRadar(this.radarState(snap, interp.lib));
    this.hud.setRunProgress(this.runProgress(snap));
    this.hud.setMomentum(this.runMomentum(snap, !!chasingMe, carryWarn, heardByLib));
    const objectiveTitle = `현재 목표 · ${this.map.name}`;
    this.hud.setObjective(objectiveTitle, this.objectiveLines(snap, !!chasingMe, carryWarn, heardByLib), !!chasingMe || carryWarn || heardByLib);
    this.hud.setWaypoint(this.objectiveWaypoint(snap, !!chasingMe, carryWarn, heardByLib));
    this.hud.updateVu(
      players.map((p) => ({ id: p.id, name: p.name, color: p.color, v: p.v, band: p.band, self: p.self })),
    );
  }

  private voiceCoachText(
    running: boolean | undefined,
    v: number,
    chasingMe: boolean,
    carryWarn: boolean,
    heardByLib: boolean,
  ): [string, string] {
    if (!running) return ['목소리 코치: 카운트다운 후 WASD + 허밍으로 출발', '#7ab0e0'];
    if (chasingMe) return ['목소리 코치: 추격 중, 소리를 줄이고 꺾어서 도망', '#ff5050'];
    if (carryWarn) return ['목소리 코치: 지구본 운반 중, 말소리를 유지', '#f0c040'];
    if (this.input.anchor) return ['목소리 코치: 앵커 중, 몸은 멈춰도 소음은 남음', '#f0c040'];
    if (heardByLib) return ['목소리 코치: 미스 쉿에게 소리가 닿음', '#ff8060'];
    const dir = this.input.dir;
    const pressingMove = Math.hypot(dir.dx, dir.dy) > 0;
    if (pressingMove && v <= this.cfg.move.deadzone + 0.04) return ['목소리 코치: 방향만 입력됨, 허밍해야 움직임', '#7ab0e0'];
    const band = bandOf(v, this.cfg.band);
    if (band === 'shout') return ['목소리 코치: 고함 대시, 소음도 크게 퍼짐', '#ff8060'];
    if (band === 'talk') return ['목소리 코치: 말하기 추진, 사서 귀 조심', '#e0a03c'];
    if (band === 'whisper') return ['목소리 코치: 속삭임 저속 이동', '#5fb85f'];
    return ['목소리 코치: WASD + 허밍으로 조용히 출발', '#7ab0e0'];
  }

  private updateVoicePropulsionHint(running: boolean | undefined, v: number, nowMs: number): void {
    if (!running || this.arrestAnim || this.input.anchor) return;
    const dir = this.input.dir;
    const pressingMove = Math.hypot(dir.dx, dir.dy) > 0;
    if (!pressingMove || v > this.cfg.move.deadzone + 0.04) return;
    if (nowMs < this.nextVoicePropulsionHintMs) return;
    this.nextVoicePropulsionHintMs = nowMs + 8500;
    this.hud.showBanner('목소리가 추진력입니다', 'WASD는 방향만 정합니다. 허밍하거나 말해야 움직입니다.', '#7ab0e0', 2200);
    this.hud.addTicker('이동하려면 방향키 + 목소리를 함께 사용하세요.', '#7ab0e0');
  }

  private updateContextHints(
    snap: ReturnType<NetClient['sample']>['snap'],
    running: boolean,
    v: number,
    heardByLib: boolean,
  ): void {
    if (!running || !snap || this.arrestAnim) return;
    const selfSnap = snap.players.find((p) => p.id === this.net.selfId);
    if (!selfSnap) return;
    if (!this.shownBookCarryHint && selfSnap.carrying === 'book') {
      this.shownBookCarryHint = true;
      this.hud.showBanner('책 획득', '출구 존에 닿으면 자동으로 반납됩니다.', '#7ab0e0', 1900);
      this.hud.addTicker('책을 들었습니다. 출구로 가면 자동 반납됩니다.', '#7ab0e0');
      return;
    }
    if (!this.shownBookThrowHint && selfSnap.carrying === 'book' && heardByLib) {
      this.shownBookThrowHint = true;
      this.hud.addTicker('위험할 때 E로 책을 던져 미끼 소음을 만들 수 있습니다.', '#d8c05a');
      return;
    }
    if (!this.shownAnchorDangerHint && heardByLib && v >= this.cfg.band.talk) {
      this.shownAnchorDangerHint = true;
      this.hud.showBanner('소음이 닿았습니다', 'Space를 누르면 몸은 멈추지만 소음은 계속 퍼집니다.', '#ff8060', 2300);
      return;
    }
    const globe = snap.globe;
    if (!globe || globe.state === 'banked') return;
    const nearGlobe = Math.hypot(globe.x - this.player.pos.x, globe.y - this.player.pos.y) <= this.cfg.lift.radius + 28;
    if (!this.shownGlobeCrewHint && globe.state === 'idle' && nearGlobe && globe.inZone < this.cfg.lift.players) {
      this.shownGlobeCrewHint = true;
      this.hud.showBanner('혼자서는 무겁습니다', `${this.cfg.lift.players}명이 근처에서 고함을 유지해야 들 수 있습니다.`, '#f0c040', 2400);
      this.hud.addTicker('지구본은 근처 인원 + 고함 유지가 필요합니다.', '#f0c040');
      return;
    }
    const exit = this.map.exitZone;
    const inExit =
      selfSnap.carrying === 'globe' &&
      this.player.pos.x >= exit.x &&
      this.player.pos.x <= exit.x + exit.w &&
      this.player.pos.y >= exit.y &&
      this.player.pos.y <= exit.y + exit.h;
    if (!this.shownExitBankHint && inExit) {
      this.shownExitBankHint = true;
      this.hud.showBanner('출구 도착', '다 같이 고함을 유지하면 지구본을 반출합니다.', '#5fb85f', 2200);
    }
  }

  private resetOnboardingHints(): void {
    this.shownBookCarryHint = false;
    this.shownBookThrowHint = false;
    this.shownGlobeCrewHint = false;
    this.shownAnchorDangerHint = false;
    this.shownExitBankHint = false;
    this.firstMovedWithVoice = false;
    this.firstPickedBook = false;
    this.firstBankedBook = false;
    this.firstSawGlobe = false;
  }

  private updateFirstRunChecklist(
    snap: ReturnType<NetClient['sample']>['snap'],
    running: boolean,
    v: number,
  ): void {
    if (!snap) {
      this.hud.setOnboardingChecklist({
        title: '첫 플레이 체크',
        items: [
          { label: '1. 책 줍기: 가까운 책 하나 들기', done: false, active: true },
          { label: '2. 출구 반납: 초록 존으로 이동', done: false, active: false },
          { label: '3. 지구본 합류: 팀 고함 유지', done: false, active: false },
        ],
      });
      return;
    }
    if (!running) {
      this.hud.setOnboardingChecklist(null);
      return;
    }
    const elapsed = this.cfg.run.timerSec - snap.remainSec;
    const selfSnap = snap.players.find((p) => p.id === this.net.selfId);
    const bankedBooks = snap.books.filter((b) => b.state === 'banked').length;
    if (this.player.speedPxs > 42 && v > this.cfg.move.deadzone + 0.03) this.firstMovedWithVoice = true;
    if (selfSnap?.carrying === 'book' || bankedBooks > 0) this.firstPickedBook = true;
    if (bankedBooks > 0) this.firstBankedBook = true;
    const globe = snap.globe;
    if (globe && Math.hypot(globe.x - this.player.pos.x, globe.y - this.player.pos.y) <= this.cfg.lift.radius + 70) {
      this.firstSawGlobe = true;
    }
    const done = this.firstMovedWithVoice && this.firstPickedBook && this.firstBankedBook && this.firstSawGlobe;
    if ((elapsed > 90 && this.firstBankedBook) || done || snap.phase === 'ended') {
      this.hud.setOnboardingChecklist(null);
      return;
    }
    const activeIndex = !this.firstMovedWithVoice
      ? 0
      : !this.firstPickedBook
        ? 1
        : !this.firstBankedBook
          ? 2
          : 3;
    const items = [
      { label: '0. WASD + 허밍으로 3초 움직이기', done: this.firstMovedWithVoice, active: activeIndex === 0 },
      { label: '1. 책 줍기: 가까운 책 하나 들기', done: this.firstPickedBook, active: activeIndex === 1 },
      { label: '2. 출구 반납: 초록 존에 책 반납하기', done: this.firstBankedBook, active: activeIndex === 2 },
      { label: '3. 지구본 합류: 황금 지구본 팀에 합류하기', done: this.firstSawGlobe, active: activeIndex === 3 },
    ];
    this.hud.setOnboardingChecklist({ title: '첫 플레이 체크', items });
  }

  private updateNetworkNotice(stats: ReturnType<NetClient['connectionStats']>, nowMs: number): void {
    const loss = stats.recentPingLossPct;
    const mood =
      stats.state === 'offline'
        ? 'offline'
        : stats.state === 'reconnecting'
          ? 'reconnecting'
          : (stats.lastSnapshotAgeMs !== null && stats.lastSnapshotAgeMs > 900) ||
              (stats.avgRttMs !== null && stats.avgRttMs > 320) ||
              loss >= 20
            ? 'lag'
            : 'ok';
    if (mood === this.netMood) return;
    this.netMood = mood;
    if (nowMs < this.nextNetNoticeMs) return;
    this.nextNetNoticeMs = nowMs + 6000;
    if (mood === 'ok') {
      this.hud.addTicker('네트워크 상태가 안정화되었습니다.', '#7ab0e0');
      return;
    }
    if (mood === 'lag') {
      this.hud.showBanner('네트워크 지연', '입력은 유지되고 원격 움직임이 잠시 늦게 보일 수 있습니다.', '#f0c040', 1800);
      this.hud.addTicker('RTT/손실/스냅샷 지연 감지: 서버 연결은 유지 중입니다.', '#f0c040');
      return;
    }
    if (mood === 'reconnecting') {
      this.hud.showBanner('재접속 중', '방을 유지한 채 자동 복구를 시도합니다.', '#f0c040', 2200);
      this.hud.addTicker('서버 재접속 중: 입력은 유지하고 잠시 기다리세요.', '#f0c040');
      return;
    }
    this.hud.showBanner('연결 끊김', '자동 복구 중입니다. 창을 닫지 마세요.', '#ff8060', 2600);
    this.hud.addTicker('연결 끊김: 같은 방으로 자동 복귀를 시도합니다.', '#ff8060');
  }

  private networkAlert(stats: ReturnType<NetClient['connectionStats']>): Parameters<Hud['setNetworkAlert']>[0] {
    if (stats.state === 'reconnecting') {
      const retry =
        stats.nextReconnectDelayMs > 0 ? ` 다음 시도 ${Math.ceil(stats.nextReconnectDelayMs / 1000)}초.` : '';
      return {
        title: '서버 재접속 중',
        body: `방과 플레이어 ID를 유지한 채 복구합니다.${retry} 창을 닫지 마세요.`,
        color: '#f0c040',
      };
    }
    if (stats.state === 'offline') {
      return {
        title: '연결 끊김',
        body: '자동 복구를 계속 시도합니다. 같은 방으로 돌아오면 캐릭터가 이어집니다.',
        color: '#ff8060',
      };
    }
    if (
      (stats.lastSnapshotAgeMs !== null && stats.lastSnapshotAgeMs > 1500) ||
      (stats.avgRttMs !== null && stats.avgRttMs > 450) ||
      stats.recentPingLossPct >= 35
    ) {
      const rtt = stats.avgRttMs === null ? '측정 대기' : `${Math.round(stats.avgRttMs)}ms`;
      const snap = stats.lastSnapshotAgeMs === null ? '측정 대기' : `${Math.round(stats.lastSnapshotAgeMs)}ms`;
      const loss = `${Math.round(stats.recentPingLossPct)}%`;
      return {
        title: '네트워크 지연',
        body: `RTT ${rtt}, 손실 ${loss}, 스냅샷 ${snap}. 입력은 유지되고 원격 움직임만 늦게 보일 수 있습니다.`,
        color: '#f0c040',
      };
    }
    return null;
  }

  private runProgress(snap: ReturnType<NetClient['sample']>['snap']): Parameters<Hud['setRunProgress']>[0] {
    if (!snap) {
      return {
        booksBanked: 0,
        totalBooks: this.map.bookSpawns.length,
        globeLabel: '지구본 대기',
        globeProgress: 0,
        urgency: 0,
      };
    }
    const booksBanked = snap.books.filter((b) => b.state === 'banked').length;
    const totalBooks = snap.books.length;
    const globe = snap.globe;
    let globeLabel = '지구본 회수';
    let globeProgress = 0;
    if (globe) {
      if (globe.state === 'banked') {
        globeLabel = '지구본 반출 완료';
        globeProgress = 1;
      } else if (globe.state === 'held') {
        globeLabel = globe.bankProgress > 0 ? '출구 고함 충전' : '지구본 운반';
        globeProgress = Math.max(0.45, globe.bankProgress);
      } else {
        globeLabel = globe.holdProgress > 0 ? '협동 고함 충전' : '지구본 대기';
        globeProgress = Math.min(0.4, globe.holdProgress * 0.4);
      }
    }
    return {
      booksBanked,
      totalBooks,
      globeLabel,
      globeProgress,
      urgency: 1 - Math.max(0, snap.remainSec) / this.cfg.run.timerSec,
    };
  }

  private runMomentum(
    snap: ReturnType<NetClient['sample']>['snap'],
    chasingMe: boolean,
    carryWarn: boolean,
    heardByLib: boolean,
  ): Parameters<Hud['setMomentum']>[0] {
    if (!snap) return { label: '동기화 대기', detail: '서버 스냅샷을 기다리는 중입니다. 첫 목표는 가까운 책입니다.', tone: 'warn', meter: 0.18 };
    const elapsed = this.cfg.run.timerSec - snap.remainSec;
    const timePct = Math.max(0, Math.min(1, elapsed / this.cfg.run.timerSec));
    const booksBanked = snap.books.filter((b) => b.state === 'banked').length;
    const bookPct = snap.books.length > 0 ? booksBanked / snap.books.length : 0;
    const globePct =
      snap.globe?.state === 'banked'
        ? 1
        : snap.globe?.state === 'held'
          ? 0.72 + snap.globe.bankProgress * 0.28
          : snap.globe
            ? Math.min(0.62, snap.globe.holdProgress * 0.62)
            : 0;
    const meter = Math.min(1, bookPct * 0.52 + globePct * 0.38 + Math.max(0, 1 - timePct) * 0.1);
    if (chasingMe) {
      return { label: '발각 위기', detail: '소리를 줄이고 꺾어서 시야를 끊으세요.', tone: 'danger', meter: 1 };
    }
    if (carryWarn) {
      return { label: '운반 흔들림', detail: '지구본 운반자는 말소리를 유지해야 합니다.', tone: 'warn', meter: Math.max(0.62, meter) };
    }
    if (heardByLib) {
      return { label: '소음 노출', detail: '지금 목소리가 미스 쉿에게 닿고 있습니다.', tone: 'warn', meter: Math.max(0.55, meter) };
    }
    if (snap.globe?.state === 'held') {
      return { label: '반출 각', detail: '출구까지 버티면 이번 판의 핵심 클립이 됩니다.', tone: 'hype', meter: Math.max(0.72, meter) };
    }
    if (snap.remainSec <= 60) {
      return { label: '마감 압박', detail: '남은 시간 안에 책 또는 지구본 하나를 더 밀어야 합니다.', tone: 'danger', meter: Math.max(0.75, meter) };
    }
    if (booksBanked >= Math.ceil(snap.books.length * 0.66)) {
      return { label: '좋은 페이스', detail: '책 회수가 안정적입니다. 지구본 팀을 모으세요.', tone: 'hype', meter: Math.max(0.68, meter) };
    }
    if (timePct > 0.45 && booksBanked <= 1) {
      return { label: '느린 페이스', detail: '가까운 책부터 빠르게 출구에 반납하세요.', tone: 'warn', meter: Math.max(0.36, meter) };
    }
    return { label: '초반 정리', detail: '책을 먼저 반납하면서 소음 링 감각을 잡으세요.', tone: 'safe', meter };
  }

  private radarState(
    snap: ReturnType<NetClient['sample']>['snap'],
    lib: ReturnType<NetClient['sample']>['lib'],
  ): Parameters<Hud['setRadar']>[0] {
    if (!snap) return null;
    return {
      mapW: MAP_W,
      mapH: MAP_H,
      exit: this.map.exitZone,
      self: { x: this.player.pos.x, y: this.player.pos.y },
      books: snap.books.filter((b) => b.state === 'floor').map((b) => ({ x: b.x, y: b.y })),
      globe: snap.globe ? { x: snap.globe.x, y: snap.globe.y, active: snap.globe.state !== 'banked' } : null,
      librarian: lib
        ? {
            x: lib.x,
            y: lib.y,
            danger: lib.mode === 'CHASE' || lib.mode === 'INVESTIGATE',
          }
        : null,
    };
  }

  private objectiveLines(
    snap: ReturnType<NetClient['sample']>['snap'],
    chasingMe: boolean,
    carryWarn: boolean,
    heardByLib: boolean,
  ): string[] {
    if (!snap) {
      return [
        this.openingCountdownLine(),
        this.map.briefing[0],
        this.map.briefing[1] ?? '카운트다운 후 목소리로 이동하세요',
      ];
    }
    const self = { x: this.player.pos.x, y: this.player.pos.y };
    const exit = this.exitCenter();
    const exitHint = this.directionHint(self, exit, '출구');
    const globeHint = snap.globe && snap.globe.state !== 'banked' ? this.directionHint(self, snap.globe, '지구본') : null;
    const looseBooks = snap.books.filter((b) => b.state === 'floor');
    const nearestBook = looseBooks
      .map((b) => ({ b, d: Math.hypot(b.x - self.x, b.y - self.y) }))
      .sort((a, b) => a.d - b.d)[0];
    const bookHint = nearestBook ? this.directionHint(self, nearestBook.b, '가까운 책') : null;
    const selfSnap = snap.players.find((p) => p.id === this.net.selfId);
    if (chasingMe) return ['미스 쉿이 나를 추격 중', '소리를 줄이고 책상 뒤로 꺾으세요', exitHint];
    if (carryWarn) return ['지구본 운반 중', '말소리 유지: 낮아지면 떨어집니다', exitHint];
    if (heardByLib) return ['내 목소리가 미스 쉿에게 닿음', '말을 줄이면 추격을 피할 수 있습니다', exitHint];
    const bankedBooks = snap.books.filter((b) => b.state === 'banked').length;
    const totalBooks = snap.books.length;
    if (snap.remainSec > this.cfg.run.timerSec - 22) {
      return ['1. 책 줍기 → 2. 출구 반납 → 3. 지구본 협동', `책 ${totalBooks}권 + 황금 지구본을 반출`, bookHint ?? exitHint];
    }
    if (selfSnap?.carrying === 'book') return ['책을 들고 있습니다', '출구 존에 닿으면 자동 반납', exitHint];
    if (snap.globe?.state === 'held') return ['지구본을 출구 트럭으로 운반', '출구에서 다 같이 고함 유지', exitHint];
    if (snap.globe?.state === 'idle') {
      return [`책 반납 ${bankedBooks}/${totalBooks}`, '황금 지구본은 함께 고함쳐서 들기', bookHint ?? globeHint ?? '목표 확인 중'];
    }
    if (nearestBook) return [`책 반납 ${bankedBooks}/${totalBooks}`, bookHint!, exitHint];
    return [`책 반납 ${bankedBooks}/${totalBooks}`, '타이머 전까지 최대한 회수', exitHint];
  }

  private objectiveWaypoint(
    snap: ReturnType<NetClient['sample']>['snap'],
    chasingMe: boolean,
    carryWarn: boolean,
    heardByLib: boolean,
  ): Parameters<Hud['setWaypoint']>[0] {
    if (!snap) {
      const self = { x: this.player.pos.x, y: this.player.pos.y };
      const target = this.map.bookSpawns
        .map((b) => ({ b, d: Math.hypot(b.x - self.x, b.y - self.y) }))
        .sort((a, b) => a.d - b.d)[0]?.b ?? this.exitCenter();
      return { label: '가까운 책', arrow: this.directionArrow(self, target), distance: this.distLabel(self, target), tone: 'safe' };
    }
    const self = { x: this.player.pos.x, y: this.player.pos.y };
    const selfSnap = snap.players.find((p) => p.id === this.net.selfId);
    const exit = this.exitCenter();
    const looseBooks = snap.books.filter((b) => b.state === 'floor');
    const nearestBook = looseBooks
      .map((b) => ({ b, d: Math.hypot(b.x - self.x, b.y - self.y) }))
      .sort((a, b) => a.d - b.d)[0];
    let target: { x: number; y: number } = exit;
    let label = '출구';
    let tone: 'safe' | 'warn' | 'danger' = 'safe';
    if (chasingMe) {
      label = '엄폐 루트';
      tone = 'danger';
    } else if (carryWarn || heardByLib) {
      label = carryWarn ? '출구로 운반' : '조용히 이탈';
      tone = 'warn';
    } else if (selfSnap?.carrying === 'book' || snap.globe?.state === 'held') {
      label = '반납 출구';
    } else if (nearestBook) {
      target = nearestBook.b;
      label = '가까운 책';
    } else if (snap.globe && snap.globe.state !== 'banked') {
      target = snap.globe;
      label = '황금 지구본';
      tone = 'warn';
    }
    return {
      label,
      arrow: this.directionArrow(self, target),
      distance: this.distLabel(self, target),
      tone,
    };
  }

  private exitCenter(): { x: number; y: number } {
    const z = this.map.exitZone;
    return { x: z.x + z.w / 2, y: z.y + z.h / 2 };
  }

  private distLabel(a: { x: number; y: number }, b: { x: number; y: number }): string {
    return `${Math.round(Math.hypot(a.x - b.x, a.y - b.y))}px`;
  }

  private directionHint(from: { x: number; y: number }, to: { x: number; y: number }, label: string): string {
    return `${label} ${this.directionArrow(from, to)} ${this.distLabel(from, to)}`;
  }

  private directionArrow(from: { x: number; y: number }, to: { x: number; y: number }): string {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const arrows = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];
    const sector = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
    return arrows[(sector + 8) % 8];
  }

  private showMapBriefing(): void {
    if (this.mapBriefingShown) return;
    this.mapBriefingShown = true;
    this.hud.addTicker(`${this.map.name}: ${this.map.tagline}`, '#f0c040');
    setTimeout(() => {
      for (const line of this.map.briefing) this.hud.addTicker(line, '#d8cbbd');
    }, 900);
  }

  private showRunIntro(): void {
    if (this.runIntroShown) return;
    this.runIntroShown = true;
    const plan = operationPlanForMap(this.map.id);
    this.hud.showBanner('작전 개시', `${this.map.name}: ${this.map.briefing[0]}`, '#f0c040', 3600);
    window.setTimeout(() => {
      if (!this.running) return;
      this.hud.addTicker(plan.opener, '#7ab0e0');
      this.hud.addTicker(plan.bookRole, '#d8cbbd');
      window.setTimeout(() => {
        if (!this.running) return;
        this.hud.addTicker(plan.globeRole, '#f0c040');
      }, 1600);
    }, 1700);
  }

  private openingCountdownLine(): string {
    const label = this.countdownLabel();
    if (!label) return '작전 데이터 수신 중';
    return label === '시작!' ? '작전 시작!' : `${label}초 후 작전 시작`;
  }

  private installFocusWarning(): void {
    window.addEventListener('focus', this.onWindowFocus);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.setFocused(document.visibilityState !== 'hidden' && document.hasFocus());
  }

  private setFocused(on: boolean): void {
    if (this.focused === on) return;
    this.focused = on;
    this.hud.setFocusWarning(!on);
    if (!on) {
      this.hud.setStatus('창 포커스가 없어 입력이 멈췄습니다. 게임 화면을 클릭하세요.');
    } else {
      this.hud.setStatus(this.mic.kind === 'fake' ? this.helpTextFake() : this.helpTextReal());
    }
  }

  // Creaky floorboards: crossing fast squeaks, a noise event everyone (and SHE) hears.
  private updateCreaks(dtSec: number): void {
    this.creakCooldown -= dtSec;
    if (this.creakCooldown > 0) return;
    const pos = this.player.pos;
    const speed = this.player.speedPxs;
    if (speed < this.cfg.creak.minSpeed) return;
    for (const z of creakZones) {
      if (pointInRect({ x: pos.x, y: pos.y }, z)) {
        this.creakCooldown = this.cfg.creak.cooldownSec;
        const loud = Math.min(0.7, this.cfg.creak.loudness + (speed / 600) * 0.2);
        this.sfx.creak();
        this.net.sendNoise(pos.x, pos.y, loud, 'creak');
        break;
      }
    }
  }

  // Vases: bump one at speed -> tell the server (it breaks once, loudly, for everyone).
  private updateVases(broken: boolean[]): void {
    const pos = this.player.pos;
    if (this.player.speedPxs < this.cfg.vase.breakSpeed) return;
    vaseSpawns.forEach((vs, i) => {
      if (broken[i]) return;
      if (Math.hypot(vs.x - pos.x, vs.y - pos.y) <= this.cfg.world.playerRadius + 16) {
        this.net.sendVase(i);
      }
    });
  }

  // E = throw the held book toward my facing direction (aimable decoy noise).
  private updateThrow(): void {
    const down = this.input.isDown('KeyE');
    if (down && !this.throwWasDown && this.player.carrying === 'book') {
      const f = this.player.facing;
      const tx = this.player.pos.x + f.dx * this.cfg.throwBook.range;
      const ty = this.player.pos.y + f.dy * this.cfg.throwBook.range;
      this.net.sendThrowBook(tx, ty);
    }
    this.throwWasDown = down;
  }

  // Proximity heartbeat + heel clicks: danger you can hear coming (headphones required anyway).
  private updateTensionAudio(
    lib: { x: number; y: number; mode: string; chaseTargetId: string | null } | null,
    dtSec: number,
    nowMs: number,
  ): void {
    if (!lib) {
      this.libPrev = null;
      return;
    }
    const d = Math.hypot(lib.x - this.player.pos.x, lib.y - this.player.pos.y);
    let intensity = Math.max(0, 1 - d / 700);
    if (lib.mode === 'CHASE' && lib.chaseTargetId === this.net.selfId) intensity = Math.max(intensity, 0.85);
    if (intensity > 0.08 && nowMs >= this.heartbeatNextMs) {
      this.sfx.heartbeat(intensity);
      this.heartbeatNextMs = nowMs + (1100 - intensity * 650);
    }
    // heel click every ~55px of her travel, volume by proximity
    if (this.libPrev) {
      this.heelAcc += Math.hypot(lib.x - this.libPrev.x, lib.y - this.libPrev.y);
      if (this.heelAcc > 55) {
        this.heelAcc = 0;
        const vol = Math.max(0, 1 - d / 900) * 0.35;
        if (vol > 0.02) this.sfx.heel(vol);
      }
    }
    this.libPrev = { x: lib.x, y: lib.y };
  }

  private updateCountdown(dtSec: number): void {
    if (this.countdownT === null) return;
    this.countdownT += dtSec;
    const label = this.countdownLabel();
    if (label !== null && label !== this.lastCountLabel) {
      this.lastCountLabel = label;
      this.sfx.tick(label === '시작!');
    }
    if (this.countdownT > 3.4) this.countdownT = null;
  }

  private countdownLabel(): string | null {
    if (this.countdownT === null) return null;
    if (this.countdownT < 0.8) return '3';
    if (this.countdownT < 1.6) return '2';
    if (this.countdownT < 2.4) return '1';
    if (this.countdownT < 3.4) return '시작!';
    return null;
  }

  private stepArrest(dtSec: number): void {
    const a = this.arrestAnim!;
    a.t += dtSec;
    if (a.phase === 'freeze') {
      if (a.t >= 0.5) {
        a.phase = 'fly';
        a.t = 0;
      }
    } else if (a.phase === 'fly') {
      // scripted arc out the "window" (nearest vertical map edge); ignores walls on purpose
      const dur = 0.9;
      const k = Math.min(1, a.t / dur);
      const dirX = a.fromX < 1200 ? -1 : 1;
      const targetX = a.fromX + dirX * 900;
      const arcY = a.fromY - 350 * Math.sin(k * Math.PI); // up-and-over arc
      this.player.teleport(a.fromX + (targetX - a.fromX) * k, arcY);
      if (k >= 1) {
        a.phase = 'walkback';
        a.t = 0;
        this.player.teleport(entrance.x, entrance.y);
        this.player.frozen = false;
        this.net.sendRespawned();
        this.hud.setStatus('반납 처리되었습니다. 입구에서 조용히 복귀 중입니다. (5초 체포 면제)');
      }
    } else if (a.phase === 'walkback' && a.t > 4) {
      this.arrestAnim = null;
    }
  }

  private applyAudioVolume(volume: number, persist: boolean): void {
    this.audioVolume = Math.max(0, Math.min(1, volume));
    this.sfx.setVolume(this.audioVolume);
    this.music.setVolume(this.audioVolume);
    if (persist) localStorage.setItem(AUDIO_VOLUME_KEY, String(this.audioVolume));
  }

  stop(): void {
    this.running = false;
    if (this.frameId !== null) {
      cancelAnimationFrame(this.frameId);
      this.frameId = null;
    }
    this.music.dispose();
    this.sfx.dispose();
    this.endScreen.hide();
    this.renderer.dispose();
    this.panel.dispose();
    this.input.dispose();
    this.hud.dispose();
    this.sessionMenuEl.remove();
    window.removeEventListener('focus', this.onWindowFocus);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('keydown', this.onHelpKey);
    window.removeEventListener('keydown', this.onMenuKey);
    window.removeEventListener('keydown', this.onClipMarkKey);
  }
}
