import type { SgDebugApi } from '../types/sg';
import { createPedestrianCrowd, type PedestrianController } from './pedestrians';

export interface SgLifeApi {
  pedestrianCount: () => number;
  umbrellasActive: () => boolean;
  setPedestrianCap: (cap: number) => void;
  stepNow: (dt?: number) => void;
}

declare global {
  interface Window {
    __sgLife?: SgLifeApi;
  }
}

export async function mountLifeSuite(sg: SgDebugApi): Promise<PedestrianController> {
  const crowd = await createPedestrianCrowd(sg);

  const getRainAmount = () => window.__sgWeather?.get().rainAmount ?? 0;

  // Seed initial pedestrians immediately on mount
  crowd.update(0.016, getRainAmount());

  let lastT = performance.now();
  const tick = (now: number) => {
    const dt = Math.min(0.08, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    if (!document.hidden) {
      crowd.update(dt, getRainAmount());
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  window.__sgLife = {
    pedestrianCount: () => crowd.count(),
    umbrellasActive: () => crowd.umbrellasActive(),
    setPedestrianCap: (cap: number) => crowd.setCap(cap),
    stepNow: (dt = 0.016) => crowd.update(dt, getRainAmount()),
  };

  return crowd;
}
