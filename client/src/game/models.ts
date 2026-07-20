// 3D model registry with a three-tier fallback chain per slot:
//   1) client/public/models/<name>.glb          (user-provided, always wins)
//   2) client/public/models/synty/<file>.fbx    (selected purchased POLYGON packs, loaded directly
//      via FBXLoader; each pack keeps its matching palette atlas)
//   3) primitive placeholder (caller keeps it)   — a missing model NEVER breaks the game.
// Loaded models are auto-normalized (centered, bottom at y=0, longest side = 1) so store-bought
// scales/origins "just work"; call spawn(name, size) to get a sized clone.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

export const MODEL_NAMES = [
  'player-cyan',
  'player-yellow',
  'player-lime',
  'player-coral',
  'librarian',
  'bookshelf',
  'table',
  'book',
  'globe',
  'vase',
  'parrot',
  'truck',
  'door',
  'domino',
  // visual-only decor (no gameplay collision)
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
  // POLYGON City / Nature visual decor
  'securityCamera',
  'cityBox',
  'trashBag',
  'trafficCone',
  'barrier',
  'parkBench',
  'streetLight',
  'fireEscape',
  'manhole',
  'treeRound',
  'treePine',
  'bush',
  'rock',
  'grass',
  'fence',
] as const;
export type ModelName = (typeof MODEL_NAMES)[number];

const OFFICE_ATLAS_URL = '/models/synty/PolygonOffice_Texture_01_A.png';
const CITY_ATLAS_URL = '/models/synty/city/PolygonCity_01_A.png';
const NATURE_ATLAS_URL = '/models/synty/nature/PolygonNature_01.png';

interface SyntySource {
  file: string;
  pose?: 'character';
  yaw?: number;
  atlas?: string;
}

// POLYGON Office pack sources (SourceFiles FBX). pose:'character' = skinned Synty rig that needs
// its T-pose arms rotated down; yaw = extra facing correction after visual check.
const SYNTY: Partial<Record<ModelName, SyntySource>> = {
  bookshelf: { file: 'SM_Prop_Shelf_04.fbx' },
  table: { file: 'SM_Prop_Desk_01.fbx' },
  book: { file: 'SM_Prop_Book_Group_01.fbx' },
  globe: { file: 'SM_Prop_Globe_01.fbx' },
  vase: { file: 'SM_Prop_Plant_02.fbx' },
  door: { file: 'SM_Bld_Door_01.fbx' },
  cart: { file: 'SM_Prop_Cart_01.fbx' },
  cooler: { file: 'SM_Prop_WaterCooler_01.fbx' },
  plantB: { file: 'SM_Prop_Plant_01.fbx' },
  chairA: { file: 'SM_Prop_Chair_01.fbx' },
  chairB: { file: 'SM_Prop_Chair_04.fbx' },
  chairC: { file: 'SM_Prop_Chair_08.fbx' },
  cabinetA: { file: 'SM_Prop_Cabinets_01.fbx' },
  cabinetB: { file: 'SM_Prop_Cabinets_02.fbx' },
  printer: { file: 'SM_Prop_Printer_01.fbx' },
  laptop: { file: 'SM_Prop_Laptop_01.fbx' },
  monitor: { file: 'SM_Prop_Computer_Monitor_01.fbx' },
  keyboard: { file: 'SM_Prop_Computer_Keyboard_01.fbx' },
  paperPile: { file: 'SM_Prop_Paper_Pile_01.fbx' },
  papers: { file: 'SM_Prop_Papers_01.fbx' },
  boxStack: { file: 'SM_Prop_CardboardBox_Stack_01.fbx' },
  trashbin: { file: 'SM_Prop_Trashbin_01.fbx' },
  clock: { file: 'SM_Prop_Clock_01.fbx' },
  deskLamp: { file: 'SM_Prop_Desklamp_01.fbx' },
  phone: { file: 'SM_Prop_Phone_Desk_01.fbx' },
  conferenceTable: { file: 'SM_Prop_Table_Conference_01.fbx' },
  coffeeTableB: { file: 'SM_Prop_CoffeeTable_02.fbx' },
  shelfSmall: { file: 'SM_Prop_Shelf_03.fbx' },
  'player-cyan': { file: 'SK_Chr_Business_Male_01.fbx', pose: 'character' },
  'player-yellow': { file: 'SK_Chr_Business_Female_02.fbx', pose: 'character' },
  'player-lime': { file: 'SK_Chr_Developer_Male_02.fbx', pose: 'character' },
  'player-coral': { file: 'SK_Chr_Cleaner_Female_01.fbx', pose: 'character' },
  librarian: { file: 'SK_Chr_Boss_Female_01.fbx', pose: 'character' },
  truck: { file: 'city/SM_Veh_Car_Van_01.fbx', atlas: CITY_ATLAS_URL },
  securityCamera: { file: 'city/SM_Prop_SecurityCamera_01.fbx', atlas: CITY_ATLAS_URL },
  cityBox: { file: 'city/SM_Prop_CardboardBox_03.fbx', atlas: CITY_ATLAS_URL },
  trashBag: { file: 'city/SM_Prop_TrashBag_01.fbx', atlas: CITY_ATLAS_URL },
  trafficCone: { file: 'city/SM_Prop_Cone_01.fbx', atlas: CITY_ATLAS_URL },
  barrier: { file: 'city/SM_Prop_Barrier_01.fbx', atlas: CITY_ATLAS_URL },
  parkBench: { file: 'city/SM_Prop_ParkBench_01.fbx', atlas: CITY_ATLAS_URL },
  streetLight: { file: 'city/SM_Prop_LightPole_Lights_02.fbx', atlas: CITY_ATLAS_URL },
  fireEscape: { file: 'city/SM_Bld_FireEscape_01.fbx', atlas: CITY_ATLAS_URL },
  manhole: { file: 'city/SM_Prop_Manhole_01.fbx', atlas: CITY_ATLAS_URL },
  treeRound: { file: 'nature/SM_Tree_Round_02.fbx', atlas: NATURE_ATLAS_URL },
  treePine: { file: 'nature/SM_Tree_Pine_Small_01.fbx', atlas: NATURE_ATLAS_URL },
  bush: { file: 'nature/SM_Plant_Bush_02.fbx', atlas: NATURE_ATLAS_URL },
  rock: { file: 'nature/SM_Rock_02.fbx', atlas: NATURE_ATLAS_URL },
  grass: { file: 'nature/SM_Plant_Grass_03.fbx', atlas: NATURE_ATLAS_URL },
  fence: { file: 'nature/SM_Prop_Fence_01.fbx', atlas: NATURE_ATLAS_URL },
};

const USER_GLB: Partial<Record<ModelName, true>> = {};

const PROP_TINT: Partial<Record<ModelName, string>> = {
  bookshelf: '#6b5137',
  table: '#8a6544',
  book: '#d8bd63',
  globe: '#d7aa35',
  vase: '#77b8c9',
  door: '#3f3027',
  cart: '#8f9388',
  cooler: '#8ab3c6',
  plantB: '#76a857',
  chairA: '#6f5b4f',
  chairB: '#5d6872',
  chairC: '#7b4f45',
  cabinetA: '#6b5847',
  cabinetB: '#77624d',
  printer: '#d2d5d8',
  laptop: '#30343a',
  monitor: '#24272e',
  keyboard: '#2b2f35',
  paperPile: '#f0e5cf',
  papers: '#efe6d4',
  boxStack: '#a9855d',
  trashbin: '#51545a',
  clock: '#d8c05a',
  deskLamp: '#d8b66a',
  phone: '#2f3338',
  conferenceTable: '#7a5940',
  coffeeTableB: '#73543d',
  shelfSmall: '#624932',
};

export class Models {
  private cache = new Map<string, THREE.Group | null>(); // null = loading or failed
  private manager = new THREE.LoadingManager();
  private gltf = new GLTFLoader(this.manager);
  private fbx = new FBXLoader(this.manager);
  private atlases = new Map<string, THREE.Texture>();

  constructor() {
    this.manager.setURLModifier((url) => {
      if (/polygoncity/i.test(url)) return CITY_ATLAS_URL;
      if (/polygonnature/i.test(url)) return NATURE_ATLAS_URL;
      if (/polygonoffice|\.psd($|\?)/i.test(url)) return OFFICE_ATLAS_URL;
      return url;
    });
  }

  private atlasTexture(url: string): THREE.Texture {
    const cached = this.atlases.get(url);
    if (cached) return cached;
    const atlas = new THREE.TextureLoader(this.manager).load(url);
    atlas.colorSpace = THREE.SRGBColorSpace;
    this.atlases.set(url, atlas);
    return atlas;
  }

  // Normalize: center on x/z, rest bottom on y=0, longest side scaled to 1.
  private normalize(g: THREE.Object3D, yaw = 0): THREE.Group {
    if (yaw) g.rotateY(yaw);
    const box = new THREE.Box3().setFromObject(g);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const s = 1 / Math.max(size.x, size.y, size.z, 0.0001);
    const wrap = new THREE.Group();
    g.position.set(-center.x, -box.min.y, -center.z);
    wrap.add(g);
    wrap.scale.setScalar(s);
    const outer = new THREE.Group();
    outer.add(wrap);
    return outer;
  }

  // Synty rigs ship in T-pose; drop the arms so idle characters don't look crucified.
  // NB: this rig's L/R bone axes are NOT mirrored — the same sign lowers both arms
  // (verified numerically: Hand world y ends near pelvis height on both sides).
  private poseArmsDown(g: THREE.Object3D): void {
    g.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      const n = o.name.toLowerCase();
      if (/upper_?arm/.test(n)) o.rotation.z -= 1.1;
    });
  }

  private applySyntyMaterial(name: ModelName, g: THREE.Object3D, src: SyntySource): void {
    const atlasUrl = src.atlas ?? (src.pose === 'character' ? OFFICE_ATLAS_URL : null);
    const mat = atlasUrl
      ? new THREE.MeshLambertMaterial({ map: this.atlasTexture(atlasUrl), color: '#ffffff' })
      : new THREE.MeshLambertMaterial({ color: PROP_TINT[name] ?? '#b99a70' });
    g.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.material = mat;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.frustumCulled = false; // skinned bounds are stale after bone posing
      }
    });
  }

  // Normalized template (not for direct scene use — clone via spawn()).
  private template(name: string): THREE.Group | null {
    const hit = this.cache.get(name);
    if (hit !== undefined) return hit;
    this.cache.set(name, null);
    if (USER_GLB[name as ModelName]) {
      this.gltf.load(
        `/models/${name}.glb`,
        (gltf) => this.cache.set(name, this.normalize(gltf.scene)),
        undefined,
        () => this.loadSynty(name as ModelName),
      );
    } else {
      this.loadSynty(name as ModelName);
    }
    return null;
  }

  private loadSynty(name: ModelName): void {
    const src = SYNTY[name];
    if (!src) return; // stays null -> primitive placeholder forever
    this.fbx.load(
      `/models/synty/${src.file}`,
      (g) => {
        this.applySyntyMaterial(name, g, src);
        if (src.pose === 'character') this.poseArmsDown(g);
        this.cache.set(name, this.normalize(g, src.yaw ?? 0));
      },
      undefined,
      () => {}, // stays null -> placeholder
    );
  }

  // Sized clone for the scene, or null (caller keeps its placeholder). `size` = longest side, px units.
  spawn(name: ModelName, size: number): THREE.Group | null {
    const t = this.template(name);
    if (!t) return null;
    let skinned = false;
    t.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned = true;
    });
    const c = (skinned ? SkeletonUtils.clone(t) : t.clone(true)) as THREE.Group;
    c.scale.multiplyScalar(size);
    return c;
  }

  // Truthy once the model is ready. Also KICKS OFF loading on first call — hot-swap sites gate
  // on loaded() before ever calling spawn(), so this must not wait for someone else to ask first.
  loaded(name: ModelName): boolean {
    return !!this.template(name);
  }
}

// Procedural walk-cycle rig: references into a cloned character's bones plus their rest pose.
// Synty FBX files do not ship animation clips here, so we drive a small locomotion layer directly.
export interface CharacterRig {
  pelvis: THREE.Object3D | null;
  spine: THREE.Object3D | null;
  thighL: THREE.Object3D | null;
  thighR: THREE.Object3D | null;
  calfL: THREE.Object3D | null;
  calfR: THREE.Object3D | null;
  armL: THREE.Object3D | null;
  armR: THREE.Object3D | null;
  rest: Map<THREE.Object3D, THREE.Euler>;
  phase: number;
  idlePhase: number;
  blend: number; // 0 = standing rest pose, 1 = full stride
}

export function collectRig(g: THREE.Object3D): CharacterRig | null {
  const bones: THREE.Object3D[] = [];
  g.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.push(o);
  });
  const find = (...patterns: RegExp[]) => {
    let hit: THREE.Object3D | null = null;
    for (const bone of bones) {
      const n = bone.name.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (patterns.some((p) => p.test(n))) {
        hit = bone;
        break;
      }
    }
    return hit;
  };
  const rig: CharacterRig = {
    pelvis: find(/hips?$/, /pelvis$/),
    spine: find(/spine(0?1)?$/, /spine$/),
    thighL: find(/left(upleg|upperleg|thigh)/, /(upleg|upperleg|thigh)l$/),
    thighR: find(/right(upleg|upperleg|thigh)/, /(upleg|upperleg|thigh)r$/),
    calfL: find(/left(leg|calf|shin|lowerleg)/, /(leg|calf|shin|lowerleg)l$/),
    calfR: find(/right(leg|calf|shin|lowerleg)/, /(leg|calf|shin|lowerleg)r$/),
    armL: find(/left(arm|upperarm)/, /(arm|upperarm)l$/),
    armR: find(/right(arm|upperarm)/, /(arm|upperarm)r$/),
    rest: new Map(),
    phase: Math.random() * Math.PI * 2, // desync strides between characters
    idlePhase: Math.random() * Math.PI * 2,
    blend: 0,
  };
  if (!rig.thighL || !rig.thighR) return null;
  for (const b of [rig.pelvis, rig.spine, rig.thighL, rig.thighR, rig.calfL, rig.calfR, rig.armL, rig.armR]) {
    if (b) rig.rest.set(b, b.rotation.clone());
  }
  return rig;
}

// Drive one frame of the walk cycle. One phase powers the feet, hips, torso and renderer bob
// so the character's weight shift stays locked to foot contact instead of visibly drifting.
export function stepWalkCycle(rig: CharacterRig, speed: number, dtSec: number): void {
  const moving = speed > 7;
  const target = moving ? THREE.MathUtils.clamp((speed - 7) / 195, 0, 1) : 0;
  const blendRate = moving ? 14 : 9;
  rig.blend += (target - rig.blend) * (1 - Math.exp(-dtSec * blendRate));
  rig.idlePhase += dtSec;
  if (moving) {
    const cadence = THREE.MathUtils.lerp(4.8, 10.2, THREE.MathUtils.clamp(speed / 300, 0, 1));
    rig.phase += dtSec * cadence;
  }

  const restore = (bone: THREE.Object3D | null) => {
    const rest = bone ? rig.rest.get(bone) : null;
    if (bone && rest) bone.rotation.copy(rest);
  };
  for (const bone of [rig.pelvis, rig.spine, rig.thighL, rig.thighR, rig.calfL, rig.calfR, rig.armL, rig.armR]) {
    restore(bone);
  }

  const stride = Math.sin(rig.phase);
  const contact = Math.cos(rig.phase);
  const blend = rig.blend;
  const hipSwing = 0.54 * blend;
  const kneeBend = 0.68 * blend;
  const armSwing = 0.36 * blend;

  if (rig.thighL) rig.thighL.rotation.x += stride * hipSwing;
  if (rig.thighR) rig.thighR.rotation.x -= stride * hipSwing;
  if (rig.calfL) {
    rig.calfL.rotation.x += Math.max(0, -stride) * kneeBend + Math.max(0, contact) * 0.13 * blend;
  }
  if (rig.calfR) {
    rig.calfR.rotation.x += Math.max(0, stride) * kneeBend + Math.max(0, -contact) * 0.13 * blend;
  }
  if (rig.armL) rig.armL.rotation.x -= stride * armSwing;
  if (rig.armR) rig.armR.rotation.x += stride * armSwing;

  // Small opposing rotations sell balance without making the low-poly rig look rubbery.
  if (rig.pelvis) {
    rig.pelvis.rotation.y += stride * 0.045 * blend;
    rig.pelvis.rotation.z += contact * 0.018 * blend;
  }
  if (rig.spine) {
    rig.spine.rotation.y -= stride * 0.055 * blend;
    rig.spine.rotation.x -= 0.035 * blend;
    rig.spine.rotation.x += Math.sin(rig.idlePhase * 1.65) * 0.008 * (1 - blend);
  }
}
