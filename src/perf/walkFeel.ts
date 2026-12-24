import type { SgDebugApi } from '../types/sg';

export interface WalkFeelController {
  setEnabled: (enabled: boolean) => void;
  isEnabled: () => boolean;
  dispose: () => void;
}

/**
 * Adds subtle street-level walk immersion without touching baseline controls or shot():
 * 1. Gentle vertical head-bob proportional to ground walking speed (disabled in Fly mode,
 *    shot() mode, or when prefers-reduced-motion is active).
 * 2. Smooth shaded/open eye-adaptation exposure modulation when walking at street level.
 */
export function installWalkFeel(sg: SgDebugApi): WalkFeelController {
  const g = sg.game;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let enabled = !reducedMotion;

  let bobPhase = 0;
  let bobAmp = 0;
  let eyeAdapt = 1;

  // Hook player.update cleanly so bob applies right after player camera positioning
  // and BEFORE shot() or rendering executes
  const originalPlayerUpdate = g.player.update.bind(g.player);
  g.player.update = (dt: number) => {
    originalPlayerUpdate(dt);
    if (!enabled || g.fly.on || g.shot) {
      bobAmp = 0;
      return;
    }

    const speed = g.player.speed ?? 0;
    const moving = speed > 0.25 ? Math.min(1, speed / 3.2) : 0;
    bobAmp += (moving - bobAmp) * (1 - Math.exp(-dt * 10));
    if (bobAmp > 0.01) {
      bobPhase += dt * (5.2 + speed * 2.1);
      g.cam.position.y += Math.sin(bobPhase) * 0.024 * bobAmp;
    }
  };

  // Hook env.update cleanly for gentle eye-adaptation exposure at low street elevation
  const originalEnvUpdate = g.env.update.bind(g.env);
  g.env.update = (dt: number, cam) => {
    originalEnvUpdate(dt, cam);
    if (!enabled || g.shot) return;

    const alt = g.cam.position.y - Math.max(0, g.region.height(g.cam.position.x, g.cam.position.z));
    const sunY = g.env.u.uSun.value.y;
    const night = g.env.night ?? 0;

    // Gentle +6% eye lift when walking at street level under low/angled sunlight, easing back to 1.0 in air
    const inStreetShade = !g.fly.on && alt < 6 && night < 0.5 && sunY > 0.05 && sunY < 0.72;
    const targetAdapt = inStreetShade ? 1.06 : 1.0;
    eyeAdapt += (targetAdapt - eyeAdapt) * (1 - Math.exp(-dt * 2.2));
    g.env.exposure *= eyeAdapt;
  };

  return {
    setEnabled(val: boolean) {
      enabled = val;
    },
    isEnabled: () => enabled,
    dispose() {
      g.player.update = originalPlayerUpdate;
      g.env.update = originalEnvUpdate;
    },
  };
}
