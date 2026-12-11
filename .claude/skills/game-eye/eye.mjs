#!/usr/bin/env node
// game-eye: play Harbor Vale in a headless browser, photograph a tour of viewpoints, measure each one,
// flag obvious problems automatically and lay everything out on one contact sheet.
//
//   node .claude/skills/game-eye/eye.mjs [--tour default] [--views '<json>'] [--only a,b] [--tag name]
//                                        [--compare <older run dir>] [--preset high] [--size 960x540]
//                                        [--build] [--list]
//
// Output goes to tests/qa/out/eye/<tag>/ : one PNG per view, report.json, report.md and sheet.png
// (and compare.png with --compare). Exit code 1 if any view has an error-level finding.
import { createRequire } from 'node:module';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { chromium } = require('playwright');

// ---------------------------------------------------------------- arguments
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const k = a.slice(2);
  const v = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : true;
  args[k] = v;
}
const tag = args.tag ?? new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const OUT = path.join(ROOT, 'tests/qa/out/eye', String(tag));
const [W, H] = String(args.size ?? '960x540').split('x').map(Number);
const preset = args.preset ?? 'high';

function loadViews() {
  if (args.views) return JSON.parse(args.views);
  const t = String(args.tour ?? 'default');
  const file = t.endsWith('.json') ? path.resolve(t) : path.join(HERE, 'tours', `${t}.json`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// ---------------------------------------------------------------- server
function portOpen(port) {
  return new Promise((res) => {
    const s = net.connect(port, '127.0.0.1');
    s.once('connect', () => (s.destroy(), res(true)));
    s.once('error', () => res(false));
  });
}
function distStale() {
  const dist = path.join(ROOT, 'dist/index.html');
  if (!fs.existsSync(dist)) return true;
  const built = fs.statSync(dist).mtimeMs;
  let newest = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else newest = Math.max(newest, fs.statSync(p).mtimeMs);
    }
  };
  walk(path.join(ROOT, 'src'));
  return newest > built;
}
let server = null;
async function ensureServer() {
  if (args.build || (!args['no-build'] && distStale())) {
    console.log('[eye] building (dist is older than src)…');
    execSync('npx vite build --logLevel error', { cwd: ROOT, stdio: 'inherit' });
  }
  const port = Number(args.port ?? 4190);
  if (await portOpen(port)) return `http://localhost:${port}`;
  server = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: 'ignore', detached: true });
  for (let i = 0; i < 60 && !(await portOpen(port)); i++) await new Promise((r) => setTimeout(r, 500));
  return `http://localhost:${port}`;
}
function stopServer() {
  if (server) try { process.kill(-server.pid); } catch { /* already gone */ }
}
process.on('exit', stopServer);
process.on('SIGINT', () => process.exit(130));

// ---------------------------------------------------------------- image checks (run in the page)
async function analyse(page, png) {
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    // Downsample: plenty for statistics.
    c.width = 240; c.height = Math.round(240 * img.height / img.width);
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const n = d.length / 4;
    let sum = 0, sum2 = 0, black = 0, white = 0, magenta = 0, sat = 0, edges = 0;
    const lum = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const r = d[i * 4] / 255, gg = d[i * 4 + 1] / 255, b = d[i * 4 + 2] / 255;
      const l = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
      lum[i] = l; sum += l; sum2 += l * l;
      if (l < 0.02) black++;
      if (r > 0.98 && gg > 0.98 && b > 0.98) white++;
      if (r > 0.8 && b > 0.8 && gg < 0.25) magenta++;
      const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
      sat += mx > 0 ? (mx - mn) / mx : 0;
    }
    // Detail: mean absolute horizontal+vertical gradient (blank/foggy frames score near 0).
    for (let y = 0; y < c.height - 1; y++) for (let x = 0; x < c.width - 1; x++) {
      const i = y * c.width + x;
      edges += Math.abs(lum[i] - lum[i + 1]) + Math.abs(lum[i] - lum[i + c.width]);
    }
    const mean = sum / n;
    return {
      mean: +mean.toFixed(3),
      contrast: +Math.sqrt(Math.max(0, sum2 / n - mean * mean)).toFixed(3),
      black: +(black / n).toFixed(3),
      clipped: +(white / n).toFixed(3),
      magenta: +(magenta / n).toFixed(4),
      saturation: +(sat / n).toFixed(3),
      detail: +(edges / n).toFixed(4),
    };
  }, png.toString('base64'));
}

function judge(v, img, st, errors) {
  const f = [];
  const night = v.hour !== undefined && (v.hour >= 19.5 || v.hour < 5.5);
  if (errors.length) f.push({ level: 'error', msg: `${errors.length} page error(s): ${errors[0].slice(0, 140)}` });
  if (img.black > 0.6) f.push({ level: 'error', msg: `frame is ${Math.round(img.black * 100)}% black (render failure?)` });
  if (img.magenta > 0.01) f.push({ level: 'error', msg: 'magenta pixels: missing texture or shader error' });
  if (img.detail < 0.008) f.push({ level: 'error', msg: 'almost no detail: blank, fogged out or not rendered' });
  if (!night && img.mean < 0.12) f.push({ level: 'warn', msg: `daytime frame is dark (mean luminance ${img.mean})` });
  if (night && img.mean < 0.03) f.push({ level: 'warn', msg: `night frame is nearly black (mean ${img.mean})` });
  if (img.mean > 0.68) f.push({ level: 'warn', msg: `washed out / over-exposed (mean luminance ${img.mean})` });
  if (img.clipped > 0.12) f.push({ level: 'warn', msg: `${Math.round(img.clipped * 100)}% blown-out white` });
  if (img.contrast < 0.06) f.push({ level: 'warn', msg: `flat, low-contrast image (${img.contrast})` });
  if (img.saturation < 0.05) f.push({ level: 'warn', msg: 'nearly grey: colour may be washed out' });
  if (st) {
    if (st.drawCalls > (v.maxCalls ?? 850)) f.push({ level: 'warn', msg: `${st.drawCalls} draw calls (budget ${v.maxCalls ?? 850})` });
    if (st.triangles > (v.maxTris ?? 7_000_000)) f.push({ level: 'warn', msg: `${(st.triangles / 1e6).toFixed(2)}M triangles (budget ${((v.maxTris ?? 7e6) / 1e6).toFixed(1)}M)` });
    if (st.qualityDrop > 0) f.push({ level: 'info', msg: `auto-quality stepped down ${st.qualityDrop} (expected on the software GPU)` });
    if (v.expectGround !== false && !v.interior && st.player && st.player.y < -5) f.push({ level: 'error', msg: `player fell through the world (y ${st.player.y})` });
  }
  return f;
}

// ---------------------------------------------------------------- the run
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let exitCode = 0;
try {
  const BASE = await ensureServer();
  fs.mkdirSync(OUT, { recursive: true });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.addInitScript((p) => {
    localStorage.clear();
    localStorage.setItem('harborvale.settings', JSON.stringify({ graphics: { preset: p }, graphicsByPlayer: true, tuneRev: 99 }));
  }, preset);
  let errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const t0 = Date.now();
  await page.goto(`${BASE}/?qa=1`);
  await page.waitForFunction(() => window.__harborVale, null, { timeout: 240000 });
  await page.waitForTimeout(1500);
  // Building the city blocks the page for a while: don't wait for the click to 'settle'.
  await page.click('text=New game', { noWaitAfter: true, timeout: 120000 });
  await page.waitForFunction(() => window.__harborVale.debugState().state === 'playing', null, { timeout: 180000 });
  const loadSec = (Date.now() - t0) / 1000;
  const clearDialogue = async () => {
    for (let i = 0; i < 60; i++) {
      const d = await page.evaluate(() => window.__harborVale.debugState().dialogue);
      if (!d) return i > 0;
      const c = await page.evaluate(() => document.querySelectorAll('.dlg-choice').length);
      await page.keyboard.press(c ? 'Digit2' : 'Enter');
      await page.waitForTimeout(300);
    }
  };
  // Wait until `n` frames have been drawn (and at least `ms` have passed); give up after 4 minutes.
  const waitFrames = async (n, ms) => {
    const t = Date.now();
    await page.evaluate((n) => new Promise((res) => {
      let k = 0;
      const tick = () => (++k >= n ? res() : requestAnimationFrame(tick));
      requestAnimationFrame(tick);
      setTimeout(res, 240000);
    }), n);
    const left = ms - (Date.now() - t);
    if (left > 0) await page.waitForTimeout(left);
  };
  // CPU time per game system and draw calls / triangles per render pass, averaged over n frames.
  // Absolute numbers are from the software GPU's slow CPU: compare runs, don't read them as fps.
  const profile = (n) => page.evaluate((n) => new Promise((res) => {
    const g = window.__harborVale, R = g.renderer;
    const ms = {}, undo = [];
    const pass = { shadow: [0, 0], probe: [0, 0] };
    const wrap = (obj, name, label, passKey) => {
      if (!obj || typeof obj[name] !== 'function') return;
      const f = obj[name];
      obj[name] = function (...a) {
        const t = performance.now(), c0 = R.info.render.calls, t0 = R.info.render.triangles;
        try { return f.apply(this, a); } finally {
          ms[label] = (ms[label] ?? 0) + performance.now() - t;
          if (passKey) { pass[passKey][0] += R.info.render.calls - c0; pass[passKey][1] += R.info.render.triangles - t0; }
        }
      };
      undo.push(() => { obj[name] = f; });
    };
    wrap(g, 'frame', 'frame');
    wrap(g.graphics, 'render', 'render');
    wrap(R.shadowMap, 'render', 'shadowMap', 'shadow');
    wrap(g.env, 'updateProbe', 'probe', 'probe');
    wrap(g.env, 'update', 'env');
    wrap(g.peds, 'update', 'peds');
    wrap(g.physics, 'step', 'physics');
    wrap(g.player, 'update', 'player');
    wrap(g.flow, 'update', 'flow');
    wrap(g.vehicles, 'updateTraffic', 'traffic');
    wrap(g.police, 'update', 'police');
    wrap(g.props, 'update', 'props');
    wrap(g.interiors, 'update', 'interiors');
    wrap(g.particles, 'update', 'particles');
    wrap(g, 'updateHud', 'hud');
    wrap(g, 'updateCamera', 'camera');
    // Draw calls by owner over the whole run: the mesh's name, else its parent's, else geometry + colour.
    const owners = {};
    const rbd = R.renderBufferDirect;
    R.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
      let o = object, name = '';
      for (let i = 0; i < 4 && o && !name; i++, o = o.parent) name = o.name;
      if (!name) {
        const t = Math.round((geometry.index ? geometry.index.count : geometry.attributes.position?.count ?? 0) / 3);
        const kind = object.isInstancedMesh ? 'inst' : object.isSkinnedMesh ? 'skin' : 'mesh';
        name = `${kind}:${geometry.type.replace('Geometry', '')}:${t}t:${material.type.replace('Material', '')}${material.color ? '#' + material.color.getHexString() : ''}`;
      }
      const pass = R.getRenderTarget() === null ? 'main' : R.getRenderTarget()?.isWebGLCubeRenderTarget ? 'probe' : material.isMeshDepthMaterial || material.isMeshDistanceMaterial ? 'shadow' : 'rt';
      const key = name;
      const e = (owners[key] ??= { main: 0, shadow: 0, probe: 0, rt: 0 });
      e[pass]++;
      return rbd.apply(this, arguments);
    };
    undo.push(() => { R.renderBufferDirect = rbd; });
    let k = 0, calls = 0, tris = 0;
    const tick = () => {
      calls += g.frameCalls; tris += g.frameTriangles;
      if (++k < n) return requestAnimationFrame(tick);
      for (const u of undo) u();
      const out = {};
      for (const [key, v] of Object.entries(ms)) out[key] = +(v / n).toFixed(2);
      const total = out.frame ?? 0;
      delete out.frame;
      const sh = pass.shadow.map((x) => x / n), pr = pass.probe.map((x) => x / n);
      // The probe renders inside env.update: don't count it twice.
      if (out.env !== undefined && out.probe !== undefined) out.env = +(out.env - out.probe).toFixed(2);
      res({
        total,
        ms: Object.fromEntries(Object.entries(out).sort((a, b) => b[1] - a[1])),
        calls: [Math.round(calls / n - sh[0] - pr[0]), Math.round(sh[0]), Math.round(pr[0])],
        tris: [Math.round((tris / n - sh[1] - pr[1]) / 1000), Math.round(sh[1] / 1000), Math.round(pr[1] / 1000)],
        byOwner: Object.entries(owners)
          .map(([k2, e]) => [k2, Object.fromEntries(Object.entries(e).filter(([, x]) => x).map(([p2, x]) => [p2, +(x / n).toFixed(1)]))])
          .sort((a, b) => Object.values(b[1]).reduce((s2, x) => s2 + x, 0) - Object.values(a[1]).reduce((s2, x) => s2 + x, 0))
          .slice(0, 30),
      });
    };
    requestAnimationFrame(tick);
  }), n);
  await clearDialogue();
  const startErrors = errors;
  errors = [];

  if (args.list) {
    const locs = await page.evaluate(() => Object.entries(window.__harborVale.debugLocations()).map(([k, l]) => `${k}: ${l.name ?? ''} (${Math.round(l.x)}, ${Math.round(l.z)}) heading ${(l.heading ?? 0).toFixed(2)}`));
    const ints = await page.evaluate(() => window.__harborVale.debugInteriors().map((d) => `${d.id}: ${d.name}`));
    console.log('Locations:\n  ' + locs.join('\n  ') + '\nInteriors:\n  ' + ints.join('\n  '));
    process.exit(0);
  }

  // --eval file.js: run `async (g, THREE, at) => value` in the page (at = teleport helper), print the
  // JSON result and exit. For inspecting the live scene while debugging.
  if (args.eval) {
    const src = fs.readFileSync(path.resolve(String(args.eval)), 'utf8');
    if (args.at) {
      const [x, z, h] = String(args.at).split(',').map(Number);
      await page.evaluate(([x, z, h]) => window.__harborVale.debugTeleport(x, z, h || 0), [x, z, h]);
      await waitFrames(20, 3000);
    }
    const out = await page.evaluate(async (src) => {
      const fn = (0, eval)(`(${src})`);
      return JSON.stringify(await fn(window.__harborVale, window.__THREE), null, 1);
    }, src);
    console.log(out);
    process.exit(0);
  }

  let views = loadViews();
  if (args.only) { const keep = String(args.only).split(','); views = views.filter((v) => keep.includes(v.name)); }
  const results = [];
  for (const v of views) {
    errors = [];
    const t = Date.now();
    try {
      // Reset state from the previous view.
      await page.evaluate(() => {
        const g = window.__harborVale;
        if (g.driving) g.exitVehicle?.(true);
        if (g.rig.firstPerson) g.rig.firstPerson = false;
        if (g.interiors.current) g.debugTeleport(0, 0, 0);
      });
      await page.evaluate((v) => {
        const g = window.__harborVale;
        let x = v.x, z = v.z, h = v.heading ?? 0;
        if (v.at) {
          const l = g.debugLocations()[v.at];
          if (!l) throw new Error(`unknown location ${v.at}`);
          x = l.x + (v.dx ?? 0); z = l.z + (v.dz ?? 0); h = v.heading ?? (l.heading ?? 0);
        }
        g.setHour(v.hour ?? 10);
        g.setWeather(v.weather ?? 'clear');
        if (v.interior) g.debugEnterInterior(v.interior);
        else g.debugTeleport(x, z, h);
        document.documentElement.classList.toggle('eye-nohud', v.hud === false);
      }, v);
      await page.addStyleTag({ content: '.eye-nohud .hud, .eye-nohud #hud, .eye-nohud .toast, .eye-nohud .minimap, .eye-nohud .tracker, .eye-nohud .prompt { display: none !important; }' });
      await clearDialogue();
      if (v.drive) {
        await page.evaluate((k) => { const g = window.__harborVale; if (k === 'plane') g.debugFlyNearestPlane(); else { g.debugSpawnCar(k); g.debugDriveNearest(); } }, v.drive);
        await page.waitForTimeout(800);
      }
      if (v.pov) await page.evaluate(() => { window.__harborVale.rig.firstPerson = true; });
      // `call`: a JS expression run with g = the Game before the shot (stage a lineup, open a door...).
      if (v.call) await page.evaluate((src) => { const g = window.__harborVale; return (0, eval)(`(g) => (${src})`)(g); }, v.call);
      if (v.keys) for (const k of v.keys) { await page.keyboard.down(k.key); await page.waitForTimeout(k.ms ?? 1000); await page.keyboard.up(k.key); }
      // Let streaming, shadows, exposure and the camera settle. SwiftShader runs at 1–3 fps and the game
      // clamps dt to 0.05 s, so game time crawls: wait for rendered frames, not wall-clock time.
      await waitFrames(v.frames ?? 40, v.wait ?? 4000);
      if (v.pitch !== undefined || v.yaw !== undefined) {
        await page.evaluate((v) => { const r = window.__harborVale.rig; if (v.pitch !== undefined) r.pitch = v.pitch; if (v.yaw !== undefined) r.yaw += v.yaw; }, v);
        await waitFrames(6, 0);
      }
      // Story dialogue can start once Mara arrives (e.g. entering the flat): close it and let the frame redraw.
      if (v.dialogue !== true) for (let i = 0; i < 4 && (await clearDialogue()); i++) await waitFrames(4, 0);
      const st = await page.evaluate(() => window.__harborVale.debugState());
      const prof = args.profile ? await profile(Number(args.profile) || 40) : null;
      if (prof) console.log(`[eye] ${v.name.padEnd(16)} cpu/frame ${prof.total} ms: ${Object.entries(prof.ms).map(([k, x]) => `${k} ${x}`).join(', ')} | calls main/shadow/probe ${prof.calls.join('/')} | tris ${prof.tris.join('/')}k`);
      const png = await page.screenshot({ path: path.join(OUT, `${v.name}.png`) });
      const img = await analyse(page, png);
      const findings = judge(v, img, st, errors);
      if (findings.some((f) => f.level === 'error')) exitCode = 1;
      const stats = { prof, calls: st.drawCalls, tris: st.triangles, fps: st.fps, renderMs: st.renderMs, simMs: st.simMs, qualityDrop: st.qualityDrop, peds: st.peds, cars: st.cars, traffic: st.streetTraffic, player: st.player };
      results.push({ name: v.name, look: v.look ?? '', view: v, stats, image: img, findings, sec: (Date.now() - t) / 1000 });
      console.log(`[eye] ${v.name.padEnd(16)} ${String(st.drawCalls).padStart(4)} calls ${(st.triangles / 1e6).toFixed(2)}M tris  luma ${img.mean} contrast ${img.contrast} detail ${img.detail}  ${findings.map((f) => f.level + ': ' + f.msg).join(' | ') || 'ok'}`);
    } catch (e) {
      exitCode = 1;
      results.push({ name: v.name, look: v.look ?? '', view: v, findings: [{ level: 'error', msg: 'view failed: ' + e.message.split('\n')[0] }] });
      console.log(`[eye] ${v.name} FAILED: ${e.message.split('\n')[0]}`);
      await page.screenshot({ path: path.join(OUT, `${v.name}.png`) }).catch(() => {});
    }
  }

  // ---------------------------------------------------------------- report
  const report = { tag, when: new Date().toISOString(), preset, size: [W, H], loadSec, startErrors, results };
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 1));
  const md = [`# game-eye run ${tag}`, '', `Preset ${preset}, ${W}x${H}, load ${loadSec.toFixed(0)} s, start-up errors: ${startErrors.length}`, ''];
  for (const r of results) {
    md.push(`## ${r.name}`, r.look ? `Look for: ${r.look}` : '');
    if (r.stats) md.push(`- ${r.stats.calls} calls, ${(r.stats.tris / 1e6).toFixed(2)}M triangles, peds ${r.stats.peds}, cars ${r.stats.cars}`);
    if (r.stats?.prof) md.push(`- CPU ${r.stats.prof.total} ms/frame (${Object.entries(r.stats.prof.ms).map(([k, x]) => `${k} ${x}`).join(', ')}); calls main/shadow/probe ${r.stats.prof.calls.join('/')}; triangles ${r.stats.prof.tris.join('/')}k`);
    if (r.image) md.push(`- luminance ${r.image.mean}, contrast ${r.image.contrast}, detail ${r.image.detail}, saturation ${r.image.saturation}, clipped ${r.image.clipped}`);
    for (const f of r.findings) md.push(`- **${f.level}**: ${f.msg}`);
    md.push('');
  }
  fs.writeFileSync(path.join(OUT, 'report.md'), md.join('\n'));

  // Contact sheet (and side-by-side comparison) rendered as a page.
  const sheet = async (file, rows) => {
    const p = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    const cells = rows.map((r) => `<figure>${r.imgs.map((s) => s ? `<img src="data:image/png;base64,${fs.readFileSync(s).toString('base64')}">` : '<div class="miss">no image</div>').join('')}<figcaption><b>${r.title}</b> ${r.sub}</figcaption></figure>`).join('');
    const cols = rows[0]?.imgs.length > 1 ? 1 : 2;
    await p.setContent(`<style>body{margin:0;background:#111;color:#ddd;font:13px system-ui}main{display:grid;grid-template-columns:repeat(${cols},1fr);gap:6px;padding:6px}figure{margin:0;background:#1c1c1c;padding:4px}figure>img,.miss{width:${cols === 1 ? 49.6 : 100}%;display:inline-block;margin-right:.4%}.miss{aspect-ratio:16/9;background:#422}figcaption{padding:4px 2px}.e{color:#f77}.w{color:#fc6}</style><main>${cells}</main>`);
    await p.screenshot({ path: path.join(OUT, file), fullPage: true });
    await p.close();
  };
  const sub = (r) => (r.stats ? `${r.stats.calls} calls · ${(r.stats.tris / 1e6).toFixed(2)}M tris · ` : '') + (r.findings.map((f) => `<span class="${f.level[0]}">${f.msg}</span>`).join(' · ') || 'ok');
  await sheet('sheet.png', results.map((r) => ({ title: r.name, sub: sub(r), imgs: [path.join(OUT, `${r.name}.png`)] })));
  if (args.compare) {
    const old = path.resolve(ROOT, 'tests/qa/out/eye', String(args.compare));
    const oldRep = fs.existsSync(path.join(old, 'report.json')) ? JSON.parse(fs.readFileSync(path.join(old, 'report.json'), 'utf8')) : { results: [] };
    await sheet('compare.png', results.map((r) => {
      const o = oldRep.results.find((x) => x.name === r.name);
      const before = path.join(old, `${r.name}.png`);
      let d = o?.stats && r.stats ? ` · calls ${o.stats.calls}→${r.stats.calls}, tris ${(o.stats.tris / 1e6).toFixed(2)}→${(r.stats.tris / 1e6).toFixed(2)}M` : '';
      if (o?.stats?.prof && r.stats?.prof) d += ` · CPU ${o.stats.prof.total}→${r.stats.prof.total} ms`;
      return { title: `${r.name}: before | after`, sub: d, imgs: [fs.existsSync(before) ? before : null, path.join(OUT, `${r.name}.png`)] };
    }));
  }
  const counts = results.flatMap((r) => r.findings).reduce((a, f) => ((a[f.level] = (a[f.level] ?? 0) + 1), a), {});
  console.log(`[eye] done: ${results.length} views, ${JSON.stringify(counts)}. Output: ${OUT}`);
} finally {
  await browser.close();
  stopServer();
}
process.exit(exitCode);
