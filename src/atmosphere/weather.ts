import type * as THREE from 'three';
import type { SgDebugApi } from '../types/sg';

export type WeatherPresetId = 'clear' | 'overcast' | 'rain';
export type WeatherMode = WeatherPresetId | 'live';

export interface WeatherProfile {
  label: string;
  sunMul: number;
  hemiMul: number;
  fogMul: number;
  exposureMul: number;
  skyTintMul: [number, number, number];
  hazeBlend: number;
  hazeDayTarget: [number, number, number];
  hazeNightTarget: [number, number, number];
  sunDiscMul: number;
  starsMul: number;
  rain: number;
}

export const WEATHER_PROFILES: Record<WeatherPresetId, WeatherProfile> = {
  clear: {
    label: 'Clear',
    sunMul: 1.0,
    hemiMul: 1.0,
    fogMul: 1.0,
    exposureMul: 1.0,
    skyTintMul: [1.0, 1.0, 1.0],
    hazeBlend: 0.0,
    hazeDayTarget: [0.65, 0.72, 0.78],
    hazeNightTarget: [0.02, 0.025, 0.035],
    sunDiscMul: 1.0,
    starsMul: 1.0,
    rain: 0.0,
  },
  overcast: {
    label: 'Overcast',
    sunMul: 0.34,
    hemiMul: 1.32,
    fogMul: 2.35,
    exposureMul: 1.06,
    skyTintMul: [0.76, 0.80, 0.85],
    hazeBlend: 0.55,
    hazeDayTarget: [0.58, 0.63, 0.68],
    hazeNightTarget: [0.022, 0.026, 0.036],
    sunDiscMul: 0.12,
    starsMul: 0.1,
    rain: 0.0,
  },
  rain: {
    label: 'Tropical Rain',
    sunMul: 0.16,
    hemiMul: 1.18,
    fogMul: 4.1,
    exposureMul: 0.94,
    skyTintMul: [0.48, 0.54, 0.62],
    hazeBlend: 0.78,
    hazeDayTarget: [0.36, 0.42, 0.48],
    hazeNightTarget: [0.016, 0.022, 0.032],
    sunDiscMul: 0.0,
    starsMul: 0.0,
    rain: 1.0,
  },
};

interface EnvBaseline {
  sunI: number;
  hemiI: number;
  exposed: number;
  fogDensity: number;
  fogColor: THREE.Color;
  haze: THREE.Color;
  skyTint: THREE.Vector3;
  sunDisc: number;
  starsOpacity: number;
}

export interface WeatherStateSnapshot {
  mode: WeatherMode;
  resolved: WeatherPresetId;
  rainAmount: number;
  statusText: string;
}

const OPEN_METEO_SG_URL =
  'https://api.open-meteo.com/v1/forecast?latitude=1.285&longitude=103.856&current=cloud_cover,precipitation';

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function mixProfile(a: WeatherProfile, b: WeatherProfile, k: number): WeatherProfile {
  return {
    label: k < 0.5 ? a.label : b.label,
    sunMul: lerp(a.sunMul, b.sunMul, k),
    hemiMul: lerp(a.hemiMul, b.hemiMul, k),
    fogMul: lerp(a.fogMul, b.fogMul, k),
    exposureMul: lerp(a.exposureMul, b.exposureMul, k),
    skyTintMul: [
      lerp(a.skyTintMul[0], b.skyTintMul[0], k),
      lerp(a.skyTintMul[1], b.skyTintMul[1], k),
      lerp(a.skyTintMul[2], b.skyTintMul[2], k),
    ],
    hazeBlend: lerp(a.hazeBlend, b.hazeBlend, k),
    hazeDayTarget: [
      lerp(a.hazeDayTarget[0], b.hazeDayTarget[0], k),
      lerp(a.hazeDayTarget[1], b.hazeDayTarget[1], k),
      lerp(a.hazeDayTarget[2], b.hazeDayTarget[2], k),
    ],
    hazeNightTarget: [
      lerp(a.hazeNightTarget[0], b.hazeNightTarget[0], k),
      lerp(a.hazeNightTarget[1], b.hazeNightTarget[1], k),
      lerp(a.hazeNightTarget[2], b.hazeNightTarget[2], k),
    ],
    sunDiscMul: lerp(a.sunDiscMul, b.sunDiscMul, k),
    starsMul: lerp(a.starsMul, b.starsMul, k),
    rain: lerp(a.rain, b.rain, k),
  };
}

export interface WeatherController {
  getState: () => WeatherStateSnapshot;
  setPreset: (preset: WeatherPresetId, instant?: boolean) => void;
  fetchLiveSingapore: () => Promise<WeatherStateSnapshot>;
  subscribe: (fn: (s: WeatherStateSnapshot) => void) => () => void;
  update: (dt: number) => WeatherProfile;
  dispose: () => void;
}

export async function createWeatherController(sg: SgDebugApi): Promise<WeatherController> {
  const T = await sg.three();
  const env = sg.game.env;
  const fog = sg.game.scene.fog as THREE.FogExp2 | null;

  let mode: WeatherMode = 'clear';
  let resolved: WeatherPresetId = 'clear';
  let statusText = 'Clear sky';

  let fromProf: WeatherProfile = { ...WEATHER_PROFILES.clear };
  let toProf: WeatherProfile = { ...WEATHER_PROFILES.clear };
  let currentProf: WeatherProfile = { ...WEATHER_PROFILES.clear };
  let blend = 1;

  const listeners = new Set<(s: WeatherStateSnapshot) => void>();
  const getSnapshot = (): WeatherStateSnapshot => ({
    mode,
    resolved,
    rainAmount: currentProf.rain,
    statusText,
  });
  const emit = () => {
    const snap = getSnapshot();
    for (const fn of listeners) fn(snap);
  };

  // Capture the engine's clear-sky values every time env.apply() computes a new time of day
  let baseline: EnvBaseline | null = null;
  const captureBaseline = () => {
    const starsMat = env.stars?.material as THREE.PointsMaterial | undefined;
    baseline = {
      sunI: env.sunI,
      hemiI: env.hemiI,
      exposed: env.exposed,
      fogDensity: fog?.density ?? 0.0001,
      fogColor: (fog?.color ?? new T.Color(0x8899aa)).clone(),
      haze: env.u.uHaze.value.clone(),
      skyTint: env.u.uSkT.value.clone(),
      sunDisc: env.u.uSkM.value.z,
      starsOpacity: starsMat?.opacity ?? 0,
    };
  };

  const tmpColor = new T.Color();
  const applyModulation = (prof: WeatherProfile) => {
    if (!baseline) captureBaseline();
    if (!baseline) return;

    const night = env.night ?? 0;

    // Fast path for Clear (100% identity — zero drift from original engine look)
    if (
      prof.rain < 0.001 &&
      Math.abs(prof.fogMul - 1) < 0.001 &&
      Math.abs(prof.sunMul - 1) < 0.001
    ) {
      env.sunI = baseline.sunI;
      env.sun.intensity = baseline.sunI;
      env.hemiI = baseline.hemiI;
      env.exposed = baseline.exposed;
      env.u.uSkM.value.z = baseline.sunDisc;
      env.u.uSkT.value.copy(baseline.skyTint);
      env.u.uHaze.value.copy(baseline.haze);
      if (fog) {
        fog.density = baseline.fogDensity;
        fog.color.copy(baseline.fogColor);
      }
      const starsMat = env.stars?.material as THREE.PointsMaterial | undefined;
      if (starsMat) starsMat.opacity = baseline.starsOpacity;
      return;
    }

    // Modulate sun/hemi/exposure
    const sunMul = lerp(prof.sunMul, 1.0, night);
    env.sunI = baseline.sunI * sunMul;
    env.sun.intensity = env.sunI;
    env.hemiI = baseline.hemiI * lerp(prof.hemiMul, 0.9, night);
    env.exposed = baseline.exposed * lerp(prof.exposureMul, 1.04, night);

    // Modulate sky tint & sun disc
    env.u.uSkM.value.z = baseline.sunDisc * prof.sunDiscMul;
    env.u.uSkT.value.set(
      baseline.skyTint.x * lerp(prof.skyTintMul[0], 0.88, night),
      baseline.skyTint.y * lerp(prof.skyTintMul[1], 0.90, night),
      baseline.skyTint.z * lerp(prof.skyTintMul[2], 0.95, night)
    );

    // Modulate haze & fog thickness/tint
    const targetHaze = night > 0.5 ? prof.hazeNightTarget : prof.hazeDayTarget;
    tmpColor.setRGB(targetHaze[0], targetHaze[1], targetHaze[2]);
    env.u.uHaze.value.copy(baseline.haze).lerp(tmpColor, prof.hazeBlend);

    if (fog) {
      fog.density = baseline.fogDensity * lerp(prof.fogMul, prof.fogMul * 0.72, night);
      fog.color.copy(env.u.uHaze.value);
    }

    const starsMat = env.stars?.material as THREE.PointsMaterial | undefined;
    if (starsMat) {
      starsMat.opacity = baseline.starsOpacity * prof.starsMul;
    }
  };

  // Capture initial clear-sky baseline & wrap env.apply() cleanly so time-of-day switches keep weather intact
  captureBaseline();
  const originalApply = env.apply.bind(env);
  env.apply = (rebuildEnv?: boolean) => {
    originalApply(rebuildEnv);
    captureBaseline();
    applyModulation(currentProf);
  };

  const transitionTo = (preset: WeatherPresetId, instant = false) => {
    resolved = preset;
    fromProf = { ...currentProf };
    toProf = { ...WEATHER_PROFILES[preset] };
    if (instant) {
      blend = 1;
      currentProf = { ...toProf };
      applyModulation(currentProf);
    } else {
      blend = 0;
    }
    emit();
  };

  return {
    getState: getSnapshot,
    setPreset(preset: WeatherPresetId, instant = false) {
      mode = preset;
      statusText =
        preset === 'clear'
          ? 'Clear sky'
          : preset === 'overcast'
            ? 'Overcast clouds'
            : 'Tropical rain shower';
      transitionTo(preset, instant);
    },
    async fetchLiveSingapore(): Promise<WeatherStateSnapshot> {
      mode = 'live';
      statusText = 'Checking Singapore weather…';
      emit();

      const ac = new AbortController();
      const timer = window.setTimeout(() => ac.abort(), 3000);
      try {
        const res = await fetch(OPEN_METEO_SG_URL, { signal: ac.signal });
        window.clearTimeout(timer);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          current?: { cloud_cover?: number; precipitation?: number };
        };
        const cloud = data.current?.cloud_cover ?? 0;
        const precip = data.current?.precipitation ?? 0;
        const nextPreset: WeatherPresetId =
          precip > 0.1 ? 'rain' : cloud > 78 ? 'overcast' : 'clear';
        statusText =
          nextPreset === 'rain'
            ? `Live SG: Raining (${precip.toFixed(1)} mm)`
            : nextPreset === 'overcast'
              ? `Live SG: Overcast (${Math.round(cloud)}% cloud)`
              : `Live SG: Clear (${Math.round(cloud)}% cloud)`;
        transitionTo(nextPreset, false);
      } catch {
        window.clearTimeout(timer);
        statusText = 'Live weather unavailable — staying Clear';
        transitionTo('clear', false);
      }
      return getSnapshot();
    },
    subscribe(fn) {
      listeners.add(fn);
      fn(getSnapshot());
      return () => listeners.delete(fn);
    },
    update(dt: number) {
      if (blend < 1) {
        blend = Math.min(1, blend + dt / 1.5);
        currentProf = mixProfile(fromProf, toProf, smoothstep(blend));
        applyModulation(currentProf);
        if (blend >= 1) emit();
      }
      return currentProf;
    },
    dispose() {
      env.apply = originalApply;
      if (baseline) applyModulation(WEATHER_PROFILES.clear);
      listeners.clear();
    },
  };
}
