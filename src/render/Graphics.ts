import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

export type GraphicsPreset = 'low' | 'medium' | 'high' | 'ultra' | 'custom';

export interface GraphicsSettings {
  preset: GraphicsPreset;
  /** Fraction of the display's pixel density (0.5 - 1). */
  resolution: number;
  /** 0 off, 1 low, 2 medium, 3 high. */
  shadows: 0 | 1 | 2 | 3;
  /** Metres. */
  drawDistance: number;
  antialias: 'off' | 'fxaa' | 'smaa' | 'msaa';
  bloom: boolean;
  ambientOcclusion: boolean;
  /** Live city reflections (cube-map probe): 0 off (sky only), 1 low, 2 high. */
  reflections: 0 | 1 | 2;
  /** Vignette + gentle contrast/saturation. */
  colorGrade: boolean;
  /** Multipliers for traffic and pedestrians (0.25 - 1.5). */
  traffic: number;
  crowd: number;
  /** 0 = uncapped. */
  fpsCap: 0 | 30 | 60;
  showFps: boolean;
  /** Lower detail on the fly whenever the frame rate drops under 30 (and restore it after). */
  adaptive?: boolean;
}

export const GRAPHICS_PRESETS: Record<Exclude<GraphicsPreset, 'custom'>, Omit<GraphicsSettings, 'preset' | 'fpsCap' | 'showFps' | 'adaptive'>> = {
  low: { resolution: 0.6, shadows: 0, drawDistance: 500, antialias: 'off', bloom: false, ambientOcclusion: false, reflections: 0, colorGrade: false, traffic: 0.5, crowd: 0.5 },
  medium: { resolution: 0.8, shadows: 1, drawDistance: 800, antialias: 'fxaa', bloom: false, ambientOcclusion: false, reflections: 1, colorGrade: true, traffic: 0.8, crowd: 0.8 },
  high: { resolution: 1, shadows: 2, drawDistance: 1200, antialias: 'msaa', bloom: true, ambientOcclusion: false, reflections: 2, colorGrade: true, traffic: 1, crowd: 1 },
  ultra: { resolution: 1, shadows: 3, drawDistance: 1800, antialias: 'msaa', bloom: true, ambientOcclusion: true, reflections: 2, colorGrade: true, traffic: 1.3, crowd: 1.3 },
};

/** Most pixels (in millions) each preset renders per frame, whatever the screen's density. */
const PIXEL_BUDGET: Record<GraphicsPreset, number> = { low: 1.0, medium: 1.6, high: 2.4, ultra: 3.7, custom: 2.4 };

export function presetSettings(p: Exclude<GraphicsPreset, 'custom'>, keep?: Partial<GraphicsSettings>): GraphicsSettings {
  return { preset: p, fpsCap: keep?.fpsCap ?? 0, showFps: keep?.showFps ?? false, adaptive: keep?.adaptive ?? true, ...GRAPHICS_PRESETS[p] };
}

/**
 * The adaptive-quality ladder: each level gives up a little more, cheapest-to-notice first
 * (render resolution, AO, MSAA), then shadows, reflections and bloom, then how far and how many
 * people and cars. Levels are cumulative.
 */
const LADDER: ((g: GraphicsSettings) => void)[] = [
  (g) => { g.ambientOcclusion = false; g.resolution *= 0.9; },
  (g) => { g.resolution *= 0.88; if (g.antialias === 'msaa' || g.antialias === 'smaa') g.antialias = 'fxaa'; },
  (g) => { g.shadows = Math.min(g.shadows, 1) as GraphicsSettings['shadows']; g.reflections = Math.min(g.reflections, 1) as GraphicsSettings['reflections']; g.bloom = false; },
  (g) => { g.resolution *= 0.88; g.drawDistance = Math.min(g.drawDistance, 700); },
  (g) => { g.reflections = 0; g.crowd *= 0.7; g.traffic *= 0.75; },
  (g) => { g.resolution *= 0.88; g.drawDistance = Math.min(g.drawDistance, 520); g.colorGrade = false; },
  (g) => { g.shadows = 0; g.crowd *= 0.7; g.traffic *= 0.7; g.antialias = 'off'; },
  (g) => { g.resolution *= 0.85; g.drawDistance = Math.min(g.drawDistance, 400); },
  // Last resort for very weak devices: a soft picture and quiet streets, but playable.
  (g) => { g.resolution *= 0.8; g.crowd *= 0.6; g.traffic *= 0.6; g.drawDistance = Math.min(g.drawDistance, 320); },
];
export const MAX_QUALITY_DROP = LADDER.length;

/** The player's settings with the first `level` steps of the ladder applied. */
export function degraded(base: GraphicsSettings, level: number): GraphicsSettings {
  const g = { ...base };
  for (let i = 0; i < Math.min(level, LADDER.length); i++) LADDER[i](g);
  g.resolution = Math.max(0.35, g.resolution);
  g.crowd = Math.max(0.2, g.crowd);
  g.traffic = Math.max(0.2, g.traffic);
  return g;
}

/**
 * Holds the frame rate at 30 or more: measures real frame times in one-second windows, steps
 * detail down as soon as a window falls under 30 fps (two steps under 20), and steps back up
 * only after several windows with plenty of headroom. A step up that immediately drops the rate
 * again blocks further step-ups for a minute, so it doesn't flicker between two levels.
 */
export class FrameGovernor {
  level = 0;
  private frames = 0;
  private time = 0;
  private good = 0;
  private cooldown = 3;
  private lastUp = -1e9;
  private upBlockedUntil = 0;
  private clock = 0;
  private prevDt = 0;
  static readonly TARGET = 30;

  reset() {
    this.level = 0;
    this.frames = this.time = this.good = 0;
    this.cooldown = 3;
    this.upBlockedUntil = 0;
  }

  /** Ignore the next few seconds (loading, a teleport, a cutscene cut, a settings change). */
  settle(seconds = 2.5) {
    this.frames = this.time = 0;
    this.cooldown = Math.max(this.cooldown, seconds);
  }

  /** Feed one frame's real duration (seconds). Returns the new level when it changes. */
  tick(dt: number, cap: number): number | null {
    this.clock += dt;
    if (this.cooldown > 0) { this.cooldown -= dt; return null; }
    // A lone long frame is a hitch (shader compile, streaming), not the steady rate; a run of
    // them is a device that really is that slow.
    const prev = this.prevDt;
    this.prevDt = dt;
    if (dt > 0.5 && prev <= 0.5) return null;
    this.frames++;
    this.time += dt;
    if (this.time < 1) return null;
    const fps = this.frames / this.time;
    this.frames = this.time = 0;
    const floor = FrameGovernor.TARGET - 1; // allow measurement jitter around a 30 fps cap
    if (fps < floor && this.level < LADDER.length) {
      if (this.clock - this.lastUp < 8) this.upBlockedUntil = this.clock + 60;
      this.level = Math.min(LADDER.length, this.level + (fps < 20 ? 2 : 1));
      this.good = 0;
      this.cooldown = 1.5;
      return this.level;
    }
    // Headroom: well over the target (or pinned at the player's own fps limit).
    const roomy = fps > (cap && cap <= 45 ? cap - 2 : 46);
    this.good = roomy ? this.good + 1 : 0;
    if (this.level > 0 && this.good >= 6 && this.clock > this.upBlockedUntil) {
      this.level--;
      this.good = 0;
      this.lastUp = this.clock;
      this.cooldown = 2;
      return this.level;
    }
    return null;
  }
}

/** A sensible preset for the device: phones and low-memory machines start lower. */
export function detectPreset(): Exclude<GraphicsPreset, 'custom'> {
  const touch = matchMedia('(pointer: coarse)').matches;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  if (touch) return mem >= 6 ? 'medium' : 'low';
  return mem >= 8 ? 'high' : 'medium';
}

/**
 * A photographic finish: real street photos of a dusty North Indian town are lower in saturation
 * than a game's raw colours, with a soft filmic curve, slightly lifted blacks, warm highlights,
 * cool shadows, a touch of lens fringing toward the edges and fine sensor grain.
 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null }, uTime: { value: 0 },
    vignette: { value: 0.28 }, saturation: { value: 0.86 }, contrast: { value: 1.08 }, warmth: { value: 0.018 },
    grain: { value: 0.028 }, fringe: { value: 0.0016 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uTime, vignette, saturation, contrast, warmth, grain, fringe; varying vec2 vUv;
    float h21(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
    void main(){
      vec2 d = vUv - 0.5;
      float r2 = dot(d, d);
      // Lateral chromatic aberration, growing toward the corners.
      vec2 off = d * fringe * r2 * 4.0;
      vec4 c = texture2D(tDiffuse, vUv);
      c.r = texture2D(tDiffuse, vUv + off).r;
      c.b = texture2D(tDiffuse, vUv - off).b;
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      // Saturated colours lose more than greys (how film and phone cameras render bright paint).
      float chroma = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
      c.rgb = mix(vec3(l), c.rgb, saturation - chroma * 0.18);
      // Soft S-curve around mid grey, slightly lifted, warm blacks.
      vec3 x = clamp(c.rgb, 0.0, 1.0);
      vec3 s = x * x * (3.0 - 2.0 * x);
      c.rgb = mix(x, s, contrast - 1.0 + 0.25);
      c.rgb = c.rgb * 0.965 + vec3(0.022, 0.018, 0.012);
      // Split toning: cool shadows, warm highlights.
      float lt = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb += mix(vec3(-0.006, 0.0, 0.012), vec3(warmth, warmth * 0.45, -warmth * 0.8), smoothstep(0.2, 0.8, lt));
      c.rgb *= 1.0 - vignette * smoothstep(0.25, 0.85, r2 * 2.2);
      // Grain, strongest in the mid-tones.
      float g = h21(vUv * 1024.0 + fract(uTime * 7.31) * 97.0) - 0.5;
      c.rgb += g * grain * (1.0 - abs(lt - 0.5) * 1.2);
      gl_FragColor = vec4(clamp(c.rgb, 0.0, 1.0), c.a);
    }`,
};

export interface GraphicsHooks {
  /** Shadow map size, or 0 to disable. */
  setShadows(size: number): void;
  setDrawDistance(m: number): void;
  setDensity(traffic: number, crowd: number): void;
}

/**
 * Owns the render path: plain forward rendering, or a post-processing chain (AO, bloom,
 * output/tone mapping, colour grade, FXAA) when any effect is enabled.
 */
export class Graphics {
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private fxaa: FXAAPass | null = null;
  private gtao: GTAOPass | null = null;
  private grade: ShaderPass | null = null;
  settings: GraphicsSettings;
  private lastFrame = 0;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, private hooks: GraphicsHooks, settings: GraphicsSettings) {
    this.settings = { ...settings };
  }

  apply(s: GraphicsSettings) {
    const prev = this.settings;
    this.settings = { ...s };
    const r = this.renderer;
    r.setPixelRatio(this.pixelRatio());
    const sizes = [0, 1024, 2048, 4096];
    const shadowsWereOn = r.shadowMap.enabled;
    r.shadowMap.enabled = s.shadows > 0;
    this.hooks.setShadows(sizes[s.shadows]);
    if (shadowsWereOn !== r.shadowMap.enabled) {
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(m)) m.forEach((x) => (x.needsUpdate = true));
        else if (m) m.needsUpdate = true;
      });
    }
    this.hooks.setDrawDistance(s.drawDistance);
    this.hooks.setDensity(s.traffic, s.crowd);
    const chainChanged = !this.composer !== !Graphics.needsComposer(s) || prev.bloom !== s.bloom || prev.ambientOcclusion !== s.ambientOcclusion || prev.antialias !== s.antialias || prev.colorGrade !== s.colorGrade;
    if (chainChanged || (!this.composer && Graphics.needsComposer(s))) this.buildChain();
    this.resize();
  }

  static needsComposer(s: GraphicsSettings) {
    return s.bloom || s.ambientOcclusion || s.colorGrade || s.antialias === 'fxaa' || s.antialias === 'smaa';
  }

  private buildChain() {
    this.composer?.dispose();
    this.composer = null;
    this.bloom = this.fxaa = this.gtao = null;
    this.grade = null;
    const s = this.settings;
    if (!Graphics.needsComposer(s)) return;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: s.antialias === 'msaa' ? 4 : 0 });
    const c = new EffectComposer(this.renderer, rt);
    c.addPass(new RenderPass(this.scene, this.camera));
    if (s.ambientOcclusion) {
      this.gtao = new GTAOPass(this.scene, this.camera, size.x, size.y);
      this.gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1, scale: 1, samples: 12 });
      this.gtao.blendIntensity = 0.85;
      c.addPass(this.gtao);
    }
    if (s.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.32, 0.45, 0.9);
      c.addPass(this.bloom);
    }
    c.addPass(new OutputPass());
    if (s.colorGrade) c.addPass((this.grade = new ShaderPass(GradeShader)));
    if (s.antialias === 'fxaa') {
      this.fxaa = new FXAAPass();
      c.addPass(this.fxaa);
    } else if (s.antialias === 'smaa') {
      c.addPass(new SMAAPass());
    }
    this.composer = c;
  }

  /** Night makes lights bloom more. */
  setNight(night: number) {
    if (this.bloom) {
      this.bloom.strength = 0.25 + night * 0.45;
      this.bloom.threshold = 0.92 - night * 0.22;
    }
  }

  /**
   * Retina screens and tablets report 2-3x density: rendering every one of those pixels through
   * MSAA, bloom and the grade is the single biggest cost on an iPad or a high-DPI laptop. The
   * preset's resolution scales the density, then a pixel budget caps the total per frame.
   */
  private pixelRatio() {
    const s = this.settings;
    const want = Math.min(window.devicePixelRatio || 1, 2) * s.resolution;
    const budget = (PIXEL_BUDGET[s.preset] ?? PIXEL_BUDGET.high) * 1e6;
    const area = Math.max(1, window.innerWidth * window.innerHeight);
    return Math.max(0.5, Math.min(want, Math.sqrt(budget / area)));
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.setSize(w, h, false);
    if (this.composer) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(w, h);
    }
  }

  /** True when this frame should be skipped to honour the FPS cap. */
  throttle(now: number) {
    const cap = this.settings.fpsCap;
    if (!cap) return false;
    const min = 1000 / cap - 1.5;
    if (now - this.lastFrame < min) return true;
    this.lastFrame = now;
    return false;
  }

  render() {
    if (this.grade) this.grade.uniforms.uTime.value = performance.now() / 1000;
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }
}
