import type * as THREE from 'three';
import type { SgDebugApi } from '../types/sg';

export interface LandmarkGroundingAudit {
  packId: string;
  meshes: number;
  floatingCount: number;
  sunkenCount: number;
  center: [number, number];
}

export interface LandmarkPackHandle {
  id: string;
  name: string;
  update: (camPos: THREE.Vector3, dt: number, night: number) => void;
  auditGrounding: () => LandmarkGroundingAudit;
  dispose: () => void;
}

// Exact Little Guilin (Bukit Batok Town Park) coordinates in Singapore world frame
// (origin 1.285 N, 103.856 E; aligned to OSM lake w22733434 in tile -23_-16)
export const LITTLE_GUILIN_CENTER: [number, number] = [-11342, -7862];
export const LITTLE_GUILIN_VIEWPOINT: [number, number] = [-11428, -7844];

const VISIBILITY_RADIUS_SQ = 2600 * 2600;

// Clean basin shoreline hugging the western promenade (X~-11418) and meeting the
// continuous eastern granite quarry wall toe (X~-11270) with zero terrain bleed-through.
const LAKE_SHORELINE: ReadonlyArray<[number, number]> = [
  [-11416, -7826],
  [-11408, -7798],
  [-11392, -7784],
  [-11358, -7776],
  [-11328, -7752],
  [-11294, -7744],
  [-11268, -7768],
  [-11262, -7812],
  [-11266, -7858],
  [-11260, -7908],
  [-11268, -7956],
  [-11292, -7996],
  [-11324, -7992],
  [-11352, -7960],
  [-11372, -7922],
  [-11396, -7894],
  [-11414, -7862],
];

// Broad, overlapping monolithic granite quarry cliff walls curving smoothly around the
// eastern, NE, and SE shore so the cliff forms one continuous dramatic Guilin massif.
const CLIFF_MASSIFS: ReadonlyArray<{
  x: number;
  z: number;
  rx: number;
  rz: number;
  h: number;
  rotY: number;
  seed: number;
}> = [
  { x: -11298, z: -7996, rx: 32, rz: 28, h: 30, rotY: 0.4, seed: 1.2 },
  { x: -11268, z: -7968, rx: 36, rz: 34, h: 38, rotY: 0.2, seed: 2.5 },
  { x: -11254, z: -7930, rx: 38, rz: 36, h: 46, rotY: -0.1, seed: 3.9 },
  { x: -11250, z: -7886, rx: 40, rz: 38, h: 52, rotY: 0.15, seed: 5.1 },
  { x: -11254, z: -7840, rx: 38, rz: 36, h: 44, rotY: -0.2, seed: 6.7 },
  { x: -11252, z: -7796, rx: 38, rz: 34, h: 48, rotY: 0.1, seed: 8.3 },
  { x: -11266, z: -7758, rx: 34, rz: 32, h: 39, rotY: -0.35, seed: 9.8 },
  { x: -11298, z: -7738, rx: 30, rz: 26, h: 31, rotY: -0.6, seed: 11.4 },
  // Iconic lone granite promontory rock rising straight out of the northern cove
  { x: -11330, z: -7966, rx: 22, rz: 20, h: 24, rotY: 0.5, seed: 13.1 },
  // Mid-lake mossy granite islet covering the natural 41.5m quarry peninsula cell
  { x: -11324, z: -7842, rx: 24, rz: 22, h: 12, rotY: -0.4, seed: 14.8 },
];

const WATER_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uNight;
  uniform vec3 uSkyColor;
  varying vec3 vWorldPos;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  void main() {
    vec2 p = vWorldPos.xz * 0.16;
    float w1 = noise(p + vec2(uTime * 0.24, uTime * 0.15));
    float w2 = noise(p * 2.5 - vec2(uTime * 0.19, -uTime * 0.28));
    float ripple = w1 * 0.6 + w2 * 0.4;

    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float fresnel = pow(1.0 - max(viewDir.y, 0.06), 2.8);

    // Rich deep emerald-jade Bukit Batok quarry water + subtle cliff reflection darkening near east wall
    float cliffShadow = smoothstep(-11315.0, -11262.0, vWorldPos.x);
    vec3 jadeDay = mix(vec3(0.04, 0.22, 0.19), vec3(0.09, 0.32, 0.27), ripple);
    jadeDay *= mix(1.0, 0.58, cliffShadow);
    vec3 jadeNight = mix(vec3(0.012, 0.045, 0.055), vec3(0.035, 0.095, 0.115), ripple);
    vec3 baseCol = mix(jadeDay, jadeNight, smoothstep(0.1, 0.85, uNight));

    vec3 skyRefl = mix(uSkyColor * 0.88, vec3(0.09, 0.15, 0.25), smoothstep(0.15, 0.85, uNight));
    vec3 col = mix(baseCol, skyRefl, clamp(fresnel * 0.68 + 0.06, 0.0, 0.78));
    col += vec3(0.16, 0.20, 0.18) * pow(ripple, 5.5) * (1.0 - uNight * 0.68);

    gl_FragColor = vec4(col, 0.96);
  }
`;

function createQuarryWallGeometry(
  T: typeof THREE,
  rx: number,
  rz: number,
  height: number,
  seed: number
): THREE.BufferGeometry {
  // Broad stepped craggy granite massif with steep sheared quarry faces
  const geo = new T.CylinderGeometry(0.62, 1.05, 1.0, 16, 10, false);
  geo.translate(0, 0.5, 0);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    let vx = pos.getX(i);
    let vy = pos.getY(i);
    let vz = pos.getZ(i);

    const ang = Math.atan2(vz, vx);
    // Steep fractured vertical quarry face with stepped horizontal bench ledges
    const bench = Math.sin(vy * 18.0 + seed) * 0.06;
    const ridge = Math.cos(ang * 3.0 + seed * 1.4) * 0.16 + Math.sin(ang * 5.0 + vy * 5.0 + seed) * 0.10;
    const taper = 1.0 - Math.pow(vy, 2.2) * 0.34;
    const radScale = Math.max(0.38, taper + bench + ridge);

    vx *= rx * radScale;
    vz *= rz * radScale;
    vy *= height;

    // Sculpt organic craggy ridge crest instead of flat cylinder cap
    if (vy > height * 0.88) {
      const crestFrac = (vy - height * 0.88) / (height * 0.12);
      vy += (Math.sin(ang * 2.0 + seed) * 3.2 + Math.cos(ang * 3.0 + seed * 1.7) * 2.1) * crestFrac;
    }

    pos.setXYZ(i, vx, vy, vz);

    // Rich granite rock colour palette: dark wet base, warm weathered ochre/grey strata, lush jungle crown
    const hNorm = Math.max(0, Math.min(1, vy / Math.max(height, 1)));
    const strata = 0.84 + 0.20 * Math.sin(vy * 0.65 + ang * 1.5 + seed);
    const fissure = 0.88 + 0.12 * Math.cos(ang * 7.0 + seed * 2.1);

    let r = 0.36;
    let g = 0.35;
    let b = 0.32;

    if (hNorm < 0.15) {
      r = 0.19 * fissure;
      g = 0.22 * fissure;
      b = 0.21 * fissure;
    } else if (hNorm > 0.72) {
      const blend = Math.min(1, (hNorm - 0.72) / 0.22);
      r = 0.38 * strata * (1 - blend) + 0.11 * blend;
      g = 0.36 * strata * (1 - blend) + 0.29 * blend;
      b = 0.31 * strata * (1 - blend) + 0.12 * blend;
    } else {
      // Exposed pink-grey Bukit Batok granite with warm iron-oxide streaks
      const rust = Math.max(0, Math.sin(ang * 4.0 + seed) * 0.08);
      r = (0.42 + rust) * strata * fissure;
      g = (0.39 + rust * 0.4) * strata * fissure;
      b = 0.34 * strata * fissure;
    }

    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }

  geo.setAttribute('color', new T.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function createParkSignTexture(T: typeof THREE): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#243028';
    ctx.fillRect(0, 0, 512, 192);
    ctx.strokeStyle = '#d4b475';
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, 492, 172);

    ctx.fillStyle = '#f4ebd4';
    ctx.font = '700 42px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('LITTLE GUILIN', 256, 76);

    ctx.fillStyle = '#b9d4be';
    ctx.font = '500 22px system-ui, -apple-system, sans-serif';
    ctx.fillText('BUKIT BATOK TOWN PARK · SINGAPORE', 256, 130);
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Clean native TypeScript landmark pack for Bukit Batok's Little Guilin quarry lake,
 * monolithic granite cliffs, lush hilltop foliage, dry western waterfront promenade,
 * octagonal viewing pavilions, boulders, and evening lanterns.
 */
export async function createBukitBatokLandmarkPack(sg: SgDebugApi): Promise<LandmarkPackHandle> {
  const T = await sg.three();
  const scene = sg.game.scene;
  const region = sg.game.region;

  const root = new T.Group();
  root.name = 'sg-landmark-bukit-batok';
  scene.add(root);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  let meshCount = 0;
  let floatingCount = 0;
  let sunkenCount = 0;

  const trackGround = (x: number, z: number, placedY: number, allowedSink = 2.5) => {
    const gy = region.height(x, z);
    if (placedY > gy + 0.65) floatingCount++;
    if (placedY < gy - allowedSink) sunkenCount++;
  };

  // Sample terrain across lake interior so the quarry water plane sits cleanly above
  // the coarse 30 m terrain mesh without any green terrain tongues poking through.
  let maxBasinTerrain = region.height(LITTLE_GUILIN_CENTER[0], LITTLE_GUILIN_CENTER[1]);
  for (const [lx, lz] of LAKE_SHORELINE) {
    // Only sample the central/western basin interior (exclude steep east cliff rim)
    if (lx < -11295) {
      maxBasinTerrain = Math.max(maxBasinTerrain, region.height(lx, lz));
    }
  }
  const lakeY = Math.max(maxBasinTerrain + 0.45, 38.2);

  // 1. Uninterrupted emerald quarry lake water mirror
  const lakeShape = new T.Shape();
  LAKE_SHORELINE.forEach(([lx, lz], idx) => {
    const rx = lx - LITTLE_GUILIN_CENTER[0];
    const rz = lz - LITTLE_GUILIN_CENTER[1];
    if (idx === 0) lakeShape.moveTo(rx, rz);
    else lakeShape.lineTo(rx, rz);
  });
  lakeShape.closePath();

  const lakeGeo = new T.ShapeGeometry(lakeShape);
  lakeGeo.rotateX(Math.PI / 2);
  geometries.push(lakeGeo);

  const waterUniforms = {
    uTime: { value: 0 },
    uNight: { value: sg.game.env?.night ?? 0 },
    uSkyColor: { value: new T.Color(0x8bb8d9) },
  };
  const waterMat = new T.ShaderMaterial({
    vertexShader: WATER_VERTEX_SHADER,
    fragmentShader: WATER_FRAGMENT_SHADER,
    uniforms: waterUniforms,
    transparent: true,
    depthWrite: true,
    side: T.DoubleSide,
  });
  materials.push(waterMat);

  const lakeMesh = new T.Mesh(lakeGeo, waterMat);
  lakeMesh.position.set(LITTLE_GUILIN_CENTER[0], lakeY, LITTLE_GUILIN_CENTER[1]);
  lakeMesh.matrixAutoUpdate = false;
  lakeMesh.updateMatrix();
  root.add(lakeMesh);
  meshCount++;

  // 2. Continuous monolithic granite quarry cliff wall + lush tropical hilltop canopy clusters
  const cliffMat = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
    flatShading: true,
  });
  const canopyMat = new T.MeshStandardMaterial({
    color: 0x264b25,
    roughness: 0.9,
    metalness: 0.0,
    flatShading: true,
  });
  const canopyGeo = new T.DodecahedronGeometry(1.0, 1);
  materials.push(cliffMat, canopyMat);
  geometries.push(canopyGeo);

  const canopyDummies: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number }> = [];

  for (const massif of CLIFF_MASSIFS) {
    const geo = createQuarryWallGeometry(T, massif.rx, massif.rz, massif.h, massif.seed);
    geometries.push(geo);

    const gy = region.height(massif.x, massif.z);
    const baseY = Math.min(gy, lakeY) - 3.0;
    const cliff = new T.Mesh(geo, cliffMat);
    cliff.position.set(massif.x, baseY, massif.z);
    cliff.rotation.y = massif.rotY;
    cliff.castShadow = true;
    cliff.receiveShadow = true;
    cliff.matrixAutoUpdate = false;
    cliff.updateMatrix();
    root.add(cliff);
    meshCount++;
    trackGround(massif.x, massif.z, baseY, 24.0);

    // Crown each massif with organic tropical rainforest canopy clusters
    for (let c = 0; c < 4; c++) {
      const a = massif.seed + c * 1.55;
      const dist = massif.rx * (0.18 + (c % 2) * 0.22);
      const cx = massif.x + Math.cos(a) * dist;
      const cz = massif.z + Math.sin(a) * dist;
      const cy = baseY + massif.h * (0.86 + (c % 3) * 0.05);
      const r = 6.5 + (c % 3) * 2.8;
      canopyDummies.push({ x: cx, y: cy, z: cz, sx: r * 1.2, sy: r * 0.72, sz: r });
    }
  }

  const canopyInst = new T.InstancedMesh(canopyGeo, canopyMat, canopyDummies.length);
  const dummy = new T.Object3D();
  canopyDummies.forEach((c, idx) => {
    dummy.position.set(c.x, c.y, c.z);
    dummy.rotation.set(0.1 * idx, idx * 0.7, 0);
    dummy.scale.set(c.sx, c.sy, c.sz);
    dummy.updateMatrix();
    canopyInst.setMatrixAt(idx, dummy.matrix);
  });
  canopyInst.instanceMatrix.needsUpdate = true;
  canopyInst.castShadow = true;
  canopyInst.receiveShadow = true;
  canopyInst.matrixAutoUpdate = false;
  canopyInst.updateMatrix();
  root.add(canopyInst);
  meshCount++;

  // 3. Dry raised stone waterfront promenade deck & two signature octagonal viewing pavilions
  const stoneMat = new T.MeshStandardMaterial({ color: 0xd4cec2, roughness: 0.86 });
  const deckMat = new T.MeshStandardMaterial({ color: 0x8e8b82, roughness: 0.9 });
  const roofMat = new T.MeshStandardMaterial({ color: 0x8c3f2b, roughness: 0.72, metalness: 0.06 });
  const lanternMat = new T.MeshStandardMaterial({
    color: 0xfff3d4,
    emissive: 0xffc66e,
    emissiveIntensity: 0.4,
    roughness: 0.3,
  });
  materials.push(stoneMat, deckMat, roofMat, lanternMat);

  // Stone viewing embankment along western shore (dry above lakeY!)
  const promY = lakeY + 0.65;
  const promDeckGeo = new T.BoxGeometry(11.5, 4.2, 86);
  geometries.push(promDeckGeo);
  const promDeck = new T.Mesh(promDeckGeo, deckMat);
  promDeck.position.set(-11421, promY - 2.1, -7834);
  promDeck.rotation.y = -0.22;
  promDeck.receiveShadow = true;
  promDeck.castShadow = true;
  promDeck.matrixAutoUpdate = false;
  promDeck.updateMatrix();
  root.add(promDeck);
  meshCount++;

  const plinthGeo = new T.CylinderGeometry(5.2, 5.6, 1.0, 8);
  const colGeo = new T.CylinderGeometry(0.24, 0.26, 3.6, 8);
  const roofGeo = new T.ConeGeometry(6.4, 2.7, 8);
  const finialGeo = new T.SphereGeometry(0.32, 8, 6);
  geometries.push(plinthGeo, colGeo, roofGeo, finialGeo);

  const pavilionSpots: ReadonlyArray<[number, number]> = [
    [-11426, -7856],
    [-11414, -7808],
  ];

  for (const [px, pz] of pavilionSpots) {
    const baseY = promY - 0.1;
    const pav = new T.Group();
    pav.position.set(px, baseY, pz);

    const plinth = new T.Mesh(plinthGeo, stoneMat);
    plinth.position.y = 0.5;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    pav.add(plinth);
    meshCount++;

    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const col = new T.Mesh(colGeo, stoneMat);
      col.position.set(Math.cos(a) * 4.3, 2.7, Math.sin(a) * 4.3);
      col.castShadow = true;
      pav.add(col);
      meshCount++;
    }

    const roof = new T.Mesh(roofGeo, roofMat);
    roof.position.y = 5.8;
    roof.castShadow = true;
    pav.add(roof);
    meshCount++;

    const lantern = new T.Mesh(finialGeo, lanternMat);
    lantern.position.y = 4.15;
    pav.add(lantern);
    meshCount++;

    pav.matrixAutoUpdate = false;
    pav.updateMatrix();
    root.add(pav);
  }

  // 4. Waterfront granite boulders along shoreline + warm evening promenade bollards on dry deck
  const boulderGeo = new T.DodecahedronGeometry(1.5, 1);
  const boulderMat = new T.MeshStandardMaterial({ color: 0x6f6c66, roughness: 0.94, flatShading: true });
  const bollardGeo = new T.CylinderGeometry(0.14, 0.16, 1.15, 8);
  bollardGeo.translate(0, 0.575, 0);
  geometries.push(boulderGeo, bollardGeo);
  materials.push(boulderMat);

  const boulderSpots: ReadonlyArray<[number, number, number]> = [
    [-11412, -7844, 1.3],
    [-11408, -7826, 1.0],
    [-11398, -7802, 1.45],
    [-11413, -7864, 1.2],
    [-11386, -7902, 1.7],
    [-11362, -7934, 1.5],
    [-11284, -7842, 2.1],
    [-11282, -7894, 1.9],
  ];

  for (const [bx, bz, sc] of boulderSpots) {
    const by = lakeY - 0.15;
    const b = new T.Mesh(boulderGeo, boulderMat);
    b.position.set(bx, by, bz);
    b.scale.set(sc * 1.28, sc * 0.82, sc);
    b.rotation.set(0.2, bx * 0.1, 0.15);
    b.castShadow = true;
    b.receiveShadow = true;
    b.matrixAutoUpdate = false;
    b.updateMatrix();
    root.add(b);
    meshCount++;
  }

  // Warm evening promenade lantern bollards lined cleanly along the dry stone embankment edge
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const bx = -11423 + t * 14;
    const bz = -7864 + t * 62;
    const post = new T.Mesh(bollardGeo, lanternMat);
    post.position.set(bx, promY - 0.05, bz);
    post.matrixAutoUpdate = false;
    post.updateMatrix();
    root.add(post);
    meshCount++;
  }

  // 5. Little Guilin park entrance stone sign on the dry western promenade
  const signTex = createParkSignTexture(T);
  textures.push(signTex);
  const signGeo = new T.BoxGeometry(4.6, 1.7, 0.36);
  const signFaceMat = new T.MeshStandardMaterial({ map: signTex, roughness: 0.55 });
  materials.push(signFaceMat);
  const signMesh = new T.Mesh(signGeo, signFaceMat);
  signMesh.position.set(-11427, promY + 1.0, -7834);
  signMesh.rotation.y = -Math.PI * 0.45;
  signMesh.castShadow = true;
  signMesh.matrixAutoUpdate = false;
  signMesh.updateMatrix();
  root.add(signMesh);
  geometries.push(signGeo);
  meshCount++;

  return {
    id: 'bukit-batok',
    name: 'Bukit Batok · Little Guilin',
    update: (camPos, dt, night) => {
      const dx = camPos.x - LITTLE_GUILIN_CENTER[0];
      const dz = camPos.z - LITTLE_GUILIN_CENTER[1];
      const visible = dx * dx + dz * dz < VISIBILITY_RADIUS_SQ;
      root.visible = visible;
      if (!visible) return;

      waterUniforms.uTime.value += dt;
      waterUniforms.uNight.value = night;
      if (sg.game.env?.u?.uHaze?.value) {
        waterUniforms.uSkyColor.value.copy(sg.game.env.u.uHaze.value);
      }
      lanternMat.emissiveIntensity = 0.25 + Math.max(0, Math.min(1, night)) * 3.2;
    },
    auditGrounding: () => ({
      packId: 'bukit-batok',
      meshes: meshCount,
      floatingCount,
      sunkenCount,
      center: LITTLE_GUILIN_CENTER,
    }),
    dispose: () => {
      scene.remove(root);
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const tex of textures) tex.dispose();
    },
  };
}
