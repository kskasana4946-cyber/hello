/**
 * Harbor Vale flight QA: the club's planes on the apron, boarding one, throttle and take-off roll
 * along the runway, plus screenshots of the airstrip. Uses the ?qa=1 debug hooks for the teleports.
 *
 *   BASE_URL=http://localhost:4180 node tests/qa/flight.mjs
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
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
await page.addInitScript(() => { localStorage.clear(); localStorage.setItem('harborvale.settings', JSON.stringify({ quality: 'low' })); });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const wait = (ms) => page.waitForTimeout(ms);
const S = () => page.evaluate(() => window.__harborVale.debugState());
const shot = (name) => page.screenshot({ path: `${OUT}${name}.png` });
/** Story conversations that start when Mara walks into a scene block the controls: clear them. */
async function clearDialogue() {
  for (let i = 0; i < 120; i++) {
    const s = await S();
    if (!s.dialogue) return;
    const hasChoices = await page.evaluate(() => document.querySelectorAll('.dlg-choice').length);
    await page.keyboard.press(hasChoices ? 'Digit2' : 'Enter');
    await wait(300);
  }
}

try {
  await page.goto(`${BASE}/?qa=1`);
  await page.waitForFunction(() => window.__harborVale, null, { timeout: 120000 });
  await wait(1500);
  await page.click('text=New game');
  await page.waitForFunction(() => window.__harborVale.debugState().state === 'playing', null, { timeout: 60000 });
  // Clear the opening dialogue (it blocks controls), taking the first option of any choices.
  for (let i = 0; i < 120; i++) {
    const s = await S();
    if (!s.dialogue) break;
    const hasChoices = await page.evaluate(() => document.querySelectorAll('.dlg-choice').length);
    await page.keyboard.press(hasChoices ? 'Digit2' : 'Enter');
    await wait(300);
  }
  await wait(1000);

  const planes = await page.evaluate(() => window.__harborVale.vehicles.planes().length);
  check('three planes parked on the apron', planes === 3, `planes=${planes}`);

  // Walk-up view of the airstrip (on foot, looking at the apron and hangar).
  await page.evaluate(() => window.__harborVale.debugTeleport(-600, 1790, Math.PI / 2 + 0.2));
  await wait(2500);
  await shot('flight-apron');

  // Jetpack, on foot: jump, press jump again in mid-air and hold it to fly up; fuel burns while it fires.
  await page.evaluate(() => window.__harborVale.debugTeleport(-600, 1790, 0));
  await wait(1500);
  await clearDialogue();
  const y0 = await page.evaluate(() => window.__harborVale.player.position.y);
  // A held ordinary jump must not fire it.
  await page.keyboard.down('Space');
  await page.waitForFunction((y0) => window.__harborVale.player.position.y > y0 + 0.4, y0, { timeout: 120000, polling: 100 });
  const heldOnly = await page.waitForFunction(() => window.__harborVale.player.jetting, null, { timeout: 8000, polling: 100 }).then(() => true, () => false);
  check('holding an ordinary jump does not fire the jetpack', !heldOnly);
  await page.keyboard.up('Space');
  await page.waitForFunction(() => window.__harborVale.player.grounded, null, { timeout: 120000, polling: 100 });
  await clearDialogue(); // a story conversation that starts here would lock the controls
  // Jump, then a second press while airborne.
  await page.keyboard.down('Space');
  await page.waitForFunction((y0) => window.__harborVale.player.position.y > y0 + 0.4, y0, { timeout: 120000, polling: 100 });
  await page.keyboard.up('Space');
  // Let a frame see the release, so the next press is a fresh one.
  await page.waitForFunction(() => !window.__harborVale.input.isDown('jump'), null, { timeout: 60000, polling: 50 });
  await page.keyboard.down('Space');
  const jetUp = await page.waitForFunction(() => window.__harborVale.player.position.y > 3 && window.__harborVale.player.jetting, null, { timeout: 240000, polling: 300 }).then(() => true, () => false);
  const jet = await page.evaluate(() => ({ y: window.__harborVale.player.position.y, fuel: window.__harborVale.player.jetFuel, jetting: window.__harborVale.player.jetting }));
  await shot('flight-jetpack');
  await page.keyboard.up('Space');
  await clearDialogue();
  check('jetpack lifts Mara off the ground and burns fuel', jetUp && jet.fuel < 100, JSON.stringify(jet));

  await clearDialogue();
  const name = await page.evaluate(() => window.__harborVale.debugFlyNearestPlane());
  check('boarding the nearest aircraft', !!name, name ?? '');
  await wait(800);
  const boarded = await page.evaluate(() => {
    const g = window.__harborVale;
    return g.driving && g.driving.car.kind === 'plane' && g.driving.car.engineRunning;
  });
  check('cockpit: engine running', boarded);

  // Line up on the runway (west threshold, heading east) and open the throttle until it rolls.
  await page.evaluate(() => {
    const g = window.__harborVale;
    const pl = g.driving.car;
    // Runway 10 threshold region: 470 m west of centre along the runway axis (heading 84 degrees).
    const h = Math.PI * 84 / 180;
    pl.teleport(new (pl.position.constructor)(-640 - 470 * Math.sin(h), 1.3, 1815 - 470 * Math.cos(h)), h);
  });
  await wait(1200);
  const st = (pred, timeout) => page.waitForFunction(pred, null, { timeout, polling: 500 }).then(() => true, () => false);
  await clearDialogue();
  await page.keyboard.down('KeyW');
  const rolling = await st(() => window.__harborVale.driving.car.airspeed > 5, 240000);
  const roll = await page.evaluate(() => {
    const pl = window.__harborVale.driving.car;
    return { lever: pl.throttle, rpm: pl.engineRpm, v: pl.airspeed, whl: pl.wheelsDown, x: pl.position.x };
  });
  check('throttle lever responds', roll.lever > 0.3 && roll.rpm > 1500, JSON.stringify(roll));
  check('roll gains speed along the runway', rolling, `V=${roll.v.toFixed(1)}`);
  await shot('flight-roll');

  // Keep the throttle open, rotate at about 30 m/s and climb away.
  const lifted = await (async () => {
    await page.waitForFunction(() => window.__harborVale.driving.car.airspeed > 30, null, { timeout: 240000, polling: 500 }).catch(() => {});
    await page.keyboard.down('ArrowDown');
    const ok = await st(() => window.__harborVale.driving.car.wheelsDown === 0 && window.__harborVale.driving.car.altitude > 2, 240000);
    return ok;
  })();
  await wait(1500);
  await page.keyboard.up('ArrowDown');
  await page.keyboard.up('KeyW');
  const climb = await page.evaluate(() => {
    const pl = window.__harborVale.driving.car;
    return { alt: pl.altitude, V: pl.airspeed, whl: pl.wheelsDown, health: pl.health };
  });
  check('lifts off after rotating', lifted, JSON.stringify(climb));
  await shot('flight-air');

  check('no console or page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (err) {
  check('flight run completed', false, String(err?.message ?? err));
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}
