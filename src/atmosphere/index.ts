import { notifyPopoverOpen, onOtherPopoverOpen } from '../lib/popover';
import type { SgDebugApi } from '../types/sg';
import { createNightGlowLayer } from './nightGlow';
import { createRainSystem } from './rain';
import {
  createWeatherController,
  type WeatherMode,
  type WeatherPresetId,
  type WeatherStateSnapshot,
} from './weather';

export interface SgWeatherApi {
  set: (preset: WeatherPresetId, instant?: boolean) => void;
  live: () => Promise<WeatherStateSnapshot>;
  get: () => WeatherStateSnapshot;
  glowCount: () => number;
  rainActive: () => boolean;
}

declare global {
  interface Window {
    __sgWeather?: SgWeatherApi;
  }
}

const WEATHER_OPTIONS: Array<{ id: WeatherMode; label: string; desc: string }> = [
  { id: 'clear', label: 'Clear', desc: 'Default Singapore sky' },
  { id: 'overcast', label: 'Overcast', desc: 'Soft cloud cover & mist' },
  { id: 'rain', label: 'Tropical Rain', desc: '3D rain streaks & storm haze' },
  { id: 'live', label: 'Live SG', desc: 'Sync via Open-Meteo (online)' },
];

export async function mountAtmosphereSuite(sg: SgDebugApi): Promise<void> {
  const [glow, rain, weather] = await Promise.all([
    createNightGlowLayer(sg),
    createRainSystem(sg),
    createWeatherController(sg),
  ]);

  const isClean = new URLSearchParams(location.search).has('clean');
  if (!isClean) {
    mountWeatherPill(weather);
  }

  let lastT = performance.now();
  const tick = (now: number) => {
    const dt = Math.min(0.1, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;

    if (!document.hidden) {
      const prof = weather.update(dt);
      const camPos = sg.game.cam.position;
      const night = sg.game.env?.night ?? 0;

      rain.update(dt, prof.rain, camPos, night);
      glow.update(prof.rain);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  window.__sgWeather = {
    set: (preset, instant = false) => {
      weather.setPreset(preset, instant);
      const prof = weather.update(0.016);
      rain.update(0.016, prof.rain, sg.game.cam.position, sg.game.env?.night ?? 0);
      glow.update(prof.rain);
    },
    live: () => weather.fetchLiveSingapore(),
    get: () => weather.getState(),
    glowCount: () => glow.count(),
    rainActive: () => rain.isActive(),
  };
}

function mountWeatherPill(weather: Awaited<ReturnType<typeof createWeatherController>>): void {
  const actionsHost = document.querySelector('.sg-plate-actions');
  if (!actionsHost) return;

  const anchor = document.createElement('div');
  anchor.className = 'sg-weather-anchor';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'sg-pill-btn';
  trigger.dataset.testid = 'weather-toggle';
  trigger.setAttribute('aria-expanded', 'false');
  trigger.textContent = 'Weather · Clear';

  const popover = document.createElement('div');
  popover.className = 'sg-weather-pop';
  popover.hidden = true;
  popover.dataset.testid = 'weather-popover';

  const statusEl = document.createElement('div');
  statusEl.className = 'sg-weather-status';
  popover.append(statusEl);

  const optionBtns = WEATHER_OPTIONS.map((opt) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sg-weather-opt';
    btn.dataset.weatherOpt = opt.id;
    btn.innerHTML = `<span>${opt.label}</span><small>${opt.desc}</small>`;
    btn.addEventListener('click', () => {
      if (opt.id === 'live') {
        void weather.fetchLiveSingapore();
      } else {
        weather.setPreset(opt.id);
      }
      setOpen(false);
    });
    popover.append(btn);
    return btn;
  });

  const setOpen = (open: boolean) => {
    if (open) notifyPopoverOpen('weather');
    popover.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
  };

  onOtherPopoverOpen('weather', () => setOpen(false));

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(popover.hidden);
  });

  document.addEventListener('click', (e) => {
    if (!popover.hidden && !anchor.contains(e.target as Node)) {
      setOpen(false);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !popover.hidden) {
      setOpen(false);
    }
  });

  weather.subscribe((snap) => {
    const shortLabel =
      snap.mode === 'live'
        ? `Live · ${snap.resolved === 'rain' ? 'Rain' : snap.resolved === 'overcast' ? 'Cloudy' : 'Clear'}`
        : snap.resolved === 'rain'
          ? 'Rain'
          : snap.resolved === 'overcast'
            ? 'Overcast'
            : 'Clear';
    trigger.textContent = `Weather · ${shortLabel}`;
    statusEl.textContent = snap.statusText;
    optionBtns.forEach((btn, idx) => {
      btn.setAttribute('aria-pressed', String(WEATHER_OPTIONS[idx].id === snap.mode));
    });
  });

  anchor.append(trigger, popover);
  actionsHost.append(anchor);
}
