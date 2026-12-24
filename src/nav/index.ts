import '../styles/nav.css';
import {
  ISLAND_BASE_MAP_URL,
  loadIslandCatalog,
} from '../data/places';
import type { SgDebugApi } from '../types/sg';
import { createWaypointBeacon } from './beacon';
import { createFullMap } from './fullMap';
import { createLocationPlate } from './locationPlate';
import { createMiniMap } from './minimap';
import { createSearchPalette } from './searchBar';
import { NavStore, type NavSnapshot, type Waypoint } from './state';

export interface SgNavApi {
  placesCount: () => number;
  getState: () => NavSnapshot;
  setWaypoint: (wp: Waypoint | null) => void;
  clearWaypoint: () => void;
  openMap: () => void;
  closeMap: () => void;
  openSearch: () => void;
  closeSearch: () => void;
  beaconVisible: () => boolean;
}

declare global {
  interface Window {
    __sgNav?: SgNavApi;
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
}

export async function mountNavigationSuite(sg: SgDebugApi): Promise<void> {
  if (new URLSearchParams(location.search).has('clean')) return;

  const [catalog, T] = await Promise.all([loadIslandCatalog(sg), sg.three()]);
  const store = new NavStore();

  const root = document.createElement('div');
  root.className = 'sg-nav-root';
  document.body.append(root);

  // Load offline Singapore top-down base map once (shared by Mini-Map + Full Map)
  const mapImage = new Image();
  mapImage.decoding = 'async';
  const isPhone = matchMedia('(hover: none) and (pointer: coarse)').matches;
  mapImage.src = isPhone
    ? ISLAND_BASE_MAP_URL.replace('/island/base.webp', '/island/s/base.webp')
    : ISLAND_BASE_MAP_URL;

  const beacon = await createWaypointBeacon(sg, store);

  const getPlayerPose = () => {
    const g = sg.game;
    const flying = Boolean(g.fly?.on);
    const src = flying ? g.fly.pos : g.player.pos;
    const dir = new T.Vector3();
    g.cam.getWorldDirection(dir);
    // +X = East, -Z = North => atan2(dx, -dz) gives clockwise bearing from North (0 = N, PI/2 = E)
    const bearing = Math.atan2(dir.x, -dir.z);
    return {
      x: src.x,
      y: src.y,
      z: src.z,
      bearing,
      flying,
    };
  };

  let teleportBusy = false;
  const teleportTo = async (x: number, z: number, label: string, flyAlt = 0) => {
    if (teleportBusy) return;
    teleportBusy = true;
    store.showToast(flyAlt > 0 ? `Flying to ${label}…` : `Teleporting to ${label}…`, 2200);
    try {
      const pose = getPlayerPose();
      await sg.go(x, z, pose.bearing, flyAlt);
    } finally {
      teleportBusy = false;
    }
  };

  const plate = createLocationPlate(root, catalog.places, store);
  const minimap = createMiniMap(root, catalog.bounds, catalog.places, mapImage, store);
  const fullMap = createFullMap(root, catalog.bounds, catalog.places, mapImage, store, {
    getPlayerState: () => {
      const p = getPlayerPose();
      return { x: p.x, z: p.z, bearing: p.bearing, flying: p.flying };
    },
    toLatLon: (x, z) => sg.game.region.toLatLon(x, z),
    onSetWaypoint: (wp) => store.setWaypoint(wp, true),
    onTeleportWalk: (x, z, label) => {
      void teleportTo(x, z, label, 0);
    },
    onTeleportFly: (x, z, label) => {
      void teleportTo(x, z, label, 120);
    },
  });

  createSearchPalette(root, catalog.places, store, {
    getPosition: () => {
      const p = getPlayerPose();
      return { x: p.x, z: p.z };
    },
    onSetWaypoint: (place) =>
      store.setWaypoint({ name: place.name, x: place.x, z: place.z, kind: place.kind }, true),
    onTeleportWalk: (place) => {
      void teleportTo(place.x, place.z, place.name, 0);
    },
    onTeleportFly: (place) => {
      void teleportTo(place.x, place.z, place.name, 120);
    },
  });

  // Bubble-phase isolation on .sg-nav-root:
  // Allows inputs inside Search/FullMap to handle ArrowUp/Down/Enter/typing first,
  // then stops propagation before reaching the engine's bubble-phase window hotkeys (F, H, T, L, 0-9, WASD).
  root.addEventListener('keydown', (e) => {
    const snap = store.get();
    if (isEditableElement(e.target) || snap.searchOpen || snap.mapOpen) {
      e.stopPropagation();
    }
  });

  // Global shortcuts (capture phase only for shortcuts when not typing in an input)
  window.addEventListener(
    'keydown',
    (e) => {
      const snap = store.get();
      const typing = isEditableElement(e.target);

      // Cmd/Ctrl+K always toggles Search
      if ((e.metaKey || e.ctrlKey) && e.code === 'KeyK') {
        e.preventDefault();
        e.stopImmediatePropagation();
        store.setSearchOpen(!snap.searchOpen);
        return;
      }

      if (typing) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (snap.searchOpen) store.setSearchOpen(false);
          else if (snap.mapOpen) store.setMapOpen(false);
          else (e.target as HTMLElement).blur();
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;

      if (e.key === 'Escape') {
        if (snap.searchOpen) {
          e.preventDefault();
          e.stopImmediatePropagation();
          store.setSearchOpen(false);
          return;
        }
        if (snap.mapOpen) {
          e.preventDefault();
          e.stopImmediatePropagation();
          store.setMapOpen(false);
          return;
        }
      }

      if (e.key === '/' && sg.ready()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        store.setSearchOpen(!snap.searchOpen);
        return;
      }

      if (e.code === 'KeyM' && sg.ready()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        store.setMapOpen(!snap.mapOpen);
        return;
      }

      if (e.code === 'KeyX' && snap.waypoint && !snap.searchOpen && !snap.mapOpen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        store.clearWaypoint('Waypoint cleared');
        return;
      }

      // While full-screen map or search modal is open, swallow navigation keys so player doesn't wander blindly
      if (snap.mapOpen || snap.searchOpen) {
        e.stopImmediatePropagation();
      }
    },
    true
  );

  // Sync HUD + 3D Sky Beacon every animation frame
  let lastT = performance.now();
  const tick = (now: number) => {
    const dt = Math.min(0.1, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;

    if (sg.game?.region) {
      const pose = getPlayerPose();
      const groundY = sg.game.region.height(pose.x, pose.z);
      beacon.update(dt, sg.game.cam.position);
      plate.update(pose.x, pose.y, pose.z, groundY, pose.flying);
      minimap.update(dt, pose.x, pose.y, pose.z, groundY, pose.bearing, pose.flying);
      fullMap.update();
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  window.__sgNav = {
    placesCount: () => catalog.places.length,
    getState: () => store.get(),
    setWaypoint: (wp) => store.setWaypoint(wp, true),
    clearWaypoint: () => store.clearWaypoint('Waypoint cleared'),
    openMap: () => store.setMapOpen(true),
    closeMap: () => store.setMapOpen(false),
    openSearch: () => store.setSearchOpen(true),
    closeSearch: () => store.setSearchOpen(false),
    beaconVisible: () => beacon.isVisible(),
  };
}
