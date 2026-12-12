import * as THREE from 'three';
import { enableShadowLayer } from '../render/shadowProxy';
import { clamp, damp, lerp, smoothstep } from '../core/math';
import { SEA_LEVEL, buildingsNear } from './CityLayout';
import { probeBox } from '../render/Graphics';
import { worldUniforms, type CityHandles } from './CityBuilder';

export type Weather = 'clear' | 'cloudy' | 'rain' | 'fog';

const WEATHER_PROFILE: Record<Weather, { cloud: number; rain: number; fog: number }> = {
  clear: { cloud: 0.22, rain: 0, fog: 0 },
  cloudy: { cloud: 0.62, rain: 0, fog: 0.15 },
  rain: { cloud: 0.92, rain: 1, fog: 0.45 },
  fog: { cloud: 0.5, rain: 0, fog: 1 },
};

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform float uStars;
uniform float uCloud;
uniform float uDay;
uniform float uTime;
varying vec3 vDir;
float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += n2(p) * a; p *= 2.02; a *= 0.5; } return s; }
void main() {
  vec3 d = normalize(vDir);
  float up = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uZenith, pow(up, 0.5));
  if (d.y < 0.0) col = mix(uHorizon, uHorizon * 0.55, clamp(-d.y * 5.0, 0.0, 1.0));
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 1200.0) * 30.0 + pow(sd, 10.0) * 0.28) * smoothstep(-0.05, 0.02, d.y);
  // Stars.
  vec2 sp = d.xz / (d.y + 1.0) * 220.0;
  float star = step(0.9965, h21(floor(sp))) * smoothstep(0.0, 0.25, d.y);
  col += vec3(star) * uStars * (0.6 + 0.4 * sin(uTime * 3.0 + h21(floor(sp)) * 40.0));
  // Clouds.
  vec2 cuv = d.xz / (d.y + 0.12) * 1.4 + vec2(uTime * 0.006, uTime * 0.002);
  float c = fbm(cuv * 1.6);
  float cov = smoothstep(1.0 - uCloud * 0.95, 1.25 - uCloud * 0.8, c + 0.25) * smoothstep(-0.02, 0.18, d.y);
  vec3 lit = mix(vec3(0.16, 0.18, 0.24), vec3(1.0, 0.98, 0.95), uDay);
  vec3 cloudCol = mix(lit, uHorizon, 0.35) * mix(1.0, 0.55, uCloud);
  cloudCol += uSunColor * pow(sd, 6.0) * 0.4;
  col = mix(col, cloudCol, cov * 0.92);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const RAIN_VERT = /* glsl */ `
uniform float uTime;
uniform vec3 uCenter;
attribute float aEnd;
void main() {
  vec3 p = position;
  float fall = mod(p.y - uTime * (24.0 + fract(p.x * 13.1) * 6.0), 36.0);
  vec3 wp = vec3(uCenter.x + p.x, uCenter.y - 12.0 + fall + aEnd * 0.8, uCenter.z + p.z);
  wp.x += aEnd * 0.08;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;
const RAIN_FRAG = /* glsl */ `
uniform float uOpacity;
void main() { gl_FragColor = vec4(0.75, 0.82, 0.9, uOpacity); }`;

const WHITE = new THREE.Color(0xffffff);
const SODIUM = new THREE.Color(0xffa64d);
const C = (hex: number) => new THREE.Color(hex);
const PALETTE = {
  night: { zenith: C(0x040917), horizon: C(0x111d33), sun: C(0x6d7fb5) },
  dusk: { zenith: C(0x24345f), horizon: C(0xf08a58), sun: C(0xffa25c) },
  day: { zenith: C(0x2f73c9), horizon: C(0xa9d2ef), sun: C(0xfff1d6) },
};
const HAZE_ZENITH = C(0x8aa6c0);
const HAZE_HORIZON = C(0xcdc3ad);
const HAZE_SUN = C(0xffd9a8);
const NIGHT_GLOW = C(0x3a2f22);

export class Environment {
  /** Hours, 0-24. */
  hour = 9.5;
  /** Real seconds per in-game hour. */
  secondsPerHour = 40;
  weather: Weather = 'clear';
  night = 0;
  day = 1;
  rain = 0;

  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly sunDir = new THREE.Vector3();

  private sky: THREE.Mesh;
  private skyScene = new THREE.Scene();
  private skyMat: THREE.ShaderMaterial;
  private water: THREE.Mesh;
  private rainMesh: THREE.LineSegments;
  private rainMat: THREE.ShaderMaterial;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envTimer = 0;
  private weatherTimer = 0;
  private cloud = 0.2;
  private fogAmount = 0;
  /**
   * Bhiwadi's air: industrial smoke, road dust and crop-burning haze hang over the town most of
   * the year, so even a clear day is a pale, milky blue overhead, beige-grey at the horizon, and
   * far buildings fade out within a kilometre. 0 = clean air, 1 = a bad smog day.
   */
  smog = 0.7;
  /** Fog never extends past the draw distance. */
  maxFogFar = 1350;
  private zenith = new THREE.Color();
  private horizon = new THREE.Color();
  private sunColor = new THREE.Color();
  private fog: THREE.Fog;
  private time = 0;
  private lightDir = new THREE.Vector3(0, 1, 0);
  private envHour = -1;
  private grey = new THREE.Color();
  /** Interior lighting while Mara is inside a building (the sun becomes the ceiling light). */
  private indoor: { color: number; intensity: number; ambient: number; sky: number; ground: number; tilt?: [number, number] } | null = null;

  setIndoor(light: Environment['indoor']) {
    this.indoor = light;
    const s = this.sun.shadow.camera;
    // Indoors: a tight shadow frustum around the room for crisp furniture shadows.
    const r = light ? 18 : 110;
    s.left = -r; s.right = r; s.top = r; s.bottom = -r;
    s.near = light ? 0.5 : 10;
    s.far = light ? 40 : 600;
    s.updateProjectionMatrix();
    this.sun.shadow.bias = light ? -0.0006 : -0.0004;
    this.sun.shadow.normalBias = light ? 0.02 : 0.06;
    this.applyLighting(0, true);
  }

  get isIndoor() {
    return !!this.indoor;
  }

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGLRenderer, private city: CityHandles) {
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uZenith: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uSunColor: { value: new THREE.Color() },
        uStars: { value: 0 },
        uCloud: { value: 0.2 },
        uDay: { value: 1 },
        uTime: { value: 0 },
      },
    });
    const skyGeo = new THREE.SphereGeometry(1000, 32, 16);
    this.sky = new THREE.Mesh(skyGeo, this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    scene.add(this.sky);
    this.skyScene.add(new THREE.Mesh(skyGeo, this.skyMat));

    this.fog = new THREE.Fog(0xa9d2ef, 200, 1300);
    scene.fog = this.fog;

    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x5a5240, 0.6);
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xffffff, 2.5);
    this.sun.castShadow = true;
    enableShadowLayer(this.sun);
    this.sun.shadow.mapSize.set(2048, 2048);
    const s = this.sun.shadow.camera;
    s.left = -110; s.right = 110; s.top = 110; s.bottom = -110; s.near = 10; s.far = 600;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.06;
    scene.add(this.sun, this.sun.target);

    // Sea.
    const waterMat = new THREE.MeshStandardMaterial({ color: 0x1b4b5e, roughness: 0.06, metalness: 0.1, envMapIntensity: 1.2 });
    waterMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = worldUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWWorld;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vWWorld;')
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          {
            vec2 p = vWWorld.xz; float t = uTime;
            vec3 wn = vec3(0.0, 1.0, 0.0);
            wn.x += sin(p.x * 0.09 + t * 1.1) * 0.05 + sin((p.x + p.y) * 0.31 + t * 1.9) * 0.03 + sin(p.x * 1.3 - t * 2.6) * 0.012;
            wn.z += cos(p.y * 0.11 + t * 0.9) * 0.05 + cos((p.x - p.y) * 0.27 + t * 1.6) * 0.03 + cos(p.y * 1.6 + t * 2.4) * 0.012;
            normal = normalize((viewMatrix * vec4(normalize(wn), 0.0)).xyz);
          }`,
        );
    };
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2), waterMat);
    this.water.position.y = SEA_LEVEL;
    this.water.receiveShadow = true;
    scene.add(this.water);

    // Rain streaks (GPU animated).
    const N = 3500;
    const pos = new Float32Array(N * 6);
    const end = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      const x = (Math.random() * 2 - 1) * 45, y = Math.random() * 36, z = (Math.random() * 2 - 1) * 45;
      pos.set([x, y, z, x, y, z], i * 6);
      end[i * 2] = 0;
      end[i * 2 + 1] = 1;
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    rg.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    this.rainMat = new THREE.ShaderMaterial({
      vertexShader: RAIN_VERT,
      fragmentShader: RAIN_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: worldUniforms.uTime, uCenter: { value: new THREE.Vector3() }, uOpacity: { value: 0 } },
    });
    this.rainMesh = new THREE.LineSegments(rg, this.rainMat);
    this.rainMesh.frustumCulled = false;
    this.rainMesh.visible = false;
    scene.add(this.rainMesh);

    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.applyLighting(0, true);
    this.refreshEnvMap();
  }

  /** Jump the clock (taxi rides, loading a save) and refresh lighting immediately. */
  setHour(h: number) {
    this.hour = ((h % 24) + 24) % 24;
    this.applyLighting(0, true);
    this.refreshEnvMap();
    this.envTimer = 0;
  }

  /** `quick` blends the change in over a couple of seconds (cheats, story beats). */
  setWeather(w: Weather, quick = false) {
    this.weather = w;
    this.weatherTimer = 0;
    if (quick) this.quickBlend = 3;
  }
  private quickBlend = 0;

  private pickWeather() {
    const r = Math.random();
    this.weather = r < 0.45 ? 'clear' : r < 0.7 ? 'cloudy' : r < 0.88 ? 'rain' : 'fog';
  }

  // ---- Live reflections -------------------------------------------------------------------
  // A cube-map probe that sees the real city (buildings, trees, traffic, street lights) around
  // the player. One face renders per frame (or every few frames on Low), and once all six are
  // done the cube is pre-filtered with PMREM and becomes the scene environment, so car paint,
  // glass, wet roads and water reflect what is actually around them. Level 0 keeps the cheap
  // sky-only environment.
  /** Objects hidden while the probe renders (the player's car, particles...). Set by the game. */
  probeHidden: THREE.Object3D[] = [];
  /** Called around each reflection face render (eye position, face size in pixels). */
  beforeProbe: ((eye: THREE.Vector3, faceSize: number, far: number) => void) | null = null;
  afterProbe: (() => void) | null = null;
  private probe: {
    rt: THREE.WebGLCubeRenderTarget;
    rig: THREE.CubeCamera;
    face: number;
    frame: number;
    every: number;
    out: THREE.WebGLCubeRenderTarget | null;
    ready: boolean;
    /** Where, when and in what light the last cycle started. */
    at: THREE.Vector3;
    t: number;
    hour: number;
    wet: number;
  } | null = null;
  private probeLevel = 0;

  setReflections(level: 0 | 1 | 2) {
    if (level === this.probeLevel) return;
    this.probeLevel = level;
    if (this.probe) {
      this.probe.rt.dispose();
      this.probe.out?.dispose();
      this.probe = null;
    }
    if (level > 0) {
      // Reflections are mostly glossy and blurred, so small faces suffice; one face every few
      // frames keeps the extra cost to a fraction of a normal frame.
      const size = level === 2 ? 128 : 64;
      const rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
      const rig = new THREE.CubeCamera(0.5, 260, rt);
      this.probe = { rt, rig, face: 0, frame: 0, every: level === 2 ? 2 : 4, out: null, ready: false, at: new THREE.Vector3(1e9, 0, 0), t: -1e9, hour: -1, wet: -1 };
    }
    this.refreshEnvMap();
  }

  private updateProbe(focus: THREE.Vector3) {
    const pr = this.probe;
    if (!pr) return;
    if (pr.face === 0) {
      // Like the environment maps of older consoles: re-shoot only when the picture would change.
      // A cycle (6 faces, then a prefilter pass) starts when the player has moved a few metres,
      // the light or the rain has changed, or every 2 s for passing traffic; standing still, the
      // probe sleeps instead of re-rendering the same street over and over.
      const moved = pr.at.distanceToSquared(focus) > 3 * 3;
      const stale = this.time - pr.t > 2;
      const light = Math.abs(this.hour - pr.hour) > 0.03 || Math.abs(this.rain - pr.wet) > 0.05;
      if (pr.ready && !moved && !stale && !light) return;
    }
    if (++pr.frame % pr.every) return;
    const r = this.renderer;
    const rig = pr.rig;
    if (pr.face === 0) {
      pr.at.copy(focus);
      pr.t = this.time;
      pr.hour = this.hour;
      pr.wet = this.rain;
      // A cycle starts: the probe sits at head height over the player and stays put for 6 faces.
      rig.position.set(focus.x, focus.y + 1.6, focus.z);
      rig.updateMatrixWorld(true);
      if (rig.coordinateSystem !== r.coordinateSystem) {
        rig.coordinateSystem = r.coordinateSystem;
        rig.updateCoordinateSystem();
      }
    }
    const hidden = this.probeHidden.filter((o) => o.visible);
    for (const o of hidden) o.visible = false;
    const rainVis = this.rainMesh.visible;
    this.rainMesh.visible = false;
    const skyPos = this.sky.position.clone();
    this.sky.position.copy(rig.position);
    const shadowAuto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false; // the main pass already rendered the shadow map this frame
    const prevRT = r.getRenderTarget();
    const prevXr = r.xr.enabled;
    r.xr.enabled = false;
    r.setRenderTarget(pr.rt, pr.face);
    this.beforeProbe?.(rig.position, pr.rt.width, (rig.children[pr.face] as THREE.PerspectiveCamera).far);
    r.render(this.scene, rig.children[pr.face] as THREE.Camera);
    this.afterProbe?.();
    r.setRenderTarget(prevRT);
    r.xr.enabled = prevXr;
    r.shadowMap.autoUpdate = shadowAuto;
    this.sky.position.copy(skyPos);
    this.rainMesh.visible = rainVis;
    for (const o of hidden) o.visible = true;
    pr.face++;
    if (pr.face === 6) {
      pr.face = 0;
      pr.out = this.pmrem.fromCubemap(pr.rt.texture, pr.out);
      pr.ready = true;
      this.scene.environment = pr.out.texture;
      this.fitProbeBox(pr.at);
    }
  }

  /**
   * The box the reflections are traced against (see probeBox): out to the building walls on each
   * side of the probe, as far as a ray finds them, from the ground to well above the roofs.
   */
  private fitProbeBox(at: THREE.Vector3) {
    const MAX = 42;
    const near = buildingsNear(at.x, at.z, MAX);
    const hit = (dx: number, dz: number) => {
      let best = MAX;
      for (const b of near) {
        if (b.cleared || b.generated && b.height < 2) continue;
        const p = b.pts;
        for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
          // Ray (at + t d) against edge p[j] -> p[i].
          const ex = p[i].x - p[j].x, ez = p[i].z - p[j].z;
          const den = dx * ez - dz * ex;
          if (Math.abs(den) < 1e-6) continue;
          const wx = p[j].x - at.x, wz = p[j].z - at.z;
          const t = (wx * ez - wz * ex) / den;
          const u = (wx * dz - wz * dx) / den;
          if (t > 0.5 && t < best && u >= 0 && u <= 1) best = t;
        }
      }
      return best;
    };
    // Each side: the middle of three rays fanned 15 degrees apart, so a single gap between houses
    // or a lane mouth doesn't blow the wall away.
    const side = (ax: number, az: number) => {
      const c = Math.cos(0.26), s = Math.sin(0.26);
      const d = [hit(ax, az), hit(ax * c - az * s, ax * s + az * c) * c, hit(ax * c + az * s, -ax * s + az * c) * c].sort((a, b) => a - b)[1];
      return Math.max(6, d);
    };
    const y = at.y;
    probeBox[0] = at.x; probeBox[1] = y + 1.6; probeBox[2] = at.z;
    probeBox[3] = at.x - side(-1, 0); probeBox[4] = y - 0.4; probeBox[5] = at.z - side(0, -1);
    probeBox[6] = at.x + side(1, 0); probeBox[7] = y + 45; probeBox[8] = at.z + side(0, 1);
  }

  /**
   * The WebGL context was lost and has come back: every texture that was rendered rather than
   * uploaded is blank. Re-make the sky environment and start the reflection probe from scratch
   * (until its first new cycle ends, the sky stands in for it, as at start-up).
   */
  restoreContext() {
    const pr = this.probe;
    if (pr) {
      pr.ready = false;
      pr.face = 0;
      pr.frame = 0;
      pr.t = -1e9;
      pr.at.set(1e9, 0, 0);
    }
    this.envTimer = 0;
    this.refreshEnvMap();
  }

  private refreshEnvMap() {
    // With a live probe running, the sky-only map is only a stand-in until the first cycle ends.
    if (this.probe?.ready) {
      this.scene.environment = this.probe.out!.texture;
      return;
    }
    probeBox[6] = probeBox[3] - 1; // sky only: nothing nearby to correct for
    const old = this.envRT;
    this.envRT = this.pmrem.fromScene(this.skyScene, 0, 0.1, 2000);
    this.scene.environment = this.envRT.texture;
    old?.dispose();
  }

  private applyLighting(dt: number, instant = false) {
    const t = ((this.hour - 6) / 24) * Math.PI * 2;
    // Sun travels east -> south -> west; elevation peaks at noon.
    const elev = Math.sin(t) * 1.15;
    this.sunDir.set(Math.cos(t) * 0.8, elev, 0.45).normalize();
    const sy = this.sunDir.y;
    this.night = 1 - smoothstep(-0.18, 0.06, sy);
    this.day = smoothstep(-0.02, 0.3, sy);
    const duskT = smoothstep(-0.2, 0.05, sy);
    const dayT = smoothstep(0.05, 0.35, sy);

    this.zenith.copy(PALETTE.night.zenith).lerp(PALETTE.dusk.zenith, duskT).lerp(PALETTE.day.zenith, dayT);
    this.horizon.copy(PALETTE.night.horizon).lerp(PALETTE.dusk.horizon, duskT).lerp(PALETTE.day.horizon, dayT);
    this.sunColor.copy(PALETTE.night.sun).lerp(PALETTE.dusk.sun, duskT).lerp(PALETTE.day.sun, dayT);

    // Weather blending.
    const target = WEATHER_PROFILE[this.weather];
    this.quickBlend = Math.max(0, this.quickBlend - dt);
    const k = instant ? 1 : damp(this.quickBlend > 0 ? 1.8 : 0.25, dt);
    this.cloud = lerp(this.cloud, target.cloud, k);
    this.rain = lerp(this.rain, target.rain, k);
    this.fogAmount = lerp(this.fogAmount, target.fog, k);
    // Haze: washes the blue out of the sky and turns the horizon dusty.
    const smog = this.smog * (1 - this.rain * 0.6);
    this.zenith.lerp(HAZE_ZENITH, smog * 0.68 * this.day);
    this.horizon.lerp(HAZE_HORIZON, smog * 0.75 * this.day + smog * 0.35 * (1 - this.day) * (1 - this.night));
    // Sodium sky-glow over the town at night, thicker in smog.
    this.horizon.lerp(NIGHT_GLOW, this.night * (0.25 + smog * 0.35));
    this.sunColor.lerp(HAZE_SUN, smog * 0.35);
    const overcast = smoothstep(0.4, 0.95, this.cloud);
    const grey = this.grey.setHex(0x8a939c).multiplyScalar(0.25 + 0.75 * this.day);
    this.zenith.lerp(grey, overcast * 0.6);
    this.horizon.lerp(grey, overcast * 0.5);

    const u = this.skyMat.uniforms;
    (u.uSunDir.value as THREE.Vector3).copy(this.sunDir);
    (u.uZenith.value as THREE.Color).copy(this.zenith);
    (u.uHorizon.value as THREE.Color).copy(this.horizon);
    (u.uSunColor.value as THREE.Color).copy(this.sunColor).multiplyScalar(1 - overcast * 0.85);
    u.uStars.value = this.night * (1 - overcast);
    u.uCloud.value = this.cloud;
    u.uDay.value = this.day;

    // Sun by day, moon at night (opposite side of the sky, cool and dim).
    const moon = this.night > 0.5;
    const lightDir = this.lightDir.copy(this.sunDir).multiplyScalar(moon ? -1 : 1);
    if (lightDir.y < 0.15) lightDir.y = 0.15;
    lightDir.normalize();
    const sunI = (moon ? 0.5 * this.night : 2.8 * smoothstep(-0.02, 0.25, sy)) * (1 - overcast * 0.7) * (1 - smog * 0.15);
    this.sun.intensity = sunI;
    if (moon) this.sun.color.setHex(0x9fb4e8); else this.sun.color.copy(this.sunColor);
    this.hemi.intensity = lerp(0.42, 0.7, this.day) * (1 + overcast * 0.3);
    // The live probe already carries the scene's real brightness (dark streets at night, lamps
    // glowing), so it needs no extra night dimming; the sky-only map does.
    this.scene.environmentIntensity = this.probe?.ready ? lerp(0.8, 1, this.day) : lerp(0.25, 1, this.day);
    this.hemi.color.copy(this.zenith).lerp(WHITE, 0.4);
    this.hemi.groundColor.set(0x4a4436).multiplyScalar(0.4 + this.day * 0.6).lerp(SODIUM, this.night * 0.35);

    this.fog.color.copy(this.horizon);
    const fogF = this.fogAmount;
    this.fog.far = Math.min(lerp(1350, 380, fogF) * (1 - smog * 0.45), this.maxFogFar);
    this.fog.near = Math.min(lerp(220, 25, fogF) * (1 - smog * 0.65), this.fog.far * 0.35);

    this.renderer.toneMappingExposure = lerp(1.0, 1.3, this.night);
    worldUniforms.uNight.value = this.night;
    worldUniforms.uWet.value = this.rain;
    worldUniforms.uDaylight.value = this.day * (1 - overcast * 0.45);
    this.city.lampMaterial.emissiveIntensity = this.night * 3;
    this.city.lampPools.visible = this.night > 0.02;
    (this.city.lampPools.material as THREE.MeshBasicMaterial).opacity = this.night * (0.3 - this.rain * 0.08); // Rain: the puddles reflect the lamps instead.

    const ind = this.indoor;
    if (ind) {
      // Ceiling light from above (slightly tilted so furniture throws short shadows), warm
      // ambient bounce, no fog, normal exposure.
      this.lightDir.set(ind.tilt?.[0] ?? 0.2, 1, ind.tilt?.[1] ?? 0.2).normalize();
      this.sun.intensity = ind.intensity;
      this.sun.color.setHex(ind.color);
      // Pale walls and floors bounce a lot of light, but a flat, bright fill washed rooms out
      // (mean brightness ~0.7): less ambient and reflected light, a touch less exposure, so the
      // ceiling light models the room with pools and shade like a photographed interior.
      this.hemi.intensity = ind.ambient * 0.72;
      this.hemi.color.setHex(ind.sky);
      this.hemi.groundColor.setHex(ind.ground);
      this.fog.near = 1e5;
      this.fog.far = 1e5 + 1;
      this.renderer.toneMappingExposure = 0.86;
      this.scene.environmentIntensity = 0.5;
    }
  }

  setShadowSize(size: number) {
    this.sun.castShadow = size > 0;
    if (size > 0 && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
  }

  update(dt: number, focus: THREE.Vector3, camera: THREE.Camera) {
    this.time += dt;
    worldUniforms.uTime.value = this.time;
    this.skyMat.uniforms.uTime.value = this.time;
    this.hour = (this.hour + dt / this.secondsPerHour) % 24;

    this.weatherTimer += dt / this.secondsPerHour;
    if (this.weatherTimer > 4 + Math.random() * 0.01) {
      this.weatherTimer = 0;
      this.pickWeather();
    }

    this.applyLighting(dt);
    this.sky.position.copy(camera.position);

    // Shadow camera follows the focus point, snapped to texels to avoid shimmering.
    const dir = this.lightDir;
    const texel = 220 / 2048;
    const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, focus.y, fz);
    // Indoors the light starts just under the ceiling: the city overhead must not shadow the room.
    const reach = this.indoor ? 12 : 250;
    this.sun.position.set(fx + dir.x * reach, focus.y + dir.y * reach, fz + dir.z * reach);
    this.sun.target.updateMatrixWorld();

    this.rainMesh.visible = this.rain > 0.02 && !this.indoor;
    (this.rainMat.uniforms.uCenter.value as THREE.Vector3).copy(camera.position);
    this.rainMat.uniforms.uOpacity.value = clamp(this.rain, 0, 1) * 0.35;

    this.city.lighthouseBeam.rotation.y += dt * 0.9;
    this.city.lighthouseBeam.visible = this.night > 0.3 || this.fogAmount > 0.5;

    this.city.updateLampReflections(camera.position, this.night * (this.indoor ? 0 : 1));
    this.updateProbe(focus);
    this.envTimer += dt;
    if (this.envTimer > 4 || Math.abs(this.hour - this.envHour) > 0.25) {
      this.envHour = this.hour;
      this.envTimer = 0;
      this.refreshEnvMap();
    }
  }

  get clockText() {
    const h = Math.floor(this.hour);
    const m = Math.floor((this.hour - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
}
