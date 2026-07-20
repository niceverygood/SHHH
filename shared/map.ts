// Shared map catalogue: server authority and client render/physics consume the same selected layout.

export interface Rect {
  x: number; // top-left
  y: number;
  w: number;
  h: number;
}
export interface Vec2 {
  x: number;
  y: number;
}
export interface DominoRow {
  id: string;
  start: Vec2;
  count: number;
  spacing: number;
  blockW: number;
  blockH: number;
}

export const MAP_W = 2400;
export const MAP_H = 1600;
const WALL = 40;

export const MAP_IDS = ['library', 'archive', 'office', 'warehouse'] as const;
export type MapId = (typeof MAP_IDS)[number];

export interface MapLayout {
  id: MapId;
  name: string;
  tagline: string;
  briefing: string[];
  walls: Rect[];
  shelves: Rect[];
  dominoRows: DominoRow[];
  creakZones: Rect[];
  vaseSpawns: Vec2[];
  bookSpawns: Vec2[];
  globeSpawn: Vec2;
  parrotPerch: Vec2;
  entrance: Vec2;
  exitZone: Rect;
  patrolWaypoints: Vec2[];
}

const borderWalls = (): Rect[] => [
  { x: 0, y: 0, w: MAP_W, h: WALL },
  { x: 0, y: MAP_H - WALL, w: MAP_W, h: WALL },
  { x: 0, y: 0, w: WALL, h: MAP_H },
  { x: MAP_W - WALL, y: 0, w: WALL, h: MAP_H },
];

const defaultPatrol: Vec2[] = [
  { x: 320, y: 560 },
  { x: 1200, y: 140 },
  { x: 2100, y: 300 },
  { x: 2260, y: 800 },
  { x: 2100, y: 1250 },
  { x: 1200, y: 1450 },
  { x: 320, y: 1250 },
  { x: 160, y: 800 },
  { x: 1200, y: 800 },
  { x: 1200, y: 500 },
  { x: 1200, y: 1100 },
  { x: 800, y: 800 },
  { x: 1600, y: 800 },
];

export const MAPS: Record<MapId, MapLayout> = {
  library: {
    id: 'library',
    name: '심야 도서관',
    tagline: '기본 루트. 희귀서고와 중앙 열람실을 오가는 균형형 맵',
    briefing: ['균형형 맵입니다. 책을 챙기며 소음 링 감각을 익히세요.', '지구본은 왼쪽 위 희귀서고, 출구는 오른쪽 아래입니다.'],
    walls: [
      ...borderWalls(),
      { x: 40, y: 420, w: 340, h: 30 },
      { x: 520, y: 40, w: 30, h: 260 },
      { x: 520, y: 420, w: 30, h: 30 },
    ],
    shelves: [
      { x: 700, y: 200, w: 40, h: 260 },
      { x: 1000, y: 200, w: 40, h: 260 },
      { x: 1300, y: 200, w: 40, h: 260 },
      { x: 1750, y: 420, w: 460, h: 40 },
      { x: 1080, y: 720, w: 130, h: 60 },
      { x: 1240, y: 850, w: 130, h: 60 },
      { x: 520, y: 950, w: 40, h: 260 },
      { x: 900, y: 1050, w: 260, h: 40 },
      { x: 1500, y: 950, w: 40, h: 260 },
      { x: 1900, y: 950, w: 40, h: 260 },
    ],
    dominoRows: [
      { id: 'row-west', start: { x: 320, y: 650 }, count: 12, spacing: 44, blockW: 14, blockH: 76 },
      { id: 'row-east', start: { x: 1560, y: 650 }, count: 12, spacing: 44, blockW: 14, blockH: 76 },
      { id: 'row-center', start: { x: 900, y: 1250 }, count: 16, spacing: 44, blockW: 14, blockH: 76 },
    ],
    creakZones: [
      { x: 560, y: 300, w: 130, h: 160 },
      { x: 1120, y: 620, w: 160, h: 90 },
      { x: 1620, y: 1050, w: 110, h: 200 },
      { x: 1880, y: 1200, w: 140, h: 110 },
    ],
    vaseSpawns: [
      { x: 600, y: 460 },
      { x: 1170, y: 940 },
      { x: 1710, y: 480 },
      { x: 2060, y: 1180 },
    ],
    bookSpawns: [
      { x: 760, y: 520 },
      { x: 1170, y: 550 },
      { x: 1650, y: 520 },
      { x: 2120, y: 720 },
      { x: 640, y: 1300 },
      { x: 1720, y: 1300 },
    ],
    globeSpawn: { x: 280, y: 230 },
    parrotPerch: { x: 2150, y: 260 },
    entrance: { x: 220, y: 1440 },
    exitZone: { x: 1980, y: 1330, w: 360, h: 230 },
    patrolWaypoints: defaultPatrol,
  },
  archive: {
    id: 'archive',
    name: '아카이브 미로',
    tagline: '긴 서가 복도와 좁은 회전 구간. 작은 소리도 길게 따라붙는 맵',
    briefing: ['복도가 좁습니다. 한 명이 크게 말하면 모두가 길목에 갇힙니다.', '앵무새가 입구 근처에 있어 초반 잡담이 바로 사고가 됩니다.'],
    walls: [...borderWalls(), { x: 420, y: 260, w: 30, h: 980 }, { x: 1880, y: 220, w: 30, h: 930 }],
    shelves: [
      { x: 650, y: 170, w: 40, h: 420 },
      { x: 870, y: 320, w: 40, h: 470 },
      { x: 1090, y: 170, w: 40, h: 420 },
      { x: 1310, y: 320, w: 40, h: 470 },
      { x: 1530, y: 170, w: 40, h: 420 },
      { x: 620, y: 980, w: 360, h: 40 },
      { x: 1150, y: 1120, w: 360, h: 40 },
      { x: 1600, y: 980, w: 260, h: 40 },
      { x: 980, y: 760, w: 130, h: 60 },
      { x: 1410, y: 760, w: 130, h: 60 },
    ],
    dominoRows: [
      { id: 'maze-north', start: { x: 720, y: 650 }, count: 18, spacing: 42, blockW: 14, blockH: 76 },
      { id: 'maze-south', start: { x: 760, y: 1300 }, count: 18, spacing: 42, blockW: 14, blockH: 76 },
    ],
    creakZones: [
      { x: 455, y: 600, w: 150, h: 140 },
      { x: 920, y: 800, w: 170, h: 120 },
      { x: 1350, y: 880, w: 160, h: 120 },
      { x: 1850, y: 1150, w: 160, h: 130 },
    ],
    vaseSpawns: [
      { x: 520, y: 280 },
      { x: 920, y: 930 },
      { x: 1540, y: 930 },
      { x: 1950, y: 1220 },
    ],
    bookSpawns: [
      { x: 760, y: 230 },
      { x: 1010, y: 860 },
      { x: 1260, y: 260 },
      { x: 1620, y: 690 },
      { x: 760, y: 1210 },
      { x: 1710, y: 1260 },
    ],
    globeSpawn: { x: 2150, y: 210 },
    parrotPerch: { x: 220, y: 320 },
    entrance: { x: 220, y: 1440 },
    exitZone: { x: 1980, y: 1330, w: 360, h: 230 },
    patrolWaypoints: [
      { x: 240, y: 1260 },
      { x: 540, y: 520 },
      { x: 900, y: 210 },
      { x: 1320, y: 620 },
      { x: 1720, y: 260 },
      { x: 2140, y: 620 },
      { x: 1960, y: 1240 },
      { x: 1260, y: 1420 },
      { x: 760, y: 980 },
      { x: 1200, y: 820 },
      { x: 1620, y: 980 },
    ],
  },
  office: {
    id: 'office',
    name: '오픈 오피스',
    tagline: '넓은 시야와 책상 섬. 사서 추격이 빨리 보이는 방송형 맵',
    briefing: ['넓게 보이는 대신 숨을 곳이 적습니다. 사서가 붙으면 크게 돌아야 합니다.', '책상 섬 사이로 지구본 운반 루트를 먼저 정하세요.'],
    walls: [...borderWalls(), { x: 1120, y: 40, w: 30, h: 260 }, { x: 1120, y: 1280, w: 30, h: 280 }],
    shelves: [
      { x: 560, y: 340, w: 170, h: 70 },
      { x: 880, y: 340, w: 170, h: 70 },
      { x: 1360, y: 340, w: 170, h: 70 },
      { x: 1680, y: 340, w: 170, h: 70 },
      { x: 560, y: 720, w: 170, h: 70 },
      { x: 880, y: 720, w: 170, h: 70 },
      { x: 1360, y: 720, w: 170, h: 70 },
      { x: 1680, y: 720, w: 170, h: 70 },
      { x: 700, y: 1120, w: 460, h: 40 },
      { x: 1420, y: 1120, w: 460, h: 40 },
    ],
    dominoRows: [
      { id: 'office-west', start: { x: 470, y: 560 }, count: 14, spacing: 46, blockW: 14, blockH: 76 },
      { id: 'office-east', start: { x: 1290, y: 560 }, count: 14, spacing: 46, blockW: 14, blockH: 76 },
      { id: 'office-exit', start: { x: 1320, y: 1280 }, count: 12, spacing: 46, blockW: 14, blockH: 76 },
    ],
    creakZones: [
      { x: 1090, y: 470, w: 170, h: 130 },
      { x: 1090, y: 920, w: 170, h: 130 },
      { x: 1850, y: 1180, w: 160, h: 140 },
    ],
    vaseSpawns: [
      { x: 470, y: 480 },
      { x: 1190, y: 820 },
      { x: 1900, y: 500 },
      { x: 1980, y: 1200 },
    ],
    bookSpawns: [
      { x: 620, y: 520 },
      { x: 930, y: 520 },
      { x: 1460, y: 520 },
      { x: 1740, y: 520 },
      { x: 840, y: 1240 },
      { x: 1620, y: 1240 },
    ],
    globeSpawn: { x: 1190, y: 230 },
    parrotPerch: { x: 2160, y: 260 },
    entrance: { x: 220, y: 1440 },
    exitZone: { x: 1980, y: 1330, w: 360, h: 230 },
    patrolWaypoints: defaultPatrol,
  },
  warehouse: {
    id: 'warehouse',
    name: '배송 창고',
    tagline: '상자 더미와 긴 반출 루트. 지구본 운반 사고가 잘 나는 맵',
    briefing: ['지구본이 입구 쪽에 있어 빨리 들 수 있지만 출구까지 길게 버텨야 합니다.', '상자 라인과 도미노를 건드리면 반출 루트가 순식간에 소란스러워집니다.'],
    walls: [...borderWalls(), { x: 360, y: 300, w: 420, h: 30 }, { x: 1580, y: 300, w: 420, h: 30 }],
    shelves: [
      { x: 520, y: 520, w: 300, h: 60 },
      { x: 980, y: 520, w: 300, h: 60 },
      { x: 1440, y: 520, w: 300, h: 60 },
      { x: 520, y: 860, w: 300, h: 60 },
      { x: 980, y: 860, w: 300, h: 60 },
      { x: 1440, y: 860, w: 300, h: 60 },
      { x: 360, y: 1180, w: 40, h: 260 },
      { x: 1830, y: 1120, w: 40, h: 260 },
    ],
    dominoRows: [
      { id: 'dock-west', start: { x: 430, y: 730 }, count: 16, spacing: 46, blockW: 14, blockH: 76 },
      { id: 'dock-east', start: { x: 1220, y: 730 }, count: 16, spacing: 46, blockW: 14, blockH: 76 },
      { id: 'dock-final', start: { x: 1500, y: 1260 }, count: 14, spacing: 44, blockW: 14, blockH: 76 },
    ],
    creakZones: [
      { x: 760, y: 640, w: 160, h: 140 },
      { x: 1280, y: 640, w: 160, h: 140 },
      { x: 1080, y: 1060, w: 170, h: 160 },
      { x: 1880, y: 1220, w: 150, h: 120 },
    ],
    vaseSpawns: [
      { x: 460, y: 460 },
      { x: 930, y: 1020 },
      { x: 1510, y: 1020 },
      { x: 2100, y: 1240 },
    ],
    bookSpawns: [
      { x: 610, y: 430 },
      { x: 1100, y: 430 },
      { x: 1580, y: 430 },
      { x: 650, y: 1040 },
      { x: 1370, y: 1040 },
      { x: 1980, y: 640 },
    ],
    globeSpawn: { x: 300, y: 260 },
    parrotPerch: { x: 2180, y: 360 },
    entrance: { x: 220, y: 1440 },
    exitZone: { x: 1980, y: 1330, w: 360, h: 230 },
    patrolWaypoints: [
      { x: 260, y: 1240 },
      { x: 360, y: 520 },
      { x: 980, y: 260 },
      { x: 1720, y: 260 },
      { x: 2220, y: 780 },
      { x: 2080, y: 1280 },
      { x: 1280, y: 1420 },
      { x: 660, y: 1180 },
      { x: 1200, y: 780 },
      { x: 780, y: 780 },
      { x: 1640, y: 780 },
    ],
  },
};

export const mapCatalog = MAP_IDS.map((id) => ({
  id,
  name: MAPS[id].name,
  tagline: MAPS[id].tagline,
  briefing: MAPS[id].briefing,
}));

export interface MapOperationPlan {
  opener: string;
  bookRole: string;
  globeRole: string;
  danger: string;
}

export function operationPlanForMap(id: string | null | undefined): MapOperationPlan {
  switch (getMap(id).id) {
    case 'archive':
      return {
        opener: '초반 20초는 한 줄 이동. 앞사람이 멈추면 뒤도 멈춥니다.',
        bookRole: '책 담당: 좌우 복도 책을 나눠 줍고 중앙에서 합류',
        globeRole: '지구본 담당: 북동쪽까지 조용히 이동 후 둘이 동시에 고함',
        danger: '위험: 입구 앵무새와 좁은 회전 구간에서 웃음이 크게 번집니다.',
      };
    case 'office':
      return {
        opener: '초반 20초는 책상 섬을 기준으로 좌우 분산하세요.',
        bookRole: '책 담당: 가까운 책 2권씩 회수하고 바로 출구로 반납',
        globeRole: '지구본 담당: 중앙에서 만나 출구까지 크게 우회 운반',
        danger: '위험: 시야가 넓어 미스 쉿 추격이 빨리 붙습니다.',
      };
    case 'warehouse':
      return {
        opener: '초반 20초는 지구본 루트를 먼저 말로 정하고 출발하세요.',
        bookRole: '책 담당: 남쪽 책부터 치워 출구 주변 동선을 확보',
        globeRole: '지구본 담당: 긴 운반 중 말소리를 끊기지 않게 교대 콜',
        danger: '위험: 상자 라인과 도미노가 한 번에 연쇄 소음을 만듭니다.',
      };
    case 'library':
    default:
      return {
        opener: '초반 20초는 가까운 책 2권을 줍고 소음 링 감각을 익히세요.',
        bookRole: '책 담당: 중앙 열람실 책을 먼저 출구로 반납',
        globeRole: '지구본 담당: 희귀서고에서 둘이 모여 짧게 고함',
        danger: '위험: 중앙 링에서 말소리가 미스 쉿에게 곧장 닿습니다.',
      };
  }
}

export function getMap(id: string | null | undefined): MapLayout {
  return MAPS[(MAP_IDS as readonly string[]).includes(String(id)) ? (id as MapId) : 'library'];
}

let active = MAPS.library;

export let walls = active.walls;
export let shelves = active.shelves;
export let dominoRows = active.dominoRows;
export let creakZones = active.creakZones;
export let vaseSpawns = active.vaseSpawns;
export let bookSpawns = active.bookSpawns;
export let globeSpawn = active.globeSpawn;
export let parrotPerch = active.parrotPerch;
export let entrance = active.entrance;
export let exitZone = active.exitZone;
export let patrolWaypoints = active.patrolWaypoints;

export function setActiveMap(id: string | null | undefined): MapLayout {
  active = getMap(id);
  walls = active.walls;
  shelves = active.shelves;
  dominoRows = active.dominoRows;
  creakZones = active.creakZones;
  vaseSpawns = active.vaseSpawns;
  bookSpawns = active.bookSpawns;
  globeSpawn = active.globeSpawn;
  parrotPerch = active.parrotPerch;
  entrance = active.entrance;
  exitZone = active.exitZone;
  patrolWaypoints = active.patrolWaypoints;
  return active;
}

export function pointInRect(p: Vec2, r: Rect): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
