import { notifyPopoverOpen, onOtherPopoverOpen } from '../lib/popover';
import type { SgDebugApi } from '../types/sg';
import {
  createSingaporeSoundscape,
  type SoundscapeController,
  type SoundscapeState,
} from './soundscape';

export interface SgAudioApi {
  get: () => SoundscapeState;
  setEnabled: (on: boolean) => Promise<void>;
  setVolume: (v: number) => void;
}

declare global {
  interface Window {
    __sgAudio?: SgAudioApi;
  }
}

export function mountAudioSuite(sg: SgDebugApi): SoundscapeController {
  const soundscape = createSingaporeSoundscape(sg);
  const isClean = new URLSearchParams(location.search).has('clean');

  if (!isClean) {
    mountAudioPill(soundscape);
  }

  let lastT = performance.now();
  let rafId = 0;
  let disposed = false;

  const tick = (now: number) => {
    if (disposed) return;
    const dt = Math.min(0.1, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    if (!document.hidden) {
      soundscape.update(dt);
    }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);

  window.__sgAudio = {
    get: () => soundscape.getState(),
    setEnabled: (on) => soundscape.setEnabled(on),
    setVolume: (v) => soundscape.setVolume(v),
  };

  const origDispose = soundscape.dispose.bind(soundscape);
  soundscape.dispose = () => {
    disposed = true;
    cancelAnimationFrame(rafId);
    origDispose();
  };

  return soundscape;
}

function mountAudioPill(soundscape: SoundscapeController): void {
  const actionsHost = document.querySelector('.sg-plate-actions');
  if (!actionsHost) return;

  const anchor = document.createElement('div');
  anchor.className = 'sg-audio-anchor';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'sg-pill-btn';
  trigger.dataset.testid = 'audio-toggle';
  trigger.setAttribute('aria-expanded', 'false');
  trigger.textContent = 'Sound · Off';

  const popover = document.createElement('div');
  popover.className = 'sg-audio-pop';
  popover.hidden = true;
  popover.dataset.testid = 'audio-popover';

  const headerRow = document.createElement('div');
  headerRow.className = 'sg-audio-row';

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'sg-weather-opt';
  toggleBtn.dataset.testid = 'audio-enable-btn';
  toggleBtn.innerHTML = '<span>Singapore Ambience</span><small>Rain, altitude wind, city & nature</small>';
  toggleBtn.addEventListener('click', () => {
    const cur = soundscape.getState();
    void soundscape.setEnabled(!cur.enabled);
  });
  headerRow.append(toggleBtn);

  const volWrap = document.createElement('label');
  volWrap.className = 'sg-audio-vol';
  const volLabel = document.createElement('span');
  volLabel.textContent = 'Volume';
  const volInput = document.createElement('input');
  volInput.type = 'range';
  volInput.min = '0';
  volInput.max = '100';
  volInput.value = String(Math.round(soundscape.getState().volume * 100));
  volInput.setAttribute('aria-label', 'Ambient soundscape volume');
  volInput.addEventListener('input', () => {
    soundscape.setVolume(Number(volInput.value) / 100);
  });
  volWrap.append(volLabel, volInput);

  const note = document.createElement('div');
  note.className = 'sg-weather-status';
  note.textContent = 'Procedural Web Audio · Auto-pauses in background tabs';

  popover.append(headerRow, volWrap, note);

  const setOpen = (open: boolean) => {
    if (open) notifyPopoverOpen('audio');
    popover.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
  };

  onOtherPopoverOpen('audio', () => setOpen(false));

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

  soundscape.subscribe((st) => {
    trigger.textContent = st.enabled ? 'Sound · On' : 'Sound · Off';
    toggleBtn.setAttribute('aria-pressed', String(st.enabled));
    volInput.value = String(Math.round(st.volume * 100));
  });

  anchor.append(trigger, popover);
  actionsHost.append(anchor);
}
