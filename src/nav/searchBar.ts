import {
  KIND_COLOR,
  KIND_LABEL,
  formatDistance,
  searchPlaces,
  type MapFilterCategory,
  type PlaceRecord,
} from '../data/places';
import type { NavStore } from './state';

export interface SearchActions {
  getPosition: () => { x: number; z: number };
  onSetWaypoint: (place: PlaceRecord) => void;
  onTeleportWalk: (place: PlaceRecord) => void;
  onTeleportFly: (place: PlaceRecord) => void;
}

const FILTERS: Array<{ id: MapFilterCategory; label: string }> = [
  { id: 'all', label: 'All (365+)' },
  { id: 'landmark', label: 'Landmarks' },
  { id: 'transit', label: 'MRT / LRT' },
  { id: 'town', label: 'Towns' },
  { id: 'nature', label: 'Peaks & Islands' },
];

export function createSearchPalette(
  root: HTMLElement,
  places: PlaceRecord[],
  store: NavStore,
  actions: SearchActions
): { dispose: () => void } {
  const backdrop = document.createElement('div');
  backdrop.className = 'sg-modal-backdrop';
  backdrop.hidden = true;
  backdrop.dataset.testid = 'search-modal';

  const card = document.createElement('div');
  card.className = 'sg-search-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Search Singapore places');

  const top = document.createElement('div');
  top.className = 'sg-search-top';

  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'sg-search-input';
  input.placeholder = 'Search any MRT, landmark, town, or island in Singapore…';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.dataset.testid = 'search-input';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'sg-act-btn';
  closeBtn.textContent = 'Esc';
  closeBtn.addEventListener('click', () => store.setSearchOpen(false));

  top.append(input, closeBtn);

  const filterBar = document.createElement('div');
  filterBar.className = 'sg-search-filters';

  let activeFilter: MapFilterCategory = 'all';
  const filterBtns = FILTERS.map((f) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sg-filter-chip';
    btn.textContent = f.id === 'all' ? `All (${places.length})` : f.label;
    btn.setAttribute('aria-pressed', String(f.id === activeFilter));
    btn.addEventListener('click', () => {
      activeFilter = f.id;
      for (const [idx, b] of filterBtns.entries()) {
        b.setAttribute('aria-pressed', String(FILTERS[idx].id === activeFilter));
      }
      selectedIndex = 0;
      renderResults();
      input.focus();
    });
    filterBar.append(btn);
    return btn;
  });

  const listEl = document.createElement('div');
  listEl.className = 'sg-search-list';
  listEl.dataset.testid = 'search-results';

  const foot = document.createElement('div');
  foot.className = 'sg-search-foot';
  foot.innerHTML =
    '<span><b>Enter</b> Set Waypoint · <b>Shift+Enter</b> Teleport (Walk) · <b>Alt+Enter</b> Fly</span><span>↑ ↓ Navigate</span>';

  card.append(top, filterBar, listEl, foot);
  backdrop.append(card);
  root.append(backdrop);

  let results: PlaceRecord[] = [];
  let selectedIndex = 0;

  const renderResults = () => {
    const pos = actions.getPosition();
    results = searchPlaces(places, input.value, activeFilter, 32);
    selectedIndex = Math.min(selectedIndex, Math.max(0, results.length - 1));
    listEl.innerHTML = '';

    if (results.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sg-search-sub';
      empty.style.padding = '22px 14px';
      empty.style.textAlign = 'center';
      empty.textContent = 'No matching Singapore places found.';
      listEl.append(empty);
      return;
    }

    results.forEach((place, idx) => {
      const row = document.createElement('div');
      row.className = idx === selectedIndex ? 'sg-search-row active' : 'sg-search-row';
      row.dataset.placeName = place.name;

      const meta = document.createElement('div');
      meta.className = 'sg-search-meta';

      const titleLine = document.createElement('div');
      titleLine.className = 'sg-search-title-line';

      const name = document.createElement('span');
      name.className = 'sg-search-name';
      name.textContent = place.name;

      const pill = document.createElement('span');
      pill.className = 'sg-kind-pill';
      pill.textContent = KIND_LABEL[place.kind];
      pill.style.color = KIND_COLOR[place.kind];

      titleLine.append(name, pill);

      const dist = Math.hypot(place.x - pos.x, place.z - pos.z);
      const sub = document.createElement('span');
      sub.className = 'sg-search-sub';
      sub.textContent = place.blurb
        ? `${formatDistance(dist)} away · ${place.blurb}`
        : `${formatDistance(dist)} away`;

      meta.append(titleLine, sub);

      const btns = document.createElement('div');
      btns.className = 'sg-search-btns';

      const wpBtn = document.createElement('button');
      wpBtn.type = 'button';
      wpBtn.className = 'sg-act-btn primary';
      wpBtn.textContent = 'Waypoint';
      wpBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        actions.onSetWaypoint(place);
        store.setSearchOpen(false);
      });

      const walkBtn = document.createElement('button');
      walkBtn.type = 'button';
      walkBtn.className = 'sg-act-btn';
      walkBtn.textContent = 'Walk';
      walkBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        actions.onTeleportWalk(place);
        store.setSearchOpen(false);
      });

      const flyBtn = document.createElement('button');
      flyBtn.type = 'button';
      flyBtn.className = 'sg-act-btn';
      flyBtn.textContent = 'Fly';
      flyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        actions.onTeleportFly(place);
        store.setSearchOpen(false);
      });

      btns.append(wpBtn, walkBtn, flyBtn);
      row.append(meta, btns);

      row.addEventListener('mouseenter', () => {
        selectedIndex = idx;
        updateHighlight();
      });
      row.addEventListener('click', () => {
        actions.onSetWaypoint(place);
        store.setSearchOpen(false);
      });

      listEl.append(row);
    });
  };

  const updateHighlight = () => {
    const rows = listEl.querySelectorAll('.sg-search-row');
    rows.forEach((r, i) => r.classList.toggle('active', i === selectedIndex));
    const activeRow = rows[selectedIndex] as HTMLElement | undefined;
    activeRow?.scrollIntoView({ block: 'nearest' });
  };

  input.addEventListener('input', () => {
    selectedIndex = 0;
    renderResults();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length > 0) {
        selectedIndex = (selectedIndex + 1) % results.length;
        updateHighlight();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length > 0) {
        selectedIndex = (selectedIndex - 1 + results.length) % results.length;
        updateHighlight();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = results[selectedIndex];
      if (!target) return;
      if (e.altKey) {
        actions.onTeleportFly(target);
      } else if (e.shiftKey) {
        actions.onTeleportWalk(target);
      } else {
        actions.onSetWaypoint(target);
      }
      store.setSearchOpen(false);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      store.setSearchOpen(false);
    }
  });

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) store.setSearchOpen(false);
  });

  const unsub = store.subscribe((snap) => {
    const wasHidden = backdrop.hidden;
    backdrop.hidden = !snap.searchOpen;
    if (snap.searchOpen && wasHidden) {
      input.value = '';
      selectedIndex = 0;
      renderResults();
      requestAnimationFrame(() => input.focus());
    }
  });

  return {
    dispose() {
      unsub();
      backdrop.remove();
    },
  };
}
