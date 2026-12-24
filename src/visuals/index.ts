import type { SgDebugApi } from '../types/sg';
import { createHdbDepthSystem, type HdbDepthController, type HdbGroundingAudit } from './hdbDepth';
import { createParallaxGlassEnhancer, type ParallaxGlassController } from './parallaxGlass';

export interface VisualsSuiteHandle {
  parallax: ParallaxGlassController;
  hdb: HdbDepthController;
  setQualityTier: (tier: 'auto' | 'high' | 'balanced' | 'lite') => void;
  dispose: () => void;
}

export interface SgVisualsApi {
  parallaxPatched: () => boolean;
  parallaxStrength: () => number;
  setParallax: (v: number) => void;
  hdbAudit: () => HdbGroundingAudit;
}

declare global {
  interface Window {
    __sgVisuals?: SgVisualsApi;
  }
}

export async function mountVisualsSuite(sg: SgDebugApi): Promise<VisualsSuiteHandle> {
  const parallax = createParallaxGlassEnhancer(sg);
  const hdb = await createHdbDepthSystem(sg);

  let rafId = 0;
  let disposed = false;

  const tick = () => {
    if (disposed) return;
    if (!document.hidden) {
      hdb.update(sg.game.cam.position, sg.game.env?.night ?? 0);
    }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);

  const handle: VisualsSuiteHandle = {
    parallax,
    hdb,
    setQualityTier: (tier) => {
      if (tier === 'lite') {
        parallax.setStrength(0);
        hdb.setEnabled(false);
      } else if (tier === 'balanced') {
        parallax.setStrength(0.85);
        hdb.setEnabled(true);
      } else {
        parallax.setStrength(1.0);
        hdb.setEnabled(true);
      }
    },
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      parallax.dispose();
      hdb.dispose();
    },
  };

  window.__sgVisuals = {
    parallaxPatched: () => parallax.isPatched(),
    parallaxStrength: () => parallax.getStrength(),
    setParallax: (v) => parallax.setStrength(v),
    hdbAudit: () => hdb.auditGrounding(),
  };

  return handle;
}
