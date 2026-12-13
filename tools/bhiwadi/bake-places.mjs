// Adds every real named place and the land use to public/data/bhiwadi.json, leaving roads and
// buildings exactly as bake.mjs wrote them (story locations, physics and QA depend on those).
// Usage (after bake.mjs): node tools/bhiwadi/bake-places.mjs
// Inputs:  raw/places.json     OpenStreetMap, from overpass-places.txt (fetch.sh)
//          raw/landcover.json  ESA WorldCover 2021 polygons, from landcover.py (optional)
//          extra-places.json   hand-checked places OSM lacks, each with its source
//          places-base.json    the original areas and pois, kept first and unchanged
// Output keys: areas [kindIndex, flat x/z] (kind indices: AREA_KINDS below, append-only, mirrored
// in src/world/CityLayout.ts) and pois [name, kind, x, z] (name '' when the feature has none).
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const RAW = path.join(here, 'raw');
const OUT = path.join(here, '../../public/data/bhiwadi.json');

export const AREA_KINDS = [
  'industrial', 'residential', 'retail', 'park', 'pitch', 'water', 'scree', 'farmland', 'wood', 'lot',
  'commercial', 'grass', 'scrub', 'playground', 'cemetery', 'landfill', 'construction', 'brownfield',
];
const KI = Object.fromEntries(AREA_KINDS.map((k, i) => [k, i]));

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const data = readJson(OUT);
const base = readJson(path.join(here, 'places-base.json'));
const osm = readJson(path.join(RAW, 'places.json'));
const landcover = fs.existsSync(path.join(RAW, 'landcover.json')) ? readJson(path.join(RAW, 'landcover.json')) : [];
const extra = readJson(path.join(here, 'extra-places.json')).places;
const before = { roads: JSON.stringify(data.roads), buildings: JSON.stringify(data.buildings) };

const { lat: LAT0, lon: LON0 } = data.origin;
const HALF = data.half;
const MX = 111320 * Math.cos((LAT0 * Math.PI) / 180), MZ = 110574;
const proj = (lat, lon) => [(lon - LON0) * MX, -(lat - LAT0) * MZ];
const r1 = (v) => Math.round(v * 10) / 10;

// ------------------------------------------------------------------ geometry
function areaOf(p) {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, z1] = p[i], [x2, z2] = p[(i + 1) % p.length];
    a += x1 * z2 - x2 * z1;
  }
  return a / 2;
}
function centroid(p) {
  const a = areaOf(p);
  if (Math.abs(a) < 1e-6) return p.reduce((s, q) => [s[0] + q[0] / p.length, s[1] + q[1] / p.length], [0, 0]);
  let cx = 0, cz = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, z1] = p[i], [x2, z2] = p[(i + 1) % p.length];
    const f = x1 * z2 - x2 * z1;
    cx += (x1 + x2) * f; cz += (z1 + z2) * f;
  }
  return [cx / (6 * a), cz / (6 * a)];
}
function inPoly(x, z, p) {
  let ins = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i], [xj, zj] = p[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) ins = !ins;
  }
  return ins;
}
/** Sutherland-Hodgman clip to the square [-lim, lim]^2. */
function clipSquare(poly, lim) {
  const edge = (pts, inside, cut) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i], prev = pts[(i + pts.length - 1) % pts.length];
      if (inside(cur)) { if (!inside(prev)) out.push(cut(prev, cur)); out.push(cur); }
      else if (inside(prev)) out.push(cut(prev, cur));
    }
    return out;
  };
  const atX = (a, b, x) => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  const atZ = (a, b, z) => [a[0] + ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]), z];
  let p = poly;
  p = edge(p, (q) => q[0] <= lim, (a, b) => atX(a, b, lim));
  p = edge(p, (q) => q[0] >= -lim, (a, b) => atX(a, b, -lim));
  p = edge(p, (q) => q[1] <= lim, (a, b) => atZ(a, b, lim));
  p = edge(p, (q) => q[1] >= -lim, (a, b) => atZ(a, b, -lim));
  return p;
}
/** One hole-free ring: each hole joined to the outer ring by a zero-width slit (even-odd tests stay exact). */
function keyhole(outer, holes) {
  let ring = [...outer];
  if (areaOf(ring) < 0) ring.reverse();
  for (let h of holes) {
    if (areaOf(h) > 0) h = [...h].reverse();
    let hi = 0;
    for (let i = 1; i < h.length; i++) if (h[i][0] < h[hi][0]) hi = i;
    const hole = h.slice(hi).concat(h.slice(0, hi));
    let oi = 0, bd = Infinity;
    ring.forEach((q, i) => { const d = (q[0] - hole[0][0]) ** 2 + (q[1] - hole[0][1]) ** 2; if (d < bd) { bd = d; oi = i; } });
    ring = ring.slice(0, oi + 1).concat(hole, [hole[0], ring[oi]], ring.slice(oi + 1));
  }
  return ring;
}
/** Joins way fragments ([[lat, lon]...]) into closed rings. */
function assembleRings(parts) {
  const key = (p) => `${p.lat},${p.lon}`;
  const left = parts.filter((g) => g && g.length >= 2).map((g) => [...g]);
  const rings = [];
  while (left.length) {
    let ring = left.shift();
    for (let guard = 0; key(ring[0]) !== key(ring[ring.length - 1]) && guard < 1000; guard++) {
      const end = key(ring[ring.length - 1]);
      const i = left.findIndex((g) => key(g[0]) === end || key(g[g.length - 1]) === end);
      if (i < 0) break;
      const g = left.splice(i, 1)[0];
      ring = ring.concat(key(g[0]) === end ? g.slice(1) : g.reverse().slice(1));
    }
    if (ring.length >= 4 && key(ring[0]) === key(ring[ring.length - 1])) rings.push(ring.slice(0, -1).map((n) => proj(n.lat, n.lon)));
  }
  return rings;
}

// ------------------------------------------------------------------ areas
function areaKind(t) {
  const lu = { industrial: 'industrial', residential: 'residential', retail: 'retail', commercial: 'commercial', farmland: 'farmland', meadow: 'farmland', orchard: 'farmland', plant_nursery: 'farmland', farmyard: 'farmland', grass: 'grass', village_green: 'grass', recreation_ground: 'park', cemetery: 'cemetery', landfill: 'landfill', construction: 'construction', brownfield: 'brownfield', greenfield: 'brownfield', quarry: 'brownfield', forest: 'wood', basin: 'water', reservoir: 'water', garages: 'lot', railway: 'lot' };
  const le = { park: 'park', garden: 'park', pitch: 'pitch', stadium: 'pitch', sports_centre: 'pitch', track: 'pitch', playground: 'playground', swimming_pool: 'water', recreation_ground: 'park' };
  const na = { scrub: 'scrub', heath: 'scrub', grassland: 'grass', wood: 'wood', water: 'water', wetland: 'grass', bare_rock: 'scree', scree: 'scree', sand: 'brownfield' };
  return lu[t.landuse] || le[t.leisure] || na[t.natural] || (t.water ? 'water' : undefined) ||
    (t.amenity === 'grave_yard' ? 'cemetery' : t.amenity === 'parking' ? 'lot' : undefined) ||
    (t.man_made === 'works' || t.man_made === 'wastewater_plant' ? 'industrial' : undefined) ||
    (t.power === 'substation' || t.power === 'plant' ? 'lot' : undefined);
}

const ringKey = (k, flat) => `${k}:${flat.slice(0, 4).join(',')}:${flat.length}`;
const baseKeys = new Set(base.areas.map(([k, flat]) => ringKey(k, flat)));
const flatOf = (ring, round = r1) => ring.flatMap(([x, z]) => [round(x), round(z)]);
const pairs = (flat) => { const p = []; for (let i = 0; i < flat.length; i += 2) p.push([flat[i], flat[i + 1]]); return p; };

const newAreas = [];
const counts = { osm: {}, landcover: {} };
function pushArea(kindName, ring, src, round = r1) {
  let p = clipSquare(ring, HALF);
  if (p.length < 3 || Math.abs(areaOf(p)) < 40) return;
  const k = KI[kindName];
  const flat = flatOf(p, round);
  if (baseKeys.has(ringKey(k, flat))) return; // already in the original areas
  newAreas.push([k, flat]);
  counts[src][kindName] = (counts[src][kindName] || 0) + 1;
}
for (const e of osm.elements) {
  const t = e.tags;
  if (!t || e.type === 'node') continue;
  const kind = areaKind(t);
  if (!kind) continue;
  if (e.type === 'way') {
    const g = e.geometry;
    if (!g || g.length < 4 || g[0].lat !== g[g.length - 1].lat || g[0].lon !== g[g.length - 1].lon) continue;
    pushArea(kind, g.slice(0, -1).map((n) => proj(n.lat, n.lon)), 'osm');
  } else if (e.type === 'relation' && t.type === 'multipolygon') {
    const outers = assembleRings(e.members.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => m.geometry));
    const inners = assembleRings(e.members.filter((m) => m.type === 'way' && m.role === 'inner').map((m) => m.geometry));
    for (const o of outers) pushArea(kind, keyhole(o, inners.filter((h) => inPoly(h[0][0], h[0][1], o))), 'osm');
  }
}

// Satellite land cover fills the open ground OSM leaves blank. New ponds would lower the terrain
// (CityLayout.terrainHeight), so a water patch is kept only when no road or building is in or near it.
const baseWater = base.areas.filter(([k]) => k === KI.water).map(([, f]) => pairs(f));
function waterIsClear(p) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const near = (x, z, m) => x > x0 - m && x < x1 + m && z > z0 - m && z < z1 + m;
  const [cx, cz] = centroid(p);
  if (baseWater.some((w) => inPoly(cx, cz, w))) return false;
  for (const r of data.roads) {
    const f = r[4], m = r[1] / 2 + 10;
    for (let i = 0; i + 3 < f.length; i += 2) {
      const ax = f[i], az = f[i + 1], bx = f[i + 2], bz = f[i + 3];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 2));
      for (let s = 0; s <= n; s++) {
        const x = ax + ((bx - ax) * s) / n, z = az + ((bz - az) * s) / n;
        if (!near(x, z, m)) continue;
        if (inPoly(x, z, p)) return false;
        for (let j = 0, q = p.length - 1; j < p.length; q = j++) {
          const [px, pz] = p[q], [qx, qz] = p[j];
          const dx = qx - px, dz = qz - pz, l2 = dx * dx + dz * dz || 1e-9;
          const tt = Math.max(0, Math.min(1, ((x - px) * dx + (z - pz) * dz) / l2));
          if (Math.hypot(x - px - dx * tt, z - pz - dz * tt) < m) return false;
        }
      }
    }
  }
  for (const b of data.buildings) {
    const ob = b[4];
    if (near(ob[0], ob[1], 10) && (inPoly(ob[0], ob[1], p) || pairs(b[5]).some(([x, z]) => inPoly(x, z, p)))) return false;
  }
  return true;
}
// A flat land-cover sheet must not span a pond (the ground dips 2.6 m there), so patches touching water are left out.
const allWater = () => [...baseWater, ...newAreas.filter(([k]) => k === KI.water).map(([, f]) => pairs(f))];
const touchesWater = (p) => allWater().some((w) => w.some(([x, z]) => inPoly(x, z, p)) || p.some(([x, z]) => inPoly(x, z, w)));
let waterDropped = 0, nearWater = 0;
for (const [kindName, flat] of landcover) {
  if (KI[kindName] === undefined) continue;
  const p = pairs(flat);
  if (kindName === 'water') {
    if (!waterIsClear(p)) { waterDropped++; continue; }
  } else if (touchesWater(p)) { nearWater++; continue; }
  pushArea(kindName, p, 'landcover', Math.round);
}

// ------------------------------------------------------------------ pois
const AMENITY = {
  restaurant: 'restaurant', bar: 'restaurant', pub: 'restaurant', biergarten: 'restaurant', cafe: 'cafe', ice_cream: 'cafe',
  fast_food: 'fastfood', food_court: 'fastfood', school: 'school', kindergarten: 'school', language_school: 'school',
  driving_school: 'school', music_school: 'school', training: 'school', college: 'college', university: 'college',
  hospital: 'hospital', nursing_home: 'hospital', clinic: 'clinic', doctors: 'clinic', dentist: 'clinic', veterinary: 'clinic',
  pharmacy: 'pharmacy', bank: 'bank', bureau_de_change: 'bank', money_transfer: 'bank', atm: 'atm', fuel: 'fuel',
  charging_station: 'fuel', bus_station: 'bus_station', police: 'police', fire_station: 'fire_station', post_office: 'post_office',
  cinema: 'cinema', theatre: 'cinema', marketplace: 'market', toilets: 'toilets', waste_disposal: 'waste', recycling: 'waste',
  waste_basket: 'waste', waste_transfer_station: 'waste', townhall: 'office', courthouse: 'office', community_centre: 'office',
  public_building: 'office', library: 'office', social_facility: 'office', prison: 'police', place_of_worship: 'temple',
  car_wash: 'shop', vehicle_inspection: 'office', car_rental: 'shop', internet_cafe: 'cafe', events_venue: 'hotel',
};
const RELIGION = { muslim: 'mosque', sikh: 'gurudwara', christian: 'church', hindu: 'temple', jain: 'temple', buddhist: 'temple' };
const BUILDING = { temple: 'temple', mosque: 'mosque', church: 'church', school: 'school', college: 'college', hospital: 'hospital', hotel: 'hotel', commercial: 'shop', retail: 'shop', office: 'office', industrial: 'factory', warehouse: 'factory', train_station: 'bus_station', public: 'office', civic: 'office', government: 'office' };
function poiKind(t) {
  const named = !!t.name;
  if (t.place) return t.place === 'city' || t.place === 'town' ? 'city' : 'place';
  if (t.amenity === 'place_of_worship') return RELIGION[t.religion] || 'temple';
  if (AMENITY[t.amenity]) return AMENITY[t.amenity];
  if (t.healthcare) return t.healthcare === 'hospital' ? 'hospital' : t.healthcare === 'pharmacy' ? 'pharmacy' : 'clinic';
  if (t.shop) return t.shop === 'mall' || t.shop === 'department_store' ? 'mall' : 'shop';
  if (t.tourism) return ['hotel', 'motel', 'guest_house', 'hostel', 'apartment', 'chalet'].includes(t.tourism) ? 'hotel' : named ? 'place' : null;
  if (t.office || t.government) return 'office';
  if (t.craft) return 'shop';
  if (t.leisure) {
    if (['fitness_centre', 'sports_centre', 'swimming_pool', 'fitness_station', 'sports_hall'].includes(t.leisure)) return 'gym';
    if (['park', 'garden', 'playground', 'pitch', 'stadium', 'track', 'recreation_ground', 'nature_reserve', 'common', 'dog_park'].includes(t.leisure)) return 'park';
    return named ? 'place' : null;
  }
  if (t.highway === 'bus_stop' || (t.public_transport && t.public_transport !== 'stop_area')) return 'bus_stop';
  if (t.man_made === 'water_tower') return 'water_tower';
  if (t.man_made === 'works') return 'factory';
  if (t.man_made === 'wastewater_plant') return 'waste';
  if (t.landuse === 'landfill') return 'landfill';
  if (t.religion && t.building) return RELIGION[t.religion] || 'temple';
  if (BUILDING[t.building] && (named || ['temple', 'mosque', 'church', 'school', 'college', 'hospital', 'hotel'].includes(t.building))) return BUILDING[t.building];
  if (!named) return null;
  // Every other named feature: industrial estates and plants are factories, markets are markets, the rest are place names.
  if (t.landuse === 'industrial' || t.power) return 'factory';
  if (t.landuse === 'retail' || t.landuse === 'commercial') return 'market';
  if (t.highway || t.boundary || t.route || t.type === 'route' || t.waterway || t.railway || t.barrier) return null;
  if (/stadium|ground|park\b/i.test(t.name)) return 'park';
  return 'place';
}
// OSM spellings fixed for display (the OSM node reads "Biwadi_Stadium").
const NAME_FIX = { Biwadi_Stadium: 'Bhiwadi Stadium' };
function poiPoint(e) {
  if (e.type === 'node') return proj(e.lat, e.lon);
  if (e.type === 'way' && e.geometry?.length) {
    const p = e.geometry.map((n) => proj(n.lat, n.lon));
    const closed = p.length >= 4 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1];
    return closed ? centroid(p.slice(0, -1)) : centroid(p);
  }
  if (e.type === 'relation') {
    const rings = assembleRings((e.members || []).filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => m.geometry));
    if (rings.length) { const big = rings.sort((a, b) => Math.abs(areaOf(b)) - Math.abs(areaOf(a)))[0]; return centroid(big); }
    if (e.center) return proj(e.center.lat, e.center.lon);
    if (e.bounds) return proj((e.bounds.minlat + e.bounds.maxlat) / 2, (e.bounds.minlon + e.bounds.maxlon) / 2);
  }
  return null;
}

const pois = base.pois.map((p) => [...p]);
const added = [];
const inside = (x, z) => Math.abs(x) < HALF && Math.abs(z) < HALF;
function addPoi(name, kind, x, z) {
  if (!inside(x, z)) return false;
  // Same named place within 80 m (e.g. a node and its building), or an unnamed duplicate of one kind within 15 m.
  if (pois.some(([n, k, px, pz]) => (name ? n === name && Math.hypot(px - x, pz - z) < 80 : !n && k === kind && Math.hypot(px - x, pz - z) < 15))) return false;
  const p = [name, kind, r1(x), r1(z)];
  pois.push(p); added.push(p);
  return true;
}
for (const e of osm.elements) {
  const t = e.tags;
  if (!t) continue;
  const kind = poiKind(t);
  if (!kind) continue;
  const pt = poiPoint(e);
  if (!pt) continue;
  const name = (NAME_FIX[t.name] ?? t.name ?? t['name:en'] ?? '').trim();
  addPoi(name, kind, pt[0], pt[1]);
}
for (const p of extra) {
  const [x, z] = proj(p.lat, p.lon);
  if (!addPoi(p.name, p.kind, x, z)) console.warn(`extra place skipped (duplicate or outside): ${p.name}`);
}

// ------------------------------------------------------------------ write
const out = {
  attribution: data.attribution.includes('WorldCover') ? data.attribution : `${data.attribution} Land cover: ESA WorldCover 2021 (CC BY 4.0).`,
  origin: data.origin,
  half: data.half,
  roads: data.roads,
  buildings: data.buildings,
  areas: [...base.areas, ...newAreas],
  pois,
};
if (JSON.stringify(out.roads) !== before.roads || JSON.stringify(out.buildings) !== before.buildings) throw new Error('roads/buildings changed');
fs.writeFileSync(OUT, JSON.stringify(out));

const tally = (rows, f) => rows.reduce((m, r) => ((m[f(r)] = (m[f(r)] || 0) + 1), m), {});
console.log('areas', out.areas.length, '(base', base.areas.length, ') by kind', tally(out.areas, (a) => AREA_KINDS[a[0]]));
console.log('new areas from OSM', counts.osm, 'from land cover', counts.landcover, 'land-cover ponds dropped', waterDropped, 'patches touching water dropped', nearWater);
console.log('pois', pois.length, '(base', base.pois.length, ') by kind', tally(pois, (p) => p[1]), 'named', pois.filter((p) => p[0]).length);
console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
