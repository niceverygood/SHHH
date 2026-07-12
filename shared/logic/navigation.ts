// Server-side grid navigation that keeps the librarian out of the library's static geometry.
import { MAP_H, MAP_W, shelves, walls, type Rect, type Vec2 } from '../map';

const CELL = 50;
const CLEARANCE = 30;
const obstacles = [...walls, ...shelves].map((rect) => inflate(rect, CLEARANCE));

interface Cell {
  col: number;
  row: number;
}

interface NodeRecord {
  cell: Cell;
  g: number;
  f: number;
}

const COLS = Math.ceil(MAP_W / CELL);
const ROWS = Math.ceil(MAP_H / CELL);
const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export function findNavigationPath(start: Vec2, target: Vec2): Vec2[] {
  if (segmentIsWalkable(start, target)) return [{ ...target }];

  const startCell = nearestWalkableCell(start);
  const targetCell = nearestWalkableCell(target);
  if (!startCell || !targetCell) return [];

  const startKey = keyOf(startCell);
  const targetKey = keyOf(targetCell);
  const open = new Map<string, NodeRecord>();
  const closed = new Set<string>();
  const cameFrom = new Map<string, string>();
  const cells = new Map<string, Cell>([[startKey, startCell], [targetKey, targetCell]]);
  const gScore = new Map<string, number>([[startKey, 0]]);

  open.set(startKey, {
    cell: startCell,
    g: 0,
    f: cellDistance(startCell, targetCell),
  });

  while (open.size > 0) {
    let currentKey = '';
    let current: NodeRecord | null = null;
    for (const [candidateKey, candidate] of open) {
      if (!current || candidate.f < current.f) {
        currentKey = candidateKey;
        current = candidate;
      }
    }
    if (!current) break;
    if (currentKey === targetKey) {
      const raw = reconstructPath(currentKey, startKey, cameFrom, cells);
      const points = raw.map(cellCenter);
      if (segmentIsWalkable(points.at(-1) ?? start, target)) points.push({ ...target });
      return simplifyPath(start, points);
    }

    open.delete(currentKey);
    closed.add(currentKey);

    for (const [dc, dr] of DIRECTIONS) {
      const next: Cell = { col: current.cell.col + dc, row: current.cell.row + dr };
      if (!isCellWalkable(next)) continue;
      if (dc !== 0 && dr !== 0) {
        // Do not squeeze diagonally through the corner of two pieces of furniture.
        if (
          !isCellWalkable({ col: current.cell.col + dc, row: current.cell.row }) ||
          !isCellWalkable({ col: current.cell.col, row: current.cell.row + dr })
        ) continue;
      }

      const nextKey = keyOf(next);
      if (closed.has(nextKey)) continue;
      const stepCost = dc === 0 || dr === 0 ? 1 : Math.SQRT2;
      const tentativeG = current.g + stepCost;
      if (tentativeG >= (gScore.get(nextKey) ?? Infinity)) continue;

      cameFrom.set(nextKey, currentKey);
      cells.set(nextKey, next);
      gScore.set(nextKey, tentativeG);
      open.set(nextKey, {
        cell: next,
        g: tentativeG,
        f: tentativeG + cellDistance(next, targetCell),
      });
    }
  }

  return [];
}

export function segmentIsWalkable(a: Vec2, b: Vec2): boolean {
  if (!pointIsWalkable(a) || !pointIsWalkable(b)) return false;
  return obstacles.every((rect) => !segmentIntersectsRect(a, b, rect));
}

export function pointIsWalkable(point: Vec2): boolean {
  if (point.x < 0 || point.y < 0 || point.x > MAP_W || point.y > MAP_H) return false;
  return obstacles.every((rect) => !pointInClosedRect(point, rect));
}

function simplifyPath(start: Vec2, points: Vec2[]): Vec2[] {
  const simplified: Vec2[] = [];
  let anchor = start;
  let index = 0;
  while (index < points.length) {
    let furthest = index;
    for (let candidate = index; candidate < points.length; candidate += 1) {
      if (!segmentIsWalkable(anchor, points[candidate])) break;
      furthest = candidate;
    }
    const next = points[furthest];
    simplified.push(next);
    anchor = next;
    index = furthest + 1;
  }
  return simplified;
}

function reconstructPath(
  targetKey: string,
  startKey: string,
  cameFrom: Map<string, string>,
  cells: Map<string, Cell>,
): Cell[] {
  const path: Cell[] = [];
  let cursor = targetKey;
  while (cursor !== startKey) {
    const cell = cells.get(cursor);
    if (!cell) return [];
    path.push(cell);
    const previous = cameFrom.get(cursor);
    if (!previous) return [];
    cursor = previous;
  }
  return path.reverse();
}

function nearestWalkableCell(point: Vec2): Cell | null {
  const origin: Cell = {
    col: Math.max(0, Math.min(COLS - 1, Math.floor(point.x / CELL))),
    row: Math.max(0, Math.min(ROWS - 1, Math.floor(point.y / CELL))),
  };
  if (isCellWalkable(origin)) return origin;

  for (let radius = 1; radius <= Math.max(COLS, ROWS); radius += 1) {
    let best: Cell | null = null;
    let bestDistance = Infinity;
    for (let dc = -radius; dc <= radius; dc += 1) {
      for (const dr of [-radius, radius]) {
        const candidate = { col: origin.col + dc, row: origin.row + dr };
        const distance = Math.hypot(cellCenter(candidate).x - point.x, cellCenter(candidate).y - point.y);
        if (isCellWalkable(candidate) && distance < bestDistance) {
          best = candidate;
          bestDistance = distance;
        }
      }
    }
    for (let dr = -radius + 1; dr < radius; dr += 1) {
      for (const dc of [-radius, radius]) {
        const candidate = { col: origin.col + dc, row: origin.row + dr };
        const distance = Math.hypot(cellCenter(candidate).x - point.x, cellCenter(candidate).y - point.y);
        if (isCellWalkable(candidate) && distance < bestDistance) {
          best = candidate;
          bestDistance = distance;
        }
      }
    }
    if (best) return best;
  }
  return null;
}

function isCellWalkable(cell: Cell): boolean {
  return cell.col >= 0 && cell.row >= 0 && cell.col < COLS && cell.row < ROWS && pointIsWalkable(cellCenter(cell));
}

function cellCenter(cell: Cell): Vec2 {
  return { x: cell.col * CELL + CELL / 2, y: cell.row * CELL + CELL / 2 };
}

function cellDistance(a: Cell, b: Cell): number {
  return Math.hypot(a.col - b.col, a.row - b.row);
}

function keyOf(cell: Cell): string {
  return `${cell.col},${cell.row}`;
}

function inflate(rect: Rect, amount: number): Rect {
  return {
    x: rect.x - amount,
    y: rect.y - amount,
    w: rect.w + amount * 2,
    h: rect.h + amount * 2,
  };
}

function pointInClosedRect(point: Vec2, rect: Rect): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.h;
}

function segmentIntersectsRect(a: Vec2, b: Vec2, rect: Rect): boolean {
  let tMin = 0;
  let tMax = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const checks: ReadonlyArray<readonly [number, number]> = [
    [-dx, a.x - rect.x],
    [dx, rect.x + rect.w - a.x],
    [-dy, a.y - rect.y],
    [dy, rect.y + rect.h - a.y],
  ];

  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const ratio = q / p;
    if (p < 0) tMin = Math.max(tMin, ratio);
    else tMax = Math.min(tMax, ratio);
    if (tMin > tMax) return false;
  }
  return true;
}
