/**
 * Harbor Vale browser QA: boots the game, plays Chapter 1 start to finish through the real
 * input path (keyboard), and checks systems along the way. Uses test teleports (?qa=1) only to
 * skip long drives; every objective is still completed by the game's own rules.
 *
 *   npm run dev            (in another terminal)
 *   npm run qa             (BASE_URL=http://localhost:5173 by default)
 *   QA_CHOICE=1|2|3        pick the Chapter 1 phone-call choice (default 2)
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL ?? 'http://localhost:5173';
const CHOICE = process.env.QA_CHOICE ?? '2';
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
// Software GL in CI is slow; default to the low preset unless QA_QUALITY=high.
const QUALITY = process.env.QA_QUALITY ?? 'low';
await page.addInitScript((q) => { localStorage.clear(); localStorage.setItem('harborvale.settings', JSON.stringify({ quality: q })); }, QUALITY);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

const S = () => page.evaluate(() => window.__harborVale.debugState());
const tp = (x, z, h = 0) => page.evaluate(([x, z, h]) => window.__harborVale.debugTeleport(x, z, h), [x, z, h]);
const wait = (ms) => page.waitForTimeout(ms);
const shot = (name) => page.screenshot({ path: `${OUT}${name}.png` });
async function until(pred, timeout = 30000, step = 250) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const s = await S();
    if (pred(s)) return s;
    await wait(step);
  }
  return S();
}
async function hold(key, ms) {
  await page.keyboard.down(key);
  await wait(ms);
  await page.keyboard.up(key);
}
/** Hold a key until the predicate is true (or timeout). */
async function holdUntil(keys, pred, timeout = 15000) {
  for (const k of keys) await page.keyboard.down(k);
  const s = await until(pred, timeout, 150);
  for (const k of keys) await page.keyboard.up(k);
  return s;
}
async function press(key) {
  await page.keyboard.press(key);
  await wait(120);
}
/** Advance dialogue until it closes (or a choice appears). */
async function talkThrough(choice) {
  for (let i = 0; i < 80; i++) {
    const s = await S();
    if (!s.dialogue) return;
    const hasChoices = await page.evaluate(() => document.querySelectorAll('.dlg-choice').length);
    if (hasChoices && choice) await press(`Digit${choice}`);
    else await press('Enter');
    await wait(250);
  }
}

try {
  await page.goto(`${BASE}/?qa=1`);
  await page.waitForFunction(() => window.__harborVale, null, { timeout: 120000 });
  await wait(1500);
  let s = await S();
  check('boots to title screen', s.state === 'title');
  await shot('01-title');

  await page.click('text=New game');
  s = await until((s) => s.state === 'playing' && s.dialogue, 60000);
  check('new game starts Chapter 1 with dialogue', s.chapterActive && s.dialogue);
  await wait(1200);
  await shot('02-intro-dialogue');
  await talkThrough();
  s = await until((s) => (s.objective ?? '').includes('hatchback'), 20000);
  check('objective: get in the hatchback', (s.objective ?? '').includes('hatchback'), s.objective);
  check('traffic and pedestrians spawn', s.cars >= 2 && s.peds >= 1, `cars=${s.cars} peds=${s.peds}`);

  // On-foot movement and jump.
  const p0 = s.player;
  s = await holdUntil(['KeyW'], (s) => Math.hypot(s.player.x - p0.x, s.player.z - p0.z) > 3, 20000);
  const walked = Math.hypot(s.player.x - p0.x, s.player.z - p0.z);
  check('player walks with W', walked > 3, `${walked.toFixed(1)} m`);
  const y0 = s.player.y;
  await page.keyboard.down('Space');
  let maxY = y0;
  for (let i = 0; i < 12; i++) { maxY = Math.max(maxY, (await S()).player.y); await wait(100); }
  await page.keyboard.up('Space');
  check('player can jump', maxY > y0 + 0.4, `peak +${(maxY - y0).toFixed(2)} m`);
  await until((s) => s.onGround, 8000);

  // Walk to the car and get in.
  await tp(-282, -45.4, Math.PI / 2);
  s = await until((s) => !!s.prompt, 8000);
  check('enter prompt near car', (s.prompt ?? '').length > 0, s.prompt);
  await press('KeyE');
  s = await until((s) => s.driving, 8000);
  check('enter courier car', s.driving?.tag === 'courier');
  await shot('03-in-car');

  // Drive.
  s = await holdUntil(['KeyW'], (s) => s.driving && s.driving.speed > 8, 30000);
  check('car accelerates', s.driving && s.driving.speed > 8, `speed ${s.driving?.speed} m/s`);
  const h0 = await page.evaluate(() => window.__harborVale.driving.car.heading);
  await holdUntil(['KeyW', 'KeyD'], () => false, 2500);
  const h1 = await page.evaluate(() => window.__harborVale.driving.car.heading);
  check('car steers', Math.abs(h1 - h0) > 0.1, `heading change ${(h1 - h0).toFixed(2)} rad`);
  s = await holdUntil(['KeyS'], (s) => Math.abs(s.driving.speed) < 1.5, 30000);
  check('car brakes to a stop', Math.abs(s.driving.speed) < 1.5, `speed ${s.driving.speed}`);
  check('objective: drive to warehouse', (s.objective ?? '').includes('Saltmarket'), s.objective);

  // Drive to the warehouse (teleport the car most of the way, finish under our own power).
  await tp(-60, 194, 0);
  s = await holdUntil(['KeyW'], (s) => (s.objective ?? '').includes('Collect'), 20000);
  await holdUntil(['KeyS'], (s) => Math.abs(s.driving?.speed ?? 0) < 1, 15000);
  check('arrived at warehouse', (s.objective ?? '').includes('Collect'), s.objective);
  await press('KeyE');
  s = await until((s) => !s.driving, 8000);
  check('exit car', !s.driving);
  await tp(-60, 224, Math.PI);
  s = await until((s) => !!s.prompt, 8000);
  check('collect prompt', (s.prompt ?? '').includes('Collect'), s.prompt);
  await press('KeyE');
  s = await until((s) => s.dialogue, 10000);
  await shot('04-warehouse');
  await talkThrough();
  s = await until((s) => (s.objective ?? '').includes('Pier 7'), 20000);
  check('timed delivery to Pier 7', (s.objective ?? '').includes('Pier 7'), s.objective);

  // Walk back to the car (parked at the kerb) and deliver.
  const courierPos = await page.evaluate(() => { const c = window.__harborVale.vehicles.cars.find((c) => c.car.tag === 'courier').car; return [c.position.x, c.position.z]; });
  await tp(courierPos[0], courierPos[1] - 2.2, 0);
  await until((s) => !!s.prompt, 8000);
  await press('KeyE');
  s = await until((s) => !!s.driving, 8000);
  check('back in the car with the case', s.driving?.tag === 'courier');
  await tp(240, 326, 0);
  s = await holdUntil(['KeyW'], (s) => (s.objective ?? '').includes('clerk'), 30000);
  await holdUntil(['KeyS'], (s) => Math.abs(s.driving?.speed ?? 0) < 1, 15000);
  check('reached Pier 7', (s.objective ?? '').includes('clerk'), s.objective);
  await press('KeyE');
  await until((s) => !s.driving, 8000);
  await tp(243, 359, 0);
  await until((s) => !!s.prompt, 8000);
  await press('KeyE');
  s = await until((s) => s.dialogue, 10000);
  check('talk to clerk', s.dialogue);
  await talkThrough();
  // Phone call with the choice.
  s = await until((s) => s.dialogue, 20000);
  await wait(500);
  for (let i = 0; i < 30; i++) {
    const n = await page.evaluate(() => document.querySelectorAll('.dlg-choice').length);
    if (n) break;
    await press('Enter');
    await wait(300);
  }
  await shot('05-choice');
  const nChoices = await page.evaluate(() => document.querySelectorAll('.dlg-choice').length);
  check('three-way story choice shown', nChoices === 3, `${nChoices} choices`);
  await press(`Digit${CHOICE}`);
  await talkThrough();
  s = await S();
  const expected = { 1: 'deal', 2: 'depot', 3: 'open' }[CHOICE];
  check('choice recorded', s.flags.c1 === expected, JSON.stringify(s.flags));

  if (CHOICE === '1') {
    s = await until((s) => (s.objective ?? '').includes('Cannery'), 20000);
    await tp(420, 212, Math.PI);
    s = await until((s) => (s.objective ?? '').includes('Leave'), 20000);
    await tp(420, 225, Math.PI);
    await until((s) => !!s.prompt, 8000);
    await press('KeyE');
  }
  s = await until((s) => s.stars > 0, 30000);
  check('police attention triggered', s.stars >= 2, `stars=${s.stars}`);
  await until((s) => !s.dialogue, 60000);
  s = await until((s) => s.police > 0, 60000);
  check('police units dispatched', s.police > 0, `units=${s.police}`);
  await shot('06-wanted');

  // Lose them: hide up in the hills out of sight and wait for the stars to fade.
  await tp(-560, -600, 0);
  s = await until((s) => s.stars === 0, 400000, 1000);
  check('lost the police', s.stars === 0, `stars=${s.stars}`);

  if (CHOICE !== '1') {
    s = await until((s) => (s.objective ?? '').includes('depot'), 20000);
    check('objective: return case to depot', (s.objective ?? '').includes('depot'), s.objective);
    await tp(-300, -56, 0);
    s = await until((s) => s.dialogue, 20000);
    await talkThrough();
  }
  s = await until((s) => (s.objective ?? '').includes('home'), 30000);
  check('objective: head home', (s.objective ?? '').includes('home'), s.objective);
  const cashBeforeHome = s.cash;
  check('got paid', cashBeforeHome > 120, `$${cashBeforeHome}`);
  await tp(-100, -508, Math.PI);
  s = await until((s) => s.dialogue, 20000);
  await talkThrough();
  s = await until((s) => s.state === 'complete', 20000);
  check('chapter 1 complete screen', s.state === 'complete' && s.completed.includes(1), JSON.stringify(s.completed));
  await shot('07-complete');
  await page.click('text=Continue in free roam');
  s = await until((s) => s.state === 'playing', 8000);
  check('free roam after chapter', s.state === 'playing' && !s.chapterActive);

  // Phone and courier job.
  await press('Tab');
  await wait(400);
  await shot('08-phone');
  const phoneOpen = await page.evaluate(() => !document.querySelector('.phone').classList.contains('hidden'));
  check('phone opens', phoneOpen);
  await page.click('text=Courier jobs');
  await page.click('text=Accept next job');
  s = await until((s) => (s.objective ?? '').includes('Courier job'), 10000);
  check('courier job starts', (s.objective ?? '').includes('Courier job'), s.objective);

  // Night time render.
  await page.evaluate(() => { window.__harborVale.env.setHour(22); });
  await wait(3000);
  await shot('09-night');

  // Save exists.
  const saved = await page.evaluate(() => !!localStorage.getItem('harborvale.save'));
  check('autosave written', saved);
  s = await S();
  check('frame rate reported', s.fps > 0, `${s.fps} fps (software GL in CI)`);
} catch (e) {
  check('script ran without exceptions', false, e.message);
  await shot('99-error');
}

check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
