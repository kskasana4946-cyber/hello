import * as THREE from 'three';
import { uploadRange } from './instanceUpload';

/**
 * Object-pooled GPU particles. Two pools share one shader: an additive pool for sparks and a
 * blended pool for smoke and dust. Particles are camera-facing points with per-particle colour,
 * size, alpha and age; nothing is allocated after start-up.
 */
export type ParticleKind = 'spark' | 'smoke' | 'dust' | 'debris' | 'engine';

interface Spec {
  life: [number, number];
  size: [number, number]; // start, end (metres)
  color: THREE.Color;
  color2: THREE.Color;
  gravity: number;
  drag: number;
  alpha: number;
}

const SPECS: Record<ParticleKind, Spec> = {
  spark: { life: [0.25, 0.6], size: [0.09, 0.03], color: new THREE.Color(1.6, 1.1, 0.45), color2: new THREE.Color(1.0, 0.35, 0.08), gravity: -9.8, drag: 0.8, alpha: 1 },
  smoke: { life: [1.2, 2.4], size: [0.6, 2.6], color: new THREE.Color(0.78, 0.78, 0.8), color2: new THREE.Color(0.6, 0.6, 0.63), gravity: 0.6, drag: 1.6, alpha: 0.42 },
  dust: { life: [0.9, 1.8], size: [0.5, 2.2], color: new THREE.Color(0.72, 0.62, 0.47), color2: new THREE.Color(0.66, 0.58, 0.46), gravity: 0.15, drag: 2.2, alpha: 0.4 },
  // A wrecked engine: dark, oily smoke that billows up and greys as it thins out.
  engine: { life: [1.6, 3.2], size: [0.45, 2.6], color: new THREE.Color(0.07, 0.068, 0.066), color2: new THREE.Color(0.26, 0.255, 0.25), gravity: 1.1, drag: 1.3, alpha: 0.62 },
  debris: { life: [0.6, 1.2], size: [0.07, 0.07], color: new THREE.Color(0.25, 0.25, 0.27), color2: new THREE.Color(0.2, 0.2, 0.2), gravity: -9.8, drag: 0.3, alpha: 1 },
};

const VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
attribute float aSeed;
varying float vAlpha;
varying vec3 vColor;
varying float vSeed;
uniform float uScale;
#include <fog_pars_vertex>
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = aSize * uScale / max(0.1, -mvPosition.z);
  vAlpha = aAlpha;
  vColor = aColor;
  vSeed = aSeed;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
varying float vSeed;
uniform float uSoft;
#include <fog_pars_fragment>
float pn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 k = vec2(127.1, 311.7);
  float a = fract(sin(dot(i, k)) * 43758.5), b = fract(sin(dot(i + vec2(1, 0), k)) * 43758.5);
  float c = fract(sin(dot(i + vec2(0, 1), k)) * 43758.5), d = fract(sin(dot(i + vec2(1, 1), k)) * 43758.5);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  // Each puff turned its own way, with a cauliflower edge and a lit top (soft pool only).
  float r = vSeed * 6.2832;
  vec2 q = mat2(cos(r), -sin(r), sin(r), cos(r)) * c;
  float n = pn(q * 2.6 + vSeed * 17.0) * 0.6 + pn(q * 5.3 - vSeed * 9.0) * 0.4;
  float d = dot(c, c) * mix(1.0, 0.72 + n * 0.55, uSoft);
  if (d > 1.0) discard;
  float a = vAlpha * mix(1.0 - d, pow(1.0 - d, 1.4) * (0.7 + 0.45 * n), uSoft);
  vec3 col = vColor * mix(1.0, 0.82 + 0.3 * (0.5 - c.y * 0.5) + 0.12 * n, uSoft);
  gl_FragColor = vec4(col, a);
  #include <fog_fragment>
}`;

class Pool {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;
  private seed: Float32Array;
  private age: Float32Array;
  private life: Float32Array;
  private kind: (ParticleKind | null)[];
  private next = 0;
  private alive = 0;

  constructor(readonly capacity: number, additive: boolean) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.seed = new Float32Array(capacity);
    this.age = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.kind = new Array(capacity).fill(null);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSeed', new THREE.BufferAttribute(this.seed, 1).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uScale: { value: 600 }, uSoft: { value: additive ? 0 : 1 } }]),
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: true,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.userData.keepIndoor = true; // dust and sparks show in rooms too
    this.points.renderOrder = 5;
  }

  set scale(v: number) {
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = v;
  }

  spawn(kind: ParticleKind, x: number, y: number, z: number, vx: number, vy: number, vz: number) {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    if (!this.kind[i]) this.alive++;
    const s = SPECS[kind];
    this.kind[i] = kind;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.age[i] = 0;
    this.seed[i] = Math.random();
    this.life[i] = s.life[0] + Math.random() * (s.life[1] - s.life[0]);
  }

  update(dt: number) {
    // Nothing alive: nothing to draw, nothing to upload.
    this.points.visible = this.alive > 0;
    if (this.alive === 0) return;
    let lo = this.capacity, hi = -1;
    for (let i = 0; i < this.capacity; i++) {
      const k = this.kind[i];
      if (!k) continue;
      if (i < lo) lo = i;
      hi = i;
      const s = SPECS[k];
      const a = (this.age[i] += dt);
      const t = a / this.life[i];
      if (t >= 1) {
        this.kind[i] = null;
        this.alpha[i] = 0;
        this.size[i] = 0;
        this.alive--;
        continue;
      }
      const j = i * 3;
      const drag = Math.exp(-s.drag * dt);
      this.vel[j] *= drag; this.vel[j + 2] *= drag;
      this.vel[j + 1] = this.vel[j + 1] * drag + s.gravity * dt;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      this.col[j] = s.color.r + (s.color2.r - s.color.r) * t;
      this.col[j + 1] = s.color.g + (s.color2.g - s.color.g) * t;
      this.col[j + 2] = s.color.b + (s.color2.b - s.color.b) * t;
      this.size[i] = s.size[0] + (s.size[1] - s.size[0]) * Math.sqrt(t);
      // Fade in briefly, then out.
      this.alpha[i] = s.alpha * Math.min(1, t * 8) * (1 - t) * (1 - t * 0.3);
    }
    // Only the slots that changed (live particles, and the ones that just ended) go to the GPU.
    const g = this.points.geometry;
    const a = g.attributes as Record<string, THREE.BufferAttribute>;
    uploadRange(lo, hi - lo + 1, a.position, a.aColor, a.aSize, a.aAlpha, a.aSeed);
  }
}

export class Particles {
  private glow = new Pool(600, true);
  private soft = new Pool(1400, false);
  /** 0..1 multiplier from the graphics preset. */
  density = 1;

  constructor(scene: THREE.Scene) {
    scene.add(this.soft.points, this.glow.points);
  }

  get objects(): THREE.Object3D[] {
    return [this.glow.points, this.soft.points];
  }

  /** Point-size scale: viewport height / (2 * tan(fov/2)). */
  resize(height: number, fovDeg: number) {
    const k = height / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
    this.glow.scale = k;
    this.soft.scale = k;
  }

  emit(kind: ParticleKind, at: THREE.Vector3, count: number, speed: number, dir?: THREE.Vector3, spread = 1) {
    const n = Math.max(1, Math.round(count * this.density));
    const pool = kind === 'spark' ? this.glow : this.soft;
    for (let i = 0; i < n; i++) {
      let vx = (Math.random() * 2 - 1) * spread, vy = Math.random() * spread, vz = (Math.random() * 2 - 1) * spread;
      if (dir) { vx += dir.x; vy += dir.y; vz += dir.z; }
      const l = Math.hypot(vx, vy, vz) || 1;
      const sp = speed * (0.5 + Math.random() * 0.7);
      pool.spawn(kind, at.x + (Math.random() - 0.5) * 0.3, at.y + (Math.random() - 0.5) * 0.2, at.z + (Math.random() - 0.5) * 0.3, (vx / l) * sp, (vy / l) * sp, (vz / l) * sp);
    }
  }

  update(dt: number) {
    this.glow.update(dt);
    this.soft.update(dt);
  }
}
