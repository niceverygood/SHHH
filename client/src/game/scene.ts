// Networked game scene: local voice-propelled player + interpolated remotes + noise ring rendering.
import { bandOf } from '../../../shared/logic/volume';
import type { GameConfig } from '../../../shared/config';
import { entrance } from '../../../shared/map';
import type { MicSource } from '../audio/mic';
import type { NetClient } from '../net/client';
import { World } from './world';
import { LocalPlayer } from './player';
import { Renderer, type RenderState, type PlayerView, type PulseView } from './render';
import { Input } from './input';
import { Hud } from '../ui/hud';
import { EndScreen } from '../ui/endscreen';
import { LatencyMeter } from '../debug/latency';
import { DebugPanel } from '../debug/panel';
import { Sfx } from '../audio/sfx';
import { Parrot } from '../audio/parrot';
import { Dominoes } from './dominoes';
import { parrotPerch } from '../../../shared/map';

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
  private parrotRemain: number | null = null;
  private prevLibMode: 'PATROL' | 'INVESTIGATE' | null = null;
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
    this.input = new Input();
    this.hud = new Hud(root);
    this.hud.setStatus(
      mic.kind === 'fake'
        ? 'FAKEMIC: J=말 K=고함 · WASD 이동 · Space 앵커 · ` 튜닝패널'
        : 'WASD 방향 + 목소리 = 이동 · Space 앵커 · ` 튜닝패널',
    );

    this.sfx = new Sfx(mic.getStreamNode()?.ctx);
    this.dominoes = new Dominoes(
      this.world,
      this.player.body,
      (rowId, index, dir) => this.net.sendDomino(rowId, index, dir),
      (x, y, loudness) => this.net.sendNoise(x, y, loudness, 'domino'),
    );
    this.net.handlers.onDomino = (rowId, index, dir, by) => {
      if (by !== this.net.selfId) this.dominoes.applyRemoteTrigger(rowId, index, dir);
    };
    this.parrot = new Parrot(mic.getStreamNode(), this.sfx, this.cfg.parrot.bufferSec);

    this.net.handlers.onNoise = (x, y, loudness, kind, by) => {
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
    };
    this.net.handlers.onEnded = (summary) => {
      this.endScreen.onSurveySubmit = async (clipMoment, fun) => {
        const response = await fetch('/api/survey', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: summary.sessionId, playerId: this.net.selfId, clipMoment, fun }),
        });
        if (!response.ok) throw new Error(`Survey save failed: HTTP ${response.status}`);
      };
      this.endScreen.show(this.root, summary, this.net.isHost, () => this.net.start());
    };
    this.net.handlers.onStarted = () => {
      // restart: fresh run
      this.endScreen.hide();
      this.pulses = [];
      this.arrestAnim = null;
      this.parrotRemain = null;
      this.prevLibMode = null;
      this.player.frozen = false;
      this.player.carrying = null;
      this.player.teleport(this.spawnPos().x, this.spawnPos().y);
      this.renderer.reset();
      this.dominoes.reset();
      this.parrot.reset();
      this.hud.showToast('새 원정 시작 · 조용히 움직이세요', 2800);
    };
    this.net.handlers.onArrest = (playerId) => {
      if (playerId !== this.net.selfId) return;
      // arrest sequence: 0.5s freeze + stamp -> thrown out the window -> respawn at entrance
      this.arrestAnim = { t: 0, phase: 'freeze', fromX: this.player.pos.x, fromY: this.player.pos.y };
      this.player.frozen = true;
      this.onArrestSfx?.();
    };
  }

  private spawnPos() {
    // stagger spawns near the entrance so players don't overlap
    const idx = Math.max(0, this.net.players.findIndex((p) => p.id === this.net.selfId));
    return { x: entrance.x + (idx % 4) * 44, y: entrance.y };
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

  private update(dtMs: number, nowMs: number): void {
    const dtSec = dtMs / 1000;
    const v = this.mic.update(dtMs, this.cfg);

    if (this.arrestAnim) this.stepArrest(dtSec);

    this.world.step(dtMs, () => {
      this.player.update(1 / 60, { ...this.input.dir, anchor: this.input.anchor }, v, this.cfg);
    });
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

    // age discrete pulses (renderer spawns a ring when it sees age===0)
    for (const p of this.pulses) p.age += dtSec;
    this.pulses = this.pulses.filter((p) => p.age < p.life);

    const interp = this.net.sample(this.cfg.net.interpBufferMs);
    const snap = interp.snap;

    // juice: librarian's synthesized "쉿—!" the moment she starts investigating
    if (interp.lib && this.prevLibMode === 'PATROL' && interp.lib.mode === 'INVESTIGATE') {
      this.sfx.shush();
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
      () => this.hud.setStatus('🦜 앵무새가 당신의 말을 기억했다…'),
    );

    const selfSnap = snap?.players.find((p) => p.id === this.net.selfId);
    this.player.carrying = selfSnap?.carrying ?? null;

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
      });
    }

    const state: RenderState = {
      players,
      librarian: interp.lib,
      books: snap?.books.map((b) => ({ x: b.x, y: b.y, state: b.state })) ?? [],
      globe: snap?.globe
        ? {
            x: snap.globe.x,
            y: snap.globe.y,
            held: snap.globe.state === 'held',
            banked: snap.globe.state === 'banked',
            holdProgress: snap.globe.holdProgress,
            inLiftZoneCount: snap.globe.inZone,
          }
        : null,
      pulses: this.pulses,
      dominoes: this.dominoes.views(),
      stampT:
        this.arrestAnim?.phase === 'freeze'
          ? Math.min(0.5, (this.arrestAnim.t / 0.5) * 0.5)
          : this.arrestAnim?.phase === 'fly'
            ? 0.5 + Math.min(0.5, (this.arrestAnim.t / 0.9) * 0.5)
            : null,
      parrotArmedRemainSec: this.parrotRemain,
    };
    this.renderer.draw(state, this.cfg, dtSec);
    this.hud.update(v, bandOf(v, this.cfg.band), this.cfg);
    this.hud.setTimer(snap?.remainSec ?? null, snap?.score ?? 0);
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
  }
}
