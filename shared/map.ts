// Library map layout (2400x1600 greybox): walls, shelves, loot spawns, zones, waypoints, dominoes, parrot.
// Shared so the server (librarian AI, loot, zones) and client (render, physics) agree on geometry.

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

export const MAP_W = 2400;
export const MAP_H = 1600;

const WALL = 40; // border wall thickness

// Static collision rects: border walls + shelves. Librarian intentionally ignores these
// (greybox tradeoff: she "glides" between waypoints / to sounds, no pathfinding).
export const walls: Rect[] = [
  { x: 0, y: 0, w: MAP_W, h: WALL },
  { x: 0, y: MAP_H - WALL, w: MAP_W, h: WALL },
  { x: 0, y: 0, w: WALL, h: MAP_H },
  { x: MAP_W - WALL, y: 0, w: WALL, h: MAP_H },
  // rare stacks room (top-left, holds the golden globe) — walls with a south opening
  { x: 40, y: 420, w: 340, h: 30 },
  { x: 520, y: 40, w: 30, h: 260 },
  { x: 520, y: 420, w: 30, h: 30 },
];

export const shelves: Rect[] = [
  // top row vertical shelves (row A)
  { x: 700, y: 200, w: 40, h: 260 },
  { x: 1000, y: 200, w: 40, h: 260 },
  { x: 1300, y: 200, w: 40, h: 260 },
  // window-side shelf (top-right, horizontal)
  { x: 1750, y: 420, w: 460, h: 40 },
  // central reading room tables
  { x: 1080, y: 720, w: 130, h: 60 },
  { x: 1240, y: 850, w: 130, h: 60 },
  // bottom row shelves (row B)
  { x: 520, y: 950, w: 40, h: 260 },
  { x: 900, y: 1050, w: 260, h: 40 },
  { x: 1500, y: 950, w: 40, h: 260 },
  { x: 1900, y: 950, w: 40, h: 260 },
];

// Domino shelf rows: each row is a line of tippable book blocks (matter.js dynamic bodies, client-local).
export interface DominoRow {
  id: string;
  start: Vec2;
  count: number;
  spacing: number;
  blockW: number;
  blockH: number;
}
export const dominoRows: DominoRow[] = [
  { id: 'row-west', start: { x: 320, y: 650 }, count: 12, spacing: 44, blockW: 14, blockH: 76 },
  { id: 'row-east', start: { x: 1560, y: 650 }, count: 12, spacing: 44, blockW: 14, blockH: 76 },
];

// Loot
export const bookSpawns: Vec2[] = [
  { x: 760, y: 520 },
  { x: 1170, y: 550 },
  { x: 1650, y: 520 },
  { x: 2120, y: 720 },
  { x: 640, y: 1300 },
  { x: 1720, y: 1300 },
];
export const globeSpawn: Vec2 = { x: 280, y: 230 };

// Parrot perch (top-right window side)
export const parrotPerch: Vec2 = { x: 2150, y: 260 };

// Entrance (respawn) bottom-left, exit zone (return truck) bottom-right
export const entrance: Vec2 = { x: 220, y: 1440 };
export const exitZone: Rect = { x: 1980, y: 1330, w: 360, h: 230 };

// Librarian patrol waypoints: outer ring + center cross, placed in corridors so patrol
// naturally crosses player routes.
export const patrolWaypoints: Vec2[] = [
  // outer ring (0..7)
  { x: 320, y: 560 },
  { x: 1200, y: 140 },
  { x: 2100, y: 300 },
  { x: 2260, y: 800 },
  { x: 2100, y: 1250 },
  { x: 1200, y: 1450 },
  { x: 320, y: 1250 },
  { x: 160, y: 800 },
  // center cross (8..12)
  { x: 1200, y: 800 },
  { x: 1200, y: 500 },
  { x: 1200, y: 1100 },
  { x: 800, y: 800 },
  { x: 1600, y: 800 },
];

export function pointInRect(p: Vec2, r: Rect): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
