import type * as THREE from 'three';
import type { SgDebugApi } from '../types/sg';

export interface ParallaxGlassController {
  isPatched: () => boolean;
  setStrength: (strength: number) => void;
  getStrength: () => number;
  dispose: () => void;
}

const PARALLAX_GLSL_HELPERS = /* glsl */ `
uniform float uSgParallax;

float sgH2(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

/*
 * Compact branchless 3D virtual-room raycast behind architectural glass panes.
 */
vec3 sgParallaxInterior(
  vec3 worldPos,
  vec3 worldNormal,
  vec3 camPos,
  float floorH,
  float seedVal,
  float nightAmt,
  vec3 sunColor,
  vec3 hazeColor
) {
  vec3 viewDir = normalize(worldPos - camPos);
  float ndv = max(dot(-viewDir, worldNormal), 0.02);
  vec3 rightAxis = normalize(cross(vec3(0.0, 1.0, 0.0), worldNormal));
  vec3 rd = vec3(dot(viewDir, rightAxis), viewDir.y, max(dot(viewDir, -worldNormal), 0.05));

  float cellW = 4.2;
  float cellH = clamp(floorH, 2.9, 4.6);
  vec2 wallUV = vec2(dot(worldPos, rightAxis) / cellW, worldPos.y / cellH);
  vec2 cellId = floor(wallUV);
  vec2 uvIn = fract(wallUV);

  float rHash = sgH2(cellId + vec2(seedVal * 13.7, seedVal * 29.3));
  float rHash2 = fract(rHash * 19.37 + 0.17);

  vec3 rUnit = vec3(rd.x / cellW, rd.y / cellH, rd.z / 5.6);
  float tx = (step(0.0, rUnit.x) - uvIn.x) / (rUnit.x + (rUnit.x >= 0.0 ? 1e-4 : -1e-4));
  float ty = (step(0.0, rUnit.y) - uvIn.y) / (rUnit.y + (rUnit.y >= 0.0 ? 1e-4 : -1e-4));
  float tz = 1.0 / max(rUnit.z, 1e-4);

  float tHit = min(tz, min(tx, ty));
  vec3 hit = vec3(uvIn, 0.0) + rUnit * tHit;

  vec3 warmTint = mix(vec3(0.86, 0.91, 0.96), vec3(1.0, 0.92, 0.80), step(0.45, rHash));

  // Ceiling troffers, floor desk silhouettes, back wall gradient, side wall depth (branchless)
  float troffer = step(abs(fract(hit.x * 2.0 + 0.25) - 0.5), 0.12) * step(abs(fract(hit.z * 2.5) - 0.5), 0.30);
  vec3 ceilCol = warmTint * (0.28 + 0.95 * troffer) * mix(1.0, 0.58, hit.z);

  vec2 dGrid = abs(fract(hit.xz * vec2(2.0, 2.2) + rHash2) - 0.5);
  float desk = step(0.28, rHash2) * step(dGrid.x, 0.32) * step(dGrid.y, 0.24);
  vec3 floorCol = mix(vec3(0.20, 0.22, 0.25), vec3(0.11, 0.12, 0.14), desk) * mix(0.95, 0.45, hit.z);

  vec3 backCol = warmTint * (0.22 + 0.42 * clamp(hit.y, 0.0, 1.0)) * mix(1.0, 0.52, step(hit.y, 0.28));
  vec3 sideCol = warmTint * (0.24 + 0.22 * clamp(hit.y, 0.0, 1.0)) * mix(0.92, 0.42, hit.z);

  float hitY = step(ty, min(tx, tz));
  float hitZ = step(tz, min(tx, ty)) * (1.0 - hitY);
  vec3 roomCol = mix(sideCol, backCol, hitZ);
  roomCol = mix(roomCol, mix(floorCol, ceilCol, step(0.0, rUnit.y)), hitY);

  // Subtle top Venetian blind band on ~40% of offices
  float blindMask = step(1.0 - step(0.58, rHash) * (0.22 + 0.35 * rHash2), uvIn.y);
  roomCol = mix(roomCol, warmTint * 0.42, blindMask * 0.68);

  float fresnel = pow(1.0 - ndv, 3.8);
  vec3 skySheen = mix(hazeColor, sunColor, 0.35) * (0.22 + 0.38 * fresnel);
  float dayWeight = mix(1.0, 0.24, smoothstep(0.15, 0.75, nightAmt));
  float distFade = 1.0 - smoothstep(240.0, 560.0, length(worldPos - camPos));

  return (roomCol * (1.0 - fresnel * 0.62) * 0.46 + skySheen * 0.24) * dayWeight * distFade * uSgParallax;
}
`;

const PARALLAX_INJECT_FRAG = /* glsl */ `
totalEmissiveRadiance+=fE;
{
  float sgStyleIdx = floor(vA.x + 0.05);
  bool sgIsGlassCurtain = abs(wn.y) < 0.45 && sgStyleIdx < 3.5 && fR < 0.36;
  if (sgIsGlassCurtain && uSgParallax > 0.01) {
    vec3 sgRoom = sgParallaxInterior(wp, wn, cameraPosition, max(vA.y, 3.0), vA.w, uNight, uSunCol, uHaze);
    totalEmissiveRadiance += sgRoom;
  }
}
`;

function findFacadeMaterial(scene: THREE.Scene): THREE.MeshStandardMaterial | null {
  let found: THREE.MeshStandardMaterial | null = null;
  scene.traverse((obj) => {
    if (found) return;
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (m && m.name === 'facade' && m.type === 'MeshStandardMaterial') {
        found = m as THREE.MeshStandardMaterial;
        return;
      }
    }
  });
  return found;
}

/**
 * Patches the engine's shared `facade` MeshStandardMaterial once to inject true 3D
 * ray-cast parallax interior rooms on CBD/Orchard curtain-wall glass towers.
 */
export function createParallaxGlassEnhancer(sg: SgDebugApi): ParallaxGlassController {
  const uniform = { value: 1.0 };
  let patched = false;
  let patchedMat: THREE.MeshStandardMaterial | null = null;
  let originalCompile: ((shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer) => void) | null = null;
  let originalCacheKey: (() => string) | null = null;
  let pollTimer: number | null = null;

  const tryPatch = (): boolean => {
    if (patched) return true;
    const mat = findFacadeMaterial(sg.game.scene);
    if (!mat) return false;

    const prevCompile = mat.onBeforeCompile;
    const prevKey = mat.customProgramCacheKey;

    originalCompile = prevCompile;
    originalCacheKey = prevKey;
    patchedMat = mat;

    mat.onBeforeCompile = (shader, renderer) => {
      prevCompile.call(mat, shader, renderer);
      shader.uniforms.uSgParallax = uniform;

      if (!shader.fragmentShader.includes('uSgParallax')) {
        shader.fragmentShader = shader.fragmentShader
          .replace(
            'uniform float uNight,uTime,uFlats;uniform vec3 uHaze,uSunCol;',
            `uniform float uNight,uTime,uFlats;uniform vec3 uHaze,uSunCol;\n${PARALLAX_GLSL_HELPERS}`
          )
          .replace('totalEmissiveRadiance+=fE;', PARALLAX_INJECT_FRAG);
      }
    };

    mat.customProgramCacheKey = () => `${prevKey.call(mat)}-sgparallax1`;
    mat.needsUpdate = true;
    patched = true;

    return true;
  };

  if (!tryPatch()) {
    let attempts = 0;
    pollTimer = window.setInterval(() => {
      attempts++;
      if (tryPatch() || attempts > 40) {
        if (pollTimer !== null) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
      }
    }, 300);
  }

  return {
    isPatched: () => patched,
    setStrength: (strength: number) => {
      uniform.value = Math.max(0, Math.min(1.4, strength));
    },
    getStrength: () => uniform.value,
    dispose: () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      if (patchedMat && originalCompile && originalCacheKey) {
        patchedMat.onBeforeCompile = originalCompile;
        patchedMat.customProgramCacheKey = originalCacheKey;
        patchedMat.needsUpdate = true;
      }
      patched = false;
      patchedMat = null;
    },
  };
}
