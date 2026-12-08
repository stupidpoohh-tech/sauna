/** Parity: the client publish preview (sanitizeForPublic) must match the server snapshot (sanitize_canvas). */
import { afterAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import os from 'node:os';
import { sanitizeForPublic, normalizePlan } from '../../src/lib/floorplan/migrate';

const client = new pg.Client({ host: process.env.PGHOST ?? '/var/run/postgresql', database: process.env.TEST_DB_NAME ?? 'sauna_atlas_test', user: process.env.PGUSER ?? os.userInfo().username });
let available = true;
try {
  await client.connect();
} catch (e) {
  available = false;
  if (process.env.REQUIRE_DB) throw e;
}
afterAll(() => available && client.end());

describe.skipIf(!available)('sanitize_canvas parity', () => {
  it('server and client produce the same public snapshot', async () => {
    const plan = normalizePlan({
      schemaVersion: 1,
      canvas: { width: 1000, height: 800, gridSize: 20 },
      objects: [
        { id: 'o1', type: 'bath', subtype: 'warm_bath', shape: 'circle', label: '온탕', x: 100, y: 120, width: 200, height: 200, rotation: 30, color: '#EBC9B9', zIndex: 1, temperature: 41, personalRating: 5, personalNote: '비밀 메모', locked: true },
        { id: 'o2', type: 'bathing', subtype: 'standing_shower', shape: 'rectangle', label: '입식 샤워기', x: 0, y: 500, width: 40, height: 40, rotation: 0, color: '#E3E9EA', zIndex: 2, groupId: 'g1' },
        { id: 'o3', type: 'custom', subtype: 'text', shape: 'rectangle', label: '입구', x: 10, y: 10, width: 160, height: 40, rotation: 0, color: '#292F2C', zIndex: 3, fontSize: 18, description: '설명' },
      ],
    });
    const { rows } = await client.query('select public.sanitize_canvas($1::jsonb) as s', [JSON.stringify(plan)]);
    const server = rows[0].s;
    expect(server).toEqual(JSON.parse(JSON.stringify(sanitizeForPublic(plan))));
    expect(JSON.stringify(server)).not.toContain('비밀');
    expect(JSON.stringify(server)).not.toContain('personal');
  });
});
