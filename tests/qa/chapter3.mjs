/**
 * Chapter 3 ("Second Signature") browser QA. Jumps to Chapter 3 with a QA hook, then plays it
 * through using the real front doors (stand on the step, press E) for every interior:
 * the case board in Mara's flat, Juno at the depot desk, the envelope at the Trade Centre,
 * the timed run to the Old Dye Works, the photo and the yard choice, the police, Ines in the
 * SHO's cabin at the police station (walked in through the glass doorway), and bed.
 *
 *   npm run dev            (in another terminal)
 *   npm run qa:ch3         (BASE_URL=http://localhost:5173 by default)
 *   QA_CHOICE=1|2|3        pick every Chapter 3 choice (default 1)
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
await g(() => window.__harborVale.debugStartChapter(3, { c1: 'open', c2: 'teo', c2b: 'press' }));
const st = () => g(() => window.__harborVale.debugState());
const log = async (m) => { const s = await st(); console.log(m, '|', s.objective, '| inside', s.inside, '| stars', s.stars, '| fps', s.fps); };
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
const prompt = async () => ((await st()).prompt ?? '').trim();
const waitPrompt = async (txt, ms = 30000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await prompt()).includes(txt)) return true;
    await p.waitForTimeout(500);
  }
  console.log('  prompt was:', JSON.stringify(await prompt()));
  return false;
};
const waitInside = async (id, ms = 30000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await st()).inside === id) return true;
    await p.waitForTimeout(500);
  }
  return false;
};
const L = await g(() => window.__harborVale.debugLocations());
const D = Object.fromEntries((await g(() => window.__harborVale.debugInteriors())).map((d) => [d.id, d]));
const tp = (pt, h = 0) => g(([x, z, hh]) => window.__harborVale.debugTeleport(x, z, hh), [pt.x, pt.z, pt.heading ?? h]);
const results = [];
const check = (n, ok, d = '') => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL', n, d); };

/** Walk in through a building's front door: stand on the step, wait for the prompt, press E. */
async function enter(id) {
  if ((await st()).inside) await leave();
  await tp(D[id].step);
  const ok = await waitPrompt('Enter');
  await p.keyboard.press('KeyE');
  check(`entered ${id} by its door`, ok && (await waitInside(id)), JSON.stringify(await prompt()));
}
/** Walk back out through the door. */
async function leave() {
  const id = (await st()).inside;
  await tp(D[id].exit);
  const ok = await waitPrompt('Leave');
  await p.keyboard.press('KeyE');
  await p.waitForTimeout(1500);
  check(`left ${id} by its door`, ok && !(await st()).inside);
}
async function use(pt, label) {
  await tp(pt);
  const ok = await waitPrompt(label);
  await p.keyboard.press('KeyE');
  check(`prompt "${label}"`, ok);
}

check('ch3 starts in the flat', await waitObj('Look at the case board'));
check('spawned inside the flat', (await st()).inside === 'flat', JSON.stringify((await st()).inside));
check('morning set', Math.abs((await st()).hour - 8.4) < 0.5, 'hour ' + (await st()).hour);
await p.screenshot({ path: `${OUT}ch3-a-flat.png` });
await use(L.caseBoard, 'Study the case board');
check('depot objective', await waitObj('Go to the courier depot office'));
await leave();
await enter('depot');
check('talk to juno objective', await waitObj('Talk to Juno'));
await use(L.junoDesk, 'Talk to Juno');
await p.screenshot({ path: `${OUT}ch3-b-juno.png` });
check('envelope objective', await waitObj('Collect the dispatch order'));
await enter('lobby');
await use(L.reception, 'Collect the envelope');
check('timed run objective', await waitObj('Get to the Old Dye Works'));
await leave();
await tp(L.dyeWorksWait);
check('photo objective', await waitObj('Photograph the stone'));
await use(L.dyeWorksYard, 'Take photos');
await p.screenshot({ path: `${OUT}ch3-c-yard.png` });
check('lose police', await waitObj('Lose the police'));
check('yard choice recorded', !!(await st()).flags.c3y, JSON.stringify((await st()).flags));
check('police after the yard', (await st()).stars > 0, 'stars ' + (await st()).stars);
await g(() => window.__harborVale.wanted.clear());
check('meet ines objective', await waitObj('Meet Ines inside the police station'));
await enter('thana');
// Walk through the glass doorway of the SHO's cabin: stand in front of it, hold W.
await tp(L.inesDoorway);
await p.waitForTimeout(1200);
await p.keyboard.down('KeyW');
const t0 = Date.now();
let walked = false;
while (Date.now() - t0 < 60000) {
  if ((await prompt()).includes('Talk to Ines')) { walked = true; break; }
  await p.waitForTimeout(300);
}
await p.keyboard.up('KeyW');
check('walked into the SHO cabin through the doorway', walked, JSON.stringify(await prompt()));
await p.screenshot({ path: `${OUT}ch3-d-thana.png` });
if (!walked) await tp(L.inesCabin);
await waitPrompt('Talk to Ines');
await p.keyboard.press('KeyE');
check('home objective', await waitObj('Go home and get some sleep'));
check('final choice recorded', !!(await st()).flags.c3, JSON.stringify((await st()).flags));
await enter('flat');
await use(L.bed, 'Go to bed');
const t1 = Date.now(); let done = false;
while (Date.now() - t1 < 300000) {
  const s = await st();
  if (s.state === 'complete') { done = true; break; }
  if (s.dialogue) await p.keyboard.press('Enter');
  await p.waitForTimeout(800);
}
check('chapter 3 complete screen', done);
await p.screenshot({ path: `${OUT}ch3-e-complete.png` });
console.log('recap:', await g(() => document.querySelector('.complete-summary')?.textContent ?? ''));
console.log(`${results.filter(Boolean).length}/${results.length} checks passed`);
console.log('errors', errs.length, JSON.stringify([...new Set(errs)].slice(0, 8)));
await b.close();
process.exit(results.every(Boolean) && !errs.length ? 0 : 1);
