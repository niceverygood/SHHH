// Canvas 2D renderer for the polished library map, actors, sound danger, loot, and arrest stamp.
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
import type { GameMode, PlayerRole } from '../../../shared/protocol';

export interface PlayerView {
  id: string;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  v: number;
  band: Band;
  carrying: 'book' | 'globe' | null;
  self: boolean;
  bot?: boolean;
  role: PlayerRole;
  tagImmuneRemainSec: number;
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
  holdProgress: number;
  inLiftZoneCount: number;
  requiredPlayers: number;
}

export interface PulseView {
  x: number;
  y: number;
  loudness: number;
  age: number;
  kind: string;
  spawned: boolean;
}

export interface DominoView {
  x: number;
  y: number;
  angle: number;
  w: number;
  h: number;
}

export interface HearingSignalView {
  dx: number;
  dy: number;
  intensity: number;
  age: number;
  life: number;
}

export interface RenderState {
  mode: GameMode;
  seekerId: string | null;
  players: PlayerView[];
  librarian: LibrarianView | null;
  books: BookView[];
  globe: GlobeView | null;
  pulses: PulseView[];
  hearingSignals: HearingSignalView[];
  dominoes: DominoView[];
  stampT: number | null;
  stampKind: 'arrest' | 'seeker';
  parrotArmedRemainSec: number | null;
}

const BAND_COLOR: Record<Band, string> = {
  silence: '#8fa1aa',
  whisper: '#57d69a',
  talk: '#f3b84b',
  shout: '#ff5f68',
};

const PLAYER_COLORS = ['#62c6e8', '#f08ab3', '#8bd17c', '#f1a85b', '#9e8cf2', '#54cfb7'];
const BOOK_COLORS = ['#cc5c61', '#4b8ca8', '#d6a94b', '#6d9b68', '#8765a7', '#ca7d46'];

interface Ring {
  x: number;
  y: number;
  r0: number;
  r1: number;
  age: number;
  life: number;
  color: string;
  discrete: boolean;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  color: string;
  spin: number;
  rotation: number;
}

interface Afterimage {
  x: number;
  y: number;
  angle: number;
  radius: number;
  color: string;
  age: number;
  life: number;
}

interface Announcement {
  title: string;
  subtitle: string;
  color: string;
  age: number;
  life: number;
}

export interface MotionSettings {
  reducedMotion: boolean;
  screenShake: boolean;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private staticLayer: HTMLCanvasElement;
  private staticLayerDpr = 1;
  private rings: Ring[] = [];
  private ringTimers = new Map<string, number>();
  private wasSelfSeeker = false;
  private eyeWobble = 0;
  private timeSec = 0;
  private viewW = 1;
  private viewH = 1;
  private dpr = 1;
  private cameraX: number | null = null;
  private cameraY: number | null = null;
  private shakeTime = 0;
  private shakeDuration = 0;
  private shakeStrength = 0;
  private particles: Particle[] = [];
  private afterimages: Afterimage[] = [];
  private trailTimers = new Map<string, number>();
  private announcements: Announcement[] = [];
  private motion: MotionSettings = { reducedMotion: false, screenShake: true };

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.staticLayerDpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    this.staticLayer = this.buildStaticLayer();
    const resize = () => {
      this.viewW = window.innerWidth;
      this.viewH = window.innerHeight;
      const nextDpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      if (nextDpr !== this.staticLayerDpr) {
        this.staticLayerDpr = nextDpr;
        this.staticLayer = this.buildStaticLayer();
      }
      this.dpr = nextDpr;
      canvas.width = Math.round(this.viewW * this.dpr);
      canvas.height = Math.round(this.viewH * this.dpr);
      canvas.style.width = `${this.viewW}px`;
      canvas.style.height = `${this.viewH}px`;
    };
    resize();
    window.addEventListener('resize', resize);
  }

  reset(): void {
    this.rings = [];
    this.ringTimers.clear();
    this.wasSelfSeeker = false;
    this.particles = [];
    this.afterimages = [];
    this.trailTimers.clear();
    this.announcements = [];
    this.shakeTime = 0;
    this.shakeDuration = 0;
    this.shakeStrength = 0;
    this.cameraX = null;
    this.cameraY = null;
  }

  setMotionSettings(settings: Partial<MotionSettings>): void {
    this.motion = { ...this.motion, ...settings };
    if (this.motion.reducedMotion || !this.motion.screenShake) {
      this.shakeTime = 0;
      this.shakeDuration = 0;
      this.shakeStrength = 0;
    }
  }

  shake(strength = 10, durationSec = 0.28): void {
    if (!this.motion.screenShake || this.motion.reducedMotion) return;
    if (this.shakeTime <= 0) {
      this.shakeStrength = strength;
      this.shakeDuration = durationSec;
      this.shakeTime = durationSec;
      return;
    }
    this.shakeStrength = Math.max(this.shakeStrength, strength);
    this.shakeDuration = Math.max(this.shakeDuration, durationSec);
    this.shakeTime = Math.max(this.shakeTime, durationSec);
  }

  announce(title: string, subtitle = '', color = '#ffe073', life = 1.8): void {
    this.announcements.push({ title, subtitle, color, age: 0, life });
    if (this.announcements.length > 3) this.announcements.splice(1, 1);
  }

  burst(x: number, y: number, color: string, count = 12, force = 120): void {
    const amount = this.motion.reducedMotion ? Math.min(4, count) : count;
    for (let i = 0; i < amount; i++) {
      const angle = (i / Math.max(1, amount)) * Math.PI * 2 + Math.random() * 0.45;
      const speed = force * (0.45 + Math.random() * 0.65);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - force * 0.18,
        age: 0,
        life: 0.55 + Math.random() * 0.55,
        size: 3 + Math.random() * 5,
        color,
        spin: (Math.random() - 0.5) * 8,
        rotation: Math.random() * Math.PI,
      });
    }
  }

  draw(state: RenderState, cfg: GameConfig, dtSec: number): void {
    const { ctx } = this;
    const self = state.players.find((p) => p.self);
    this.eyeWobble += dtSec * 7;
    this.timeSec += dtSec;
    this.updateEffects(state, dtSec, cfg.world.playerRadius);

    const lookAheadX = self ? self.vx * 0.16 : 0;
    const lookAheadY = self ? self.vy * 0.16 : 0;
    const maxCameraX = MAP_W - this.viewW;
    const maxCameraY = MAP_H - this.viewH;
    const targetCamX = maxCameraX < 0
      ? maxCameraX / 2
      : Math.max(0, Math.min(maxCameraX, (self?.x ?? MAP_W / 2) + lookAheadX - this.viewW / 2));
    const targetCamY = maxCameraY < 0
      ? maxCameraY / 2
      : Math.max(0, Math.min(maxCameraY, (self?.y ?? MAP_H / 2) + lookAheadY - this.viewH / 2));
    const follow = this.motion.reducedMotion ? 1 : 1 - Math.exp(-dtSec * 8.5);
    this.cameraX = this.cameraX === null ? targetCamX : this.cameraX + (targetCamX - this.cameraX) * follow;
    this.cameraY = this.cameraY === null ? targetCamY : this.cameraY + (targetCamY - this.cameraY) * follow;
    const shakeK = this.shakeDuration > 0 ? this.shakeTime / this.shakeDuration : 0;
    const shakeX = Math.sin(this.timeSec * 93) * this.shakeStrength * shakeK;
    const shakeY = Math.cos(this.timeSec * 117) * this.shakeStrength * shakeK;
    const camX = this.cameraX ?? targetCamX;
    const camY = this.cameraY ?? targetCamY;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.viewW, this.viewH);
    ctx.fillStyle = '#071014';
    ctx.fillRect(0, 0, this.viewW, this.viewH);
    ctx.save();
    ctx.translate(-camX + shakeX, -camY + shakeY);
    ctx.drawImage(
      this.staticLayer,
      0,
      0,
      this.staticLayer.width,
      this.staticLayer.height,
      0,
      0,
      MAP_W,
      MAP_H,
    );

    this.drawWorldLighting(ctx);
    this.drawAfterimages(ctx);

    this.drawParrot(ctx);
    for (let i = 0; i < state.dominoes.length; i++) this.drawDomino(ctx, state.dominoes[i], i);
    for (const book of state.books) if (book.state === 'floor') this.drawBook(ctx, book.x, book.y);
    if (state.globe && !state.globe.banked) this.drawGlobe(ctx, state.globe, cfg);

    this.queueNoiseRings(state, cfg, dtSec);
    this.drawNoiseRings(ctx, dtSec);
    this.drawParticles(ctx);

    for (const p of state.players) this.drawPlayer(ctx, p, cfg.world.playerRadius);
    if (state.librarian) this.drawLibrarian(ctx, state.librarian);
    this.drawPulseWords(ctx, state.pulses);
    ctx.restore();

    this.drawObjectivePointers(ctx, state, camX, camY);
    this.drawAmbientDust(ctx);
    this.drawDangerFrame(ctx, state, self);
    this.drawVignette(ctx);
    this.drawHearingSignals(ctx, state, self);
    this.drawAnnouncements(ctx);
    if (state.parrotArmedRemainSec !== null) this.drawParrotCountdown(ctx, state.parrotArmedRemainSec);
    if (state.stampT !== null) this.drawArrestStamp(ctx, state.stampT, state.stampKind);
  }

  private buildStaticLayer(): HTMLCanvasElement {
    const layer = document.createElement('canvas');
    layer.width = Math.round(MAP_W * this.staticLayerDpr);
    layer.height = Math.round(MAP_H * this.staticLayerDpr);
    const ctx = layer.getContext('2d')!;
    ctx.setTransform(this.staticLayerDpr, 0, 0, this.staticLayerDpr, 0, 0);

    ctx.fillStyle = '#172326';
    ctx.fillRect(0, 0, MAP_W, MAP_H);

    // Quiet, readable wood floor: enough texture to feel like a place without hiding noise rings.
    for (let y = 40; y < MAP_H - 40; y += 54) {
      ctx.fillStyle = (Math.floor(y / 54) & 1) === 0 ? '#1b292b' : '#192628';
      ctx.fillRect(40, y, MAP_W - 80, 54);
      ctx.strokeStyle = 'rgba(103,151,146,0.08)';
      ctx.beginPath();
      ctx.moveTo(40, y);
      ctx.lineTo(MAP_W - 40, y);
      ctx.stroke();
      const offset = (Math.floor(y / 54) & 1) * 95;
      for (let x = 40 + offset; x < MAP_W - 40; x += 190) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 54);
        ctx.stroke();
      }
    }

    // Named rooms are color-zoned so players can call locations out over Discord.
    this.roundRect(ctx, 58, 58, 460, 354, 28, '#2a2428', '#5c424c', 2);
    this.roundRect(ctx, 1015, 650, 430, 330, 34, '#202d33', '#31515b', 2);
    this.roundRect(ctx, 1700, 100, 620, 390, 32, '#182d31', '#2c5660', 2);

    // Moonlit windows turn the top-right hazard area into a recognizable landmark.
    ctx.save();
    ctx.globalAlpha = 0.13;
    ctx.fillStyle = '#94e4ef';
    for (let x = 1780; x <= 2220; x += 145) {
      ctx.beginPath();
      ctx.moveTo(x, 42);
      ctx.lineTo(x + 85, 42);
      ctx.lineTo(x + 220, 410);
      ctx.lineTo(x + 90, 410);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    this.drawExitZone(ctx);
    this.drawEntrance(ctx);
    this.drawWindows(ctx);
    for (const wall of walls) this.drawWall(ctx, wall.x, wall.y, wall.w, wall.h);
    for (let i = 0; i < shelves.length; i++) {
      const shelf = shelves[i];
      if (i === 4 || i === 5) this.drawReadingTable(ctx, shelf.x, shelf.y, shelf.w, shelf.h, i);
      else this.drawShelf(ctx, shelf.x, shelf.y, shelf.w, shelf.h, i);
    }

    this.drawFloorDetails(ctx);

    this.zoneLabel(ctx, '희귀 서고', '황금 지구본 보관실', 285, 96, '#ffd46b');
    this.zoneLabel(ctx, '중앙 열람실', '사서 순찰 교차점', 1230, 695, '#8ed7e8');
    this.zoneLabel(ctx, '창가 서가', '앵무새 주의', 2005, 105, '#73d9c5');
    this.labelOn(ctx, '입구 · 리스폰', entrance.x, entrance.y - 58, '#8ed7e8', 16, 700);
    return layer;
  }

  private drawWindows(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    for (let x = 1760; x <= 2195; x += 145) {
      this.roundRect(ctx, x, 42, 100, 20, 5, '#79c9da', '#bcecf3', 2);
      ctx.fillStyle = '#18333d';
      ctx.fillRect(x + 47, 44, 5, 16);
    }
    ctx.restore();
  }

  private drawReadingTable(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    seed: number,
  ): void {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.38)';
    ctx.shadowBlur = 11;
    ctx.shadowOffsetY = 7;
    this.roundRect(ctx, x, y, w, h, 12, '#72543c', '#ad8155', 3);
    ctx.shadowColor = 'transparent';
    this.roundRect(ctx, x + 8, y + 8, w - 16, h - 16, 8, '#4d382c', '#8c6748', 2);

    // Open books and brass reading lamps sell the library silhouette from a distance.
    for (const offset of [0.27, 0.7]) {
      const bx = x + w * offset;
      const by = y + h / 2;
      ctx.fillStyle = '#efe0b8';
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(bx - 17, by - 9, bx - 30, by - 2);
      ctx.lineTo(bx - 28, by + 13);
      ctx.quadraticCurveTo(bx - 14, by + 7, bx, by + 13);
      ctx.quadraticCurveTo(bx + 14, by + 7, bx + 28, by + 13);
      ctx.lineTo(bx + 30, by - 2);
      ctx.quadraticCurveTo(bx + 17, by - 9, bx, by);
      ctx.fill();
      ctx.strokeStyle = '#aa8153';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx, by + 12);
      ctx.stroke();
    }

    const lampX = x + w / 2;
    const lampY = y + h / 2;
    ctx.strokeStyle = '#d4a94f';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(lampX, lampY + 13);
    ctx.lineTo(lampX, lampY - 7);
    ctx.stroke();
    ctx.fillStyle = '#f2cb63';
    ctx.beginPath();
    ctx.arc(lampX, lampY - 10, 9, Math.PI, 0);
    ctx.fill();

    ctx.fillStyle = '#354249';
    for (const cy of [y - 18, y + h + 18]) {
      for (const cx of [x + 24, x + w - 24]) {
        this.roundRect(ctx, cx - 13, cy - 10, 26, 20, 7, seed % 2 ? '#3d5360' : '#46535b', '#71818a', 2);
      }
    }
    ctx.restore();
  }

  private drawFloorDetails(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.globalAlpha = 0.6;
    // Brass wayfinding lines are decorative, passable, and reinforce the three objectives.
    ctx.strokeStyle = '#b48b45';
    ctx.lineWidth = 3;
    ctx.setLineDash([4, 14]);
    ctx.beginPath();
    ctx.moveTo(270, 1370);
    ctx.quadraticCurveTo(820, 1280, 1160, 830);
    ctx.quadraticCurveTo(710, 520, 310, 300);
    ctx.stroke();
    ctx.strokeStyle = '#4da77a';
    ctx.beginPath();
    ctx.moveTo(320, 1420);
    ctx.quadraticCurveTo(1260, 1500, 1980, 1430);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#d8c18a';
    const papers = [
      [870, 610, -0.3],
      [1460, 760, 0.18],
      [1840, 1260, -0.12],
      [760, 1390, 0.25],
    ] as const;
    for (const [x, y, rotation] of papers) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      ctx.fillRect(-11, -8, 22, 16);
      ctx.strokeStyle = 'rgba(85,63,45,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-7, -3);
      ctx.lineTo(6, -3);
      ctx.moveTo(-7, 2);
      ctx.lineTo(4, 2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  private drawExitZone(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    this.roundRect(ctx, exitZone.x, exitZone.y, exitZone.w, exitZone.h, 24, 'rgba(51,145,105,0.18)', '#4fc68c', 3);
    ctx.setLineDash([12, 10]);
    ctx.strokeStyle = 'rgba(111,236,172,0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(exitZone.x + 12, exitZone.y + 12, exitZone.w - 24, exitZone.h - 24);
    ctx.setLineDash([]);

    const x = exitZone.x + 84;
    const y = exitZone.y + 104;
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 8;
    this.roundRect(ctx, x, y, 160, 66, 14, '#3fa777', '#82e6b5', 3);
    this.roundRect(ctx, x + 115, y - 30, 85, 96, 14, '#55bc8d', '#82e6b5', 3);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#183039';
    ctx.fillRect(x + 130, y - 18, 50, 30);
    ctx.fillStyle = '#f4d35e';
    ctx.fillRect(x + 18, y + 19, 70, 9);
    ctx.fillStyle = '#122126';
    for (const wx of [x + 38, x + 152]) {
      ctx.beginPath();
      ctx.arc(wx, y + 68, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#7b969a';
      ctx.beginPath();
      ctx.arc(wx, y + 68, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#122126';
    }
    this.labelOn(ctx, '반납 트럭 · 전리품 적재', exitZone.x + exitZone.w / 2, exitZone.y + 32, '#8ff0bc', 16, 800);
    ctx.restore();
  }

  private drawEntrance(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    const x = entrance.x;
    const y = MAP_H - 42;
    ctx.fillStyle = '#163c48';
    ctx.fillRect(x - 76, y - 36, 152, 36);
    ctx.strokeStyle = '#55aec4';
    ctx.lineWidth = 3;
    ctx.strokeRect(x - 76, y - 36, 152, 36);
    ctx.fillStyle = '#64c5d8';
    ctx.beginPath();
    ctx.moveTo(x, y - 52);
    ctx.lineTo(x - 12, y - 34);
    ctx.lineTo(x + 12, y - 34);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawWall(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(x + 8, y + 8, w, h);
    ctx.fillStyle = '#354249';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#52636b';
    if (w >= h) ctx.fillRect(x, y, w, Math.min(8, h));
    else ctx.fillRect(x, y, Math.min(8, w), h);
    ctx.strokeStyle = '#172127';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  private drawShelf(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: number): void {
    const horizontal = w >= h;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.42)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 7;
    this.roundRect(ctx, x, y, w, h, 7, '#5a4537', '#8a6848', 3);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#241d1b';
    ctx.fillRect(x + 7, y + 7, w - 14, h - 14);

    const length = horizontal ? w - 22 : h - 22;
    const count = Math.max(3, Math.floor(length / 22));
    const step = length / count;
    for (let i = 0; i < count; i++) {
      ctx.fillStyle = BOOK_COLORS[(i + seed * 2) % BOOK_COLORS.length];
      if (horizontal) {
        const bw = Math.max(7, step - 5);
        const bh = h - 18 - ((i + seed) % 3) * 4;
        ctx.fillRect(x + 11 + i * step, y + h - 9 - bh, bw, bh);
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.fillRect(x + 13 + i * step, y + h - 7 - bh, 2, Math.max(2, bh - 5));
      } else {
        const bh = Math.max(7, step - 5);
        const bw = w - 18 - ((i + seed) % 3) * 4;
        ctx.fillRect(x + 9, y + 11 + i * step, bw, bh);
        ctx.fillStyle = 'rgba(255,255,255,0.25)';
        ctx.fillRect(x + 12, y + 13 + i * step, Math.max(2, bw - 6), 2);
      }
    }
    ctx.strokeStyle = '#a77d52';
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 5, y + 5, w - 10, h - 10);
    ctx.restore();
  }

  private drawParrot(ctx: CanvasRenderingContext2D): void {
    const { x, y } = parrotPerch;
    ctx.save();
    const bob = this.motion.reducedMotion ? 0 : Math.sin(this.timeSec * 4.2) * 2;
    ctx.translate(0, bob);
    ctx.strokeStyle = '#886847';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x - 32, y + 20);
    ctx.lineTo(x + 32, y + 20);
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x, y + 20);
    ctx.lineTo(x, y + 48);
    ctx.stroke();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = '#6bd77e';
    ctx.beginPath();
    ctx.ellipse(x, y, 17, 24, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#3d8fc3';
    ctx.beginPath();
    ctx.ellipse(x - 7, y + 5, 8, 17, 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f4d35e';
    ctx.beginPath();
    ctx.arc(x + 3, y - 13, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f08a4b';
    ctx.beginPath();
    ctx.moveTo(x + 12, y - 15);
    ctx.lineTo(x + 25, y - 9);
    ctx.lineTo(x + 12, y - 6);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#162127';
    ctx.beginPath();
    ctx.arc(x + 6, y - 17, 2.5, 0, Math.PI * 2);
    ctx.fill();
    this.labelOn(ctx, '말 따라 하는 앵무새', x, y - 40, '#9fe7b0', 13, 700);
    ctx.restore();
  }

  private drawDomino(ctx: CanvasRenderingContext2D, d: DominoView, index: number): void {
    ctx.save();
    ctx.translate(d.x, d.y);
    ctx.rotate(d.angle);
    ctx.shadowColor = 'rgba(0,0,0,0.32)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = BOOK_COLORS[index % BOOK_COLORS.length];
    ctx.fillRect(-d.w / 2, -d.h / 2, d.w, d.h);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = 'rgba(255,255,255,0.34)';
    ctx.fillRect(-d.w / 2 + 3, -d.h / 2 + 4, 2, d.h - 8);
    ctx.strokeStyle = '#251c1c';
    ctx.lineWidth = 2;
    ctx.strokeRect(-d.w / 2, -d.h / 2, d.w, d.h);
    ctx.restore();
  }

  private drawBook(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.save();
    const hover = this.motion.reducedMotion ? 0 : Math.sin(this.timeSec * 3.4 + x * 0.01) * 2.5;
    ctx.translate(x, y + hover);
    ctx.rotate(-0.14 + (this.motion.reducedMotion ? 0 : Math.sin(this.timeSec * 2 + x) * 0.025));
    ctx.shadowColor = 'rgba(0,0,0,0.42)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 5;
    this.roundRect(ctx, -17, -13, 34, 26, 4, '#d9545d', '#ff8b83', 2);
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#f6e7c1';
    ctx.fillRect(-12, -9, 25, 18);
    ctx.fillStyle = '#e8d4aa';
    ctx.fillRect(-12, 6, 25, 3);
    ctx.fillStyle = '#d9545d';
    ctx.fillRect(-15, -10, 5, 20);
    ctx.restore();
    this.labelOn(ctx, '100', x, y - 25, '#ffd36b', 12, 800);
  }

  private drawGlobe(ctx: CanvasRenderingContext2D, g: GlobeView, cfg: GameConfig): void {
    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 7;
    const grad = ctx.createRadialGradient(-9, -12, 3, 0, 0, 30);
    grad.addColorStop(0, '#fff3a1');
    grad.addColorStop(0.35, '#e9b93f');
    grad.addColorStop(1, '#a9671f');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, -4, 29, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#fff0a1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, -4, 13, 28, this.motion.reducedMotion ? 0 : Math.sin(this.timeSec * 0.9) * 0.16, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, -4, 28, 11, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#7b4a20';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, -4, 35, -1.35, 1.35);
    ctx.stroke();
    ctx.fillStyle = '#8e5426';
    ctx.fillRect(-4, 25, 8, 17);
    ctx.beginPath();
    ctx.ellipse(0, 43, 23, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    this.labelOn(ctx, '황금 지구본 · 500', g.x, g.y - 52, '#ffe073', 14, 900);
    if (!g.held && (g.inLiftZoneCount > 0 || g.holdProgress > 0)) {
      const progress = Math.max(0, Math.min(1, g.holdProgress));
      this.roundRect(ctx, g.x - 76, g.y + 58, 152, 14, 7, '#142024', '#6f4e39', 1);
      this.roundRect(ctx, g.x - 73, g.y + 61, 146 * progress, 8, 4, '#ff666d');
      this.labelOn(
        ctx,
        `${g.requiredPlayers}명만 고함 유지 · ${Math.min(g.inLiftZoneCount, g.requiredPlayers)}/${g.requiredPlayers} · 나머지는 미끼`,
        g.x,
        g.y + 91,
        g.inLiftZoneCount >= g.requiredPlayers ? '#ff8b8f' : '#f6d789',
        13,
        800,
      );
    } else if (g.held) {
      this.labelOn(ctx, '운반 중 · 운반자만 말 이상 유지!', g.x, g.y + 72, '#ff8b8f', 13, 900);
    }
  }

  private queueNoiseRings(state: RenderState, cfg: GameConfig, dtSec: number): void {
    const selfIsSeeker = state.mode === 'shift' && state.players.some((player) => player.self && player.role === 'seeker');
    if (selfIsSeeker && !this.wasSelfSeeker) {
      // Remove exact-position runner rings left over from the previous role. The seeker receives
      // direction-only hearing cues instead, while their own red danger ring remains public.
      this.rings = this.rings.filter((ring) => ring.discrete);
      this.ringTimers.clear();
    }
    this.wasSelfSeeker = selfIsSeeker;
    for (const p of state.players) {
      if (selfIsSeeker && p.role === 'runner') {
        this.ringTimers.delete(p.id);
        continue;
      }
      const t = (this.ringTimers.get(p.id) ?? 0) - dtSec;
      if (t <= 0 && p.v > 0.03) {
        this.rings.push({
          x: p.x,
          y: p.y,
          r0: cfg.world.playerRadius + 4,
          r1: noiseRange(p.v, cfg),
          age: 0,
          life: 0.95,
          color: p.role === 'seeker' ? '#ff4759' : BAND_COLOR[p.band],
          discrete: false,
        });
        this.ringTimers.set(p.id, 0.3);
      } else {
        this.ringTimers.set(p.id, t);
      }
    }
    for (const pulse of state.pulses) {
      if (pulse.spawned) continue;
      pulse.spawned = true;
      const pulseColor = pulse.kind === 'squawk' ? '#ffe36e' : pulse.loudness >= 0.9 ? '#ff5863' : '#f3b84b';
      this.rings.push({
        x: pulse.x,
        y: pulse.y,
        r0: 12,
        r1: noiseRange(pulse.loudness, cfg),
        age: 0,
        life: 1.25,
        color: pulseColor,
        discrete: true,
      });
      this.burst(pulse.x, pulse.y, pulseColor, pulse.kind === 'drop' ? 22 : 12, 100 + pulse.loudness * 110);
      if (pulse.loudness >= 0.9) this.shake(pulse.kind === 'drop' ? 13 : 7, 0.3);
    }
  }

  private drawNoiseRings(ctx: CanvasRenderingContext2D, dtSec: number): void {
    this.rings = this.rings.filter((ring) => (ring.age += dtSec) < ring.life);
    for (const ring of this.rings) {
      const k = ring.age / ring.life;
      const radius = ring.r0 + (ring.r1 - ring.r0) * (1 - Math.pow(1 - k, 1.65));
      ctx.save();
      ctx.strokeStyle = ring.color;
      if (!ring.discrete) ctx.setLineDash([14, 8]);
      // Avoid shadowBlur on world-scale arcs. Chromium may allocate a giant shadow tile for an
      // off-screen ring and flash black GPU rectangles; a broad translucent stroke is equivalent.
      ctx.globalAlpha = (1 - k) * (ring.discrete ? 0.2 : 0.12);
      ctx.lineWidth = ring.discrete ? 13 - 3 * k : 9 - 2 * k;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = (1 - k) * (ring.discrete ? 0.88 : 0.62);
      ctx.lineWidth = ring.discrete ? 6 - 2 * k : 4 - 1.5 * k;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private updateEffects(state: RenderState, dtSec: number, radius: number): void {
    this.shakeTime = Math.max(0, this.shakeTime - dtSec);
    if (this.shakeTime <= 0) {
      this.shakeStrength = 0;
      this.shakeDuration = 0;
    }

    for (const particle of this.particles) {
      particle.age += dtSec;
      particle.x += particle.vx * dtSec;
      particle.y += particle.vy * dtSec;
      particle.vx *= Math.exp(-dtSec * 2.5);
      particle.vy = particle.vy * Math.exp(-dtSec * 2.1) + 58 * dtSec;
      particle.rotation += particle.spin * dtSec;
    }
    this.particles = this.particles.filter((particle) => particle.age < particle.life).slice(-180);

    for (const image of this.afterimages) image.age += dtSec;
    this.afterimages = this.afterimages.filter((image) => image.age < image.life).slice(-50);
    const activeAnnouncement = this.announcements[0];
    if (activeAnnouncement) {
      activeAnnouncement.age += dtSec;
      if (activeAnnouncement.age >= activeAnnouncement.life) this.announcements.shift();
    }

    if (this.motion.reducedMotion) return;
    for (const player of state.players) {
      const speed = Math.hypot(player.vx, player.vy);
      const remaining = (this.trailTimers.get(player.id) ?? 0) - dtSec;
      if (remaining <= 0 && (speed > 300 || player.band === 'shout')) {
        const angle = speed > 8 ? Math.atan2(player.vy, player.vx) + Math.PI / 2 : 0;
        const color = player.bot ? '#7e95aa' : PLAYER_COLORS[this.hash(player.id) % PLAYER_COLORS.length];
        this.afterimages.push({
          x: player.x,
          y: player.y,
          angle,
          radius,
          color,
          age: 0,
          life: 0.28,
        });
        this.trailTimers.set(player.id, 0.055);
      } else {
        this.trailTimers.set(player.id, remaining);
      }
    }
  }

  private drawAfterimages(ctx: CanvasRenderingContext2D): void {
    for (const image of this.afterimages) {
      const k = image.age / image.life;
      ctx.save();
      ctx.globalAlpha = (1 - k) * 0.28;
      ctx.translate(image.x, image.y);
      ctx.rotate(image.angle);
      ctx.fillStyle = image.color;
      this.capsulePath(ctx, image.radius * (1 - k * 0.16));
      ctx.fill();
      ctx.restore();
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const particle of this.particles) {
      const k = particle.age / particle.life;
      ctx.save();
      ctx.translate(particle.x, particle.y);
      ctx.rotate(particle.rotation);
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.fillStyle = particle.color;
      ctx.fillRect(-particle.size / 2, -particle.size / 3, particle.size, particle.size * 0.66);
      ctx.restore();
    }
  }

  private drawWorldLighting(ctx: CanvasRenderingContext2D): void {
    const lights = [
      { x: 280, y: 250, radius: 250, color: 'rgba(255,203,101,0.15)' },
      { x: 1145, y: 750, radius: 230, color: 'rgba(255,219,139,0.12)' },
      { x: 1305, y: 880, radius: 230, color: 'rgba(255,219,139,0.12)' },
      { x: 2150, y: 260, radius: 280, color: 'rgba(113,225,234,0.14)' },
      { x: 2160, y: 1430, radius: 300, color: 'rgba(103,228,165,0.14)' },
    ];
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (const light of lights) {
      const pulse = this.motion.reducedMotion ? 1 : 0.96 + Math.sin(this.timeSec * 2.1 + light.x) * 0.04;
      const gradient = ctx.createRadialGradient(light.x, light.y, 0, light.x, light.y, light.radius * pulse);
      gradient.addColorStop(0, light.color);
      gradient.addColorStop(0.55, light.color.replace(/0\.1[24-5]\)/, '0.055)'));
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(light.x, light.y, light.radius * pulse, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawAmbientDust(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.fillStyle = '#e7dbc1';
    for (let i = 0; i < 28; i++) {
      const speed = this.motion.reducedMotion ? 0 : this.timeSec * (2.5 + (i % 4));
      const x = (i * 173 + speed * 3.2) % (this.viewW + 80) - 40;
      const drift = this.motion.reducedMotion ? 0 : Math.sin(i * 1.7 + this.timeSec) * 12;
      const y = (i * 97 + speed + drift) % (this.viewH + 60) - 30;
      ctx.globalAlpha = 0.04 + (i % 5) * 0.012;
      ctx.beginPath();
      ctx.arc(x, y, 0.7 + (i % 3) * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawDangerFrame(
    ctx: CanvasRenderingContext2D,
    state: RenderState,
    self: PlayerView | undefined,
  ): void {
    if (!self) return;
    const threat = state.mode === 'shift'
      ? self.role === 'runner'
        ? state.players.find((player) => player.role === 'seeker') ?? null
        : null
      : state.librarian?.mode === 'INVESTIGATE'
        ? state.librarian
        : null;
    if (!threat) return;
    const distance = Math.hypot(self.x - threat.x, self.y - threat.y);
    const danger = Math.max(0, 1 - distance / (state.mode === 'shift' ? 430 : 520));
    if (danger <= 0) return;
    const pulse = this.motion.reducedMotion ? 1 : 0.72 + Math.sin(this.timeSec * 8) * 0.28;
    ctx.save();
    ctx.globalAlpha = danger * pulse * 0.48;
    const gradient = ctx.createRadialGradient(
      this.viewW / 2,
      this.viewH / 2,
      Math.min(this.viewW, this.viewH) * 0.28,
      this.viewW / 2,
      this.viewH / 2,
      Math.max(this.viewW, this.viewH) * 0.68,
    );
    gradient.addColorStop(0, 'rgba(255,69,82,0)');
    gradient.addColorStop(1, 'rgba(255,50,66,0.72)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, this.viewW, this.viewH);
    ctx.restore();
  }

  private drawHearingSignals(
    ctx: CanvasRenderingContext2D,
    state: RenderState,
    self: PlayerView | undefined,
  ): void {
    if (state.mode !== 'shift' || self?.role !== 'seeker') return;
    const baseRadius = Math.min(this.viewW, this.viewH) * 0.22;
    for (const signal of state.hearingSignals) {
      const progress = Math.max(0, Math.min(1, signal.age / Math.max(0.001, signal.life)));
      const alpha = 1 - progress;
      const intensity = Math.max(0, Math.min(1, signal.intensity));
      const angle = Math.atan2(signal.dy, signal.dx);
      const radius = baseRadius + (this.motion.reducedMotion ? 0 : progress * 18);
      const arcs = 1 + Math.floor(intensity * 2.99);
      ctx.save();
      ctx.translate(this.viewW / 2, this.viewH / 2);
      ctx.rotate(angle);
      ctx.globalAlpha = alpha * (0.55 + intensity * 0.4);

      const wedge = ctx.createRadialGradient(0, 0, radius * 0.15, 0, 0, radius + 34);
      wedge.addColorStop(0, 'rgba(255,190,92,0)');
      wedge.addColorStop(1, `rgba(255,157,79,${0.08 + intensity * 0.1})`);
      ctx.fillStyle = wedge;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, radius + 30, -0.48, 0.48);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#ffb064';
      ctx.lineCap = 'round';
      for (let index = 0; index < arcs; index++) {
        ctx.globalAlpha = alpha * (0.92 - index * 0.16);
        ctx.lineWidth = 5 - index * 0.7;
        ctx.beginPath();
        ctx.arc(0, 0, radius + index * 13, -0.38, 0.38);
        ctx.stroke();
      }
      ctx.globalAlpha = alpha;
      ctx.rotate(-angle);
      ctx.font = '22px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('👂', Math.cos(angle) * (radius - 18), Math.sin(angle) * (radius - 18));
      ctx.restore();
    }
  }

  private drawAnnouncements(ctx: CanvasRenderingContext2D): void {
    if (this.announcements.length === 0) return;
    const announcement = this.announcements[0];
    const enter = Math.min(1, announcement.age * 7);
    const exit = Math.min(1, (announcement.life - announcement.age) * 5);
    const alpha = Math.max(0, Math.min(enter, exit));
    const lift = this.motion.reducedMotion ? 0 : (1 - enter) * 16;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(this.viewW / 2, Math.max(175, this.viewH * 0.24) + lift);
    ctx.font = '1000 34px system-ui, sans-serif';
    const titleWidth = ctx.measureText(announcement.title).width;
    const width = Math.max(260, titleWidth + 72);
    this.roundRect(ctx, -width / 2, -41, width, announcement.subtitle ? 82 : 64, 22, 'rgba(8,17,24,0.9)', announcement.color, 2);
    this.labelOn(ctx, announcement.title, 0, 3, announcement.color, 28, 1000);
    if (announcement.subtitle) this.labelOn(ctx, announcement.subtitle, 0, 29, '#d7e1e4', 12, 750);
    ctx.restore();
  }

  private drawPlayer(ctx: CanvasRenderingContext2D, p: PlayerView, radius: number): void {
    const speed = Math.hypot(p.vx, p.vy);
    const angle = speed > 8 ? Math.atan2(p.vy, p.vx) + Math.PI / 2 : 0;
    const seeker = p.role === 'seeker';
    const bodyColor = seeker ? '#b92e48' : p.bot ? '#7e95aa' : PLAYER_COLORS[this.hash(p.id) % PLAYER_COLORS.length];
    ctx.save();
    ctx.translate(p.x, p.y);

    ctx.fillStyle = 'rgba(1,8,12,0.4)';
    ctx.beginPath();
    ctx.ellipse(0, radius * 0.6, radius * 0.9, radius * 0.52, 0, 0, Math.PI * 2);
    ctx.fill();

    if (p.self) {
      ctx.strokeStyle = seeker ? '#ff95a0' : 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(0, 0, radius + 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (p.tagImmuneRemainSec > 0) {
      const immunityPulse = this.motion.reducedMotion ? 1 : 0.82 + Math.sin(this.timeSec * 7) * 0.18;
      ctx.globalAlpha = immunityPulse;
      ctx.strokeStyle = '#70dfb2';
      ctx.lineWidth = 3;
      ctx.setLineDash([3, 5]);
      ctx.beginPath();
      ctx.arc(0, 0, radius + 13, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    ctx.rotate(angle);
    const stride = this.motion.reducedMotion
      ? 0
      : Math.sin(this.timeSec * (9 + Math.min(8, speed * 0.025)) + this.hash(p.id)) * Math.min(1, speed / 220);
    const voiceSquash = this.motion.reducedMotion ? 0 : p.v * Math.sin(this.timeSec * 7 + this.hash(p.id)) * 0.018;
    ctx.scale(1 + stride * 0.055 + voiceSquash, 1 - stride * 0.045 - voiceSquash);
    ctx.shadowColor = seeker ? '#ff4057' : BAND_COLOR[p.band];
    ctx.shadowBlur = p.band === 'silence' ? 0 : 10 + p.v * 12;
    const bodyGrad = ctx.createLinearGradient(-radius, -radius, radius, radius);
    bodyGrad.addColorStop(0, this.mix(bodyColor, '#ffffff', seeker ? 0.18 : 0.3));
    bodyGrad.addColorStop(1, this.mix(bodyColor, '#071014', seeker ? 0.48 : 0.22));
    ctx.fillStyle = bodyGrad;
    if (seeker) {
      // The player-controlled librarian keeps the same collision size, but reads instantly as
      // the red "return-duty" silhouette even in a busy streamer capture.
      ctx.beginPath();
      ctx.moveTo(0, -radius * 1.22);
      ctx.bezierCurveTo(radius * 0.92, -radius, radius * 1.12, radius * 0.7, radius * 1.3, radius * 1.22);
      ctx.quadraticCurveTo(0, radius * 1.62, -radius * 1.3, radius * 1.22);
      ctx.bezierCurveTo(-radius * 1.12, radius * 0.7, -radius * 0.92, -radius, 0, -radius * 1.22);
      ctx.closePath();
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = '#ff7482';
      ctx.lineWidth = p.band === 'shout' ? 4 : 3;
      ctx.stroke();
      ctx.fillStyle = '#f0c3aa';
      ctx.beginPath();
      ctx.arc(0, -radius * 0.72, radius * 0.56, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#341923';
      ctx.lineWidth = 1.8;
      for (const ex of [-radius * 0.22, radius * 0.22]) {
        ctx.beginPath();
        ctx.arc(ex, -radius * 0.76, radius * 0.17, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(-radius * 0.05, -radius * 0.76);
      ctx.lineTo(radius * 0.05, -radius * 0.76);
      ctx.stroke();
      this.roundRect(ctx, -radius * 0.55, radius * 0.08, radius * 1.1, radius * 0.52, 3, '#f2dfc0', '#6d2434', 1.5);
      this.labelOn(ctx, '당번', 0, radius * 0.44, '#a8223b', Math.max(8, radius * 0.48), 1000);
    } else {
      this.capsulePath(ctx, radius);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = BAND_COLOR[p.band];
      ctx.lineWidth = p.band === 'shout' ? 4 : 3;
      ctx.stroke();
      this.drawGooglyEyes(ctx, p, radius, speed);
    }

    if (p.carrying === 'book') {
      ctx.fillStyle = '#d9545d';
      this.roundRect(ctx, radius * 0.38, -radius * 0.2, 12, 17, 3, '#d9545d', '#ffd0b6', 1);
    } else if (p.carrying === 'globe') {
      ctx.fillStyle = '#f1bf48';
      ctx.beginPath();
      ctx.arc(0, radius + 9, 8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    const suffix = p.bot ? ' · BOT' : p.self ? ' · 나' : '';
    const roleSuffix = seeker ? ' · 반납 당번' : p.tagImmuneRemainSec > 0 ? ` · 면역 ${Math.ceil(p.tagImmuneRemainSec)}초` : '';
    this.tag(
      ctx,
      `${p.name}${suffix}${roleSuffix}`,
      p.x,
      p.y - radius - (seeker ? 27 : 17),
      seeker ? '#ffd9dd' : p.tagImmuneRemainSec > 0 ? '#a5f1d1' : p.self ? '#eefaff' : '#c2d0d4',
      seeker ? '#7f1d31' : p.tagImmuneRemainSec > 0 ? '#17483d' : p.self ? '#22566b' : '#19262b',
    );
  }

  private drawGooglyEyes(ctx: CanvasRenderingContext2D, p: PlayerView, radius: number, speed: number): void {
    const wobble = this.motion.reducedMotion
      ? 0
      : Math.sin(this.eyeWobble + this.hash(p.id)) * Math.min(1, speed / 250) * 2.3;
    for (const side of [-1, 1]) {
      const ex = side * radius * 0.38;
      const ey = -radius * 0.43;
      ctx.fillStyle = '#fffdf4';
      ctx.beginPath();
      ctx.arc(ex, ey, radius * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#1b2529';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#10191d';
      ctx.beginPath();
      ctx.arc(ex + wobble * side * 0.35, ey - radius * 0.11 + wobble * 0.3, radius * 0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(ex + wobble * side * 0.35 - 1, ey - radius * 0.14 + wobble * 0.3, 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawLibrarian(ctx: CanvasRenderingContext2D, librarian: LibrarianView): void {
    const alert = librarian.mode === 'INVESTIGATE';
    ctx.save();
    const hover = this.motion.reducedMotion ? 0 : Math.sin(this.timeSec * 3.2) * 2.2;
    const alarmJitter = alert && !this.motion.reducedMotion ? Math.sin(this.timeSec * 31) * 1.4 : 0;
    ctx.translate(librarian.x + alarmJitter, librarian.y + hover);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(0, 22, 30, 14, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowColor = alert ? '#ff4e5c' : 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = alert ? 20 : 8;
    const dress = ctx.createLinearGradient(-26, -26, 26, 34);
    dress.addColorStop(0, alert ? '#c83e54' : '#873e5b');
    dress.addColorStop(1, '#3b1831');
    ctx.fillStyle = dress;
    ctx.beginPath();
    ctx.moveTo(0, -31);
    ctx.bezierCurveTo(28, -28, 31, 4, 37, 31);
    ctx.bezierCurveTo(16, 41, -16, 41, -37, 31);
    ctx.bezierCurveTo(-31, 4, -28, -28, 0, -31);
    ctx.closePath();
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = alert ? '#ff7e88' : '#bd7188';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#efc8ad';
    ctx.beginPath();
    ctx.arc(0, -22, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#5c3541';
    ctx.beginPath();
    ctx.arc(0, -36, 14, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -47, 9, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#2c2730';
    ctx.lineWidth = 2;
    for (const ex of [-7, 7]) {
      ctx.beginPath();
      ctx.arc(ex, -23, 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#202329';
      ctx.beginPath();
      ctx.arc(ex, -23, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(-1, -23);
    ctx.lineTo(1, -23);
    ctx.stroke();
    ctx.strokeStyle = '#8b3948';
    ctx.beginPath();
    if (alert) ctx.arc(0, -13, 5, 0, Math.PI);
    else {
      ctx.moveTo(-5, -13);
      ctx.lineTo(5, -13);
    }
    ctx.stroke();
    ctx.restore();

    this.tag(ctx, '미스 쉿', librarian.x, librarian.y - 69, alert ? '#ffd7da' : '#e7bdca', alert ? '#8d2738' : '#4a2737');
    if (alert) this.labelOn(ctx, '?!', librarian.x + 35, librarian.y - 42, '#ff6b74', 24, 1000);
  }

  private drawPulseWords(ctx: CanvasRenderingContext2D, pulses: PulseView[]): void {
    for (const pulse of pulses) {
      const label = pulse.kind === 'squawk' ? 'SQUAWK!' : pulse.kind === 'domino' ? 'CLATTER!' : pulse.kind.includes('drop') ? '쿵!' : '';
      if (!label) continue;
      const k = Math.min(1, pulse.age / 1.2);
      ctx.save();
      ctx.globalAlpha = 1 - k;
      ctx.translate(pulse.x, pulse.y - 35 - (this.motion.reducedMotion ? 0 : 28 * k));
      ctx.rotate(this.motion.reducedMotion ? 0 : pulse.kind === 'squawk' ? -0.12 : 0.08);
      this.labelOn(ctx, label, 0, 0, pulse.kind === 'squawk' ? '#ffe66d' : '#ff8b75', pulse.kind === 'squawk' ? 24 : 19, 1000);
      ctx.restore();
    }
  }

  private drawObjectivePointers(ctx: CanvasRenderingContext2D, state: RenderState, camX: number, camY: number): void {
    if (state.mode === 'shift' && state.players.some((player) => player.self && player.role === 'seeker')) return;
    const targets: Array<{ x: number; y: number; label: string; color: string }> = [];
    if (state.globe && !state.globe.banked) targets.push({ x: state.globe.x, y: state.globe.y, label: '지구본', color: '#ffd86a' });
    targets.push({
      x: exitZone.x + exitZone.w / 2,
      y: exitZone.y + exitZone.h / 2,
      label: '반납 트럭',
      color: '#6fe2a5',
    });
    for (const target of targets) {
      const sx = target.x - camX;
      const sy = target.y - camY;
      if (sx > 52 && sx < this.viewW - 52 && sy > 130 && sy < this.viewH - 52) continue;
      const centerX = this.viewW / 2;
      const centerY = this.viewH / 2;
      const dx = sx - centerX;
      const dy = sy - centerY;
      const len = Math.max(1, Math.hypot(dx, dy));
      const nx = dx / len;
      const ny = dy / len;
      const maxX = this.viewW / 2 - 76;
      const maxY = this.viewH / 2 - 76;
      const scale = Math.min(maxX / Math.max(0.001, Math.abs(nx)), maxY / Math.max(0.001, Math.abs(ny)));
      const px = centerX + nx * scale;
      const py = Math.max(142, centerY + ny * scale);
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(Math.atan2(ny, nx));
      ctx.fillStyle = target.color;
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.lineTo(-4, -11);
      ctx.lineTo(-4, 11);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      this.tag(ctx, target.label, px - nx * 48, py - ny * 28, target.color, 'rgba(9,19,23,0.88)');
    }
  }

  private drawVignette(ctx: CanvasRenderingContext2D): void {
    const gradient = ctx.createRadialGradient(
      this.viewW / 2,
      this.viewH / 2,
      Math.min(this.viewW, this.viewH) * 0.22,
      this.viewW / 2,
      this.viewH / 2,
      Math.max(this.viewW, this.viewH) * 0.72,
    );
    gradient.addColorStop(0, 'rgba(3,10,14,0)');
    gradient.addColorStop(1, 'rgba(2,7,11,0.48)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, this.viewW, this.viewH);
  }

  private drawParrotCountdown(ctx: CanvasRenderingContext2D, remainSec: number): void {
    const text = `앵무새가 기억했다 · ${Math.max(0, Math.ceil(remainSec))}초 후 재생`;
    ctx.save();
    ctx.font = '800 14px system-ui, sans-serif';
    const width = ctx.measureText(text).width + 58;
    this.roundRect(ctx, this.viewW / 2 - width / 2, 114, width, 38, 19, 'rgba(43,31,55,0.94)', '#b98fe0', 2);
    ctx.fillStyle = '#ffe36e';
    ctx.font = '20px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('🦜', this.viewW / 2 - width / 2 + 14, 140);
    this.labelOn(ctx, text, this.viewW / 2 + 10, 139, '#ead8fa', 14, 800);
    ctx.restore();
  }

  private drawArrestStamp(ctx: CanvasRenderingContext2D, t: number, kind: 'arrest' | 'seeker'): void {
    const slam = this.motion.reducedMotion ? 1 : Math.min(1, t * 5);
    const scale = 2.6 - 1.75 * (1 - Math.pow(1 - slam, 3));
    const alpha = t < 0.85 ? 1 : Math.max(0, 1 - (t - 0.85) / 0.15);
    ctx.save();
    ctx.fillStyle = `rgba(18,4,8,${0.28 * alpha})`;
    ctx.fillRect(0, 0, this.viewW, this.viewH);
    ctx.translate(this.viewW / 2, this.viewH / 2);
    ctx.rotate(-0.11 - Math.sin(slam * Math.PI) * 0.03);
    ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;
    ctx.shadowColor = 'rgba(59,0,7,0.55)';
    ctx.shadowBlur = 20;
    ctx.strokeStyle = '#e33a47';
    ctx.lineWidth = 7;
    this.roundRect(ctx, -148, -75, 296, 150, 12, 'rgba(76,6,15,0.08)', '#e33a47', 7);
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#e33a47';
    ctx.lineWidth = 2;
    ctx.strokeRect(-137, -64, 274, 128);
    ctx.fillStyle = '#e33a47';
    ctx.font = '1000 74px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(kind === 'seeker' ? '당 번' : '반 납', 0, 23);
    ctx.font = '900 14px system-ui, sans-serif';
    ctx.letterSpacing = '4px';
    ctx.fillText(kind === 'seeker' ? 'LIBRARIAN ON DUTY' : 'RETURNED TO ENTRANCE', 0, 52);
    ctx.restore();
  }

  private zoneLabel(
    ctx: CanvasRenderingContext2D,
    title: string,
    subtitle: string,
    x: number,
    y: number,
    color: string,
  ): void {
    ctx.textAlign = 'center';
    ctx.fillStyle = color;
    ctx.font = '900 18px system-ui, sans-serif';
    ctx.fillText(title, x, y);
    ctx.fillStyle = 'rgba(220,235,235,0.58)';
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillText(subtitle, x, y + 18);
  }

  private tag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, background: string): void {
    ctx.save();
    ctx.font = '800 12px system-ui, sans-serif';
    const width = ctx.measureText(text).width + 18;
    this.roundRect(ctx, x - width / 2, y - 15, width, 22, 11, background, 'rgba(255,255,255,0.12)', 1);
    this.labelOn(ctx, text, x, y, color, 12, 800);
    ctx.restore();
  }

  private labelOn(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    color: string,
    size: number,
    weight = 700,
  ): void {
    ctx.save();
    ctx.font = `${weight} ${size}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2, size * 0.2);
    ctx.strokeStyle = 'rgba(4,10,13,0.82)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    radius: number,
    fill: string,
    stroke?: string,
    lineWidth = 1,
  ): void {
    if (w <= 0 || h <= 0) return;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.min(radius, w / 2, h / 2));
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  private capsulePath(ctx: CanvasRenderingContext2D, radius: number): void {
    ctx.beginPath();
    ctx.roundRect(-radius * 0.78, -radius, radius * 1.56, radius * 2, radius * 0.72);
  }

  private hash(value: string): number {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
    return hash >>> 0;
  }

  private mix(a: string, b: string, amount: number): string {
    const parse = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    const aa = parse(a);
    const bb = parse(b);
    return `rgb(${aa.map((v, i) => Math.round(v + (bb[i] - v) * amount)).join(',')})`;
  }
}
