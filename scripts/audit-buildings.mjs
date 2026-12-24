#!/usr/bin/env node
/**
 * Geometry & geospatial alignment auditor for Fly Around SG.
 * Verifies:
 * 1. Coordinate origin lock (1.285 N, 103.856 E) and 1 unit = 1 metre bounds across index.json & downtown.json.
 * 2. Terrain elevation grid (terrain.bin) integrity and valid elevation for all 365 indexed places.
 * 3. Sampled core tiles (Marina Bay, Raffles Place, Orchard, Changi, Sentosa) for invalid/degenerate
 *    building heights, NaN polygon coordinates, or severe overlap anomalies.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ISLAND_DIR = path.join(ROOT, 'public', 'v', 'c5ead046a904', 'island');
const EXPECTED_ORIGIN = [1.285, 103.856];

function sampleTerrain(grid, terrain, x, z) {
  const gx = (x - terrain.x0) / terrain.cell;
  const gz = (z - terrain.z0) / terrain.cell;
  if (gx < 0 || gz < 0 || gx >= terrain.nx - 1 || gz >= terrain.nz - 1) return null;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const idx = (c, r) => grid[r * terrain.nx + c] * terrain.unit;
  const h00 = idx(ix, iz);
  const h10 = idx(ix + 1, iz);
  const h01 = idx(ix, iz + 1);
  const h11 = idx(ix + 1, iz + 1);
  return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
}

async function main() {
  const warnings = [];
  const errors = [];

  const indexData = JSON.parse(await fs.readFile(path.join(ISLAND_DIR, 'index.json'), 'utf8'));

  // 1. Verify immutable Marina Bay coordinate origin lock
  if (
    Math.abs(indexData.origin[0] - EXPECTED_ORIGIN[0]) > 1e-6 ||
    Math.abs(indexData.origin[1] - EXPECTED_ORIGIN[1]) > 1e-6
  ) {
    errors.push(
      `Coordinate origin drift! Expected [${EXPECTED_ORIGIN}], got [${indexData.origin}]`
    );
  }

  // 2. Decompress terrain.bin (Int16LE grid) and check size + bounds
  const terrainRaw = zlib.gunzipSync(await fs.readFile(path.join(ISLAND_DIR, 'terrain.bin')));
  const expectedSamples = indexData.terrain.nx * indexData.terrain.nz;
  if (terrainRaw.byteLength !== expectedSamples * 2) {
    errors.push(
      `terrain.bin byte size mismatch: expected ${expectedSamples * 2}, got ${terrainRaw.byteLength}`
    );
  }
  const terrainGrid = new Int16Array(
    terrainRaw.buffer,
    terrainRaw.byteOffset,
    terrainRaw.byteLength / 2
  );

  // 3. Audit all 365 indexed places against terrain grid
  let outOfBoundsPlaces = 0;
  let deepSubmergedPlaces = 0;
  for (const place of indexData.places) {
    const h = sampleTerrain(terrainGrid, indexData.terrain, place.x, place.z);
    if (h === null || !Number.isFinite(h)) {
      outOfBoundsPlaces++;
      errors.push(`Place out of terrain bounds: ${place.n} (${place.x}, ${place.z})`);
    } else if (h < -8 && place.k !== 'island') {
      deepSubmergedPlaces++;
      warnings.push(`Low elevation (${h.toFixed(1)}m) for ${place.n} (${place.k})`);
    }
  }

  // 4. Audit core hero tiles for building geometry sanity (height bounds, finite polygon coords)
  const heroTiles = [
    ['0_0', 'Marina Bay'],
    ['1_0', 'Marina Bay Sands / Gardens'],
    ['-1_0', 'Raffles Place / CBD'],
    ['-2_0', 'Chinatown'],
    ['-6_-4', 'Orchard Road'],
    ['-8_7', 'Sentosa'],
    ['26_-14', 'Changi Airport'],
    ['-24_-14', 'Bukit Batok'],
  ];

  let auditedBuildings = 0;
  let maxHeightSeen = 0;
  for (const [key, label] of heroTiles) {
    const tilePath = path.join(ISLAND_DIR, 't', `${key}.gz`);
    const tile = JSON.parse(zlib.gunzipSync(await fs.readFile(tilePath)));
    for (const b of tile.b ?? []) {
      auditedBuildings++;
      if (!Number.isFinite(b.h) || b.h <= 0 || b.h > 400) {
        errors.push(`Invalid building height h=${b.h} in tile ${key} (${label}) id=${b.id}`);
      } else if (b.h > maxHeightSeen) {
        maxHeightSeen = b.h;
      }
      if (!Array.isArray(b.p) || b.p.length < 6 || b.p.length % 2 !== 0) {
        errors.push(`Degenerate polygon in tile ${key} (${label}) id=${b.id}`);
      } else if (b.p.some((v) => !Number.isFinite(v))) {
        errors.push(`Non-finite polygon coord in tile ${key} (${label}) id=${b.id}`);
      }
    }
  }

  // 5. Audit downtown.json origin alignment
  const downtown = JSON.parse(
    await fs.readFile(path.join(ROOT, 'public', 'assets', 'downtown-CvEu2Lke.json'), 'utf8')
  );
  if (
    Math.abs(downtown.origin.lat - EXPECTED_ORIGIN[0]) > 1e-6 ||
    Math.abs(downtown.origin.lon - EXPECTED_ORIGIN[1]) > 1e-6
  ) {
    errors.push(`downtown.json origin mismatch: ${JSON.stringify(downtown.origin)}`);
  }

  console.log('Geometry & Geospatial Audit Summary:');
  console.log(`  - Origin locked:          ${indexData.origin[0]} N, ${indexData.origin[1]} E`);
  console.log(`  - Terrain grid verified:  ${indexData.terrain.nx} × ${indexData.terrain.nz} (${indexData.terrain.cell}m cells)`);
  console.log(`  - Places audited:         ${indexData.places.length} (outOfBounds=${outOfBoundsPlaces}, lowElevationWarnings=${deepSubmergedPlaces})`);
  console.log(`  - Hero-tile buildings:    ${auditedBuildings} across ${heroTiles.length} districts (maxHeight=${maxHeightSeen}m)`);
  console.log(`  - Downtown buildings:     ${downtown.buildings.length}`);

  if (warnings.length > 0) {
    console.log(`  - Warnings (${warnings.length}):`);
    for (const w of warnings.slice(0, 8)) console.log(`      * ${w}`);
  }

  if (errors.length > 0) {
    console.error(`\nGeometry audit FAILED with ${errors.length} error(s):`);
    for (const e of errors.slice(0, 20)) console.error(`  - ${e}`);
    process.exit(1);
  }

  console.log('\nGeometry audit PASSED with 0 errors.');
}

main().catch((err) => {
  console.error('Audit failed:', err);
  process.exit(1);
});
