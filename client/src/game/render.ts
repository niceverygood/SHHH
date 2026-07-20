// Canvas 2D renderer: Codex sprite pack (players/librarian/loot/props/map) with full greybox
// shape fallbacks: any sprite that isn't generated/loaded yet simply renders as the old shape,
// so the art pack can keep growing without ever breaking a run.
// Also: noise rings, rage aura / chase line, creak zones, arrest stamps, screen shake,
// floating popups, countdown + finale/chase vignettes.
import {
  walls,
  shelves,
  exitZone,
  entrance,
  parrotPerch,
  creakZones,
  vaseSpawns,
  pointInRect,
  MAP_W,
  MAP_H,
} from '../../../shared/map';
import { noiseRange, effectiveLoudness } from '../../../shared/logic/noise';
import type { GameConfig } from '../../../shared/config';
import type { Band } from '../../../shared/logic/volume';
import type { LibMode } from '../../../shared/protocol';
import { Assets, dir8, PLAYER_COLORS, type Dir8, type PlayerAnim, type LibrarianAnim } from './assets';

// Fixed identity colors by join order (asset-pack palette): every attribution surface
// (rings, ticker, chase line, awards) speaks this color language.
export { PLAYER_COLORS };

export interface PlayerView {
  id: string;
  name: string;
  x: number;
  y: number;
  vx: number; // px/s, for googly eyes
  vy: number;
  v: number; // normalized volume
  band: Band;
  carrying: 'book' | 'globe' | null;
  self: boolean;
  bot?: boolean;
  arrested?: boolean;
  color: string; // identity color (join-order slot)
  hatIdx: number; // identity hat shape (join-order slot; also selects the sprite color)
  animHint?: PlayerAnim; // scene override (thrown arc / humiliating return walk)
}

export interface LibrarianView {
  x: number;
  y: number;
  mode: LibMode;
  heat: number;
  chaseTargetId: string | null;
  investigatePos: { x: number; y: number } | null;
  causeId: string | null;
}

export interface BookView {
  x: number;
  y: number;
  state: 'floor' | 'held' | 'banked';
}

export interface GlobeView {
  x: number;
  y: number;
  held: boolean;
  banked: boolean;
  holdProgress: number; // 0..1 lift charge
  inLiftZoneCount: number;
  bankProgress: number; // 0..1 truck-finish scream gauge
  fatigueThreshold: number; // current carry volume floor
}

export interface PulseView {
  x: number;
  y: number;
  loudness: number;
  age: number; // sec since event
  kind: string;
}

export interface DominoView {
  x: number;
  y: number;
  angle: number;
  w: number;
  h: number;
}

export interface RenderState {
  players: PlayerView[];
  librarian: LibrarianView | null;
  books: BookView[];
  globe: GlobeView | null;
  vases: boolean[]; // broken flags, indexed like vaseSpawns
  pulses: PulseView[];
  dominoes: DominoView[];
  stampT: number | null; // MY arrest stamp animation progress 0..1 (null = none)
  parrotArmedRemainSec: number | null; // my pending parrot playback countdown
  countdown: string | null; // "3" "2" "1" "시작!" run-start overlay
  finale: boolean; // closing-time vignette
  chasingMe: boolean; // red pulse: she's after ME
  carryWarn: boolean; // carrying the globe but my voice is dropping: "KEEP TALKING!!"
  libShushing: boolean; // brief shushing pose right after she snaps into alert
}

const BAND_COLOR: Record<Band, string> = {
  silence: '#8a8a92',
  whisper: '#5fb85f',
  talk: '#e0a03c',
  shout: '#e05050',
};

// Onomatopoeia speech bubbles: viewers can't hear the Discord call, so the screen must SHOW voice.
const BUBBLES: Record<Band, string[]> = {
  silence: [],
  whisper: ['소곤소곤', '쉿...', '작게'],
  talk: ['말말말', '종알종알', '영차'],
  shout: ['으아아!!', '꽉 잡아!', '뛰어!!', '영차!!!'],
};

interface Ring {
  x: number;
  y: number;
  r0: number;
  r1: number;
  age: number;
  life: number;
  color: string;
}

interface Popup {
  x: number;
  y: number;
  text: string;
  color: string;
  size: number;
  age: number;
  life: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  color: string;
}

interface WorldStamp {
  x: number;
  y: number;
  age: number;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private assets = new Assets();
  private rings: Ring[] = [];
  private ringTimers = new Map<string, number>();
  // pulses are aged by the scene BEFORE we ever see them, so track spawned pulse objects by identity.
  private spawnedPulses = new WeakSet<PulseView>();
  private eyeWobble = 0;
  private clock = 0;
  private shakeMag = 0;
  private popups: Popup[] = [];
  private particles: Particle[] = [];
  private stamps: WorldStamp[] = [];
  // sprite helpers: last facing per entity (so idling keeps its direction), librarian prev pos,
  // and persistent "crime scene" stamp decals where arrests happened
  private lastDirs = new Map<string, Dir8>();
  private libPrev: { x: number; y: number } | null = null;
  private stampMarks: Array<{ x: number; y: number; idx: number; age: number }> = [];
  private onResize: (() => void) | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    this.onResize = resize;
    resize();
    window.addEventListener('resize', resize);
  }

  dispose(): void {
    if (this.onResize) window.removeEventListener('resize', this.onResize);
    this.onResize = null;
  }

  // Screen shake from loud events (magnitude decays exponentially).
  addShake(mag: number): void {
    this.shakeMag = Math.min(26, this.shakeMag + mag);
  }

  // Floating world-space text (score popups, near-miss reactions...).
  addPopup(x: number, y: number, text: string, color: string, size = 20): void {
    this.popups.push({ x, y, text, color, size, age: 0, life: 1.6 });
  }

  // World-space return stamp + burst. Everyone sees every arrest, not just the victim.
  // Also leaves a rubber-stamp decal on the floor: the library accumulates a crime scene.
  addStampAt(x: number, y: number): void {
    this.stamps.push({ x, y, age: 0 });
    this.stampMarks.push({ x, y, idx: Math.floor(Math.random() * 20), age: 0 });
    if (this.stampMarks.length > 24) this.stampMarks.shift();
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const sp = 120 + Math.random() * 160;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        age: 0,
        life: 0.7 + Math.random() * 0.4,
        color: i % 3 === 0 ? '#f0c040' : '#d02030',
      });
    }
  }

  draw(state: RenderState, cfg: GameConfig, dtSec: number): void {
    const { ctx, canvas } = this;
    const self = state.players.find((p) => p.self);
    this.eyeWobble += dtSec * 6;
    this.clock += dtSec;

    // camera centered on self, clamped to map, plus decaying shake
    this.shakeMag = Math.max(0, this.shakeMag - this.shakeMag * 6 * dtSec - 2 * dtSec);
    const shX = (Math.random() * 2 - 1) * this.shakeMag;
    const shY = (Math.random() * 2 - 1) * this.shakeMag;
    const camX =
      Math.max(0, Math.min(MAP_W - canvas.width, (self?.x ?? MAP_W / 2) - canvas.width / 2)) + shX;
    const camY =
      Math.max(0, Math.min(MAP_H - canvas.height, (self?.y ?? MAP_H / 2) - canvas.height / 2)) + shY;

    ctx.fillStyle = '#101014';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(-camX, -camY);

    // floor: tiled sprite variants (camera-culled), greybox grid as fallback
    const floor0 = this.assets.floor(0);
    if (floor0) {
      const T = 128;
      const x0 = Math.max(0, Math.floor(camX / T));
      const x1 = Math.min(Math.ceil(MAP_W / T), Math.ceil((camX + canvas.width) / T));
      const y0 = Math.max(0, Math.floor(camY / T));
      const y1 = Math.min(Math.ceil(MAP_H / T), Math.ceil((camY + canvas.height) / T));
      for (let ty = y0; ty < y1; ty++) {
        for (let tx = x0; tx < x1; tx++) {
          // plain tile only: the variant tiles (rugs / zone markings) read as gameplay
          // elements when scattered randomly, so they stay out until placed deliberately
          ctx.drawImage(floor0, tx * T, ty * T, T, T);
        }
      }
    } else {
      ctx.fillStyle = '#1c1c23';
      ctx.fillRect(0, 0, MAP_W, MAP_H);
      ctx.strokeStyle = '#24242c';
      ctx.lineWidth = 1;
      for (let gx = 0; gx <= MAP_W; gx += 100) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, MAP_H);
        ctx.stroke();
      }
      for (let gy = 0; gy <= MAP_H; gy += 100) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(MAP_W, gy);
        ctx.stroke();
      }
    }

    // creaky floorboards: cracked-floor decal (fallback: warm plank texture)
    creakZones.forEach((z, zi) => {
      const decal = this.assets.decal('floor-crack', zi * 5);
      if (decal) {
        ctx.globalAlpha = 0.9;
        ctx.drawImage(decal, z.x, z.y, z.w, z.h);
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = 'rgba(140,100,55,0.20)';
        ctx.fillRect(z.x, z.y, z.w, z.h);
        ctx.strokeStyle = 'rgba(160,115,60,0.45)';
        ctx.strokeRect(z.x, z.y, z.w, z.h);
        ctx.strokeStyle = 'rgba(160,115,60,0.25)';
        for (let px = z.x + 14; px < z.x + z.w; px += 14) {
          ctx.beginPath();
          ctx.moveTo(px, z.y);
          ctx.lineTo(px, z.y + z.h);
          ctx.stroke();
        }
      }
      this.label('삐걱 주의', z.x + z.w / 2, z.y + z.h / 2 + 4, 'rgba(220,180,120,0.8)', 12);
    });

    // Persistent arrest stamp marks: the floor remembers every return stamp.
    this.stampMarks = this.stampMarks.filter((m) => (m.age += dtSec) < 40);
    for (const m of this.stampMarks) {
      const decal = this.assets.decal('rubber-stamp-mark', m.idx);
      if (!decal) continue;
      ctx.globalAlpha = Math.min(0.75, (40 - m.age) / 15);
      ctx.drawImage(decal, m.x - 22, m.y - 22, 44, 44);
      ctx.globalAlpha = 1;
    }

    // exit zone + entrance (truck / door sprites on top of the zone tint)
    ctx.fillStyle = 'rgba(80,180,90,0.18)';
    ctx.fillRect(exitZone.x, exitZone.y, exitZone.w, exitZone.h);
    ctx.strokeStyle = 'rgba(80,180,90,0.6)';
    ctx.strokeRect(exitZone.x, exitZone.y, exitZone.w, exitZone.h);
    const truck = this.assets.prop('truck-top');
    if (truck) {
      ctx.drawImage(truck, exitZone.x + exitZone.w / 2 - 130, exitZone.y + exitZone.h / 2 - 66, 260, 173);
    }
    const door = this.assets.prop('door-arch');
    if (door) ctx.drawImage(door, entrance.x - 55, entrance.y - 40, 110, 110);
    this.label('출구 · 반납 트럭', exitZone.x + exitZone.w / 2, exitZone.y + 24, '#8fd89a', 16);
    this.label('입구 (리스폰)', entrance.x, entrance.y - 40, '#7ab0e0', 16);

    // walls: tiled wall sprite pattern, flat fill as fallback
    const wallPat = this.assets.wallPattern(ctx, 0);
    ctx.fillStyle = wallPat ?? '#3a3a44';
    for (const r of walls) ctx.fillRect(r.x, r.y, r.w, r.h);
    // shelves: bookshelf sprite stretched onto the rect (rotated for vertical stacks)
    for (const r of shelves) {
      const vertical = r.h > r.w;
      const kind = r.y < 500 && r.x > 1700 ? 'bookshelf-window' : 'bookshelf-normal';
      const shelf = this.assets.prop(kind);
      if (shelf) {
        if (vertical) {
          ctx.save();
          ctx.translate(r.x + r.w / 2, r.y + r.h / 2);
          ctx.rotate(Math.PI / 2);
          ctx.drawImage(shelf, -r.h / 2, -r.w / 2, r.h, r.w);
          ctx.restore();
        } else {
          ctx.drawImage(shelf, r.x, r.y, r.w, r.h);
        }
      } else {
        ctx.fillStyle = '#4a4a58';
        ctx.fillRect(r.x, r.y, r.w, r.h);
        this.label('서가', r.x + r.w / 2, r.y + r.h / 2 + 5, '#8b8b98', 13);
      }
    }
    this.label('희귀 서고', 290, 90, '#c9b458', 15);

    // parrot perch (sprite states: idle / remembered-your-words / squawking)
    const squawking = state.pulses.some((pu) => pu.kind === 'squawk' && pu.age < 0.9);
    const parrotImg = this.assets.parrot(
      squawking ? 'squawk' : state.parrotArmedRemainSec !== null ? 'remembered' : 'idle',
    );
    if (parrotImg) {
      const S = squawking ? 64 : 52;
      ctx.drawImage(parrotImg, parrotPerch.x - S / 2, parrotPerch.y - S / 2, S, S);
    } else {
      ctx.fillStyle = '#7a4fa0';
      ctx.beginPath();
      ctx.arc(parrotPerch.x, parrotPerch.y, 14, 0, Math.PI * 2);
      ctx.fill();
    }
    this.label('앵무새', parrotPerch.x, parrotPerch.y - 34, '#b48fd8', 14);

    // vases: intact pedestal+vase, or a sad pile of shards
    vaseSpawns.forEach((v, i) => {
      const broken = state.vases[i];
      ctx.fillStyle = '#5a5a66';
      ctx.fillRect(v.x - 10, v.y + 4, 20, 8); // pedestal base
      if (!broken) {
        ctx.fillStyle = '#6fb7c9';
        ctx.beginPath();
        ctx.ellipse(v.x, v.y - 6, 9, 12, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(v.x - 4, v.y - 22, 8, 7); // neck
        this.label('화분', v.x, v.y - 30, '#9fd3e0', 12);
      } else {
        ctx.fillStyle = '#4f7f8c';
        for (const [dx, dy] of [
          [-12, 8],
          [-3, 12],
          [7, 9],
          [13, 13],
        ] as const) {
          ctx.beginPath();
          ctx.moveTo(v.x + dx, v.y + dy);
          ctx.lineTo(v.x + dx + 7, v.y + dy);
          ctx.lineTo(v.x + dx + 3, v.y + dy - 7);
          ctx.closePath();
          ctx.fill();
        }
      }
    });

    // dominoes (client-local physics visuals)
    ctx.fillStyle = '#8a6f42';
    for (const d of state.dominoes) {
      ctx.save();
      ctx.translate(d.x, d.y);
      ctx.rotate(d.angle);
      ctx.fillRect(-d.w / 2, -d.h / 2, d.w, d.h);
      ctx.restore();
    }

    // books (6 sprite variants keyed by index)
    state.books.forEach((b, bi) => {
      if (b.state !== 'floor') return;
      const im = this.assets.book(bi, 'idle');
      if (im) {
        ctx.drawImage(im, b.x - 20, b.y - 20, 40, 40);
      } else {
        ctx.fillStyle = '#d8c05a';
        ctx.fillRect(b.x - 12, b.y - 9, 24, 18);
      }
      this.label('책', b.x, b.y - 22, '#d8c05a', 13);
    });

    // globe
    if (state.globe && !state.globe.banked) {
      const g = state.globe;
      const globeImg = this.assets.globe(g.held ? 'carried' : g.inLiftZoneCount > 0 ? 'lift-ready' : 'idle');
      if (globeImg) {
        const S = 78;
        const bob = g.held ? Math.sin(this.clock * 8) * 3 : 0;
        ctx.drawImage(globeImg, g.x - S / 2, g.y - S / 2 - 6 + bob, S, S);
      } else {
        ctx.fillStyle = '#d8a520';
        ctx.beginPath();
        ctx.arc(g.x, g.y, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#f5d060';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      this.label('황금 지구본 (500)', g.x, g.y - 46, '#f0c040', 14);
      if (!g.held && g.holdProgress > 0) {
        // lift charge bar
        ctx.fillStyle = '#222';
        ctx.fillRect(g.x - 40, g.y + 36, 80, 8);
        ctx.fillStyle = '#e05050';
        ctx.fillRect(g.x - 40, g.y + 36, 80 * Math.min(1, g.holdProgress), 8);
        this.label(
          `영차! 함께 소리질러 (${g.inLiftZoneCount}/${cfg.lift.players})`,
          g.x,
          g.y + 62,
          '#e08080',
          13,
        );
      }
      if (g.held && g.bankProgress > 0) {
        // Truck finish: the final scream gauge; every win is a photo-finish.
        ctx.fillStyle = '#222';
        ctx.fillRect(g.x - 50, g.y + 36, 100, 10);
        ctx.fillStyle = '#8fd89a';
        ctx.fillRect(g.x - 50, g.y + 36, 100 * Math.min(1, g.bankProgress), 10);
        const boil = Math.sin(this.clock * 14) * 2;
        this.label('다 같이 소리질러! 반납 중!', g.x, g.y + 64 + boil, '#8fd89a', 15);
      }
    }

    // continuous noise rings: every player's own voice is visibly dangerous.
    // Ring color doubles as a hit-scorer: if the librarian can HEAR this sound the ring turns
    // amber/red, so viewers see "she heard that" before the streamer does.
    for (const p of state.players) {
      const t = (this.ringTimers.get(p.id) ?? 0) - dtSec;
      if (t <= 0 && p.v > 0.03) {
        let color = BAND_COLOR[p.band];
        if (state.librarian) {
          const eff = effectiveLoudness(
            p.v,
            Math.hypot(p.x - state.librarian.x, p.y - state.librarian.y),
            cfg,
          );
          if (eff >= cfg.librarian.chaseHearThreshold) color = '#ff4040';
          else if (eff > 0.05) color = '#ff9040';
        }
        this.rings.push({
          x: p.x,
          y: p.y,
          r0: cfg.world.playerRadius,
          r1: noiseRange(p.v, cfg),
          age: 0,
          life: 0.9,
          color,
        });
        this.ringTimers.set(p.id, 0.3);
      } else {
        this.ringTimers.set(p.id, t);
      }
    }
    // discrete noise pulses: spawn one ring per pulse object
    for (const pu of state.pulses) {
      if (!this.spawnedPulses.has(pu)) {
        this.spawnedPulses.add(pu);
        this.rings.push({
          x: pu.x,
          y: pu.y,
          r0: 10,
          r1: noiseRange(pu.loudness, cfg),
          age: 0,
          life: 1.2,
          color: pu.loudness >= 0.9 ? '#ff5050' : '#e0a03c',
        });
      }
    }
    this.rings = this.rings.filter((r) => (r.age += dtSec) < r.life);
    for (const r of this.rings) {
      const k = r.age / r.life;
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = (1 - k) * 0.55;
      ctx.lineWidth = 2 + 3 * (1 - k);
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * k, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // chase line: dashed red thread from librarian to her prey, instantly readable on stream
    if (state.librarian?.mode === 'CHASE' && state.librarian.chaseTargetId) {
      const prey = state.players.find((p) => p.id === state.librarian!.chaseTargetId);
      if (prey) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255,60,60,0.55)';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([10, 8]);
        ctx.lineDashOffset = -this.clock * 60;
        ctx.beginPath();
        ctx.moveTo(state.librarian.x, state.librarian.y);
        ctx.lineTo(prey.x, prey.y);
        ctx.stroke();
        ctx.restore();
        const bounce = Math.sin(this.clock * 10) * 4;
        this.label('발각!', prey.x, prey.y - cfg.world.playerRadius - 34 + bounce, '#ff5050', 17);
      }
    }

    // players: animated sprite (state x 8-dir x 8 frames) with the full shape-capsule fallback
    for (const p of state.players) {
      const R = cfg.world.playerRadius;
      if (p.self) {
        // gentle white pulse so the streamer's own capsule is unmistakable on stream
        ctx.strokeStyle = `rgba(255,255,255,${0.25 + 0.2 * Math.sin(this.clock * 2 * Math.PI)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, R + 7, 0, Math.PI * 2);
        ctx.stroke();
      }
      const speed = Math.hypot(p.vx, p.vy);
      const anim: PlayerAnim =
        p.animHint ??
        (p.arrested
          ? 'thrown'
          : p.carrying
            ? 'carry'
            : p.band === 'shout'
              ? 'shout-burst'
              : speed > 290
                ? 'dash'
                : speed > 18
                  ? 'walk'
                  : 'idle');
      const d = dir8(p.vx, p.vy) ?? this.lastDirs.get(p.id) ?? 's';
      this.lastDirs.set(p.id, d);
      const frame = Math.floor(this.clock * 12 + p.x * 0.05);
      const sprite = this.assets.player(p.hatIdx, anim, d, frame);
      if (sprite) {
        const S = R * 3.5;
        ctx.drawImage(sprite, p.x - S / 2, p.y - S / 2, S, S);
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, R, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = BAND_COLOR[p.band];
        ctx.lineWidth = 3;
        ctx.stroke();
        this.drawGooglyEyes(p, R);
        this.drawMouth(p, R);
        this.drawHat(p, R);
      }
      this.drawBubble(p, R);
      this.label(
        p.name + (p.carrying === 'globe' ? ' 지구본' : p.carrying === 'book' ? ' 책' : ''),
        p.x,
        p.y - R - 16,
        p.color,
        13,
      );
    }

    // aggro causality line: whose noise is she investigating? (dashed, cause-colored)
    if (state.librarian?.mode === 'INVESTIGATE' && state.librarian.investigatePos) {
      const L = state.librarian;
      const ip = state.librarian.investigatePos;
      const cause = state.players.find((p) => p.id === L.causeId);
      ctx.save();
      ctx.strokeStyle = cause ? cause.color : 'rgba(224,160,60,0.6)';
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 10]);
      ctx.lineDashOffset = -this.clock * 40;
      ctx.beginPath();
      ctx.moveTo(L.x, L.y);
      ctx.lineTo(ip.x, ip.y);
      ctx.stroke();
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    // librarian: mode-colored body + rage aura, "!!" while chasing
    if (state.librarian) {
      const L = state.librarian;
      // she glides through shelves on purpose (no pathfinding); render her as a GHOST while
      // overlapping furniture so it reads as intent, not a bug, on stream
      const inFurniture = [...walls, ...shelves].some((r) =>
        pointInRect({ x: L.x, y: L.y }, { x: r.x - 20, y: r.y - 20, w: r.w + 40, h: r.h + 40 }),
      );
      if (inFurniture) {
        ctx.globalAlpha = 0.5;
        // wavy afterimages
        for (let i = 1; i <= 2; i++) {
          ctx.strokeStyle = `rgba(224,176,184,${0.25 / i})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(L.x, L.y, 30 + i * 7 + Math.sin(this.clock * 5 + i) * 2, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      if (L.heat > 0.05) {
        // rage aura: pulsing red glow scaled by heat
        const aur = 34 + L.heat * 22 + Math.sin(this.clock * (2 + L.heat * 6)) * 4 * L.heat;
        const grad = ctx.createRadialGradient(L.x, L.y, 20, L.x, L.y, aur);
        grad.addColorStop(0, `rgba(255,40,40,${0.28 * L.heat})`);
        grad.addColorStop(1, 'rgba(255,40,40,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(L.x, L.y, aur, 0, Math.PI * 2);
        ctx.fill();
      }
      // sprite: 8-state Miss Shhh animation (shushing pose overrides right after she alerts)
      const libAnim: LibrarianAnim = state.libShushing
        ? 'shushing'
        : L.mode === 'CHASE'
          ? 'alert'
          : L.mode === 'INVESTIGATE'
            ? 'investigate'
            : 'patrol';
      const moveDir = this.libPrev ? dir8((L.x - this.libPrev.x) * 30, (L.y - this.libPrev.y) * 30) : null;
      const libDir = moveDir ?? this.lastDirs.get('__lib') ?? 's';
      this.lastDirs.set('__lib', libDir);
      this.libPrev = { x: L.x, y: L.y };
      const libSprite = this.assets.librarian(libAnim, libDir, Math.floor(this.clock * 10));
      if (libSprite) {
        const S = 108;
        ctx.drawImage(libSprite, L.x - S / 2, L.y - S / 2, S, S);
      } else {
        ctx.fillStyle = L.mode === 'CHASE' ? '#e02030' : L.mode === 'INVESTIGATE' ? '#b03040' : '#703040';
        ctx.beginPath();
        ctx.arc(L.x, L.y, 30, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#e0b0b8';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      this.label('미스 쉿', L.x, L.y - 58, '#e08090', 15);
      if (L.mode === 'CHASE') this.label('!!', L.x, L.y - 42, '#ff5050', 26);
      else if (L.mode === 'INVESTIGATE') this.label('?!', L.x, L.y - 42, '#fff', 22);
      ctx.globalAlpha = 1;
    }

    // world-space arrest stamps + particles + popups
    this.stamps = this.stamps.filter((s) => (s.age += dtSec) < 1.1);
    for (const s of this.stamps) {
      const k = Math.min(1, s.age * 5);
      const alpha = s.age < 0.8 ? 1 : 1 - (s.age - 0.8) / 0.3;
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(-0.15);
      ctx.scale(2 - k, 2 - k);
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.strokeStyle = '#d02030';
      ctx.lineWidth = 3;
      ctx.strokeRect(-52, -24, 104, 48);
      ctx.fillStyle = '#d02030';
      ctx.font = 'bold 30px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('반납', 0, 11);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter((pt) => (pt.age += dtSec) < pt.life);
    for (const pt of this.particles) {
      pt.x += pt.vx * dtSec;
      pt.y += pt.vy * dtSec;
      pt.vx *= 1 - 2.5 * dtSec;
      pt.vy *= 1 - 2.5 * dtSec;
      ctx.globalAlpha = 1 - pt.age / pt.life;
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - 3, pt.y - 3, 6, 6);
    }
    ctx.globalAlpha = 1;
    this.popups = this.popups.filter((p) => (p.age += dtSec) < p.life);
    for (const p of this.popups) {
      const k = p.age / p.life;
      ctx.globalAlpha = 1 - k * k;
      this.label(p.text, p.x, p.y - 26 - k * 46, p.color, p.size);
    }
    ctx.globalAlpha = 1;

    ctx.restore();

    // ---- screen space overlays ----

    // finale / chase vignettes: the frame itself signals danger
    if (state.finale || state.chasingMe) {
      const pulse = state.chasingMe ? 0.16 + 0.1 * Math.sin(this.clock * 7) : 0.08;
      const grad = ctx.createRadialGradient(
        canvas.width / 2,
        canvas.height / 2,
        Math.min(canvas.width, canvas.height) * 0.35,
        canvas.width / 2,
        canvas.height / 2,
        Math.max(canvas.width, canvas.height) * 0.72,
      );
      grad.addColorStop(0, 'rgba(200,20,20,0)');
      grad.addColorStop(1, `rgba(200,20,20,${pulse + (state.finale ? 0.08 : 0)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    // carrying the globe and going quiet: giant KEEP TALKING warning (the catastrophe timer)
    if (state.carryWarn) {
      const blink = Math.sin(this.clock * 12) > -0.2;
      if (blink) this.label('계속 말해! 조용해지면 떨어진다!', canvas.width / 2, canvas.height * 0.3, '#ff6050', 30);
    }

    // parrot countdown (screen space)
    if (state.parrotArmedRemainSec !== null) {
      this.label(
        `앵무새가 당신의 말을 기억했다... ${Math.ceil(state.parrotArmedRemainSec)}초`,
        canvas.width / 2,
        90,
        '#c9a0f0',
        18,
      );
    }

    // run-start countdown: 3, 2, 1, 시작!
    if (state.countdown !== null) {
      ctx.fillStyle = 'rgba(10,10,14,0.35)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const big = state.countdown === '시작!';
      this.label(state.countdown, canvas.width / 2, canvas.height / 2 + 30, big ? '#f0c040' : '#fff', big ? 110 : 90);
      if (big) this.label('쉿!', canvas.width / 2, canvas.height / 2 - 80, '#fff', 70);
      const hintY = canvas.height / 2 + (big ? 132 : 118);
      this.label('WASD는 방향 · 목소리는 추진력', canvas.width / 2, hintY, '#f6efe5', 22);
      this.label('크게 말할수록 빠르지만, 소음 링이 미스 쉿을 부릅니다', canvas.width / 2, hintY + 30, '#f0c040', 18);
    }

    // MY arrest stamp (full-screen, big red '반납')
    if (state.stampT !== null) {
      const t = state.stampT;
      const scale = 3 - 2.4 * Math.min(1, t * 4); // slams down
      const alpha = t < 0.85 ? 1 : 1 - (t - 0.85) / 0.15;
      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(-0.18);
      ctx.scale(scale, scale);
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.strokeStyle = '#d02030';
      ctx.lineWidth = 6;
      ctx.strokeRect(-130, -60, 260, 120);
      ctx.fillStyle = '#d02030';
      ctx.font = 'bold 72px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('반납', 0, 26);
      ctx.restore();
    }
  }

  private drawGooglyEyes(p: PlayerView, R: number): void {
    const ctx = this.ctx;
    const speed = Math.hypot(p.vx, p.vy);
    const dirX = speed > 5 ? p.vx / speed : 0;
    const dirY = speed > 5 ? p.vy / speed : 0;
    // pupils roll toward movement + wobble with speed; eyes bulge when shouting
    const bulge = 1 + p.v * 0.35;
    const wob = Math.sin(this.eyeWobble + p.x * 0.01) * Math.min(1, speed / 260) * 2.5;
    for (const side of [-1, 1]) {
      const ex = p.x + side * R * 0.42;
      const ey = p.y - R * 0.25;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(ex, ey, R * 0.34 * bulge, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#555';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#111';
      ctx.beginPath();
      ctx.arc(ex + dirX * R * 0.15 + wob * 0.5, ey + dirY * R * 0.15 + wob, R * 0.15 * bulge, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Identity hats: 4 canvas shapes matching the 4 slot colors (cap / party cone / bow / beret).
  private drawHat(p: PlayerView, R: number): void {
    const ctx = this.ctx;
    const hx = p.x;
    const hy = p.y - R * 0.85;
    ctx.fillStyle = p.color;
    ctx.strokeStyle = '#222';
    ctx.lineWidth = 1;
    switch (p.hatIdx % 4) {
      case 0: // flat cap + brim
        ctx.fillRect(hx - R * 0.5, hy - 6, R, 7);
        ctx.fillRect(hx - R * 0.75, hy, R * 1.5, 3);
        break;
      case 1: // party cone
        ctx.beginPath();
        ctx.moveTo(hx - R * 0.45, hy + 2);
        ctx.lineTo(hx + R * 0.45, hy + 2);
        ctx.lineTo(hx, hy - R * 0.75);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        break;
      case 2: // bow
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(hx, hy);
          ctx.lineTo(hx + s * R * 0.5, hy - 6);
          ctx.lineTo(hx + s * R * 0.5, hy + 6);
          ctx.closePath();
          ctx.fill();
        }
        break;
      default: // beret
        ctx.beginPath();
        ctx.ellipse(hx, hy - 2, R * 0.55, R * 0.28, -0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(hx - 1, hy - R * 0.42, 3, 5);
    }
  }

  // The mouth IS the volume meter: viewers instantly see who is being loud.
  private drawMouth(p: PlayerView, R: number): void {
    const ctx = this.ctx;
    const open = Math.max(0.06, p.v) * R * 0.75;
    ctx.fillStyle = '#802030';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + R * 0.35, R * 0.3 + p.v * R * 0.12, open, 0, 0, Math.PI * 2);
    ctx.fill();
    if (p.v > 0.5) {
      // uvula for full-throat screaming. yes, really.
      ctx.fillStyle = '#c05060';
      ctx.beginPath();
      ctx.arc(p.x, p.y + R * 0.35 - open * 0.4, R * 0.09, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Comic onomatopoeia bubble cycling every 0.6s while making noise.
  private drawBubble(p: PlayerView, R: number): void {
    const words = BUBBLES[p.band];
    if (words.length === 0) return;
    const ctx = this.ctx;
    const idx = Math.floor(this.clock / 0.6 + p.x * 0.13) % words.length;
    const text = words[idx];
    const size = p.band === 'shout' ? 17 : p.band === 'talk' ? 14 : 12;
    const jit = p.band === 'shout' ? Math.sin(this.clock * 30 + p.y) * 2 : 0;
    const bx = p.x + R + 26;
    const by = p.y - R - 14 + jit;
    ctx.font = `bold ${size}px sans-serif`;
    const w = ctx.measureText(text).width + 14;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.strokeStyle = '#333';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(bx - w / 2, by - size - 6, w, size + 12, 8);
    ctx.fill();
    ctx.stroke();
    // tail
    ctx.beginPath();
    ctx.moveTo(bx - w / 2 + 4, by + 2);
    ctx.lineTo(p.x + R * 0.6, p.y - R * 0.3);
    ctx.lineTo(bx - w / 2 + 14, by + 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = p.band === 'shout' ? '#d02030' : '#222';
    ctx.textAlign = 'center';
    ctx.fillText(text, bx, by);
  }

  private label(text: string, x: number, y: number, color: string, size: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.font = `${size}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(text, x, y);
  }
}
