import type { SgDebugApi } from '../types/sg';

const MAX_LIGHTS = 18_000;
const LIGHT_STRIDE = 7; // [localX, localZ, radius, r, g, b, intensity]

const GLOW_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aScale;
  uniform float uNight;
  uniform float uFogD;
  uniform float uResY;
  uniform float uRain;
  varying vec4 vColor;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    float dist = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;

    float nightFactor = smoothstep(0.22, 0.72, uNight);
    if (nightFactor < 0.004 || dist < 12.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vColor = vec4(0.0);
      return;
    }

    // Softly ramp in beyond 35 m so distant avenues and expressways glow warmly from the air
    float nearIn = smoothstep(28.0, 105.0, dist);
    float fogFade = exp(-dist * max(uFogD, 0.0001) * 0.45);
    float projSize = (aScale * 3.8) * uResY / max(dist, 1.0) * projectionMatrix[1][1] * 0.5;
    float pxSize = clamp(projSize, 2.2 * uResY / 720.0, 52.0 * uResY / 720.0);
    gl_PointSize = pxSize;

    // Energy conservation when point hits minimum screen size so distant avenues sparkle naturally
    float energy = min(1.0, (projSize * projSize) / max(pxSize * pxSize, 1.0) * 2.6);
    float wetBoost = 1.0 + uRain * 0.35;
    float alpha = nightFactor * nearIn * fogFade * energy * 0.85 * wetBoost;

    // Warm Singapore sodium/LED street-lamp amber blended with each tile light's authored color
    vec3 warmCol = mix(vec3(1.0, 0.72, 0.40), aColor, 0.45) * 1.45;
    vColor = vec4(warmCol, alpha);
  }
`;

const GLOW_FRAGMENT_SHADER = /* glsl */ `
  varying vec4 vColor;

  void main() {
    if (vColor.a < 0.003) discard;
    float r = length(gl_PointCoord - 0.5) * 2.0;
    if (r > 1.0) discard;
    float halo = exp(-r * r * 5.2) * smoothstep(1.0, 0.65, r);
    float a = vColor.a * halo;
    gl_FragColor = vec4(vColor.rgb * a, a);
  }
`;

export interface NightGlowController {
  count: () => number;
  update: (rainAmount: number) => void;
  dispose: () => void;
}

/**
 * Renders warm amber street-lamp halos across all loaded Singapore tiles in ONE single
 * additive THREE.Points draw call, driven directly by each tile's authored `tile.block.lights`.
 */
export async function createNightGlowLayer(sg: SgDebugApi): Promise<NightGlowController> {
  const T = await sg.three();
  const scene = sg.game.scene;

  const positions = new Float32Array(MAX_LIGHTS * 3);
  const colors = new Float32Array(MAX_LIGHTS * 3);
  const scales = new Float32Array(MAX_LIGHTS);

  const geo = new T.BufferGeometry();
  const posAttr = new T.BufferAttribute(positions, 3);
  const colAttr = new T.BufferAttribute(colors, 3);
  const scaleAttr = new T.BufferAttribute(scales, 1);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aColor', colAttr);
  geo.setAttribute('aScale', scaleAttr);
  geo.setDrawRange(0, 0);

  const uniforms = {
    uNight: { value: sg.game.env.night ?? 0 },
    uFogD: { value: 0.00015 },
    uResY: { value: window.innerHeight || 720 },
    uRain: { value: 0 },
  };

  const mat = new T.ShaderMaterial({
    vertexShader: GLOW_VERTEX_SHADER,
    fragmentShader: GLOW_FRAGMENT_SHADER,
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    fog: false,
    toneMapped: false,
  });

  const points = new T.Points(geo, mat);
  points.name = 'sg-night-street-glow';
  points.frustumCulled = false;
  points.matrixAutoUpdate = false;
  points.renderOrder = 18;
  scene.add(points);

  let lastTileSignature = '';
  let activeCount = 0;
  let lastScanAt = 0;

  const rebuildFromLoadedTiles = () => {
    const region = sg.game.region;
    if (!region?.tiles) return;

    // Build a fast signature of loaded tiles that carry light buffers
    const keys: string[] = [];
    for (const tile of region.tiles.values()) {
      if (tile.state === 2 && tile.block?.lights && tile.block.lights.length >= LIGHT_STRIDE) {
        keys.push(tile.key);
      }
    }
    const sig = keys.join('|');
    if (sig === lastTileSignature) return;
    lastTileSignature = sig;

    let count = 0;
    for (const tile of region.tiles.values()) {
      if (tile.state !== 2 || !tile.block?.lights) continue;
      const arr = tile.block.lights;
      const baseX = tile.i * 512;
      const baseZ = tile.j * 512;

      for (let k = 0; k + LIGHT_STRIDE <= arr.length && count < MAX_LIGHTS; k += LIGHT_STRIDE) {
        const wx = baseX + arr[k];
        const wz = baseZ + arr[k + 1];
        const rad = arr[k + 2];
        const r = arr[k + 3];
        const g = arr[k + 4];
        const b = arr[k + 5];
        const intensity = arr[k + 6];

        if (intensity <= 0.02) continue;

        const wy = Math.max(0, region.height(wx, wz)) + (rad > 55 ? 16 : 8.5);
        const i3 = count * 3;
        positions[i3] = wx;
        positions[i3 + 1] = wy;
        positions[i3 + 2] = wz;

        colors[i3] = Math.min(1.5, Math.max(0.2, r));
        colors[i3 + 1] = Math.min(1.5, Math.max(0.15, g));
        colors[i3 + 2] = Math.min(1.5, Math.max(0.1, b));

        // Scale subtly with authored light radius & intensity
        scales[count] = Math.min(2.4, Math.max(0.75, (rad / 24) * (0.65 + intensity * 0.5)));
        count++;
      }
    }

    activeCount = count;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    scaleAttr.needsUpdate = true;
    geo.setDrawRange(0, activeCount);
  };

  return {
    count: () => activeCount,
    update(rainAmount: number) {
      const env = sg.game.env;
      const fog = sg.game.scene.fog as { density?: number } | null;
      uniforms.uNight.value = env?.night ?? 0;
      uniforms.uFogD.value = fog?.density ?? 0.00015;
      uniforms.uResY.value = sg.game.canvas.clientHeight || window.innerHeight || 720;
      uniforms.uRain.value = rainAmount;
      points.visible = (env?.night ?? 0) > 0.2;

      const now = performance.now();
      if (now - lastScanAt > 900 || activeCount === 0) {
        lastScanAt = now;
        rebuildFromLoadedTiles();
      }
    },
    dispose() {
      scene.remove(points);
      geo.dispose();
      mat.dispose();
    },
  };
}
