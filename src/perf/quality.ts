import type { PedestrianController } from '../life/pedestrians';
import type { SgDebugApi } from '../types/sg';

export type QualityTier = 'auto' | 'high' | 'balanced' | 'lite';

export interface QualitySnapshot {
  tier: QualityTier;
  dpr: number;
  dprLockedSharp: boolean;
  pedestrianCap: number;
}

const STORAGE_KEY = 'sg-quality-tier';

export interface QualityController {
  getState: () => QualitySnapshot;
  setTier: (tier: QualityTier) => void;
  subscribe: (fn: (snap: QualitySnapshot) => void) => () => void;
  dispose: () => void;
}

export function createQualityController(
  sg: SgDebugApi,
  crowd: PedestrianController
): QualityController {
  const g = sg.game;
  const params = new URLSearchParams(location.search);
  const urlFixedDpr = params.has('dpr');
  const isLiteParam = params.get('lite') === '1' || params.has('lite');

  let currentTier: QualityTier = 'auto';
  if (isLiteParam) {
    currentTier = 'lite';
  } else {
    try {
      const saved = localStorage.getItem(STORAGE_KEY) as QualityTier | null;
      if (saved === 'auto' || saved === 'high' || saved === 'balanced' || saved === 'lite') {
        currentTier = saved;
      }
    } catch {
      // Ignore storage errors in private mode
    }
  }

  let dprLockedSharp = false;
  let currentPedCap = 180;
  const listeners = new Set<(snap: QualitySnapshot) => void>();

  const getSnapshot = (): QualitySnapshot => ({
    tier: currentTier,
    dpr: Number((g.dpr || 1).toFixed(2)),
    dprLockedSharp,
    pedestrianCap: currentPedCap,
  });

  const emit = () => {
    const snap = getSnapshot();
    for (const fn of listeners) fn(snap);
  };

  // Preserve initial desktop/mobile streaming radii so switching out of Lite restores cleanly
  const baseRadius = g.region.radius ?? 2600;
  const baseNearR = g.region.nearR ?? 420;
  const baseSharpR = g.region.sharpR ?? 230;

  const applyTier = (tier: QualityTier, persist = true) => {
    currentTier = tier;
    dprLockedSharp = false;

    if (persist && !isLiteParam) {
      try {
        localStorage.setItem(STORAGE_KEY, tier);
      } catch {
        // Ignore storage errors
      }
    }

    if (tier === 'high') {
      g.setQuality('cinematic');
      if (!urlFixedDpr) {
        g.fixed = true;
        g.dpr = Math.min(window.devicePixelRatio || 1, 2);
      }
      g.env.every = 1;
      g.region.radius = baseRadius;
      g.region.nearR = baseNearR;
      g.region.sharpR = baseSharpR;
      currentPedCap = 220;
      crowd.setCap(currentPedCap);
      g.size();
    } else if (tier === 'balanced') {
      g.setQuality('smooth');
      if (!urlFixedDpr) {
        g.fixed = true;
        g.dpr = Math.min(window.devicePixelRatio || 1, 1.35);
      }
      g.env.every = 1;
      g.region.radius = baseRadius;
      g.region.nearR = baseNearR;
      g.region.sharpR = baseSharpR;
      currentPedCap = 140;
      crowd.setCap(currentPedCap);
      g.size();
    } else if (tier === 'lite') {
      g.setQuality('smooth');
      if (!urlFixedDpr) {
        g.fixed = true;
        g.dpr = Math.min(window.devicePixelRatio || 1, 1.0);
      }
      g.env.every = 3;
      g.env.shadows(1536);
      g.region.radius = Math.min(baseRadius, 1200);
      g.region.nearR = Math.min(baseNearR, 200);
      g.region.sharpR = Math.min(baseSharpR, 90);
      currentPedCap = 65;
      crowd.setCap(currentPedCap);
      g.size();
    } else {
      // 'auto': adaptive smooth scaling + smart self-testing DPR rollback
      g.setQuality('smooth');
      if (!urlFixedDpr) {
        g.fixed = false;
        g.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      }
      g.env.every = 1;
      g.region.radius = baseRadius;
      g.region.nearR = baseNearR;
      g.region.sharpR = baseSharpR;
      currentPedCap = 180;
      crowd.setCap(currentPedCap);
      g.size();
    }

    emit();
  };

  // Apply initial tier if non-default (?lite=1 or persisted choice)
  if (currentTier !== 'auto') {
    applyTier(currentTier, false);
  } else {
    crowd.setCap(currentPedCap);
  }

  // Bukit Batok-inspired smart self-testing DPR guard for 'auto' mode:
  // If adaptive scaling drops DPR below sharp baseline and FPS fails to improve by >= 12%
  // (meaning the frame is CPU/draw-call bound, not fill-rate bound), restore sharp DPR.
  const sharpDpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const samples: Array<{ dpr: number; fps: number }> = [];
  const monitorTimer = window.setInterval(() => {
    if (currentTier !== 'auto' || urlFixedDpr || dprLockedSharp || document.hidden) return;
    if (!g.region?.idle || !g.frames || g.frames.length < 40) return;

    const recent = g.frames.slice(-60);
    const avgMs = recent.reduce((acc, v) => acc + v, 0) / recent.length;
    if (!(avgMs > 1)) return;
    const fps = 1000 / avgMs;

    if (g.dpr < sharpDpr - 0.08) {
      samples.push({ dpr: g.dpr, fps });
      if (samples.length >= 3) {
        const baselineFps = samples[0].fps;
        const latestFps = samples[samples.length - 1].fps;
        if (latestFps < baselineFps * 1.12) {
          // Lower DPR did not meaningfully speed up frames — restore sharp DPR
          g.dpr = sharpDpr;
          g.fixed = true;
          dprLockedSharp = true;
          g.size();
          emit();
        }
        samples.length = 0;
      }
    } else if (samples.length === 0) {
      samples.push({ dpr: g.dpr, fps });
    }
  }, 3000);

  return {
    getState: getSnapshot,
    setTier: (tier) => applyTier(tier, true),
    subscribe(fn) {
      listeners.add(fn);
      fn(getSnapshot());
      return () => listeners.delete(fn);
    },
    dispose() {
      window.clearInterval(monitorTimer);
      listeners.clear();
    },
  };
}
