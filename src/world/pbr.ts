import * as THREE from 'three';

/**
 * Photoscanned PBR material sets (Poly Haven, CC0): albedo, OpenGL normal map and packed
 * AO / roughness / metalness ("arm"). Loaded once before the city is built, then sampled by the
 * road, footpath, terrain and facade shaders with anti-tiling.
 */

const SETS = {
  asphalt: 'asphalt_02',
  pavers: 'worn_patterned_pavers',
  ground: 'brown_mud_dry',
  plaster: 'painted_plaster_wall',
  damaged: 'damaged_plaster',
  brick: 'large_red_bricks',
  concrete: 'concrete_wall_008',
} as const;

export type PBRName = keyof typeof SETS;

export interface PBRSet {
  map: THREE.Texture;
  normal: THREE.Texture;
  arm: THREE.Texture;
  /** Mean linear albedo, for using the map as a detail layer over another colour. */
  mean: THREE.Vector3;
}

const MEAN: Record<PBRName, [number, number, number]> = {
  asphalt: [0.104, 0.102, 0.09],
  pavers: [0.276, 0.144, 0.034],
  ground: [0.184, 0.11, 0.048],
  plaster: [0.414, 0.373, 0.359],
  damaged: [0.306, 0.235, 0.177],
  brick: [0.413, 0.193, 0.101],
  concrete: [0.272, 0.24, 0.164],
};

export const pbr = {} as Record<PBRName, PBRSet>;

export async function loadPBR(onProgress?: (f: number) => void) {
  const loader = new THREE.TextureLoader();
  // three clamps this to what the GPU supports.
  const aniso = 8;
  const names = Object.keys(SETS) as PBRName[];
  let done = 0;
  const total = names.length * 3;
  const load = (file: string, color: boolean) =>
    loader.loadAsync(`${import.meta.env.BASE_URL}textures/pbr/${file}`).then((t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = aniso;
      onProgress?.(++done / total);
      return t;
    });
  await Promise.all(
    names.map(async (n) => {
      const id = SETS[n];
      const [map, normal, arm] = await Promise.all([load(`${id}_diff.jpg`, true), load(`${id}_nor_gl.jpg`, false), load(`${id}_arm.jpg`, false)]);
      pbr[n] = { map, normal, arm, mean: new THREE.Vector3(...MEAN[n]) };
    }),
  );
}

/** Uniforms for one set under a GLSL prefix (uAsphaltD, uAsphaltN, uAsphaltA, uAsphaltM). */
export function pbrUniforms(shader: { uniforms: Record<string, THREE.IUniform> }, prefix: string, set: PBRSet) {
  shader.uniforms[`${prefix}D`] = { value: set.map };
  shader.uniforms[`${prefix}N`] = { value: set.normal };
  shader.uniforms[`${prefix}A`] = { value: set.arm };
  shader.uniforms[`${prefix}M`] = { value: set.mean };
}

export const pbrDecl = (prefix: string) => `uniform sampler2D ${prefix}D; uniform sampler2D ${prefix}N; uniform sampler2D ${prefix}A; uniform vec3 ${prefix}M;`;

/**
 * Shared GLSL: anti-tiling fetch (two lookups, the second rotated and shifted, blended by a
 * low-frequency noise so no repeat is visible), and a cotangent frame from screen derivatives so
 * normal maps work on any surface with any UV.
 */
export const PBR_GLSL = /* glsl */ `
float pbrHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float pbrNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(pbrHash(i), pbrHash(i + vec2(1.0, 0.0)), f.x), mix(pbrHash(i + vec2(0.0, 1.0)), pbrHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
const mat2 PBR_ROT = mat2(0.8, 0.6, -0.6, 0.8);
struct PbrS { vec3 alb; vec3 nrm; vec3 arm; };
PbrS pbrFetch(sampler2D tD, sampler2D tN, sampler2D tA, vec2 uv) {
  float k = smoothstep(0.3, 0.7, pbrNoise(uv * 0.23 + 3.7));
  vec2 uv2 = PBR_ROT * uv + vec2(0.37, 0.71);
  PbrS s;
  s.alb = mix(texture2D(tD, uv).rgb, texture2D(tD, uv2).rgb, k);
  vec3 n1 = texture2D(tN, uv).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(tN, uv2).xyz * 2.0 - 1.0;
  n2.xy = transpose(PBR_ROT) * n2.xy;
  s.nrm = normalize(mix(n1, n2, k));
  s.arm = mix(texture2D(tA, uv).rgb, texture2D(tA, uv2).rgb, k);
  return s;
}
mat3 pbrTBN(vec3 N, vec3 p, vec2 uv) {
  vec3 dp1 = dFdx(p), dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N), dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-12));
  return mat3(T * invmax, B * invmax, N);
}
/** Normal-map strength that fades once a texel shrinks below a pixel (no shimmer far away). */
float pbrFade(vec2 uv, float texels) { return 1.0 - smoothstep(0.6, 2.5, length(fwidth(uv)) * texels); }
`;

/**
 * Chain a second onBeforeCompile after a material's existing one (and extend its program key).
 */
export function chainShader(m: THREE.Material, key: string, fn: (shader: THREE.WebGLProgramParametersWithUniforms) => void) {
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey ? m.customProgramCacheKey() : '';
  m.onBeforeCompile = (shader, r) => {
    prev.call(m, shader, r);
    fn(shader);
  };
  m.customProgramCacheKey = () => `${prevKey}|${key}`;
}
