// Networked game scene: local voice-propelled player + interpolated remotes + noise ring rendering.
import { bandOf } from '../../../shared/logic/volume';
import type { GameConfig } from '../../../shared/config';
import { entrance } from '../../../shared/map';
import type { MicSource } from '../audio/mic';
import type { NetClient } from '../net/client';
import { World } from './world';
import { LocalPlayer } from './player';
import { Renderer, type RenderState, type PlayerView, type PulseView, type HearingSignalView } from './render';
import { Input } from './input';
import { Hud } from '../ui/hud';
import { EndScreen } from '../ui/endscreen';
import { LatencyMeter } from '../debug/latency';
import { DebugPanel } from '../debug/panel';
import { Sfx } from '../audio/sfx';
import { Parrot } from '../audio/parrot';
import { Dominoes } from './dominoes';
import { parrotPerch } from '../../../shared/map';
import { readGameSettings, subscribeGameSettings } from '../ui/settings';
import { SeekerHearing } from '../audio/seeker-hearing';
import { carrySpeedFactorForMode } from '../../../shared/logic/lift';
import { shiftBalanceProfile, shiftPartyGuidance } from '../../../shared/logic/shift-balance';

export class GameScene {
  world: World;
  player: LocalPlayer;
  renderer: Renderer;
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
  dominoes: Dominoes;
  parrot: Parrot;
  seekerHearing: SeekerHearing;
  private parrotRemain: number | null = null;
  private prevLibMode: 'PATROL' | 'INVESTIGATE' | null = null;
  private prevScore = 0;
  private prevCarrying: 'book' | 'globe' | null = null;
  private prevGlobeState: 'idle' | 'held' | 'banked' | null = null;
  private prevSeekerId: string | null = null;
  private tagFreezeRemainSec = 0;
  private tagStampAnim: { t: number; duration: number } | null = null;
  private tagImmunityHints = new Map<string, number>();
  private lastEndMode: 'coop' | 'shift' | null = null;
  private calibrationPaused = false;
  private hearingSignals: HearingSignalView[] = [];
  private unsubscribeSettings: (() => void) | null = null;
  private runEnded = false;
  onFrameHooks: Array<(dtSec: number, nowMs: number) => void> = [];

  constructor(
    private root: HTMLElement,
    public mic: MicSource,
    public net: NetClient,
    private canvas: HTMLCanvasElement,
  ) {
    this.cfg = net.config!;
    this.world = new World();
    this.player = new LocalPlayer(this.cfg, this.spawnPos());
    this.world.add(this.player.body);
    this.renderer = new Renderer(canvas);
    const presentation = readGameSettings();
    this.renderer.setMotionSettings({
      reducedMotion: presentation.reducedMotion,
      screenShake: presentation.screenShake,
    });
    this.unsubscribeSettings = subscribeGameSettings((settings) => {
      this.renderer.setMotionSettings({
        reducedMotion: settings.reducedMotion,
        screenShake: settings.screenShake,
      });
    });
    this.input = new Input();
    this.hud = new Hud(root);
    this.hud.setStatus(
      mic.kind === 'fake'
        ? 'FAKEMIC: J=말 K=고함 · WASD 이동 · Space 앵커 · ` 튜닝패널'
        : 'WASD 방향 + 목소리 = 이동 · Space 앵커 · ` 튜닝패널',
    );

    this.sfx = new Sfx(mic.getStreamNode()?.ctx);
    this.seekerHearing = new SeekerHearing(this.sfx);
    this.dominoes = new Dominoes(
      this.world,
      this.player.body,
      (rowId, index, dir) => this.net.sendDomino(rowId, index, dir),
      (x, y, loudness) => this.net.sendNoise(x, y, loudness, 'domino'),
    );
    this.net.handlers.onDomino = (rowId, index, dir, by) => {
      if (!this.runEnded && by !== this.net.selfId) this.dominoes.applyRemoteTrigger(rowId, index, dir);
    };
    this.parrot = new Parrot(mic.getStreamNode(), this.sfx, this.cfg.parrot.bufferSec);

    this.net.handlers.onNoise = (x, y, loudness, kind, by) => {
      if (this.runEnded) return;
      this.pulses.push({ x, y, loudness, kind, age: 0, life: 1.2, spawned: false });
      if (kind === 'squawk' && by !== this.net.selfId) this.sfx.squawk(); // visual SQUAWK + sound for others
    };
    this.onArrestSfx = () => this.sfx.thump();
    this.panel = new DebugPanel(root, () => this.cfg, () => this.net.isHost, mic.kind === 'real');
    this.panel.onChange = (cfg) => {
      if (this.net.isHost) this.net.sendConfig(cfg); // server applies + rebroadcasts to everyone
    };
    this.panel.onBotsShout = (on) => this.net.botsShout(on);
    this.panel.onAddBot = () => this.net.addBot();

    this.net.handlers.onConfig = (config) => {
      this.cfg = config;
      this.player.setRadius(config.world.playerRadius);
      this.parrot.setBufferSec(config.parrot.bufferSec);
      this.panel.refresh();
      if (this.runEnded) this.endScreen.setLiftPlayers(config.lift.players);
    };
    this.net.handlers.onEnded = (summary) => {
      this.runEnded = true;
      this.parrotRemain = null;
      this.parrot.reset();
      this.seekerHearing.reset();
      this.hearingSignals = [];
      this.player.frozen = true;
      this.lastEndMode = summary.mode;
      this.endScreen.onSurveySubmit = async (clipMoment, fun) => {
        const response = await fetch('/api/survey', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: summary.sessionId, playerId: this.net.selfId, clipMoment, fun }),
        });
        if (!response.ok) throw new Error(`Survey save failed: HTTP ${response.status}`);
      };
      this.endScreen.show(
        this.root,
        summary,
        this.net.isHost,
        () => this.net.start(),
        (mode) => this.net.setMode(mode),
        summary.runPlayerCount || Object.keys(summary.playerNames).length,
        this.net.players.filter((player) => !player.bot).length,
        this.cfg.lift.players,
      );
    };
    this.net.handlers.onLobby = (players, _hostId, mode) => {
      if (!this.runEnded) return;
      this.lastEndMode = mode;
      this.endScreen.setHost(this.net.isHost);
      this.endScreen.setPlayerCount(
        players.length,
        players.filter((player) => !player.bot).length,
      );
      this.endScreen.setNextMode(mode);
      this.endScreen.showStatus('');
    };
    this.net.handlers.onError = (message) => {
      this.hud.showToast(message, 3600);
      if (this.runEnded) {
        this.endScreen.setNextMode(this.net.mode);
        this.endScreen.showStatus(message);
      }
    };
    this.net.handlers.onStarted = () => {
      // restart: fresh run
      this.runEnded = false;
      this.endScreen.hide();
      this.pulses = [];
      this.arrestAnim = null;
      this.parrotRemain = null;
      this.prevLibMode = null;
      this.prevScore = 0;
      this.prevCarrying = null;
      this.prevGlobeState = 'idle';
      this.prevSeekerId = null;
      this.tagFreezeRemainSec = 0;
      this.tagStampAnim = null;
      this.tagImmunityHints.clear();
      this.seekerHearing.reset();
      this.hearingSignals = [];
      this.lastEndMode = null;
      this.player.frozen = false;
      this.player.carrying = null;
      this.player.teleport(this.spawnPos().x, this.spawnPos().y);
      this.renderer.reset();
      this.dominoes.reset();
      this.parrot.reset();
      const shift = this.net.mode === 'shift';
      const runPlayerCount = this.net.runPlayerCount || this.net.players.length;
      const shiftBalance = shiftBalanceProfile(this.cfg, runPlayerCount);
      const shiftParty = shiftPartyGuidance(
        runPlayerCount,
        this.net.players.filter((player) => player.bot).length,
        this.cfg.lift.players,
      );
      const partyLabel = shiftParty.recommended
        ? '4인 베스트'
        : shiftParty.botPlayers > 0
          ? '테스트 봇 포함'
          : '4인 베스트 권장';
      const shiftStartCopy = runPlayerCount === 2
        ? `${shiftBalance.timerSec}초 태그 릴레이 · 책 중심 · ${partyLabel}`
        : `${shiftBalance.timerSec}초 · 운반 ${shiftParty.carrierCount} + 미끼 ${shiftParty.baitCount} · ${partyLabel}`;
      this.hud.showToast(
        shift ? `사서 교대 근무 시작 · ${shiftStartCopy}` : '새 원정 시작 · 조용히 움직이세요',
        2800,
      );
      this.renderer.announce(
        shift ? '사서 교대 근무' : '도서관 개장',
        shift ? shiftStartCopy : '목소리가 곧 엔진입니다',
        shift ? '#ff7180' : '#75e0bd',
        2.2,
      );
    };
    this.net.handlers.onArrest = (playerId) => {
      if (this.runEnded || playerId !== this.net.selfId) return;
      // arrest sequence: 0.5s freeze + stamp -> thrown out the window -> respawn at entrance
      this.arrestAnim = { t: 0, phase: 'freeze', fromX: this.player.pos.x, fromY: this.player.pos.y };
      this.player.frozen = true;
      this.renderer.shake(18, 0.46);
      this.renderer.burst(this.player.pos.x, this.player.pos.y, '#ff5966', 26, 190);
      this.onArrestSfx?.();
    };
    this.net.handlers.onTag = (fromId, toId, x, y, at, freezeUntil) => {
      if (this.runEnded) return;
      const fromName = this.playerName(fromId);
      const toName = this.playerName(toId);
      const shiftBalance = shiftBalanceProfile(this.cfg, this.net.runPlayerCount || this.net.players.length);
      this.prevSeekerId = toId;
      this.tagImmunityHints.set(fromId, shiftBalance.formerGraceSec);
      for (const player of this.net.players) {
        if (player.id !== fromId && player.id !== toId) {
          this.tagImmunityHints.set(
            player.id,
            Math.max(this.tagImmunityHints.get(player.id) ?? 0, this.cfg.shift.bystanderGraceSec),
          );
        }
      }
      this.tagFreezeRemainSec = Math.max(this.tagFreezeRemainSec, Math.max(0, freezeUntil - at) / 1000);
      this.player.frozen = true;
      this.sfx.tagTransfer();
      this.renderer.shake(16, Math.min(0.5, this.cfg.shift.transferFreezeSec));
      this.renderer.burst(x, y, '#ff4c63', 30, 190);
      this.renderer.announce(
        `${toName} 님이 새 반납 당번!`,
        `${fromName} → ${toName} · 역할 교대`,
        '#ff7180',
        2.15,
      );
      this.hud.showToast(`${fromName} 님이 ${toName} 님에게 반납 당번을 넘겼습니다`, 3200);
      if (fromId === this.net.selfId) {
        // The server moves the former seeker to the entrance at the same instant. Mirroring it
        // locally prevents one client-authoritative frame from snapping the authoritative reset back.
        this.player.carrying = null;
        this.player.teleport(entrance.x, entrance.y);
      }
      if (toId === this.net.selfId) {
        this.player.carrying = null;
        const duration = Math.max(0.1, (freezeUntil - at) / 1000 || this.cfg.shift.transferFreezeSec);
        this.tagStampAnim = { t: 0, duration };
      }
    };
    this.renderer.announce(
      this.net.mode === 'shift' ? '사서 교대 근무' : '도서관 개장',
      this.net.mode === 'shift' ? '잡히면 그 즉시 내가 반납 당번!' : '목소리가 곧 엔진입니다',
      this.net.mode === 'shift' ? '#ff7180' : '#75e0bd',
      2.2,
    );
  }

  private spawnPos() {
    // stagger spawns near the entrance so players don't overlap
    const idx = Math.max(0, this.net.players.findIndex((p) => p.id === this.net.selfId));
    return { x: entrance.x + (idx % 4) * 44, y: entrance.y };
  }

  private playerName(id: string | null): string {
    if (!id) return '???';
    return this.net.players.find((player) => player.id === id)?.name ?? (id === this.net.selfId ? '나' : '???');
  }

  start(): void {
    let last = performance.now();
    const frame = () => {
      if (!this.running) return;
      const now = performance.now();
      const dtMs = Math.min(100, now - last);
      last = now;
      this.update(dtMs, now);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  setCalibrationPaused(paused: boolean): void {
    this.calibrationPaused = paused;
    if (paused) {
      this.player.frozen = true;
      this.hud.showToast('마이크를 다시 맞추는 동안 이동과 소음 전송을 잠시 멈춥니다', 3200);
    } else {
      this.hud.showToast('새 마이크 감도를 적용했습니다 · 작은 허밍부터 시험해보세요', 3200);
    }
  }

  private update(dtMs: number, nowMs: number): void {
    const dtSec = dtMs / 1000;
    // calibrationScreen owns mic.update while this flag is set. The game loop stays authoritative
    // for physics/networking but sends V=0, avoiding movement and librarian aggro during setup.
    const v = this.runEnded || this.calibrationPaused ? 0 : this.mic.update(dtMs, this.cfg);
    const interp = this.net.sample(this.cfg.net.interpBufferMs);
    const snap = interp.snap;
    const mode = this.net.mode;
    const seekerId = this.net.seekerId;
    const selfIsSeeker = mode === 'shift' && seekerId === this.net.selfId;
    const runPlayerCount = this.net.runPlayerCount || this.net.players.length;
    const shiftBalance = shiftBalanceProfile(this.cfg, runPlayerCount);

    this.tagFreezeRemainSec = Math.max(0, this.tagFreezeRemainSec - dtSec);
    for (const [id, remain] of this.tagImmunityHints) {
      const next = remain - dtSec;
      if (next <= 0) this.tagImmunityHints.delete(id);
      else this.tagImmunityHints.set(id, next);
    }
    const authoritativeFreezeRemain = snap ? Math.max(0, (snap.transferFreezeUntil - snap.at) / 1000) : 0;
    const transferFrozen = mode === 'shift' && Math.max(this.tagFreezeRemainSec, authoritativeFreezeRemain) > 0;
    if (this.tagStampAnim) {
      this.tagStampAnim.t += dtSec;
      if (this.tagStampAnim.t >= this.tagStampAnim.duration) this.tagStampAnim = null;
    }

    if (!this.runEnded && !this.arrestAnim) this.player.frozen = this.calibrationPaused || transferFrozen;

    if (!this.runEnded) {
      if (this.arrestAnim) this.stepArrest(dtSec);

      let dashed = false;
      this.world.step(dtMs, () => {
        dashed = this.player.update(
          1 / 60,
          { ...this.input.dir, anchor: this.input.anchor },
          v,
          this.cfg,
          selfIsSeeker ? shiftBalance.seekerSpeedFactor : 1,
          carrySpeedFactorForMode(this.cfg, mode, runPlayerCount),
        ) || dashed;
      });
      if (dashed) {
        this.sfx.dash();
        this.renderer.shake(4, 0.14);
        this.renderer.burst(this.player.pos.x, this.player.pos.y, '#ff786f', 7, 85);
      }
      this.latency.onFrame(this.mic.lastSpikeAtMs, this.player.speedPxs);

      // V + position sync at sendHz — the ONLY voice data that leaves this machine is the scalar v.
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
    }

    // age discrete pulses (renderer spawns a ring when it sees age===0)
    for (const p of this.pulses) p.age += dtSec;
    this.pulses = this.pulses.filter((p) => p.age < p.life);
    for (const signal of this.hearingSignals) signal.age += dtSec;
    this.hearingSignals = this.hearingSignals.filter((signal) => signal.age < signal.life);

    // juice: librarian's synthesized "쉿—!" the moment she starts investigating
    if (mode === 'coop' && interp.lib && this.prevLibMode === 'PATROL' && interp.lib.mode === 'INVESTIGATE') {
      this.sfx.shush();
      this.renderer.announce('미스 쉿이 들었다!', '조용히 흩어지세요', '#ff7b86', 1.45);
      this.renderer.shake(6, 0.2);
    }
    this.prevLibMode = mode === 'coop' ? interp.lib?.mode ?? null : null;
    this.panel.setLatencyText(this.latency.text);

    // parrot: local-only mic buffer; squawk noise event syncs to everyone at fire time
    if (!this.runEnded && !this.calibrationPaused) {
      this.parrotRemain = this.parrot.update(
        nowMs,
        this.player.pos,
        this.player.band,
        this.cfg,
        () => this.net.sendNoise(parrotPerch.x, parrotPerch.y, 1, 'squawk'),
        () => this.hud.setStatus('🦜 앵무새가 당신의 말을 기억했다…'),
      );
    }

    if (snap) {
      if (snap.mode === 'shift' && snap.seekerId !== this.prevSeekerId) {
        const previousSeekerId = this.prevSeekerId;
        const firstAssignment = previousSeekerId === null;
        this.prevSeekerId = snap.seekerId;
        if (previousSeekerId === this.net.selfId && snap.seekerId !== this.net.selfId) {
          // A disconnected seeker can lose the role while its tag event is in flight. The fresh
          // authoritative snapshot must still win over the stale local Matter body on reconnect.
          this.player.carrying = null;
          this.player.teleport(entrance.x, entrance.y);
          const selfSnap = snap.players.find((player) => player.id === this.net.selfId);
          this.tagImmunityHints.set(
            this.net.selfId,
            Math.max(0, ((selfSnap?.tagImmuneUntil ?? snap.at) - snap.at) / 1000),
          );
          this.hud.showToast('연결 중 역할이 교대되어 입구로 복귀했습니다', 2800);
        }
        if (firstAssignment && snap.seekerId) {
          const initialName = this.playerName(snap.seekerId);
          this.renderer.announce(
            snap.seekerId === this.net.selfId ? '내가 첫 반납 당번!' : `${initialName} 님이 첫 반납 당번`,
            snap.seekerId === this.net.selfId ? '헤드폰으로 방향음을 듣고 추격하세요' : '말하면 당번에게 방향음이 들립니다',
            '#ff7180',
            2,
          );
        }
      } else if (snap.mode === 'coop') {
        this.prevSeekerId = null;
      }
      const selfSnap = snap.players.find((p) => p.id === this.net.selfId);
      if (selfSnap) this.player.carrying = selfSnap.carrying;
      if (this.player.carrying !== this.prevCarrying) {
        if (this.player.carrying === 'book') {
          this.sfx.bookPickup();
          this.renderer.announce('책 확보!', '반납 트럭까지 가져가세요', '#ffd86a', 1.6);
          this.renderer.burst(this.player.pos.x, this.player.pos.y, '#ffd86a', 10, 90);
        } else if (this.player.carrying === 'globe') {
          this.sfx.globeLift();
          this.renderer.announce('영차 성공!', '운반자만 말 이상을 유지하세요', '#ffe073', 2);
          this.renderer.shake(7, 0.22);
          this.renderer.burst(this.player.pos.x, this.player.pos.y, '#ffe073', 22, 140);
        }
        this.prevCarrying = this.player.carrying;
      }

      const score = snap.score;
      if (score > this.prevScore) {
        const gained = score - this.prevScore;
        this.sfx.scoreBank();
        this.renderer.announce(`+${gained}점`, gained >= this.cfg.run.globeScore ? '황금 지구본 반출!' : '책 반납 완료', '#70e5a7', 2);
        this.renderer.burst(this.player.pos.x, this.player.pos.y, '#70e5a7', gained >= this.cfg.run.globeScore ? 32 : 16, 150);
      }
      this.prevScore = score;

      const globeState = snap.globe?.state ?? null;
      if (this.prevGlobeState === 'held' && globeState === 'idle') {
        this.sfx.globeDrop();
        this.renderer.announce('지구본 추락!', '도서관 전체가 들었습니다', '#ff6974', 2.1);
        this.renderer.shake(15, 0.38);
      }
      this.prevGlobeState = globeState;
    }

    const players: PlayerView[] = [];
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
      role: selfIsSeeker ? 'seeker' : 'runner',
      tagImmuneRemainSec: snap
        ? Math.max(
            this.tagImmunityHints.get(this.net.selfId) ?? 0,
            ((snap.players.find((p) => p.id === this.net.selfId)?.tagImmuneUntil ?? 0) - snap.at) / 1000,
          )
        : this.tagImmunityHints.get(this.net.selfId) ?? 0,
    });
    for (const [id, ps] of interp.players) {
      if (id === this.net.selfId) continue;
      const info = this.net.players.find((p) => p.id === id);
      players.push({
        id,
        name: info?.name ?? '???',
        x: ps.x,
        y: ps.y,
        vx: ps.vx,
        vy: ps.vy,
        v: ps.v,
        band: bandOf(ps.v, this.cfg.band),
        carrying: ps.carrying,
        self: false,
        bot: info?.bot,
        role: mode === 'shift' && id === seekerId ? 'seeker' : 'runner',
        tagImmuneRemainSec: snap
          ? Math.max(this.tagImmunityHints.get(id) ?? 0, (ps.tagImmuneUntil - snap.at) / 1000)
          : this.tagImmunityHints.get(id) ?? 0,
      });
    }

    const hearingEnabled =
      !this.runEnded &&
      !this.calibrationPaused &&
      selfIsSeeker &&
      !transferFrozen &&
      this.net.connectionState === 'connected' &&
      this.net.hasFreshSnapshot;
    if (!hearingEnabled) this.hearingSignals = [];
    const hearingCue = this.seekerHearing.update(
      hearingEnabled,
      nowMs,
      { x: this.player.pos.x, y: this.player.pos.y },
      players
        .filter((player) => !player.self && player.role === 'runner')
        .map((player) => ({ id: player.id, x: player.x, y: player.y, v: player.v })),
      this.cfg,
      shiftBalance.hearingMinEffective,
      shiftBalance.hearingCadenceScale,
    );
    if (hearingCue) {
      // Replace rather than stack: one broad direction-only cue stays readable on a stream and
      // never reveals the runner's name, distance, or exact world coordinate.
      this.hearingSignals = [{
        dx: hearingCue.dx,
        dy: hearingCue.dy,
        intensity: hearingCue.intensity,
        age: 0,
        life: this.cfg.shift.hearingVisualSec,
      }];
    }

    const state: RenderState = {
      mode,
      seekerId,
      players,
      librarian: mode === 'shift' ? null : interp.lib,
      books: snap?.books.map((b) => ({ x: b.x, y: b.y, state: b.state })) ?? [],
      globe: snap?.globe
        ? {
            x: snap.globe.x,
            y: snap.globe.y,
            held: snap.globe.state === 'held',
            banked: snap.globe.state === 'banked',
            holdProgress: snap.globe.holdProgress,
            inLiftZoneCount: snap.globe.inZone,
            requiredPlayers: snap.globe.requiredPlayers,
          }
        : null,
      pulses: this.pulses,
      hearingSignals: this.hearingSignals,
      dominoes: this.dominoes.views(),
      stampT:
        this.arrestAnim?.phase === 'freeze'
          ? Math.min(0.5, (this.arrestAnim.t / 0.5) * 0.5)
          : this.arrestAnim?.phase === 'fly'
            ? 0.5 + Math.min(0.5, (this.arrestAnim.t / 0.9) * 0.5)
            : this.tagStampAnim
              ? Math.min(1, this.tagStampAnim.t / this.tagStampAnim.duration)
              : null,
      stampKind: this.arrestAnim ? 'arrest' : 'seeker',
      parrotArmedRemainSec: this.parrotRemain,
    };
    this.renderer.draw(state, this.cfg, dtSec);
    this.hud.update(v, bandOf(v, this.cfg.band), this.cfg);
    this.hud.setTimer(snap?.remainSec ?? null, snap?.score ?? 0);
    this.hud.setRole(
      mode,
      selfIsSeeker,
      this.playerName(seekerId),
      players.find((player) => player.self)?.tagImmuneRemainSec ?? 0,
    );
    if (this.runEnded && this.net.mode !== this.lastEndMode) {
      this.lastEndMode = this.net.mode;
      this.endScreen.setNextMode(this.net.mode);
    }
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
      // scripted arc out the "window" (nearest vertical map edge) — ignores walls on purpose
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
        this.hud.setStatus('반납 처리되었습니다… 입구에서 굴욕의 허밍 복귀 중 (5초 체포 면제)');
      }
    } else if (a.phase === 'walkback' && a.t > 4) {
      this.arrestAnim = null;
    }
  }

  stop(): void {
    this.running = false;
    this.unsubscribeSettings?.();
    this.unsubscribeSettings = null;
    this.parrot.destroy();
    this.seekerHearing.destroy();
    this.sfx.destroy();
  }
}
