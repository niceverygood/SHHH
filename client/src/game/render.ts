// Canvas 2D greybox renderer: map, players (+googly eyes), noise rings, librarian, loot, arrest stamp.
import {
  walls,
  shelves,
  exitZone,
  entrance,
  parrotPerch,
  MAP_W,
  MAP_H,
} from '../../../shared/map';
import { noiseRange } from '../../../shared/logic/noise';
import type { GameConfig } from '../../../shared/config';
import type { Band } from '../../../shared/logic/volume';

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
}

export interface LibrarianView {
  x: number;
  y: number;
  mode: 'PATROL' | 'INVESTIGATE';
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
  pulses: PulseView[];
  dominoes: DominoView[];
  stampT: number | null; // arrest stamp animation progress 0..1 (null = none)
  parrotArmedRemainSec: number | null; // my pending parrot playback countdown
}

const BAND_COLOR: Record<Band, string> = {
  silence: '#8a8a92',
  whisper: '#5fb85f',
  talk: '#e0a03c',
  shout: '#e05050',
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

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private rings: Ring[] = [];
  private ringTimers = new Map<string, number>();
  private eyeWobble = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize);
  }

  draw(state: RenderState, cfg: GameConfig, dtSec: number): void {
    const { ctx, canvas } = this;
    const self = state.players.find((p) => p.self);
    this.eyeWobble += dtSec * 6;

    // camera centered on self, clamped to map
    const camX = Math.max(0, Math.min(MAP_W - canvas.width, (self?.x ?? MAP_W / 2) - canvas.width / 2));
    const camY = Math.max(
      0,
      Math.min(MAP_H - canvas.height, (self?.y ?? MAP_H / 2) - canvas.height / 2),
    );

    ctx.fillStyle = '#101014';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(-camX, -camY);

    // floor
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

    // exit zone + entrance
    ctx.fillStyle = 'rgba(80,180,90,0.18)';
    ctx.fillRect(exitZone.x, exitZone.y, exitZone.w, exitZone.h);
    ctx.strokeStyle = 'rgba(80,180,90,0.6)';
    ctx.strokeRect(exitZone.x, exitZone.y, exitZone.w, exitZone.h);
    this.label('출구 · 반납 트럭', exitZone.x + exitZone.w / 2, exitZone.y + 24, '#8fd89a', 16);
    this.label('입구 (리스폰)', entrance.x, entrance.y - 40, '#7ab0e0', 16);

    // walls + shelves
    ctx.fillStyle = '#3a3a44';
    for (const r of walls) ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.fillStyle = '#4a4a58';
    for (const r of shelves) {
      ctx.fillRect(r.x, r.y, r.w, r.h);
      this.label('서가', r.x + r.w / 2, r.y + r.h / 2 + 5, '#8b8b98', 13);
    }
    this.label('희귀 서고', 290, 90, '#c9b458', 15);

    // parrot perch
    ctx.fillStyle = '#7a4fa0';
    ctx.beginPath();
    ctx.arc(parrotPerch.x, parrotPerch.y, 14, 0, Math.PI * 2);
    ctx.fill();
    this.label('앵무새 홰', parrotPerch.x, parrotPerch.y - 24, '#b48fd8', 14);

    // dominoes (client-local physics visuals)
    ctx.fillStyle = '#8a6f42';
    for (const d of state.dominoes) {
      ctx.save();
      ctx.translate(d.x, d.y);
      ctx.rotate(d.angle);
      ctx.fillRect(-d.w / 2, -d.h / 2, d.w, d.h);
      ctx.restore();
    }

    // books
    for (const b of state.books) {
      if (b.state !== 'floor') continue;
      ctx.fillStyle = '#d8c05a';
      ctx.fillRect(b.x - 12, b.y - 9, 24, 18);
      this.label('책', b.x, b.y - 16, '#d8c05a', 13);
    }

    // globe
    if (state.globe && !state.globe.banked) {
      const g = state.globe;
      ctx.fillStyle = '#d8a520';
      ctx.beginPath();
      ctx.arc(g.x, g.y, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#f5d060';
      ctx.lineWidth = 3;
      ctx.stroke();
      this.label('황금 지구본 (500)', g.x, g.y - 38, '#f0c040', 14);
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
    }

    // continuous noise rings — every player's own voice is visibly dangerous
    for (const p of state.players) {
      const t = (this.ringTimers.get(p.id) ?? 0) - dtSec;
      if (t <= 0 && p.v > 0.03) {
        this.rings.push({
          x: p.x,
          y: p.y,
          r0: cfg.world.playerRadius,
          r1: noiseRange(p.v, cfg),
          age: 0,
          life: 0.9,
          color: BAND_COLOR[p.band],
        });
        this.ringTimers.set(p.id, 0.3);
      } else {
        this.ringTimers.set(p.id, t);
      }
    }
    // discrete noise pulses
    for (const pu of state.pulses) {
      if (pu.age === 0) {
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

    // players
    for (const p of state.players) {
      const R = cfg.world.playerRadius;
      ctx.fillStyle = p.self ? '#e8e8f0' : p.bot ? '#9ab0c8' : '#c0c0cc';
      ctx.beginPath();
      ctx.arc(p.x, p.y, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = BAND_COLOR[p.band];
      ctx.lineWidth = 3;
      ctx.stroke();
      this.drawGooglyEyes(p, R);
      this.label(p.name + (p.carrying === 'globe' ? ' 🌐' : p.carrying === 'book' ? ' 📕' : ''), p.x, p.y - R - 10, p.self ? '#fff' : '#aaa', 13);
    }

    // librarian
    if (state.librarian) {
      const L = state.librarian;
      ctx.fillStyle = L.mode === 'INVESTIGATE' ? '#b03040' : '#703040';
      ctx.beginPath();
      ctx.arc(L.x, L.y, 30, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#e0b0b8';
      ctx.lineWidth = 2;
      ctx.stroke();
      this.label('미스 쉿', L.x, L.y - 44, '#e08090', 15);
      if (L.mode === 'INVESTIGATE') this.label('?!', L.x, L.y + 8, '#fff', 22);
      else this.label('쉿', L.x, L.y + 7, '#e0c0c8', 16);
    }

    ctx.restore();

    // parrot countdown (screen space)
    if (state.parrotArmedRemainSec !== null) {
      this.label(
        `🦜 앵무새가 당신의 말을 기억했다… ${Math.ceil(state.parrotArmedRemainSec)}초`,
        canvas.width / 2,
        90,
        '#c9a0f0',
        18,
      );
    }

    // arrest stamp (screen space, big red "반납")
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
    // pupils roll toward movement + wobble with speed
    const wob = Math.sin(this.eyeWobble + p.x * 0.01) * Math.min(1, speed / 260) * 2.5;
    for (const side of [-1, 1]) {
      const ex = p.x + side * R * 0.42;
      const ey = p.y - R * 0.25;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(ex, ey, R * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#555';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#111';
      ctx.beginPath();
      ctx.arc(ex + dirX * R * 0.15 + wob * 0.5, ey + dirY * R * 0.15 + wob, R * 0.15, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private label(text: string, x: number, y: number, color: string, size: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.font = `${size}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(text, x, y);
  }
}
