#!/usr/bin/env node
/**
 * Automated Batch 1 Playwright QA against local `vite preview`.
 * Verifies zero external requests, zero 404s, zero console/page errors,
 * working window.__sg API, menu & Fly mode controls, revealed Marina Bay
 * tiles & bespoke landmarks, and captures Day & Night screenshots via window.__sg.shot().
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

  // Under headless CPU SwiftShader, pause rAF queueing strictly while draining the
  // 4x4 shader forge queue so Marina Bay's 491 bespoke meshes reveal in ~10s instead of minutes.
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
        return {
          done: Boolean(t00 && t10 && mb?.built),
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
    // Render deterministically with synchronous WebGL readPixels + canvas.toDataURL so
    // heavy 8M-triangle CPU SwiftShader frames never hit Playwright's compositor timeout.
    const res = await page.evaluate(({ cfg }) => {
      const sg = window.__sg;
      const g = sg?.game;
      if (!sg || !g) throw new Error('window.__sg missing');
      g.going = false;
      sg.shot(cfg);
      // Force fresh PMREM sky environment + water planar mirror for the target time of day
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

    console.log('Opening local baseline (?level=phone&dpr=1&time=afternoon)…');
    await page.goto(`${baseUrl}/?level=phone&dpr=1&time=afternoon`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    await page.waitForFunction(
      () =>
        Boolean(window.__sg?.ready?.()) &&
        !document.getElementById('load') &&
        Boolean(document.querySelector('button.ask')),
      undefined,
      { timeout: 150_000 }
    );
    const isSwiftShader = await waitUntilMarinaBayRevealed(page, 120_000);
    console.log('App live and Marina Bay landmarks revealed.');

    // 1. Verify window.__sg API
    const apiCheck = await page.evaluate(() => {
      const sg = window.__sg;
      const requiredMethods = [
        'ready',
        'able',
        'areas',
        'travel',
        'go',
        'latlon',
        'fly',
        'pos',
        'teleport',
        'goal',
        'atGoal',
        'shot',
        'time',
        'hideSigns',
        'quality',
        'settle',
        'stats',
        'cost',
      ];
      const missing = requiredMethods.filter((m) => typeof sg?.[m] !== 'function');
      return { missing, stats: sg?.stats(), areasCount: sg?.areas().length };
    });

    if (apiCheck.missing.length > 0) {
      throw new Error(`Missing window.__sg methods: ${apiCheck.missing.join(', ')}`);
    }
    console.log('window.__sg verified:', JSON.stringify(apiCheck.stats));

    // 2. Verify ? menu (9 places, 8 time presets) & capture menu screenshot
    if (isSwiftShader) {
      await page.evaluate(() => {
        if (window.__sg?.game) window.__sg.game.going = false;
      });
    }
    await page.locator('button.ask').waitFor({ state: 'visible', timeout: 15_000 });
    await page.evaluate(() => document.querySelector('button.ask')?.click());
    await page.waitForFunction(
      () => {
        const menu = document.querySelector('.menu');
        return Boolean(menu && !menu.hidden);
      },
      undefined,
      { timeout: 15_000 }
    );
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('.menu img')].every(
          (img) => img.complete && img.naturalWidth > 0
        ),
      undefined,
      { timeout: 15_000 }
    );
    await page.waitForTimeout(350);

    const menuCheck = await page.evaluate(() => ({
      open: !document.querySelector('.menu')?.hidden,
      places: [...document.querySelectorAll('.menu .grid button span')].map((el) => el.textContent),
      hours: [...document.querySelectorAll('.menu .row button span')].map((el) => el.textContent),
    }));
    if (!menuCheck.open || menuCheck.places.length !== 9 || menuCheck.hours.length !== 8) {
      throw new Error(`Unexpected menu state: ${JSON.stringify(menuCheck)}`);
    }
    await page.screenshot({ path: path.join(OUT_DIR, 'menu-open.png'), timeout: 60_000 });
    await page.evaluate(() => document.querySelector('.menu .shut')?.click());
    await page.waitForFunction(
      () => Boolean(document.querySelector('.menu')?.hidden),
      undefined,
      { timeout: 15_000 }
    );
    console.log(`Menu verified: ${menuCheck.places.length} places, ${menuCheck.hours.length} hours`);

    // 3. Verify Fly toggle via F key (processed on next game frame)
    await page.keyboard.press('KeyF');
    await page.evaluate(() => {
      const g = window.__sg?.game;
      if (g && !g.going) g.frame(0.016);
    });
    const flyOn = await page.evaluate(() => Boolean(window.__sg?.pos()?.flying));
    if (!flyOn) throw new Error('Pressing F did not enable Fly mode');

    await page.keyboard.press('KeyF');
    await page.evaluate(() => {
      const g = window.__sg?.game;
      if (g && !g.going) g.frame(0.016);
    });
    const flyOff = await page.evaluate(() => window.__sg?.pos()?.flying === false);
    if (!flyOff) throw new Error('Pressing F second time did not return to Walk mode');
    console.log('Fly mode toggle (F) verified');

    // 4. Capture Marina Bay Day & Night shots via window.__sg.shot() (mbs-across-bay angle)
    await renderShot(
      page,
      'marina-bay-day',
      { pos: [-219, 4, -2], look: [520, 90, 150], tod: 17.2 },
      isSwiftShader
    );
    await renderShot(
      page,
      'marina-bay-night',
      { pos: [-219, 4, -2], look: [520, 90, 150], tod: 20.5 },
      isSwiftShader
    );

    const finalStats = await page.evaluate(() => window.__sg?.stats());
    console.log('Final render stats:', JSON.stringify(finalStats));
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

    console.log('\nBatch 1 Playwright QA PASSED with 0 external requests and 0 errors.');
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
