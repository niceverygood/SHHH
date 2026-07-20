// Map catalogue tests: selected maps must remain readable and gameplay-complete.
import { describe, expect, it } from 'vitest';
import { MAPS, MAP_IDS, getMap, mapCatalog, operationPlanForMap } from './map';

const mojibakePattern = /[\uFFFD\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;

describe('map catalogue', () => {
  it('has readable Korean labels and complete objective data for every selectable map', () => {
    expect(mapCatalog).toHaveLength(MAP_IDS.length);
    for (const id of MAP_IDS) {
      const map = MAPS[id];
      expect(map.name).not.toMatch(mojibakePattern);
      expect(map.tagline).not.toMatch(mojibakePattern);
      expect(map.briefing).toHaveLength(2);
      expect(map.bookSpawns).toHaveLength(6);
      expect(map.dominoRows.length).toBeGreaterThanOrEqual(2);
      expect(map.patrolWaypoints.length).toBeGreaterThanOrEqual(8);
      expect(map.exitZone.w * map.exitZone.h).toBeGreaterThan(0);
    }
  });

  it('falls back to the library map for invalid map ids', () => {
    expect(getMap('nope').id).toBe('library');
    expect(getMap(null).id).toBe('library');
  });

  it('has readable operation plans for every selectable map', () => {
    for (const id of MAP_IDS) {
      const plan = operationPlanForMap(id);
      expect(plan.opener.length).toBeGreaterThan(12);
      expect(plan.bookRole.length).toBeGreaterThan(12);
      expect(plan.globeRole.length).toBeGreaterThan(12);
      expect(plan.danger.length).toBeGreaterThan(12);
      expect(Object.values(plan).join('\n')).not.toMatch(mojibakePattern);
    }
  });
});
