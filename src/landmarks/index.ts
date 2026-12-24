import type { SgDebugApi } from '../types/sg';
import {
  createBukitBatokLandmarkPack,
  type LandmarkGroundingAudit,
  type LandmarkPackHandle,
} from './bukitBatok';

export interface SgLandmarksApi {
  packs: () => string[];
  audit: () => LandmarkGroundingAudit[];
}

declare global {
  interface Window {
    __sgLandmarks?: SgLandmarksApi;
  }
}

export async function mountLandmarkPacks(sg: SgDebugApi): Promise<{ dispose: () => void }> {
  const packs: LandmarkPackHandle[] = [await createBukitBatokLandmarkPack(sg)];

  let rafId = 0;
  let lastT = performance.now();
  let disposed = false;

  const tick = (now: number) => {
    if (disposed) return;
    const dt = Math.min(0.1, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;

    if (!document.hidden) {
      const camPos = sg.game.cam.position;
      const night = sg.game.env?.night ?? 0;
      for (const pack of packs) {
        pack.update(camPos, dt, night);
      }
    }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);

  window.__sgLandmarks = {
    packs: () => packs.map((p) => p.id),
    audit: () => packs.map((p) => p.auditGrounding()),
  };

  return {
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      for (const pack of packs) pack.dispose();
    },
  };
}
