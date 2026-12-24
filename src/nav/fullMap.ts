import {
  KIND_COLOR,
  KIND_LABEL,
  findNearestPlace,
  formatDistance,
  matchesFilter,
  type IslandBounds,
  type MapFilterCategory,
  type PlaceRecord,
} from '../data/places';
import type { NavStore, Waypoint } from './state';

export interface FullMapActions {
  getPlayerState: () => { x: number; z: number; bearing: number; flying: boolean };
  toLatLon: (x: number, z: number) => [number, number];
  onSetWaypoint: (wp: Waypoint) => void;
  onTeleportWalk: (x: number, z: number, label: string) => void;
  onTeleportFly: (x: number, z: number, label: string) => void;
}

const FILTERS: Array<{ id: MapFilterCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'landmark', label: 'Landmarks' },
  { id: 'transit', label: 'MRT / LRT' },
  { id: 'town', label: 'Towns' },
  { id: 'nature', label: 'Nature' },
];

interface MapSelection {
  name: string;
  subtitle: string;
  x: number;
  z: number;
  kind?: PlaceRecord['kind'];
}

export function createFullMap(
  root: HTMLElement,
  bounds: IslandBounds,
  places: PlaceRecord[],
  mapImage: HTMLImageElement,
  store: NavStore,
  actions: FullMapActions
): { update: () => void; dispose: () => void } {
  const overlay = document.createElement('section');
  overlay.className = 'sg-fullmap';
  overlay.hidden = true;
  overlay.setAttribute('aria-label', 'Full Singapore Map');
  overlay.dataset.testid = 'fullmap-overlay';

  // Top bar
  const bar = document.createElement('div');
  bar.className = 'sg-fullmap-bar';

  const title = document.createElement('span');
  title.className = 'sg-fullmap-title';
  title.textContent = 'Singapore Map';

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'sg-fullmap-search';
  searchInput.placeholder = `Filter ${places.length} places…`;
  searchInput.setAttribute('aria-label', 'Filter Singapore places on map');
  searchInput.autocomplete = 'off';

  const filterWrap = document.createElement('div');
  filterWrap.className = 'sg-fullmap-filters';
  const filterBtns = FILTERS.map((f) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sg-filter-chip';
    b.textContent = f.label;
    b.setAttribute('aria-pressed', String(f.id === store.get().filter));
    b.addEventListener('click', () => store.setFilter(f.id));
    filterWrap.append(b);
    return b;
  });

  const spacer = document.createElement('div');
  spacer.className = 'sg-fullmap-spacer';

  const orientBtn = document.createElement('button');
  orientBtn.type = 'button';
  orientBtn.className = 'sg-act-btn';
  orientBtn.addEventListener('click', () => store.toggleHeadingUp());

  const centerBtn = document.createElement('button');
  centerBtn.type = 'button';
  centerBtn.className = 'sg-act-btn';
  centerBtn.textContent = 'Center on Me';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'sg-act-btn';
  closeBtn.textContent = 'Close (M)';
  closeBtn.dataset.testid = 'fullmap-close';
  closeBtn.addEventListener('click', () => store.setMapOpen(false));

  bar.append(title, searchInput, filterWrap, spacer, orientBtn, centerBtn, closeBtn);

  // Interactive canvas stage
  const stage = document.createElement('div');
  stage.className = 'sg-fullmap-stage';

  const canvas = document.createElement('canvas');
  canvas.className = 'sg-fullmap-canvas';
  canvas.dataset.testid = 'fullmap-canvas';
  const ctx = canvas.getContext('2d');

  // Floating map zoom controls (essential for mobile/tablet & quick keyboardless zoom)
  const zoomWrap = document.createElement('div');
  zoomWrap.className = 'sg-map-zoom';
  const zoomInBtn = document.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.className = 'sg-act-btn';
  zoomInBtn.textContent = '+';
  zoomInBtn.setAttribute('aria-label', 'Zoom in map');
  const zoomOutBtn = document.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.className = 'sg-act-btn';
  zoomOutBtn.textContent = '−';
  zoomOutBtn.setAttribute('aria-label', 'Zoom out map');
  const zoomFitBtn = document.createElement('button');
  zoomFitBtn.type = 'button';
  zoomFitBtn.className = 'sg-act-btn';
  zoomFitBtn.textContent = 'Fit';
  zoomFitBtn.setAttribute('aria-label', 'Fit entire island');
  zoomWrap.append(zoomInBtn, zoomOutBtn, zoomFitBtn);

  const help = document.createElement('div');
  help.className = 'sg-map-help';
  help.textContent =
    'Click any spot to Set Waypoint or Teleport · Right-click to drop Waypoint · Drag to pan · Scroll/Pinch to zoom';

  // Floating selection card
  const card = document.createElement('div');
  card.className = 'sg-map-card';
  card.hidden = true;
  card.dataset.testid = 'fullmap-card';

  const cardHead = document.createElement('div');
  cardHead.className = 'sg-map-card-head';

  const cardTitles = document.createElement('div');
  const cardTitle = document.createElement('h3');
  cardTitle.className = 'sg-map-card-title';
  const cardSub = document.createElement('p');
  cardSub.className = 'sg-map-card-sub';
  cardTitles.append(cardTitle, cardSub);

  const cardDismiss = document.createElement('button');
  cardDismiss.type = 'button';
  cardDismiss.className = 'sg-act-btn';
  cardDismiss.textContent = '×';
  cardDismiss.setAttribute('aria-label', 'Dismiss selected location');
  cardDismiss.addEventListener('click', () => {
    selected = null;
    card.hidden = true;
    draw();
  });

  cardHead.append(cardTitles, cardDismiss);

  const cardActions = document.createElement('div');
  cardActions.className = 'sg-map-card-actions';

  const setWpBtn = document.createElement('button');
  setWpBtn.type = 'button';
  setWpBtn.className = 'sg-act-btn primary full';
  setWpBtn.textContent = 'Set 3D Sky Waypoint';
  setWpBtn.dataset.testid = 'fullmap-set-waypoint';

  const walkBtn = document.createElement('button');
  walkBtn.type = 'button';
  walkBtn.className = 'sg-act-btn';
  walkBtn.textContent = 'Teleport (Walk)';
  walkBtn.dataset.testid = 'fullmap-teleport-walk';

  const flyBtn = document.createElement('button');
  flyBtn.type = 'button';
  flyBtn.className = 'sg-act-btn';
  flyBtn.textContent = 'Teleport (Fly)';
  flyBtn.dataset.testid = 'fullmap-teleport-fly';

  const clearWpBtn = document.createElement('button');
  clearWpBtn.type = 'button';
  clearWpBtn.className = 'sg-act-btn full';
  clearWpBtn.textContent = 'Clear Active Waypoint';
  clearWpBtn.hidden = true;
  clearWpBtn.addEventListener('click', () => {
    store.clearWaypoint('Waypoint cleared');
    draw();
  });

  cardActions.append(setWpBtn, walkBtn, flyBtn, clearWpBtn);
  card.append(cardHead, cardActions);

  stage.append(canvas, zoomWrap, help, card);
  overlay.append(bar, stage);
  root.append(overlay);

  // View transform: camera center in world metres + pixels per metre
  let viewX = 0;
  let viewZ = -2000;
  let pxPerM = 0.025;
  let selected: MapSelection | null = null;
  let hoveredPlace: PlaceRecord | null = null;

  const fitIsland = () => {
    const w = stage.clientWidth || window.innerWidth;
    const h = stage.clientHeight || window.innerHeight - 60;
    pxPerM = Math.min((w * 0.9) / bounds.width, (h * 0.9) / bounds.height);
    viewX = bounds.x0 + bounds.width * 0.5;
    viewZ = bounds.z0 + bounds.height * 0.5;
  };

  const centerOnPlayer = (zoomToLocal = false) => {
    const p = actions.getPlayerState();
    viewX = p.x;
    viewZ = p.z;
    if (zoomToLocal) {
      pxPerM = Math.max(pxPerM, 0.08);
    }
    draw();
  };

  centerBtn.addEventListener('click', () => centerOnPlayer(true));

  const worldToScreen = (wx: number, wz: number): [number, number] => {
    const w = stage.clientWidth || window.innerWidth;
    const h = stage.clientHeight || window.innerHeight - 60;
    return [w * 0.5 + (wx - viewX) * pxPerM, h * 0.5 + (wz - viewZ) * pxPerM];
  };

  const screenToWorld = (sx: number, sy: number): [number, number] => {
    const w = stage.clientWidth || window.innerWidth;
    const h = stage.clientHeight || window.innerHeight - 60;
    return [viewX + (sx - w * 0.5) / pxPerM, viewZ + (sy - h * 0.5) / pxPerM];
  };

  const visiblePlaces = (): PlaceRecord[] => {
    const filter = store.get().filter;
    const q = searchInput.value.trim().toLowerCase();
    return places.filter((p) => {
      if (!matchesFilter(p.kind, filter)) return false;
      if (q && !p.searchKey.includes(q)) return false;
      return true;
    });
  };

  const pickPlaceAt = (sx: number, sy: number): PlaceRecord | null => {
    let best: PlaceRecord | null = null;
    let bestD = 14;
    for (const p of visiblePlaces()) {
      const [px, py] = worldToScreen(p.x, p.z);
      const d = Math.hypot(px - sx, py - sy);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  };

  const selectPoint = (sx: number, sy: number) => {
    const hit = pickPlaceAt(sx, sy);
    const player = actions.getPlayerState();
    if (hit) {
      const dist = Math.hypot(hit.x - player.x, hit.z - player.z);
      const [lat, lon] = actions.toLatLon(hit.x, hit.z);
      selected = {
        name: hit.name,
        subtitle: `${KIND_LABEL[hit.kind]} · ${formatDistance(dist)} away · ${lat.toFixed(4)}° N, ${lon.toFixed(4)}° E`,
        x: hit.x,
        z: hit.z,
        kind: hit.kind,
      };
    } else {
      const [wx, wz] = screenToWorld(sx, sy);
      const nearest = findNearestPlace(places, wx, wz);
      const dist = Math.hypot(wx - player.x, wz - player.z);
      const [lat, lon] = actions.toLatLon(wx, wz);
      selected = {
        name: nearest ? `Near ${nearest.place.name}` : 'Custom Location',
        subtitle: `${formatDistance(dist)} away · ${lat.toFixed(4)}° N, ${lon.toFixed(4)}° E`,
        x: wx,
        z: wz,
      };
    }
    cardTitle.textContent = selected.name;
    cardSub.textContent = selected.subtitle;
    clearWpBtn.hidden = !store.get().waypoint;
    card.hidden = false;
    draw();
  };

  setWpBtn.addEventListener('click', () => {
    if (!selected) return;
    actions.onSetWaypoint({
      name: selected.name,
      x: selected.x,
      z: selected.z,
      kind: selected.kind,
    });
    clearWpBtn.hidden = false;
    draw();
  });

  walkBtn.addEventListener('click', () => {
    if (!selected) return;
    const { x, z, name } = selected;
    store.setMapOpen(false);
    actions.onTeleportWalk(x, z, name);
  });

  flyBtn.addEventListener('click', () => {
    if (!selected) return;
    const { x, z, name } = selected;
    store.setMapOpen(false);
    actions.onTeleportFly(x, z, name);
  });

  // Pan, Two-Finger Pinch Zoom & Click interaction
  const activePointers = new Map<number, { x: number; y: number }>();
  let dragging = false;
  let pinching = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let startViewX = 0;
  let startViewZ = 0;
  let pinchStartDist = 0;
  let pinchStartPxPerM = 0;

  const zoomAt = (sx: number, sy: number, factor: number) => {
    const [wxBefore, wzBefore] = screenToWorld(sx, sy);
    pxPerM = Math.min(0.65, Math.max(0.012, pxPerM * factor));
    const [wxAfter, wzAfter] = screenToWorld(sx, sy);
    viewX += wxBefore - wxAfter;
    viewZ += wzBefore - wzAfter;
    draw();
  };

  zoomInBtn.addEventListener('click', () => {
    const w = stage.clientWidth || window.innerWidth;
    const h = stage.clientHeight || window.innerHeight - 60;
    zoomAt(w * 0.5, h * 0.5, 1.45);
  });

  zoomOutBtn.addEventListener('click', () => {
    const w = stage.clientWidth || window.innerWidth;
    const h = stage.clientHeight || window.innerHeight - 60;
    zoomAt(w * 0.5, h * 0.5, 1 / 1.45);
  });

  zoomFitBtn.addEventListener('click', () => {
    fitIsland();
    draw();
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);

    if (activePointers.size === 2) {
      const pts = [...activePointers.values()];
      pinchStartDist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchStartPxPerM = pxPerM;
      pinching = true;
      dragging = false;
      moved = true;
      return;
    }

    dragging = true;
    moved = false;
    startX = e.clientX;
    startY = e.clientY;
    startViewX = viewX;
    startViewZ = viewZ;
    stage.classList.add('dragging');
  });

  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (activePointers.has(e.pointerId)) {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pinching && activePointers.size >= 2) {
      const pts = [...activePointers.values()];
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midSx = (pts[0].x + pts[1].x) * 0.5 - rect.left;
      const midSy = (pts[0].y + pts[1].y) * 0.5 - rect.top;
      const targetPx = Math.min(0.65, Math.max(0.012, pinchStartPxPerM * (dist / pinchStartDist)));
      const factor = targetPx / pxPerM;
      if (Number.isFinite(factor) && factor > 0) {
        zoomAt(midSx, midSy, factor);
      }
      return;
    }

    if (dragging) {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.hypot(dx, dy) > 4) moved = true;
      viewX = startViewX - dx / pxPerM;
      viewZ = startViewZ - dy / pxPerM;
      draw();
      return;
    }

    const hit = pickPlaceAt(sx, sy);
    if (hit !== hoveredPlace) {
      hoveredPlace = hit;
      canvas.style.cursor = hit ? 'pointer' : '';
      draw();
    }
  });

  const releasePointer = (e: PointerEvent) => {
    activePointers.delete(e.pointerId);
    if (pinching && activePointers.size < 2) {
      pinching = false;
    }
    if (!dragging) return;
    dragging = false;
    stage.classList.remove('dragging');
    if (!moved) {
      const rect = canvas.getBoundingClientRect();
      selectPoint(e.clientX - rect.left, e.clientY - rect.top);
    }
  };

  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', releasePointer);

  // GTA-style right-click anywhere to drop waypoint instantly
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const hit = pickPlaceAt(sx, sy);
    if (hit) {
      actions.onSetWaypoint({ name: hit.name, x: hit.x, z: hit.z, kind: hit.kind });
    } else {
      const [wx, wz] = screenToWorld(sx, sy);
      const nearest = findNearestPlace(places, wx, wz);
      actions.onSetWaypoint({
        name: nearest ? `Near ${nearest.place.name}` : 'Map Waypoint',
        x: wx,
        z: wz,
      });
    }
    selectPoint(sx, sy);
  });

  // Wheel zoom anchored at cursor
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0014));
    },
    { passive: false }
  );

  const focusPlaceOnMap = (place: PlaceRecord) => {
    viewX = place.x;
    viewZ = place.z;
    pxPerM = Math.max(pxPerM, 0.14);
    const [sx, sy] = worldToScreen(place.x, place.z);
    selectPoint(sx, sy);
  };

  searchInput.addEventListener('input', () => {
    const list = visiblePlaces();
    if (searchInput.value.trim().length >= 2 && list.length === 1) {
      viewX = list[0].x;
      viewZ = list[0].z;
      pxPerM = Math.max(pxPerM, 0.12);
    }
    draw();
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const list = visiblePlaces();
      if (list.length > 0) {
        e.preventDefault();
        focusPlaceOnMap(list[0]);
      }
    }
  });

  const draw = () => {
    if (!ctx || overlay.hidden) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = stage.clientWidth || window.innerWidth;
    const h = stage.clientHeight || window.innerHeight - 60;
    const cw = Math.round(w * dpr);
    const ch = Math.round(h * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#08131d';
    ctx.fillRect(0, 0, w, h);

    // Draw full-island base.webp
    if (mapImage.complete && mapImage.naturalWidth > 0) {
      const [x0, y0] = worldToScreen(bounds.x0, bounds.z0);
      const imgW = bounds.width * pxPerM;
      const imgH = bounds.height * pxPerM;
      ctx.drawImage(mapImage, x0, y0, imgW, imgH);
    }

    // Subtle coordinate grid (5 km spacing)
    const step = pxPerM > 0.1 ? 1000 : 5000;
    const [minWx, minWz] = screenToWorld(0, 0);
    const [maxWx, maxWz] = screenToWorld(w, h);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = Math.floor(minWx / step) * step; gx <= maxWx; gx += step) {
      const [sx] = worldToScreen(gx, 0);
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
    }
    for (let gz = Math.floor(minWz / step) * step; gz <= maxWz; gz += step) {
      const [, sy] = worldToScreen(0, gz);
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
    }
    ctx.stroke();

    // Place markers + decluttered labels
    const list = visiblePlaces();
    const qActive = searchInput.value.trim().length > 0;
    const placedLabels: Array<[number, number]> = [];

    for (const p of list) {
      const [sx, sy] = worldToScreen(p.x, p.z);
      if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;

      const isHovered = hoveredPlace?.id === p.id;
      const r = isHovered ? 6 : p.kind === 'landmark' ? 4.2 : p.kind === 'town' ? 3.8 : 2.9;

      ctx.fillStyle = KIND_COLOR[p.kind];
      ctx.strokeStyle = 'rgba(8, 18, 27, 0.9)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const shouldLabel =
        isHovered ||
        qActive ||
        p.kind === 'town' ||
        (p.kind === 'landmark' && pxPerM > 0.032) ||
        pxPerM > 0.095;

      if (shouldLabel) {
        const minSpacing = isHovered ? 0 : qActive ? 28 : 68;
        const collides = placedLabels.some(
          ([lx, ly]) => Math.abs(lx - sx) < minSpacing && Math.abs(ly - sy) < 16
        );
        if (!collides) {
          placedLabels.push([sx, sy]);
          ctx.font = isHovered ? '700 12.5px system-ui, sans-serif' : '500 11px system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = 'rgba(8, 16, 23, 0.86)';
          ctx.fillText(p.name, sx + r + 5, sy + 1);
          ctx.fillStyle = isHovered ? '#ffffff' : 'rgba(235, 245, 250, 0.92)';
          ctx.fillText(p.name, sx + r + 4, sy);
        }
      }
    }

    const player = actions.getPlayerState();
    const [px, py] = worldToScreen(player.x, player.z);
    const snap = store.get();

    // Selected click target marker
    if (selected) {
      const [tx, ty] = worldToScreen(selected.x, selected.z);
      ctx.strokeStyle = '#ffcf5c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tx, ty, 10, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Active waypoint + dashed route from player
    if (snap.waypoint) {
      const [wx, wy] = worldToScreen(snap.waypoint.x, snap.waypoint.z);
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 232, 255, 0.85)';
      ctx.lineWidth = 2.2;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(wx, wy);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = 'rgba(56, 232, 255, 0.25)';
      ctx.beginPath();
      ctx.arc(wx, wy, 14, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#38e8ff';
      ctx.strokeStyle = '#07141e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(wx, wy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 12px system-ui, sans-serif';
      ctx.fillStyle = '#b7f6ff';
      ctx.fillText(`★ ${snap.waypoint.name}`, wx + 10, wy - 10);
    }

    // Player directional chevron
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(player.bearing);
    ctx.fillStyle = '#d8433b';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(7.5, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-7.5, 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  };

  const onResize = () => {
    if (!overlay.hidden) draw();
  };
  window.addEventListener('resize', onResize);

  const unsub = store.subscribe((snap) => {
    const wasHidden = overlay.hidden;
    overlay.hidden = !snap.mapOpen;
    orientBtn.textContent = snap.headingUp ? 'Radar: Heading-Up' : 'Radar: North-Up';
    filterBtns.forEach((b, idx) =>
      b.setAttribute('aria-pressed', String(FILTERS[idx].id === snap.filter))
    );
    clearWpBtn.hidden = !snap.waypoint;

    if (snap.mapOpen && wasHidden) {
      if (pxPerM <= 0.026) fitIsland();
      requestAnimationFrame(() => draw());
    } else if (snap.mapOpen) {
      draw();
    }
  });

  return {
    update() {
      if (!overlay.hidden) draw();
    },
    dispose() {
      unsub();
      window.removeEventListener('resize', onResize);
      overlay.remove();
    },
  };
}
