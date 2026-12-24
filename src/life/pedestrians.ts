import type * as THREE from 'three';
import type { SgDebugApi } from '../types/sg';

const MAX_PEDESTRIANS = 220;
const SPAWN_RADIUS_M = 210;
const DESPAWN_RADIUS_M = 270;

interface WalkPath {
  pts: Array<[number, number]>;
  segLens: number[];
  totalLen: number;
}

interface WalkerAgent {
  active: boolean;
  path: WalkPath | null;
  dist: number;
  dir: 1 | -1;
  speed: number;
  lateralOffset: number;
  phase: number;
  scale: number;
  shirt: [number, number, number];
  pants: [number, number, number];
  skin: [number, number, number];
  umbrellaCol: [number, number, number];
  x: number;
  y: number;
  z: number;
  yaw: number;
}

const SHIRT_PALETTE: Array<[number, number, number]> = [
  [0.92, 0.93, 0.94], // crisp white tee
  [0.16, 0.28, 0.44], // navy polo
  [0.78, 0.34, 0.28], // coral / terracotta
  [0.24, 0.46, 0.38], // sage / emerald
  [0.86, 0.68, 0.26], // warm ochre
  [0.28, 0.31, 0.36], // charcoal
  [0.52, 0.64, 0.78], // sky blue
  [0.76, 0.56, 0.66], // muted rose
  [0.88, 0.83, 0.72], // cream linen
  [0.34, 0.42, 0.56], // slate denim
];

const PANTS_PALETTE: Array<[number, number, number]> = [
  [0.16, 0.20, 0.28], // dark denim
  [0.22, 0.22, 0.24], // charcoal
  [0.58, 0.52, 0.42], // khaki chino
  [0.26, 0.34, 0.46], // blue jeans
  [0.14, 0.14, 0.16], // black
];

const SKIN_PALETTE: Array<[number, number, number]> = [
  [0.86, 0.72, 0.60],
  [0.80, 0.64, 0.50],
  [0.72, 0.54, 0.40],
  [0.58, 0.40, 0.28],
  [0.44, 0.29, 0.20],
];

const UMBRELLA_PALETTE: Array<[number, number, number]> = [
  [0.84, 0.22, 0.24], // crimson
  [0.14, 0.26, 0.46], // navy
  [0.16, 0.56, 0.58], // teal
  [0.88, 0.72, 0.18], // yellow
  [0.88, 0.90, 0.93], // translucent white
  [0.46, 0.20, 0.34], // plum
  [0.18, 0.44, 0.28], // forest green
];

const PED_VERTEX_SHADER = /* glsl */ `
  attribute float aPart;
  attribute float aPivotY;
  attribute vec4 aMeta;   // x: phase, y: walkRate, z: rainLift, w: unused
  attribute vec3 aShirt;
  attribute vec3 aPants;
  attribute vec3 aSkin;

  uniform float uTime;
  varying vec3 vColor;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 p = position;
    vec3 n = normal;

    float cycle = uTime * aMeta.y + aMeta.x;
    float swing = sin(cycle);
    float bob = abs(swing) * 0.032;

    // Articulated limb swing around hip (aPivotY ~ 0.78) and shoulder (aPivotY ~ 1.34)
    float angle = 0.0;
    if (aPart > 1.5 && aPart < 2.5) {
      angle = swing * 0.44;             // left leg
    } else if (aPart > 2.5 && aPart < 3.5) {
      angle = -swing * 0.44;            // right leg
    } else if (aPart > 3.5 && aPart < 4.5) {
      angle = -swing * 0.34;            // left arm
    } else if (aPart > 4.5 && aPart < 5.5) {
      // Right arm holds umbrella steady when raining
      angle = mix(swing * 0.34, -0.95, aMeta.z);
    }

    if (abs(angle) > 0.001) {
      float dy = p.y - aPivotY;
      float c = cos(angle);
      float s = sin(angle);
      float ny = dy * c - p.z * s;
      float nz = dy * s + p.z * c;
      p.y = aPivotY + ny;
      p.z = nz;

      float nnY = n.y * c - n.z * s;
      float nnZ = n.y * s + n.z * c;
      n.y = nnY;
      n.z = nnZ;
    }

    p.y += bob;

    // Assign per-part outfit/skin/hair/shoe colors
    if (aPart < 0.5) {
      vColor = aShirt;                  // torso
    } else if (aPart < 1.5) {
      vColor = aSkin;                   // head
    } else if (aPart < 3.5) {
      vColor = aPants;                  // legs
    } else if (aPart < 5.5) {
      vColor = mix(aShirt, aSkin, 0.45); // sleeves / forearms
    } else if (aPart < 6.5) {
      vColor = vec3(0.10, 0.09, 0.09);  // hair
    } else {
      vColor = vec3(0.14, 0.14, 0.16);  // shoes
    }

    mat4 instMat = modelMatrix * instanceMatrix;
    vec4 wp = instMat * vec4(p, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(instMat) * n);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const PED_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSun;
  uniform vec3 uSunCol;
  uniform float uNight;
  uniform vec3 uHaze;
  uniform float uFogD;

  varying vec3 vColor;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSun);
    float ndl = max(dot(N, L), 0.0);
    float hemi = 0.5 + 0.5 * N.y;

    vec3 dayAmb = mix(vec3(0.24, 0.24, 0.26), vec3(0.46, 0.56, 0.68), hemi);
    vec3 nightAmb = mix(vec3(0.08, 0.07, 0.06), vec3(0.15, 0.13, 0.12), hemi);
    vec3 amb = mix(dayAmb, nightAmb, uNight);

    vec3 sunLight = uSunCol * ndl * mix(0.65, 0.12, uNight);
    vec3 lit = vColor * (amb + sunLight);

    // Subtle distance fog matching engine atmosphere
    float d = length(vWorldPos - cameraPosition);
    float fogAmt = 1.0 - exp(-d * max(uFogD, 0.0001));
    vec3 col = mix(lit, uHaze, clamp(fogAmt, 0.0, 0.92));

    // Simple filmic-like gamma lift so colors read crisp under ACES/linear output
    gl_FragColor = vec4(col, 1.0);
  }
`;

function buildMergedHumanGeometry(T: typeof THREE): THREE.BufferGeometry {
  // Part IDs: 0=torso, 1=head, 2=leftLeg, 3=rightLeg, 4=leftArm, 5=rightArm, 6=hair, 7=shoes
  const specs: Array<{
    w: number;
    h: number;
    d: number;
    x: number;
    y: number;
    z: number;
    part: number;
    pivotY: number;
  }> = [
    // Torso
    { w: 0.40, h: 0.54, d: 0.22, x: 0, y: 1.09, z: 0, part: 0, pivotY: 0 },
    // Head + hair cap
    { w: 0.22, h: 0.24, d: 0.22, x: 0, y: 1.50, z: 0, part: 1, pivotY: 0 },
    { w: 0.23, h: 0.09, d: 0.23, x: 0, y: 1.60, z: -0.01, part: 6, pivotY: 0 },
    // Left & Right Legs (hip pivot at y=0.80)
    { w: 0.15, h: 0.72, d: 0.16, x: -0.10, y: 0.44, z: 0, part: 2, pivotY: 0.80 },
    { w: 0.15, h: 0.72, d: 0.16, x: 0.10, y: 0.44, z: 0, part: 3, pivotY: 0.80 },
    // Shoes (move with legs)
    { w: 0.16, h: 0.08, d: 0.23, x: -0.10, y: 0.04, z: 0.03, part: 2, pivotY: 0.80 },
    { w: 0.16, h: 0.08, d: 0.23, x: 0.10, y: 0.04, z: 0.03, part: 3, pivotY: 0.80 },
    // Left & Right Arms (shoulder pivot at y=1.34)
    { w: 0.11, h: 0.54, d: 0.12, x: -0.27, y: 1.09, z: 0, part: 4, pivotY: 1.34 },
    { w: 0.11, h: 0.54, d: 0.12, x: 0.27, y: 1.09, z: 0, part: 5, pivotY: 1.34 },
  ];

  const posOut: number[] = [];
  const normOut: number[] = [];
  const partOut: number[] = [];
  const pivotOut: number[] = [];
  const idxOut: number[] = [];
  let vertOffset = 0;

  for (const s of specs) {
    const box = new T.BoxGeometry(s.w, s.h, s.d);
    box.translate(s.x, s.y, s.z);
    const p = box.attributes.position;
    const n = box.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      posOut.push(p.getX(i), p.getY(i), p.getZ(i));
      normOut.push(n.getX(i), n.getY(i), n.getZ(i));
      partOut.push(s.part);
      pivotOut.push(s.pivotY);
    }
    const idx = box.index;
    if (idx) {
      for (let i = 0; i < idx.count; i++) {
        idxOut.push(idx.getX(i) + vertOffset);
      }
    }
    vertOffset += p.count;
    box.dispose();
  }

  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(posOut, 3));
  geo.setAttribute('normal', new T.Float32BufferAttribute(normOut, 3));
  geo.setAttribute('aPart', new T.Float32BufferAttribute(partOut, 1));
  geo.setAttribute('aPivotY', new T.Float32BufferAttribute(pivotOut, 1));
  geo.setIndex(idxOut);
  return geo;
}

function buildUmbrellaGeometry(T: typeof THREE): THREE.BufferGeometry {
  // Low-poly 8-sided umbrella canopy + shaft centered at handle grip
  const canopy = new T.ConeGeometry(0.62, 0.22, 8, 1, true);
  canopy.translate(0, 0.72, 0);
  const pole = new T.CylinderGeometry(0.015, 0.015, 0.78, 5);
  pole.translate(0, 0.36, 0);

  const posOut: number[] = [];
  const normOut: number[] = [];
  const idxOut: number[] = [];
  let offset = 0;

  for (const part of [canopy, pole]) {
    const p = part.attributes.position;
    const n = part.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      posOut.push(p.getX(i), p.getY(i), p.getZ(i));
      normOut.push(n.getX(i), n.getY(i), n.getZ(i));
    }
    const idx = part.index;
    if (idx) {
      for (let i = 0; i < idx.count; i++) idxOut.push(idx.getX(i) + offset);
    }
    offset += p.count;
    part.dispose();
  }

  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(posOut, 3));
  geo.setAttribute('normal', new T.Float32BufferAttribute(normOut, 3));
  geo.setIndex(idxOut);
  return geo;
}

function makeWalkPath(pts: Array<[number, number]>): WalkPath | null {
  if (pts.length < 2) return null;
  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 1; i < pts.length; i++) {
    const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    segLens.push(len);
    totalLen += len;
  }
  if (totalLen < 12) return null;
  return { pts, segLens, totalLen };
}

function samplePath(
  path: WalkPath,
  dist: number,
  lateral: number,
  dir: 1 | -1
): { x: number; z: number; yaw: number } {
  const clamped = Math.max(0, Math.min(path.totalLen, dist));
  let acc = 0;
  for (let i = 0; i < path.segLens.length; i++) {
    const len = path.segLens[i];
    if (acc + len >= clamped || i === path.segLens.length - 1) {
      const t = len > 0.001 ? (clamped - acc) / len : 0;
      const a = path.pts[i];
      const b = path.pts[i + 1];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const inv = len > 0.001 ? 1 / len : 0;
      const nx = -dz * inv;
      const nz = dx * inv;
      const x = a[0] + dx * t + nx * lateral;
      const z = a[1] + dz * t + nz * lateral;
      const yaw = Math.atan2(dx * dir, dz * dir);
      return { x, z, yaw };
    }
    acc += len;
  }
  return { x: path.pts[0][0], z: path.pts[0][1], yaw: 0 };
}

export interface PedestrianController {
  count: () => number;
  umbrellasActive: () => boolean;
  setCap: (cap: number) => void;
  update: (dt: number, rainAmount: number) => void;
  dispose: () => void;
}

export async function createPedestrianCrowd(sg: SgDebugApi): Promise<PedestrianController> {
  const T = await sg.three();
  const scene = sg.game.scene;

  let seed = 20261224;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <TItem>(arr: TItem[]): TItem => arr[Math.floor(rand() * arr.length)];

  // Pre-seed Marina Bay & waterfront promenade routes from engine areas
  const staticPaths: WalkPath[] = [];
  for (const area of sg.areas()) {
    for (const route of area.routes ?? []) {
      const wp = makeWalkPath(route.pts);
      if (wp) staticPaths.push(wp);
    }
  }
  // Also add the One Fullerton / Merlion waterfront promenade right near the default spawn (-241.5, 88)
  const extraWaterfront: Array<Array<[number, number]>> = [
    [[-245, 130], [-235, 65], [-218, -5], [-192, -110], [-178, -195]],
    [[-258, 120], [-248, 55], [-230, -15], [-204, -120]],
  ];
  for (const pts of extraWaterfront) {
    const wp = makeWalkPath(pts);
    if (wp) staticPaths.push(wp);
  }

  // Build instanced human geometry + shader
  const humanGeo = buildMergedHumanGeometry(T);
  const metaArr = new Float32Array(MAX_PEDESTRIANS * 4);
  const shirtArr = new Float32Array(MAX_PEDESTRIANS * 3);
  const pantsArr = new Float32Array(MAX_PEDESTRIANS * 3);
  const skinArr = new Float32Array(MAX_PEDESTRIANS * 3);

  const metaAttr = new T.InstancedBufferAttribute(metaArr, 4);
  const shirtAttr = new T.InstancedBufferAttribute(shirtArr, 3);
  const pantsAttr = new T.InstancedBufferAttribute(pantsArr, 3);
  const skinAttr = new T.InstancedBufferAttribute(skinArr, 3);
  humanGeo.setAttribute('aMeta', metaAttr);
  humanGeo.setAttribute('aShirt', shirtAttr);
  humanGeo.setAttribute('aPants', pantsAttr);
  humanGeo.setAttribute('aSkin', skinAttr);

  const pedUniforms = {
    uTime: { value: 0 },
    uSun: { value: new T.Vector3(0.4, 0.8, 0.4) },
    uSunCol: { value: new T.Color(0xffffff) },
    uNight: { value: 0 },
    uHaze: { value: new T.Color(0xaabbcc) },
    uFogD: { value: 0.00012 },
  };

  const pedMat = new T.ShaderMaterial({
    vertexShader: PED_VERTEX_SHADER,
    fragmentShader: PED_FRAGMENT_SHADER,
    uniforms: pedUniforms,
    fog: false,
  });

  const pedMesh = new T.InstancedMesh(humanGeo, pedMat, MAX_PEDESTRIANS);
  pedMesh.name = 'sg-pedestrians';
  pedMesh.count = 0;
  pedMesh.frustumCulled = false;
  pedMesh.castShadow = false;
  pedMesh.receiveShadow = false;
  pedMesh.userData.noMirror = true;

  // Umbrella instanced mesh (only visible during rain)
  const umbGeo = buildUmbrellaGeometry(T);
  const umbMat = new T.MeshLambertMaterial({
    color: 0xffffff,
    side: T.DoubleSide,
  });
  const umbMesh = new T.InstancedMesh(umbGeo, umbMat, MAX_PEDESTRIANS);
  umbMesh.name = 'sg-pedestrian-umbrellas';
  umbMesh.count = 0;
  umbMesh.visible = false;
  umbMesh.frustumCulled = false;
  umbMesh.userData.noMirror = true;

  scene.add(pedMesh, umbMesh);

  const agents: WalkerAgent[] = Array.from({ length: MAX_PEDESTRIANS }, () => ({
    active: false,
    path: null,
    dist: 0,
    dir: rand() > 0.5 ? 1 : -1,
    speed: 1.15 + rand() * 0.55,
    lateralOffset: (rand() - 0.5) * 3.0,
    phase: rand() * Math.PI * 2,
    scale: 0.92 + rand() * 0.16,
    shirt: pick(SHIRT_PALETTE),
    pants: pick(PANTS_PALETTE),
    skin: pick(SKIN_PALETTE),
    umbrellaCol: pick(UMBRELLA_PALETTE),
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
  }));

  const dummy = new T.Object3D();
  const tmpCol = new T.Color();
  let maxCap = MAX_PEDESTRIANS;
  let activeCount = 0;
  let elapsed = 0;
  let lastPathScan = -9999;
  let lastScanX = Infinity;
  let lastScanZ = Infinity;
  let nearbyPaths: WalkPath[] = [];

  const surfaceHeight = (x: number, z: number): number => {
    const r = sg.game.region;
    const terrainY = r.height(x, z);
    const deckY = r.world?.groundAt?.(x, z);
    if (typeof deckY === 'number' && Number.isFinite(deckY)) {
      return Math.max(0.2, terrainY, deckY);
    }
    return Math.max(0.2, terrainY);
  };

  const refreshNearbyPaths = (cx: number, cz: number) => {
    const found: WalkPath[] = [];

    // 1. Authored pedestrian waterfront promenades near camera (weighted higher for lively boardwalks)
    for (const p of staticPaths) {
      if (p.pts.some(([px, pz]) => Math.hypot(px - cx, pz - cz) < SPAWN_RADIUS_M + 100)) {
        found.push(p, p, p, p);
      }
    }

    // 2. Real road sidewalks from loaded traffic tiles sorted by proximity to camera
    const lanes = sg.game.region?.traffic?.all ?? [];
    const nearLanes: Array<{ lane: (typeof lanes)[number]; idx: number; dist: number }> = [];
    for (let i = 0; i < lanes.length; i++) {
      const lane = lanes[i];
      if (!lane || lane.len < 22 || lane.n < 2) continue;
      const sort = lane.f?.[11] ?? 0;
      const width = lane.f?.[13] ?? 6;
      if (sort !== 0 || width > 14) continue;
      const dist = Math.hypot(lane.p[0] - cx, lane.p[2] - cz);
      if (dist <= SPAWN_RADIUS_M + 60) {
        nearLanes.push({ lane, idx: i, dist });
      }
    }
    nearLanes.sort((a, b) => a.dist - b.dist);

    for (const { lane, idx } of nearLanes.slice(0, 28)) {
      const width = lane.f?.[13] ?? 6;
      const pts: Array<[number, number]> = [];
      const sideSign = (idx % 2 === 0 ? 1 : -1) * (width * 0.5 + 2.3);
      for (let k = 0; k < lane.n; k++) {
        const px = lane.p[k * 3];
        const pz = lane.p[k * 3 + 2];
        const nextK = Math.min(lane.n - 1, k + 1);
        const prevK = Math.max(0, k - 1);
        const dx = lane.p[nextK * 3] - lane.p[prevK * 3];
        const dz = lane.p[nextK * 3 + 2] - lane.p[prevK * 3 + 2];
        const l = Math.hypot(dx, dz) || 1;
        pts.push([px + (-dz / l) * sideSign, pz + (dx / l) * sideSign]);
      }
      const wp = makeWalkPath(pts);
      if (wp) found.push(wp);
    }

    nearbyPaths = found;
  };

  const spawnAgent = (a: WalkerAgent, cx: number, cz: number): boolean => {
    if (nearbyPaths.length === 0) return false;
    for (let attempt = 0; attempt < 6; attempt++) {
      const path = nearbyPaths[Math.floor(rand() * nearbyPaths.length)];
      const dist = rand() * path.totalLen;
      const lat = (rand() - 0.5) * 2.4;
      const sample = samplePath(path, dist, lat, a.dir);
      if (Math.hypot(sample.x - cx, sample.z - cz) <= SPAWN_RADIUS_M) {
        a.path = path;
        a.dist = dist;
        a.lateralOffset = lat;
        a.x = sample.x;
        a.z = sample.z;
        a.yaw = sample.yaw;
        a.y = surfaceHeight(a.x, a.z);
        a.active = true;
        return true;
      }
    }
    return false;
  };

  return {
    count: () => activeCount,
    umbrellasActive: () => umbMesh.visible && activeCount > 0,
    setCap(cap: number) {
      maxCap = Math.max(0, Math.min(MAX_PEDESTRIANS, Math.round(cap)));
    },
    update(dt: number, rainAmount: number) {
      const g = sg.game;
      if (!g?.region) return;

      const cam = g.cam.position;
      const groundAtCam = surfaceHeight(cam.x, cam.z);
      const alt = cam.y - groundAtCam;

      // Hide street crowd cleanly when flying high to save draw calls
      if (alt > 145 || maxCap === 0) {
        pedMesh.visible = false;
        umbMesh.visible = false;
        return;
      }
      pedMesh.visible = true;

      const now = performance.now();
      const movedFar = Math.hypot(cam.x - lastScanX, cam.z - lastScanZ) > 60;
      if (movedFar || now - lastPathScan > 1500 || nearbyPaths.length === 0) {
        lastPathScan = now;
        lastScanX = cam.x;
        lastScanZ = cam.z;
        refreshNearbyPaths(cam.x, cam.z);
      }

      elapsed += dt;
      pedUniforms.uTime.value = elapsed;
      pedUniforms.uSun.value.copy(g.env.u.uSun.value);
      pedUniforms.uSunCol.value.copy(g.env.u.uSunCol.value);
      pedUniforms.uNight.value = g.env.night ?? 0;
      pedUniforms.uHaze.value.copy(g.env.u.uHaze.value);
      const fog = g.scene.fog as { density?: number } | null;
      pedUniforms.uFogD.value = fog?.density ?? 0.00012;

      const rainLift = Math.min(1, Math.max(0, (rainAmount - 0.12) / 0.45));
      const showUmbrellas = rainLift > 0.05;
      umbMesh.visible = showUmbrellas;

      let drawn = 0;
      for (let i = 0; i < maxCap; i++) {
        const a = agents[i];
        if (!a.active || !a.path || Math.hypot(a.x - cam.x, a.z - cam.z) > DESPAWN_RADIUS_M) {
          a.active = false;
          if (!spawnAgent(a, cam.x, cam.z)) continue;
        }

        // Advance walker smoothly along path, turning around cleanly at endpoints
        a.dist += a.speed * dt * a.dir;
        if (a.dist >= a.path!.totalLen) {
          a.dist = a.path!.totalLen;
          a.dir = -1;
        } else if (a.dist <= 0) {
          a.dist = 0;
          a.dir = 1;
        }

        const s = samplePath(a.path!, a.dist, a.lateralOffset, a.dir);
        a.x = s.x;
        a.z = s.z;
        a.yaw = s.yaw;
        a.y = surfaceHeight(a.x, a.z);

        dummy.position.set(a.x, a.y, a.z);
        dummy.rotation.set(0, a.yaw, 0);
        dummy.scale.setScalar(a.scale);
        dummy.updateMatrix();
        pedMesh.setMatrixAt(drawn, dummy.matrix);

        const i4 = drawn * 4;
        metaArr[i4] = a.phase;
        metaArr[i4 + 1] = a.speed * 4.4;
        metaArr[i4 + 2] = rainLift;
        metaArr[i4 + 3] = 0;

        const i3 = drawn * 3;
        shirtArr[i3] = a.shirt[0];
        shirtArr[i3 + 1] = a.shirt[1];
        shirtArr[i3 + 2] = a.shirt[2];

        pantsArr[i3] = a.pants[0];
        pantsArr[i3 + 1] = a.pants[1];
        pantsArr[i3 + 2] = a.pants[2];

        skinArr[i3] = a.skin[0];
        skinArr[i3 + 1] = a.skin[1];
        skinArr[i3 + 2] = a.skin[2];

        if (showUmbrellas) {
          // Hold umbrella above right hand
          const sinY = Math.sin(a.yaw);
          const cosY = Math.cos(a.yaw);
          dummy.position.set(
            a.x + cosY * 0.24 * a.scale + sinY * 0.16 * a.scale,
            a.y + 1.28 * a.scale,
            a.z - sinY * 0.24 * a.scale + cosY * 0.16 * a.scale
          );
          dummy.rotation.set(0.08, a.yaw, 0);
          dummy.scale.setScalar(a.scale * rainLift);
          dummy.updateMatrix();
          umbMesh.setMatrixAt(drawn, dummy.matrix);
          tmpCol.setRGB(a.umbrellaCol[0], a.umbrellaCol[1], a.umbrellaCol[2]);
          umbMesh.setColorAt(drawn, tmpCol);
        }

        drawn++;
      }

      activeCount = drawn;
      pedMesh.count = drawn;
      pedMesh.instanceMatrix.needsUpdate = true;
      metaAttr.needsUpdate = true;
      shirtAttr.needsUpdate = true;
      pantsAttr.needsUpdate = true;
      skinAttr.needsUpdate = true;

      if (showUmbrellas) {
        umbMesh.count = drawn;
        umbMesh.instanceMatrix.needsUpdate = true;
        if (umbMesh.instanceColor) umbMesh.instanceColor.needsUpdate = true;
      }
    },
    dispose() {
      scene.remove(pedMesh, umbMesh);
      humanGeo.dispose();
      pedMat.dispose();
      umbGeo.dispose();
      umbMat.dispose();
    },
  };
}
