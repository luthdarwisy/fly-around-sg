import type * as THREE from 'three';
import type { SgDebugApi } from '../types/sg';

const TILE_SIZE = 512;
const TILE_BASE_URL = '/v/c5ead046a904/island/t';
const MAX_CACHED_TILES = 12;
const ACTIVE_RADIUS_M = 460;
const HIDE_ABOVE_ALT_M = 270;

const MAX_PILLARS = 420;
const MAX_STRIPS = 180;
const MAX_LOBBIES = 80;
const MAX_TANKS = 140;
const MAX_PLATES = 72;

interface RawTileBuilding {
  id?: string;
  k?: string;
  f?: string;
  h?: number;
  p?: number[];
  n?: string;
}

interface RawTileJson {
  i: number;
  j: number;
  b?: RawTileBuilding[];
}

interface ParsedHdbBlock {
  cx: number;
  cz: number;
  h: number;
  blockNum: number;
  paletteIdx: number;
  // Longest edge (void-deck promenade facade)
  longMidX: number;
  longMidZ: number;
  longLen: number;
  longAngle: number;
  longOutX: number;
  longOutZ: number;
  // Secondary/gable end edge (HDB block number plaque facade)
  endMidX: number;
  endMidZ: number;
  endAngle: number;
  endOutX: number;
  endOutZ: number;
}

export interface HdbGroundingAudit {
  blocksActive: number;
  pillars: number;
  lobbies: number;
  plates: number;
  tanks: number;
  floatingCount: number;
  sunkenCount: number;
}

export interface HdbDepthController {
  update: (camPos: THREE.Vector3, night: number) => void;
  setEnabled: (enabled: boolean) => void;
  auditGrounding: () => HdbGroundingAudit;
  dispose: () => void;
}

const HDB_ACCENTS = ['#b8322a', '#1f4e79', '#1e6b63', '#8a5a18', '#513c7a', '#2c6b3f'];

function hashInt(a: number, b: number, c: number): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Generates a crisp 4x4 canvas texture atlas of authentic Singapore HDB block number
 * plates (e.g. "BLK 108", "BLK 234") with coloured estate header bands.
 */
function createBlockPlateAtlas(T: typeof THREE): THREE.CanvasTexture {
  const size = 512;
  const cells = 4;
  const cellPx = size / cells;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#f2efe6';
    ctx.fillRect(0, 0, size, size);

    const sampleNums = [
      108, 114, 126, 142, 168, 205, 219, 234, 256, 288, 307, 324, 348, 372, 412, 468,
    ];

    for (let idx = 0; idx < 16; idx++) {
      const col = idx % cells;
      const row = Math.floor(idx / cells);
      const x = col * cellPx;
      const y = row * cellPx;
      const accent = HDB_ACCENTS[idx % HDB_ACCENTS.length];

      // Cream HDB signboard background with crisp dark hairline border
      ctx.fillStyle = '#f5f2ea';
      ctx.fillRect(x + 4, y + 4, cellPx - 8, cellPx - 8);
      ctx.strokeStyle = 'rgba(20, 28, 38, 0.35)';
      ctx.lineWidth = 3;
      ctx.strokeRect(x + 6, y + 6, cellPx - 12, cellPx - 12);

      // Estate colour stripe at top
      ctx.fillStyle = accent;
      ctx.fillRect(x + 6, y + 6, cellPx - 12, 34);

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 20px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('BLK', x + cellPx / 2, y + 23);

      // Bold block digits
      ctx.fillStyle = '#18212d';
      ctx.font = '800 50px system-ui, -apple-system, sans-serif';
      ctx.fillText(String(sampleNums[idx]), x + cellPx / 2, y + 82);
    }
  }

  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Fetches and parses a local static `.gz` tile JSON, inspecting gzip magic bytes
 * (0x1f 0x8b) so it works whether the server sends raw gzip or Content-Encoding: gzip.
 */
async function fetchTileJson(ti: number, tj: number, signal?: AbortSignal): Promise<RawTileJson | null> {
  const url = `${TILE_BASE_URL}/${ti}_${tj}.gz`;
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;

    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length < 2) return null;

    const isGzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
    let text: string;
    if (isGzip) {
      if (typeof DecompressionStream === 'undefined') return null;
      const ds = new DecompressionStream('gzip');
      const stream = new Blob([bytes]).stream().pipeThrough(ds);
      text = await new Response(stream).text();
    } else {
      text = new TextDecoder().decode(bytes);
    }
    return JSON.parse(text) as RawTileJson;
  } catch (err) {
    if (!signal?.aborted) {
      console.debug(`HDB tile parse skipped (${ti}_${tj}):`, err);
    }
    return null;
  }
}

function parseHdbBlocksFromTile(tile: RawTileJson): ParsedHdbBlock[] {
  const out: ParsedHdbBlock[] = [];
  const buildings = tile.b;
  if (!Array.isArray(buildings)) return out;

  const ox = tile.i * TILE_SIZE;
  const oz = tile.j * TILE_SIZE;

  for (let bIdx = 0; bIdx < buildings.length; bIdx++) {
    const b = buildings[bIdx];
    const facade = b.f ?? '';
    if (!facade.startsWith('hdb')) continue;
    const h = b.h ?? 0;
    const pts = b.p;
    if (h < 14 || !pts || pts.length < 8) continue;

    const n = Math.floor(pts.length / 2);
    let cx = 0;
    let cz = 0;
    let signedArea = 0;

    for (let k = 0; k < n; k++) {
      const x0 = ox + pts[k * 2] * 0.1;
      const z0 = oz + pts[k * 2 + 1] * 0.1;
      const k2 = (k + 1) % n;
      const x1 = ox + pts[k2 * 2] * 0.1;
      const z1 = oz + pts[k2 * 2 + 1] * 0.1;
      cx += x0;
      cz += z0;
      signedArea += x0 * z1 - x1 * z0;
    }
    cx /= n;
    cz /= n;
    if (Math.abs(signedArea) * 0.5 < 160) continue;

    // Identify longest facade edge (for void-deck bays) and a crisp gable end edge (for BLK plate)
    let bestLongLen = 0;
    let longIdx = 0;
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      const dx = (pts[k2 * 2] - pts[k * 2]) * 0.1;
      const dz = (pts[k2 * 2 + 1] - pts[k * 2 + 1]) * 0.1;
      const len = Math.hypot(dx, dz);
      if (len > bestLongLen) {
        bestLongLen = len;
        longIdx = k;
      }
    }
    if (bestLongLen < 12) continue;

    const getEdgeInfo = (idx: number) => {
      const k2 = (idx + 1) % n;
      const x0 = ox + pts[idx * 2] * 0.1;
      const z0 = oz + pts[idx * 2 + 1] * 0.1;
      const x1 = ox + pts[k2 * 2] * 0.1;
      const z1 = oz + pts[k2 * 2 + 1] * 0.1;
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.max(0.01, Math.hypot(dx, dz));
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      // Compute candidate normal and orient outward away from centroid
      let nx = -dz / len;
      let nz = dx / len;
      if (nx * (mx - cx) + nz * (mz - cz) < 0) {
        nx = -nx;
        nz = -nz;
      }
      return {
        midX: mx,
        midZ: mz,
        len,
        angle: Math.atan2(dx, dz),
        outX: nx,
        outZ: nz,
      };
    };

    const longEdge = getEdgeInfo(longIdx);

    // Pick best gable/perpendicular edge (5 m to 22 m long) for the BLK number sign
    let endEdge = longEdge;
    let bestEndScore = -1;
    for (let k = 0; k < n; k++) {
      if (k === longIdx) continue;
      const cand = getEdgeInfo(k);
      if (cand.len < 5.5 || cand.len > 28) continue;
      const perp = 1 - Math.abs(cand.outX * longEdge.outX + cand.outZ * longEdge.outZ);
      const score = perp * 2 + Math.min(cand.len, 16) * 0.08;
      if (score > bestEndScore) {
        bestEndScore = score;
        endEdge = cand;
      }
    }

    const seed = hashInt(tile.i, tile.j, bIdx);
    out.push({
      cx,
      cz,
      h,
      blockNum: 101 + (seed % 790),
      paletteIdx: seed % 16,
      longMidX: longEdge.midX,
      longMidZ: longEdge.midZ,
      longLen: longEdge.len,
      longAngle: longEdge.angle,
      longOutX: longEdge.outX,
      longOutZ: longEdge.outZ,
      endMidX: endEdge.midX,
      endMidZ: endEdge.midZ,
      endAngle: endEdge.angle,
      endOutX: endEdge.outX,
      endOutZ: endEdge.outZ,
    });
  }
  return out;
}

/**
 * Streams real HDB slab/point footprints around the camera and renders grounded
 * void-deck columns, warm night void-deck ceiling strips, lift-lobby cores,
 * rooftop water tanks, and Singapore HDB BLK number plaques.
 */
export async function createHdbDepthSystem(sg: SgDebugApi): Promise<HdbDepthController> {
  const T = await sg.three();
  const scene = sg.game.scene;
  const region = sg.game.region;

  const group = new T.Group();
  group.name = 'sg-heartland-hdb-depth';
  scene.add(group);

  // 1. Void-deck concrete columns
  const pillarGeo = new T.BoxGeometry(0.62, 3.55, 0.62);
  pillarGeo.translate(0, 1.775, 0);
  const pillarMat = new T.MeshStandardMaterial({
    color: 0xd6d2c7,
    roughness: 0.88,
    metalness: 0.04,
  });
  const pillars = new T.InstancedMesh(pillarGeo, pillarMat, MAX_PILLARS);
  pillars.count = 0;
  pillars.castShadow = true;
  pillars.receiveShadow = true;
  pillars.frustumCulled = false;
  group.add(pillars);

  // 2. Warm fluorescent void-deck ceiling light strips (glow softly at night)
  const stripGeo = new T.BoxGeometry(0.32, 0.14, 3.8);
  const stripMat = new T.MeshStandardMaterial({
    color: 0xfff5dc,
    emissive: 0xffdf9e,
    emissiveIntensity: 0.35,
    roughness: 0.3,
    metalness: 0.0,
  });
  const strips = new T.InstancedMesh(stripGeo, stripMat, MAX_STRIPS);
  strips.count = 0;
  strips.frustumCulled = false;
  group.add(strips);

  // 3. Lift-lobby core portals (charcoal aluminum portal frame with warm recessed door)
  const lobbyGeo = new T.BoxGeometry(0.95, 3.35, 3.4);
  lobbyGeo.translate(0, 1.675, 0);
  const lobbyMat = new T.MeshStandardMaterial({
    color: 0x3b4450,
    emissive: 0x524228,
    emissiveIntensity: 0.15,
    roughness: 0.65,
    metalness: 0.25,
  });
  const lobbies = new T.InstancedMesh(lobbyGeo, lobbyMat, MAX_LOBBIES);
  lobbies.count = 0;
  lobbies.castShadow = true;
  lobbies.receiveShadow = true;
  lobbies.frustumCulled = false;
  group.add(lobbies);

  // 4. Rooftop HDB cylindrical water tanks
  const tankGeo = new T.CylinderGeometry(1.15, 1.15, 2.2, 10);
  tankGeo.translate(0, 1.1, 0);
  const tankMat = new T.MeshStandardMaterial({
    color: 0x9ab3c4,
    roughness: 0.72,
    metalness: 0.12,
  });
  const tanks = new T.InstancedMesh(tankGeo, tankMat, MAX_TANKS);
  tanks.count = 0;
  tanks.castShadow = true;
  tanks.receiveShadow = true;
  tanks.frustumCulled = false;
  group.add(tanks);

  // 5. HDB BLK number plaques using a 4x4 canvas texture atlas (16 distinct block designs)
  const plateTex = createBlockPlateAtlas(T);
  const plateMat = new T.MeshStandardMaterial({
    map: plateTex,
    roughness: 0.55,
    metalness: 0.05,
    emissive: 0x26241f,
    emissiveIntensity: 0.1,
  });
  // Build 16 UV-sliced geometries (one per atlas cell) and share a lightweight pool of meshes
  const cellGeos: THREE.PlaneGeometry[] = [];
  for (let idx = 0; idx < 16; idx++) {
    const col = idx % 4;
    const row = Math.floor(idx / 4);
    const geo = new T.PlaneGeometry(3.4, 3.4);
    const uv = geo.attributes.uv;
    const u0 = col * 0.25;
    const u1 = u0 + 0.25;
    const v1 = 1 - row * 0.25;
    const v0 = v1 - 0.25;
    uv.setXY(0, u0, v1);
    uv.setXY(1, u1, v1);
    uv.setXY(2, u0, v0);
    uv.setXY(3, u1, v0);
    uv.needsUpdate = true;
    cellGeos.push(geo);
  }
  const platePool: THREE.Mesh[] = [];
  for (let i = 0; i < MAX_PLATES; i++) {
    const mesh = new T.Mesh(cellGeos[i % 16], plateMat);
    mesh.visible = false;
    mesh.frustumCulled = false;
    group.add(mesh);
    platePool.push(mesh);
  }

  // Tile cache (LRU up to MAX_CACHED_TILES)
  const tileCache = new Map<string, ParsedHdbBlock[]>();
  const inflight = new Set<string>();
  const abortCtrl = new AbortController();

  let enabled = true;
  let lastCenterTile = '';
  let lastRebuildX = 1e9;
  let lastRebuildZ = 1e9;
  let dirty = false;

  // Grounding audit stats updated on each rebuild
  let auditStats: HdbGroundingAudit = {
    blocksActive: 0,
    pillars: 0,
    lobbies: 0,
    plates: 0,
    tanks: 0,
    floatingCount: 0,
    sunkenCount: 0,
  };

  const sampleGround = (x: number, z: number): number => {
    const terrainY = region.height(x, z);
    const deckY = region.world?.groundAt?.(x, z);
    return Math.max(0.2, terrainY, typeof deckY === 'number' && Number.isFinite(deckY) ? deckY : -999);
  };

  const ensureNeighborhoodTiles = (cx: number, cz: number) => {
    const ti0 = Math.floor(cx / TILE_SIZE);
    const tj0 = Math.floor(cz / TILE_SIZE);
    const centerKey = `${ti0}_${tj0}`;
    if (centerKey === lastCenterTile) return;
    lastCenterTile = centerKey;

    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const ti = ti0 + di;
        const tj = tj0 + dj;
        const key = `${ti}_${tj}`;
        if (region.have && !region.have.has(key)) continue;
        if (tileCache.has(key) || inflight.has(key)) continue;
        inflight.add(key);
        void fetchTileJson(ti, tj, abortCtrl.signal).then((raw) => {
          inflight.delete(key);
          if (abortCtrl.signal.aborted) return;
          const parsed = raw ? parseHdbBlocksFromTile(raw) : [];
          tileCache.set(key, parsed);
          if (tileCache.size > MAX_CACHED_TILES) {
            const oldestKey = tileCache.keys().next().value;
            if (typeof oldestKey === 'string') tileCache.delete(oldestKey);
          }
          dirty = true;
        });
      }
    }
  };

  const dummy = new T.Object3D();

  const rebuildInstances = (camX: number, camZ: number) => {
    const candidates: Array<{ block: ParsedHdbBlock; distSq: number }> = [];
    const maxR2 = ACTIVE_RADIUS_M * ACTIVE_RADIUS_M;

    for (const blocks of tileCache.values()) {
      for (const b of blocks) {
        const dx = b.cx - camX;
        const dz = b.cz - camZ;
        const d2 = dx * dx + dz * dz;
        if (d2 <= maxR2) {
          candidates.push({ block: b, distSq: d2 });
        }
      }
    }

    candidates.sort((a, b) => a.distSq - b.distSq);

    let pCount = 0;
    let sCount = 0;
    let lCount = 0;
    let tCount = 0;
    let plCount = 0;
    let floatingCount = 0;
    let sunkenCount = 0;

    for (const { block } of candidates) {
      if (plCount >= MAX_PLATES && pCount >= MAX_PILLARS) break;

      const baseGround = sampleGround(block.longMidX, block.longMidZ);
      const centerGround = sampleGround(block.cx, block.cz);

      // Edge tangent vector along the longest facade
      const dirX = Math.sin(block.longAngle);
      const dirZ = Math.cos(block.longAngle);

      // A. Void-deck concrete columns & ceiling light strips along the longest facade
      const usableLen = Math.min(block.longLen - 3, 52);
      if (usableLen >= 10 && pCount + 3 <= MAX_PILLARS) {
        const bays = Math.max(2, Math.min(7, Math.floor(usableLen / 7.5)));
        const step = usableLen / bays;
        const startOffset = -usableLen * 0.5;

        for (let bIdx = 0; bIdx <= bays && pCount < MAX_PILLARS; bIdx++) {
          const along = startOffset + bIdx * step;
          const px = block.longMidX + dirX * along + block.longOutX * 0.34;
          const pz = block.longMidZ + dirZ * along + block.longOutZ * 0.34;
          const py = sampleGround(px, pz);
          const delta = py - baseGround;
          if (Math.abs(delta) > 3.0) continue;

          // Sink base 0.12 m cleanly into pavement to prevent micro-gaps on slopes
          const placedY = py - 0.12;
          if (placedY > py + 0.08) floatingCount++;
          if (placedY < py - 0.65) sunkenCount++;

          dummy.position.set(px, placedY, pz);
          dummy.rotation.set(0, block.longAngle, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          pillars.setMatrixAt(pCount++, dummy.matrix);

          if (bIdx < bays && sCount < MAX_STRIPS) {
            const smx = block.longMidX + dirX * (along + step * 0.5) + block.longOutX * 0.42;
            const smz = block.longMidZ + dirZ * (along + step * 0.5) + block.longOutZ * 0.42;
            const spy = sampleGround(smx, smz);
            dummy.position.set(smx, spy + 3.22, smz);
            dummy.rotation.set(0, block.longAngle, 0);
            dummy.scale.set(1, 1, Math.min(1.15, (step - 1.2) / 3.8));
            dummy.updateMatrix();
            strips.setMatrixAt(sCount++, dummy.matrix);
          }
        }
      }

      // B. Lift-lobby core portal centered on the main facade
      if (lCount < MAX_LOBBIES) {
        const lx = block.longMidX + block.longOutX * 0.35;
        const lz = block.longMidZ + block.longOutZ * 0.35;
        const ly = sampleGround(lx, lz) - 0.1;
        dummy.position.set(lx, ly, lz);
        dummy.rotation.set(0, block.longAngle, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        lobbies.setMatrixAt(lCount++, dummy.matrix);
      }

      // C. Paired rooftop HDB cylindrical water tanks
      if (tCount + 2 <= MAX_TANKS) {
        const roofY = centerGround + block.h - 0.15;
        for (const side of [-1.45, 1.45]) {
          const tx = block.cx + dirX * side;
          const tz = block.cz + dirZ * side;
          dummy.position.set(tx, roofY, tz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          tanks.setMatrixAt(tCount++, dummy.matrix);
        }
      }

      // D. Iconic HDB BLK number plaque mounted proudly near the top of the gable end wall
      if (plCount < MAX_PLATES) {
        const mesh = platePool[plCount++];
        mesh.geometry = cellGeos[block.paletteIdx % 16];
        const px = block.endMidX + block.endOutX * 0.36;
        const pz = block.endMidZ + block.endOutZ * 0.36;
        const py = centerGround + Math.max(8, block.h - 3.6);
        mesh.position.set(px, py, pz);
        mesh.rotation.set(0, Math.atan2(block.endOutX, block.endOutZ), 0);
        mesh.visible = true;
      }
    }

    for (let i = plCount; i < platePool.length; i++) {
      platePool[i].visible = false;
    }

    pillars.count = pCount;
    pillars.instanceMatrix.needsUpdate = true;
    strips.count = sCount;
    strips.instanceMatrix.needsUpdate = true;
    lobbies.count = lCount;
    lobbies.instanceMatrix.needsUpdate = true;
    tanks.count = tCount;
    tanks.instanceMatrix.needsUpdate = true;

    auditStats = {
      blocksActive: candidates.length,
      pillars: pCount,
      lobbies: lCount,
      plates: plCount,
      tanks: tCount,
      floatingCount,
      sunkenCount,
    };

    lastRebuildX = camX;
    lastRebuildZ = camZ;
    dirty = false;
  };

  return {
    update: (camPos, night) => {
      if (!enabled || camPos.y > HIDE_ABOVE_ALT_M) {
        group.visible = false;
        return;
      }
      group.visible = true;

      // Boost warm fluorescent void-deck lighting smoothly at dusk & night
      const nightGlow = Math.max(0, Math.min(1, night));
      stripMat.emissiveIntensity = 0.25 + nightGlow * 2.6;
      lobbyMat.emissiveIntensity = 0.08 + nightGlow * 0.85;
      plateMat.emissiveIntensity = 0.06 + nightGlow * 0.55;

      ensureNeighborhoodTiles(camPos.x, camPos.z);

      const movedSq =
        (camPos.x - lastRebuildX) * (camPos.x - lastRebuildX) +
        (camPos.z - lastRebuildZ) * (camPos.z - lastRebuildZ);
      if (dirty || movedSq > 55 * 55) {
        rebuildInstances(camPos.x, camPos.z);
      }
    },
    setEnabled: (on) => {
      enabled = on;
      group.visible = on;
    },
    auditGrounding: () => ({ ...auditStats }),
    dispose: () => {
      abortCtrl.abort();
      scene.remove(group);
      pillarGeo.dispose();
      pillarMat.dispose();
      stripGeo.dispose();
      stripMat.dispose();
      lobbyGeo.dispose();
      lobbyMat.dispose();
      tankGeo.dispose();
      tankMat.dispose();
      plateTex.dispose();
      plateMat.dispose();
      for (const g of cellGeos) g.dispose();
    },
  };
}
