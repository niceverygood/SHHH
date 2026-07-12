// Unit tests for the librarian's collision-safe server navigation.
import { describe, expect, it } from 'vitest';
import { patrolWaypoints } from '../map';
import { findNavigationPath, pointIsWalkable, segmentIsWalkable } from './navigation';

describe('librarian navigation', () => {
  it('keeps a direct route when the corridor is clear', () => {
    const target = { x: 620, y: 560 };
    expect(findNavigationPath({ x: 320, y: 560 }, target)).toEqual([target]);
  });

  it('routes around shelves without crossing inflated geometry', () => {
    const start = { x: 850, y: 330 };
    const target = { x: 1190, y: 330 };
    const path = findNavigationPath(start, target);
    expect(path.length).toBeGreaterThan(1);
    let cursor = start;
    for (const point of path) {
      expect(pointIsWalkable(point)).toBe(true);
      expect(segmentIsWalkable(cursor, point)).toBe(true);
      cursor = point;
    }
    expect(Math.hypot(cursor.x - target.x, cursor.y - target.y)).toBeLessThan(1);
  });

  it('keeps every authored patrol waypoint and route in walkable space', () => {
    for (let index = 0; index < patrolWaypoints.length; index += 1) {
      const start = patrolWaypoints[index];
      const target = patrolWaypoints[(index + 1) % patrolWaypoints.length];
      expect(pointIsWalkable(start), `waypoint ${index}`).toBe(true);
      expect(findNavigationPath(start, target).length, `route ${index}`).toBeGreaterThan(0);
    }
  });
});
