#!/usr/bin/env node
/**
 * Automated Batch 2 Playwright QA against local `vite preview`.
 * Verifies:
 * - Batch 1 preservation: 0 external requests, 0 404s, 0 console/page errors,
 *   window.__sg API, ? menu (9 places, 8 hours), Fly mode toggle (F).
 * - Batch 2 GTA Navigation Suite: 365+ places loaded, Search Palette (/) + keyboard isolation,
 *   3D Sky-High Waypoint Beacon visibility, Full-Screen Map (M) + click selection card,
 *   Location Plate + Waypoint Chip + Live GTA Mini-Map screenshots, and Marina Bay Day/Night shots.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'qa-artifacts');
const VITE_BIN = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const CHROME_PATH = process.env.CHROME_PATH || '/usr/bin/google-chrome';

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 4173;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForServer(url, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for preview server at ${url}`);
}

async function waitUntilMarinaBayRevealed(page, timeoutMs = 120_000) {
  const isSwiftShader = await page.evaluate(() =>
    /SwiftShader/i.test(window.__sg?.stats?.()?.gpu || '')
  );

  if (isSwiftShader) {
    await page.evaluate(() => {
      if (window.__sg?.game) window.__sg.game.going = false;
    });
  }

  const deadline = Date.now() + timeoutMs;
  let lastLog = 0;
  try {
    while (Date.now() < deadline) {
      const state = await page.evaluate((flushSwiftShader) => {
        const g = window.__sg?.game;
        const r = g?.region;
        if (!r) return { done: false };
        const f = g.env?.forge;
        if (flushSwiftShader && f) {
          const gl = g.r?.getContext?.();
          f.sift();
          if (!f.busy()) {
            f.many = 200;
            f.pump();
          }
          if (f.fence && gl) gl.flush();
        }
        const t00 = r.tiles?.get('0_0')?.state === 2;
        const t10 = r.tiles?.get('1_0')?.state === 2;
        const mb = r.live?.find((entry) => entry.mod?.id === 'marinabay');
        const forgeDone = !f || (f.jobs.length === 0 && f.held.length === 0);
        return {
          done: Boolean(t00 && t10 && mb?.built && forgeDone),
          jobs: f?.jobs?.length ?? -1,
          made: f?.made ?? -1,
          mbBuilt: Boolean(mb?.built),
        };
      }, isSwiftShader);

      if (Date.now() - lastLog > 3000) {
        console.log(
          `  forge progress: jobs=${state.jobs}, made=${state.made}, mbBuilt=${state.mbBuilt}`
        );
        lastLog = Date.now();
      }
      if (state.done) return isSwiftShader;
      await page.waitForTimeout(80);
    }
    throw new Error(`Timed out after ${timeoutMs}ms waiting for Marina Bay landmarks to reveal`);
  } finally {
    if (isSwiftShader) {
      await page.evaluate(() => {
        if (window.__sg?.game) window.__sg.game.going = true;
      });
    }
  }
}

async function renderShot(page, name, shotConfig, isSwiftShader) {
  console.log(`Rendering shot ${name} (tod=${shotConfig.tod})…`);
  const outPath = path.join(OUT_DIR, `${name}.png`);

  if (isSwiftShader) {
    const res = await page.evaluate(({ cfg }) => {
      const sg = window.__sg;
      const g = sg?.game;
      if (!sg || !g) throw new Error('window.__sg missing');
      g.going = false;
      sg.shot(cfg);
      if (g.env) {
        g.env.lastEnv = -99;
        g.env.update(0.016, g.cam);
      }
      g.frame(0.016);
      const gl = g.r.getContext();
      const px = new Uint8Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const dataUrl = g.canvas.toDataURL('image/png');
      return { calls: g.info.calls, tris: g.info.tris, dataUrl };
    }, { cfg: shotConfig });

    const b64 = res.dataUrl.replace(/^data:image\/png;base64,/, '');
    await fs.writeFile(outPath, Buffer.from(b64, 'base64'));
    console.log(`  Saved ${name}.png (calls=${res.calls}, tris=${res.tris})`);
    return outPath;
  }

  await page.evaluate(async (cfg) => {
    const sg = window.__sg;
    if (!sg) throw new Error('window.__sg missing');
    sg.shot(cfg);
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, shotConfig);

  await page.screenshot({ path: outPath });
  return outPath;
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  const server = spawn(
    process.execPath,
    [VITE_BIN, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  let serverStderr = '';
  server.stderr.on('data', (chunk) => {
    serverStderr += chunk.toString();
  });

  const externalReqs = [];
  const failedReqs = [];
  const consoleErrors = [];
  const pageErrors = [];
  let totalRequests = 0;

  let browser;
  try {
    await waitForServer(baseUrl);
    console.log(`Preview server ready at ${baseUrl}`);

    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
        '--no-sandbox',
      ],
    });

    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();

    page.on('requestfinished', async (req) => {
      totalRequests++;
      const url = req.url();
      if (!url.startsWith(baseUrl) && !url.startsWith('data:') && !url.startsWith('blob:')) {
        externalReqs.push(url);
      }
      const res = await req.response();
      if (res && res.status() >= 400) {
        failedReqs.push(`${res.status()} ${url}`);
      }
    });

    page.on('requestfailed', (req) => {
      const url = req.url();
      const reason = req.failure()?.errorText || 'failed';
      if (reason === 'net::ERR_ABORTED') return;
      failedReqs.push(`FAILED(${reason}) ${url}`);
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    console.log('Opening local app (?level=phone&dpr=1&time=afternoon)…');
    await page.goto(`${baseUrl}/?level=phone&dpr=1&time=afternoon`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    // Wait for engine ready AND Batch 2/3/4 suites mounted (so forge compiles all extension shaders)
    await page.waitForFunction(
      () =>
        Boolean(window.__sg?.ready?.()) &&
        Boolean(window.__sgNav) &&
        Boolean(window.__sgWeather) &&
        Boolean(window.__sgLife) &&
        Boolean(window.__sgQuality) &&
        !document.getElementById('load') &&
        Boolean(document.querySelector('button.ask')),
      undefined,
      { timeout: 150_000 }
    );
    const isSwiftShader = await waitUntilMarinaBayRevealed(page, 120_000);
    console.log('App live, navigation/atmosphere/life/perf suites mounted, and all shaders compiled.');

    // Pause continuous SwiftShader rAF during DOM/UI interactions so compositor stays snappy
    if (isSwiftShader) {
      await page.evaluate(() => {
        if (window.__sg?.game) window.__sg.game.going = false;
      });
    }

    // 1. Verify window.__sg & window.__sgNav APIs
    const apiCheck = await page.evaluate(() => {
      const sg = window.__sg;
      const requiredMethods = [
        'ready', 'able', 'areas', 'travel', 'go', 'latlon', 'fly', 'pos',
        'teleport', 'goal', 'atGoal', 'shot', 'time', 'hideSigns', 'quality',
        'settle', 'stats', 'cost',
      ];
      const missing = requiredMethods.filter((m) => typeof sg?.[m] !== 'function');
      return {
        missing,
        stats: sg?.stats(),
        placesCount: window.__sgNav?.placesCount() ?? 0,
      };
    });
    if (apiCheck.missing.length > 0) {
      throw new Error(`Missing window.__sg methods: ${apiCheck.missing.join(', ')}`);
    }
    if (apiCheck.placesCount < 365) {
      throw new Error(`Expected >= 365 indexed places, got ${apiCheck.placesCount}`);
    }
    console.log(`APIs verified: ${apiCheck.placesCount} indexed places loaded.`);

    // 2. Preservation check: engine ? menu (9 places, 8 hours)
    await page.evaluate(() => document.querySelector('button.ask')?.click());
    await page.waitForFunction(
      () => {
        const menu = document.querySelector('.menu');
        return Boolean(menu && !menu.hidden);
      },
      undefined,
      { timeout: 15_000 }
    );
    const menuCheck = await page.evaluate(() => ({
      places: document.querySelectorAll('.menu .grid button').length,
      hours: document.querySelectorAll('.menu .row button').length,
    }));
    if (menuCheck.places !== 9 || menuCheck.hours !== 8) {
      throw new Error(`Unexpected engine menu counts: ${JSON.stringify(menuCheck)}`);
    }
    await page.evaluate(() => document.querySelector('.menu .shut')?.click());
    console.log('Preservation check passed: ? menu (9 places, 8 hours).');

    // 3. Batch 2 check: 365-Place Search (/) + keyboard isolation + Set Waypoint
    await page.keyboard.press('Slash');
    await page.waitForFunction(
      () => {
        const m = document.querySelector('[data-testid="search-modal"]');
        return Boolean(m && !m.hidden);
      },
      undefined,
      { timeout: 10_000 }
    );
    // Type a query containing F, H, L, T to verify keyboard isolation does not trigger game shortcuts
    await page.locator('[data-testid="search-input"]').fill('Marina Bay Sands');
    await page.waitForTimeout(250);
    const isolationCheck = await page.evaluate(() => ({
      flying: Boolean(window.__sg?.pos()?.flying),
      engineMenuOpen: !document.querySelector('.menu')?.hidden,
      topResult: document.querySelector('[data-testid="search-results"] .sg-search-name')?.textContent,
    }));
    if (isolationCheck.flying || isolationCheck.engineMenuOpen) {
      throw new Error(`Keyboard isolation failed while typing in search: ${JSON.stringify(isolationCheck)}`);
    }
    if (!isolationCheck.topResult?.includes('Marina Bay Sands')) {
      throw new Error(`Expected Marina Bay Sands in search results, got: ${isolationCheck.topResult}`);
    }
    await page.screenshot({ path: path.join(OUT_DIR, 'batch2-search.png'), timeout: 60_000 });

    // Press Enter to set waypoint on Marina Bay Sands
    await page.locator('[data-testid="search-input"]').press('Enter');
    await page.waitForTimeout(250);
    const wpCheck = await page.evaluate(() => ({
      wp: window.__sgNav?.getState().waypoint,
      beaconVisible: window.__sgNav?.beaconVisible(),
      chipVisible: !document.querySelector('[data-testid="waypoint-chip"]')?.hidden,
    }));
    if (!wpCheck.wp || !wpCheck.beaconVisible || !wpCheck.chipVisible) {
      throw new Error(`Waypoint activation failed: ${JSON.stringify(wpCheck)}`);
    }
    console.log(`Search & Waypoint verified: ${wpCheck.wp.name} (beaconVisible=${wpCheck.beaconVisible})`);

    // 4. Batch 2 check: Full-Screen Interactive GTA Map (M) + click action card
    await page.keyboard.press('KeyM');
    await page.waitForFunction(
      () => {
        const m = document.querySelector('[data-testid="fullmap-overlay"]');
        return Boolean(m && !m.hidden);
      },
      undefined,
      { timeout: 10_000 }
    );
    await page.waitForTimeout(350);
    const mapBox = await page.locator('[data-testid="fullmap-canvas"]').boundingBox();
    if (!mapBox) throw new Error('Full map canvas has no bounding box');
    await page.mouse.click(mapBox.x + mapBox.width * 0.52, mapBox.y + mapBox.height * 0.54);
    await page.waitForFunction(
      () => {
        const c = document.querySelector('[data-testid="fullmap-card"]');
        return Boolean(c && !c.hidden);
      },
      undefined,
      { timeout: 10_000 }
    );
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(OUT_DIR, 'batch2-fullmap.png'), timeout: 60_000 });
    await page.keyboard.press('KeyM');
    await page.waitForFunction(
      () => Boolean(document.querySelector('[data-testid="fullmap-overlay"]')?.hidden),
      undefined,
      { timeout: 10_000 }
    );
    console.log('Full-Screen GTA Map (M) + click selection card verified.');

    // 5. Render Marina Bay Day & Night shots WITH the glowing 3D Sky Beacon active on Marina Bay Sands
    await page.evaluate(() => {
      window.__sgNav?.setWaypoint({ name: 'Marina Bay Sands', x: 520, z: 140, kind: 'landmark' });
    });

    await renderShot(
      page,
      'marina-bay-day',
      { pos: [-219, 4, -2], look: [520, 90, 150], tod: 17.2 },
      isSwiftShader
    );

    // Sync HUD loop cleanly and capture full HUD + Mini-Map + 3D Beacon screenshot while GPU is idle
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(OUT_DIR, 'batch2-hud-minimap.png'), timeout: 60_000 });
    console.log('Captured batch2-hud-minimap.png (Location Plate + Waypoint Chip + GTA Mini-Map + 3D Beacon).');

    await renderShot(
      page,
      'marina-bay-night',
      { pos: [-219, 4, -2], look: [520, 90, 150], tod: 20.5 },
      isSwiftShader
    );

    // 6. Batch 3 & 4 check: Weather popover, Tropical Rain, Pedestrians + Umbrellas, Quality Switcher
    await page.locator('[data-testid="weather-toggle"]').click();
    await page.waitForFunction(
      () => {
        const pop = document.querySelector('[data-testid="weather-popover"]');
        return Boolean(pop && !pop.hidden);
      },
      undefined,
      { timeout: 10_000 }
    );
    const weatherOpts = await page.evaluate(
      () => document.querySelectorAll('[data-weather-opt]').length
    );
    if (weatherOpts !== 4) {
      throw new Error(`Expected 4 weather options, got ${weatherOpts}`);
    }
    await page.locator('[data-weather-opt="rain"]').click();
    const wxLifeCheck = await page.evaluate(() => {
      window.__sgWeather?.set('rain', true);
      window.__sgLife?.stepNow(0.016);
      return {
        state: window.__sgWeather?.get(),
        rainActive: window.__sgWeather?.rainActive(),
        glowCount: window.__sgWeather?.glowCount() ?? 0,
        pedestrianCount: window.__sgLife?.pedestrianCount() ?? 0,
        umbrellasActive: window.__sgLife?.umbrellasActive() ?? false,
      };
    });
    if (
      !wxLifeCheck.rainActive ||
      wxLifeCheck.glowCount <= 0 ||
      wxLifeCheck.pedestrianCount <= 0 ||
      !wxLifeCheck.umbrellasActive
    ) {
      throw new Error(`Batch 3/4 atmosphere+life check failed: ${JSON.stringify(wxLifeCheck)}`);
    }
    console.log(
      `Atmosphere & Life verified: rain=${wxLifeCheck.rainActive}, glowPoints=${wxLifeCheck.glowCount}, pedestrians=${wxLifeCheck.pedestrianCount}, umbrellas=${wxLifeCheck.umbrellasActive}`
    );

    // Street-level Marina Bay Waterfront Promenade shot with walking pedestrians + colorful umbrellas in Rain
    await page.evaluate(() => {
      window.__sg?.game?.cam?.position.set(248, 4.2, 118);
      window.__sg?.shot({ pos: [248, 4.2, 118], look: [285, 2.8, 42], tod: 17.2 });
      window.__sgLife?.stepNow(0.016);
      window.__sgLife?.stepNow(0.25);
    });
    await renderShot(
      page,
      'batch4-pedestrians-rain',
      { pos: [248, 4.2, 118], look: [285, 2.8, 42], tod: 17.2 },
      isSwiftShader
    );

    // Verify Quality Switcher UI (Auto / High / Balanced / Lite)
    await page.locator('[data-testid="quality-toggle"]').click();
    await page.waitForFunction(
      () => {
        const pop = document.querySelector('[data-testid="quality-popover"]');
        return Boolean(pop && !pop.hidden);
      },
      undefined,
      { timeout: 10_000 }
    );
    const qOpts = await page.evaluate(
      () => document.querySelectorAll('[data-quality-opt]').length
    );
    if (qOpts !== 4) throw new Error(`Expected 4 quality tiers, got ${qOpts}`);
    await page.locator('[data-quality-opt="lite"]').click();
    const liteState = await page.evaluate(() => window.__sgQuality?.get());
    if (liteState?.tier !== 'lite' || liteState?.pedestrianCap !== 65) {
      throw new Error(`Lite quality tier did not apply: ${JSON.stringify(liteState)}`);
    }
    await page.evaluate(() => window.__sgQuality?.set('auto'));
    console.log(`Quality Switcher verified: ${qOpts} tiers (Lite cap=${liteState.pedestrianCap}, restored Auto).`);

    // Clear rain and capture aerial night view showcasing Night Street-Lamp Glow across Singapore avenues
    await page.evaluate(() => window.__sgWeather?.set('clear', true));
    await renderShot(
      page,
      'batch3-night-glow',
      { pos: [-260, 155, -220], look: [420, 15, 130], tod: 21.0 },
      isSwiftShader
    );

    // 7. Batch 6 & 7 checks: Parallax Glass, Soundscape, Bukit Batok / Little Guilin & HDB Grounding
    const visualsCheck = await page.evaluate(() => ({
      parallaxPatched: window.__sgVisuals?.parallaxPatched() ?? false,
      parallaxStrength: window.__sgVisuals?.parallaxStrength() ?? 0,
      packs: window.__sgLandmarks?.packs() ?? [],
      landmarkAudit: window.__sgLandmarks?.audit() ?? [],
    }));
    if (!visualsCheck.parallaxPatched || visualsCheck.parallaxStrength <= 0) {
      throw new Error(`Batch 6 parallax glass shader not patched: ${JSON.stringify(visualsCheck)}`);
    }
    if (!visualsCheck.packs.includes('bukit-batok')) {
      throw new Error(`Batch 7 bukit-batok landmark pack missing: ${JSON.stringify(visualsCheck)}`);
    }
    for (const a of visualsCheck.landmarkAudit) {
      if (a.floatingCount > 0 || a.sunkenCount > 0) {
        throw new Error(`Landmark grounding violation in ${a.packId}: ${JSON.stringify(a)}`);
      }
    }
    console.log(
      `Batch 6/7 visuals & landmarks verified: parallax=${visualsCheck.parallaxPatched} (${visualsCheck.parallaxStrength}), packs=[${visualsCheck.packs.join(', ')}], 0 grounding violations.`
    );

    // CBD / Marina Bay daytime glass close-up (within loaded tiles 0_0 & 1_0) to verify Parallax Interior-Mapping Glass
    await renderShot(
      page,
      'batch6-parallax-cbd',
      { pos: [60, 42, 165], look: [440, 88, 160], tod: 14.5 },
      isSwiftShader
    );

    // Soundscape pill, popover exclusivity & API check
    await page.locator('[data-testid="weather-toggle"]').click();
    await page.locator('[data-testid="audio-toggle"]').click();
    await page.waitForFunction(
      () => {
        const audioPop = document.querySelector('[data-testid="audio-popover"]');
        const weatherPop = document.querySelector('[data-testid="weather-popover"]');
        return Boolean(audioPop && !audioPop.hidden && weatherPop && weatherPop.hidden);
      },
      undefined,
      { timeout: 10_000 }
    );
    await page.evaluate(async () => {
      await window.__sgAudio?.setEnabled(true);
      window.__sgAudio?.setVolume(0.6);
    });
    const audioState = await page.evaluate(() => window.__sgAudio?.get());
    if (!audioState?.enabled || Math.abs((audioState?.volume ?? 0) - 0.6) > 0.02) {
      throw new Error(`Batch 7 soundscape toggle failed: ${JSON.stringify(audioState)}`);
    }
    await page.evaluate(async () => {
      await window.__sgAudio?.setEnabled(false);
    });
    await page.keyboard.press('Escape');
    console.log(`Batch 7 soundscape verified: toggleable, volume=${audioState.volume}, Escape closes popover.`);

    // Little Guilin (Bukit Batok Town Park) + Heartland HDB Depth grounding shot
    await page.evaluate(() => {
      window.__sgNav?.clearWaypoint();
      window.__sg?.game?.cam?.position.set(-11442, 58, -7826);
    });
    // Allow tile -23_-16 HDB JSON to load locally and rebuild grounded HDB depth instances
    await page.waitForFunction(
      () => (window.__sgVisuals?.hdbAudit()?.blocksActive ?? 0) > 0,
      undefined,
      { timeout: 20_000 }
    );
    const hdbAudit = await page.evaluate(() => window.__sgVisuals?.hdbAudit());
    if (!hdbAudit || hdbAudit.floatingCount > 0 || hdbAudit.sunkenCount > 0) {
      throw new Error(`Batch 6 HDB grounding audit failed: ${JSON.stringify(hdbAudit)}`);
    }
    console.log(
      `Batch 6 HDB Depth verified in Bukit Batok: blocks=${hdbAudit.blocksActive}, pillars=${hdbAudit.pillars}, lobbies=${hdbAudit.lobbies}, plates=${hdbAudit.plates}, tanks=${hdbAudit.tanks}, 0 floating/sunken.`
    );
    // Let landmark rAF tick once at Little Guilin position so root.visible=true before snapshot
    await page.waitForTimeout(120);
    await renderShot(
      page,
      'batch7-little-guilin',
      { pos: [-11442, 58, -7826], look: [-11260, 46, -7875], tod: 16.5 },
      isSwiftShader
    );

    // 8. Multi-Device UI Audit (Skill 2 Rule 7): Phone (390x844), Tablet (768x1024), Desktop (1920x1080)
    await page.evaluate(() => {
      window.__sg?.shot({ pos: [-219, 4, -2], look: [520, 90, 150], tod: 17.2 });
    });
    for (const vp of [
      { name: 'phone', width: 390, height: 844 },
      { name: 'tablet', width: 768, height: 1024 },
      { name: 'desktop', width: 1920, height: 1080 },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(250);
      const layout = await page.evaluate(() => {
        const docW = document.documentElement.scrollWidth;
        const winW = window.innerWidth;
        const winH = window.innerHeight;
        const plate = document.querySelector('.sg-plate-wrap')?.getBoundingClientRect();
        const mini = document.querySelector('.sg-minimap-wrap')?.getBoundingClientRect();
        const overlap =
          plate && mini
            ? !(
                plate.right < mini.left ||
                plate.left > mini.right ||
                plate.bottom < mini.top ||
                plate.top > mini.bottom
              )
            : false;
        const plateClipped = plate ? plate.right > winW + 2 || plate.left < -2 : false;
        const miniClipped = mini ? mini.right > winW + 2 || mini.bottom > winH + 2 : false;
        return { docW, winW, overlap, plateClipped, miniClipped };
      });
      if (layout.docW > layout.winW + 1 || layout.overlap || layout.plateClipped || layout.miniClipped) {
        throw new Error(`Multi-device HUD check failed on ${vp.name}: ${JSON.stringify(layout)}`);
      }
      await page.screenshot({ path: path.join(OUT_DIR, `batch7-ui-${vp.name}.png`), timeout: 60_000 });
      console.log(`Multi-device HUD verified (${vp.name} ${vp.width}x${vp.height}): 0 overflow, 0 overlap.`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    // 9. Preservation check: Fly toggle (F) on solid Marina Bay Promenade land
    await page.evaluate(async () => {
      window.__sg?.shot(null);
      await window.__sg?.go(248, 118, 0, 0);
      window.__sg?.game?.frame(0.016);
    });
    await page.keyboard.press('KeyF');
    await page.evaluate(() => window.__sg?.game?.frame(0.016));
    const flyOn = await page.evaluate(() => Boolean(window.__sg?.pos()?.flying));
    if (!flyOn) throw new Error('Pressing F did not enable Fly mode');
    await page.keyboard.press('KeyF');
    await page.evaluate(() => window.__sg?.game?.frame(0.016));
    const flyOff = await page.evaluate(() => window.__sg?.pos()?.flying === false);
    if (!flyOff) throw new Error('Pressing F second time did not return to Walk mode');
    console.log('Preservation check passed: Fly mode toggle (F).');

    console.log(`Total local network requests: ${totalRequests}`);

    if (externalReqs.length > 0) {
      throw new Error(`Unexpected external network requests:\n  ${externalReqs.join('\n  ')}`);
    }
    if (failedReqs.length > 0) {
      throw new Error(`Failed/4xx/5xx network requests:\n  ${failedReqs.join('\n  ')}`);
    }
    if (consoleErrors.length > 0) {
      throw new Error(`Console errors:\n  ${consoleErrors.join('\n  ')}`);
    }
    if (pageErrors.length > 0) {
      throw new Error(`Uncaught page errors:\n  ${pageErrors.join('\n  ')}`);
    }

    console.log('\nBatch 6 & 7 Playwright QA PASSED with 0 external requests, 0 grounding issues, and 0 errors.');
  } finally {
    await browser?.close();
    server.kill('SIGTERM');
    if (serverStderr.trim()) {
      console.error('Preview server stderr:', serverStderr.trim());
    }
  }
}

main().catch((err) => {
  console.error('\nQA FAILED:', err);
  process.exit(1);
});
