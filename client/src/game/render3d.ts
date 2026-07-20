// three.js 3D renderer: same public API as the 2D Renderer, driven by the same RenderState.
// Gameplay stays a top-down 2D sim: world (x, y) maps to 3D (x, elevation, z=y).
// Purchased GLB models (client/public/models/<name>.glb, see models.ts) replace primitive
// placeholders automatically; until then everything renders as tinted capsule/box primitives
// with the googly-eye comedy intact. A transparent 2D overlay canvas on top carries all text
// (labels, bubbles, popups, gauges) and screen effects (vignette, countdown, stamp) so the
// stream-readability layer is identical to the 2D build.
import * as THREE from 'three';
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
import type { MapId } from '../../../shared/map';
import { Models, collectRig, stepWalkCycle, type ModelName, type CharacterRig } from './models';
import { PLAYER_COLOR_NAMES } from './assets';
import type { RenderState, PlayerView, PulseView } from './render';

const BAND_COLOR: Record<Band, string> = {
  silence: '#8a8a92',
  whisper: '#5fb85f',
  talk: '#e0a03c',
  shout: '#e05050',
};

const BUBBLES: Record<Band, string[]> = {
  silence: [],
  whisper: ['소곤소곤', '쉿...', '작게'],
  talk: ['말말말', '종알종알', '영차'],
  shout: ['으아아!!', '꽉 잡아!', '뛰어!!', '영차!!!'],
};

function dampAngle(current: number, target: number, lambda: number, dtSec: number): number {
  const delta = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + delta * (1 - Math.exp(-lambda * dtSec));
}

interface Ring {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  r0: number;
  r1: number;
  age: number;
  life: number;
}

interface Popup {
  x: number;
  y: number; // world 2D
  text: string;
  color: string;
  size: number;
  age: number;
  life: number;
}

interface Burst {
  mesh: THREE.Mesh;
  vx: number;
  vz: number;
  vh: number;
  age: number;
  life: number;
}

interface FloorStamp {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
}

interface PlayerRig {
  group: THREE.Group;
  isModel: boolean;
  modelName: ModelName;
  body?: THREE.Mesh;
  bodyMat?: THREE.MeshLambertMaterial;
  pupils?: THREE.Mesh[];
  mouth?: THREE.Mesh;
  walk?: CharacterRig | null; // procedural stride bones (model rigs only)
  yaw: number;
  stridePhase: number;
  speedSmooth: number;
}

interface MapDecorSpec {
  id: string;
  name: ModelName;
  size: number;
  x: number;
  z: number;
  y?: number;
  yaw?: number;
}

export class Renderer3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private overlay: HTMLCanvasElement;
  private octx: CanvasRenderingContext2D;
  private onResize: (() => void) | null = null;
  private models = new Models();

  private clock = 0;
  private shakeMag = 0;
  private rings: Ring[] = [];
  private ringTimers = new Map<string, number>();
  private spawnedPulses = new WeakSet<PulseView>();
  private popups: Popup[] = [];
  private bursts: Burst[] = [];
  private floorStamps: FloorStamp[] = [];
  private screenStamps: Array<{ x: number; y: number; age: number }> = [];
  private targetPixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  private fpsEma = 60;
  private lowFpsSec = 0;
  private highFpsSec = 0;
  private qualityNoticeSec = 0;
  private mapDecorSpecs: MapDecorSpec[] = [];
  private mapDecorPlaced = new Set<string>();

  private players = new Map<string, PlayerRig>();
  private librarian: THREE.Group | null = null;
  private libBodyMat: THREE.MeshLambertMaterial | null = null;
  private libLight: THREE.PointLight | null = null;
  private libModelTried = false;
  private libYaw = 0;
  private libSpeedSmooth = 0;
  private bookMeshes: THREE.Object3D[] = [];
  private bookIsModel = false;
  private globeGroup: THREE.Group | null = null;
  private globeIsModel = false;
  private vaseGroups: Array<{ intact: THREE.Object3D; broken: THREE.Object3D; pedestal: THREE.Object3D }> = [];
  private vaseIsModel = false;
  private doorPlaced = false;
  private dominoMeshes: THREE.Mesh[] = [];
  private parrotObj: THREE.Object3D | null = null;
  private shelfPlaceholders: Array<{
    obj: THREE.Object3D;
    extra: THREE.Object3D | null;
    rect: { x: number; y: number; w: number; h: number };
    kind: 'bookshelf' | 'table';
    isModel: boolean;
  }> = [];
  private stampTexture: THREE.CanvasTexture;
  private camPos = new THREE.Vector3(MAP_W / 2, 640, MAP_H / 2 + 420);
  private ringGeo = new THREE.RingGeometry(0.94, 1, 48);

  constructor(private canvas: HTMLCanvasElement, private mapId: MapId = 'library') {
    this.mapDecorSpecs = this.makeMapDecorSpecs(mapId);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(this.targetPixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // warm night-library mood; never pure black (the void reads as "unfinished")
    this.scene.background = new THREE.Color('#2a1f18');
    this.scene.fog = new THREE.Fog('#2a1f18', 2700, 5600);
    this.camera = new THREE.PerspectiveCamera(55, 1, 10, 7000);

    // transparent overlay canvas: all text + screen effects live here (identical to 2D build)
    this.overlay = document.createElement('canvas');
    this.overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:2;';
    canvas.parentElement?.appendChild(this.overlay);
    this.octx = this.overlay.getContext('2d')!;

    const resize = () => {
      // updateStyle=true: canvas is a replaced element, so inset:0 alone will not stretch it.
      this.targetPixelRatio = Math.min(this.targetPixelRatio, Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setPixelRatio(this.targetPixelRatio);
      this.renderer.setSize(window.innerWidth, window.innerHeight, true);
      this.overlay.width = window.innerWidth;
      this.overlay.height = window.innerHeight;
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
    };
    this.onResize = resize;
    resize();
    window.addEventListener('resize', resize);

    // lights: warm library ambience + key light + a grid of "reading lamps" pooling warm light
    this.scene.add(new THREE.HemisphereLight('#fff0d5', '#5d4636', 2.05));
    const key = new THREE.DirectionalLight('#fff2dd', 2.15);
    key.position.set(-520, 920, 520);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -1800;
    key.shadow.camera.right = 1800;
    key.shadow.camera.top = 1600;
    key.shadow.camera.bottom = -1600;
    key.shadow.camera.near = 80;
    key.shadow.camera.far = 2600;
    this.scene.add(key);
    const fill = new THREE.DirectionalLight('#9fc8ff', 0.65);
    fill.position.set(900, 500, -700);
    this.scene.add(fill);
    for (let lx = 400; lx < MAP_W; lx += 800) {
      for (let lz = 400; lz < MAP_H; lz += 800) {
        const lamp = new THREE.PointLight('#ffd7a0', 1.15, 980, 1.55);
        lamp.position.set(lx, 260, lz);
        this.scene.add(lamp);
      }
    }

    this.stampTexture = this.makeStampTexture();
    this.buildStaticWorld();
    // debug hooks for headless inspection (harmless in production)
    (window as unknown as Record<string, unknown>).__r3d = this;
    (window as unknown as Record<string, unknown>).__THREE = THREE;
  }

  // ---------- public API (mirrors 2D Renderer) ----------

  addShake(mag: number): void {
    this.shakeMag = Math.min(26, this.shakeMag + mag);
  }

  addPopup(x: number, y: number, text: string, color: string, size = 20): void {
    this.popups.push({ x, y, text, color, size, age: 0, life: 1.6 });
  }

  animationDebugState(): { modelCharacters: number; walkRigs: number; maxPhaseError: number } {
    const rigs = [...this.players.values()];
    const walkRigs = rigs.filter((rig) => rig.walk);
    return {
      modelCharacters: rigs.filter((rig) => rig.isModel).length,
      walkRigs: walkRigs.length,
      maxPhaseError: walkRigs.reduce(
        (max, rig) => Math.max(max, Math.abs(rig.stridePhase - (rig.walk?.phase ?? rig.stridePhase))),
        0,
      ),
    };
  }

  assetDebugState(): { mapId: MapId; mapDecorCount: number; mapDecorExpected: number; truckModel: boolean } {
    return {
      mapId: this.mapId,
      mapDecorCount: this.mapDecorPlaced.size,
      mapDecorExpected: this.mapDecorSpecs.length,
      truckModel: this.truckIsModel,
    };
  }

  addStampAt(x: number, y: number): void {
    this.screenStamps.push({ x, y, age: 0 });
    // Floor decal that sticks around; the library remembers every return stamp.
    const mat = new THREE.MeshBasicMaterial({ map: this.stampTexture, transparent: true, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(52, 52), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = Math.random() * 0.8 - 0.4;
    mesh.position.set(x, 1.5 + this.floorStamps.length * 0.02, y);
    this.scene.add(mesh);
    this.floorStamps.push({ mesh, mat, age: 0 });
    if (this.floorStamps.length > 24) {
      const old = this.floorStamps.shift()!;
      this.scene.remove(old.mesh);
    }
    // burst particles
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const sp = 120 + Math.random() * 160;
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(7, 7, 7),
        new THREE.MeshLambertMaterial({ color: i % 3 === 0 ? '#f0c040' : '#d02030' }),
      );
      m.position.set(x, 20, y);
      this.scene.add(m);
      this.bursts.push({ mesh: m, vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, vh: 120 + Math.random() * 120, age: 0, life: 0.9 });
    }
  }

  dispose(): void {
    if (this.onResize) window.removeEventListener('resize', this.onResize);
    this.onResize = null;
    this.overlay.remove();
    this.renderer.dispose();
  }

  // ---------- static world ----------

  private buildStaticWorld(): void {
    // floor: warm library carpet; the dark greybox grid read as "unfinished"
    const floorMat = new THREE.MeshLambertMaterial({ map: this.makeCarpetTexture() });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(MAP_W, MAP_H), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(MAP_W / 2, 0, MAP_H / 2);
    this.scene.add(floor);

    // apron: dark wood plane extending past the map so edges never fall into a black void
    const apron = new THREE.Mesh(
      new THREE.PlaneGeometry(MAP_W * 4, MAP_H * 4),
      new THREE.MeshLambertMaterial({ color: '#34271f' }),
    );
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(MAP_W / 2, -1, MAP_H / 2);
    this.scene.add(apron);

    // walls: warm panelled look
    const wallMat = new THREE.MeshLambertMaterial({ color: '#4a4038' });
    const trimMat = new THREE.MeshLambertMaterial({ color: '#6b5a48' });
    for (const r of walls) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(r.w, 88, r.h), wallMat);
      m.position.set(r.x + r.w / 2, 44, r.y + r.h / 2);
      this.scene.add(m);
      const trim = new THREE.Mesh(new THREE.BoxGeometry(r.w + 4, 8, r.h + 4), trimMat);
      trim.position.set(r.x + r.w / 2, 92, r.y + r.h / 2);
      this.scene.add(trim);
    }

    // shelves + reading tables: purchased models hot-swap in (see syncShelves), boxes meanwhile
    for (const r of shelves) {
      const isTable = r.w <= 140 && r.h <= 70;
      const h = isTable ? 42 : 84;
      const mat = new THREE.MeshLambertMaterial({ color: isTable ? '#6b5540' : '#544a3e' });
      const box = new THREE.Mesh(new THREE.BoxGeometry(r.w, h, r.h), mat);
      box.position.set(r.x + r.w / 2, h / 2, r.y + r.h / 2);
      this.scene.add(box);
      let strip: THREE.Object3D | null = null;
      if (!isTable) {
        // colorful book spines strip on top of placeholder shelves
        const spineMat = new THREE.MeshLambertMaterial({ color: '#8dde5f' });
        const stripMesh = new THREE.Mesh(
          new THREE.BoxGeometry(Math.max(10, r.w - 10), 10, Math.max(10, r.h - 10)),
          spineMat,
        );
        stripMesh.position.set(r.x + r.w / 2, h + 5, r.y + r.h / 2);
        this.scene.add(stripMesh);
        strip = stripMesh;
      }
      this.shelfPlaceholders.push({ obj: box, extra: strip, rect: r, kind: isTable ? 'table' : 'bookshelf', isModel: false });
    }

    // return truck: procedural van parked in the exit zone (replaced by truck.glb if provided)
    const truck = new THREE.Group();
    const addBox = (w: number, h: number, d: number, color: string, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
      m.position.set(x, y, z);
      truck.add(m);
    };
    addBox(90, 80, 110, '#e8e4da', 0, 46, 20); // cargo box
    addBox(84, 52, 52, '#8fa3b8', 0, 30, -62); // cab
    addBox(76, 22, 6, '#20242c', 0, 46, -89); // windshield
    addBox(94, 10, 116, '#3a3f47', 0, 10, 18); // chassis
    for (const [wx, wz] of [[-46, -60], [46, -60], [-46, 55], [46, 55]] as const) {
      const wheel = new THREE.Mesh(
        new THREE.CylinderGeometry(15, 15, 10, 14),
        new THREE.MeshLambertMaterial({ color: '#1d1f24' }),
      );
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, 15, wz);
      truck.add(wheel);
    }
    truck.position.set(exitZone.x + exitZone.w - 85, 0, exitZone.y + exitZone.h / 2);
    this.scene.add(truck);
    this.truckObj = truck;

    // exit zone: translucent green pad; entrance pad
    const exitMat = new THREE.MeshBasicMaterial({ color: '#50b45a', transparent: true, opacity: 0.16, depthWrite: false });
    const exitPad = new THREE.Mesh(new THREE.PlaneGeometry(exitZone.w, exitZone.h), exitMat);
    exitPad.rotation.x = -Math.PI / 2;
    exitPad.position.set(exitZone.x + exitZone.w / 2, 0.6, exitZone.y + exitZone.h / 2);
    this.scene.add(exitPad);
    const entryMat = new THREE.MeshBasicMaterial({ color: '#5f9fe0', transparent: true, opacity: 0.14, depthWrite: false });
    const entryPad = new THREE.Mesh(new THREE.CircleGeometry(70, 32), entryMat);
    entryPad.rotation.x = -Math.PI / 2;
    entryPad.position.set(entrance.x, 0.6, entrance.y);
    this.scene.add(entryPad);

    // creak zones: warm translucent planks
    for (const z of creakZones) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(z.w, z.h),
        new THREE.MeshBasicMaterial({ color: '#8c6437', transparent: true, opacity: 0.28, depthWrite: false }),
      );
      m.rotation.x = -Math.PI / 2;
      m.position.set(z.x + z.w / 2, 0.7, z.y + z.h / 2);
      this.scene.add(m);
    }

    // vases: pedestal + vase / shard pile (toggled by snapshot flags)
    for (const v of vaseSpawns) {
      const g = new THREE.Group();
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(11, 13, 26, 12), new THREE.MeshLambertMaterial({ color: '#5a5a66' }));
      ped.position.y = 13;
      g.add(ped);
      const intact = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(11, 12, 10), new THREE.MeshLambertMaterial({ color: '#6fb7c9' }));
      body.position.y = 34;
      body.scale.y = 1.25;
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 5.5, 9, 10), new THREE.MeshLambertMaterial({ color: '#6fb7c9' }));
      neck.position.y = 49;
      intact.add(body, neck);
      const broken = new THREE.Group();
      for (const [dx, dz] of [[-12, 6], [-2, 12], [8, 7], [13, 13]] as const) {
        const shard = new THREE.Mesh(new THREE.ConeGeometry(5, 7, 4), new THREE.MeshLambertMaterial({ color: '#4f7f8c' }));
        shard.position.set(dx, 3, dz);
        broken.add(shard);
      }
      broken.visible = false;
      g.add(intact, broken);
      g.position.set(v.x, 0, v.y);
      this.scene.add(g);
      this.vaseGroups.push({ intact, broken, pedestal: ped });
    }
    this.buildLibraryDressings();
    this.enableShadows(this.scene);
  }

  private buildLibraryDressings(): void {
    const rugMat = new THREE.MeshBasicMaterial({ color: '#3d2a30', transparent: true, opacity: 0.82, depthWrite: false });
    const trimMat = new THREE.MeshBasicMaterial({ color: '#b68b45', transparent: true, opacity: 0.72, depthWrite: false });
    const addRug = (x: number, z: number, w: number, h: number) => {
      const rug = new THREE.Mesh(new THREE.PlaneGeometry(w, h), rugMat);
      rug.rotation.x = -Math.PI / 2;
      rug.position.set(x, 0.85, z);
      this.scene.add(rug);
      for (const [dx, dz, tw, th] of [
        [0, -h / 2 + 7, w, 7],
        [0, h / 2 - 7, w, 7],
        [-w / 2 + 7, 0, 7, h],
        [w / 2 - 7, 0, 7, h],
      ] as const) {
        const t = new THREE.Mesh(new THREE.PlaneGeometry(tw, th), trimMat);
        t.rotation.x = -Math.PI / 2;
        t.position.set(x + dx, 0.9, z + dz);
        this.scene.add(t);
      }
    };
    addRug(360, 245, 420, 260);
    addRug(1180, 790, 520, 300);
    addRug(exitZone.x + exitZone.w / 2, exitZone.y + exitZone.h / 2, exitZone.w - 50, exitZone.h - 40);

    const arrowMat = new THREE.MeshBasicMaterial({ color: '#70d384', transparent: true, opacity: 0.38, depthWrite: false });
    for (let i = 0; i < 4; i++) {
      const arrow = new THREE.Mesh(new THREE.ConeGeometry(22, 48, 3), arrowMat);
      arrow.rotation.x = -Math.PI / 2;
      arrow.rotation.z = Math.PI / 2;
      arrow.position.set(exitZone.x - 220 + i * 70, 1.05, exitZone.y + exitZone.h / 2);
      this.scene.add(arrow);
    }

    const lampPole = new THREE.MeshLambertMaterial({ color: '#3b3030' });
    const lampShade = new THREE.MeshLambertMaterial({ color: '#e4ba68' });
    const addLamp = (x: number, z: number, shade = '#ffd69a') => {
      const g = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 90, 10), lampPole);
      pole.position.y = 45;
      const shadeMesh = new THREE.Mesh(new THREE.ConeGeometry(22, 28, 14), lampShade);
      shadeMesh.position.y = 104;
      shadeMesh.rotation.x = Math.PI;
      const glow = new THREE.PointLight(shade, 0.72, 330, 1.7);
      glow.position.y = 98;
      g.add(pole, shadeMesh, glow);
      g.position.set(x, 0, z);
      this.scene.add(g);
    };
    addLamp(230, 1325);
    addLamp(650, 360);
    addLamp(1120, 1040);
    addLamp(1780, 380);
    addLamp(2125, 1300);

    const paperMat = new THREE.MeshBasicMaterial({ color: '#d8caa7', transparent: true, opacity: 0.9, depthWrite: false });
    for (const [x, z, r] of [
      [805, 430, 0.2],
      [970, 455, -0.15],
      [1560, 1040, 0.08],
      [1835, 1010, -0.18],
      [530, 1095, 0.12],
    ] as const) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(28, 20), paperMat);
      p.rotation.x = -Math.PI / 2;
      p.rotation.z = r;
      p.position.set(x, 1.1, z);
      this.scene.add(p);
    }
  }

  private enableShadows(root: THREE.Object3D): void {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const basic = Array.isArray(mesh.material)
        ? mesh.material.some((m) => m instanceof THREE.MeshBasicMaterial)
        : mesh.material instanceof THREE.MeshBasicMaterial;
      mesh.castShadow = !basic;
      mesh.receiveShadow = !basic;
    });
  }

  // Warm burgundy library carpet with a subtle tile seam, bright enough to read the action on.
  private makeCarpetTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d')!;
    x.fillStyle = '#6b4a3f';
    x.fillRect(0, 0, 128, 128);
    // mottled weave
    for (let i = 0; i < 260; i++) {
      x.fillStyle = Math.random() > 0.5 ? 'rgba(255,220,190,0.045)' : 'rgba(30,15,10,0.05)';
      x.fillRect(Math.random() * 128, Math.random() * 128, 3, 3);
    }
    // tile seam
    x.strokeStyle = 'rgba(35,20,15,0.35)';
    x.lineWidth = 2;
    x.strokeRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(MAP_W / 128, MAP_H / 128);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private makeStampTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d')!;
    x.strokeStyle = '#d02030';
    x.lineWidth = 7;
    x.strokeRect(14, 34, 100, 60);
    x.fillStyle = '#d02030';
    x.font = 'bold 44px sans-serif';
    x.textAlign = 'center';
    x.fillText('반납', 64, 80);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  // ---------- entity rigs ----------

  private makePlayerRig(p: PlayerView): PlayerRig {
    const group = new THREE.Group();
    const name = `player-${PLAYER_COLOR_NAMES[p.hatIdx % PLAYER_COLOR_NAMES.length]}` as ModelName;
    const model = this.models.spawn(name, 76);
    if (model) {
      group.add(model);
      this.enableShadows(group);
      this.scene.add(group);
      this.addBlobShadow(group, 22);
      return { group, isModel: true, modelName: name, walk: collectRig(model), yaw: 0, stridePhase: 0, speedSmooth: 0 };
    }
    const bodyMat = new THREE.MeshLambertMaterial({ color: p.color });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(16, 18, 6, 14), bodyMat);
    body.position.y = 26;
    group.add(body);
    const pupils: THREE.Mesh[] = [];
    for (const side of [-1, 1]) {
      const white = new THREE.Mesh(new THREE.SphereGeometry(6.5, 10, 10), new THREE.MeshLambertMaterial({ color: '#ffffff' }));
      white.position.set(side * 8, 38, 12);
      group.add(white);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(3, 8, 8), new THREE.MeshBasicMaterial({ color: '#111111' }));
      pupil.position.set(side * 8, 38, 17.5);
      group.add(pupil);
      pupils.push(pupil);
    }
    const mouth = new THREE.Mesh(new THREE.SphereGeometry(4.5, 8, 8), new THREE.MeshBasicMaterial({ color: '#802030' }));
    mouth.position.set(0, 27, 15);
    group.add(mouth);
    // slot hat: cap / cone / bow / beret equivalents
    const hatMat = new THREE.MeshLambertMaterial({ color: p.color });
    let hat: THREE.Mesh;
    switch (p.hatIdx % 4) {
      case 0:
        hat = new THREE.Mesh(new THREE.CylinderGeometry(12, 12, 6, 12), hatMat);
        break;
      case 1:
        hat = new THREE.Mesh(new THREE.ConeGeometry(10, 20, 10), hatMat);
        break;
      case 2:
        hat = new THREE.Mesh(new THREE.BoxGeometry(20, 7, 9), hatMat);
        break;
      default:
        hat = new THREE.Mesh(new THREE.SphereGeometry(9, 10, 8), hatMat);
        hat.scale.y = 0.5;
    }
    hat.position.y = 52;
    group.add(hat);
    this.enableShadows(group);
    this.addBlobShadow(group, 22);
    this.scene.add(group);
    return { group, isModel: false, modelName: name, body, bodyMat, pupils, mouth, yaw: 0, stridePhase: 0, speedSmooth: 0 };
  }

  private libWalk: CharacterRig | null = null;

  private makeLibrarian(): void {
    const group = new THREE.Group();
    const model = this.models.spawn('librarian', 118);
    if (model) {
      group.add(model);
      this.libWalk = collectRig(model);
    } else {
      this.libBodyMat = new THREE.MeshLambertMaterial({ color: '#703040', transparent: true });
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(24, 34, 6, 14), this.libBodyMat);
      body.position.y = 41;
      group.add(body);
      // glasses
      for (const side of [-1, 1]) {
        const lens = new THREE.Mesh(
          new THREE.TorusGeometry(7, 1.6, 8, 16),
          new THREE.MeshBasicMaterial({ color: '#e8e8f0' }),
        );
        lens.position.set(side * 9, 58, 21);
        group.add(lens);
      }
      // bun
      const bun = new THREE.Mesh(new THREE.SphereGeometry(9, 10, 10), new THREE.MeshLambertMaterial({ color: '#4a2530' }));
      bun.position.set(0, 82, -6);
      group.add(bun);
    }
    this.enableShadows(group);
    // rage light: red glow that literally grows with her heat
    this.libLight = new THREE.PointLight('#ff3030', 0, 520, 1.8);
    this.libLight.position.y = 60;
    group.add(this.libLight);
    this.addBlobShadow(group, 30);
    this.scene.add(group);
    this.librarian = group;
  }

  private addBlobShadow(group: THREE.Group, r: number): void {
    const blob = new THREE.Mesh(
      new THREE.CircleGeometry(r, 20),
      new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.3, depthWrite: false }),
    );
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 1;
    group.add(blob);
  }

  private makeMapDecorSpecs(mapId: MapId): MapDecorSpec[] {
    const common: MapDecorSpec[] = [
      { id: 'camera-west', name: 'securityCamera', size: 46, x: 54, y: 92, z: 360, yaw: Math.PI / 2 },
      { id: 'camera-east', name: 'securityCamera', size: 46, x: 2346, y: 92, z: 1110, yaw: -Math.PI / 2 },
      { id: 'exit-light', name: 'streetLight', size: 178, x: 2380, z: 1515, yaw: Math.PI },
      { id: 'exit-manhole', name: 'manhole', size: 72, x: 1875, y: 1.2, z: 1515 },
      { id: 'outside-bench', name: 'parkBench', size: 112, x: 2190, z: 1640, yaw: Math.PI / 2 },
    ];

    switch (mapId) {
      case 'archive':
        return [
          ...common,
          { id: 'archive-fire-escape', name: 'fireEscape', size: 220, x: 2295, z: 350, yaw: -Math.PI / 2 },
          { id: 'archive-box-a', name: 'cityBox', size: 62, x: 500, z: 300, yaw: 0.2 },
          { id: 'archive-box-b', name: 'cityBox', size: 54, x: 545, z: 340, yaw: -0.35 },
          { id: 'archive-trash', name: 'trashBag', size: 42, x: 1990, z: 1200 },
          { id: 'archive-barrier', name: 'barrier', size: 94, x: 1730, z: 1450, yaw: Math.PI / 2 },
          { id: 'archive-pine', name: 'treePine', size: 250, x: -70, z: 210 },
          { id: 'archive-rock', name: 'rock', size: 88, x: 70, z: 1320, yaw: 0.4 },
          { id: 'archive-fence', name: 'fence', size: 150, x: 2440, z: 650, yaw: Math.PI / 2 },
        ];
      case 'office':
        return [
          ...common,
          { id: 'office-tree-west', name: 'treeRound', size: 270, x: -90, z: 170, yaw: 0.4 },
          { id: 'office-tree-east', name: 'treeRound', size: 245, x: 2480, z: 270, yaw: -0.3 },
          { id: 'office-bush', name: 'bush', size: 96, x: 2310, z: 1370, yaw: 0.8 },
          { id: 'office-grass', name: 'grass', size: 62, x: 2440, z: 790, yaw: 0.4 },
          { id: 'office-box', name: 'cityBox', size: 58, x: 2080, z: 1160, yaw: -0.25 },
          { id: 'office-cone', name: 'trafficCone', size: 45, x: 1935, z: 1435, yaw: 0.2 },
          { id: 'office-rock', name: 'rock', size: 74, x: 2460, z: 1120, yaw: 0.55 },
        ];
      case 'warehouse':
        return [
          ...common,
          { id: 'warehouse-fire-escape', name: 'fireEscape', size: 230, x: 2285, z: 440, yaw: -Math.PI / 2 },
          { id: 'warehouse-box-a', name: 'cityBox', size: 72, x: 450, z: 410, yaw: 0.2 },
          { id: 'warehouse-box-b', name: 'cityBox', size: 58, x: 2020, z: 520, yaw: -0.4 },
          { id: 'warehouse-box-c', name: 'cityBox', size: 48, x: 2065, z: 555, yaw: 0.5 },
          { id: 'warehouse-trash', name: 'trashBag', size: 46, x: 2200, z: 1190, yaw: 0.7 },
          { id: 'warehouse-cone-a', name: 'trafficCone', size: 48, x: 1860, z: 1280 },
          { id: 'warehouse-cone-b', name: 'trafficCone', size: 43, x: 1905, z: 1310, yaw: 0.4 },
          { id: 'warehouse-barrier', name: 'barrier', size: 105, x: 1710, z: 1440, yaw: Math.PI / 2 },
          { id: 'warehouse-fence', name: 'fence', size: 170, x: 2440, z: 720, yaw: Math.PI / 2 },
          { id: 'warehouse-pine', name: 'treePine', size: 245, x: -80, z: 230 },
        ];
      case 'library':
      default:
        return [
          ...common,
          { id: 'library-tree-west', name: 'treeRound', size: 285, x: -95, z: 180, yaw: 0.4 },
          { id: 'library-tree-east', name: 'treeRound', size: 250, x: 2470, z: 300, yaw: -0.25 },
          { id: 'library-pine', name: 'treePine', size: 235, x: 2460, z: 1180, yaw: 0.5 },
          { id: 'library-bush-a', name: 'bush', size: 100, x: 80, z: 1350 },
          { id: 'library-bush-b', name: 'bush', size: 90, x: 2310, z: 1370, yaw: 0.8 },
          { id: 'library-rock', name: 'rock', size: 82, x: 2440, z: 850, yaw: 0.4 },
          { id: 'library-grass', name: 'grass', size: 65, x: -15, z: 880, yaw: 0.2 },
        ];
    }
  }

  private syncMapDecor(): void {
    for (const spec of this.mapDecorSpecs) {
      if (this.mapDecorPlaced.has(spec.id) || !this.models.loaded(spec.name)) continue;
      const model = this.models.spawn(spec.name, spec.size);
      if (!model) continue;
      model.position.set(spec.x, spec.y ?? 0, spec.z);
      model.rotation.y = spec.yaw ?? 0;
      this.enableShadows(model);
      this.scene.add(model);
      this.mapDecorPlaced.add(spec.id);
    }
  }

  // ---------- per-frame ----------

  draw(state: RenderState, cfg: GameConfig, dtSec: number): void {
    this.clock += dtSec;
    this.shakeMag = Math.max(0, this.shakeMag - this.shakeMag * 6 * dtSec - 2 * dtSec);
    this.updateAdaptiveQuality(dtSec);

    this.syncMapDecor();
    this.syncShelves();
    this.syncPlayers(state, cfg, dtSec);
    this.syncLibrarian(state, dtSec);
    this.syncLoot(state);
    this.syncDominoes(state);
    this.syncParrot(state);
    this.syncRings(state, cfg, dtSec);
    this.syncBursts(dtSec);
    this.syncFloorStamps(dtSec);
    this.updateCamera(state, dtSec);

    this.renderer.render(this.scene, this.camera);
    this.drawOverlay(state, cfg, dtSec);
  }

  private updateAdaptiveQuality(dtSec: number): void {
    const fps = dtSec > 0 ? 1 / dtSec : 60;
    this.fpsEma += (Math.min(120, fps) - this.fpsEma) * Math.min(1, dtSec * 2);
    const deviceCap = Math.min(window.devicePixelRatio || 1, 2);
    const minRatio = 0.85;

    if (this.fpsEma < 42) {
      this.lowFpsSec += dtSec;
      this.highFpsSec = 0;
    } else if (this.fpsEma > 56) {
      this.highFpsSec += dtSec;
      this.lowFpsSec = 0;
    } else {
      this.lowFpsSec = Math.max(0, this.lowFpsSec - dtSec);
      this.highFpsSec = Math.max(0, this.highFpsSec - dtSec);
    }

    if (this.lowFpsSec > 1.4 && this.targetPixelRatio > minRatio) {
      this.targetPixelRatio = Math.max(minRatio, this.targetPixelRatio - 0.2);
      this.renderer.setPixelRatio(this.targetPixelRatio);
      this.renderer.setSize(window.innerWidth, window.innerHeight, true);
      this.lowFpsSec = 0;
      this.qualityNoticeSec = 4;
      return;
    }

    if (this.highFpsSec > 8 && this.targetPixelRatio < deviceCap) {
      this.targetPixelRatio = Math.min(deviceCap, this.targetPixelRatio + 0.15);
      this.renderer.setPixelRatio(this.targetPixelRatio);
      this.renderer.setSize(window.innerWidth, window.innerHeight, true);
      this.highFpsSec = 0;
      this.qualityNoticeSec = Math.max(this.qualityNoticeSec, 2);
    }

    this.qualityNoticeSec = Math.max(0, this.qualityNoticeSec - dtSec);
  }
  private syncShelves(): void {
    // hot-swap placeholder boxes for the purchased shelf/desk models once they load
    for (const s of this.shelfPlaceholders) {
      if (s.isModel || !this.models.loaded(s.kind)) continue;
      const vertical = s.rect.h > s.rect.w;
      if (s.kind === 'bookshelf') {
        // a long shelf rect = a ROW of shelf units, not one unit stretched into a wall
        const long = Math.max(s.rect.w, s.rect.h);
        const count = Math.max(1, Math.round(long / 95));
        const spacing = long / count;
        for (let i = 0; i < count; i++) {
          const unit = this.models.spawn('bookshelf', 92);
          if (!unit) break;
          if (vertical) {
            unit.position.set(s.rect.x + s.rect.w / 2, 0, s.rect.y + spacing * (i + 0.5));
            unit.rotation.y = Math.PI / 2;
          } else {
            unit.position.set(s.rect.x + spacing * (i + 0.5), 0, s.rect.y + s.rect.h / 2);
          }
          this.enableShadows(unit);
          this.scene.add(unit);
        }
      } else {
        const model = this.models.spawn(s.kind, Math.max(s.rect.w, s.rect.h));
        if (!model) continue;
        model.position.set(s.rect.x + s.rect.w / 2, 0, s.rect.y + s.rect.h / 2);
        if (vertical) model.rotation.y = Math.PI / 2;
        this.enableShadows(model);
        this.scene.add(model);
      }
      s.obj.visible = false;
      if (s.extra) s.extra.visible = false;
      s.isModel = true;
    }
    // entrance door model set INTO the bottom wall behind the spawn (must not cover players)
    if (!this.doorPlaced && this.models.loaded('door')) {
      const door = this.models.spawn('door', 130);
      if (door) {
        door.position.set(entrance.x, 0, MAP_H - 42);
        this.enableShadows(door);
        this.scene.add(door);
        this.doorPlaced = true;
      }
    }
    // truck.glb (if the user drops one in) replaces the procedural van
    if (this.truckObj && !this.truckIsModel && this.models.loaded('truck')) {
      const m = this.models.spawn('truck', 190);
      if (m) {
        m.position.copy(this.truckObj.position);
        this.enableShadows(m);
        this.scene.remove(this.truckObj);
        this.scene.add(m);
        this.truckIsModel = true;
      }
    }
    // Visual-only decor scatter along walls and table edges (no gameplay collision, kept out of walk paths).
    const decorModels: ModelName[] = [
      'cart',
      'cooler',
      'plantB',
      'chairA',
      'chairB',
      'chairC',
      'cabinetA',
      'cabinetB',
      'printer',
      'laptop',
      'monitor',
      'keyboard',
      'paperPile',
      'papers',
      'boxStack',
      'trashbin',
      'clock',
      'deskLamp',
      'phone',
      'conferenceTable',
      'coffeeTableB',
      'shelfSmall',
    ];
    const essentialDecor: ModelName[] = ['cart', 'cooler', 'plantB', 'chairA', 'boxStack', 'trashbin'];
    if (!this.decorPlaced && essentialDecor.every((name) => this.models.loaded(name))) {
      this.decorPlaced = true;
      const put = (name: ModelName, size: number, x: number, z: number, yaw = 0, y = 0) => {
        if (!this.models.loaded(name)) return;
        const m = this.models.spawn(name, size);
        if (!m) return;
        m.position.set(x, y, z);
        m.rotation.y = yaw;
        this.enableShadows(m);
        this.scene.add(m);
      };
      const deskSet = (x: number, z: number, yaw = 0) => {
        put('laptop', 30, x - 28, z, yaw, 45);
        put('monitor', 34, x + 10, z - 12, yaw, 45);
        put('keyboard', 24, x + 11, z + 22, yaw, 45);
        put('deskLamp', 30, x + 45, z + 4, yaw, 45);
        put('paperPile', 22, x - 52, z + 24, yaw + 0.4, 45);
        put('phone', 24, x + 62, z + 28, yaw - 0.5, 45);
      };

      put('plantB', 62, 95, 95);
      put('plantB', 62, 2305, 95);
      put('plantB', 62, 95, 1505);
      put('plantB', 62, 2305, 1505);
      put('plantB', 58, 620, 470); // rare stacks doorway
      put('cabinetA', 74, 570, 500, Math.PI / 2);
      put('chairA', 46, 690, 590, -Math.PI / 5);
      put('chairB', 46, 735, 650, -Math.PI / 2);
      put('boxStack', 54, 555, 670, 0.25);
      put('trashbin', 32, 720, 520, 0);
      put('papers', 34, 830, 650, -0.3, 2);
      put('cooler', 64, 430, 1545, Math.PI);
      put('cooler', 64, 2330, 640, -Math.PI / 2);
      put('cart', 74, 1180, 95, Math.PI / 6);
      put('cart', 74, 88, 980, Math.PI / 2);
      put('cart', 70, 2050, 1420, -Math.PI / 5);
      put('cooler', 58, 118, 610, Math.PI / 2);
      put('plantB', 54, 1480, 1520, Math.PI / 4);

      // Reading room workstations and seating.
      put('chairA', 48, 840, 740, Math.PI);
      put('chairB', 50, 1015, 770, -Math.PI / 2);
      put('chairC', 50, 1385, 785, Math.PI / 2);
      put('chairA', 48, 1580, 735, Math.PI);
      put('chairB', 48, 760, 1035, 0);
      put('chairC', 48, 1560, 1030, 0);
      deskSet(900, 690, 0);
      deskSet(1490, 690, 0);
      deskSet(875, 1110, Math.PI);
      deskSet(1505, 1100, Math.PI);

      // Storage, copy corner, and clutter that sell "night office library".
      put('cabinetA', 82, 360, 190, Math.PI / 2);
      put('cabinetB', 82, 510, 190, Math.PI / 2);
      put('printer', 58, 1860, 185, Math.PI);
      put('trashbin', 34, 1960, 230, 0);
      put('boxStack', 66, 2145, 1280, -0.2);
      put('boxStack', 58, 2205, 1350, 0.3);
      put('papers', 38, 1720, 945, -0.25, 2);
      put('paperPile', 32, 1200, 1220, 0.4, 2);
      put('shelfSmall', 72, 1985, 520, -Math.PI / 2);
      put('coffeeTableB', 78, 1960, 1030, Math.PI / 2);
      put('conferenceTable', 150, 1260, 875, 0);
      put('clock', 45, 1180, 54, 0, 92);
      put('clock', 42, 2220, 1538, Math.PI, 92);
    }
  }

  private decorPlaced = false;
  private truckObj: THREE.Group | null = null;
  private truckIsModel = false;

  private syncPlayers(state: RenderState, cfg: GameConfig, dtSec: number): void {
    const seen = new Set<string>();
    for (const p of state.players) {
      seen.add(p.id);
      let rig = this.players.get(p.id);
      // hot-swap: once the purchased GLB finishes loading, rebuild the rig with it
      if (rig && !rig.isModel && this.models.loaded(rig.modelName)) {
        this.scene.remove(rig.group);
        this.players.delete(p.id);
        rig = undefined;
      }
      if (!rig) {
        rig = this.makePlayerRig(p);
        this.players.set(p.id, rig);
      }
      const speed = Math.hypot(p.vx, p.vy);
      const thrown = p.animHint === 'thrown' || (!!p.arrested && !p.self);
      rig.speedSmooth = THREE.MathUtils.damp(rig.speedSmooth, thrown ? 0 : speed, 12, dtSec);
      const moveBlend = THREE.MathUtils.clamp((rig.speedSmooth - 8) / 180, 0, 1);

      // The skeleton and body bob share one phase. Previously they advanced on independent
      // clocks, so feet could contact the floor while the whole body was at the top of its arc.
      if (rig.walk) {
        stepWalkCycle(rig.walk, rig.speedSmooth, dtSec);
        rig.stridePhase = rig.walk.phase;
      } else if (!thrown && rig.speedSmooth > 8) {
        rig.stridePhase += dtSec * THREE.MathUtils.lerp(5.2, 11.4, THREE.MathUtils.clamp(rig.speedSmooth / 300, 0, 1));
      }

      // elevation: walk bob, thrown = airborne tumble
      let h = 0;
      if (thrown) {
        h = 60;
        rig.group.rotation.x += dtSec * 9;
      } else {
        h = Math.abs(Math.sin(rig.stridePhase)) * (rig.walk ? 2.4 : 5.5) * moveBlend;
        rig.group.rotation.x = -0.055 * moveBlend;
        rig.group.rotation.z = Math.sin(rig.stridePhase) * 0.025 * moveBlend;
      }
      rig.group.position.set(p.x, h, p.y);
      // facing
      if (!thrown && speed > 12) rig.yaw = dampAngle(rig.yaw, Math.atan2(p.vx, p.vy), 14, dtSec);
      rig.group.rotation.y = rig.yaw;
      // voice: mouth scale + shout pulse
      if (rig.mouth) {
        const open = 0.5 + p.v * 2.6;
        rig.mouth.scale.set(1 + p.v * 0.6, open, 1);
      }
      if (rig.body) {
        const pulse = p.band === 'shout' ? 1 + Math.sin(this.clock * 18) * 0.06 : 1;
        rig.body.scale.setScalar(pulse);
        rig.body.rotation.z = Math.sin(rig.stridePhase) * 0.08 * moveBlend;
      }
    }
    for (const [id, rig] of this.players) {
      if (!seen.has(id)) {
        this.scene.remove(rig.group);
        this.players.delete(id);
      }
    }
  }

  private libIsModel = false;

  private syncLibrarian(state: RenderState, dtSec: number): void {
    if (!state.librarian) {
      if (this.librarian) this.librarian.visible = false;
      return;
    }
    // hot-swap the primitive for the purchased model when it arrives
    if (this.librarian && !this.libIsModel && this.models.loaded('librarian')) {
      this.scene.remove(this.librarian);
      this.librarian = null;
      this.libBodyMat = null;
      this.libWalk = null;
    }
    if (!this.librarian) {
      this.makeLibrarian();
      this.libIsModel = this.models.loaded('librarian');
    }
    const L = state.librarian;
    const g = this.librarian!;
    g.visible = true;
    // face travel direction + drive her stride from actual displacement
    const dx = L.x - g.position.x;
    const dz = L.y - g.position.z;
    const step = Math.hypot(dx, dz);
    if (step > 0.5) this.libYaw = dampAngle(this.libYaw, Math.atan2(dx, dz), 9, dtSec);
    const rawSpeed = dtSec > 0 ? Math.min(420, step / dtSec) : 0;
    this.libSpeedSmooth = THREE.MathUtils.damp(this.libSpeedSmooth, rawSpeed, 10, dtSec);
    if (this.libWalk) stepWalkCycle(this.libWalk, this.libSpeedSmooth, dtSec);
    const walkBob = this.libWalk ? Math.abs(Math.sin(this.libWalk.phase)) * 2.2 * this.libWalk.blend : 0;
    g.rotation.y = this.libYaw;
    g.rotation.x = L.mode === 'CHASE' ? -0.055 : L.mode === 'INVESTIGATE' ? -0.025 : 0;
    g.position.set(L.x, walkBob, L.y);
    // rage light + mode tint (pulses while she's hunting)
    if (this.libLight) {
      this.libLight.intensity =
        L.heat * 3.2 + (L.mode === 'CHASE' ? 1.9 + Math.sin(this.clock * 10) * 0.8 : 0);
    }
    if (this.libBodyMat) {
      this.libBodyMat.color.set(L.mode === 'CHASE' ? '#e02030' : L.mode === 'INVESTIGATE' ? '#b03040' : '#703040');
      // ghost translucency while gliding through furniture (intentional, not a bug)
      const inFurniture = [...walls, ...shelves].some((r) =>
        pointInRect({ x: L.x, y: L.y }, { x: r.x - 20, y: r.y - 20, w: r.w + 40, h: r.h + 40 }),
      );
      this.libBodyMat.opacity = inFurniture ? 0.45 : 1;
    }
  }

  private syncLoot(state: RenderState): void {
    // hot-swap primitives for purchased models once they finish loading
    if (!this.bookIsModel && this.models.loaded('book')) {
      for (const m of this.bookMeshes) this.scene.remove(m);
      this.bookMeshes = [];
      this.bookIsModel = true;
    }
    if (this.globeGroup && !this.globeIsModel && this.models.loaded('globe')) {
      this.scene.remove(this.globeGroup);
      this.globeGroup = null;
    }
    if (!this.vaseIsModel && this.models.loaded('vase')) {
      this.vaseIsModel = true;
      for (const v of this.vaseGroups) {
        const model = this.models.spawn('vase', 58);
        if (!model) break;
        const parent = v.intact.parent!;
        v.intact.visible = false;
        v.pedestal.visible = false;
        parent.add(model);
        v.intact = model; // visibility toggling keeps working against the model
      }
    }

    // books
    while (this.bookMeshes.length < state.books.length) {
      const i = this.bookMeshes.length;
      const model = this.models.spawn('book', 34);
      const obj =
        model ??
        new THREE.Mesh(
          new THREE.BoxGeometry(30, 9, 22),
          new THREE.MeshLambertMaterial({ color: ['#4cd5ec', '#f46158', '#ffda58', '#8dde5f', '#976fff', '#5b97f6'][i % 6] }),
        );
      if (!model) (obj as THREE.Mesh).position.y = 5;
      this.enableShadows(obj);
      this.scene.add(obj);
      this.bookMeshes.push(obj);
    }
    state.books.forEach((b, i) => {
      const m = this.bookMeshes[i];
      if (!m) return;
      m.visible = b.state === 'floor';
      m.position.set(b.x, m.position.y, b.y);
    });

    // globe
    if (!this.globeGroup) {
      this.globeGroup = new THREE.Group();
      const model = this.models.spawn('globe', 60);
      this.globeIsModel = !!model;
      if (model) {
        this.globeGroup.add(model);
      } else {
        const ball = new THREE.Mesh(
          new THREE.SphereGeometry(24, 18, 14),
          new THREE.MeshStandardMaterial({ color: '#d8a520', metalness: 0.55, roughness: 0.35 }),
        );
        ball.position.y = 34;
        const stand = new THREE.Mesh(new THREE.CylinderGeometry(10, 16, 12, 12), new THREE.MeshLambertMaterial({ color: '#3a3a44' }));
        stand.position.y = 6;
        this.globeGroup.add(ball, stand);
      }
      this.addBlobShadow(this.globeGroup, 26);
      this.enableShadows(this.globeGroup);
      this.scene.add(this.globeGroup);
    }
    const g = state.globe;
    this.globeGroup.visible = !!g && !g.banked;
    if (g && !g.banked) {
      const bob = g.held ? Math.sin(this.clock * 8) * 5 + 14 : 0;
      this.globeGroup.position.set(g.x, bob, g.y);
      this.globeGroup.rotation.y += 0.01 + (g.held ? 0.03 : 0);
      const pulse = !g.held && g.inLiftZoneCount > 0 ? 1 + Math.sin(this.clock * 6) * 0.05 : 1;
      this.globeGroup.scale.setScalar(pulse);
    }

    // vases
    state.vases.forEach((broken, i) => {
      const v = this.vaseGroups[i];
      if (!v) return;
      v.intact.visible = !broken;
      v.broken.visible = broken;
    });
  }

  private syncDominoes(state: RenderState): void {
    while (this.dominoMeshes.length < state.dominoes.length) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: '#8a6f42' }));
      this.scene.add(m);
      this.dominoMeshes.push(m);
    }
    state.dominoes.forEach((d, i) => {
      const m = this.dominoMeshes[i];
      // 2D top-down sim: |angle| growth reads as the block tipping over in 3D
      const tip = Math.min(Math.PI / 2, Math.abs(d.angle) * 1.4);
      const height = 64;
      m.scale.set(Math.max(10, d.w), height, Math.max(10, d.h * 0.28));
      m.position.set(d.x, Math.cos(tip) * (height / 2) + 3, d.y);
      m.rotation.set(0, -d.angle * 0.4, Math.sign(d.angle || 1) * tip);
    });
  }

  private syncParrot(state: RenderState): void {
    if (!this.parrotObj) {
      const model = this.models.spawn('parrot', 46);
      const g = new THREE.Group();
      if (model) {
        g.add(model);
      } else {
        // proper parrot: green body, darker wings, red tail, yellow beak, white eyes
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 56, 8), new THREE.MeshLambertMaterial({ color: '#5a4632' }));
        pole.position.y = 28;
        const perch = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 26, 8), new THREE.MeshLambertMaterial({ color: '#5a4632' }));
        perch.rotation.z = Math.PI / 2;
        perch.position.y = 54;
        const body = new THREE.Mesh(new THREE.SphereGeometry(10, 12, 10), new THREE.MeshLambertMaterial({ color: '#3fae5a' }));
        body.position.y = 64;
        body.scale.set(0.85, 1.25, 1);
        const head = new THREE.Mesh(new THREE.SphereGeometry(6.5, 10, 10), new THREE.MeshLambertMaterial({ color: '#4cc46a' }));
        head.position.set(0, 78, 3);
        for (const side of [-1, 1]) {
          const wing = new THREE.Mesh(new THREE.SphereGeometry(5.5, 8, 8), new THREE.MeshLambertMaterial({ color: '#2e7d42' }));
          wing.position.set(side * 8, 64, -1);
          wing.scale.set(0.55, 1.1, 0.9);
          g.add(wing);
          const eye = new THREE.Mesh(new THREE.SphereGeometry(1.6, 6, 6), new THREE.MeshBasicMaterial({ color: '#111' }));
          eye.position.set(side * 3.4, 79.5, 8.2);
          g.add(eye);
        }
        const beak = new THREE.Mesh(new THREE.ConeGeometry(3, 7, 8), new THREE.MeshLambertMaterial({ color: '#ffda58' }));
        beak.position.set(0, 77, 10);
        beak.rotation.x = Math.PI / 2;
        const tail = new THREE.Mesh(new THREE.ConeGeometry(4, 16, 8), new THREE.MeshLambertMaterial({ color: '#e04848' }));
        tail.position.set(0, 58, -10);
        tail.rotation.x = -2.4;
        g.add(pole, perch, body, head, beak, tail);
      }
      g.position.set(parrotPerch.x, 0, parrotPerch.y);
      this.scene.add(g);
      this.parrotObj = g;
    }
    const squawking = state.pulses.some((pu) => pu.kind === 'squawk' && pu.age < 0.9);
    const s = squawking ? 1.25 + Math.sin(this.clock * 30) * 0.08 : 1;
    this.parrotObj.scale.setScalar(s);
  }

  private syncRings(state: RenderState, cfg: GameConfig, dtSec: number): void {
    // continuous voice rings with librarian-audibility coloring (same rules as 2D)
    for (const p of state.players) {
      const t = (this.ringTimers.get(p.id) ?? 0) - dtSec;
      if (t <= 0 && p.v > 0.03) {
        let color = BAND_COLOR[p.band];
        if (state.librarian) {
          const eff = effectiveLoudness(p.v, Math.hypot(p.x - state.librarian.x, p.y - state.librarian.y), cfg);
          if (eff >= cfg.librarian.chaseHearThreshold) color = '#ff4040';
          else if (eff > 0.05) color = '#ff9040';
        }
        this.spawnRing(p.x, p.y, cfg.world.playerRadius, noiseRange(p.v, cfg), 0.9, color);
        this.ringTimers.set(p.id, 0.3);
      } else {
        this.ringTimers.set(p.id, t);
      }
    }
    for (const pu of state.pulses) {
      if (!this.spawnedPulses.has(pu)) {
        this.spawnedPulses.add(pu);
        this.spawnRing(pu.x, pu.y, 10, noiseRange(pu.loudness, cfg), 1.2, pu.loudness >= 0.9 ? '#ff5050' : '#e0a03c');
      }
    }
    this.rings = this.rings.filter((r) => {
      r.age += dtSec;
      const k = r.age / r.life;
      if (k >= 1) {
        this.scene.remove(r.mesh);
        return false;
      }
      const radius = r.r0 + (r.r1 - r.r0) * k;
      r.mesh.scale.setScalar(Math.max(1, radius));
      r.mat.opacity = (1 - k) * 0.5;
      return true;
    });
  }

  private spawnRing(x: number, y: number, r0: number, r1: number, life: number, color: string): void {
    // additive so rings GLOW on the carpet instead of muddying it
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 2, y);
    mesh.scale.setScalar(Math.max(1, r0));
    this.scene.add(mesh);
    this.rings.push({ mesh, mat, r0, r1, age: 0, life });
  }

  private syncBursts(dtSec: number): void {
    this.bursts = this.bursts.filter((b) => {
      b.age += dtSec;
      if (b.age >= b.life) {
        this.scene.remove(b.mesh);
        return false;
      }
      b.vh -= 500 * dtSec; // gravity
      b.mesh.position.x += b.vx * dtSec;
      b.mesh.position.z += b.vz * dtSec;
      b.mesh.position.y = Math.max(4, b.mesh.position.y + b.vh * dtSec);
      b.mesh.rotation.x += dtSec * 7;
      b.mesh.rotation.z += dtSec * 5;
      return true;
    });
  }

  private syncFloorStamps(dtSec: number): void {
    this.floorStamps = this.floorStamps.filter((s) => {
      s.age += dtSec;
      if (s.age > 40) {
        this.scene.remove(s.mesh);
        return false;
      }
      s.mat.opacity = Math.min(0.85, (40 - s.age) / 15);
      return true;
    });
  }

  private updateCamera(state: RenderState, dtSec: number): void {
    const self = state.players.find((p) => p.self);
    // clamp the follow target to the map so the arrest fly-out doesn't stare into the dark apron
    const leadX = self ? self.vx * 0.42 : 0;
    const leadZ = self ? self.vy * 0.32 : 0;
    const tx = Math.max(160, Math.min(MAP_W - 160, (self?.x ?? MAP_W / 2) + leadX));
    const tz = Math.max(140, Math.min(MAP_H - 140, (self?.y ?? MAP_H / 2) + leadZ));
    const goal = new THREE.Vector3(tx, 860, tz + 285);
    this.camPos.lerp(goal, Math.min(1, dtSec * 4.2));
    const shX = (Math.random() * 2 - 1) * this.shakeMag;
    const shY = (Math.random() * 2 - 1) * this.shakeMag;
    this.camera.position.set(this.camPos.x + shX, this.camPos.y + shY, this.camPos.z);
    this.camera.lookAt(tx + shX, 8, tz);
  }

  // ---------- overlay (all text + screen effects) ----------

  private worldToScreen(x: number, y2d: number, h = 0): { x: number; y: number; behind: boolean } {
    const v = new THREE.Vector3(x, h, y2d).project(this.camera);
    return {
      x: (v.x * 0.5 + 0.5) * this.overlay.width,
      y: (-v.y * 0.5 + 0.5) * this.overlay.height,
      behind: v.z > 1,
    };
  }

  private drawOverlay(state: RenderState, cfg: GameConfig, dtSec: number): void {
    const ctx = this.octx;
    const W = this.overlay.width;
    const H = this.overlay.height;
    ctx.clearRect(0, 0, W, H);

    // static world labels
    this.wlabel('출구 · 반납 트럭', exitZone.x + exitZone.w / 2, exitZone.y + 30, 0, '#8fd89a', 15);
    this.wlabel('입구 (리스폰)', entrance.x, entrance.y, 40, '#7ab0e0', 14);
    this.wlabel('희귀 서고', 290, 120, 0, '#c9b458', 14);
    this.wlabel('앵무새', parrotPerch.x, parrotPerch.y, 80, '#b48fd8', 13);
    for (const z of creakZones) this.wlabel('삐걱 주의', z.x + z.w / 2, z.y + z.h / 2, 0, 'rgba(220,180,120,0.85)', 12);
    vaseSpawns.forEach((v, i) => {
      if (!state.vases[i]) this.wlabel('화분', v.x, v.y, 58, '#9fd3e0', 11);
    });

    // books + globe labels/gauges
    state.books.forEach((b) => {
      if (b.state === 'floor') this.wlabel('책', b.x, b.y, 26, '#d8c05a', 12);
    });
    if (state.globe && !state.globe.banked) {
      const g = state.globe;
      this.wlabel('황금 지구본 (500)', g.x, g.y, 78, '#f0c040', 13);
      const s = this.worldToScreen(g.x, g.y, 0);
      if (!s.behind) {
        if (!g.held && g.holdProgress > 0) {
          this.bar(s.x, s.y + 26, 90, 9, g.holdProgress, '#e05050');
          this.slabel(`영차! 함께 소리질러 (${g.inLiftZoneCount}/${cfg.lift.players})`, s.x, s.y + 50, '#e08080', 13);
        }
        if (g.held && g.bankProgress > 0) {
          this.bar(s.x, s.y + 26, 110, 10, g.bankProgress, '#8fd89a');
          const boil = Math.sin(this.clock * 14) * 2;
          this.slabel('다 같이 소리질러! 반납 중!', s.x, s.y + 52 + boil, '#8fd89a', 14);
        }
      }
    }

    // chase / cause indications
    if (state.librarian?.mode === 'CHASE' && state.librarian.chaseTargetId) {
      const prey = state.players.find((p) => p.id === state.librarian!.chaseTargetId);
      if (prey) {
        this.dashedLine(state.librarian.x, state.librarian.y, prey.x, prey.y, 'rgba(255,60,60,0.7)');
        const bounce = Math.sin(this.clock * 10) * 4;
        this.wlabel('발각!', prey.x, prey.y, 78 + bounce, '#ff5050', 17, true);
      }
    } else if (state.librarian?.mode === 'INVESTIGATE' && state.librarian.investigatePos) {
      const cause = state.players.find((p) => p.id === state.librarian!.causeId);
      this.dashedLine(
        state.librarian.x,
        state.librarian.y,
        state.librarian.investigatePos.x,
        state.librarian.investigatePos.y,
        cause ? cause.color : 'rgba(224,160,60,0.5)',
        0.45,
      );
    }

    // players: name + bubble
    for (const p of state.players) {
      this.wlabel(
        p.name + (p.carrying === 'globe' ? ' 지구본' : p.carrying === 'book' ? ' 책' : ''),
        p.x,
        p.y,
        66,
        p.color,
        13,
        p.self,
      );
      this.drawBubble(p);
    }

    // librarian labels
    if (state.librarian) {
      const L = state.librarian;
      this.wlabel('미스 쉿', L.x, L.y, 108, '#e08090', 14);
      if (state.libShushing) this.wlabel('쉿!', L.x, L.y, 128, '#fff', 20, true);
      else if (L.mode === 'CHASE') this.wlabel('!!', L.x, L.y, 126, '#ff5050', 24, true);
      else if (L.mode === 'INVESTIGATE') this.wlabel('?!', L.x, L.y, 126, '#fff', 20, true);
    }

    // popups
    this.popups = this.popups.filter((p) => (p.age += dtSec) < p.life);
    for (const p of this.popups) {
      const k = p.age / p.life;
      const s = this.worldToScreen(p.x, p.y, 40 + k * 70);
      if (s.behind) continue;
      ctx.globalAlpha = 1 - k * k;
      this.slabel(p.text, s.x, s.y, p.color, p.size, true);
      ctx.globalAlpha = 1;
    }

    // ---- screen-space effects (identical to the 2D build) ----
    if (state.finale || state.chasingMe) {
      const pulse = state.chasingMe ? 0.16 + 0.1 * Math.sin(this.clock * 7) : 0.08;
      const grad = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.72);
      grad.addColorStop(0, 'rgba(200,20,20,0)');
      grad.addColorStop(1, `rgba(200,20,20,${pulse + (state.finale ? 0.08 : 0)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    }
    if (state.carryWarn && Math.sin(this.clock * 12) > -0.2) {
      this.slabel('계속 말해! 조용해지면 떨어진다!', W / 2, H * 0.3, '#ff6050', 30, true);
    }
    if (this.qualityNoticeSec > 0 || this.targetPixelRatio < Math.min(window.devicePixelRatio || 1, 2) - 0.05) {
      const pct = Math.round((this.targetPixelRatio / Math.max(1, Math.min(window.devicePixelRatio || 1, 2))) * 100);
      ctx.save();
      ctx.globalAlpha = this.qualityNoticeSec > 0 ? 0.92 : 0.58;
      ctx.fillStyle = 'rgba(10,10,14,0.72)';
      ctx.strokeStyle = 'rgba(122,176,224,0.32)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(14, 14, 172, 34, 9);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#7ab0e0';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`성능 모드 ${pct}% · ${Math.round(this.fpsEma)}fps`, 26, 36);
      ctx.restore();
    }
    if (state.parrotArmedRemainSec !== null) {
      this.slabel(`앵무새가 당신의 말을 기억했다... ${Math.ceil(state.parrotArmedRemainSec)}초`, W / 2, 90, '#c9a0f0', 18);
    }
    if (state.countdown !== null) {
      ctx.fillStyle = 'rgba(10,10,14,0.35)';
      ctx.fillRect(0, 0, W, H);
      const big = state.countdown === '시작!';
      this.slabel(state.countdown, W / 2, H / 2 + 30, big ? '#f0c040' : '#fff', big ? 110 : 90, true);
      if (big) this.slabel('쉿!', W / 2, H / 2 - 80, '#fff', 70);
      const hintY = H / 2 + (big ? 132 : 118);
      this.slabel('WASD는 방향 · 목소리는 추진력', W / 2, hintY, '#f6efe5', 22, true);
      this.slabel('크게 말할수록 빠르지만, 소음 링이 미스 쉿을 부릅니다', W / 2, hintY + 30, '#f0c040', 18, true);
    }
    // world-anchored mini arrest stamps
    this.screenStamps = this.screenStamps.filter((s) => (s.age += dtSec) < 1.1);
    for (const s of this.screenStamps) {
      const pos = this.worldToScreen(s.x, s.y, 30);
      if (pos.behind) continue;
      const k = Math.min(1, s.age * 5);
      const alpha = s.age < 0.8 ? 1 : 1 - (s.age - 0.8) / 0.3;
      ctx.save();
      ctx.translate(pos.x, pos.y);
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
    // MY full-screen arrest stamp
    if (state.stampT !== null) {
      const t = state.stampT;
      const scale = 3 - 2.4 * Math.min(1, t * 4);
      const alpha = t < 0.85 ? 1 : 1 - (t - 0.85) / 0.15;
      ctx.save();
      ctx.translate(W / 2, H / 2);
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

  private drawBubble(p: PlayerView): void {
    const words = BUBBLES[p.band];
    if (words.length === 0) return;
    const s = this.worldToScreen(p.x, p.y, 58);
    if (s.behind) return;
    const ctx = this.octx;
    const idx = Math.floor(this.clock / 0.6 + p.x * 0.13) % words.length;
    const text = words[idx];
    const size = p.band === 'shout' ? 17 : p.band === 'talk' ? 14 : 12;
    const jit = p.band === 'shout' ? Math.sin(this.clock * 30 + p.y) * 2 : 0;
    const bx = s.x + 52;
    const by = s.y - 8 + jit;
    ctx.font = `bold ${size}px sans-serif`;
    const w = ctx.measureText(text).width + 14;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.strokeStyle = '#333';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(bx - w / 2, by - size - 6, w, size + 12, 8);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(bx - w / 2 + 4, by + 2);
    ctx.lineTo(s.x + 12, s.y + 10);
    ctx.lineTo(bx - w / 2 + 14, by + 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = p.band === 'shout' ? '#d02030' : '#222';
    ctx.textAlign = 'center';
    ctx.fillText(text, bx, by);
  }

  private dashedLine(x1: number, y1: number, x2: number, y2: number, color: string, alpha = 0.7): void {
    const a = this.worldToScreen(x1, y1, 4);
    const b = this.worldToScreen(x2, y2, 4);
    if (a.behind || b.behind) return;
    const ctx = this.octx;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([10, 8]);
    ctx.lineDashOffset = -this.clock * 60;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
  }

  private bar(cx: number, cy: number, w: number, h: number, k: number, color: string): void {
    const ctx = this.octx;
    ctx.fillStyle = '#222';
    ctx.fillRect(cx - w / 2, cy, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(cx - w / 2, cy, w * Math.min(1, k), h);
  }

  private wlabel(text: string, x: number, y2d: number, h: number, color: string, size: number, bold = false): void {
    const s = this.worldToScreen(x, y2d, h);
    if (s.behind) return;
    this.slabel(text, s.x, s.y, color, size, bold);
  }

  private slabel(text: string, x: number, y: number, color: string, size: number, bold = false): void {
    const ctx = this.octx;
    ctx.font = `${bold ? 'bold ' : ''}${size}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(0,0,0,0.7)';
    ctx.shadowBlur = 5;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, size * 0.16);
    ctx.strokeStyle = 'rgba(15,12,10,0.78)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.shadowBlur = 0;
  }
}
