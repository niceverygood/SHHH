// Health endpoint contract: support diagnostics needed during public playtests and packaged builds.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootServer } from './helpers';
import type { GameServer } from '../server/src/app';

let server: GameServer;
let port: number;

beforeAll(async () => {
  ({ server, port } = await bootServer());
});

afterAll(async () => {
  await server.close();
});

describe('health diagnostics', () => {
  it('reports capacity, telemetry, and build/runtime metadata', async () => {
    const res = await fetch(`http://localhost:${port}/api/health`);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.ok).toBe(true);
    expect(json.rooms).toBeTypeOf('number');
    expect(json.maxRooms).toBeTypeOf('number');
    expect(json.telemetry).toMatchObject({
      writable: expect.any(Boolean),
      sessionCount: expect.any(Number),
      latestSession: json.telemetry.latestSession === null ? null : expect.any(Object),
    });
    if (json.telemetry.latestSession !== null) {
      expect(json.telemetry.latestSession).toMatchObject({
        bytes: expect.any(Number),
        mtime: expect.any(String),
      });
      expect(json.telemetry.latestSession).not.toHaveProperty('id');
    }
    expect(json.warnings).toEqual(expect.arrayContaining(['admin-token-disabled']));
    expect(json.build).toMatchObject({
      version: expect.any(String),
      node: expect.stringMatching(/^v\d+/),
      platform: expect.any(String),
      pid: expect.any(Number),
    });
    expect(json.client).toMatchObject({
      distExists: expect.any(Boolean),
      indexExists: expect.any(Boolean),
      distName: expect.any(String),
      indexBytes: expect.any(Number),
      assetFiles: expect.any(Number),
      assetBytes: expect.any(Number),
      pruned: expect.any(Boolean),
    });
    expect(json.client).toHaveProperty('indexMtime');
    expect(json.client).toHaveProperty('prune');
    if (json.client.prune !== null) {
      expect(json.client.prune).toMatchObject({
        beforeFiles: expect.any(Number),
        beforeBytes: expect.any(Number),
        afterFiles: expect.any(Number),
        afterBytes: expect.any(Number),
        removedFiles: expect.any(Number),
        removedBytes: expect.any(Number),
      });
    }
  });
});
