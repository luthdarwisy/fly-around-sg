import {
  KIND_COLOR,
  worldToUv,
  type IslandBounds,
  type PlaceRecord,
} from '../data/places';
import type { NavStore } from './state';

export interface MiniMapController {
  update: (
    dt: number,
    x: number,
    y: number,
    z: number,
    groundY: number,
    bearingRad: number,
    flying: boolean
  ) => void;
  dispose: () => void;
}

export function createMiniMap(
  root: HTMLElement,
  bounds: IslandBounds,
  places: PlaceRecord[],
  mapImage: HTMLImageElement,
  store: NavStore
): MiniMapController {
  const wrap = document.createElement('div');
  wrap.className = 'sg-minimap-wrap sg-hud-hide-on-menu';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'sg-minimap-btn';
  btn.ariaLabel = 'Open full Singapore map (M)';
  btn.title = 'Click or press M for full map';
  btn.dataset.testid = 'minimap-button';
  btn.addEventListener('click', () => store.setMapOpen(true));

  const canvas = document.createElement('canvas');
  canvas.className = 'sg-minimap-canvas';
  const ctx = canvas.getContext('2d');

  const badge = document.createElement('div');
  badge.className = 'sg-minimap-badge';

  const modeBadge = document.createElement('span');
  modeBadge.textContent = 'WALK';

  const hintBadge = document.createElement('span');
  hintBadge.textContent = 'M · Map';

  badge.append(modeBadge, hintBadge);
  btn.append(canvas, badge);
  wrap.append(btn);
  root.append(wrap);

  let currentRadius = 420;
  let lastDraw = 0;

  return {
    update(
      dt: number,
      x: number,
      y: number,
      z: number,
      groundY: number,
      bearingRad: number,
      flying: boolean
    ) {
      if (!ctx) return;
      const now = performance.now();
      // Cap radar redraws at ~30 Hz to keep GPU/CPU overhead negligible
      if (now - lastDraw < 32) return;
      lastDraw = now;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = btn.clientWidth || 184;
      const cssH = btn.clientHeight || 184;
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const alt = Math.max(0, y - Math.max(0, groundY));
      const targetRadius = flying
        ? Math.min(4800, 1400 + alt * 5.5)
        : 420;
      currentRadius += (targetRadius - currentRadius) * Math.min(1, dt * 6);
      modeBadge.textContent = flying ? `FLY ${Math.round(alt)}m` : 'WALK';

      const snap = store.get();
      const rot = snap.headingUp ? -bearingRad : 0;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      // Deep ocean fill
      ctx.fillStyle = '#0c1c28';
      ctx.fillRect(0, 0, cssW, cssH);

      const cx = cssW / 2;
      const cy = cssH / 2;
      const pxPerMetre = (cssW * 0.5) / currentRadius;

      // Draw rotated/translated Singapore base.webp centered on player
      if (mapImage.complete && mapImage.naturalWidth > 0) {
        const [u, v] = worldToUv(bounds, x, z);
        const imgW = bounds.width * pxPerMetre;
        const imgH = bounds.height * pxPerMetre;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);
        ctx.globalAlpha = 0.92;
        ctx.drawImage(mapImage, -u * imgW, -v * imgH, imgW, imgH);
        ctx.restore();
      }

      // Subtle radar range ring
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, cssW * 0.34, 0, Math.PI * 2);
      ctx.stroke();

      // Helper: project world delta (wx - x, wz - z) to minimap pixel coordinates
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);
      const project = (wx: number, wz: number): [number, number] => {
        const dx = (wx - x) * pxPerMetre;
        const dz = (wz - z) * pxPerMetre;
        return [cx + dx * cosR - dz * sinR, cy + dx * sinR + dz * cosR];
      };

      // Nearby place blips
      const cullDist = currentRadius * 1.45;
      for (const p of places) {
        if (Math.abs(p.x - x) > cullDist || Math.abs(p.z - z) > cullDist) continue;
        if (currentRadius > 1800 && p.kind !== 'landmark' && p.kind !== 'town') continue;
        const [px, py] = project(p.x, p.z);
        if (px < -8 || px > cssW + 8 || py < -8 || py > cssH + 8) continue;
        ctx.fillStyle = KIND_COLOR[p.kind];
        ctx.beginPath();
        ctx.arc(px, py, p.kind === 'landmark' ? 3 : 2.1, 0, Math.PI * 2);
        ctx.fill();
      }

      // Active waypoint line, pin, or rim chevron
      if (snap.waypoint) {
        const [wx, wy] = project(snap.waypoint.x, snap.waypoint.z);
        const rdx = wx - cx;
        const rdy = wy - cy;
        const rDist = Math.hypot(rdx, rdy);
        const rimLimit = cssW * 0.43;

        // Dashed cyan bearing line
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 232, 255, 0.85)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        if (rDist <= rimLimit) {
          ctx.lineTo(wx, wy);
        } else {
          ctx.lineTo(cx + (rdx / rDist) * rimLimit, cy + (rdy / rDist) * rimLimit);
        }
        ctx.stroke();
        ctx.restore();

        const pulse = 0.65 + 0.35 * Math.sin(now * 0.007);
        if (rDist <= rimLimit) {
          ctx.fillStyle = `rgba(56, 232, 255, ${0.32 * pulse})`;
          ctx.beginPath();
          ctx.arc(wx, wy, 9, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#38e8ff';
          ctx.strokeStyle = '#07141e';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(wx, wy, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          // Off-radar edge chevron pointing toward waypoint
          const ex = cx + (rdx / rDist) * rimLimit;
          const ey = cy + (rdy / rDist) * rimLimit;
          const ang = Math.atan2(rdy, rdx);
          ctx.save();
          ctx.translate(ex, ey);
          ctx.rotate(ang);
          ctx.fillStyle = '#38e8ff';
          ctx.strokeStyle = '#07141e';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(7, 0);
          ctx.lineTo(-5, -5);
          ctx.lineTo(-2.5, 0);
          ctx.lineTo(-5, 5);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }

      // North compass badge on radar rim
      const nAngle = rot - Math.PI / 2;
      const nx = cx + Math.cos(nAngle) * (cssW * 0.42);
      const ny = cy + Math.sin(nAngle) * (cssH * 0.42);
      ctx.fillStyle = 'rgba(10, 18, 24, 0.85)';
      ctx.beginPath();
      ctx.arc(nx, ny, 9.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff6b6b';
      ctx.font = '700 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('N', nx, ny + 0.5);

      // Player facing cone & arrow at center
      const playerRot = snap.headingUp ? 0 : bearingRad;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(playerRot);

      // Soft vision cone
      const cone = ctx.createRadialGradient(0, 0, 2, 0, 0, 32);
      cone.addColorStop(0, 'rgba(255, 255, 255, 0.38)');
      cone.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 32, -Math.PI * 0.72, -Math.PI * 0.28);
      ctx.closePath();
      ctx.fill();

      // Player chevron arrow
      ctx.fillStyle = '#d8433b';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, -8.5);
      ctx.lineTo(6.2, 6.5);
      ctx.lineTo(0, 3.2);
      ctx.lineTo(-6.2, 6.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    },
    dispose() {
      wrap.remove();
    },
  };
}
