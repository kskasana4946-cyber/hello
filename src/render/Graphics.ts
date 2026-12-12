import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { FinishPass } from './FinishPass';

// Every material's colour is clamped before it is written: a sun glint on glass or clear coat can
// exceed what a half-float target holds (65504), and one infinite pixel turns into NaN in the
// reflection probe's prefilter or the bloom blur and spreads over the whole picture. NaN (x != x)
// is written as black. HDR headroom up to 16384 is far beyond anything tone mapping keeps.
THREE.ShaderChunk.opaque_fragment = THREE.ShaderChunk.opaque_fragment.replace(
  'gl_FragColor = vec4( outgoingLight, diffuseColor.a );',
  'outgoingLight = any( notEqual( outgoingLight, outgoingLight ) ) ? vec3( 0.0 ) : clamp( outgoingLight, 0.0, 16384.0 );\ngl_FragColor = vec4( outgoingLight, diffuseColor.a );',
);

// Parallax-corrected reflections. The live probe is a cube shot from one point over the player's
// head, and a plain cube lookup treats everything in it as infinitely far away: a wet road ten
// metres ahead would mirror the lamp post as if it stood next to the camera, and the image slides
// across the road as you move. As in the box-projected probes of console racers, each reflection
// ray is instead traced to a box around the probe (the street's walls, its floor, a ceiling) and
// the cube is read toward where it lands, so nearby buildings and lamps reflect where they really
// are. Far from the probe the correction fades out and the plain lookup takes over.
// [0..2] probe position, [3..5] box min, [6..8] box max; box max.x <= min.x turns it off.
export const probeBox = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 0]);
for (const lib of [THREE.ShaderLib.standard, THREE.ShaderLib.physical]) {
  // A typed array is shared, not copied, by the uniform cloning every material does.
  lib.uniforms.uProbeBox = { value: probeBox };
}
THREE.ShaderChunk.envmap_physical_pars_fragment = THREE.ShaderChunk.envmap_physical_pars_fragment
  .replace('#ifdef USE_ENVMAP', `#ifdef USE_ENVMAP
	uniform vec3 uProbeBox[ 3 ];
	vec3 probeParallax( vec3 dir ) {
		vec3 bmin = uProbeBox[ 1 ], bmax = uProbeBox[ 2 ];
		if ( bmax.x <= bmin.x ) return dir;
		vec3 wp = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
		vec3 c = uProbeBox[ 0 ];
		vec3 hb = ( bmax - bmin ) * 0.5;
		vec3 q = abs( wp - ( bmin + bmax ) * 0.5 ) / hb;
		float k = 1.0 - smoothstep( 0.7, 1.0, max( q.x, max( q.y, q.z ) ) );
		if ( k <= 0.0 ) return dir;
		vec3 d = dir + vec3( equal( dir, vec3( 0.0 ) ) ) * 1e-4;
		vec3 tf = max( ( bmax - wp ) / d, ( bmin - wp ) / d );
		float t = min( min( tf.x, tf.y ), tf.z );
		vec3 hit = wp + d * max( t, 0.0 );
		return normalize( mix( dir, normalize( hit - c + dir * 1e-3 ), k ) );
	}`)
  .replace(
    'vec4 envMapColor = textureLod( envMap, envMapRotation * reflectVec, roughnessToMip( roughness ) );',
    'reflectVec = probeParallax( reflectVec );\n\t\t\tvec4 envMapColor = textureLod( envMap, envMapRotation * reflectVec, roughnessToMip( roughness ) );',
  );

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
  /**
   * Small city clutter (AC units, tanks, bushes, poles...) is drawn while it covers at least this
   * many pixels. Unset: by preset (High draws it down to about three pixels).
   */
  detailPx?: number;
}

const DETAIL_PX: Record<GraphicsPreset, number> = { low: 18, medium: 7, high: 3, ultra: 2, custom: 4 };
/** The smallest on-screen size (pixels) city clutter is still drawn at, for these settings. */
export const clutterPixels = (s: GraphicsSettings) => s.detailPx ?? DETAIL_PX[s.preset] ?? 3;
const coarser = (g: GraphicsSettings, px: number) => { g.detailPx = Math.max(clutterPixels(g), px); };

export const GRAPHICS_PRESETS: Record<Exclude<GraphicsPreset, 'custom'>, Omit<GraphicsSettings, 'preset' | 'fpsCap' | 'showFps' | 'adaptive'>> = {
  low: { resolution: 0.6, shadows: 0, drawDistance: 500, antialias: 'off', bloom: false, ambientOcclusion: false, reflections: 0, colorGrade: false, traffic: 0.5, crowd: 0.5 },
  medium: { resolution: 0.8, shadows: 1, drawDistance: 800, antialias: 'fxaa', bloom: false, ambientOcclusion: false, reflections: 1, colorGrade: true, traffic: 0.8, crowd: 0.8 },
  high: { resolution: 1, shadows: 2, drawDistance: 1200, antialias: 'msaa', bloom: true, ambientOcclusion: false, reflections: 2, colorGrade: true, traffic: 1, crowd: 1 },
  ultra: { resolution: 1, shadows: 3, drawDistance: 1800, antialias: 'msaa', bloom: true, ambientOcclusion: true, reflections: 2, colorGrade: true, traffic: 1.3, crowd: 1.3 },
};

/** Most pixels (in millions) each preset renders per frame, whatever the screen's density. */
// High and Ultra render a 1440p / 4K screen at its own resolution; the adaptive governor (not a
// fixed cap) is what lowers it on a machine that can't keep 30 fps there.
const PIXEL_BUDGET: Record<GraphicsPreset, number> = { low: 1.0, medium: 1.6, high: 3.7, ultra: 8.3, custom: 3.7 };

export function presetSettings(p: Exclude<GraphicsPreset, 'custom'>, keep?: Partial<GraphicsSettings>): GraphicsSettings {
  return { preset: p, fpsCap: keep?.fpsCap ?? 0, showFps: keep?.showFps ?? false, adaptive: keep?.adaptive ?? true, ...GRAPHICS_PRESETS[p] };
}

/**
 * The adaptive-quality ladder: each level gives up a little more, cheapest-to-notice first.
 * Levels are cumulative.
 *
 * Every step only changes things that need no shader recompile: render resolution, shadow-map
 * size, how far small clutter and the city are drawn, and how many people and cars there are.
 * Switching shadows, reflections, bloom, the grade or anti-aliasing on or off forces every
 * material in the city to recompile, which freezes the game for a second or more mid-play. The
 * old ladder did exactly that whenever the frame rate dipped, which is what showed up as random
 * lag spikes, and it left the picture flat and grainy. Those stay as the player set them.
 */
const LADDER: ((g: GraphicsSettings) => void)[] = [
  (g) => { g.resolution *= 0.9; coarser(g, 4); },
  (g) => { g.resolution *= 0.9; coarser(g, 8); g.shadows = Math.min(g.shadows, 2) as GraphicsSettings['shadows']; },
  (g) => { g.resolution *= 0.9; g.drawDistance = Math.min(g.drawDistance, 900); coarser(g, 12); },
  (g) => { g.resolution *= 0.9; g.crowd *= 0.8; g.traffic *= 0.8; g.shadows = Math.min(g.shadows, 1) as GraphicsSettings['shadows']; },
  (g) => { g.resolution *= 0.9; g.drawDistance = Math.min(g.drawDistance, 700); coarser(g, 18); },
  (g) => { g.resolution *= 0.9; g.crowd *= 0.75; g.traffic *= 0.75; },
  (g) => { g.resolution *= 0.9; g.drawDistance = Math.min(g.drawDistance, 550); coarser(g, 24); },
  // Last resort for very weak devices: a softer picture and quieter streets, but playable.
  (g) => { g.resolution *= 0.88; g.crowd *= 0.7; g.traffic *= 0.7; g.drawDistance = Math.min(g.drawDistance, 420); },
];
export const MAX_QUALITY_DROP = LADDER.length;

/** The player's settings with the first `level` steps of the ladder applied. */
export function degraded(base: GraphicsSettings, level: number): GraphicsSettings {
  const g = { ...base };
  for (let i = 0; i < Math.min(level, LADDER.length); i++) LADDER[i](g);
  g.resolution = Math.max(0.5, g.resolution);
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
  // Start as high as the device might hold: the adaptive governor (see degraded()) gives effects
  // back one step at a time the moment the frame rate dips, so nobody is stuck with a slideshow.
  if (touch) return mem >= 8 ? 'high' : mem >= 4 ? 'medium' : 'low';
  return mem >= 8 ? 'ultra' : 'high';
}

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
  private finish: FinishPass | null = null;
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
    // The composer frees only its own two buffers: AO's normal, noise and denoise targets, bloom's
    // mip chain and every pass's materials have to be let go here, or each rebuild (settings
    // changes, a restored WebGL context) leaks another set of them. GTAO is named explicitly so
    // it is freed even when it never made it into the pass list; the set frees each pass once.
    const passes = new Set<{ dispose(): void }>(this.composer?.passes ?? []);
    for (const p of [this.gtao, this.bloom, this.fxaa, this.finish]) if (p) passes.add(p);
    for (const p of passes) p.dispose();
    this.composer?.dispose();
    this.composer = null;
    this.bloom = this.fxaa = this.gtao = null;
    this.finish = null;
    const s = this.settings;
    if (!Graphics.needsComposer(s)) return;
    // A minimised window or a hidden iframe reports a 0 x 0 canvas: a zero-sized render target is
    // an incomplete framebuffer (and AO divides by its size), so never go below one pixel.
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    size.set(Math.max(1, size.x), Math.max(1, size.y));
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: s.antialias === 'msaa' ? 4 : 0 });
    const c = new EffectComposer(this.renderer, rt);
    // Only the scene itself needs MSAA. The scene renders into the composer's second buffer; the
    // first only ever receives full-screen passes (AO), where 4 samples per pixel are pure cost.
    c.renderTarget1.samples = 0;
    c.addPass(new RenderPass(this.scene, this.camera));
    if (s.ambientOcclusion) {
      this.gtao = new GTAOPass(this.scene, this.camera, size.x, size.y);
      this.gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1, scale: 1, samples: 12 });
      this.gtao.blendIntensity = 0.85;
      c.addPass(this.gtao);
    }
    if (s.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(Math.max(1, size.x / 2), Math.max(1, size.y / 2)), 0.32, 0.45, 0.9);
      c.addPass(this.bloom);
    }
    // Tone mapping, sRGB output and the colour grade in a single pass (see FinishPass).
    c.addPass((this.finish = new FinishPass(s.colorGrade)));
    if (s.antialias === 'fxaa') {
      this.fxaa = new FXAAPass();
      c.addPass(this.fxaa);
    } else if (s.antialias === 'smaa') {
      c.addPass(new SMAAPass());
    }
    this.composer = c;
  }

  /**
   * Night makes lights bloom more. Indoors the walls are lit brighter than the bloom threshold,
   * so a lamp-only threshold keeps the whole room from glowing like a fogged lens.
   */
  setNight(night: number, indoor = false) {
    if (!this.bloom) return;
    if (indoor) {
      this.bloom.strength = 0.12;
      this.bloom.threshold = 1.6;
      return;
    }
    // Lamps and lit signs should glow, not flare into white blobs.
    this.bloom.strength = 0.25 + night * 0.25;
    this.bloom.threshold = 0.92 - night * 0.12;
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
    // Never 0 x 0 (a minimised window, a collapsed iframe): see buildChain. The floor is in device
    // pixels: at a pixel ratio of 0.5 a 1 px wide window would still make a 0 px drawing buffer.
    const pr = this.pixelRatio();
    const min = Math.ceil(1 / pr);
    const w = Math.max(min, window.innerWidth), h = Math.max(min, window.innerHeight);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    if (this.composer) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(w, h);
    }
  }

  /**
   * After a lost WebGL context is restored. three re-creates its own GPU state lazily, but every
   * render target the post chain holds belongs to the dead context: build the chain afresh.
   */
  restore() {
    this.buildChain();
    this.resize();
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
    if (this.finish) this.finish.uniforms.uTime.value = performance.now() / 1000;
    if (this.composer) {
      // The composer swaps its two buffers after every pass that writes a new image, and the swap
      // carries over into the next frame. Start each frame from the same pair so the scene always
      // lands in the multisampled buffer (only that one has MSAA, see buildChain).
      this.composer.writeBuffer = this.composer.renderTarget1;
      this.composer.readBuffer = this.composer.renderTarget2;
      this.composer.render();
    } else this.renderer.render(this.scene, this.camera);
  }
}
