/**
 * Harbor Vale resilience QA: the WebGL context being lost and given back, a zero-size window, and
 * leaving the world from inside a building (quit to title, then a new game or a loaded save), which
 * must bring back the outdoor lighting, camera, player state and ambience.
 *
 *   npm run dev            (in another terminal)
 *   npm run qa:resilience  (BASE_URL=http://localhost:5173 by default)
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
async function clearDialogue() {
  for (let i = 0; i < 120; i++) {
    const s = await S();
    if (!s.dialogue) return;
    const hasChoices = await page.evaluate(() => document.querySelectorAll('.dlg-choice').length);
    await page.keyboard.press(hasChoices ? 'Digit2' : 'Enter');
    await wait(300);
  }
}
/** Mean brightness (0-255) of the canvas as drawn, from a screenshot. */
async function brightness() {
  const buf = await page.screenshot({ clip: { x: 300, y: 60, width: 360, height: 200 } });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += (d[i] + d[i + 1] + d[i + 2]) / 3;
    return s / (d.length / 4);
  }, buf.toString('base64'));
}
/** Outdoor/indoor state, as every system sees it. */
const indoorState = () => page.evaluate(() => {
  const g = window.__harborVale;
  return {
    current: g.interiors.current?.id ?? null,
    containing: g.interiors.containing(g.player.position)?.id ?? null,
    env: g.env.indoor ?? null,
    rig: !!g.rig.indoor,
    player: !!g.player.indoor,
    audio: g.audio.indoor ?? null,
    state: g.state,
  };
});
const outdoors = (s) => !s.current && !s.env && !s.rig && !s.player && !s.audio;

try {
  await page.goto(`${BASE}/?qa=1`);
  await page.waitForFunction(() => window.__harborVale, null, { timeout: 180000 });
  await wait(1500);
  await page.click('.menus button:text-is("New game")');
  await page.waitForFunction(() => window.__harborVale.debugState().state === 'playing', null, { timeout: 60000 });
  await clearDialogue();
  await wait(1500);

  // ---- WebGL context lost, then restored -----------------------------------------------------
  const lit = await brightness();
  await page.evaluate(() => {
    window.__ctxExt = window.__harborVale.renderer.getContext().getExtension('WEBGL_lose_context');
    window.__ctxExt.loseContext();
  });
  await wait(1000);
  const lost = await page.evaluate(() => ({ notice: !!document.querySelector('.ctx-lost'), t: window.__harborVale.sessionTime }));
  await wait(800);
  const frozen = await page.evaluate((t) => window.__harborVale.sessionTime === t, lost.t);
  await shot('ctx-lost');
  check('context lost: the notice is shown', lost.notice);
  check('context lost: the game is frozen (no simulation)', frozen);
  await page.evaluate(() => window.__ctxExt.restoreContext());
  await wait(4000);
  const back = await page.evaluate(() => ({ notice: !!document.querySelector('.ctx-lost'), t: window.__harborVale.sessionTime, frame: window.__harborVale.renderer.info.render.frame }));
  await wait(1500);
  const after = await page.evaluate(() => ({ t: window.__harborVale.sessionTime, frame: window.__harborVale.renderer.info.render.frame }));
  const relit = await brightness();
  await shot('ctx-restored');
  check('context restored: the notice is gone', !back.notice);
  check('context restored: the game runs again', after.t > back.t && after.frame > back.frame, `sessionTime ${back.t.toFixed(1)} -> ${after.t.toFixed(1)}`);
  check('context restored: the picture is back (not black)', relit > 25 && relit > lit * 0.5, `brightness ${lit.toFixed(0)} before, ${relit.toFixed(0)} after`);

  // ---- A zero-size window (minimised, or a collapsed frame) ---------------------------------
  const errBefore = errors.length;
  await page.evaluate(() => {
    // (The window's own accessors are kept to put back: deleting the override would leave none.)
    window.__sizeDesc = {};
    for (const k of ['innerWidth', 'innerHeight']) {
      window.__sizeDesc[k] = Object.getOwnPropertyDescriptor(window, k) ?? null;
      Object.defineProperty(window, k, { configurable: true, get: () => 0 });
    }
    window.dispatchEvent(new Event('resize'));
  });
  await wait(1500);
  const zero = await page.evaluate(() => {
    const g = window.__harborVale;
    const c = g.renderer.domElement;
    return { w: c.width, h: c.height, aspect: g.camera.aspect, finite: Number.isFinite(g.camera.projectionMatrix.elements[0]) };
  });
  await page.evaluate(() => {
    for (const [k, d] of Object.entries(window.__sizeDesc)) {
      if (d) Object.defineProperty(window, k, d);
      else delete window[k];
    }
    window.dispatchEvent(new Event('resize'));
  });
  await wait(1500);
  const restored = await page.evaluate(() => { const c = window.__harborVale.renderer.domElement; return { w: c.width, h: c.height }; });
  check('zero-size window: buffers stay at least 1 px, camera stays finite', zero.w >= 1 && zero.h >= 1 && zero.finite && Number.isFinite(zero.aspect), JSON.stringify(zero));
  check('zero-size window: back to full size afterwards, no errors', restored.w > 100 && errors.length === errBefore, `${restored.w}x${restored.h}`);

  // ---- Quit to title from inside a building, then a new game ----------------------------------
  await page.evaluate(() => window.__harborVale.debugEnterInterior('depot'));
  await wait(1500);
  const inside = await indoorState();
  check('inside the depot: every system is indoors', inside.current === 'depot' && inside.env && inside.rig && inside.player, JSON.stringify(inside));
  await page.evaluate(() => window.__harborVale.pause());
  await wait(500);
  await page.click('.menus button:text-is("Quit to title")');
  await wait(1500);
  const title = await indoorState();
  check('quit to title from indoors: outdoor lighting, camera, player and ambience', title.state === 'title' && outdoors(title), JSON.stringify(title));
  await page.click('.menus button:text-is("New game")');
  await page.waitForFunction(() => window.__harborVale.debugState().state === 'playing', null, { timeout: 60000 });
  await clearDialogue();
  await wait(1000);
  const fresh = await indoorState();
  check('new game after quitting from indoors: starts outdoors', outdoors(fresh) && !fresh.containing, JSON.stringify(fresh));
  await shot('reset-new-game');

  // ---- Quit from indoors, then continue a save made outdoors -------------------------------------
  await page.evaluate(() => window.__harborVale.writeSave(false));
  await page.evaluate(() => window.__harborVale.debugEnterInterior('flat'));
  await wait(1500);
  await page.evaluate(() => window.__harborVale.pause());
  await wait(500);
  await page.click('.menus button:text-is("Quit to title")');
  await wait(1500);
  await page.click('.menus button:text-is("Continue")');
  await page.waitForFunction(() => window.__harborVale.debugState().state === 'playing', null, { timeout: 60000 });
  await clearDialogue();
  await wait(1000);
  const loaded = await indoorState();
  check('continue after quitting from indoors: indoor state matches where Mara is', loaded.current === loaded.containing && (loaded.current ? loaded.env && loaded.rig && loaded.player : outdoors(loaded)), JSON.stringify(loaded));

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (err) {
  console.error(err);
  check('resilience QA ran to the end', false, String(err?.message ?? err));
  await shot('resilience-error').catch(() => {});
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}
