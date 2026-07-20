// Static serving gate: production HTML and hashed assets get deployment-safe cache headers.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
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

describe('static client serving', () => {
  it('serves index as revalidatable and hashed assets as immutable', async () => {
    const distIndex = path.resolve(process.cwd(), 'client/dist/index.html');
    if (!fs.existsSync(distIndex)) return;

    const indexRes = await fetch(`http://localhost:${port}/`);
    expect(indexRes.status).toBe(200);
    expect(indexRes.headers.get('cache-control')).toContain('no-cache');
    const html = await indexRes.text();
    expect(html).toContain('<title>쉿! (SHHH!)');
    const js = html.match(/src="([^"]+\.js)"/)?.[1];
    expect(js).toBeTruthy();

    const assetRes = await fetch(`http://localhost:${port}${js}`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('cache-control')).toContain('immutable');
  });
});
