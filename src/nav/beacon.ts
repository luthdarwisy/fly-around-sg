import type * as THREE from 'three';
import type { SgDebugApi } from '../types/sg';
import type { NavStore, Waypoint } from './state';

const BEAM_HEIGHT = 2600;
const ARRIVAL_RADIUS_M = 40;

const BEAM_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const BEAM_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uColor;
  uniform float uCore;
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vViewDir;

  void main() {
    // Soft cylinder edge falloff so the light shaft reads as volumetric glow
    float edge = pow(abs(dot(normalize(vWorldNormal), normalize(vViewDir))), uCore > 0.5 ? 0.9 : 1.6);
    // Fade smoothly near the very bottom and high up in the stratosphere
    float vFade = smoothstep(0.0, 0.025, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
    // Animated upward-flowing energy bands
    float band1 = 0.72 + 0.28 * sin(vUv.y * 55.0 - uTime * 3.4);
    float band2 = 0.85 + 0.15 * sin(vUv.y * 130.0 - uTime * 6.2);
    float alpha = edge * vFade * band1 * band2 * uOpacity;
    vec3 col = mix(uColor, vec3(1.0, 0.99, 0.95), uCore * 0.65 * edge);
    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

const RING_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RING_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uColor;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    // Outer crisp ring + expanding pulse wave
    float outer = smoothstep(0.76, 0.86, r) * (1.0 - smoothstep(0.92, 1.0, r));
    float pulseR = fract(uTime * 0.45);
    float pulse = (1.0 - smoothstep(0.0, 0.14, abs(r - pulseR))) * (1.0 - pulseR);
    float center = exp(-r * r * 14.0) * 0.6;
    float a = (outer * 0.9 + pulse * 0.85 + center) * uOpacity;
    gl_FragColor = vec4(uColor * (1.15 * a), a);
  }
`;

export interface WaypointBeaconController {
  isVisible: () => boolean;
  update: (dt: number, camPos: THREE.Vector3) => void;
  dispose: () => void;
}

/**
 * Creates a sky-high additive glowing waypoint beacon inside the live Three.js scene
 * using window.__sg.three() so it shares the engine's exact Three.js instance.
 */
export async function createWaypointBeacon(
  sg: SgDebugApi,
  store: NavStore
): Promise<WaypointBeaconController> {
  const T = await sg.three();
  const scene = sg.game.scene;

  const group = new T.Group();
  group.name = 'sg-waypoint-beacon';
  group.visible = false;
  group.frustumCulled = false;

  const cyan = new T.Color(0x38e8ff);
  const gold = new T.Color(0xffcf5c);

  const coreUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0.92 },
    uColor: { value: cyan },
    uCore: { value: 1.0 },
  };
  const haloUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0.42 },
    uColor: { value: cyan },
    uCore: { value: 0.0 },
  };
  const ringUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0.9 },
    uColor: { value: gold },
  };

  const coreGeo = new T.CylinderGeometry(1.1, 1.4, BEAM_HEIGHT, 16, 1, true);
  coreGeo.translate(0, BEAM_HEIGHT / 2, 0);
  const coreMat = new T.ShaderMaterial({
    vertexShader: BEAM_VERTEX_SHADER,
    fragmentShader: BEAM_FRAGMENT_SHADER,
    uniforms: coreUniforms,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    fog: false,
    toneMapped: false,
  });
  const coreMesh = new T.Mesh(coreGeo, coreMat);
  coreMesh.frustumCulled = false;
  coreMesh.renderOrder = 22;

  const haloGeo = new T.CylinderGeometry(4.2, 5.2, BEAM_HEIGHT, 16, 1, true);
  haloGeo.translate(0, BEAM_HEIGHT / 2, 0);
  const haloMat = new T.ShaderMaterial({
    vertexShader: BEAM_VERTEX_SHADER,
    fragmentShader: BEAM_FRAGMENT_SHADER,
    uniforms: haloUniforms,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    fog: false,
    toneMapped: false,
  });
  const haloMesh = new T.Mesh(haloGeo, haloMat);
  haloMesh.frustumCulled = false;
  haloMesh.renderOrder = 21;

  const ringGeo = new T.PlaneGeometry(36, 36);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new T.ShaderMaterial({
    vertexShader: RING_VERTEX_SHADER,
    fragmentShader: RING_FRAGMENT_SHADER,
    uniforms: ringUniforms,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    fog: false,
    toneMapped: false,
  });
  const ringMesh = new T.Mesh(ringGeo, ringMat);
  ringMesh.position.y = 0.85;
  ringMesh.frustumCulled = false;
  ringMesh.renderOrder = 23;

  group.add(haloMesh, coreMesh, ringMesh);
  scene.add(group);

  let activeWp: Waypoint | null = null;
  let elapsed = 0;

  const applyWaypoint = (wp: Waypoint | null) => {
    activeWp = wp;
    if (!wp) {
      group.visible = false;
      return;
    }
    const groundY = Math.max(0, sg.game.region.height(wp.x, wp.z));
    group.position.set(wp.x, groundY, wp.z);
    group.visible = true;
  };

  const unsub = store.subscribe((snap) => {
    if (
      snap.waypoint?.x !== activeWp?.x ||
      snap.waypoint?.z !== activeWp?.z ||
      snap.waypoint?.name !== activeWp?.name
    ) {
      applyWaypoint(snap.waypoint);
    }
  });

  return {
    isVisible: () => group.visible,
    update(dt: number, camPos: THREE.Vector3) {
      if (!activeWp || !group.visible) return;
      elapsed += dt;
      coreUniforms.uTime.value = elapsed;
      haloUniforms.uTime.value = elapsed;
      ringUniforms.uTime.value = elapsed;

      // Refresh ground elevation as destination tiles stream in
      const groundY = Math.max(0, sg.game.region.height(activeWp.x, activeWp.z));
      group.position.y = groundY;

      // Scale beam thickness smoothly with distance so it stays visible from 30km away
      // yet sleek up close
      const horizDist = Math.hypot(camPos.x - activeWp.x, camPos.z - activeWp.z);
      const distScale = Math.min(18, Math.max(1, horizDist / 320));
      coreMesh.scale.set(distScale, 1, distScale);
      haloMesh.scale.set(distScale * 1.15, 1, distScale * 1.15);

      // Gentle near-fade so walking right up to the target isn't blinding
      const nearFade = Math.min(1, Math.max(0.22, (horizDist - 10) / 45));
      coreUniforms.uOpacity.value = 0.92 * nearFade;
      haloUniforms.uOpacity.value = 0.42 * nearFade;
      ringUniforms.uOpacity.value = 0.92;

      // Auto-arrival when walking or flying directly into the waypoint
      if (horizDist < ARRIVAL_RADIUS_M && Math.abs(camPos.y - groundY) < 180) {
        const arrivedName = activeWp.name;
        store.clearWaypoint(`Arrived at ${arrivedName}`);
      }
    },
    dispose() {
      unsub();
      scene.remove(group);
      coreGeo.dispose();
      coreMat.dispose();
      haloGeo.dispose();
      haloMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
    },
  };
}
