/**
 * Harbor Vale collider audit: no static collider may stand in a carriageway.
 *
 * Street traffic is kinematic and drives through static bodies, so a pole or post on the road is
 * invisible to it, and it shows the player a clear lane right where their car stops dead ("crashing
 * into air"). This walks every static body in the physics world (sub-shapes of the tree-trunk
 * compounds too), keeps those standing at street level whose centre is inside a carriageway, and
 * fails if there are any; and samples the road beside irregular buildings (inside the building's
 * bounding box, outside its walls), which must be clear. Each offender is also ray-tested against every mesh (culling ignored), to
 * tell a misplaced prop from a collider with nothing drawn at all.
 *
 *   npm run dev              (in another terminal)
 *   npm run qa:colliders     (BASE_URL=http://localhost:5173 by default)
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.env.BASE_URL ?? 'http://localhost:5173';
/** How far inside the road edge a collider's centre must be to count (m). */
const INSIDE = 0.3;

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
await page.addInitScript(() => {
  localStorage.clear();
  localStorage.setItem('harborvale.settings', JSON.stringify({ quality: 'low', graphicsByPlayer: true }));
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

try {
  await page.goto(`${BASE}/?qa=1`);
  await page.waitForFunction(() => window.__harborVale, null, { timeout: 300000 });
  await page.waitForTimeout(1000);
  await page.click('.menus button:text-is("New game")');
  await page.waitForFunction(() => window.__harborVale.state === 'playing', null, { timeout: 300000 });

  const res = await page.evaluate(async (INSIDE) => {
    // The layout module the game itself loaded (the dev server may serve it with a ?t= stamp, and a
    // plain import would then be a second, empty copy).
    const url = performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\/CityLayout\.ts/.test(n)).sort().pop();
    const CL = await import(url ?? '/src/world/CityLayout.ts');
    const G = window.__harborVale, ph = G.physics, J = ph.J, T = window.__THREE;
    const ids = new J.BodyIDVector();
    ph.system.GetBodies(ids);
    const lock = ph.system.GetBodyLockInterfaceNoLock();
    const meshes = [];
    G.scene.traverse((o) => { if ((o.isMesh || o.isInstancedMesh) && o.name !== 'physics-debug' && o.layers.mask !== 0) meshes.push(o); });
    const ray = new T.Raycaster();
    const found = [];
    let statics = 0, poles = 0;
    const consider = (s) => {
      const w = s.x1 - s.x0, d = s.z1 - s.z0;
      if (Math.abs(w - 0.3) < 0.02 && Math.abs(d - 0.3) < 0.02 && Math.abs(s.y1 - s.y0 - 8.6) < 0.05) poles++;
      const cx = (s.x0 + s.x1) / 2, cz = (s.z0 + s.z1) / 2;
      const gy = CL.terrainHeight(cx, cz);
      if (s.y1 < gy + 0.25 || s.y0 > gy + 2.2 || w > 40 || d > 40) return; // flush, overhead, or terrain
      if (!CL.onRoad(cx, cz, -INSIDE)) return;
      // A piece of a building whose mapped outline overlaps the lane: a wall you can see, not air.
      if (CL.insideBuilding(cx, cz, 0)) return;
      let road = null;
      for (const r of CL.roadsNear(cx, cz, 12)) {
        const dx = r.b.x - r.a.x, dz = r.b.z - r.a.z, L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((cx - r.a.x) * dx + (cz - r.a.z) * dz) / L2));
        const dd = Math.hypot(cx - r.a.x - dx * t, cz - r.a.z - dz * t);
        if (!road || dd < road.fromCentre) road = { fromCentre: +dd.toFixed(1), width: r.width, kind: r.kind, way: r.way };
      }
      let drawn = false;
      const half = Math.max(w, d) / 2 + 1.5;
      for (const h of [0.3, 0.8, 1.5]) {
        const y = Math.min(s.y1 - 0.05, s.y0 + h);
        for (const [dx, dz] of [[1, 0], [0, 1], [-1, 0], [0, -1], [0.7, 0.7], [-0.7, 0.7]]) {
          ray.set(new T.Vector3(cx - dx * half, y, cz - dz * half), new T.Vector3(dx, 0, dz).normalize());
          ray.far = half * 2;
          if (ray.intersectObjects(meshes, false).some((q) => q.point.x > s.x0 - 0.3 && q.point.x < s.x1 + 0.3 && q.point.z > s.z0 - 0.3 && q.point.z < s.z1 + 0.3)) { drawn = true; break; }
        }
        if (drawn) break;
      }
      found.push({ x: +cx.toFixed(1), z: +cz.toFixed(1), size: [w, s.y1 - s.y0, d].map((v) => +v.toFixed(2)), road, drawn });
    };
    for (let i = 0; i < ids.size(); i++) {
      const body = lock.TryGetBody(ids.at(i));
      if (!J.getPointer(body) || body.GetMotionType() !== J.EMotionType_Static) continue;
      statics++;
      const bb = body.GetWorldSpaceBounds();
      const box = { x0: bb.mMin.GetX(), y0: bb.mMin.GetY(), z0: bb.mMin.GetZ(), x1: bb.mMax.GetX(), y1: bb.mMax.GetY(), z1: bb.mMax.GetZ() };
      if (box.x1 - box.x0 > 200 || box.z1 - box.z0 > 200) continue;
      if (body.GetShape().GetSubType() === J.EShapeSubType_StaticCompound && (box.x1 - box.x0 > 6 || box.z1 - box.z0 > 6)) {
        // A compound of many small solids (tree trunks in a cell): each one on its own.
        const c = J.castObject(body.GetShape(), J.StaticCompoundShape);
        const com = body.GetCenterOfMassPosition();
        const cx = com.GetX(), cy = com.GetY(), cz = com.GetZ();
        for (let k = 0; k < c.GetNumSubShapes(); k++) {
          const sub = c.GetSubShape(k);
          const p = sub.GetPositionCOM();
          const px = cx + p.GetX(), py = cy + p.GetY(), pz = cz + p.GetZ();
          const lb = sub.mShape.GetLocalBounds();
          const hx = (lb.mMax.GetX() - lb.mMin.GetX()) / 2, hy = (lb.mMax.GetY() - lb.mMin.GetY()) / 2, hz = (lb.mMax.GetZ() - lb.mMin.GetZ()) / 2;
          consider({ x0: px - hx, x1: px + hx, y0: py - hy, y1: py + hy, z0: pz - hz, z1: pz + hz });
        }
      } else consider(box);
    }
    J.destroy(ids);
    return { statics, poles, roads: CL.ROADS.length, found };
  }, INSIDE);

  console.log(`   ${res.statics} static bodies, ${res.roads} road segments, ${res.poles} electricity poles`);
  check('the audit saw the city (roads and bodies loaded)', res.roads > 1000 && res.statics > 5000, `${res.roads} roads, ${res.statics} statics`);
  check('electricity poles still line the lanes', res.poles > 200, `${res.poles}`);
  for (const f of res.found.slice(0, 20)) console.log(`   in road: ${JSON.stringify(f)}`);
  check(`no static collider stands in a carriageway (centre ${INSIDE} m or more inside the kerb)`, res.found.length === 0, `${res.found.length} found`);
  const phantom = res.found.filter((f) => !f.drawn);
  check('no collider without anything drawn in it', phantom.length === 0, `${phantom.length} found`);
  // Irregular buildings (L-shapes, courtyards, odd OSM outlines): the road beside one, inside its
  // bounding box but outside its walls, must be clear. A box collider round the whole block made
  // cars stop dead there on an empty road.
  const gaps = await page.evaluate(async () => {
    const url = performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\/CityLayout\.ts/.test(n)).sort().pop();
    const CL = await import(url ?? '/src/world/CityLayout.ts');
    const G = window.__harborVale, ph = G.physics, T = window.__THREE;
    const down = new T.Vector3(0, -1, 0), o = new T.Vector3();
    const edgeDist = (pts, x, z) => {
      let m = Infinity;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const a = pts[j], b = pts[i], dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2));
        m = Math.min(m, Math.hypot(x - a.x - dx * t, z - a.z - dz * t));
      }
      return m;
    };
    const inPoly = (pts, x, z) => {
      let c = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const a = pts[i], b = pts[j];
        if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) c = !c;
      }
      return c;
    };
    let buildings = 0, samples = 0;
    const blocked = [];
    for (const b of CL.BUILDINGS) {
      if (b.cleared || b.generated) continue;
      const { x, z, w, d, angle } = b.obb;
      if (w * d < 60) continue;
      buildings++;
      const ca = Math.cos(angle), sa = Math.sin(angle);
      const step = Math.max(2, Math.sqrt(w * d) / 12);
      for (let u = -w / 2 + 0.5; u < w / 2; u += step) {
        for (let v = -d / 2 + 0.5; v < d / 2; v += step) {
          const px = x + ca * u - sa * v, pz = z + sa * u + ca * v;
          if (inPoly(b.pts, px, pz) || edgeDist(b.pts, px, pz) < 1 || !CL.onRoad(px, pz, -0.5) || CL.insideBuilding(px, pz, 0)) continue;
          samples++;
          const gy = CL.terrainHeight(px, pz);
          o.set(px, gy + 1.6, pz);
          const hit = ph.raycast(o, down, 1.2, true);
          if (hit) blocked.push({ x: +px.toFixed(1), z: +pz.toFixed(1), building: [+x.toFixed(1), +z.toFixed(1)], hitAt: +hit.distance.toFixed(2) });
        }
      }
    }
    return { buildings, samples, blocked };
  });
  console.log(`   ${gaps.buildings} buildings, ${gaps.samples} road points inside a building's box but outside its walls`);
  for (const f of gaps.blocked.slice(0, 10)) console.log(`   blocked: ${JSON.stringify(f)}`);
  check('the gap check sampled road beside irregular buildings', gaps.samples > 50, `${gaps.samples} points`);
  check('no invisible building collider over the road beside a building', gaps.blocked.length === 0, `${gaps.blocked.length} blocked`);
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (err) {
  console.error(err);
  check('collider audit ran to the end', false, String(err?.message ?? err));
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}
