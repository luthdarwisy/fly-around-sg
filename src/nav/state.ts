import type { MapFilterCategory, PlaceKind } from '../data/places';

export interface Waypoint {
  name: string;
  x: number;
  z: number;
  kind?: PlaceKind;
}

export interface NavSnapshot {
  waypoint: Waypoint | null;
  mapOpen: boolean;
  searchOpen: boolean;
  filter: MapFilterCategory;
  headingUp: boolean;
  toast: string | null;
}

type Listener = (state: NavSnapshot) => void;

export class NavStore {
  private state: NavSnapshot = {
    waypoint: null,
    mapOpen: false,
    searchOpen: false,
    filter: 'all',
    headingUp: true,
    toast: null,
  };

  private listeners = new Set<Listener>();
  private toastTimer: number | null = null;

  get(): NavSnapshot {
    return this.state;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.state);
  }

  setWaypoint(wp: Waypoint | null, announce = true): void {
    this.state = { ...this.state, waypoint: wp };
    this.emit();
    if (announce) {
      this.showToast(wp ? `Waypoint set: ${wp.name}` : 'Waypoint cleared');
    }
  }

  clearWaypoint(toastMsg?: string): void {
    if (!this.state.waypoint) return;
    this.state = { ...this.state, waypoint: null };
    this.emit();
    if (toastMsg) this.showToast(toastMsg);
  }

  setMapOpen(open: boolean): void {
    if (this.state.mapOpen === open) return;
    this.state = {
      ...this.state,
      mapOpen: open,
      searchOpen: open ? false : this.state.searchOpen,
    };
    this.emit();
  }

  setSearchOpen(open: boolean): void {
    if (this.state.searchOpen === open) return;
    this.state = {
      ...this.state,
      searchOpen: open,
      mapOpen: open ? false : this.state.mapOpen,
    };
    this.emit();
  }

  setFilter(filter: MapFilterCategory): void {
    if (this.state.filter === filter) return;
    this.state = { ...this.state, filter };
    this.emit();
  }

  toggleHeadingUp(): void {
    this.state = { ...this.state, headingUp: !this.state.headingUp };
    this.emit();
  }

  showToast(message: string, durationMs = 2800): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.state = { ...this.state, toast: message };
    this.emit();
    this.toastTimer = window.setTimeout(() => {
      this.toastTimer = null;
      this.state = { ...this.state, toast: null };
      this.emit();
    }, durationMs);
  }
}
