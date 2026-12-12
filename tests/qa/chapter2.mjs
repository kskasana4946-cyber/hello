/**
 * Chapter 2 ("Night Shift") browser QA: jumps to Chapter 2 with a QA hook, then plays it through:
 * the night stakeout, tailing the van (the van really drives its route; after 200 m the test
 * fast-forwards it to the end of the route, because software GL runs at ~1 fps), the warehouse
 * photos and Teo's choice, the police, the meeting at the dhaba and the completion screen.
 *
 *   npm run dev            (in another terminal)
 *   npm run qa:ch2         (BASE_URL=http://localhost:5173 by default)
 *   QA_CHOICE=1|2|3        pick both Chapter 2 choices (default 1)
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL ?? 'http://localhost:5173';
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 800, height: 450 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  await p.addInitScript((preset) => localStorage.setItem('harborvale.settings', JSON.stringify({ volume: 0, graphics: { preset }, graphicsByPlayer: true })), process.env.QA_PRESET || 'medium');
  await p.goto(`${BASE}/?qa=1`);
  await p.waitForFunction(() => window.__harborVale, null, { timeout: 200000 });
  await p.click('text=New game');
  await p.waitForFunction(() => window.__harborVale.state === 'playing', null, { timeout: 200000 });
  const g = (fn, arg) => p.evaluate(fn, arg);
  await g(() => window.__harborVale.debugStartChapter(2, { c1: 'open' }));
  const st = () => g(() => window.__harborVale.debugState());
  const log = async (m) => { const s = await st(); console.log(m, '|', s.objective, '| stars', s.stars, '| fps', s.fps, '| hour', s.hour); };
  const waitObj = async (txt, ms = 400000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const s = await st();
      if (s.dialogue) {
        const n = await g(() => document.querySelectorAll('.dlg-choice').length);
        await p.keyboard.press(n ? `Digit${process.env.QA_CHOICE || 1}` : 'Enter');
        await p.waitForTimeout(300);
        continue;
      }
      if ((s.objective || '').includes(txt)) return true;
      await p.waitForTimeout(700);
    }
    await log('TIMEOUT waiting for ' + txt);
    return false;
  };
  const L = await g(() => window.__harborVale.debugLocations());
  const results = [];
  const check = (n, ok, d = '') => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL', n, d); };

  check('ch2 starts: get in car', await waitObj('Get in the hatchback'));
  check('night set', (await st()).hour > 20.5, 'hour ' + (await st()).hour);
  const cc = await g(() => window.__harborVale.debugStoryCar('courier'));
  await g(([x, z]) => window.__harborVale.debugTeleport(x + 2.5, z, 0), [cc.x, cc.z]);
  await p.waitForTimeout(1500);
  await p.keyboard.press('KeyE');
  check('wait objective', await waitObj('Wait down the road'));
  await g(([x, z, h]) => window.__harborVale.debugTeleport(x, z, h), [L.watchSpot.x, L.watchSpot.z, L.pier7.heading]);
  check('tail objective', await waitObj('Tail the van'));
  await p.screenshot({ path: `${OUT}ch2-a-watch.png` });
  // Tail: keep ~35 m behind the van.
  const t0 = Date.now();
  let moved = 0, start = null, shotDone = false, skipped = false, maxMoved = 0;
  while (Date.now() - t0 < 1500000) {
    const s = await st();
    if (!(s.objective || '').includes('Tail the van')) break;
    const v = await g(() => window.__harborVale.debugStoryCar('truck'));
    if (!v) break;
    if (!start) start = v;
    moved = Math.hypot(v.x - start.x, v.z - start.z);
    const bx = v.x - Math.sin(v.heading) * 35, bz = v.z - Math.cos(v.heading) * 35;
    await g(([x, z, h]) => window.__harborVale.debugTeleport(x, z, h), [bx, bz, v.heading]);
    if (!shotDone && moved > 60) { await p.screenshot({ path: `${OUT}ch2-b-tail.png` }); shotDone = true; console.log('tail text:', s.objective); }
    if (moved > 120 && !skipped) { skipped = true; maxMoved = moved; console.log('skip to route end', JSON.stringify(await g(() => window.__harborVale.debugSkipRoute('truck')))); }
    await p.waitForTimeout(2500);
  }
  check('van drove its route', Math.max(moved, maxMoved) > 120, `moved ${Math.max(moved, maxMoved).toFixed(0)} m before the QA skip`);
  check('photo objective after tail', await waitObj('Photograph the crates'));
  await p.keyboard.press('KeyE'); await p.waitForTimeout(2500);
  await g(([x, z]) => window.__harborVale.debugTeleport(x, z, 0), [L.warehouseDock.x, L.warehouseDock.z]);
  await p.waitForTimeout(2500);
  await p.keyboard.press('KeyE');
  // Teo conversation with a choice, then the police.
  check('lose police', await waitObj('Lose the police'));
  await p.screenshot({ path: `${OUT}ch2-c-teo.png` });
  const fl = (await st()).flags;
  check('teo choice recorded', !!fl.c2, JSON.stringify(fl));
  check('police after the dock', (await st()).stars > 0, 'stars ' + (await st()).stars);
  await g(() => window.__harborVale.wanted.clear());
  check('meet objective', await waitObj('Meet the clerk'));
  await g(([x, z]) => window.__harborVale.debugTeleport(x, z, 0), [L.diner.x, L.diner.z]);
  check('sit objective', await waitObj('Sit down with her'));
  if ((await st()).driving) { await p.keyboard.press('KeyE'); await p.waitForTimeout(2500); }
  await g(([x, z]) => window.__harborVale.debugTeleport(x, z, 0), [L.dhabaTable.x, L.dhabaTable.z]);
  await p.waitForTimeout(2500);
  await p.screenshot({ path: `${OUT}ch2-d-dhaba.png` });
  await p.keyboard.press('KeyE');
  check('home objective', await waitObj('Head home'));
  check('ines choice recorded', !!(await st()).flags.c2b, JSON.stringify((await st()).flags));
  await g(([x, z]) => window.__harborVale.debugTeleport(x, z, 0), [L.apartment.x, L.apartment.z]);
  // Talk through the last lines and wait for the completion screen.
  const t1 = Date.now(); let done = false;
  while (Date.now() - t1 < 300000) {
    const s = await st();
    if (s.state === 'complete') { done = true; break; }
    if (s.dialogue) await p.keyboard.press('Enter');
    await p.waitForTimeout(800);
  }
  check('chapter 2 complete screen', done);
  await p.screenshot({ path: `${OUT}ch2-e-complete.png` });
  console.log('recap:', await g(() => document.querySelector('.complete-summary')?.textContent ?? ''));
  const buttons = await g(() => [...document.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((t) => /Chapter|free roam/.test(t)));
  check('complete screen offers free roam', buttons.some((t) => /free roam/.test(t)), JSON.stringify(buttons));
  console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
  console.log('errors', errs.length, JSON.stringify([...new Set(errs)].slice(0, 8)));
  await b.close();
  process.exit(results.every(Boolean) && !errs.length ? 0 : 1);
