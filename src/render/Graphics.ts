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
}

export const GRAPHICS_PRESETS: Record<Exclude<GraphicsPreset, 'custom'>, Omit<GraphicsSettings, 'preset' | 'fpsCap' | 'showFps'>> = {
  low: { resolution: 0.6, shadows: 0, drawDistance: 500, antialias: 'off', bloom: false, ambientOcclusion: false, reflections: 0, colorGrade: false, traffic: 0.5, crowd: 0.5 },
  medium: { resolution: 0.8, shadows: 1, drawDistance: 800, antialias: 'fxaa', bloom: false, ambientOcclusion: false, reflections: 1, colorGrade: true, traffic: 0.8, crowd: 0.8 },
  high: { resolution: 1, shadows: 2, drawDistance: 1200, antialias: 'msaa', bloom: true, ambientOcclusion: false, reflections: 2, colorGrade: true, traffic: 1, crowd: 1 },
  ultra: { resolution: 1, shadows: 3, drawDistance: 1800, antialias: 'msaa', bloom: true, ambientOcclusion: true, reflections: 2, colorGrade: true, traffic: 1.3, crowd: 1.3 },
};

export function presetSettings(p: Exclude<GraphicsPreset, 'custom'>, keep?: Partial<GraphicsSettings>): GraphicsSettings {
  return { preset: p, fpsCap: keep?.fpsCap ?? 0, showFps: keep?.showFps ?? false, ...GRAPHICS_PRESETS[p] };
}

/** A sensible preset for the device: phones and low-memory machines start lower. */
export function detectPreset(): Exclude<GraphicsPreset, 'custom'> {
  const touch = matchMedia('(pointer: coarse)').matches;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  if (touch) return mem >= 6 ? 'medium' : 'low';
  return mem >= 8 ? 'high' : 'medium';
}

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, vignette: { value: 0.32 }, saturation: { value: 1.08 }, contrast: { value: 1.06 }, warmth: { value: 0.02 } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float vignette, saturation, contrast, warmth; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, saturation);
      c.rgb = (c.rgb - 0.5) * contrast + 0.5;
      c.rgb += vec3(warmth, warmth * 0.4, -warmth);
      vec2 d = vUv - 0.5;
      c.rgb *= 1.0 - vignette * smoothstep(0.25, 0.85, dot(d, d) * 2.2);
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
  settings: GraphicsSettings;
  private lastFrame = 0;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, private hooks: GraphicsHooks, settings: GraphicsSettings) {
    this.settings = { ...settings };
  }

  apply(s: GraphicsSettings) {
    const prev = this.settings;
    this.settings = { ...s };
    const r = this.renderer;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * s.resolution);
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
    if (s.colorGrade) c.addPass(new ShaderPass(GradeShader));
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

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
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
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }
}
