#!/usr/bin/env node
/**
 * Mirrors all static assets from https://flyaroundsg.vercel.app into ./public/
 * so Fly Around SG runs 100% offline/locally with zero external API calls.
 *
 * Usage:
 *   node scripts/mirror-assets.mjs           # Download missing assets & sanitize engine
 *   node scripts/mirror-assets.mjs --verify  # Verify exact file counts, gzip headers, and sanitization
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ORIGIN = 'https://flyaroundsg.vercel.app';
const ISLAND_V = 'c5ead046a904';
const TEX_V = '53ecde80944c';
const CONCURRENCY = 20;
const MAX_RETRIES = 3;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

const ISLAND_GLOBALS = [
  `/v/${ISLAND_V}/island/index.json`,
  `/v/${ISLAND_V}/island/terrain.bin`,
  `/v/${ISLAND_V}/island/working.bin`,
  `/v/${ISLAND_V}/island/zones.bin`,
  `/v/${ISLAND_V}/island/signs.bin`,
  `/v/${ISLAND_V}/island/far.bin`,
  `/v/${ISLAND_V}/island/base.webp`,
  `/v/${ISLAND_V}/island/s/base.webp`,
];

const DESKTOP_TEXTURES = [
  'bark.webp',
  'leaves.webp',
  'shophouse-m.webp',
  'shophouse-s.webp',
  'surf-c.webp',
  'surf-n.webp',
  'wall-c.webp',
  'wall-n.webp',
  'win.webp',
  'sky-kloofendal.webp',
  'sky-dusk.webp',
  'sky-wasteland.webp',
  'sky-cumulus.webp',
  'sky-sunflowers.webp',
].map((f) => `/v/${TEX_V}/tex/${f}`);

// Verified exact 10 mobile half-res textures served by live build (4 textures are shared desktop/mobile)
const MOBILE_TEXTURES = [
  'bark.webp',
  'shophouse-m.webp',
  'shophouse-s.webp',
  'surf-c.webp',
  'surf-n.webp',
  'sky-kloofendal.webp',
  'sky-dusk.webp',
  'sky-wasteland.webp',
  'sky-cumulus.webp',
  'sky-sunflowers.webp',
].map((f) => `/v/${TEX_V}/tex/s/${f}`);

const OPEN_HOURS = [
  0, 6.6, 6.9, 7.2, 7.7, 8.5, 10, 12, 14, 16, 17.5, 18.3, 18.8, 19.1, 19.35, 19.7, 21,
];
const OPEN_STILLS = ['wide', 'tall'].flatMap((orient) =>
  OPEN_HOURS.map((h) => `/open/${orient}-${h}.webp`)
);

const MENU_THUMBS = [
  'marina-bay',
  'raffles-place',
  'orchard-road',
  'chinatown',
  'sentosa',
  'east-coast',
  'toa-payoh',
  'changi',
  'macritchie',
  'dawn',
  'morning',
  'midday',
  'afternoon',
  'sunset',
  'dusk',
  'night',
  'late',
].map((id) => `/menu/${id}.webp`);

const AREA_JSONS = [
  '/assets/downtown-CvEu2Lke.json',
  '/assets/downtown.terrain-ZLs0hW6P.json',
  '/assets/marinabay-BNeUDAej.json',
  '/assets/raffles-DVkT6Biu.json',
];

const CORE_CHUNKS = [
  '/assets/index-Deh_cC_m.js',
  '/assets/index-DTj1a631.css',
  '/assets/tile.worker-Do_qUt3a.js',
  '/assets/build-B1QPZDLv.js',
];

const EXCLUDED_CHUNKS = new Set(['google-BXBRTqIP.js']);

function toLocalPath(urlPath) {
  return path.join(PUBLIC_DIR, urlPath.replace(/^\/+/, ''));
}

async function fileSize(filePath) {
  try {
    const st = await fs.stat(filePath);
    return st.size;
  } catch {
    return -1;
  }
}

async function fetchWithRetry(urlPath) {
  const url = `${ORIGIN}${urlPath}`;
  let lastErr;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} for ${urlPath}`);
        err.status = res.status;
        throw err;
      }
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      lastErr = err;
      if (err.status === 404) throw err;
      if (attempt < MAX_RETRIES) {
        await new Promise((r) => setTimeout(r, 300 * attempt));
      }
    }
  }
  throw lastErr;
}

async function downloadFile(urlPath, { force = false } = {}) {
  const dest = toLocalPath(urlPath);
  if (!force && (await fileSize(dest)) > 0) {
    return { urlPath, status: 'cached', bytes: await fileSize(dest) };
  }
  const buf = await fetchWithRetry(urlPath);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, buf);
  return { urlPath, status: 'downloaded', bytes: buf.length };
}

async function runPool(items, worker, concurrency = CONCURRENCY) {
  const results = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, next));
  return results;
}

/**
 * Discovers all lazy-loaded JS chunks referenced by the engine and its transitive chunks,
 * excluding google-BXBRTqIP.js.
 */
async function discoverJsChunks() {
  const queue = [...CORE_CHUNKS.filter((p) => p.endsWith('.js'))];
  const seen = new Set(queue);

  while (queue.length > 0) {
    const current = queue.shift();
    await downloadFile(current);
    const code = await fs.readFile(toLocalPath(current), 'utf8');

    // Match __vite__mapDeps entries ("assets/foo-HASH.js") and relative ESM imports ("./foo-HASH.js")
    const matches = [
      ...code.matchAll(/["'`]assets\/([A-Za-z0-9_.-]+\.js)["'`]/g),
      ...code.matchAll(/["'`]\.\/([A-Za-z0-9_.-]+\.js)["'`]/g),
    ];

    for (const m of matches) {
      const fname = m[1];
      if (EXCLUDED_CHUNKS.has(fname)) continue;
      const assetPath = `/assets/${fname}`;
      if (!seen.has(assetPath)) {
        seen.add(assetPath);
        queue.push(assetPath);
      }
    }
  }

  return [...seen].sort();
}

/**
 * Surgically removes Vercel Web Analytics and the dormant Google 3D Tiles chunk import
 * from public/assets/index-Deh_cC_m.js while preserving 100% of gameplay, UI, query params, and window.__sg.
 */
async function sanitizeMainBundle() {
  const target = toLocalPath('/assets/index-Deh_cC_m.js');
  let code = await fs.readFile(target, 'utf8');
  let changed = false;

  // 1. Strip Vercel Analytics script injector (keep valid empty block after if(...))
  const vercelRe =
    /,!\/\^\(localhost\|\[\\d\.\]\+\|\\\[\.\*\\\]\)\$\/\.test\(location\.hostname\)\)\{let e=window;e\.va\?\?=\(\.\.\.t\)=>\{\(e\.vaq\?\?=\[\]\)\.push\(t\)\};let t=document\.createElement\(`script`\);t\.defer=!0,t\.src=`\/_vercel\/insights\/script\.js`,document\.head\.append\(t\)\}/;
  if (vercelRe.test(code)) {
    code = code.replace(vercelRe, '){}');
    changed = true;
  } else if (code.includes('_vercel/insights')) {
    throw new Error('Could not match expected Vercel Analytics block in index-Deh_cC_m.js');
  }

  // 2. Replace toggleGoogle() dynamic import of google-BXBRTqIP.js with a clean local stub
  const googleRe =
    /async toggleGoogle\(\)\{let e=await G\(\(\)=>import\(`\.\/google-BXBRTqIP\.js`\),\[\]\);[\s\S]*?return`Google 3D Tiles`\}/;
  if (googleRe.test(code)) {
    code = code.replace(
      googleRe,
      'async toggleGoogle(){return`Google 3D Tiles disabled in local build`}'
    );
    changed = true;
  } else if (code.includes('google-BXBRTqIP')) {
    throw new Error('Could not match expected toggleGoogle() block in index-Deh_cC_m.js');
  }

  if (changed) {
    await fs.writeFile(target, code, 'utf8');
  }

  // Ensure dormant google chunk does not exist on disk
  for (const excluded of EXCLUDED_CHUNKS) {
    await fs.rm(toLocalPath(`/assets/${excluded}`), { force: true });
  }
}

async function loadTilePaths() {
  const indexPath = toLocalPath(`/v/${ISLAND_V}/island/index.json`);
  const indexData = JSON.parse(await fs.readFile(indexPath, 'utf8'));
  const tiles = indexData.tiles.map(([i, j]) => `/v/${ISLAND_V}/island/t/${i}_${j}.gz`);
  return { indexData, tiles };
}

async function mirrorAll() {
  console.log('1/5 Downloading island globals, textures, stills, menu thumbs, and JSONs…');
  const staticList = [
    ...ISLAND_GLOBALS,
    ...DESKTOP_TEXTURES,
    ...MOBILE_TEXTURES,
    ...OPEN_STILLS,
    ...MENU_THUMBS,
    '/share.jpg',
    ...AREA_JSONS,
    '/assets/index-DTj1a631.css',
  ];

  const staticRes = await runPool(staticList, (p) => downloadFile(p));
  const staticBytes = staticRes.reduce((acc, r) => acc + r.bytes, 0);
  console.log(
    `    Static non-tile assets: ${staticRes.length} files (${(staticBytes / 1024 / 1024).toFixed(2)} MB)`
  );

  console.log('2/5 Discovering and downloading engine & landmark JS chunks…');
  const jsChunks = await discoverJsChunks();
  console.log(`    JS chunks mirrored: ${jsChunks.length} (google-BXBRTqIP.js excluded)`);

  console.log('3/5 Sanitizing main engine bundle (removing Google 3D Tiles & Vercel Analytics)…');
  await sanitizeMainBundle();

  console.log('4/5 Mirroring all island tiles listed in index.json…');
  const { tiles } = await loadTilePaths();
  let done = 0;
  let downloaded = 0;
  let cached = 0;
  let totalTileBytes = 0;

  await runPool(
    tiles,
    async (tileUrl) => {
      const res = await downloadFile(tileUrl);
      done++;
      totalTileBytes += res.bytes;
      if (res.status === 'downloaded') downloaded++;
      else cached++;
      if (done % 500 === 0 || done === tiles.length) {
        process.stdout.write(
          `\r    Tiles: ${done}/${tiles.length} (new: ${downloaded}, cached: ${cached}, ${(totalTileBytes / 1024 / 1024).toFixed(2)} MB)`
        );
      }
      return res;
    },
    CONCURRENCY
  );
  process.stdout.write('\n');

  console.log('5/5 Running full integrity verification…');
  await verifyAll();
}

async function verifyAll() {
  const errors = [];

  const requiredStatic = [
    ...ISLAND_GLOBALS,
    ...DESKTOP_TEXTURES,
    ...MOBILE_TEXTURES,
    ...OPEN_STILLS,
    ...MENU_THUMBS,
    '/share.jpg',
    ...AREA_JSONS,
    ...CORE_CHUNKS,
  ];

  let totalBytes = 0;
  let verifiedFiles = 0;

  for (const urlPath of requiredStatic) {
    const sz = await fileSize(toLocalPath(urlPath));
    if (sz <= 0) {
      errors.push(`Missing or empty file: ${urlPath}`);
    } else {
      totalBytes += sz;
      verifiedFiles++;
    }
  }

  // Verify index.json + all listed tiles
  let tileCount = 0;
  try {
    const { indexData, tiles } = await loadTilePaths();
    if (indexData.buildings !== 126846 || indexData.places.length !== 365) {
      errors.push(
        `Unexpected index.json counts: buildings=${indexData.buildings}, places=${indexData.places.length}`
      );
    }
    for (const tileUrl of tiles) {
      const sz = await fileSize(toLocalPath(tileUrl));
      if (sz <= 0) {
        errors.push(`Missing or empty tile: ${tileUrl}`);
      } else {
        totalBytes += sz;
        tileCount++;
      }
    }
  } catch (err) {
    errors.push(`Failed to read/parse index.json: ${err.message}`);
  }

  // Verify every chunk referenced in index-Deh_cC_m.js exists (and google is excluded)
  const mainPath = toLocalPath('/assets/index-Deh_cC_m.js');
  try {
    execFileSync(process.execPath, ['--check', mainPath], { stdio: 'pipe' });
  } catch (err) {
    errors.push(`Syntax check failed for index-Deh_cC_m.js: ${err.stderr?.toString() || err.message}`);
  }
  const mainCode = await fs.readFile(mainPath, 'utf8');
  if (mainCode.includes('_vercel/insights')) {
    errors.push('Sanitization failed: _vercel/insights still present in index-Deh_cC_m.js');
  }
  if (mainCode.includes('google-BXBRTqIP')) {
    errors.push('Sanitization failed: google-BXBRTqIP still referenced in index-Deh_cC_m.js');
  }
  if ((await fileSize(toLocalPath('/assets/google-BXBRTqIP.js'))) !== -1) {
    errors.push('Excluded chunk google-BXBRTqIP.js is present in public/assets/');
  }

  const chunkMatches = [
    ...mainCode.matchAll(/["'`]assets\/([A-Za-z0-9_.-]+\.js)["'`]/g),
    ...mainCode.matchAll(/["'`]\.\/([A-Za-z0-9_.-]+\.js)["'`]/g),
  ];
  const uniqueChunks = [...new Set(chunkMatches.map((m) => m[1]))].sort();
  for (const fname of uniqueChunks) {
    const p = `/assets/${fname}`;
    const sz = await fileSize(toLocalPath(p));
    if (sz <= 0) {
      errors.push(`Missing referenced JS chunk: ${p}`);
    } else if (!requiredStatic.includes(p)) {
      totalBytes += sz;
      verifiedFiles++;
    }
  }

  // Verify gzip magic bytes on global binaries + sample tiles
  const gzChecks = [
    `/v/${ISLAND_V}/island/terrain.bin`,
    `/v/${ISLAND_V}/island/working.bin`,
    `/v/${ISLAND_V}/island/zones.bin`,
    `/v/${ISLAND_V}/island/signs.bin`,
    `/v/${ISLAND_V}/island/far.bin`,
    `/v/${ISLAND_V}/island/t/0_0.gz`,
    `/v/${ISLAND_V}/island/t/-1_0.gz`,
  ];
  for (const gzPath of gzChecks) {
    const fd = await fs.open(toLocalPath(gzPath), 'r');
    const hdr = Buffer.alloc(2);
    await fd.read(hdr, 0, 2, 0);
    await fd.close();
    if (hdr[0] !== 0x1f || hdr[1] !== 0x8b) {
      errors.push(`Invalid gzip header on ${gzPath}`);
    }
  }

  // Verify area JSONs parse cleanly
  for (const jsonPath of AREA_JSONS) {
    try {
      JSON.parse(await fs.readFile(toLocalPath(jsonPath), 'utf8'));
    } catch (err) {
      errors.push(`Invalid JSON in ${jsonPath}: ${err.message}`);
    }
  }

  if (errors.length > 0) {
    console.error(`\nAsset verification FAILED with ${errors.length} issue(s):`);
    for (const e of errors.slice(0, 25)) console.error(`  - ${e}`);
    process.exit(1);
  }

  console.log('\nAsset verification PASSED:');
  console.log(`  - Non-tile static files + chunks: ${verifiedFiles}`);
  console.log(`  - Island tiles (.gz):             ${tileCount}`);
  console.log(`  - Referenced landmark/lib chunks: ${uniqueChunks.length}`);
  console.log(`  - Total mirrored size:            ${(totalBytes / 1024 / 1024).toFixed(2)} MB`);
  console.log('  - Google 3D Tiles & Vercel Analytics: stripped & verified absent');
}

const isVerifyOnly = process.argv.includes('--verify');
try {
  if (isVerifyOnly) {
    await verifyAll();
  } else {
    await mirrorAll();
  }
} catch (err) {
  console.error(err);
  process.exit(1);
}
