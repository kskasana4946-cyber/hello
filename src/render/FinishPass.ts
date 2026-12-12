import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 * Tone mapping, sRGB output and the colour grade in one full-screen pass.
 *
 * three's OutputPass followed by a grade ShaderPass draws the whole screen twice, and with MSAA
 * the first of the two writes a 4-sample half-float buffer that then has to be resolved: on an
 * integrated GPU at 1440p that round trip alone is a few milliseconds. Here each pixel is tone
 * mapped and graded on the way out. The maths is the same as the two passes in a row (the
 * fringe's offset samples are tone mapped before they are used, as the grade saw them before).
 */
export interface GradeParams {
  vignette: number;
  saturation: number;
  contrast: number;
  warmth: number;
  grain: number;
  fringe: number;
}

export const DEFAULT_GRADE: GradeParams = { vignette: 0.2, saturation: 1.1, contrast: 1.1, warmth: 0.02, grain: 0.012, fringe: 0.0008 };

const vertexShader = /* glsl */ `
  precision highp float;
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  attribute vec3 position;
  attribute vec2 uv;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const fragmentShader = /* glsl */ `
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform float uTime, vignette, saturation, contrast, warmth, grain, fringe;
  #include <tonemapping_pars_fragment>
  #include <colorspace_pars_fragment>
  varying vec2 vUv;

  vec4 toOutput(vec4 c) {
    #ifdef LINEAR_TONE_MAPPING
      c.rgb = LinearToneMapping(c.rgb);
    #elif defined(REINHARD_TONE_MAPPING)
      c.rgb = ReinhardToneMapping(c.rgb);
    #elif defined(CINEON_TONE_MAPPING)
      c.rgb = CineonToneMapping(c.rgb);
    #elif defined(ACES_FILMIC_TONE_MAPPING)
      c.rgb = ACESFilmicToneMapping(c.rgb);
    #elif defined(AGX_TONE_MAPPING)
      c.rgb = AgXToneMapping(c.rgb);
    #elif defined(NEUTRAL_TONE_MAPPING)
      c.rgb = NeutralToneMapping(c.rgb);
    #elif defined(CUSTOM_TONE_MAPPING)
      c.rgb = CustomToneMapping(c.rgb);
    #endif
    #ifdef SRGB_TRANSFER
      c = sRGBTransferOETF(c);
    #endif
    return c;
  }

  #ifdef GRADE
  float h21(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
  #endif

  void main() {
    #ifndef GRADE
      gl_FragColor = toOutput(texture2D(tDiffuse, vUv));
    #else
      // A rich, clean finish: vibrance (dull colours gain more than already vivid ones, so skin
      // and painted signs don't clip), a filmic S-curve with true blacks, warm highlights, cool
      // shadows, a trace of lens fringing toward the corners and very fine grain.
      vec2 d = vUv - 0.5;
      float r2 = dot(d, d);
      // Lateral chromatic aberration, growing toward the corners.
      vec2 off = d * fringe * r2 * 4.0;
      vec4 c = toOutput(texture2D(tDiffuse, vUv));
      c.r = toOutput(texture2D(tDiffuse, vUv + off)).r;
      c.b = toOutput(texture2D(tDiffuse, vUv - off)).b;
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      // Vibrance: muted colours (sky, foliage, painted walls) lift; vivid ones barely move.
      float chroma = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
      c.rgb = mix(vec3(l), c.rgb, saturation + (1.0 - chroma) * 0.12 - chroma * 0.08);
      // S-curve around mid grey, with deep (barely lifted) blacks.
      vec3 x = clamp(c.rgb, 0.0, 1.0);
      vec3 s = x * x * (3.0 - 2.0 * x);
      c.rgb = mix(x, s, contrast - 1.0 + 0.22);
      c.rgb = c.rgb * 0.992 + vec3(0.005, 0.004, 0.003);
      // Split toning: cool shadows, warm highlights.
      float lt = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb += mix(vec3(-0.006, 0.0, 0.012), vec3(warmth, warmth * 0.45, -warmth * 0.8), smoothstep(0.2, 0.8, lt));
      c.rgb *= 1.0 - vignette * smoothstep(0.25, 0.85, r2 * 2.2);
      // Grain, strongest in the mid-tones.
      float g = h21(vUv * 1024.0 + fract(uTime * 7.31) * 97.0) - 0.5;
      c.rgb += g * grain * (1.0 - abs(lt - 0.5) * 1.2);
      gl_FragColor = vec4(clamp(c.rgb, 0.0, 1.0), c.a);
    #endif
  }`;

export class FinishPass extends Pass {
  readonly uniforms: Record<string, THREE.IUniform>;
  private material: THREE.RawShaderMaterial;
  private quad: FullScreenQuad;
  private colorSpace: string | null = null;
  private toneMapping: THREE.ToneMapping | null = null;

  constructor(private grade: boolean, params: GradeParams = DEFAULT_GRADE) {
    super();
    this.uniforms = {
      tDiffuse: { value: null },
      toneMappingExposure: { value: 1 },
      uTime: { value: 0 },
      vignette: { value: params.vignette },
      saturation: { value: params.saturation },
      contrast: { value: params.contrast },
      warmth: { value: params.warmth },
      grain: { value: params.grain },
      fringe: { value: params.fringe },
    };
    this.material = new THREE.RawShaderMaterial({ name: 'FinishShader', uniforms: this.uniforms, vertexShader, fragmentShader });
    this.quad = new FullScreenQuad(this.material);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    this.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
    if (this.colorSpace !== renderer.outputColorSpace || this.toneMapping !== renderer.toneMapping) {
      this.colorSpace = renderer.outputColorSpace;
      this.toneMapping = renderer.toneMapping;
      const defines: Record<string, string> = {};
      if (THREE.ColorManagement.getTransfer(this.colorSpace as THREE.ColorSpace) === THREE.SRGBTransfer) defines.SRGB_TRANSFER = '';
      const tm = this.toneMapping;
      if (tm === THREE.LinearToneMapping) defines.LINEAR_TONE_MAPPING = '';
      else if (tm === THREE.ReinhardToneMapping) defines.REINHARD_TONE_MAPPING = '';
      else if (tm === THREE.CineonToneMapping) defines.CINEON_TONE_MAPPING = '';
      else if (tm === THREE.ACESFilmicToneMapping) defines.ACES_FILMIC_TONE_MAPPING = '';
      else if (tm === THREE.AgXToneMapping) defines.AGX_TONE_MAPPING = '';
      else if (tm === THREE.NeutralToneMapping) defines.NEUTRAL_TONE_MAPPING = '';
      else if (tm === THREE.CustomToneMapping) defines.CUSTOM_TONE_MAPPING = '';
      if (this.grade) defines.GRADE = '';
      this.material.defines = defines;
      this.material.needsUpdate = true;
    }
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (!this.renderToScreen && this.clear) renderer.clear(renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil);
    this.quad.render(renderer);
  }

  dispose() {
    this.material.dispose();
    this.quad.dispose();
  }
}
