/**
 * Harbor Vale map + navigation QA: the minimap opens the full-screen map (click, M key, phone and a
 * touch tap on a tablet), a tap there drops a waypoint, the navigator plans a route by road and
 * the directions card shows the next turn, the distance falls as the car drives the route, a tap
 * on the pin clears it, and dragging / zooming move the view.
 *
 *   npm run dev            (in another terminal)
 *   npm run qa:map         (BASE_URL=http://localhost:5173 by default)
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL ?? 'http://localhost:5173';
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];

async function boot(opts) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('harborvale.settings', JSON.stringify({ volume: 0, graphics: { preset: 'low' }, graphicsByPlayer: true }));
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  await page.goto(`${BASE}/?qa=1`);
  await page.waitForFunction(() => window.__THREE_GAME_TEST_HOOKS__, null, { timeout: 300000 });
  await page.evaluate(() => window.__THREE_GAME_TEST_HOOKS__.setState('driving'));
  await page.waitForFunction(() => window.__harborVale?.state === 'playing', null, { timeout: 300000 });
  return { ctx, page };
}

const mapOpen = (page) => page.evaluate(() => window.__harborVale.bigMap.open);
const screenOf = (page, x, z) => page.evaluate(([x, z]) => window.__harborVale.bigMap.toScreen(x, z), [x, z]);
/** Pan the map so (x, z) is on screen, as a player would before tapping it. */
const panTo = (page, x, z) => page.evaluate(([x, z]) => { const m = window.__harborVale.bigMap; m.cx = x + 40; m.cz = z + 30; }, [x, z]);

try {
  // ---- Desktop ---------------------------------------------------------------------------------
  const { page } = await boot({ viewport: { width: 1280, height: 720 } });
  const L = await page.evaluate(() => window.__harborVale.debugLocations());
  const target = L.warehouse;

  await page.click('.minimap');
  await page.waitForTimeout(400);
  check('clicking the minimap opens the full map', await mapOpen(page));

  // Tap the warehouse on the map: a waypoint there.
  await panTo(page, target.x, target.z);
  await page.waitForTimeout(200);
  const s = await screenOf(page, target.x, target.z);
  await page.mouse.click(s.x, s.y);
  await page.waitForTimeout(600);
  const wp = await page.evaluate(() => window.__harborVale.waypoint);
  check('a tap on the map drops a waypoint where it was tapped', !!wp && Math.hypot(wp.x - target.x, wp.z - target.z) < 15, wp ? `${wp.x.toFixed(0)},${wp.z.toFixed(0)} vs ${target.x.toFixed(0)},${target.z.toFixed(0)}` : 'none');
  await page.waitForTimeout(800);
  const route = await page.evaluate(() => window.__harborVale.bigMap['host'].info().route?.length ?? 0);
  check('the navigator plans a route by road', route > 3, `${route} points`);
  await page.screenshot({ path: `${OUT}map-a-big.png` });

  // Drag pans the view, the wheel zooms it.
  const before = await page.evaluate(() => [window.__harborVale.bigMap.cx, window.__harborVale.bigMap.cz, window.__harborVale.bigMap.scale]);
  await page.mouse.move(640, 400);
  await page.mouse.down();
  await page.mouse.move(540, 330, { steps: 6 });
  await page.mouse.up();
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => [window.__harborVale.bigMap.cx, window.__harborVale.bigMap.cz, window.__harborVale.bigMap.scale]);
  check('dragging pans the map', Math.abs(after[0] - before[0]) > 5 || Math.abs(after[1] - before[1]) > 5);
  check('scrolling zooms the map', after[2] > before[2] * 1.05, `${before[2].toFixed(3)} -> ${after[2].toFixed(3)}`);
  const wpAfterDrag = await page.evaluate(() => window.__harborVale.waypoint);
  check('a drag does not move the waypoint', !!wpAfterDrag && wpAfterDrag.x === wp.x && wpAfterDrag.z === wp.z);

  await page.click('.bm-close');
  await page.waitForTimeout(500);
  check('Close shuts the map', !(await mapOpen(page)));
  await page.waitForTimeout(1500);
  const nav = await page.evaluate(() => ({ shown: !document.querySelector('.nav').classList.contains('hidden'), dist: document.querySelector('.nav-dist').textContent, text: document.querySelector('.nav-text').textContent, total: document.querySelector('.nav-total').textContent }));
  check('the directions card shows the next manoeuvre', nav.shown && nav.text.length > 3 && /\d/.test(nav.dist), `${nav.dist} · ${nav.text} · ${nav.total}`);
  const minimapRoute = await page.evaluate(() => window.__harborVale.hud.minimap.route?.length ?? 0);
  check('the minimap draws the route', minimapRoute > 3);
  await page.screenshot({ path: `${OUT}map-b-directions.png` });

  // Drive towards it (QA autopilot) and watch the distance fall.
  const rem0 = await page.evaluate(() => window.__harborVale.nav.step?.remaining ?? 0);
  await page.evaluate(([x, z]) => window.__harborVale.debugAutopilot(x, z, 12), [target.x, target.z]);
  const steps = new Set();
  const t0 = Date.now();
  let rem1 = rem0;
  while (Date.now() - t0 < 150000) {
    await page.waitForTimeout(5000);
    const st = await page.evaluate(() => window.__harborVale.nav.step);
    if (st) { steps.add(st.text); rem1 = st.remaining; }
    if (rem0 - rem1 > 150) break;
  }
  await page.evaluate(() => window.__harborVale.debugAutopilot(null, 0, 0));
  check('the remaining distance falls as the car drives the route', rem0 - rem1 > 60, `${rem0.toFixed(0)} m -> ${rem1.toFixed(0)} m; instructions seen: ${[...steps].join(' | ')}`);
  await page.screenshot({ path: `${OUT}map-c-driving.png` });

  // M opens the map; a tap on the pin removes the waypoint; M closes it again.
  await page.keyboard.press('KeyM');
  await page.waitForTimeout(500);
  check('M opens the map', await mapOpen(page));
  await panTo(page, wp.x, wp.z);
  await page.waitForTimeout(200);
  const pin = await screenOf(page, wp.x, wp.z);
  await page.mouse.click(pin.x, pin.y - 18);
  await page.waitForTimeout(400);
  check('a tap on the pin clears the waypoint', (await page.evaluate(() => window.__harborVale.waypoint)) === null);
  await page.keyboard.press('KeyM');
  await page.waitForTimeout(400);
  check('M closes the map (and does not pause the game)', !(await mapOpen(page)) && (await page.evaluate(() => window.__harborVale.state)) === 'playing');

  // The phone's Map opens the same map.
  await page.keyboard.press('Tab');
  await page.waitForTimeout(500);
  await page.click('.phone-item:has-text("Map")');
  await page.waitForTimeout(500);
  check("the phone's Map opens the full map", (await mapOpen(page)) && !(await page.evaluate(() => window.__harborVale.phone.open)));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  check('Esc closes the map without pausing', !(await mapOpen(page)) && (await page.evaluate(() => window.__harborVale.state)) === 'playing');
  await page.context().close();

  // ---- Tablet (touch) ----------------------------------------------------------------------------
  const tab = await boot({ viewport: { width: 1280, height: 800 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const tp = tab.page;
  const mm = await tp.locator('.minimap').boundingBox();
  await tp.touchscreen.tap(mm.x + mm.width / 2, mm.y + mm.height / 2);
  await tp.waitForTimeout(500);
  check('a tap on the minimap opens the map on a tablet', await mapOpen(tp));
  await panTo(tp, L.hospital.x, L.hospital.z);
  await tp.waitForTimeout(200);
  const ts = await screenOf(tp, L.hospital.x, L.hospital.z);
  await tp.touchscreen.tap(ts.x, ts.y);
  await tp.waitForTimeout(600);
  const twp = await tp.evaluate(() => window.__harborVale.waypoint);
  check('a tap sets a waypoint on a tablet', !!twp && Math.hypot(twp.x - L.hospital.x, twp.z - L.hospital.z) < 20);
  await tp.screenshot({ path: `${OUT}map-d-tablet-big.png` });
  await tp.touchscreen.tap(...(await tp.locator('.bm-close').boundingBox().then((b) => [b.x + b.width / 2, b.y + b.height / 2])));
  await tp.waitForTimeout(1500);
  const tnav = await tp.evaluate(() => !document.querySelector('.nav').classList.contains('hidden'));
  check('directions show on a tablet', tnav);
  await tp.screenshot({ path: `${OUT}map-e-tablet-directions.png` });
  await tab.ctx.close();

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (err) {
  console.error(err);
  check('map QA ran to the end', false, String(err?.message ?? err));
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}
