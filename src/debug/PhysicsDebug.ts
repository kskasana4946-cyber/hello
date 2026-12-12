import * as THREE from 'three';
import type { JoltModule, Physics } from '../physics/Physics';

type J = JoltModule;

/** How far from the focus (the player or her vehicle) bodies are drawn, in metres. */
const RADIUS = 45;
/** At most this many bodies are drawn (nearest first). */
const MAX_BODIES = 320;
/** The nearby set is re-gathered this often (seconds); transforms update every frame. */
const REFRESH = 0.4;
/** Contacts stay on screen this long (seconds), so a one-step crash can be seen. */
const CONTACT_TTL = 1.2;
const MAX_CONTACTS = 64;
/** Bodies larger than this (the terrain heightfield) are not drawn. */
const HUGE = 300;

const COLORS = {
  static: 0x7d8799,
  active: 0x3cff6e,
  sleeping: 0x4d7dff,
  kinematic: 0xffd23c,
  sensor: 0xff4df0,
  player: 0x00e5ff,
  aabb: 0xff8c1a,
  contact: 0xff2a2a,
};

interface Entry {
  id: InstanceType<J['BodyID']>;
  num: number;
  line: THREE.LineSegments;
  box: THREE.Box3Helper | null;
}

interface Contact { x: number; y: number; z: number; nx: number; ny: number; nz: number; speed: number; ttl: number }

/** One body as the telemetry reports it. */
export interface BodyTelemetry {
  id: number;
  motion: 'static' | 'kinematic' | 'dynamic';
  active: boolean;
  sensor: boolean;
  layer: number;
  pos: [number, number, number];
  vel: [number, number, number];
  speed: number;
  distance: number;
}

/**
 * The physics debug view (F3): Jolt's own collision shapes drawn over the scene as wireframes
 * (from the shapes' triangles, so what is drawn is exactly what collides; drawn through walls),
 * coloured by state:
 * static grey, dynamic green when awake and blue asleep, kinematic yellow, sensors magenta.
 * Optionally their world bounds (AABBs). Vehicle contacts of the last second show as red points
 * with their normals. A panel lists the simulation's counts, the step time and the nearest
 * moving bodies; snapshot() returns the same as JSON for logs and QA.
 *
 * Nothing here runs while it is off.
 */
export class PhysicsDebug {
  enabled = false;
  /** Also draw each body's world-space bounding box. */
  showBounds = false;
  /** Physics step time, smoothed (ms), measured by the game around each step. */
  stepMs = 0;
  stepsThisFrame = 0;

  private readonly group = new THREE.Group();
  private readonly mats: Record<keyof typeof COLORS, THREE.LineBasicMaterial>;
  private readonly geoms = new Map<number, THREE.BufferGeometry>();
  private entries: Entry[] = [];
  private refreshIn = 0;
  private panelIn = 0;
  private readonly ids: InstanceType<J['BodyIDVector']>;
  private readonly contacts: Contact[] = [];
  private readonly contactPoints: THREE.Points;
  private readonly contactNormals: THREE.LineSegments;
  private readonly capsule: THREE.LineSegments;
  private readonly panel: HTMLElement;
  private totals = { bodies: 0, active: 0, drawn: 0, contactsPerSec: 0 };
  private contactCount = 0;
  private contactClock = 0;
  private nearest: BodyTelemetry[] = [];

  constructor(private physics: Physics, private scene: THREE.Scene, uiRoot: HTMLElement) {
    const J = physics.J;
    this.ids = new J.BodyIDVector();
    this.mats = Object.fromEntries(
      Object.entries(COLORS).map(([k, c]) => [k, new THREE.LineBasicMaterial({ color: c, depthTest: false, depthWrite: false, transparent: true, opacity: k === 'static' ? 0.7 : 1, fog: false })]),
    ) as Record<keyof typeof COLORS, THREE.LineBasicMaterial>;
    this.group.name = 'physics-debug';
    this.group.visible = false;
    this.group.renderOrder = 999;

    const cp = new THREE.BufferGeometry();
    cp.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_CONTACTS * 3), 3));
    this.contactPoints = new THREE.Points(cp, new THREE.PointsMaterial({ color: COLORS.contact, size: 10, sizeAttenuation: false, depthTest: false, fog: false }));
    const cn = new THREE.BufferGeometry();
    cn.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_CONTACTS * 6), 3));
    this.contactNormals = new THREE.LineSegments(cn, this.mats.contact);
    for (const o of [this.contactPoints, this.contactNormals]) {
      o.frustumCulled = false;
      o.renderOrder = 1000;
      this.group.add(o);
    }

    // Mara's character is a CharacterVirtual, not a body: draw its capsule (Player.ts sizes).
    const cap = new THREE.CapsuleGeometry(0.32, 1.16, 4, 10);
    cap.translate(0, 0.9, 0);
    this.capsule = new THREE.LineSegments(new THREE.WireframeGeometry(cap), this.mats.player);
    cap.dispose();
    this.capsule.frustumCulled = false;
    this.group.add(this.capsule);

    this.panel = document.createElement('pre');
    this.panel.className = 'physics-debug-panel';
    this.panel.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);margin:0;padding:6px 10px;'
      + 'background:rgba(8,12,18,.78);color:#cfe;font:11px/1.35 ui-monospace,Menlo,Consolas,monospace;'
      + 'border:1px solid rgba(120,200,255,.35);border-radius:6px;pointer-events:none;z-index:50;display:none;white-space:pre';
    uiRoot.appendChild(this.panel);
  }

  toggle(on = !this.enabled) {
    this.enabled = on;
    this.group.visible = on;
    this.panel.style.display = on ? 'block' : 'none';
    if (on) {
      if (!this.group.parent) this.scene.add(this.group);
      this.refreshIn = 0;
    } else this.clear();
    return on;
  }

  /** Called after each physics step: keep its vehicle contacts on screen for a moment. */
  afterStep() {
    if (!this.enabled) return;
    for (const c of this.physics.vehicleContacts) {
      this.contactCount++;
      if (this.contacts.length >= MAX_CONTACTS) this.contacts.shift();
      this.contacts.push({ x: c.px, y: c.py, z: c.pz, nx: c.nx, ny: c.ny, nz: c.nz, speed: c.closing, ttl: CONTACT_TTL });
    }
  }

  update(dt: number, focus: THREE.Vector3, player: { position: THREE.Vector3; visible: boolean } | null, extra = '') {
    if (!this.enabled) return;
    this.refreshIn -= dt;
    if (this.refreshIn <= 0) {
      this.refreshIn = REFRESH;
      this.gather(focus);
    }
    this.place();
    this.drawContacts(dt);
    this.capsule.visible = !!player?.visible;
    if (player) this.capsule.position.copy(player.position);
    this.contactClock += dt;
    if (this.contactClock >= 1) {
      this.totals.contactsPerSec = Math.round(this.contactCount / this.contactClock);
      this.contactCount = 0;
      this.contactClock = 0;
    }
    this.panelIn -= dt;
    if (this.panelIn <= 0) {
      this.panelIn = 0.25;
      this.drawPanel(focus, extra);
    }
  }

  /** The telemetry as plain data (for a JSON log or a QA check). */
  snapshot() {
    return {
      ...this.totals,
      stepMs: +this.stepMs.toFixed(3),
      stepsThisFrame: this.stepsThisFrame,
      contacts: this.contacts.map((c) => ({ p: [c.x, c.y, c.z].map((v) => +v.toFixed(2)), n: [c.nx, c.ny, c.nz].map((v) => +v.toFixed(2)), closing: +c.speed.toFixed(2) })),
      nearest: this.nearest,
    };
  }

  dispose() {
    this.clear();
    for (const g of this.geoms.values()) g.dispose();
    this.geoms.clear();
    for (const m of Object.values(this.mats)) m.dispose();
    this.contactPoints.geometry.dispose();
    (this.contactPoints.material as THREE.Material).dispose();
    this.contactNormals.geometry.dispose();
    this.capsule.geometry.dispose();
    this.group.removeFromParent();
    this.panel.remove();
    this.physics.J.destroy(this.ids);
  }

  // ---------------------------------------------------------------------------------------------

  /** Re-gather the bodies near the focus (nearest first, at most MAX_BODIES). */
  private gather(focus: THREE.Vector3) {
    const ph = this.physics, J = ph.J;
    ph.system.GetBodies(this.ids);
    const lock = ph.system.GetBodyLockInterfaceNoLock();
    const n = this.ids.size();
    const near: { num: number; d: number }[] = [];
    const tele: BodyTelemetry[] = [];
    let active = 0;
    const r2 = RADIUS * RADIUS;
    for (let i = 0; i < n; i++) {
      const id = this.ids.at(i);
      const body = lock.TryGetBody(id);
      if (!J.getPointer(body)) continue;
      if (body.IsActive()) active++;
      const p = body.GetPosition();
      const dx = p.GetX() - focus.x, dy = p.GetY() - focus.y, dz = p.GetZ() - focus.z;
      const d2 = dx * dx + dz * dz;
      // Big static boxes (buildings) have their origin at their centre: measure to their bounds.
      let dist2 = d2;
      const motion = body.GetMotionType();
      if (d2 > r2 && motion === J.EMotionType_Static) {
        const b = body.GetWorldSpaceBounds();
        const mn = b.mMin, mx = b.mMax;
        const ex = Math.max(mn.GetX() - focus.x, 0, focus.x - mx.GetX());
        const ez = Math.max(mn.GetZ() - focus.z, 0, focus.z - mx.GetZ());
        dist2 = ex * ex + ez * ez;
      }
      if (dist2 > r2 || Math.abs(dy) > 60) continue;
      const num = id.GetIndexAndSequenceNumber();
      near.push({ num, d: dist2 });
      if (motion !== J.EMotionType_Static) {
        const v = body.GetLinearVelocity();
        const vx = v.GetX(), vy = v.GetY(), vz = v.GetZ();
        tele.push({
          id: num,
          motion: motion === J.EMotionType_Kinematic ? 'kinematic' : 'dynamic',
          active: body.IsActive(),
          sensor: body.IsSensor(),
          layer: body.GetObjectLayer(),
          pos: [+(dx + focus.x).toFixed(2), +(dy + focus.y).toFixed(2), +(dz + focus.z).toFixed(2)],
          vel: [+vx.toFixed(2), +vy.toFixed(2), +vz.toFixed(2)],
          speed: +Math.hypot(vx, vy, vz).toFixed(2),
          distance: +Math.sqrt(d2).toFixed(1),
        });
      }
    }
    near.sort((a, b) => a.d - b.d);
    near.length = Math.min(near.length, MAX_BODIES);
    tele.sort((a, b) => a.distance - b.distance);
    this.nearest = tele.slice(0, 8);
    this.totals.bodies = n;
    this.totals.active = active;

    // Keep the entries still wanted, make the new ones, drop the rest.
    const want = new Set(near.map((e) => e.num));
    const kept: Entry[] = [];
    for (const e of this.entries) {
      if (want.has(e.num)) {
        kept.push(e);
        want.delete(e.num);
      } else this.drop(e);
    }
    for (const num of want) {
      const id = new J.BodyID(num);
      const body = lock.TryGetBody(id);
      if (!J.getPointer(body)) {
        J.destroy(id);
        continue;
      }
      const shape = body.GetShape();
      // Too big to be useful (the terrain): its bounds alone would fill the view.
      const size = body.GetWorldSpaceBounds().GetSize();
      if (size.GetX() > HUGE || size.GetZ() > HUGE) {
        J.destroy(id);
        continue;
      }
      const geo = this.geometryFor(shape);
      if (!geo) {
        J.destroy(id);
        continue;
      }
      const line = new THREE.LineSegments(geo, this.mats.static);
      line.matrixAutoUpdate = true;
      line.frustumCulled = false;
      this.group.add(line);
      kept.push({ id, num, line, box: null });
    }
    this.entries = kept;
    this.totals.drawn = kept.length;
  }

  /** Every frame: move each drawn body to where it is, and colour it by its state. */
  private place() {
    const ph = this.physics, J = ph.J;
    const lock = ph.system.GetBodyLockInterfaceNoLock();
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      const body = lock.TryGetBody(e.id);
      if (!J.getPointer(body)) {
        this.drop(e);
        this.entries.splice(i, 1);
        continue;
      }
      const p = body.GetPosition();
      e.line.position.set(p.GetX(), p.GetY(), p.GetZ());
      const q = body.GetRotation();
      e.line.quaternion.set(q.GetX(), q.GetY(), q.GetZ(), q.GetW());
      const motion = body.GetMotionType();
      e.line.material = body.IsSensor() ? this.mats.sensor
        : motion === J.EMotionType_Static ? this.mats.static
        : motion === J.EMotionType_Kinematic ? this.mats.kinematic
        : body.IsActive() ? this.mats.active : this.mats.sleeping;
      if (this.showBounds && motion !== J.EMotionType_Static) {
        const b = body.GetWorldSpaceBounds();
        const mn = b.mMin;
        const x0 = mn.GetX(), y0 = mn.GetY(), z0 = mn.GetZ();
        const mx = b.mMax;
        if (!e.box) {
          e.box = new THREE.Box3Helper(new THREE.Box3(), COLORS.aabb);
          (e.box.material as THREE.LineBasicMaterial).depthTest = false;
          e.box.frustumCulled = false;
          this.group.add(e.box);
        }
        e.box.box.min.set(x0, y0, z0);
        e.box.box.max.set(mx.GetX(), mx.GetY(), mx.GetZ());
      } else if (e.box) {
        this.dropBox(e);
      }
    }
  }

  private drawContacts(dt: number) {
    const pts = this.contactPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    const nrm = this.contactNormals.geometry.getAttribute('position') as THREE.BufferAttribute;
    let k = 0;
    for (let i = this.contacts.length - 1; i >= 0; i--) {
      const c = this.contacts[i];
      c.ttl -= dt;
      if (c.ttl <= 0) {
        this.contacts.splice(i, 1);
        continue;
      }
    }
    for (const c of this.contacts) {
      pts.setXYZ(k, c.x, c.y, c.z);
      // The normal (a towards b), 0.4 m plus 0.1 m per m/s of closing speed.
      const len = 0.4 + 0.1 * c.speed;
      nrm.setXYZ(k * 2, c.x, c.y, c.z);
      nrm.setXYZ(k * 2 + 1, c.x + c.nx * len, c.y + c.ny * len, c.z + c.nz * len);
      k++;
    }
    this.contactPoints.geometry.setDrawRange(0, k);
    this.contactNormals.geometry.setDrawRange(0, k * 2);
    pts.needsUpdate = true;
    nrm.needsUpdate = true;
  }

  private drawPanel(focus: THREE.Vector3, extra: string) {
    const t = this.totals;
    const rows = this.nearest.slice(0, 6).map((b) =>
      `  #${String(b.id & 0x7fffff).padStart(5)} ${b.motion.padEnd(9)} ${(b.active ? 'awake' : 'asleep').padEnd(6)} L${b.layer} ${b.speed.toFixed(1).padStart(5)} m/s  ${b.distance.toFixed(1).padStart(5)} m${b.sensor ? ' sensor' : ''}`);
    this.panel.textContent = [
      `PHYSICS (F3)  bodies ${t.bodies}  awake ${t.active}  drawn ${t.drawn}  step ${this.stepMs.toFixed(2)} ms x${this.stepsThisFrame}  contacts/s ${t.contactsPerSec}`,
      `focus ${focus.x.toFixed(1)} ${focus.y.toFixed(1)} ${focus.z.toFixed(1)}${extra ? '  ' + extra : ''}`,
      'nearest moving bodies:',
      ...(rows.length ? rows : ['  (none)']),
      'grey static  green awake  blue asleep  yellow kinematic  magenta sensor  cyan player  red contacts',
    ].join('\n');
  }

  /** Wireframe edges of a shape, from Jolt's own triangles (cached per shape). */
  private geometryFor(shape: InstanceType<J['Shape']>) {
    const J = this.physics.J;
    const key = J.getPointer(shape);
    const cached = this.geoms.get(key);
    if (cached) return cached;
    const scale = new J.Vec3(1, 1, 1);
    const tris = new J.ShapeGetTriangles(shape, J.AABox.prototype.sBiggest(), shape.GetCenterOfMass(), J.Quat.prototype.sIdentity(), scale);
    J.destroy(scale);
    const count = tris.GetVerticesSize() / Float32Array.BYTES_PER_ELEMENT;
    let geo: THREE.BufferGeometry | null = null;
    if (count >= 9) {
      const verts = new Float32Array(J.HEAPF32.buffer, tris.GetVerticesData(), count).slice();
      const mesh = new THREE.BufferGeometry();
      mesh.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      // Edges where faces meet at an angle: a box shows as a box, not as triangles.
      geo = new THREE.EdgesGeometry(mesh, 20);
      mesh.dispose();
    }
    J.destroy(tris);
    if (geo) this.geoms.set(key, geo);
    return geo;
  }

  private dropBox(e: Entry) {
    if (!e.box) return;
    e.box.removeFromParent();
    e.box.dispose();
    e.box = null;
  }

  private drop(e: Entry) {
    e.line.removeFromParent();
    this.dropBox(e);
    this.physics.J.destroy(e.id);
  }

  private clear() {
    for (const e of this.entries) this.drop(e);
    this.entries = [];
    this.contacts.length = 0;
  }
}
