import type * as THREE from 'three';
import type { SgDebugApi } from '../types/sg';

const DROP_COUNT = 2600;
const BOX_XZ = 110;
const BOX_Y = 70;

const RAIN_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aOffset;
  attribute vec2 aSeed;
  uniform float uTime;
  uniform vec3 uOrigin;
  uniform vec3 uWind;
  varying vec2 vUv;
  varying float vAlpha;

  void main() {
    vUv = uv;

    // Wrap each streak continuously inside a camera-centered volume so rain is infinite
    // whether walking at street level or flying at 500 m
    float speed = 28.0 + aSeed.x * 14.0;
    vec3 p = aOffset;
    p.y -= uTime * speed;
    p.x += uTime * uWind.x * (0.85 + aSeed.y * 0.3);
    p.z += uTime * uWind.z * (0.85 + aSeed.y * 0.3);

    vec3 rel = mod(p - uOrigin + vec3(${BOX_XZ * 0.5}, ${BOX_Y * 0.5}, ${BOX_XZ * 0.5}),
                   vec3(${BOX_XZ}.0, ${BOX_Y}.0, ${BOX_XZ}.0))
             - vec3(${BOX_XZ * 0.5}, ${BOX_Y * 0.5}, ${BOX_XZ * 0.5});
    vec3 worldCenter = uOrigin + rel;

    // Billboard horizontally around the streak's velocity axis so streaks stay crisp from any view angle
    vec3 streakDir = normalize(vec3(uWind.x, -speed, uWind.z));
    vec3 toCam = normalize(cameraPosition - worldCenter);
    vec3 side = normalize(cross(toCam, streakDir));

    float width = 0.028 + aSeed.x * 0.018;
    float len = 1.45 + aSeed.y * 1.15;
    vec3 worldPos = worldCenter + side * (position.x * width) + streakDir * (position.y * len);

    float dist = length(rel);
    float nearFade = smoothstep(2.5, 8.5, dist);
    float farFade = 1.0 - smoothstep(${BOX_XZ * 0.32}, ${BOX_XZ * 0.49}, dist);
    float vertFade = 1.0 - smoothstep(${BOX_Y * 0.35}, ${BOX_Y * 0.49}, abs(rel.y));
    vAlpha = nearFade * farFade * vertFade;

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const RAIN_FRAGMENT_SHADER = /* glsl */ `
  uniform float uIntensity;
  uniform float uNight;
  varying vec2 vUv;
  varying float vAlpha;

  void main() {
    if (uIntensity < 0.01 || vAlpha < 0.01) discard;
    // Soft tapered rain streak
    float xFade = 1.0 - abs(vUv.x * 2.0 - 1.0);
    float yFade = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.65, 1.0, vUv.y));
    float alpha = xFade * yFade * vAlpha * uIntensity * mix(0.46, 0.34, uNight);
    vec3 col = mix(vec3(0.84, 0.90, 0.96), vec3(0.58, 0.66, 0.78), uNight);
    gl_FragColor = vec4(col, alpha);
  }
`;

export interface RainController {
  isActive: () => boolean;
  update: (dt: number, intensity: number, camPos: THREE.Vector3, night: number) => void;
  dispose: () => void;
}

/**
 * Single-draw-call camera-local 3D tropical rain volume.
 * Zero per-frame geometry uploads; all wrapping and wind slant happen in the vertex shader.
 */
export async function createRainSystem(sg: SgDebugApi): Promise<RainController> {
  const T = await sg.three();
  const scene = sg.game.scene;

  // Deterministic pseudo-random generator for stable rain distribution
  let s = 133742;
  const rand = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const baseQuad = new T.PlaneGeometry(1, 1);
  const geo = new T.InstancedBufferGeometry();
  geo.index = baseQuad.index;
  geo.attributes.position = baseQuad.attributes.position;
  geo.attributes.uv = baseQuad.attributes.uv;
  geo.instanceCount = DROP_COUNT;

  const offsets = new Float32Array(DROP_COUNT * 3);
  const seeds = new Float32Array(DROP_COUNT * 2);
  for (let i = 0; i < DROP_COUNT; i++) {
    offsets[i * 3] = (rand() - 0.5) * BOX_XZ;
    offsets[i * 3 + 1] = (rand() - 0.5) * BOX_Y;
    offsets[i * 3 + 2] = (rand() - 0.5) * BOX_XZ;
    seeds[i * 2] = rand();
    seeds[i * 2 + 1] = rand();
  }
  geo.setAttribute('aOffset', new T.InstancedBufferAttribute(offsets, 3));
  geo.setAttribute('aSeed', new T.InstancedBufferAttribute(seeds, 2));

  const uniforms = {
    uTime: { value: 0 },
    uOrigin: { value: new T.Vector3() },
    uWind: { value: new T.Vector3(3.6, 0, 1.8) },
    uIntensity: { value: 0 },
    uNight: { value: 0 },
  };

  const mat = new T.ShaderMaterial({
    vertexShader: RAIN_VERTEX_SHADER,
    fragmentShader: RAIN_FRAGMENT_SHADER,
    uniforms,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    fog: false,
    toneMapped: false,
  });

  const mesh = new T.Mesh(geo, mat);
  mesh.name = 'sg-tropical-rain';
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 25;
  mesh.visible = false;
  scene.add(mesh);

  let elapsed = 0;

  return {
    isActive: () => mesh.visible && uniforms.uIntensity.value > 0.02,
    update(dt: number, intensity: number, camPos: THREE.Vector3, night: number) {
      uniforms.uIntensity.value = intensity;
      uniforms.uNight.value = night;
      mesh.visible = intensity > 0.01;
      if (!mesh.visible) return;
      elapsed += dt;
      uniforms.uTime.value = elapsed;
      uniforms.uOrigin.value.copy(camPos);
    },
    dispose() {
      scene.remove(mesh);
      baseQuad.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}
