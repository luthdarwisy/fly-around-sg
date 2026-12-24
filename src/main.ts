import { mountAtmosphereSuite } from './atmosphere';
import { installResilience } from './bootstrap/resilience';
import { mountLifeSuite } from './life';
import { mountNavigationSuite } from './nav';
import { mountPerfSuite } from './perf';
import type { SgDebugApi } from './types/sg';

const MIRRORED_ENGINE_ENTRY = '/assets/index-Deh_cC_m.js';

function bootMirroredEngine(): void {
  const script = document.createElement('script');
  script.type = 'module';
  script.src = MIRRORED_ENGINE_ENTRY;
  script.addEventListener('error', () => {
    const loadEl = document.getElementById('load');
    if (loadEl) {
      loadEl.textContent =
        'Local engine bundle missing. Run "npm run mirror" to download static assets.';
    }
  });
  document.head.append(script);
}

/**
 * Resolves once the engine attaches window.__sg and finishes initial live startup.
 */
export function waitForSgReady(timeoutMs = 180_000): Promise<SgDebugApi> {
  return new Promise((resolve, reject) => {
    const deadline = performance.now() + timeoutMs;
    const poll = () => {
      const sg = window.__sg;
      if (sg && sg.ready()) {
        resolve(sg);
        return;
      }
      if (performance.now() > deadline) {
        reject(new Error('Timed out waiting for window.__sg.ready()'));
        return;
      }
      requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  });
}

const canvas = document.getElementById('view') as HTMLCanvasElement | null;
installResilience(canvas);
bootMirroredEngine();

void waitForSgReady()
  .then(async (sg) => {
    await mountNavigationSuite(sg);
    await mountAtmosphereSuite(sg);
    const crowd = await mountLifeSuite(sg);
    mountPerfSuite(sg, crowd);
  })
  .catch((err) => {
    console.warn('Extension suites could not start:', err);
  });
