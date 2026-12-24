import {
  KIND_COLOR,
  KIND_LABEL,
  findNearestPlace,
  formatDistance,
  type PlaceRecord,
} from '../data/places';
import type { NavStore } from './state';

export interface LocationPlateController {
  update: (x: number, y: number, z: number, groundY: number, flying: boolean) => void;
  dispose: () => void;
}

export function createLocationPlate(
  root: HTMLElement,
  places: PlaceRecord[],
  store: NavStore
): LocationPlateController {
  const wrap = document.createElement('div');
  wrap.className = 'sg-plate-wrap sg-hud-hide-on-menu';

  const plate = document.createElement('div');
  plate.className = 'sg-plate';
  plate.setAttribute('aria-live', 'polite');

  const head = document.createElement('div');
  head.className = 'sg-plate-head';

  const nameEl = document.createElement('span');
  nameEl.className = 'sg-plate-name';
  nameEl.textContent = 'Marina Bay';

  const kindEl = document.createElement('span');
  kindEl.className = 'sg-kind-pill';
  kindEl.textContent = 'Landmark';

  head.append(nameEl, kindEl);

  const noteEl = document.createElement('p');
  noteEl.className = 'sg-plate-note';
  noteEl.textContent = 'Singapore · 1.285° N, 103.856° E';

  plate.append(head, noteEl);

  // Quick discovery action pills
  const actions = document.createElement('div');
  actions.className = 'sg-plate-actions';

  const searchBtn = document.createElement('button');
  searchBtn.type = 'button';
  searchBtn.className = 'sg-pill-btn';
  searchBtn.dataset.testid = 'open-search';
  searchBtn.innerHTML = `Search ${places.length} places <kbd>/</kbd>`;
  searchBtn.addEventListener('click', () => store.setSearchOpen(true));

  const mapBtn = document.createElement('button');
  mapBtn.type = 'button';
  mapBtn.className = 'sg-pill-btn';
  mapBtn.dataset.testid = 'open-map';
  mapBtn.innerHTML = 'Full Map <kbd>M</kbd>';
  mapBtn.addEventListener('click', () => store.setMapOpen(true));

  actions.append(searchBtn, mapBtn);

  // Active waypoint banner chip
  const wpChip = document.createElement('div');
  wpChip.className = 'sg-wp-chip';
  wpChip.hidden = true;
  wpChip.dataset.testid = 'waypoint-chip';

  const wpDot = document.createElement('span');
  wpDot.className = 'sg-wp-dot';

  const wpText = document.createElement('span');
  wpText.className = 'sg-wp-text';

  const wpDist = document.createElement('span');
  wpDist.className = 'sg-wp-dist';

  const wpClear = document.createElement('button');
  wpClear.type = 'button';
  wpClear.className = 'sg-wp-clear';
  wpClear.textContent = 'Clear';
  wpClear.title = 'Clear waypoint (X)';
  wpClear.addEventListener('click', () => store.clearWaypoint('Waypoint cleared'));

  wpChip.append(wpDot, wpText, wpDist, wpClear);

  // Center toast
  const toastEl = document.createElement('div');
  toastEl.className = 'sg-toast';
  toastEl.setAttribute('role', 'status');

  wrap.append(plate, actions, wpChip);
  root.append(wrap, toastEl);

  let lastCheckX = Infinity;
  let lastCheckZ = Infinity;
  let currentNearest: { place: PlaceRecord; dist: number } | null = null;

  const unsub = store.subscribe((snap) => {
    if (snap.waypoint) {
      wpChip.hidden = false;
      wpText.textContent = snap.waypoint.name;
    } else {
      wpChip.hidden = true;
    }

    if (snap.toast) {
      toastEl.textContent = snap.toast;
      toastEl.classList.add('show');
    } else {
      toastEl.classList.remove('show');
    }
  });

  return {
    update(x: number, y: number, z: number, groundY: number, flying: boolean) {
      // Refresh nearest place whenever camera moves > 20 m
      if (Math.hypot(x - lastCheckX, z - lastCheckZ) > 20 || !currentNearest) {
        lastCheckX = x;
        lastCheckZ = z;
        currentNearest = findNearestPlace(places, x, z);
        if (currentNearest) {
          const { place, dist } = currentNearest;
          nameEl.textContent = dist < 450 ? place.name : `Near ${place.name}`;
          kindEl.textContent = KIND_LABEL[place.kind];
          kindEl.style.color = KIND_COLOR[place.kind];
        }
      }

      if (currentNearest) {
        const alt = Math.max(0, Math.round(y - Math.max(0, groundY)));
        const altSuffix = flying ? ` · Flying ${alt} m` : '';
        if (currentNearest.place.blurb && currentNearest.dist < 420) {
          noteEl.textContent = `${currentNearest.place.blurb}${altSuffix}`;
        } else {
          noteEl.textContent = `${formatDistance(currentNearest.dist)} from ${currentNearest.place.name}${altSuffix}`;
        }
      }

      const wp = store.get().waypoint;
      if (wp) {
        const dist = Math.hypot(wp.x - x, wp.z - z);
        wpDist.textContent = formatDistance(dist);
      }
    },
    dispose() {
      unsub();
      wrap.remove();
      toastEl.remove();
    },
  };
}
