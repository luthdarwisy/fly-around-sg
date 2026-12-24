import { installResilience } from './bootstrap/resilience';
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
 * Resolves once the engine attaches window.__sg, ready for future src/ UI extensions
 * (such as the Batch 2 365-place search bar).
 */
export function waitForSgApi(timeoutMs = 30_000): Promise<SgDebugApi> {
  return new Promise((resolve, reject) => {
    if (window.__sg) {
      resolve(window.__sg);
      return;
    }
    const deadline = performance.now() + timeoutMs;
    const poll = () => {
      if (window.__sg) {
        resolve(window.__sg);
        return;
      }
      if (performance.now() > deadline) {
        reject(new Error('Timed out waiting for window.__sg'));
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
