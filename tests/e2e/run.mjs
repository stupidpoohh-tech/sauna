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

await go('/explore?backend=local');
await page.evaluate(() => localStorage.clear());

// ── 1. 운영자 기록 가져오기 ─────────────────────────────────────────────────
await scenario('운영자 기록 가져오기 — 미리보기와 결과 수치', async () => {
  await go('/my/import');
  await page.fill('[data-testid="import-text"]', OPERATOR);
  await page.waitForSelector('[data-testid="import-preview"]');
  check('미리보기 장소 수', await statValue('preview-places'), '20');
  check('미리보기 완료 방문', await statValue('preview-visits'), '47');
  check('미리보기 방문 예정', await statValue('preview-planned'), '1');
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

await scenario('통계·컬렉션·캘린더·방문 예정 수치', async () => {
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
  check('전체 컬렉션', (await page.locator('[data-testid="collection-summary"] [data-value]').first().innerText()).trim(), '20');
  const cards = await page.$$eval('[data-testid="collection-card"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')));
  const counts = cards.map(card => Number(card.match(/(\d+)회/)?.[1]));
  checkTrue('도감 기본 정렬은 방문 횟수 내림차순', counts.every((v,i) => Number.isFinite(v) && (!i || counts[i-1] >= v)), counts);
  checkTrue('기존 도감 번호 유지', cards.some(c=>c.includes('No.001') && c.includes('스파레이')), cards[0]);
  const lasung = await page.locator('[data-testid="collection-card"]', { hasText: '라성사우나' }).innerText();
  checkTrue('라성사우나 0회', lasung.includes('0회'), lasung);
  await shot('collection-390');

  await go('/my/wishlist');
  const wl = await text('[data-testid="wishlist"]');
  checkTrue('리코브 2026.12.13 예정', wl.includes('리코브') && wl.includes('2026.12.13'), wl);

  await go('/my/calendar?m=2026-12');
  check('12/13 방문 예정 표시', await page.getAttribute('[data-testid="day-2026-12-13"]', 'data-planned'), '1');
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
  checkTrue('미래 날짜는 방문 예정으로 저장', d2.wishlists.some((w) => w.planned_date === '2026-12-20'), d2.wishlists.map((w) => w.planned_date));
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

  await go('/my/collection');
  const first = page.locator('[data-testid="collection-card"]').first();
  const objs = await first.locator('svg [data-object-id], svg g').count();
  checkTrue('컬렉션 첫 카드에 평면도 썸네일', objs > 3, objs);
});

// ── 4. 위치 확인 → 공개 → 탐색 → 복제 ────────────────────────────────────────
await scenario('위치 확인 후 평면도 공개, 탐색 노출, 좋아요와 복제', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  let d = await db();
  const place = d.places.find((p) => p.custom_name === '스파레이');
  await go(`/my/saunas/${place.id}`);
  await page.click('[data-testid="confirm-location"]');
  await page.getByLabel('장소 검색').fill('스파레이');
  await page.getByRole('button', { name: '검색' }).click();
  await page.fill('#ns-addr', '테스트시 테스트구 1');
  await page.getByText('좌표 직접 입력 (선택)').click();
  await page.getByLabel('위도').fill('37.55');
  await page.getByLabel('경도').fill('126.95');
  await page.click('[data-testid="register-sauna"]');
  await page.waitForURL((u) => u.pathname.startsWith('/my/saunas/'), { waitUntil: 'commit' });
  await page.waitForLoadState('networkidle');
  d = await db();
  const linked = d.places.find((p) => p.custom_name === '스파레이' || p.sauna_id);
  checkTrue('개인 장소가 공용 사우나와 연결', Boolean(linked?.sauna_id), linked?.sauna_id ?? null);
  check('공용 사우나 1곳 생성', d.saunas.length, 1);
  check('방문 수 유지', d.visits.filter((v) => v.user_place_id === linked.id).length, 10);

  await page.getByRole('tab', {name:'탕 도면', exact:true}).click();
  await page.getByRole('button', { name: '공개 설정', exact:true }).first().click();
  await page.fill('#pub-title', '스파레이 1층');
  await page.click('[data-testid="confirm-publish"]');
  await page.waitForTimeout(400);
  d = await db();
  check('공개본 1개', d.publications.length, 1);
  const pub = d.publications[0];
  checkTrue('공개본에 개인 평가·메모 없음', !JSON.stringify(pub.public_canvas_data).includes('personal'), null);
  check('공개본은 원본과 같은 객체 수', pub.public_canvas_data.objects.length, d.plans.find((p) => p.id === planId).canvas_data.objects.length);

  // editing the original must not change the published snapshot
  await go(`/editor/${planId}`);
  await page.waitForSelector('[data-testid="editor-canvas"]');
  const box = await page.locator('[data-testid="editor-canvas"]').boundingBox();
  await page.getByRole('button', { name: '편의', exact: true }).click();
  await page.click('[data-module="fan"]');
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.55);
  await waitSaved();
  d = await db();
  check('원본 수정이 공개본에 자동 반영되지 않음', d.publications[0].public_canvas_data.objects.length, pub.public_canvas_data.objects.length);

  await go('/explore');
  const exploreText = await page.locator('main').innerText();
  checkTrue('탐색에 공용 사우나 노출', exploreText.includes('스파레이'), exploreText.slice(0, 200));
  checkTrue('탐색에 개인 방문 횟수 비노출', !exploreText.includes('10회'), null);
  await go(`/explore/saunas/${pub.sauna_id}`);
  const saunaText = await page.locator('main').innerText();
  checkTrue('공개 상세에 주소 미등록 항목 표시', saunaText.includes('미등록'), null);
  checkTrue('공개 상세에 개인 메모·방문 기록 비노출', !saunaText.includes('번째 방문'), null);
  await page.click('[data-testid="publication-card"]');
  await page.waitForSelector('[data-testid="like-button"]');
  await shot('publication-390');
  await page.click('[data-testid="like-button"]');
  await page.waitForTimeout(200);
  await page.click('[data-testid="like-button"]').catch(() => {});
  await page.waitForTimeout(200);
  d = await db();
  checkTrue('좋아요는 사용자당 최대 1회', d.likes.length <= 1, d.likes.length);
  const plansBefore = d.plans.length;
  await page.click('[data-testid="like-button"]').catch(() => {});
  await page.click('[data-testid="clone-button"]');
  await page.waitForURL(/\/editor\//, { waitUntil: 'commit' });
  await page.waitForSelector('[data-testid="editor-canvas"]');
  d = await db();
  check('복제로 내 평면도 1개 추가', d.plans.length, plansBefore + 1);
  const copy = d.plans.find((p) => p.source_publication_id === pub.id);
  checkTrue('복제본에 출처 보존', Boolean(copy), copy?.source_publication_id ?? null);
  check('복제본 객체 수 = 공개본', copy.canvas_data.objects.length, pub.public_canvas_data.objects.length);
});

// ── 5. 화면 크기별 스크린샷 ────────────────────────────────────────────────
await scenario('주요 화면 반응형 레이아웃', async () => {
  for (const w of [320, 360, 390, 430, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width: w, height: w > 1000 ? 900 : 844 });
    for (const [name, path] of [
      ['home', '/'],
      ['explore', '/explore'],
      ['my-map', '/my/map'],
      ['collection', '/my/collection'],
      ['statistics', '/my/statistics'],
      ['calendar', '/my/calendar?m=2026-11'],
      ['place', null],
      ...([320, 768, 1024].includes(w) ? [
        ['visit', '/visits/new'], ['register', '/saunas/new'], ['member', '/my'],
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

