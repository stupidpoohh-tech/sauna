/**
 * Browser E2E for SAUNA ATLAS, run against the production build in local mode (?backend=local).
 * The local backend mirrors the server rules; Supabase RLS itself is covered by tests/db.
 *
 * usage:  npm run build && npm run test:e2e
 * output: tests/e2e/output/results.json, tests/e2e/output/*.png
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(ROOT, 'tests/e2e/output');
mkdirSync(OUT, { recursive: true });
const PORT = 4179;
const BASE = `http://localhost:${PORT}`;
const OPERATOR = readFileSync(join(ROOT, 'data/initial-import/operator-visits.txt'), 'utf8');
const DB_KEY = 'sauna-atlas:local:v1';

// ── tiny harness ──────────────────────────────────────────────────────────
const results = [];
let current = null;
async function scenario(name, fn) {
  current = { name, checks: [], ok: true };
  const t0 = Date.now();
  try {
    await fn();
  } catch (e) {
    current.ok = false;
    current.error = String(e?.stack ?? e).split('\n').slice(0, 4).join('\n');
  }
  current.ms = Date.now() - t0;
  results.push(current);
  console.log(`${current.ok ? 'PASS' : 'FAIL'}  ${name}  (${current.ms}ms)`);
  for (const c of current.checks) if (!c.ok) console.log(`      ✗ ${c.label}: expected ${JSON.stringify(c.expected)}, got ${JSON.stringify(c.actual)}`);
  if (current.error) console.log('      ' + current.error.replace(/\n/g, '\n      '));
}
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  current.checks.push({ label, ok, actual, expected });
  if (!ok) current.ok = false;
  return ok;
}
function checkTrue(label, cond, actual) {
  current.checks.push({ label, ok: Boolean(cond), actual, expected: true });
  if (!cond) current.ok = false;
}

// ── server ────────────────────────────────────────────────────────────────
const server = spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'pipe' });
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('preview server did not start')), 15000);
  server.stdout.on('data', (d) => String(d).includes(String(PORT)) && (clearTimeout(t), resolve()));
  server.on('exit', (c) => reject(new Error('preview exited ' + c)));
});

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: false });
// external fonts/CDNs are unreachable in CI sandboxes; block them so pages settle quickly
await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

const go = async (path) => {
  await page.goto(BASE + path);
  await page.waitForLoadState('networkidle');
};
const text = async (sel) => (await page.locator(sel).first().innerText()).trim();
const statValue = async (testId) => (await page.locator(`[data-testid="${testId}"] [data-value]`).innerText()).trim();
const db = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{}'), DB_KEY);
const objectCount = () => page.locator('[data-testid="editor-canvas"] [data-object-id]').count();
const waitSaved = () => page.waitForSelector('[data-testid="save-state"][data-state="saved"]', { timeout: 10000 });
const deselect = async () => {
  const b = page.locator('button[aria-label="선택 해제"]:visible');
  if (await b.count()) await b.first().click();
};
const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`) });

// ── 주소 API·지도 스타일 목(mock) ──────────────────────────────────────────
// 실제 juso API는 이 환경에서 접속할 수 없으므로 서버 함수(/api/address/*)의 응답 형태를 흉내 냅니다.
// 지도는 외부 타일 없이 배경만 있는 로컬 스타일로 띄워 핀 배치·드래그를 검증합니다.
const MAP_STYLE = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e9ece6' } }] };
const addressCalls = { status: 0, search: [], coord: [] };
function hashTo(q, span) {
  let h = 0;
  for (const ch of q) h = (h * 31 + ch.codePointAt(0)) % 100000;
  return (h / 100000) * span;
}
function candidateFor(q) {
  const n = q.replace(/\s+/g, ' ').trim();
  return {
    roadAddress: `테스트시 테스트구 ${n}`,
    roadAddressFull: `테스트시 테스트구 ${n} (테스트동)`,
    parcelAddress: `테스트시 테스트구 테스트동 ${Math.round(hashTo(n, 900)) + 1}`,
    zipCode: '04524',
    buildingName: '',
    sido: '테스트시',
    sigungu: '테스트구',
    emd: '테스트동',
    coordKey: { admCd: '1114010300', rnMgtSn: String(111403005000 + Math.round(hashTo(n, 999))), udrtYn: '0', buldMnnm: String(Math.round(hashTo(n, 500)) + 1), buldSlno: '0' },
  };
}
async function mockAddressApi({ configured = true, coord = 'ok' } = {}) {
  await page.unroute('**/api/address/**').catch(() => {});
  await page.route('**/api/address/**', async (route) => {
    const u = new URL(route.request().url());
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });
    if (u.pathname.endsWith('/status')) {
      addressCalls.status++;
      return json(200, { search: configured, coord: configured, authRequired: false });
    }
    if (!configured) return json(503, { error: { code: 'not_configured', message: 'x' } });
    if (u.pathname.endsWith('/search')) {
      const q = u.searchParams.get('q') ?? '';
      addressCalls.search.push(q);
      if (/없는주소/.test(q)) return json(200, { total: 0, page: 1, perPage: 10, items: [] });
      if (/한도/.test(q)) return json(429, { error: { code: 'rate_limited', message: 'x' } });
      return json(200, { total: 1, page: 1, perPage: 10, items: [candidateFor(q)] });
    }
    if (u.pathname.endsWith('/coord')) {
      const body = route.request().postDataJSON();
      addressCalls.coord.push(body.coordKey);
      if (coord === 'fail') return json(422, { error: { code: 'conversion_failed', message: 'x' } });
      // 서울 서부 범위 안에서 주소마다 다른 좌표
      const k = body.coordKey;
      return json(200, { lat: 37.52 + hashTo(k.rnMgtSn + k.buldMnnm, 0.08), lng: 126.88 + hashTo(k.buldMnnm + k.rnMgtSn, 0.12) });
    }
    return route.continue();
  });
}
// MapLibre는 CDN(jsdelivr)에서 불러오므로 같은 버전의 로컬 파일로 대신 응답합니다.
const MAPLIBRE_DIR = join(ROOT, 'node_modules/maplibre-gl/dist');
async function useLocalMapStyle(on) {
  if (on) {
    await page.route('https://cdn.jsdelivr.net/npm/maplibre-gl@*/dist/maplibre-gl.js', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: readFileSync(join(MAPLIBRE_DIR, 'maplibre-gl.js')) }));
    await page.route('https://cdn.jsdelivr.net/npm/maplibre-gl@*/dist/maplibre-gl.css', (r) => r.fulfill({ status: 200, contentType: 'text/css', body: readFileSync(join(MAPLIBRE_DIR, 'maplibre-gl.css')) }));
    await page.route('**/maps/hantang-style.json', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MAP_STYLE) }));
  } else {
    await page.unroute('https://cdn.jsdelivr.net/npm/maplibre-gl@*/dist/maplibre-gl.js').catch(() => {});
    await page.unroute('https://cdn.jsdelivr.net/npm/maplibre-gl@*/dist/maplibre-gl.css').catch(() => {});
    await page.unroute('**/maps/hantang-style.json').catch(() => {});
  }
}
const pickerLatLng = async () => {
  const el = page.locator('[data-testid="picked-coords"]').first();
  const lat = await el.getAttribute('data-lat');
  const lng = await el.getAttribute('data-lng');
  return lat ? { lat: Number(lat), lng: Number(lng) } : null;
};
const inKorea = (p) => p && p.lat >= 33 && p.lat <= 38.7 && p.lng >= 124.5 && p.lng <= 132;

await go('/explore?backend=local');
await page.evaluate(() => localStorage.clear());

// ── 0. 첫 접속 이용 안내 ────────────────────────────────────────────────────
await scenario('첫 접속 이용 안내 — 체크하면 다시 표시하지 않음', async () => {
  await page.evaluate(() => sessionStorage.removeItem('sauna-atlas:intro-closed'));
  await go('/');
  check('첫 접속에 안내 표시', await page.locator('[data-testid="intro-guide"]').count(), 1);
  await page.locator('.intro-guide-close').click();
  check('닫기(X) 후 사라짐', await page.locator('[data-testid="intro-guide"]').count(), 0);
  await page.evaluate(() => sessionStorage.removeItem('sauna-atlas:intro-closed')); // 다음 접속 가정
  await go('/');
  check('X로만 닫으면 다음 접속에 다시 표시', await page.locator('[data-testid="intro-guide"]').count(), 1);
  await page.getByLabel('이 안내를 확인했습니다').check();
  await page.waitForSelector('[data-testid="intro-guide"]', { state: 'detached' });
  await page.evaluate(() => sessionStorage.removeItem('sauna-atlas:intro-closed'));
  await go('/my/collection');
  check('확인 체크 후 다른 화면·재접속에도 표시 안 함', await page.locator('[data-testid="intro-guide"]').count(), 0);
});

// ── 1. 운영자 기록 가져오기 ─────────────────────────────────────────────────
await scenario('운영자 기록 가져오기 — 미리보기와 결과 수치', async () => {
  await go('/my/import');
  await page.fill('[data-testid="import-text"]', OPERATOR);
  await page.waitForSelector('[data-testid="import-preview"]');
  check('미리보기 장소 수', await statValue('preview-places'), '20');
  check('미리보기 완료 방문', await statValue('preview-visits'), '47');
  check('미리보기 한탕 계획', await statValue('preview-planned'), '1');
  check('미리보기 방문한 장소', await statValue('preview-visited-places'), '19');
  check('연도별', await text('[data-testid="preview-years"]'), '2025년 4회 · 2026년 43회');
  await shot('import-preview-390');
  await page.click('[data-testid="import-run"]');
  await page.waitForSelector('[data-testid="import-result"]');
  check('결과 상태', await page.getAttribute('[data-testid="import-result"]', 'data-status'), 'imported');
  const d = await db();
  check('저장된 장소', d.places.length, 20);
  check('저장된 방문', d.visits.length, 47);
  check('저장된 예정', d.wishlists.filter((w) => w.status === 'planned').length, 1);
  checkTrue('장소에 임의 좌표 없음', d.places.every((p) => p.sauna_id == null), d.places.filter((p) => p.sauna_id).length);
  checkTrue('공용 사우나에 추가되지 않음', (d.saunas ?? []).length === 0, (d.saunas ?? []).length);
});

await scenario('같은 내용 재가져오기 — 중복 없음', async () => {
  await go('/my/import');
  await page.fill('[data-testid="import-text"]', OPERATOR);
  await page.waitForSelector('[data-testid="import-preview"]');
  await page.click('[data-testid="import-run"]');
  await page.waitForSelector('[data-testid="import-result"]');
  const d = await db();
  check('방문 수 유지', d.visits.length, 47);
  check('장소 수 유지', d.places.length, 20);
  check('예정 수 유지', d.wishlists.length, 1);
});

await scenario('통계·컬렉션·캘린더·한탕 계획 수치', async () => {
  await go('/my/statistics');
  await page.waitForSelector('[data-testid="stats-summary"]');
  check('총 방문', await statValue('stat-total-visits'), '47');
  check('방문한 장소', await statValue('stat-total-places'), '19');
  const ranks = await page.$$eval('[data-testid="rank-top-places"] li', (lis) => lis.map((li) => `${li.querySelector('a,span')?.textContent}:${li.querySelector('[data-value]')?.getAttribute('data-value')}`));
  check('자주 간 곳 상위 4', ranks.slice(0, 4), ['스파레이:10', '보석한증막:9', '미소사우나:5', '동아사우나:4']);
  await shot('statistics-390');
  await page.getByRole('radio', { name: '2025년' }).click();
  check('2025년 방문', await statValue('stat-total-visits'), '4');
  await page.getByRole('radio', { name: '2026년' }).click();
  check('2026년 방문', await statValue('stat-total-visits'), '43');

  await go('/my/collection');
  await page.waitForSelector('[data-testid="collection-grid"]');
  check('도감은 수집한(방문한) 장소만', (await page.locator('[data-testid="collection-summary"] [data-value]').first().innerText()).trim(), '19');
  const cards = await page.$$eval('[data-testid="collection-card"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')));
  check('카드 수 = 수집 장소 수', cards.length, 19);
  const counts = cards.map(card => Number(card.match(/(\d+)회/)?.[1]));
  checkTrue('도감 기본 정렬(최초 방문 순)에서 방문 횟수 표시', counts.every((v) => Number.isFinite(v) && v > 0), counts);
  checkTrue('기존 도감 번호 유지', cards.some(c=>c.includes('No.001') && c.includes('스파레이')), cards[0]);
  checkTrue('방문 0회 장소(라성사우나)는 도감에서 제외', !cards.some((c) => c.includes('라성사우나')), null);
  checkTrue('카드에 상세보기 문구·화살표 없음', !cards.some((c) => /상세보기|→|›/.test(c)), cards[0]);
  await shot('collection-390');

  await go('/my/wishlist');
  const wl = await text('[data-testid="wishlist"]');
  checkTrue('리코브 2026.12.13 예정', wl.includes('리코브') && wl.includes('2026.12.13'), wl);

  await go('/my/calendar?m=2026-12');
  check('12/13 한탕 계획 표시', await page.getAttribute('[data-testid="day-2026-12-13"]', 'data-planned'), '1');
  check('12/13 방문 횟수 0', await page.getAttribute('[data-testid="day-2026-12-13"]', 'data-visits'), '0');
  await shot('calendar-390');
});

// ── 2. 방문 추가·삭제가 통계에 반영 ─────────────────────────────────────────
await scenario('방문 추가와 삭제 — 통계 즉시 반영, 미래 날짜는 예정으로', async () => {
  await go('/visits/new');
  await page.fill('[data-testid="place-search"]', '라성');
  await page.getByRole('button', { name: /라성사우나/ }).first().click();
  await page.fill('#v-date', '2026-12-07');
  await page.click('[data-testid="save-visit"]');
  await page.waitForSelector('[data-testid="visit-saved"]');
  await go('/my/statistics');
  check('추가 후 총 방문', await statValue('stat-total-visits'), '48');
  check('추가 후 방문한 장소', await statValue('stat-total-places'), '20');

  const d = await db();
  const v = d.visits.find((x) => x.visit_date === '2026-12-07');
  await go(`/visits/${v.id}/edit`);
  await page.getByRole('button', { name: '삭제', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: '삭제' }).click();
  await page.waitForURL((u) => !u.pathname.includes('/edit'), { waitUntil: 'commit' });
  await go('/my/statistics');
  check('삭제 후 총 방문', await statValue('stat-total-visits'), '47');
  check('삭제 후 방문한 장소', await statValue('stat-total-places'), '19');

  // future date → saved as a plan, not counted
  await go('/visits/new');
  await page.fill('[data-testid="place-search"]', '스파레이');
  await page.getByRole('button', { name: /스파레이/ }).first().click();
  await page.fill('#v-date', '2026-12-20');
  await page.click('[data-testid="save-visit"]');
  await page.waitForTimeout(500);
  const d2 = await db();
  check('미래 날짜는 방문으로 저장되지 않음', d2.visits.length, 47);
  checkTrue('미래 날짜는 한탕 계획으로 저장', d2.wishlists.some((w) => w.planned_date === '2026-12-20'), d2.wishlists.map((w) => w.planned_date));
});

// ── 3. 평면도 에디터 ────────────────────────────────────────────────────────
let planId = null;
await scenario('평면도 에디터 — 배치·크기·회전·반복·실행 취소·저장', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  const d = await db();
  const place = d.places.find((p) => p.custom_name === '스파레이');
  await go(`/editor/new?place=${place.id}`);
  await page.waitForSelector('[data-testid="chosen-place"]');
  await page.click('[data-testid="start-editor"]');
  await page.waitForURL(/\/editor\/(?!new)[^/]+$/, { waitUntil: 'commit' });
  planId = page.url().split('/').pop();
  await page.waitForSelector('[data-testid="editor-canvas"]');
  const box = await page.locator('[data-testid="editor-canvas"]').boundingBox();
  const at = (fx, fy) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });

  // tap-to-place a warm bath, then make it circular
  await page.click('[data-module="warm_bath"]');
  let p = at(0.35, 0.35);
  await page.mouse.click(p.x, p.y);
  check('온탕 배치', await objectCount(), 1);
  await page.getByRole('radio', { name: '원형', exact: true }).click();

  // resize via the south-east handle
  const w0 = Number(await page.locator('input[aria-label="가로"]:visible').inputValue());
  const se = await page.locator('[data-testid="handle-se"]').boundingBox();
  await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2);
  await page.mouse.down();
  await page.mouse.move(se.x + 40, se.y + 40, { steps: 6 });
  await page.mouse.up();
  const w1 = Number(await page.locator('input[aria-label="가로"]:visible').inputValue());
  checkTrue('핸들로 크기 조절', w1 > w0, { w0, w1 });

  // rotate via the rotate handle
  const rh = await page.locator('[data-testid="rotate-handle"]').boundingBox();
  const sel = await page.locator('[data-testid="handle-se"]').boundingBox();
  const cx = (rh.x + rh.width / 2 + sel.x) / 2;
  await page.mouse.move(rh.x + rh.width / 2, rh.y + rh.height / 2);
  await page.mouse.down();
  await page.mouse.move(cx + 120, rh.y + 80, { steps: 8 });
  await page.mouse.up();
  const tf = (await page.locator('[data-testid="editor-canvas"] [data-object-id]').first().getAttribute('transform')) ?? '';
  const rot = Number(/rotate\(([-\d.]+)/.exec(tf)?.[1] ?? 0);
  checkTrue('회전 핸들로 회전 (15° 단위)', rot !== 0 && rot % 15 === 0, rot);

  await deselect();
  // drag a cold bath from the palette onto the canvas (vertical drag intent)
  const cold = await page.locator('[data-module="cold_bath"]').boundingBox();
  const target = at(0.7, 0.3);
  await page.mouse.move(cold.x + cold.width / 2, cold.y + cold.height / 2);
  await page.mouse.down();
  await page.mouse.move(cold.x + cold.width / 2, cold.y - 30, { steps: 4 });
  await page.mouse.move(target.x, target.y, { steps: 10 });
  await page.mouse.up();
  check('냉탕 드래그 배치', await objectCount(), 2);

  await deselect();
  // dry sauna (other category, tap-to-place)
  await page.getByRole('button', { name: '사우나·찜질', exact: true }).click();
  await page.click('[data-module="dry_sauna"]');
  p = at(0.3, 0.75);
  await page.mouse.click(p.x, p.y);
  check('건식 사우나 배치', await objectCount(), 3);

  await deselect();
  // 10 showers with repeat placement
  await page.getByRole('button', { name: /반복 배치/ }).click();
  await page.selectOption('#repeat-subtype', 'standing_shower');
  await page.fill('#repeat-count', '10');
  await page.click('[data-testid="repeat-place"]');
  check('샤워기 10개 반복 배치', await objectCount(), 13);

  await deselect();
  // undo / redo
  await page.getByRole('button', { name: '실행 취소' }).click();
  check('실행 취소', await objectCount(), 3);
  await page.getByRole('button', { name: '다시 실행' }).click();
  check('다시 실행', await objectCount(), 13);

  await deselect();
  // wall + door
  await page.getByRole('button', { name: '건축', exact: true }).click();
  await page.click('[data-module="wall"]');
  p = at(0.5, 0.08);
  await page.mouse.click(p.x, p.y);
  await deselect();
  await page.click('[data-module="door"]');
  p = at(0.85, 0.85);
  await page.mouse.click(p.x, p.y);
  check('벽·출입문 배치', await objectCount(), 15);

  await deselect();
  await waitSaved();
  await shot('editor-390');
  const saved = (await db()).plans.find((x) => x.id === planId);
  check('저장된 객체 수', saved.canvas_data.objects.length, 15);
  const warm = saved.canvas_data.objects.find((o) => o.subtype === 'warm_bath');
  check('온탕 원형 저장', warm.shape, 'circle');
  checkTrue('온탕 회전 저장', warm.rotation !== 0, warm.rotation);
  check('샤워기 10개 저장', saved.canvas_data.objects.filter((o) => o.subtype === 'standing_shower').length, 10);

  // reload persistence
  await page.reload();
  await page.waitForSelector('[data-testid="editor-canvas"]');
  check('새로고침 후 유지', await objectCount(), 15);

  // viewport change keeps the document intact
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.waitForTimeout(300);
  check('데스크톱 폭 전환 후 유지', await objectCount(), 15);
  await shot('editor-1280');
  await page.setViewportSize({ width: 360, height: 760 });
  await page.waitForTimeout(300);
  check('360 폭 전환 후 유지', await objectCount(), 15);
  await shot('editor-360');
  await page.setViewportSize({ width: 390, height: 844 });
});

await scenario('저장 실패 — "저장됨"을 표시하지 않고 복구 후 저장', async () => {
  await go(`/editor/${planId}`);
  await page.waitForSelector('[data-testid="editor-canvas"]');
  await page.evaluate(() => localStorage.setItem('sauna-atlas:local:fail-writes', '1'));
  const box = await page.locator('[data-testid="editor-canvas"]').boundingBox();
  await deselect();
  await page.getByRole('button', { name: '편의', exact: true }).click();
  await page.click('[data-module="locker"]');
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.6);
  await page.waitForSelector('[data-testid="save-state"][data-state="error"]', { timeout: 10000 });
  check('실패 상태 표시', await text('[data-testid="save-state"]'), '저장 실패');
  const draft = await page.evaluate((id) => localStorage.getItem(`sauna-atlas:draft:${id}`), planId);
  checkTrue('브라우저 임시 저장본 보존', Boolean(draft), Boolean(draft));
  const stored = (await db()).plans.find((x) => x.id === planId);
  check('서버 저장본은 변경되지 않음', stored.canvas_data.objects.length, 15);
  await page.evaluate(() => localStorage.removeItem('sauna-atlas:local:fail-writes'));
  await page.getByRole('button', { name: '저장' }).first().click();
  await waitSaved();
  check('복구 후 저장', (await db()).plans.find((x) => x.id === planId).canvas_data.objects.length, 16);
});

await scenario('배포 후 이전 파일 없음 — 도면 편집기 자동 새로고침·안내', async () => {
  // 새 배포로 이전 청크가 지워지면 사이트는 index.html(200, text/html)을 돌려줍니다. 그 상황을 흉내 냅니다.
  // 서비스 워커 캐시가 가로채지 않도록 별도 컨텍스트(서비스 워커 차단)에 현재 로그인·데이터를 옮깁니다.
  const c2 = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', storageState: await ctx.storageState() });
  await c2.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
  const p2 = await c2.newPage();
  const errs = [];
  p2.on('pageerror', (e) => errs.push(e.message));
  let hits = 0;
  let failTimes = 1;
  await p2.route(/\/assets\/EditorPage-[^/]+\.js$/, async (r) => {
    hits++;
    if (hits <= failTimes) return r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html></html>' });
    return r.continue();
  });
  await p2.goto(BASE + '/');
  await p2.waitForLoadState('networkidle');
  await p2.goto(BASE + `/editor/${planId}`);
  await p2.waitForSelector('[data-testid="editor-canvas"]', { timeout: 15000 });
  check('이전 파일 실패 → 한 번 새로고침 후 편집기 열림', hits, 2);
  // 계속 실패하면 원시 오류 대신 안내 화면(무한 새로고침 없음)
  hits = 0;
  failTimes = 99;
  await p2.goto(BASE + '/');
  await p2.waitForLoadState('networkidle');
  await p2.goto(BASE + `/editor/${planId}`);
  await p2.waitForSelector('[data-testid="route-error"]', { timeout: 15000 });
  check('반복 실패 시 새로고침 안내 화면', await p2.getAttribute('[data-testid="route-error"]', 'data-kind'), 'chunk');
  await p2.waitForTimeout(1500);
  checkTrue('반복 실패 시 무한 새로고침 없음', hits <= 2, hits);
  checkTrue('원시 오류 문구 노출 없음', !(await p2.locator('body').innerText()).includes('Unexpected Application Error'), null);
  await c2.close();
});

await scenario('여러 층 평면도와 컬렉션 썸네일', async () => {
  await go(`/editor/${planId}`);
  await page.waitForSelector('[data-testid="editor-canvas"]');
  await page.getByRole('button', { name: '+ 층·공간 추가' }).click();
  await page.fill('#nf-floor', '2F');
  await page.click('[data-testid="create-floor"]');
  await page.waitForURL((u) => !u.pathname.endsWith(planId), { waitUntil: 'commit' });
  await page.waitForSelector('[data-testid="editor-canvas"]');
  const box = await page.locator('[data-testid="editor-canvas"]').boundingBox();
  await deselect();
  await page.getByRole('button', { name: '휴식', exact: true }).click();
  await page.click('[data-module="platform"]');
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await waitSaved();
  const d = await db();
  const plans = d.plans.filter((x) => x.user_place_id === d.plans.find((p) => p.id === planId).user_place_id);
  check('같은 장소의 평면도 2개', plans.length, 2);
  check('층 구분', plans.map((x) => x.floor).sort(), ['1F', '2F']);

  // 도감 카드는 공용 유형 그림을 쓰므로 도면 썸네일은 장소 상세의 '탕 도면' 탭에서 확인합니다.
  const placeId = d.plans.find((p) => p.id === planId).user_place_id;
  await go(`/my/saunas/${placeId}?tab=plans`);
  await page.waitForSelector('.place-plan-thumb');
  const objs = await page.locator('.place-plan-thumb').first().locator('svg [data-object-id], svg g').count();
  checkTrue('탕 도면 탭 첫 썸네일에 평면도 표시', objs > 3, objs);
  check('탕 도면 탭에 두 층 모두 표시', await page.locator('.place-plan-section article').count(), 2);
});

// ── 4. 위치 확인 → 공개 → 탐색 → 복제 ────────────────────────────────────────
await scenario('위치 확인 후 공동 도면 올리기·바로 반영·충돌 확인·변경 기록·되돌리기', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  let d = await db();
  const place = d.places.find((p) => p.custom_name === '스파레이');
  await go(`/my/saunas/${place.id}`);
  await mockAddressApi();
  await useLocalMapStyle(true);
  await page.click('[data-testid="confirm-location"]');
  await page.waitForURL(/\/saunas\/new/);
  await page.click('[data-testid="start-new-sauna"]');
  check('이름은 기존 장소 이름으로 채워짐', await page.inputValue('#ns-name'), '스파레이');
  checkTrue('위도·경도 입력란 없음', (await page.getByLabel(/위도|경도/).count()) === 0, null);
  await page.fill('#ns-addr-q', '테스트로 1');
  check('입력만으로는 주소 API를 호출하지 않음', addressCalls.search.length, 0);
  await page.click('[data-testid="ns-addr-search"]');
  await page.waitForSelector('[data-testid="address-candidate"]');
  check('검색 버튼을 눌러 1회 호출', addressCalls.search.length, 1);
  check('후보 선택 전에는 좌표 요청 없음', addressCalls.coord.length, 0);
  checkTrue('후보에 지번 주소 표시', (await text('[data-testid="address-candidate"]')).includes('지번'), await text('[data-testid="address-candidate"]'));
  await page.click('[data-testid="address-candidate"]');
  await page.waitForSelector('[data-testid="location-picker"][data-status="ready"]', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="picked-coords"]')?.getAttribute('data-lat'));
  const fromAddr = await pickerLatLng();
  check('좌표 요청 1회', addressCalls.coord.length, 1);
  checkTrue('주소로 찾은 좌표가 대한민국 범위', inKorea(fromAddr), fromAddr);
  checkTrue('지도에 핀 표시', (await page.locator('[data-testid="picker-marker"]').count()) === 1, null);
  // 핀을 끌어 미세 조정
  await page.locator('[data-testid="location-picker"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const mk = await page.locator('[data-testid="picker-marker"]').boundingBox();
  await page.mouse.move(mk.x + mk.width / 2, mk.y + mk.height - 4);
  await page.mouse.down();
  await page.mouse.move(mk.x + mk.width / 2 + 30, mk.y + mk.height - 4 - 20, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const dragged = await pickerLatLng();
  checkTrue('핀 드래그로 좌표 변경', dragged && (dragged.lat !== fromAddr.lat || dragged.lng !== fromAddr.lng), { fromAddr, dragged });
  checkTrue('드래그 후에도 대한민국 범위', inKorea(dragged), dragged);
  checkTrue('드래그 방향(동·북)과 좌표 변화 일치', dragged.lng > fromAddr.lng && dragged.lat > fromAddr.lat, { fromAddr, dragged });
  await page.fill('#ns-detail', '지하 1층');
  await shot('locate-new-sauna-390');
  await page.click('[data-testid="register-sauna"]');
  await page.waitForURL((u) => u.pathname.startsWith('/my/saunas/'), { waitUntil: 'commit' });
  await page.waitForLoadState('networkidle');
  d = await db();
  const linked = d.places.find((p) => p.custom_name === '스파레이' || p.sauna_id);
  checkTrue('개인 장소가 공용 사우나와 연결', Boolean(linked?.sauna_id), linked?.sauna_id ?? null);
  check('공용 사우나 1곳 생성', d.saunas.length, 1);
  check('방문 수 유지', d.visits.filter((v) => v.user_place_id === linked.id).length, 10);
  check('개인 장소를 새로 만들지 않음(같은 id)', linked.id, place.id);
  const created = d.saunas[0];
  check('도로명주소 저장', created.address, '테스트시 테스트구 테스트로 1');
  checkTrue('지번주소 저장', (created.parcel_address ?? '').startsWith('테스트시 테스트구 테스트동'), created.parcel_address);
  check('상세 주소 저장', created.detail_address, '지하 1층');
  check('좌표 출처', created.location_source, 'address_api');
  check('저장 좌표 = 지도 조정 좌표', [created.latitude, created.longitude], [dragged.lat, dragged.lng]);
  check('위치 확인 상태', created.location_status, 'confirmed');
  await useLocalMapStyle(false);
  await page.unroute('**/api/address/**');

  await page.getByRole('tab', {name:'탕 도면', exact:true}).click();
  await page.waitForSelector('[data-testid="my-working-plan"]');
  check('올리기 전 공동 도면 없음', await page.getByTestId('shared-plan').count(), 0);
  const firstWorking = page.getByTestId('my-working-plan').filter({ hasText: '1F' });
  await firstWorking.getByTestId('shared-upload-open').click();
  await page.click('[data-testid="confirm-shared-upload"]');
  await page.waitForSelector('[data-testid="shared-plan"]');
  d = await db();
  check('공동 도면 1개(1F)', d.sharedPlans.map((x) => x.floor), ['1F']);
  const sp = d.sharedPlans[0];
  check('처음 올린 판은 1판', sp.version, 1);
  const origin = d.plans.find((p) => p.id === planId);
  check('공동 도면 객체 수 = 내 작업본', sp.canvas_data.objects.length, origin.canvas_data.objects.length);
  checkTrue('공동 도면에 개인 평가·메모 없음', !JSON.stringify(sp.canvas_data).includes('personal'), null);
  check('작업본이 공동 도면 1판에 연결', [origin.shared_plan_id, origin.shared_base_version], [sp.id, 1]);
  await shot('shared-plans-390');

  // 작업본을 고쳐도 올리기 전에는 공동 도면이 바뀌지 않음 → 편집기에서 올리면 바로 2판
  await go(`/editor/${planId}`);
  await page.waitForSelector('[data-testid="editor-canvas"]');
  const box = await page.locator('[data-testid="editor-canvas"]').boundingBox();
  await page.getByRole('button', { name: '편의', exact: true }).click();
  await page.click('[data-module="fan"]');
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.55);
  await waitSaved();
  d = await db();
  check('작업본 자동 저장은 공동 도면에 반영되지 않음', d.sharedPlans[0].canvas_data.objects.length, sp.canvas_data.objects.length);
  await page.click('[data-testid="editor-upload"]');
  await page.click('[data-testid="confirm-shared-upload"]');
  await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).sharedPlans[0].version === 2, DB_KEY);
  d = await db();
  check('올리면 바로 반영(2판, 시설 +1)', [d.sharedPlans[0].version, d.sharedPlans[0].canvas_data.objects.length], [2, sp.canvas_data.objects.length + 1]);

  // 다른 사람이 먼저 3판을 올린 상황을 만든 뒤 올리면 확인을 받음
  await page.evaluate((k) => {
    const x = JSON.parse(localStorage.getItem(k));
    x.sharedPlans[0].version = 3;
    x.sharedPlans[0].canvas_data.objects = x.sharedPlans[0].canvas_data.objects.slice(0, 1);
    localStorage.setItem(k, JSON.stringify(x));
  }, DB_KEY);
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.35);
  await waitSaved();
  await page.click('[data-testid="editor-upload"]');
  await page.click('[data-testid="confirm-shared-upload"]');
  await page.waitForSelector('[data-testid="shared-force-upload"]');
  checkTrue('충돌 안내에 현재 판 표시', (await page.locator('[role="dialog"]').last().innerText()).includes('3판'), null);
  await page.click('[data-testid="shared-force-upload"]');
  await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).sharedPlans[0].version === 4, DB_KEY);
  d = await db();
  const v4Objects = d.sharedPlans[0].canvas_data.objects.length;
  check('덮어쓰기 후 4판 = 내 작업본', v4Objects, d.plans.find((p) => p.id === planId).canvas_data.objects.length);

  await go('/explore');
  check('/explore는 홈으로 이동', new URL(page.url()).pathname, '/');
  await page.waitForSelector('[data-testid="sauna-row"]');
  const exploreText = await page.locator('[data-testid="sauna-list"]').innerText();
  checkTrue('홈 목록에 공용 사우나 노출', exploreText.includes('스파레이'), exploreText.slice(0, 200));
  checkTrue('홈 목록의 방문 배지는 로그인한 본인 기록', exploreText.includes('10회 한탕'), exploreText.slice(0, 200));
  await go(`/explore/saunas/${sp.sauna_id}`);
  const saunaText = await page.locator('main').innerText();
  check('공개 상세 기본 탭은 정보', await page.locator('#place-tab-info').getAttribute('aria-selected'), 'true');
  check('상세 탭 5개(정보·먹거리·한줄평·탕 도면·나의 한탕)', await page.locator('.place-tabs [role=tab]').allInnerTexts(), ['정보', '먹거리', '한줄평', '탕 도면', '나의 한탕']);
  checkTrue('공개 상세에 입력하지 않은 정보(연락처)를 만들어 표시하지 않음', !saunaText.includes('연락처'), null);
  checkTrue('공개 상세에 개인 메모·방문 기록 비노출', !saunaText.includes('번째 방문') && !saunaText.includes('번째 한탕'), null);

  // 공동 도면 '수정하기'는 연결된 내 작업본을 엽니다(새로 복제하지 않음)
  await go(`/explore/saunas/${sp.sauna_id}?tab=plans`);
  await page.waitForSelector('[data-testid="shared-plan"]');
  checkTrue('공동 도면 카드에 판 번호', (await page.getByTestId('shared-plan').first().innerText()).includes('4판'), null);
  const plansBefore = (await db()).plans.length;
  await page.getByTestId('shared-plan').first().getByTestId('shared-edit').click();
  await page.waitForURL(/\/editor\//, { waitUntil: 'commit' });
  check('수정하기 → 연결된 작업본 편집', new URL(page.url()).pathname, `/editor/${planId}`);
  check('작업본을 새로 만들지 않음', (await db()).plans.length, plansBefore);

  // 관리자: 변경 기록과 되돌리기
  await go(`/explore/saunas/${sp.sauna_id}?tab=plans`);
  await page.getByTestId('shared-history-open').first().click();
  await page.waitForSelector('[data-testid="shared-history-item"]');
  check('변경 기록(최신순): 수정·수정·처음 올림', await page.locator('[data-testid="shared-history-item"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-kind'))), ['edit', 'edit', 'create']);
  await shot('shared-history-390');
  await page.getByTestId('shared-history-item').first().getByTestId('shared-history-revert').click();
  await page.getByRole('button', { name: '되돌리기', exact: true }).click();
  await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).sharedPlans[0].version === 5, DB_KEY);
  d = await db();
  check('되돌리면 덮어쓰기 직전(다른 사람의 3판) 상태로 복원', d.sharedPlans[0].canvas_data.objects.length, 1);
  check('되돌리기도 기록', d.sharedRevisions.filter((r) => r.kind === 'revert').length, 1);
  check('공개 스냅숏은 새로 만들지 않음', d.publications.length, 0);
});

// ── 5. 화면 크기별 스크린샷 ────────────────────────────────────────────────
// ── 4b. 주소 위치 등록: 오류 구분, 지도 직접 선택, 미확인 장소 일괄 등록 ─────────────
await scenario('주소 API 미설정·결과 없음·변환 실패 구분, 지도 직접 선택', async () => {
  await useLocalMapStyle(true);
  // 서버 함수는 있지만 키가 없는 상태(미리보기 서버의 실제 응답)
  await page.unroute('**/api/address/**').catch(() => {});
  await go('/saunas/new?name=' + encodeURIComponent('직접선택탕'));
  await page.click('[data-testid="start-new-sauna"]');
  await page.waitForSelector('[data-testid="address-unavailable"]');
  checkTrue('키 미설정 안내', (await text('[data-testid="address-unavailable"]')).includes('키가 서버에 설정되지 않았습니다'), await text('[data-testid="address-unavailable"]'));
  await page.fill('#ns-addr', '테스트시 테스트구 직접로 9');
  await page.waitForSelector('[data-testid="location-picker"][data-status="ready"]', { timeout: 20000 });
  check('지도 선택 전 위치 미확인', (await text('[data-testid="location-state"]')).includes('위치 미확인'), true);
  await page.locator('[data-testid="location-picker"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const box = await page.locator('[data-testid="location-picker"]').boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6);
  await page.waitForTimeout(150);
  const picked = await pickerLatLng();
  checkTrue('지도 클릭으로 핀 배치(대한민국 범위)', inKorea(picked), picked);
  checkTrue('위치 확인됨 표시', (await text('[data-testid="location-state"]')).includes('지도에서 고른 위치'), await text('[data-testid="location-state"]'));
  // 4. 장소 정보 — 장소 정보 관리와 같은 폼(모두 선택)
  await page.waitForSelector('[data-testid="place-info-draft"]');
  check('등록 화면에 자유 텍스트 요금·운영시간 입력 없음', await page.locator('#ns-fee, #ns-hours').count(), 0);
  check('등록 화면 장소 정보에 이름·주소 입력 없음', await page.locator('[data-testid="place-info-draft"] #ap-name').count(), 0);
  await page.fill('#ap-phone', '02-111-2222');
  await page.click('[data-testid="draft-tab-status"]');
  await page.click('[data-testid="tri-outdoor_bath"] [role=radio]:has-text("있음")');
  await page.click('[data-testid="tri-parking"] [role=radio]:has-text("없음")');
  await page.locator('[data-testid="place-info-draft"]').scrollIntoViewIfNeeded();
  await shot('new-sauna-info-390');
  await page.click('[data-testid="draft-tab-hours"]');
  await page.click('[data-testid="mode-daily"]');
  await page.fill('[data-testid="h-main-open"]', '06:00');
  await page.fill('[data-testid="h-main-close"]', '22:00');
  await page.click('[data-testid="draft-tab-prices"]');
  await page.click('.admin-presets button:has-text("기본 목욕료")');
  await page.locator('[data-testid="price-row"] input[aria-label="금액"]').nth(0).fill('만원');
  await page.click('[data-testid="register-sauna"]');
  await page.waitForTimeout(400);
  checkTrue('장소 정보 오류 시 등록하지 않음', !(await db()).saunas.some((x) => x.name === '직접선택탕') && new URL(page.url()).pathname === '/saunas/new', page.url());
  await page.locator('[data-testid="price-row"] input[aria-label="금액"]').nth(0).fill('11000');
  await page.click('[data-testid="register-sauna"]');
  await page.waitForURL(/\/explore\/saunas\//, { waitUntil: 'commit' });
  let d = await db();
  const s1 = d.saunas.find((x) => x.name === '직접선택탕');
  check('지도 선택 등록 — 출처 map_pick', s1?.location_source, 'map_pick');
  check('지도 선택 등록 — 주소 저장', s1?.address, '테스트시 테스트구 직접로 9');
  check('등록과 함께 기본 정보·시설 저장(나머지 미확인)', [s1?.phone, s1?.outdoor_bath, s1?.parking, s1?.fire_kiln], ['02-111-2222', 'yes', 'no', 'unknown']);
  check('등록과 함께 운영시간 7개 요일 저장', (d.info[s1.id]?.hours ?? []).filter((h) => h.status === 'open' && h.opens_at?.startsWith('06:00')).length, 7);
  check('등록과 함께 요금 저장(대표 요금)', (d.info[s1.id]?.prices ?? []).map((p) => [p.name, p.amount, p.is_representative]), [['기본 목욕료', 11000, true]]);
  check('자유 텍스트 요금·운영시간은 비움', [s1?.admission_fee ?? null, s1?.opening_hours ?? null], [null, null]);
  const shown = await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('11,000'), null, { timeout: 8000 }).then(() => true, () => false);
  checkTrue('상세 화면에 구조화 정보 표시', shown, null);

  // 결과 없음 / 호출 한도 / 좌표 변환 실패
  await mockAddressApi({ coord: 'fail' });
  await go('/saunas/new?name=' + encodeURIComponent('변환실패탕'));
  await page.click('[data-testid="start-new-sauna"]');
  await page.fill('#ns-addr-q', '없는주소 123');
  await page.click('[data-testid="ns-addr-search"]');
  await page.waitForSelector('[data-testid="address-no-results"]');
  checkTrue('결과 없음 안내', true, null);
  await page.fill('#ns-addr-q', '한도 초과로');
  await page.click('[data-testid="ns-addr-search"]');
  await page.waitForSelector('[data-testid="address-error"]');
  check('호출 제한 구분', await page.getAttribute('[data-testid="address-error"]', 'data-code'), 'rate_limited');
  await page.fill('#ns-addr-q', '실패로 7');
  await page.click('[data-testid="ns-addr-search"]');
  await page.click('[data-testid="address-candidate"]');
  await page.waitForSelector('[data-testid="coord-error"]');
  check('좌표 변환 실패 구분', await page.getAttribute('[data-testid="coord-error"]', 'data-code'), 'conversion_failed');
  check('변환 실패 시 임의 좌표 없음', await pickerLatLng(), null);
  // 위치 미확인으로 저장(주소는 유지)
  await page.click('[data-testid="register-sauna"]');
  await page.waitForURL(/\/explore\/saunas\//, { waitUntil: 'commit' });
  d = await db();
  const s2 = d.saunas.find((x) => x.name === '변환실패탕');
  check('미확인 저장 — 좌표 없음', [s2?.latitude, s2?.longitude, s2?.location_status], [null, null, 'unverified']);
  check('미확인 저장 — 주소는 저장', s2?.address, '테스트시 테스트구 실패로 7');

  // 같은 주소 재등록 → 중복 후보
  await mockAddressApi();
  await go('/saunas/new?name=' + encodeURIComponent('이름만다른탕'));
  await page.click('[data-testid="start-new-sauna"]');
  await page.fill('#ns-addr-q', '실패로 7');
  await page.click('[data-testid="ns-addr-search"]');
  await page.click('[data-testid="address-candidate"]');
  await page.waitForSelector('[data-testid="duplicate-candidates"]');
  checkTrue('같은 주소 중복 후보 표시', (await text('[data-testid="duplicate-candidates"]')).includes('같은 주소'), await text('[data-testid="duplicate-candidates"]'));
  checkTrue('중복 확인 전 등록 비활성', await page.locator('[data-testid="register-sauna"]').isDisabled(), null);
  // 등록된 사우나 검색(자체 DB)
  await page.getByLabel('등록된 사우나 검색').fill('직접선택');
  await page.waitForSelector('[data-testid="existing-saunas"]');
  checkTrue('새로 등록한 사우나가 자체 DB 검색에 나옴', (await text('[data-testid="existing-saunas"]')).includes('직접선택탕'), null);
  await useLocalMapStyle(false);
});

await scenario('미확인 장소 위치 일괄 등록 — 실패한 곳만 다시 시도, 기록 보존', async () => {
  await mockAddressApi();
  await useLocalMapStyle(true);
  let d = await db();
  const before = { places: d.places.length, visits: d.visits.length, wishes: d.wishlists.length, plans: d.plans.length };
  const unlocatedBefore = d.places.filter((p) => !p.sauna_id).length;
  await go('/my');
  checkTrue('MY에 미확인 장소 안내', await page.locator('[data-testid="unlocated-banner"]').isVisible(), null);
  await go('/my/locations');
  check('미확인 장소만 표시', await page.locator('[data-testid="locate-row"]').count(), unlocatedBefore);
  const targets = [];
  for (let i = 0; i < 2; i++) {
    const row = page.locator('[data-testid="locate-row"][data-status="unstaged"]').first();
    const id = await row.getAttribute('data-place-id');
    targets.push(id);
    await row.locator('[data-testid="locate-open"]').click();
    await row.getByLabel('주소 검색').fill(`일괄로 ${i + 11}`);
    await row.getByRole('button', { name: '검색' }).click();
    await row.locator('[data-testid="address-candidate"]').click();
    await row.locator('[data-testid="location-picker"][data-status="ready"]').waitFor({ timeout: 20000 });
    await page.waitForFunction((pid) => document.querySelector(`[data-place-id="${pid}"] [data-testid="picked-coords"]`)?.getAttribute('data-lat'), id);
    const confirm = row.locator('[data-testid="locate-confirm"]');
    if (await confirm.isDisabled()) {
      const cb = row.getByRole('checkbox');
      if (await cb.count()) await cb.check();
    }
    await confirm.click();
  }
  check('확정 대기 2곳', await page.locator('[data-testid="locate-row"][data-status="idle"]').count(), 2);
  await shot('locate-batch-390');
  // 쓰기 실패 → 실패 표시
  await page.evaluate(() => localStorage.setItem('sauna-atlas:local:fail-writes', '1'));
  await page.click('[data-testid="locate-save-all"]');
  await page.waitForSelector('[data-testid="locate-retry"]', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="locate-row"][data-status="saving"]').length === 0 && !document.querySelector('[data-testid="locate-save-all"][disabled]'));
  check('실패 2곳 표시', await page.locator('[data-testid="locate-row"][data-status="failed"]').count(), 2);
  d = await db();
  check('실패 시 장소 변경 없음', d.places.filter((p) => targets.includes(p.id) && p.sauna_id).length, 0);
  // 복구 후 실패한 곳만 다시 시도
  await page.evaluate(() => localStorage.removeItem('sauna-atlas:local:fail-writes'));
  await page.click('[data-testid="locate-retry"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="locate-done"] li').length === 2, null, { timeout: 15000 });
  await page.waitForTimeout(300);
  d = await db();
  const linked = d.places.filter((p) => targets.includes(p.id));
  check('두 장소 모두 연결(같은 id 유지)', linked.filter((p) => p.sauna_id).length, 2);
  checkTrue('연결된 사우나 좌표가 대한민국 범위', linked.every((p) => inKorea(((s) => s && { lat: s.latitude, lng: s.longitude })(d.saunas.find((x) => x.id === p.sauna_id)))), null);
  check('장소·방문·예정·평면도 수 보존', { places: d.places.length, visits: d.visits.length, wishes: d.wishlists.length, plans: d.plans.length }, before);
  check('목록에서 저장된 곳 제외', await page.locator('[data-testid="locate-row"]').count(), unlocatedBefore - 2);
  await go('/my/map');
  await page.waitForTimeout(300);
  await useLocalMapStyle(false);
  await page.unroute('**/api/address/**');
});

await scenario('홈 탐색 — 목록·지도 공유 상태, 전체화면, 정렬, 하단 메뉴', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await useLocalMapStyle(true);
  await go('/explore?q=스파');
  check('/explore 검색어가 홈으로 전달', new URL(page.url()).searchParams.get('q'), '스파');
  await page.waitForSelector('[data-testid="sauna-row"]');
  check('검색 입력란에 검색어 유지', await page.inputValue('[data-testid="home-search"]'), '스파');
  const rows = await page.locator('[data-testid="sauna-row"]').allInnerTexts();
  checkTrue('검색 결과는 검색어를 포함', rows.length > 0 && rows.every((r) => r.includes('스파')), rows);
  checkTrue('목록 행에 상세보기 문구·화살표 없음', !rows.some((r) => /상세보기|→/.test(r)), rows[0]);
  const mapBox = await page.locator('[data-testid="explorer-map"]').boundingBox();
  checkTrue('모바일 지도 높이 240~300px', mapBox && mapBox.height >= 240 && mapBox.height <= 300, mapBox?.height);
  const opts = await page.$$eval('[data-testid="explorer-sort"] option', (os) => os.map((o) => o.textContent));
  checkTrue('위치 미허용 시 거리순 정렬 없음', !opts.some((o) => o.includes('거리')), opts);
  await page.selectOption('[data-testid="explorer-sort"]', { index: 1 });
  const sortVal = new URL(page.url()).searchParams.get('sort');
  await page.click('[data-testid="map-fullscreen"]');
  await page.waitForTimeout(200);
  const full = await page.locator('[data-testid="explorer-map"]').boundingBox();
  checkTrue('지도 전체화면', full.height >= 800, full);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('전체화면 닫은 뒤 검색어 유지', await page.inputValue('[data-testid="home-search"]'), '스파');
  check('전체화면 닫은 뒤 정렬 유지', new URL(page.url()).searchParams.get('sort'), sortVal);
  const nav = await page.locator('nav.safe-bottom a, nav.safe-bottom button').allInnerTexts().catch(() => []);
  checkTrue('하단 메뉴 5개(홈·탕방·+·도감·MY), 광장·회원증·탕 설계소·한탕주의자 없음', nav.length === 5 && nav[1].includes('탕방') && !nav.some((t) => /광장|회원증|탕 설계소|전국한탕|한탕주의자/.test(t)), nav);
  const home = await page.locator('main').innerText();
  checkTrue('홈에 개인 위젯(목욕권·최근 한탕) 없음', !home.includes('최근 한탕') && !home.includes('누적 한탕'), null);
  checkTrue('홈에 탕방 콘텐츠(요즘 뜨는 탕·최근 한줄평) 없음', !home.includes('요즘 뜨는 탕') && !home.includes('최근 한줄평'), null);
  await shot('home-explorer-390');
  await useLocalMapStyle(false);
});

await scenario('평점·한줄평 — 방문 필수, 기본 공개, 설정에서 공개 범위 변경, 방문 삭제 시 공개 제외', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  let d = await db();
  const spa = d.places.find((p) => p.custom_name === '스파레이' && p.sauna_id);
  await go(`/my/saunas/${spa.id}?tab=reviews`);
  await page.click('[data-testid="review-open"]');
  await page.waitForSelector('[data-testid="review-editor"]');
  check('평가마다 공개 여부를 묻지 않음', await page.locator('[data-testid="review-editor"] input[type="checkbox"]').count(), 0);
  check('설정에 따른 공개 안내(기본 공개)', (await text('[data-testid="review-visibility"]')).startsWith('평점 공개 · 한줄평 공개'), true);
  const four = page.locator('[data-testid="review-editor"] [role="radio"][aria-label^="4탕"]');
  if ((await four.getAttribute('aria-checked')) !== 'true') await four.click();
  await page.fill('[data-testid="review-text"]', '물이 뜨겁고 냉탕이 깊습니다.');
  await page.click('[data-testid="review-save"]');
  await page.waitForTimeout(400);
  d = await db();
  const r1 = d.reviews.find((r) => r.sauna_id === spa.sauna_id);
  checkTrue('저장하면 기본으로 평점·한줄평 공개', r1 && r1.is_rating_public === true && r1.is_review_public === true, r1);
  check('개인 평점은 user_places에 1개만 저장', d.places.find((p) => p.id === spa.id).rating != null, true);
  let items = await page.locator('[data-testid="review-item"]').allInnerTexts();
  checkTrue('공개 목록에 본문 표시', items.some((t) => t.includes('냉탕')), items);
  const statsBefore = await page.locator('[data-testid="public-score"]').innerText().catch(() => '');
  checkTrue('공개 평점 1개 → 평균 표시(1자리)', /\d\.\d/.test(statsBefore) || /\d/.test(statsBefore), statsBefore);
  check('공개 프로필이 꺼져 있으면 작성자 링크 없음', await page.locator('[data-testid="review-author-link"]').count(), 0);

  // 설정에서 한줄평 공개를 끄면 기존 평가에도 바로 적용
  await go('/my/settings');
  await page.click('[data-testid="settings-privacy-link"] a');
  await page.waitForSelector('[data-testid="review-settings"]');
  check('설정 기본값: 평점·한줄평 공개 켜짐', [await page.isChecked('[data-testid="pv-review_rating_public"]'), await page.isChecked('[data-testid="pv-review_text_public"]')], [true, true]);
  await page.click('[data-testid="pv-review_text_public"]');
  await page.waitForTimeout(400);
  d = await db();
  check('한줄평 공개를 끄면 기존 평가 비공개', [d.reviews.find((r) => r.sauna_id === spa.sauna_id).is_rating_public, d.reviews.find((r) => r.sauna_id === spa.sauna_id).is_review_public], [true, false]);
  await go(`/my/saunas/${spa.id}?tab=reviews`);
  items = await page.locator('[data-testid="review-item"]').allInnerTexts();
  checkTrue('비공개 한줄평 본문은 공개 목록에 없음', !items.some((t) => t.includes('냉탕')), items);
  await page.click('[data-testid="review-open"]');
  check('편집 화면에 설정 반영', (await text('[data-testid="review-visibility"]')).startsWith('평점 공개 · 한줄평 비공개'), true);
  await page.click('[data-testid="review-save"]');
  await page.waitForTimeout(300);
  check('다시 저장해도 설정대로 비공개 유지', (await db()).reviews.find((r) => r.sauna_id === spa.sauna_id).is_review_public, false);
  await go('/my/privacy');
  await page.click('[data-testid="pv-review_text_public"]');
  await page.waitForTimeout(400);
  check('다시 켜면 공개', (await db()).reviews.find((r) => r.sauna_id === spa.sauna_id).is_review_public, true);
  await go(`/my/saunas/${spa.id}?tab=reviews`);
  const tooLong = 'ㄱ'.repeat(151);
  await page.click('[data-testid="review-open"]');
  await page.fill('[data-testid="review-text"]', tooLong);
  check('150자 초과 입력 제한', (await page.inputValue('[data-testid="review-text"]')).length, 150);
  await page.fill('[data-testid="review-text"]', '물이 뜨겁고 냉탕이 깊습니다.');
  await page.click('[data-testid="review-save"]');
  await page.waitForTimeout(300);

  // 방문이 1회뿐인 장소에서 방문을 지우면 한줄평은 남고 공개 목록에서만 빠져야 합니다.
  d = await db();
  const today = new Date().toISOString().slice(0, 10);
  const single = d.places.find((p) => p.sauna_id && p.id !== spa.id && d.visits.filter((v) => v.user_place_id === p.id && v.visit_date <= today).length >= 1);
  checkTrue('검증용 연결 장소 존재', Boolean(single), null);
  if (!single) return;
  await go(`/my/saunas/${single.id}?tab=reviews`);
  await page.click('[data-testid="review-open"]');
  await page.fill('[data-testid="review-text"]', '방문 검증용 한줄평');
  await page.click('[data-testid="review-save"]');
  await page.waitForTimeout(300);
  check('방문 장소 한줄평 공개', (await page.locator('[data-testid="review-item"]').allInnerTexts()).filter((t) => t.includes('방문 검증용')).length, 1);
  const visitsOf = (dd) => dd.visits.filter((v) => v.user_place_id === single.id);
  const keepVisits = visitsOf(d);
  for (const v of keepVisits) {
    await go(`/visits/${v.id}/edit`);
    await page.getByRole('button', { name: '삭제' }).first().click();
    await page.locator('[role="dialog"]').getByRole('button', { name: '삭제' }).click();
    await page.waitForTimeout(300);
  }
  d = await db();
  check('방문 기록 모두 삭제됨', visitsOf(d).length, 0);
  checkTrue('한줄평 자체는 삭제되지 않음', d.reviews.some((r) => r.sauna_id === single.sauna_id && r.content === '방문 검증용 한줄평'), null);
  await go(`/explore/saunas/${single.sauna_id}?tab=reviews`);
  await page.waitForSelector('[data-testid="sauna-reviews"]');
  check('방문 삭제 후 공개 목록에서 제외', (await page.locator('[data-testid="review-item"]').allInnerTexts()).filter((t) => t.includes('방문 검증용')).length, 0);
  const rv = await page.locator('[data-testid="sauna-reviews"]').innerText();
  checkTrue('평가 0개일 때 0점 표시 없음', !/\b0\.0\b/.test(rv), rv.slice(0, 120));
  await go('/my/reviews');
  const mine = await text('[data-testid="my-reviews"]');
  checkTrue('나의 한줄평에 방문 없음 표시', mine.includes('방문 기록 없음'), mine);
  await shot('my-reviews-390');
});

await scenario('공개 프로필 — 기본 공개, 모두 끄기, 미리보기, 항목별 공개, 장소 숨김, 사용자 검색', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await go('/my/profile');
  await page.fill('[data-testid="pf-username"]', 'Tang_Tester');
  check('아이디는 소문자로 정리', await page.inputValue('[data-testid="pf-username"]'), 'tang_tester');
  await page.click('[data-testid="profile-save"]');
  await page.waitForTimeout(300);
  let d = await db();
  check('아이디 저장', d.profile.username, 'tang_tester');

  // 새 계정 기본값: 모두 공개·집계 동의(한탕 소식 공유는 미구현이라 꺼짐)
  await go('/my/privacy');
  const sw0 = await page.$$eval('[data-testid="privacy-settings"] input[type=checkbox]', (els) => els.map((e) => e.checked));
  checkTrue('새 계정 공개 설정 기본 켜짐(한탕 소식 공유 제외)', sw0.length === 9 && sw0.slice(0, 8).every(Boolean) && sw0[8] === false, sw0);
  check('방문 통계 집계 기본 동의', await page.isChecked('[data-testid="pv-share_visit_stats"]'), true);
  await go('/users/tang_tester');
  await page.waitForSelector('[data-testid="public-profile"]');
  checkTrue('기본 공개: 아이디를 정하면 프로필이 바로 보임', (await page.locator('[data-testid="public-profile"]').count()) === 1, null);
  // 이하: 사용자가 모두 끈 상태에서 항목별 공개를 검증
  await go('/my/privacy');
  for (const k of ['show_visited_places', 'show_total_visit_count', 'show_place_visit_count', 'show_ratings', 'show_reviews', 'show_public_floorplans', 'is_searchable', 'is_public']) {
    await page.uncheck(`[data-testid="pv-${k}"]`);
    await page.waitForTimeout(200);
  }
  d = await db();
  checkTrue('모두 끄기 저장', ['is_public', 'is_searchable', 'show_visited_places', 'show_reviews', 'show_ratings'].every((k) => d.privacy[k] === false), d.privacy);

  await go('/users/tang_tester');
  checkTrue('공개 설정을 끄면 프로필 비노출', (await page.locator('[data-testid="public-profile"]').count()) === 0, null);
  await go('/users/no_such_user_1');
  const missing = await page.locator('main').innerText();
  await go('/users/tang_tester');
  check('비공개 프로필과 없는 아이디는 같은 화면', (await page.locator('main').innerText()).replace(/tang_tester|no_such_user_1/g, ''), missing.replace(/tang_tester|no_such_user_1/g, ''));

  await go('/my/privacy');
  const sw = await page.$$eval('[data-testid="privacy-settings"] input[type=checkbox]', (els) => els.map((e) => e.checked));
  checkTrue('끈 설정 유지(새로고침 후)', sw.every((c) => c === false), sw);
  check('공개 프로필 꺼짐이면 검색 노출 선택 불가', await page.isDisabled('[data-testid="pv-is_searchable"]'), true);
  check('한탕 소식 공유는 준비 중(선택 불가)', await page.isDisabled('[data-testid="pv-share_activity"]'), true);
  await page.check('[data-testid="pv-show_visited_places"]');
  await page.waitForTimeout(250);
  await go('/users/tang_tester?preview=1');
  await page.waitForSelector('[data-testid="profile-preview-banner"]');
  checkTrue('미리보기는 프로필 공개 전에도 구성 확인 가능', (await page.locator('[data-testid="profile-dex"]').count()) === 1, null);

  await go('/my/privacy');
  await page.check('[data-testid="pv-is_public"]');
  await page.waitForTimeout(250);
  await page.check('[data-testid="pv-show_reviews"]');
  await page.waitForTimeout(250);
  await go('/users/tang_tester');
  await page.waitForSelector('[data-testid="public-profile"]');
  const prof = await page.locator('main').innerText();
  checkTrue('공개 도감에 스파레이', prof.includes('스파레이'), prof.slice(0, 300));
  checkTrue('공개 화면에 방문 날짜·메모·지출 없음', !/20\d\d[.-]\d\d[.-]\d\d/.test(prof.replace(/작성|수정/g, '')) && !prof.includes('원'), prof.slice(0, 300));
  check('방문 횟수 미공개 시 목욕권에 횟수 없음', /누적 한탕/.test(await page.locator('[data-testid="public-ticket"]').innerText().catch(() => '')), false);
  await shot('profile-public-390');

  // 한줄평 탭 → 작성자 링크 생김
  d = await db();
  const spa = d.places.find((p) => p.custom_name === '스파레이' && p.sauna_id);
  await go(`/explore/saunas/${spa.sauna_id}?tab=reviews`);
  await page.waitForSelector('[data-testid="review-item"]');
  check('공개 프로필이면 작성자 링크 표시', await page.locator('[data-testid="review-author-link"]').count(), 1);

  // 장소별 숨김
  await go('/my/privacy');
  await page.getByLabel('스파레이 공개 프로필에 표시').click();
  await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k)).places.some((p) => p.custom_name === '스파레이' && p.hidden_from_profile), DB_KEY);
  await go('/users/tang_tester');
  await page.waitForSelector('[data-testid="public-profile"]');
  checkTrue('숨긴 장소는 공개 도감에서 제외', !(await page.locator('[data-testid="profile-dex"]').innerText()).includes('스파레이'), null);
  await go('/my/privacy');
  await page.getByLabel('스파레이 공개 프로필에 표시').click();
  await page.waitForFunction((k) => !JSON.parse(localStorage.getItem(k)).places.some((p) => p.custom_name === '스파레이' && p.hidden_from_profile), DB_KEY);

  // 사용자 검색: 검색 노출을 켠 경우에만
  await go('/?type=user&q=tang');
  await page.waitForTimeout(500);
  check('검색 노출 꺼짐이면 검색되지 않음', await page.locator('[data-testid="user-result"]').count(), 0);
  await go('/my/privacy');
  await page.check('[data-testid="pv-is_searchable"]');
  await page.waitForTimeout(250);
  await go('/');
  await page.fill('[data-testid="home-search"]', 'tang');
  await page.click('[data-testid="search-type-user"]');
  await page.waitForSelector('[data-testid="user-result"]', { timeout: 5000 });
  check('닉네임·아이디로 검색', await page.locator('[data-testid="user-result"]').count(), 1);
  await page.fill('[data-testid="home-search"]', 'local@');
  await page.waitForTimeout(600);
  check('이메일 형태로는 검색되지 않음', await page.locator('[data-testid="user-result"]').count(), 0);
  await shot('user-search-390');

  // 원래대로(이후 시나리오에 영향 없게) 공개 끄기
  await go('/my/privacy');
  await page.uncheck('[data-testid="pv-is_public"]');
  await page.waitForTimeout(250);
  d = await db();
  check('공개 프로필 끄면 검색 노출도 꺼짐', [d.privacy.is_public, d.privacy.is_searchable], [false, false]);
});

await scenario('탕방 — 5칸 메뉴, 추천·한줄평 2탭, 실데이터만, 집계 동의, 한줄평·한탕 계획 연결', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await go('/discover');
  await page.waitForSelector('[data-testid="discover"]');
  // 메뉴: + 버튼이 가로 정중앙, 탕방 활성
  const plus = await page.locator('nav.safe-bottom a[aria-label="한탕 완료"]').boundingBox();
  checkTrue('+ 버튼 가로 중앙(±1px)', Math.abs(plus.x + plus.width / 2 - 195) <= 1, plus);
  check('탕방 메뉴 활성', await page.locator('nav.safe-bottom a[aria-label="탕방"]').getAttribute('aria-current'), 'page');
  check('+ 버튼은 활성 표시 없음', await page.locator('nav.safe-bottom a[aria-label="한탕 완료"]').getAttribute('aria-current'), null);
  await page.waitForTimeout(400);
  const tabs = await page.locator('[role="tablist"][aria-label="탕방 분류"] [role="tab"]').allInnerTexts();
  check('탭: 추천·한줄평만(인기탕·신규탕 없음)', tabs, ['추천', '한줄평']);
  const main = await page.locator('main').innerText();
  check('공개 평점 3명 미달 → 별점 높은 인기탕 숨김', await page.locator('[data-testid="discover-rated"]').count(), 0);
  check('추천 탭에 최근 한줄평·별점 높은 인기탕 외 섹션 없음', await page.locator('[data-testid="discover-trending"], [data-testid="discover-new"], [data-testid="discover-revisit"], [data-testid="discover-plans"]').count(), 0);
  check('탕방에 지도 없음', await page.locator('[data-testid="explorer-map"], .maplibregl-map').count(), 0);
  checkTrue('최근 한줄평에 공개 한줄평 표시', (await page.locator('[data-testid="discover-recent-reviews"]').innerText()).includes('냉탕'), null);
  checkTrue('개인 방문 통계·SNS 요소·상세보기 없음', !/\d+회 한탕|좋아요|댓글|구독|팔로우|상세보기|인정탕/.test(main), main.slice(0, 300));
  await shot('discover-recommend-390');

  // 한줄평 카드: 목욕탕 → 한줄평 탭, 작성자 링크는 공개 프로필일 때만
  check('비공개 프로필 작성자는 링크 없음', await page.locator('[data-testid="discover-author-link"]').count(), 0);
  checkTrue('한줄평 카드 안에 중첩 링크 없음', (await page.$$eval('[data-testid="discover-review"] a a', (x) => x.length)) === 0, null);
  await page.locator('[data-testid="discover-review"] .discover-review-head').first().click();
  await page.waitForURL(/\/explore\/saunas\/.+\?tab=reviews/);
  checkTrue('목욕탕명 → 상세 한줄평 탭', page.url().includes('tab=reviews'), page.url());

  // 한줄평 탭: 서버 필터·정렬
  await go('/discover?tab=reviews');
  await page.waitForSelector('[data-testid="discover-review-list"]');
  const n0 = await page.locator('[data-testid="discover-review"]').count();
  checkTrue('한줄평 탭 목록', n0 >= 1, n0);
  const region = await page.$$eval('[data-testid="discover-region"] option', (os) => os.map((o) => o.value).filter(Boolean));
  checkTrue('지역 선택지는 실제 데이터에서', region.length >= 1, region);
  await page.selectOption('[data-testid="discover-category"]', 'hot_spring').catch(() => {});
  await page.waitForTimeout(300);
  const hs = await page.locator('[data-testid="discover-review"]').count();
  checkTrue('유형 필터로 목록이 좁혀짐(온천 한줄평 없음)', hs < n0 || (await page.locator('[data-testid="discover-category"] option[value="hot_spring"]').count()) === 0, { n0, hs });
  const catBefore = (await page.locator('[data-testid="discover-category"]').inputValue()) || null;
  await page.click('[data-testid="discover-tab-recommend"]');
  await page.waitForTimeout(200);
  check('탭을 옮겨도 유형 필터 유지', new URL(page.url()).searchParams.get('cat'), catBefore);
  await go('/discover?tab=reviews');
  await page.selectOption('[data-testid="discover-review-sort"]', 'rating_high');
  await page.waitForTimeout(300);
  check('정렬은 URL에 유지', new URL(page.url()).searchParams.get('sort'), 'rating_high');
  await shot('discover-reviews-390');

  check('예전 인기탕·신규탕 주소는 추천으로 열림', await (async () => { await go('/discover?tab=new'); await page.waitForTimeout(300); return page.locator('[data-testid="discover-tab-recommend"]').getAttribute('aria-selected'); })(), 'true');

  // 장소 카드 한탕 계획 저장(기존 wishlists) — 지역 목록 카드(탕방 카드와 같은 부품)
  await page.evaluate((k) => {
    const x = JSON.parse(localStorage.getItem(k));
    const base = x.saunas.find((s) => s.visibility === 'public');
    x.saunas.push({ ...base, id: crypto.randomUUID(), name: '계획저장탕', normalized_name: '계획저장탕', region: '강원 춘천시', address: '강원특별자치도 춘천시 테스트로 1', external_place_id: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    localStorage.setItem(k, JSON.stringify(x));
  }, DB_KEY);
  await go('/explore/area/gangwon');
  await page.waitForSelector('[data-testid="topic-list"] [data-testid="discover-card"]');
  let d = await db();
  const before = d.wishlists.filter((w) => w.status === 'planned').length;
  const card = page.locator('[data-testid="topic-list"] [data-testid="discover-card"]').filter({ has: page.locator('[data-testid="discover-save"][aria-pressed="false"]') }).first();
  const save = card.locator('[data-testid="discover-save"]');
  await save.click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="discover-save"][aria-pressed="true"]').length > 0);
  d = await db();
  check('한탕 계획 1건 추가', d.wishlists.filter((w) => w.status === 'planned').length, before + 1);
  check('저장해도 상세로 이동하지 않음', new URL(page.url()).pathname.startsWith('/explore/area/'), true);
  const pressed = page.locator('[data-testid="discover-save"][aria-pressed="true"]').first();
  await pressed.click();
  await page.waitForTimeout(400);
  d = await db();
  check('다시 누르면 계획에서 빠짐(중복 저장 없음)', d.wishlists.filter((w) => w.status === 'planned').length, before);

  // 집계 동의: 새 계정 기본 동의, 공개 프로필과 별개, 철회 시 '이전 기록 포함'도 꺼짐
  await go('/my/privacy');
  check('방문 통계 집계 기본 동의(공개 프로필을 꺼도 유지)', await page.isChecked('[data-testid="pv-share_visit_stats"]'), true);
  await page.uncheck('[data-testid="pv-share_visit_stats"]');
  await page.waitForTimeout(250);
  check('철회하면 이전 기록 포함 선택 불가', await page.isDisabled('[data-testid="pv-visit_stats_include_past"]'), true);
  await page.check('[data-testid="pv-share_visit_stats"]');
  await page.waitForTimeout(250);
  await page.check('[data-testid="pv-visit_stats_include_past"]');
  await page.waitForTimeout(250);
  d = await db();
  checkTrue('동의 저장(공개 프로필은 꺼진 채)', d.privacy.share_visit_stats && d.privacy.visit_stats_include_past && !d.privacy.is_public && Boolean(d.statsSince), d.privacy);
  await go('/my/privacy');
  await page.uncheck('[data-testid="pv-share_visit_stats"]');
  await page.waitForTimeout(250);
  d = await db();
  check('철회 시 이전 기록 포함도 꺼짐', [d.privacy.share_visit_stats, d.privacy.visit_stats_include_past, d.statsSince ?? null], [false, false, null]);

  // PC: 탕방 메뉴
  await page.setViewportSize({ width: 1280, height: 900 });
  await go('/discover');
  const side = await page.locator('.desktop-header nav[aria-label="주 메뉴"] a').allInnerTexts();
  check('PC 메뉴 순서(상단 헤더)', side.map((t) => t.trim()), ['홈', '탕방', '한탕 도감', 'MY', '한탕 완료']);
  await shot('discover-recommend-1280');
  await page.setViewportSize({ width: 390, height: 844 });
});

let INFO_A = null;
await scenario('장소 정보 — 관리자 입력·JSON 부분 업데이트·복수 조건 필터·상세 반영', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  const d0 = await db();
  // 등록 화면에서 시설을 입력한 곳(직접선택탕)이 홈 필터에 바로 잡히는지 먼저 확인합니다.
  const reg = d0.saunas.find((x) => x.name === '직접선택탕');
  await go('/');
  await page.waitForSelector('[data-testid="feature-filters"]');
  await page.click('[data-testid="feature-outdoor_bath"]');
  await page.waitForTimeout(300);
  const outdoorRows = await page.locator('[data-testid="sauna-row"]').allInnerTexts();
  checkTrue('등록 화면에서 입력한 시설이 필터에 바로 반영(노천탕 = 직접선택탕)', outdoorRows.length === 1 && outdoorRows[0].includes('직접선택탕'), outdoorRows);
  await page.click('[data-testid="feature-filters"] button:first-child');
  // 이후 검사는 구조화 정보가 없는 공개 장소 기준이므로 이 장소는 숨김 처리합니다(관리자 숨기기와 같은 상태).
  await page.evaluate(([k, id]) => {
    const x = JSON.parse(localStorage.getItem(k));
    x.saunas.find((s) => s.id === id).visibility = 'hidden';
    localStorage.setItem(k, JSON.stringify(x));
  }, [DB_KEY, reg.id]);
  const pubs = d0.saunas.filter((x) => x.visibility === 'public' && x.id !== reg.id);
  checkTrue('공개 장소 3곳 이상', pubs.length >= 3, pubs.length);
  const [A, B, C] = pubs;
  INFO_A = A.id;
  const before = { visits: d0.visits.length, reviews: d0.reviews.length, plans: d0.plans.length, saunas: d0.saunas.map((x) => [x.id, x.name, x.category, x.address, x.latitude]) };

  // 전국한탕: 대표 유형 칩 대신 핵심 속성 4개 + 필터
  await go('/');
  await page.waitForSelector('[data-testid="feature-filters"]');
  const chips = await page.locator('[data-testid="feature-filters"] button').allInnerTexts();
  check('상단 필터 = 전체·여성전용·프라이빗·노천탕·불가마·필터', chips.map((t) => t.replace(/\d+$/, '').trim()), ['전체', '여성전용', '프라이빗', '노천탕', '불가마', '필터']);
  checkTrue('시설 유형(찜질방·온천 등) 필터 없음', !chips.some((t) => /찜질방|온천|한증막|사우나|목욕탕/.test(t)), chips);
  await page.click('[data-testid="feature-outdoor_bath"]');
  await page.waitForTimeout(300);
  check('미확인 장소는 노천탕 조건에서 제외(0곳)', await page.locator('[data-testid="sauna-row"]').count(), 0);
  await page.click('[data-testid="feature-filters"] button:first-child');

  // 관리자: 시설·편의(확인된 항목만), 운영시간, 요금, 먹거리
  await go(`/admin/places/${A.id}?tab=status`);
  await page.waitForSelector('[data-testid="admin-place"]');
  for (const k of ['outdoor_bath', 'fire_kiln', 'restaurant']) await page.click(`[data-testid="tri-${k}"] [role=radio]:has-text("있음")`);
  await page.click('[data-testid="tri-snack_bar"] [role=radio]:has-text("없음")');
  await page.click('[data-testid="admin-save"]');
  await page.waitForTimeout(300);
  let d = await db();
  let a = d.saunas.find((x) => x.id === A.id);
  check('시설 저장(있음/없음) · 나머지는 미확인 유지', [a.outdoor_bath, a.fire_kiln, a.restaurant, a.snack_bar, a.women_only, a.parking], ['yes', 'yes', 'yes', 'no', 'unknown', 'unknown']);

  await page.click('[data-testid="admin-tab-hours"]');
  await page.click('[data-testid="mode-daily"]');
  await page.fill('[data-testid="h-main-open"]', '06:00');
  await page.fill('[data-testid="h-main-close"]', '23:00');
  await page.fill('#h-last', '22:00');
  await page.click('[data-testid="closed-wed"]');
  await page.click('[data-testid="admin-save"]');
  await page.waitForTimeout(300);
  d = await db();
  check('매일 동일 입력 → 7개 요일 행(수 휴무)', d.info[A.id].hours.map((h) => h.status).join(','), 'open,open,closed,open,open,open,open');

  await page.click('[data-testid="admin-tab-prices"]');
  await page.click('.admin-presets button:has-text("기본 목욕료")');
  await page.click('.admin-presets button:has-text("세신")');
  await page.locator('[data-testid="price-row"] input[aria-label="금액"]').nth(0).fill('12000');
  await page.locator('[data-testid="price-row"] input[aria-label="금액"]').nth(1).fill('30000');
  await page.click('[data-testid="add-price"]');
  await page.locator('[data-testid="price-row"] input[aria-label="요금명"]').nth(2).fill('찜질복 대여');
  await page.click('[data-testid="admin-save"]');
  await page.waitForTimeout(300);
  d = await db();
  check('요금 3개 저장 · 미입력 금액은 미확인(null) · 대표는 기본 목욕료', d.info[A.id].prices.map((p) => [p.name, p.amount, p.is_representative]), [['기본 목욕료', 12000, true], ['세신', 30000, false], ['찜질복 대여', null, false]]);
  await page.locator('[data-testid="price-row"]').nth(2).locator('button[aria-label$="삭제"]').click();
  await page.click('[data-testid="admin-save"]');
  await page.click('[role=dialog] button:has-text("삭제하고 저장")');
  await page.waitForTimeout(300);
  check('요금 삭제는 확인 후 반영', (await db()).info[A.id].prices.length, 2);

  await page.click('[data-testid="admin-tab-menus"]');
  await page.click('[data-testid="add-menu"]');
  await page.locator('[data-testid="menu-row"] input[aria-label="메뉴명"]').nth(0).fill('미역국 정식');
  await page.locator('[data-testid="menu-row"] input[aria-label="가격"]').nth(0).fill('9000');
  await page.locator('[data-testid="menu-row"] input[aria-label="메뉴명"]').nth(0).press('Enter');
  await page.locator('[data-testid="menu-row"] select[aria-label="카테고리"]').nth(1).selectOption('drink');
  await page.locator('[data-testid="menu-row"] input[aria-label="메뉴명"]').nth(1).fill('식혜');
  await page.locator('[data-testid="menu-row"] select[aria-label="판매처"]').nth(1).selectOption('snack_bar');
  await page.click('[data-testid="add-menu"]');
  await page.locator('[data-testid="menu-row"] input[aria-label="메뉴명"]').nth(2).fill('옛날 도시락');
  await page.locator('[data-testid="menu-row"] select[aria-label="판매 상태"]').nth(2).selectOption('ended');
  const menuWarn = await page.locator('main').innerText();
  checkTrue('매점 ‘없음’인데 매점 메뉴가 있으면 확인 요청', menuWarn.includes('매점 판매 메뉴가 있는데'), null);
  await page.click('[data-testid="admin-save"]');
  await page.waitForTimeout(300);
  d = await db();
  check('엔터로 연속 입력 · 가격 미확인 메뉴도 등록', d.info[A.id].menus.map((m) => [m.name, m.category, m.amount, m.availability]), [['미역국 정식', 'meal', 9000, 'on_sale'], ['식혜', 'drink', null, 'on_sale'], ['옛날 도시락', 'meal', null, 'ended']]);

  // JSON: 검증·대상 확인·미리보기·확인 후 저장, 반복 입력 시 중복 없음, 부분 업데이트
  await go(`/admin/places/${B.id}?tab=json`);
  const json = { schemaVersion: 1, placeId: B.id, basicInfo: { address: null, phone: null, reservationPolicy: 'required' }, features: { outdoorBath: 'yes', private: 'no', womenOnly: 'unknown' }, amenities: { parking: 'yes' }, businessHours: { timezone: 'Asia/Seoul', mode: '24h' }, prices: [{ name: '기본 목욕료', amount: 25000, unit: 'person', isRepresentative: true }, { name: '세신', amount: 35000, unit: 'session' }], food: { menus: [{ category: 'snack', name: '맥반석 계란', amount: 2000, unitLabel: '2개', vendorType: 'snack_bar' }] }, verifiedAt: '2026-12-01', source: '전화 확인' };
  await page.fill('[data-testid="json-input"]', JSON.stringify({ ...json, placeId: A.id }));
  await page.click('[data-testid="json-check"]');
  checkTrue('다른 장소 ID는 오류로 막음', (await text('[data-testid="json-errors"]')).includes('placeId'), null);
  check('오류 시 저장 버튼 없음', await page.locator('[data-testid="json-save"]').count(), 0);
  await page.fill('[data-testid="json-input"]', JSON.stringify(json));
  await page.click('[data-testid="json-check"]');
  const preview = await text('[data-testid="json-preview"]');
  checkTrue('미리보기에 대상 장소와 변경 전후', preview.includes(B.name) && preview.includes('노천탕') && preview.includes('25,000원'), preview.slice(0, 300));
  checkTrue('저장 전 확인 필요', await page.locator('[data-testid="json-save"]').isDisabled(), null);
  await page.check('[data-testid="json-agree"]');
  await page.click('[data-testid="json-save"]');
  await page.waitForSelector('[data-testid="json-result"]');
  d = await db();
  const b = d.saunas.find((x) => x.id === B.id);
  check('JSON 저장 — 속성·예약·확인일·출처', [b.outdoor_bath, b.is_private, b.women_only, b.parking, b.reservation_policy, b.last_verified_at, b.information_source], ['yes', 'no', 'unknown', 'yes', 'required', '2026-12-01', '전화 확인']);
  check('JSON의 null 주소는 기존 주소 유지', b.address, B.address);
  await page.fill('[data-testid="json-input"]', JSON.stringify(json));
  await page.click('[data-testid="json-check"]');
  checkTrue('같은 JSON 반복 입력 → 변경 없음', (await text('[data-testid="json-preview"]')).includes('달라지는 내용이 없습니다'), null);
  await page.fill('[data-testid="json-input"]', JSON.stringify({ schemaVersion: 1, food: { menus: [{ category: 'drink', name: '바나나우유', amount: 2000, vendorType: 'snack_bar' }] } }));
  await page.click('[data-testid="json-check"]');
  await page.check('[data-testid="json-agree"]');
  await page.click('[data-testid="json-save"]');
  await page.waitForSelector('[data-testid="json-result"]');
  d = await db();
  check('먹거리만 담은 JSON은 요금·운영시간·주소를 지우지 않음', [d.info[B.id].prices.length, d.info[B.id].hours.length, d.info[B.id].menus.length, d.saunas.find((x) => x.id === B.id).address], [2, 7, 2, B.address]);

  // 필터: 속성 AND, 가격대 OR, 운영 조건, 정렬, 지도·목록 같은 결과
  await go('/');
  await page.click('[data-testid="feature-outdoor_bath"]');
  await page.waitForTimeout(300);
  let names = await page.locator('[data-testid="sauna-row"] .explorer-row-title').allInnerTexts();
  check('노천탕 = A, B', names.sort(), [A.name, B.name].sort());
  await page.click('[data-testid="feature-fire_kiln"]');
  await page.waitForTimeout(300);
  names = await page.locator('[data-testid="sauna-row"] .explorer-row-title').allInnerTexts();
  check('노천탕 + 불가마(AND) = A', names, [A.name]);
  check('복수 선택 유지(다른 속성 해제 안 됨)', new URL(page.url()).searchParams.get('f'), 'outdoor_bath,fire_kiln');
  const rowText = await page.locator('[data-testid="sauna-row"]').first().innerText();
  checkTrue('카드에 대표 가격과 확인된 속성 태그', rowText.includes('12,000원') && rowText.includes('노천탕') && rowText.includes('불가마') && !rowText.includes('여성전용'), rowText);
  await page.click('[data-testid="feature-filters"] button:first-child');
  await page.waitForTimeout(300);
  check('전체 = 조건 초기화', new URL(page.url()).searchParams.get('f'), null);
  await page.click('[data-testid="open-filters"]');
  await page.click('[data-testid="band-3"]');
  await page.waitForTimeout(300);
  checkTrue('상세 필터 결과 수 = 2~3만원 1곳', (await text('[data-testid="apply-filters"]')).includes('1곳'), await text('[data-testid="apply-filters"]'));
  await page.click('[data-testid="band-2"]');
  await page.waitForTimeout(300);
  checkTrue('가격대 OR = 2곳', (await text('[data-testid="apply-filters"]')).includes('2곳'), await text('[data-testid="apply-filters"]'));
  await page.click('[data-testid="band-2"]');
  await page.click('[data-testid="band-3"]');
  await page.click('[data-testid="op-24h"]');
  await page.click('[data-testid="op-open"]');
  await page.waitForTimeout(300);
  await shot('filter-panel-390');
  await page.click('[data-testid="apply-filters"]');
  names = await page.locator('[data-testid="sauna-row"] .explorer-row-title').allInnerTexts();
  check('24시간 + 현재 영업 중 = B(운영시간 미등록 장소는 영업 중으로 단정하지 않음)', names, [B.name]);
  check('목록 수 표시와 일치', await text('[data-testid="explorer-count"]'), '목욕탕 1곳' + (B.latitude == null ? ' · 위치 미확인 1곳' : ''));
  await page.click('[data-testid="feature-filters"] button:first-child');
  await page.waitForTimeout(300);
  const sorts = await page.$$eval('[data-testid="explorer-sort"] option', (os) => os.map((o) => o.textContent));
  checkTrue('가격 정보가 있으면 가격순 정렬 제공', sorts.includes('기본 목욕료 낮은 순') && sorts.includes('기본 목욕료 높은 순'), sorts);
  await page.selectOption('[data-testid="explorer-sort"]', 'price_asc');
  await page.waitForTimeout(300);
  names = await page.locator('[data-testid="sauna-row"] .explorer-row-title').allInnerTexts();
  check('가격 낮은 순: A(12,000) → B(25,000) → 가격 미확인', names.slice(0, 2), [A.name, B.name]);
  await page.selectOption('[data-testid="explorer-sort"]', 'price_desc');
  await page.waitForTimeout(300);
  names = await page.locator('[data-testid="sauna-row"] .explorer-row-title').allInnerTexts();
  check('가격 높은 순에서도 미확인은 뒤(무료 취급 안 함)', names.slice(0, 2), [B.name, A.name]);
  await page.selectOption('[data-testid="explorer-sort"]', 'name');
  await shot('home-filters-390');

  // 상세: 정보 탭(운영시간·요금표·편의시설), 먹거리 탭(판매 종료 숨김), 정보 없는 장소
  await go(`/explore/saunas/${A.id}`);
  await page.waitForSelector('[data-testid="place-information"]');
  const info = await text('[data-testid="place-information"]');
  checkTrue('정보 탭: 정기휴무·마지막 입장·요금표·편의시설', info.includes('매주 수요일') && info.includes('22:00') && info.includes('12,000원') && info.includes('30,000원') && info.includes('식당'), info.slice(0, 400));
  checkTrue('편의시설은 있음만 표시(매점 없음은 태그 아님)', !(await text('[data-testid="amenity-tags"]')).includes('매점'), null);
  const hero = await text('.place-summary');
  checkTrue('상단에 확인된 속성 태그', hero.includes('노천탕') && hero.includes('불가마'), hero);
  await shot('place-info-390');
  await page.click('#place-tab-food');
  const food = await text('[data-testid="food-tab"]');
  checkTrue('먹거리: 실제 메뉴·가격, 판매 종료 숨김', food.includes('미역국 정식') && food.includes('9,000원') && food.includes('식혜') && food.includes('가격 미확인') && !food.includes('옛날 도시락'), food);
  await shot('place-food-390');
  await go(`/explore/saunas/${C.id}?tab=food`);
  check('먹거리 미등록 장소', await page.locator('[data-testid="food-tab"]').getAttribute('data-state'), 'unknown');
  checkTrue('가상의 메뉴를 만들지 않음', !(await text('[data-testid="food-tab"]')).match(/식혜|계란|라면/), null);
  await go(`/explore/saunas/${C.id}`);
  check('요금 미등록 장소는 요금표 없음', await page.locator('[data-testid="price-ticket"]').count(), 0);

  // 기존 데이터 보존
  d = await db();
  check('방문·평가·도면 수 보존', [d.visits.length, d.reviews.length, d.plans.length], [before.visits, before.reviews, before.plans]);
  check('장소 ID·이름·대표 유형·주소·좌표 보존', d.saunas.map((x) => [x.id, x.name, x.category, x.address, x.latitude]), before.saunas);
});


await scenario('장소 정보 변경 이력·되돌리기, 지도 이름표, 모바일 더 보기, PC 지도 영역 목록', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  // 수정 진입점: 상세 메뉴의 '장소 정보 수정' → /explore/saunas/:id/edit
  await go(`/explore/saunas/${INFO_A}`);
  await page.click('button[aria-label="더보기"]');
  check('상세 메뉴에 장소 정보 수정', await page.locator('[data-testid="place-edit"]').count(), 1);
  await page.click('[data-testid="place-edit"]');
  await page.waitForSelector('[data-testid="admin-place"]');
  check('수정 화면 주소', new URL(page.url()).pathname, `/explore/saunas/${INFO_A}/edit`);
  // 저장 → 변경 이력 → 되돌리기 (로컬 모드 사용자는 관리자 권한이라 이력 탭이 보임)
  await page.click('[data-testid="admin-tab-status"]');
  let d = await db();
  const parkingBefore = d.saunas.find((x) => x.id === INFO_A).parking;
  await page.click(`[data-testid="tri-parking"] [role=radio]:has-text("${parkingBefore === 'yes' ? '없음' : '있음'}")`);
  await page.click('[data-testid="admin-save"]');
  await page.waitForTimeout(300);
  d = await db();
  const parkingAfter = d.saunas.find((x) => x.id === INFO_A).parking;
  checkTrue('저장 즉시 반영', parkingAfter !== parkingBefore, parkingAfter);
  const revCount = (d.revisions ?? []).filter((r) => r.sauna_id === INFO_A).length;
  checkTrue('변경 기록 생성(저장 전후 상태 포함)', revCount >= 1 && d.revisions[0].before.columns.parking === parkingBefore && d.revisions[0].after.columns.parking === parkingAfter, d.revisions?.[0]?.sections);
  await page.click('[data-testid="admin-save"]');
  await page.waitForTimeout(300);
  check('바뀐 것 없이 저장하면 기록 없음', (await db()).revisions.filter((r) => r.sauna_id === INFO_A).length, revCount);
  await page.click('[data-testid="admin-tab-history"]');
  await page.waitForSelector('[data-testid="history-item"]');
  const firstItem = await text('[data-testid="history-item"]');
  checkTrue('이력에 변경 내용(주차장) 표시', firstItem.includes('주차장') && firstItem.includes('기본 정보·시설'), firstItem.slice(0, 200));
  await shot('admin-history-390');
  await page.locator('[data-testid="history-revert"]').first().click();
  await page.getByRole('button', { name: '되돌리기', exact: true }).click();
  await page.waitForTimeout(400);
  d = await db();
  check('되돌리기 → 변경 전 값', d.saunas.find((x) => x.id === INFO_A).parking, parkingBefore);
  const revs = d.revisions.filter((r) => r.sauna_id === INFO_A);
  checkTrue('되돌리기도 새 기록으로 남고 원래 기록은 되돌려짐 표시', revs[0].kind === 'revert' && revs.find((r) => r.id === revs[0].reverts_revision_id)?.reverted_at, revs.map((r) => r.kind));
  await page.waitForSelector('[data-testid="history-item"][data-kind="revert"]');

  // 목록 더 보기(모바일): 테스트용 공개 장소를 더해 6곳 이상으로 만듦(브라우저 저장소에만)
  await page.evaluate((k) => {
    const x = JSON.parse(localStorage.getItem(k));
    const base = x.saunas.find((s) => s.visibility === 'public' && s.latitude != null);
    for (let i = 0; i < 7; i++) x.saunas.push({ ...base, id: `e2e-extra-${i}`, name: `더보기테스트 ${i + 1}`, normalized_name: `더보기테스트${i + 1}`, latitude: 37.45 + i * 0.03, longitude: 126.85 + i * 0.04, created_at: new Date().toISOString() });
    localStorage.setItem(k, JSON.stringify(x));
  }, DB_KEY);
  await useLocalMapStyle(true);
  await go('/');
  await page.waitForSelector('[data-testid="sauna-row"]');
  const total = Number((await text('[data-testid="explorer-count"]')).match(/목욕탕 ([\d,]+)곳/)[1].replace(/,/g, ''));
  checkTrue('공개 장소 6곳 이상', total >= 6, total);
  check('모바일은 처음 5곳만', await page.locator('[data-testid="sauna-row"]').count(), 5);
  checkTrue('더 보기에 남은 수 표시', (await text('[data-testid="explorer-more"]')).includes(`${total - 5}곳 남음`), await text('[data-testid="explorer-more"]'));
  await page.click('[data-testid="explorer-more"]');
  check('더 보기 → 10곳 더', await page.locator('[data-testid="sauna-row"]').count(), Math.min(total, 15));

  // 지도 이름표
  await page.waitForSelector('.atlas-marker-label', { timeout: 15000 });
  const labels = await page.locator('.atlas-marker:not([data-label=hidden]) .atlas-marker-label').allInnerTexts();
  checkTrue('핀 위에 목욕탕 이름 표시', labels.length > 0 && labels.every((t) => t.trim().length > 0), labels);
  await shot('home-map-labels-390');

  // PC: 목록 = 지도에 보이는 범위, 확대하면 그 영역만
  await page.setViewportSize({ width: 1280, height: 900 });
  await go('/');
  await page.waitForSelector('[data-testid="explorer-count"][data-mode="area"]', { timeout: 15000 });
  await page.waitForTimeout(400);
  const areaCount = async () => Number((await text('[data-testid="explorer-count"]')).match(/지도 영역 ([\d,]+)곳/)[1]);
  const all = await areaCount();
  const located = (await db()).saunas.filter((s) => s.visibility === 'public' && s.latitude != null).length;
  check('처음에는 검색 결과 전체가 보이게 지도를 맞춤', all, located);
  await shot('home-area-1280');
  for (let i = 0; i < 5; i++) {
    await page.click('[data-testid="explorer-map"] button[aria-label="확대"]');
    await page.waitForTimeout(350);
  }
  await page.waitForTimeout(500);
  const zoomed = await areaCount();
  checkTrue('확대하면 그 영역의 목욕탕만 목록에 남음', zoomed < all, [all, zoomed]);
  const rows = await page.locator('[data-testid="sauna-row"]').count();
  check('목록 행 수 = 지도 영역 수', rows, Math.min(zoomed, 30));
  if (zoomed === 0) {
    await page.click('[data-testid="area-fit"]');
    await page.waitForTimeout(500);
    check('지도 맞추기 → 전체 다시 표시', await areaCount(), all);
  }
  await shot('home-area-zoom-1280');
  await useLocalMapStyle(false);
  await page.evaluate((k) => {
    const x = JSON.parse(localStorage.getItem(k));
    x.saunas = x.saunas.filter((s) => !String(s.id).startsWith('e2e-extra-'));
    localStorage.setItem(k, JSON.stringify(x));
  }, DB_KEY);
  await page.setViewportSize({ width: 390, height: 844 });
});

// ── 사용 분석·개발자에게 하고 싶은 말 ─────────────────────────────────────
await scenario('사용 분석 수집(민감 정보 제외)·관리자 대시보드·개발자에게 하고 싶은 말', async () => {
  const AKEY = 'sauna-atlas:local:analytics';
  await page.evaluate((k) => localStorage.removeItem(k), AKEY);
  const SECRET = '비밀메모XYZ';
  const QUERY = '라성검색어';
  await go('/');
  await page.fill('.home-search input', QUERY);
  await page.waitForTimeout(500);
  await go('/visits/new');
  await page.fill('[data-testid="place-search"]', '라성');
  await page.getByRole('button', { name: /라성사우나/ }).first().click();
  await page.fill('#v-date', '2026-12-06');
  await page.locator('button[aria-expanded]').filter({ hasText: '상세 입력' }).first().click();
  await page.fill('#v-memo', SECRET);
  await page.click('[data-testid="save-visit"]');
  await page.waitForTimeout(300);
  await go('/my/settings');
  await page.fill('[data-testid="feedback-message"]', '지도에서 바로 길찾기가 되면 좋겠습니다.');
  await page.click('[data-testid="feedback-send"]');
  await page.waitForSelector('[data-testid="feedback-section"] [role="status"]');
  // 수집기는 3초마다 모아 보냅니다.
  await page.waitForFunction((k) => (localStorage.getItem(k) ?? '').includes('feedback_submit'), AKEY, { timeout: 8000 });
  const raw = await page.evaluate((k) => localStorage.getItem(k), AKEY);
  const events = JSON.parse(raw);
  const names = events.map((e) => e.name);
  checkTrue('화면 보기·검색·기록·의견 이벤트 수집', ['page_view', 'search', 'visit_create', 'feedback_submit'].every((n) => names.includes(n)), names);
  checkTrue('메모·검색어·장소 ID·이메일 미수집', !raw.includes(SECRET) && !raw.includes(QUERY) && !raw.includes('라성') && !/@/.test(raw), raw.slice(0, 300));
  checkTrue('화면은 패턴만(실제 ID 없음)', events.filter((e) => e.route).every((e) => /^\/[a-z0-9/:_-]*$/.test(e.route) && !/[0-9a-f]{8}-[0-9a-f]{4}/.test(e.route)), events.map((e) => e.route));

  await go('/admin/analytics');
  await page.waitForSelector('[data-testid="analytics-overview"]');
  checkTrue('방문자 지표 표시', Number((await statValue('kpi-visitors')).replace(/,/g, '')) >= 1, await statValue('kpi-visitors'));
  const pages = await text('[data-testid="analytics-pages"]');
  checkTrue('화면별 표에 홈·기록·설정', /홈\(전국한탕\)/.test(pages) && /한탕 완료 기록/.test(pages) && /설정/.test(pages), pages.slice(0, 200));
  const features = await text('[data-testid="analytics-features"]');
  checkTrue('기능별 표에 검색·기록·의견', /검색/.test(features) && /한탕 완료 기록/.test(features) && /개발자에게 한마디/.test(features), features.slice(0, 200));
  checkTrue('전환·재방문 영역 표시', (await page.locator('[data-testid="analytics-funnels"]').count()) === 1 && (await page.locator('[data-testid="analytics-retention"]').count()) === 1, null);
  await shot('admin-analytics-390');
  await page.getByRole('radio', { name: '받은 의견' }).click();
  await page.waitForSelector('[data-testid="feedback-list"]');
  checkTrue('받은 의견에 보낸 글 표시', /길찾기/.test(await text('[data-testid="feedback-list"]')), null);
  await page.getByRole('button', { name: '처리 완료' }).first().click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="feedback-list"]'));
  check('처리 완료 후 새 글 목록에서 빠짐', await page.locator('[data-testid="feedback-list"]').count(), 0);
});

await scenario('주요 화면 반응형 레이아웃', async () => {
  for (const w of [360, 390, 430, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width: w, height: w > 1000 ? 900 : 844 });
    for (const [name, path] of [
      ['home', '/'],
      ['discover', '/discover'],
      ['discover-reviews', '/discover?tab=reviews'],
      ['my', '/my'],
      ['my-map', '/my/map'],
      ['collection', '/my/collection'],
      ['statistics', '/my/statistics'],
      ['calendar', '/my/calendar?m=2026-11'],
      ['place', null],
      ['place-info', `/explore/saunas/${INFO_A}`],
      ['place-food', `/explore/saunas/${INFO_A}?tab=food`],
      ['admin-prices', `/admin/places/${INFO_A}?tab=prices`],
      ['admin-hours', `/admin/places/${INFO_A}?tab=hours`],
      ...([360, 768, 1024].includes(w) ? [
        ['visit', '/visits/new'], ['register', '/saunas/new'], ['privacy', '/my/privacy'], ['profile-edit', '/my/profile'],
        ['settings', '/my/settings'], ['plans', '/my/plans'], ['import', '/my/import'],
        ['editor-new', '/editor/new'], ['wishlist', '/my/wishlist'],
      ] : []),
    ]) {
      let url = path;
      if (!url) {
        const d = await db();
        url = `/my/saunas/${d.places.find((p) => p.custom_name === '스파레이').id}`;
      }
      await go(url);
      await page.waitForTimeout(250);
      const layout = await page.evaluate(() => {
        const main = document.querySelector('#main');
        const nav = main.parentElement.nextElementSibling;
        return {
          pageOverflow: document.documentElement.scrollWidth - innerWidth,
          mainOverflow: main.scrollWidth - main.clientWidth,
          navOverlap: nav.getClientRects().length ? main.getBoundingClientRect().bottom - nav.getBoundingClientRect().top : 0,
        };
      });
      checkTrue(`${name} ${w}px 본문 너비와 하단 메뉴`, Object.values(layout).every(n => n <= 1), layout);
      await shot(`${name}-${w}`);
    }
  }
});

// ── 관리자 장소 숨기기·다시 공개·완전 삭제 ─────────────────────────────────
await scenario('관리자 장소 숨기기·다시 공개·완전 삭제 — 개인 기록에 이름 보존', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await go('/');
  const ids = await page.evaluate((k) => {
    const x = JSON.parse(localStorage.getItem(k));
    const base = x.saunas.find((s) => s.visibility === 'public');
    const sid = crypto.randomUUID();
    const pid = crypto.randomUUID();
    x.saunas.push({ ...base, id: sid, name: '삭제테스트탕', normalized_name: '삭제테스트탕', external_place_id: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    x.places.push({ ...x.places[0], id: pid, sauna_id: sid, custom_name: null, custom_category: null, custom_region: null, hidden_from_profile: false });
    localStorage.setItem(k, JSON.stringify(x));
    return { sid, pid };
  }, DB_KEY);
  await go(`/admin/places/${ids.sid}?tab=manage`);
  await page.waitForSelector('[data-testid="admin-impact"]');
  await page.click('[data-testid="admin-hide"]');
  await page.getByRole('dialog').getByRole('button', { name: '숨기기' }).click();
  await page.waitForSelector('[data-testid="admin-unhide"]');
  let x = await db();
  check('숨기면 비공개', x.saunas.find((s) => s.id === ids.sid).visibility, 'hidden');
  check('숨길 때 개인 기록에 이름 보존', x.places.find((p) => p.id === ids.pid).custom_name, '삭제테스트탕');
  await go('/admin/places');
  await page.fill('[data-testid="admin-place-search"]', '삭제테스트');
  await page.waitForSelector('[data-testid="admin-place-hidden"]');
  checkTrue('관리자 목록에 숨김 표시', true, null);
  await go('/?q=삭제테스트');
  checkTrue('홈 검색에서 숨긴 장소 제외', !/삭제테스트탕/.test(await page.locator('main').innerText()), null);

  await go(`/admin/places/${ids.sid}?tab=manage`);
  await page.click('[data-testid="admin-unhide"]');
  await page.waitForSelector('[data-testid="admin-hide"]');
  check('다시 공개', (await db()).saunas.find((s) => s.id === ids.sid).visibility, 'public');

  await shot('admin-manage-390');
  await page.click('[data-testid="admin-delete"]');
  await page.fill('[data-testid="admin-delete-confirm"]', '다른 이름');
  await shot('admin-delete-dialog-390');
  await page.getByRole('dialog').getByRole('button', { name: '영구 삭제' }).click();
  await page.waitForTimeout(300);
  checkTrue('이름이 다르면 삭제하지 않음', (await db()).saunas.some((s) => s.id === ids.sid), null);
  await page.fill('[data-testid="admin-delete-confirm"]', '삭제테스트탕');
  await page.getByRole('dialog').getByRole('button', { name: '영구 삭제' }).click();
  await page.waitForURL(/\/admin\/places$/);
  x = await db();
  checkTrue('완전 삭제', !x.saunas.some((s) => s.id === ids.sid), null);
  const kept = x.places.find((p) => p.id === ids.pid);
  check('개인 기록은 남고 연결만 끊김', [kept?.sauna_id ?? null, kept?.custom_name], [null, '삭제테스트탕']);
});

await scenario('지역·시설 목록 — 공개 장소만, 실제 링크, 탭 제목', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await go('/');
  const ids = await page.evaluate((k) => {
    const x = JSON.parse(localStorage.getItem(k));
    const base = x.saunas.find((s) => s.visibility === 'public');
    const add = (name, visibility, outdoor) => {
      const id = crypto.randomUUID();
      x.saunas.push({ ...base, id, name, normalized_name: name, region: '제주 제주시', address: '제주특별자치도 제주시 테스트로 1', visibility, outdoor_bath: outdoor, external_place_id: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      return id;
    };
    const pub = [add('제주탕가', 'public', 'yes'), add('제주탕나', 'public', 'yes'), add('제주탕다', 'public', 'no')];
    add('제주숨김탕', 'hidden', 'yes');
    localStorage.setItem(k, JSON.stringify(x));
    return pub;
  }, DB_KEY);
  const x = await db();
  const expected = x.saunas.filter((s) => s.visibility === 'public' && /^제주/.test(s.region ?? s.address ?? '')).map((s) => s.id).sort();
  checkTrue('추가한 공개 장소 포함', ids.every((id) => expected.includes(id)), expected.length);
  const label = '제주';
  const PROV = { 제주: 'jeju' };
  await go(`/explore/area/${PROV[label]}`);
  await page.waitForSelector('[data-testid="topic-list"]');
  const hrefs = await page.locator('[data-testid="topic-list"] a.discover-card-link').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  check('지역 목록 = 그 지역 공개 장소', hrefs.map((h) => h.replace('/explore/saunas/', '')).sort(), expected);
  checkTrue('숨긴 장소 제외', !/제주숨김탕/.test(await page.locator('main').innerText()), null);
  check('탭 제목', await page.title(), `${label} 목욕탕·사우나·찜질방 목록 | 한탕주의보`);
  await page.locator('[data-testid="topic-list"] a.discover-card-link').first().click();
  await page.waitForURL(/\/explore\/saunas\//);
  await page.waitForFunction(() => document.title.includes('이용 요금'), null, { timeout: 5000 }).catch(() => {});
  checkTrue('카드 링크로 상세 이동·상세 탭 제목', / 이용 요금·운영시간·시설·후기 \| 한탕주의보$/.test(await page.title()), await page.title());
  await go('/explore/area/atlantis');
  checkTrue('없는 지역은 없는 화면', /페이지를 찾을 수 없습니다/.test(await page.locator('main').innerText()), null);
  await go('/explore/feature/outdoor-bath');
  await page.waitForSelector('[data-testid="topic-list"]');
  const outdoor = x.saunas.filter((s) => s.visibility === 'public' && s.outdoor_bath === 'yes').length;
  check('시설 목록 = 노천탕 있음 공개 장소 수', await page.locator('[data-testid="topic-list"] [data-testid="discover-card"]').count(), outdoor);
  await shot('topic-area-390');
});

current = { name: '런타임 오류', checks: [], ok: true };
check('페이지 오류 없음', pageErrors, []);
results.push(current);
console.log(`${current.ok ? 'PASS' : 'FAIL'}  런타임 오류${pageErrors.length ? ': ' + pageErrors.join(' | ') : ''}`);

await browser.close();
server.kill();
const passed = results.filter((r) => r.ok).length;
writeFileSync(join(OUT, 'results.json'), JSON.stringify({ ranAt: new Date().toISOString(), passed, total: results.length, results }, null, 2));
console.log(`\n${passed}/${results.length} scenarios passed`);
process.exit(passed === results.length ? 0 : 1);

