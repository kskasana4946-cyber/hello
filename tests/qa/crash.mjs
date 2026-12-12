/**
 * Harbor Vale crash physics QA: stages collisions on the airstrip (flat, open, away from traffic)
 * and checks that they come out the way real masses would. Physics is advanced with the game's own
 * fixed step (inputs, solver, crash resolver, impacts) through the ?qa=1 hooks, so the numbers do
 * not depend on the frame rate of the test machine. A short live run is filmed at the end.
 *
 *   npm run dev            (in another terminal)
 *   npm run qa:crash       (BASE_URL=http://localhost:5173 by default)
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

/** In-page helpers: runway frame, spawning, stepping and recording. */
const HELPERS = `
window.__crash = (() => {
  const g = window.__harborVale;
  const H = (84 * Math.PI) / 180, UX = Math.sin(H), UZ = Math.cos(H), VX = UZ, VZ = -UX;
  /** World point from runway coordinates (along the runway, across it to the north). */
  const P = (a, c) => ({ x: -640 + UX * a + VX * c, z: 1815 + UZ * a + VZ * c });
  const HEAD_ALONG = H, HEAD_ACROSS = Math.atan2(VX, VZ);
  const car = (id) => g.debugCars.get(id).car;
  const spawn = (kind, a, c, heading, speed = 0) => g.debugSpawnVehicle(kind, P(a, c).x, P(a, c).z, heading, speed);
  /** A moving vehicle with someone at the controls, off the pedals (so it coasts into the hit). */
  const driven = (kind, a, c, heading, speed) => { const id = spawn(kind, a, c, heading, speed); g.debugControl(id, 0); return id; };
  const st = (id) => g.debugVehicleState(id);
  const step = (n = 1) => g.debugStepPhysics(n);
  const flat = (v) => Math.hypot(v.vx, v.vz);
  /** Clear the streets and stand Mara well off to the side of a test site. */
  function setup(a) {
    if (g.driving) g.exitVehicle(true);
    g.debugClearStreets();
    for (const m of g.debugCars.values()) if (!m.car.removed) g.vehicles.remove(m);
    g.debugCars.clear();
    const p = P(a, 40);
    g.debugTeleport(p.x, p.z, HEAD_ACROSS + Math.PI);
    step(5);
  }
  /**
   * Drive (coast) vehicle 'hitter' into 'target' and record what happens. The target's rest height
   * is taken after it has settled; impact is the first step the target moves at over 1 m/s.
   */
  function ram(hitterId, targetId, after = 180, targetIsWreck = false, wreckRest = 0.55) {
    const t0 = targetIsWreck ? null : st(targetId);
    let pre = null, impactStep = -1, post = null, peakLift = 0, minUp = 1, tumbled = false, maxSpin = 0, i = 0;
    let wreckSeen = false, ragdolls = 0, targetMax = 0, hitterMinUp = 1;
    const restY = t0 ? t0.y - t0.ground : 0;
    for (i = 0; i < 600; i++) {
      const hb = st(hitterId);
      step(1);
      const h = st(hitterId);
      let t = targetIsWreck ? g.debugWrecks()[0] : st(targetId);
      if (targetIsWreck && t) { wreckSeen = true; t = { ...t, ground: g.groundY(t.x, t.z) }; }
      ragdolls = Math.max(ragdolls, g.debugRagdolls);
      if (t) {
        const lift = t.y - t.ground - (targetIsWreck ? wreckRest : restY);
        if (impactStep < 0 && (Math.hypot(t.vx, t.vy, t.vz) > 1 || flat(hb) - flat(h) > 1.5 || (targetIsWreck && wreckSeen))) { impactStep = i; pre = flat(hb); }
        if (impactStep >= 0) {
          targetMax = Math.max(targetMax, flat(t));
          peakLift = Math.max(peakLift, lift);
          minUp = Math.min(minUp, t.upY);
          tumbled = tumbled || !!t.tumbling;
        }
      }
      if (impactStep >= 0) hitterMinUp = Math.min(hitterMinUp, h.upY);
      if (impactStep >= 0 && i === impactStep + 15) post = flat(h);
      if (impactStep >= 0 && i >= impactStep + after) break;
    }
    return { pre, post, keep: pre && post != null ? post / pre : null, peakLift, minUp, tumbled, impactStep, ragdolls, targetMax, hitterMinUp, hitter: st(hitterId), target: targetIsWreck ? g.debugWrecks()[0] ?? null : st(targetId) };
  }
  return { g, P, H, HEAD_ALONG, HEAD_ACROSS, car, spawn, driven, st, step, setup, ram, flat };
})();
true;
`;

try {
  await page.goto(`${BASE}/?qa=1`);
  await page.waitForFunction(() => window.__harborVale, null, { timeout: 180000 });
  await wait(1500);
  await page.click('text=New game');
  await page.waitForFunction(() => window.__harborVale.debugState().state === 'playing', null, { timeout: 60000 });
  for (let i = 0; i < 120; i++) {
    const s = await S();
    if (!s.dialogue) break;
    const hasChoices = await page.evaluate(() => document.querySelectorAll('.dlg-choice').length);
    await page.keyboard.press(hasChoices ? 'Digit2' : 'Enter');
    await wait(300);
  }
  // The story would keep steering things (markers, scripted cars): set it aside for these tests.
  await page.evaluate(() => window.__harborVale.runner.stop());
  check('map data loaded at runtime (not bundled)', await page.evaluate(() => window.__harborVale.debugLocations().depot.x !== 0));
  await page.evaluate(HELPERS);

  // ---- Masses ------------------------------------------------------------------------------
  const masses = await page.evaluate(() => {
    const { g, spawn, st, setup } = window.__crash;
    setup(-400);
    const out = {};
    for (const k of ['bike', 'scooter', 'hatch', 'courier', 'sedan', 'police', 'coupe', 'van']) {
      const id = spawn(k, -400, 0, 0);
      out[k] = { spec: st(id).mass, body: +(1 / g.debugCars.get(id).car.body.GetMotionProperties().GetInverseMass()).toFixed(1) };
      g.vehicles.remove(g.debugCars.get(id));
    }
    return out;
  });
  const carsOk = ['hatch', 'courier', 'sedan', 'police', 'coupe', 'van'].every((k) => masses[k].body >= 1149 && masses[k].body <= 2001);
  check('cars weigh 1,150-2,000 kg in the physics engine', carsOk, ['hatch', 'sedan', 'van'].map((k) => `${k} ${masses[k].body}`).join(', '));
  check('bike ~170 kg and scooter ~160 kg in the physics engine', Math.abs(masses.bike.body - 170) < 1 && Math.abs(masses.scooter.body - 160) < 1, `bike ${masses.bike.body}, scooter ${masses.scooter.body}`);

  // ---- A: car (15 m/s) into the side of a parked bike -------------------------------------
  const a = await page.evaluate(() => {
    const { setup, spawn, driven, step, ram, HEAD_ALONG } = window.__crash;
    setup(-330);
    const bike = spawn('bike', -330, 0, HEAD_ALONG + Math.PI / 2);
    step(90); // settle on its suspension
    const car = driven('sedan', -352, 0, HEAD_ALONG, 15);
    return ram(car, bike);
  });
  console.log('   A', JSON.stringify(a));
  check('car into bike: the bike is hurled into the air', a.peakLift > 1.0, `peak lift ${a.peakLift?.toFixed(2)} m`);
  check('car into bike: the bike tumbles', a.tumbled && a.minUp < 0.5, `min upY ${a.minUp?.toFixed(2)}`);
  check('car into bike: the car keeps most of its momentum', a.keep > 0.75, `${a.pre?.toFixed(1)} -> ${a.post?.toFixed(1)} m/s (${Math.round(a.keep * 100)}%)`);

  // ---- B: bike at full throttle against a parked car -----------------------------------------
  const b = await page.evaluate(() => {
    const { setup, spawn, step, st, car, g, HEAD_ALONG } = window.__crash;
    setup(-230);
    const hatch = spawn('hatch', -230, 0, HEAD_ALONG);
    step(60);
    const back = car(hatch).spec.shape.halfLength + 1.15;
    const bike = spawn('bike', -230 - back, 0, HEAD_ALONG);
    step(60);
    const c0 = st(hatch), b0 = st(bike);
    g.debugControl(bike, 1);
    let maxBikeY = 0;
    for (let i = 0; i < 300; i++) { step(1); const s = st(bike); maxBikeY = Math.max(maxBikeY, s.y - s.ground); }
    const c1 = st(hatch), b1 = st(bike);
    return { carMoved: Math.hypot(c1.x - c0.x, c1.z - c0.z), bikeMoved: Math.hypot(b1.x - b0.x, b1.z - b0.z), gapStart: Math.hypot(c0.x - b0.x, c0.z - b0.z), maxBikeY, bike: b1, car: c1 };
  });
  console.log('   B', JSON.stringify(b));
  check('bike at full throttle cannot push a parked car', b.carMoved < 0.2, `car moved ${b.carMoved.toFixed(3)} m in 5 s`);

  // ---- C: bike (12 m/s) into the side of a parked car -------------------------------------
  const c = await page.evaluate(() => {
    const { setup, spawn, driven, step, ram, HEAD_ALONG } = window.__crash;
    setup(-130);
    const hatch = spawn('hatch', -130, 0, HEAD_ALONG + Math.PI / 2);
    step(60);
    const bike = driven('bike', -148, 0, HEAD_ALONG, 12);
    const r = ram(bike, hatch, 120);
    return r;
  });
  console.log('   C', JSON.stringify(c));
  check('bike into car: the car barely moves', c.targetMax < 1.5 && (c.pre ?? 0) > 10, `car's top speed after the hit ${c.targetMax.toFixed(2)} m/s, bike hit at ${c.pre?.toFixed(1)} m/s`);
  check('bike into car: the bike goes over', c.hitterMinUp < 0.5 && c.hitter.tumbling, `bike's lowest upY ${c.hitterMinUp.toFixed(2)}, ends at ${c.hitter.upY}`);

  // ---- D: car (15 m/s) into a street-traffic scooter with its rider ---------------------------
  const d = await page.evaluate(() => {
    const { setup, spawn, driven, step, ram, g, P, HEAD_ALONG } = window.__crash;
    setup(-30);
    // How high a scooter's body sits when standing (the wreck's lift is measured from this).
    const probe = spawn('scooter', -30, -12, HEAD_ALONG);
    step(90);
    const ps = window.__crash.st(probe);
    const rest = ps.y - ps.ground;
    g.vehicles.remove(g.debugCars.get(probe));
    const p = P(-30, 0);
    g.debugPinTraffic('scooter', p.x, p.z, HEAD_ALONG + Math.PI / 2);
    step(5);
    const car = driven('sedan', -52, 0, HEAD_ALONG, 15);
    return { ...ram(car, -1, 180, true, rest), rest };
  });
  console.log('   D', JSON.stringify(d));
  check('car into traffic scooter: it becomes a physics wreck', !!d.target, d.target ? `wreck ${d.target.kind}` : 'no wreck');
  check('car into traffic scooter: the scooter is launched', d.peakLift > 1.0, `peak lift ${d.peakLift?.toFixed(2)} m`);
  check('car into traffic scooter: the rider is thrown (ragdoll)', d.ragdolls >= 1, `ragdolls ${d.ragdolls}`);
  check('car into traffic scooter: the car keeps most of its momentum', d.keep > 0.75, `${d.pre?.toFixed(1)} -> ${d.post?.toFixed(1)} m/s`);

  // ---- E: Mara on a bike, rammed side-on by a car ----------------------------------------------
  const e = await page.evaluate(() => {
    const { setup, spawn, driven, step, st, g, HEAD_ALONG, HEAD_ACROSS } = window.__crash;
    setup(70);
    const bike = spawn('bike', 70, 0, HEAD_ALONG);
    step(30);
    g.debugBoard(bike);
    step(30);
    const health0 = g.player.health;
    const riding0 = g.driving === g.debugCars.get(bike);
    const car = driven('sedan', 70, -14, HEAD_ACROSS, 15);
    let thrownAt = -1, maxPlayerY = 0, y0 = g.player.position?.y ?? 0;
    for (let i = 0; i < 240; i++) {
      step(1);
      if (thrownAt < 0 && g.driving !== g.debugCars.get(bike)) thrownAt = i;
      if (thrownAt >= 0) maxPlayerY = Math.max(maxPlayerY, g.playerPos().y - g.groundY(g.playerPos().x, g.playerPos().z));
    }
    return { riding0, thrownAt, health0, health1: g.player.health, maxPlayerY, bike: st(bike), car: st(car), ragdolled: !!g.player.ragdolled || !!g.player.knocked };
  });
  console.log('   E', JSON.stringify(e));
  check('rider rammed by a car: Mara was riding the bike', e.riding0);
  check('rider rammed by a car: Mara is thrown off', e.thrownAt >= 0, `after ${e.thrownAt} steps, health ${Math.round(e.health0)} -> ${Math.round(e.health1)}`);

  // ---- F: Mara rides a bike (14 m/s) into a parked car -------------------------------------
  const f = await page.evaluate(() => {
    const { setup, spawn, step, st, g, HEAD_ALONG } = window.__crash;
    setup(170);
    const hatch = spawn('hatch', 190, 0, HEAD_ALONG + Math.PI / 2);
    const bike = spawn('bike', 170, 0, HEAD_ALONG);
    step(30);
    g.debugBoard(bike);
    g.debugCars.get(bike).car.setMotion(new window.__THREE.Vector3(Math.sin(HEAD_ALONG) * 14, 0, Math.cos(HEAD_ALONG) * 14));
    let thrownAt = -1;
    for (let i = 0; i < 240; i++) {
      step(1);
      if (thrownAt < 0 && !g.driving) thrownAt = i;
    }
    return { thrownAt, health: g.player.health, car: st(hatch), bike: st(bike) };
  });
  console.log('   F', JSON.stringify(f));
  check('riding into a parked car: Mara is thrown off', f.thrownAt >= 0, `after ${f.thrownAt} steps`);
  check('riding into a parked car: the car is not shoved away', Math.hypot(f.car.vx, f.car.vz) < 1.5, `car speed ${Math.hypot(f.car.vx, f.car.vz).toFixed(2)} m/s`);

  // ---- Film it: a car hits a parked bike, photographed every few physics steps ----------------
  // The game clock is held (it still draws) and the physics advanced by hand between frames, so
  // each picture is an exact slice of the crash however slowly this machine renders.
  await page.evaluate(() => {
    const { setup, spawn, step, g, P, HEAD_ALONG, HEAD_ACROSS } = window.__crash;
    setup(300);
    g.player.health = 100;
    g.player.knockdown = 0;
    const p = P(306, 7.5);
    g.debugTeleport(p.x, p.z, HEAD_ACROSS + Math.PI - 0.5);
    window.__liveBike = spawn('bike', 300, 0, HEAD_ALONG + Math.PI / 2);
    step(60);
  });
  await wait(2500); // the camera settles behind Mara
  await page.evaluate(() => { const g = window.__crash.g; window.__heldState = g.state; g.state = 'paused'; });
  const film = [];
  await page.evaluate(() => {
    const { driven, HEAD_ALONG } = window.__crash;
    window.__liveCar = driven('sedan', 286, 0, HEAD_ALONG, 15);
  });
  for (let i = 0; i <= 14; i++) {
    const s = await page.evaluate((n) => { window.__crash.step(n); const b = window.__crash.st(window.__liveBike); return b && { lift: b.y - b.ground, up: b.upY }; }, i === 0 ? 0 : 6);
    if (s) film.push(s);
    await wait(250); // let a frame draw
    await shot(`crash-${String(i).padStart(2, '0')}`);
  }
  await page.evaluate(() => { const g = window.__crash.g; g.state = window.__heldState; });
  const filmPeak = Math.max(...film.map((f) => f.lift));
  console.log(`   film: bike height above ground per frame ${film.map((f) => f.lift.toFixed(2)).join(' ')}`);
  check('film: the bike is in the air in the pictures', filmPeak > 1.2, `peak ${filmPeak.toFixed(2)} m`);

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (err) {
  console.error(err);
  check('crash QA ran to the end', false, String(err?.message ?? err));
  await shot('crash-error').catch(() => {});
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}
