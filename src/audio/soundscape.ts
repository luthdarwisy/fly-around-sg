import { readUserPrefs, writeUserPrefs } from '../lib/prefs';
import type { SgDebugApi } from '../types/sg';

export interface SoundscapeState {
  enabled: boolean;
  volume: number;
  pausedByTab: boolean;
  rainLevel: number;
  windLevel: number;
  cityLevel: number;
  natureLevel: number;
}

export interface SoundscapeController {
  getState: () => SoundscapeState;
  setEnabled: (on: boolean) => Promise<void>;
  setVolume: (vol: number) => void;
  subscribe: (fn: (state: SoundscapeState) => void) => () => void;
  update: (dt: number) => void;
  dispose: () => void;
}

function createNoiseBuffer(ctx: AudioContext, seconds = 3.0, pink = true): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;

    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (pink) {
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
        b6 = white * 0.115926;
      } else {
        data[i] = white * 0.18;
      }
    }
  }
  return buffer;
}

/**
 * 100% self-hosted Web Audio API procedural Singapore soundscape.
 * Reacts live to Weather (tropical rain + distant thunder), altitude/flight speed
 * (high-altitude wind rush), street/waterfront hum, and daytime birds / night cicadas.
 * Starts muted to respect browser autoplay policies and suspends cleanly on hidden tabs.
 */
export function createSingaporeSoundscape(sg: SgDebugApi): SoundscapeController {
  const prefs = readUserPrefs();
  // Always start muted until explicit user gesture, while remembering preferred volume
  let enabled = false;
  let volume = prefs.soundVolume;
  let pausedByTab = false;

  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let rainGain: GainNode | null = null;
  let rainFilter: BiquadFilterNode | null = null;
  let windGain: GainNode | null = null;
  let windFilter: BiquadFilterNode | null = null;
  let cityGain: GainNode | null = null;
  let cicadaGain: GainNode | null = null;
  let cicadaOsc: OscillatorNode | null = null;
  let cicadaLfo: OscillatorNode | null = null;

  let rainLevel = 0;
  let windLevel = 0;
  let cityLevel = 0;
  let natureLevel = 0;
  let thunderCooldown = 14;
  let birdCooldown = 9;

  const listeners = new Set<(state: SoundscapeState) => void>();

  const snapshot = (): SoundscapeState => ({
    enabled,
    volume: Number(volume.toFixed(2)),
    pausedByTab,
    rainLevel: Number(rainLevel.toFixed(2)),
    windLevel: Number(windLevel.toFixed(2)),
    cityLevel: Number(cityLevel.toFixed(2)),
    natureLevel: Number(natureLevel.toFixed(2)),
  });

  const emit = () => {
    const snap = snapshot();
    for (const fn of listeners) fn(snap);
  };

  const ensureAudioGraph = (): AudioContext | null => {
    if (ctx) return ctx;
    const AudioCtxCtor = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioCtxCtor) return null;

    const ac = new AudioCtxCtor();
    const pinkBuf = createNoiseBuffer(ac, 3.5, true);
    const whiteBuf = createNoiseBuffer(ac, 2.5, false);

    const master = ac.createGain();
    master.gain.value = 0;
    master.connect(ac.destination);

    // 1. Tropical rain bed (band-shaped stereo noise)
    const rainSrc = ac.createBufferSource();
    rainSrc.buffer = whiteBuf;
    rainSrc.loop = true;
    const rFilter = ac.createBiquadFilter();
    rFilter.type = 'bandpass';
    rFilter.frequency.value = 1850;
    rFilter.Q.value = 0.55;
    const rGain = ac.createGain();
    rGain.gain.value = 0;
    rainSrc.connect(rFilter);
    rFilter.connect(rGain);
    rGain.connect(master);
    rainSrc.start();

    // 2. High-altitude wind rush
    const windSrc = ac.createBufferSource();
    windSrc.buffer = pinkBuf;
    windSrc.loop = true;
    const wFilter = ac.createBiquadFilter();
    wFilter.type = 'bandpass';
    wFilter.frequency.value = 360;
    wFilter.Q.value = 1.4;
    const wGain = ac.createGain();
    wGain.gain.value = 0;
    windSrc.connect(wFilter);
    wFilter.connect(wGain);
    wGain.connect(master);
    windSrc.start();

    // 3. Soft Singapore urban / waterfront hum
    const citySrc = ac.createBufferSource();
    citySrc.buffer = pinkBuf;
    citySrc.loop = true;
    const cFilter = ac.createBiquadFilter();
    cFilter.type = 'lowpass';
    cFilter.frequency.value = 240;
    const cGain = ac.createGain();
    cGain.gain.value = 0;
    citySrc.connect(cFilter);
    cFilter.connect(cGain);
    cGain.connect(master);
    citySrc.start();

    // 4. Evening tropical cicada shimmer (high sine modulated by soft rhythmic LFO)
    const cOsc = ac.createOscillator();
    cOsc.type = 'triangle';
    cOsc.frequency.value = 4350;
    const cLfo = ac.createOscillator();
    cLfo.type = 'sine';
    cLfo.frequency.value = 6.2;
    const lfoDepth = ac.createGain();
    lfoDepth.gain.value = 0.008;
    const ciGain = ac.createGain();
    ciGain.gain.value = 0;
    const ciFilter = ac.createBiquadFilter();
    ciFilter.type = 'bandpass';
    ciFilter.frequency.value = 4400;
    ciFilter.Q.value = 4.0;
    cLfo.connect(lfoDepth);
    lfoDepth.connect(ciGain.gain);
    cOsc.connect(ciFilter);
    ciFilter.connect(ciGain);
    ciGain.connect(master);
    cOsc.start();
    cLfo.start();

    ctx = ac;
    masterGain = master;
    rainGain = rGain;
    rainFilter = rFilter;
    windGain = wGain;
    windFilter = wFilter;
    cityGain = cGain;
    cicadaGain = ciGain;
    cicadaOsc = cOsc;
    cicadaLfo = cLfo;
    return ac;
  };

  const triggerDistantThunder = () => {
    if (!ctx || !masterGain || !enabled || pausedByTab) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filt = ctx.createBiquadFilter();
    const env = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(58 + Math.random() * 18, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 2.4);
    filt.type = 'lowpass';
    filt.frequency.value = 95;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.11, now + 0.25);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 2.8);
    osc.connect(filt);
    filt.connect(env);
    env.connect(masterGain);
    osc.start(now);
    osc.stop(now + 2.9);
  };

  const triggerTropicalBirdChirp = () => {
    if (!ctx || !masterGain || !enabled || pausedByTab) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'sine';
    const base = 1850 + Math.random() * 650;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.38, now + 0.14);
    osc.frequency.exponentialRampToValueAtTime(base * 1.12, now + 0.26);
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.018, now + 0.04);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.29);
    osc.connect(env);
    env.connect(masterGain);
    osc.start(now);
    osc.stop(now + 0.31);
  };

  const handleVisibility = () => {
    pausedByTab = document.hidden;
    if (!ctx || !masterGain) return;
    if (pausedByTab) {
      masterGain.gain.setTargetAtTime(0, ctx.currentTime, 0.15);
      if (ctx.state === 'running') {
        void ctx.suspend().catch((err) => console.debug('Audio suspend skipped:', err));
      }
    } else if (enabled) {
      if (ctx.state === 'suspended') {
        void ctx.resume().catch((err) => console.debug('Audio resume skipped:', err));
      }
      masterGain.gain.setTargetAtTime(volume, ctx.currentTime, 0.25);
    }
    emit();
  };

  document.addEventListener('visibilitychange', handleVisibility);

  return {
    getState: snapshot,
    setEnabled: async (on: boolean) => {
      enabled = on;
      writeUserPrefs({ soundEnabled: on });
      if (on) {
        const ac = ensureAudioGraph();
        if (ac && masterGain) {
          if (ac.state === 'suspended') {
            await ac.resume().catch((err) => console.debug('Audio unlock deferred:', err));
          }
          masterGain.gain.setTargetAtTime(pausedByTab ? 0 : volume, ac.currentTime, 0.25);
        }
      } else if (ctx && masterGain) {
        masterGain.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
      }
      emit();
    },
    setVolume: (vol: number) => {
      volume = Math.max(0, Math.min(1, vol));
      writeUserPrefs({ soundVolume: volume });
      if (ctx && masterGain && enabled && !pausedByTab) {
        masterGain.gain.setTargetAtTime(volume, ctx.currentTime, 0.1);
      }
      emit();
    },
    subscribe: (fn) => {
      listeners.add(fn);
      fn(snapshot());
      return () => {
        listeners.delete(fn);
      };
    },
    update: (dt: number) => {
      if (!enabled || pausedByTab || !ctx || !rainGain || !windGain || !cityGain || !cicadaGain) {
        return;
      }

      const pos = sg.pos();
      const night = sg.game.env?.night ?? 0;
      const weatherRain = window.__sgWeather?.get().rainAmount ?? 0;

      // Altitude above local terrain
      const groundY = sg.game.region.height(pos.x, pos.z);
      const agl = Math.max(0, pos.y - groundY);

      // 1. Rain mix (stronger at street/low altitude, softer above clouds)
      const rainAltAtten = 1.0 - Math.min(0.6, Math.max(0, (agl - 180) / 500));
      rainLevel = Math.max(0, Math.min(1, weatherRain * rainAltAtten));

      // 2. Wind rush builds smoothly above 35 m and scales with flying speed
      const altWind = Math.min(1, Math.max(0, (agl - 28) / 220));
      const speedWind = Math.min(0.65, (pos.speed || 0) / 110);
      windLevel = Math.min(1, altWind * 0.72 + speedWind * 0.5 + weatherRain * 0.18);

      // 3. Street/city ambience fades smoothly as you ascend
      cityLevel = Math.max(0.06, 1.0 - Math.min(1, agl / 170)) * (1.0 - rainLevel * 0.35);

      // 4. Nature (evening cicadas / daytime birds) strongest near ground when not pouring
      natureLevel =
        Math.max(0, 1.0 - Math.min(1, agl / 95)) * Math.max(0, 1.0 - rainLevel * 1.4);

      const now = ctx.currentTime;
      rainGain.gain.setTargetAtTime(rainLevel * 0.42, now, 0.25);
      if (rainFilter) {
        rainFilter.frequency.setTargetAtTime(1400 + rainLevel * 950, now, 0.3);
      }

      windGain.gain.setTargetAtTime(windLevel * 0.38, now, 0.25);
      if (windFilter) {
        windFilter.frequency.setTargetAtTime(260 + windLevel * 480, now, 0.3);
      }

      cityGain.gain.setTargetAtTime(cityLevel * 0.28, now, 0.3);

      // Soft evening cicada shimmer after dusk
      const cicadaTarget = night > 0.35 ? natureLevel * Math.min(1, (night - 0.35) * 1.8) * 0.014 : 0;
      cicadaGain.gain.setTargetAtTime(cicadaTarget, now, 0.4);

      // Occasional distant thunder during heavy tropical rain
      if (rainLevel > 0.55) {
        thunderCooldown -= dt;
        if (thunderCooldown <= 0) {
          triggerDistantThunder();
          thunderCooldown = 16 + Math.random() * 18;
        }
      }

      // Subtle daytime tropical bird chirps near low-altitude parks & waterfronts
      if (night < 0.25 && natureLevel > 0.45) {
        birdCooldown -= dt;
        if (birdCooldown <= 0) {
          triggerTropicalBirdChirp();
          birdCooldown = 9 + Math.random() * 12;
        }
      }
    },
    dispose: () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      try {
        cicadaOsc?.stop();
        cicadaLfo?.stop();
      } catch {
        // Oscillators already stopped
      }
      if (ctx) {
        void ctx.close().catch((err) => console.debug('AudioContext close skipped:', err));
        ctx = null;
      }
      listeners.clear();
    },
  };
}
