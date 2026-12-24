import { notifyPopoverOpen, onOtherPopoverOpen } from '../lib/popover';
import type { PedestrianController } from '../life/pedestrians';
import type { SgDebugApi } from '../types/sg';
import {
  createQualityController,
  type QualitySnapshot,
  type QualityTier,
} from './quality';
import { installWalkFeel } from './walkFeel';

export interface SgQualityApi {
  set: (tier: QualityTier) => void;
  get: () => QualitySnapshot;
  walkFeelEnabled: () => boolean;
}

declare global {
  interface Window {
    __sgQuality?: SgQualityApi;
  }
}

const QUALITY_OPTIONS: Array<{ id: QualityTier; label: string; desc: string }> = [
  { id: 'auto', label: 'Auto', desc: 'Adaptive with sharp DPR guard' },
  { id: 'high', label: 'High', desc: 'Max sharpness, shadows & crowd' },
  { id: 'balanced', label: 'Balanced', desc: 'Smooth 1.35× DPR & full view' },
  { id: 'lite', label: 'Lite', desc: 'Safe mode for older devices (?lite=1)' },
];

export function mountPerfSuite(
  sg: SgDebugApi,
  crowd: PedestrianController,
  onTierChange?: (tier: QualityTier) => void
): void {
  const quality = createQualityController(sg, crowd, onTierChange);
  const walkFeel = installWalkFeel(sg);

  const isClean = new URLSearchParams(location.search).has('clean');
  if (!isClean) {
    mountQualityPill(quality);
  }

  window.__sgQuality = {
    set: (tier) => quality.setTier(tier),
    get: () => quality.getState(),
    walkFeelEnabled: () => walkFeel.isEnabled(),
  };
}

function mountQualityPill(quality: ReturnType<typeof createQualityController>): void {
  const actionsHost = document.querySelector('.sg-plate-actions');
  if (!actionsHost) return;

  const anchor = document.createElement('div');
  anchor.className = 'sg-weather-anchor';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'sg-pill-btn';
  trigger.dataset.testid = 'quality-toggle';
  trigger.setAttribute('aria-expanded', 'false');
  trigger.textContent = 'Quality · Auto';

  const popover = document.createElement('div');
  popover.className = 'sg-weather-pop';
  popover.hidden = true;
  popover.dataset.testid = 'quality-popover';

  const statusEl = document.createElement('div');
  statusEl.className = 'sg-weather-status';
  popover.append(statusEl);

  const optionBtns = QUALITY_OPTIONS.map((opt) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sg-weather-opt';
    btn.dataset.qualityOpt = opt.id;
    btn.innerHTML = `<span>${opt.label}</span><small>${opt.desc}</small>`;
    btn.addEventListener('click', () => {
      quality.setTier(opt.id);
      setOpen(false);
    });
    popover.append(btn);
    return btn;
  });

  const setOpen = (open: boolean) => {
    if (open) notifyPopoverOpen('quality');
    popover.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
  };

  onOtherPopoverOpen('quality', () => setOpen(false));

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

  quality.subscribe((snap) => {
    const label = QUALITY_OPTIONS.find((o) => o.id === snap.tier)?.label ?? 'Auto';
    trigger.textContent = `Quality · ${label}`;
    statusEl.textContent = `DPR ${snap.dpr}× · Crowd ${snap.pedestrianCap}${snap.dprLockedSharp ? ' · Sharp lock' : ''}`;
    optionBtns.forEach((btn, idx) => {
      btn.setAttribute('aria-pressed', String(QUALITY_OPTIONS[idx].id === snap.tier));
    });
  });

  anchor.append(trigger, popover);
  actionsHost.append(anchor);
}
