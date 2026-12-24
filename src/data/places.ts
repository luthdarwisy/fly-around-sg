import type { SgDebugApi } from '../types/sg';

export type PlaceKind =
  | 'mrt'
  | 'lrt'
  | 'monorail'
  | 'landmark'
  | 'town'
  | 'peak'
  | 'island';

export type MapFilterCategory = 'all' | 'transit' | 'landmark' | 'town' | 'nature';

export interface PlaceRecord {
  id: string;
  name: string;
  x: number;
  z: number;
  kind: PlaceKind;
  blurb?: string;
  searchKey: string;
}

export interface IslandBounds {
  x0: number;
  z0: number;
  width: number;
  height: number;
  originLat: number;
  originLon: number;
}

export interface IslandCatalog {
  bounds: IslandBounds;
  places: PlaceRecord[];
}

interface RawIndexJson {
  origin: [number, number];
  terrain: {
    x0: number;
    z0: number;
    cell: number;
    nx: number;
    nz: number;
  };
  places: Array<{
    n: string;
    x: number;
    z: number;
    k: PlaceKind;
  }>;
}

export const ISLAND_INDEX_URL = '/v/c5ead046a904/island/index.json';
export const ISLAND_BASE_MAP_URL = '/v/c5ead046a904/island/base.webp';

export const KIND_LABEL: Record<PlaceKind, string> = {
  mrt: 'MRT',
  lrt: 'LRT',
  monorail: 'Monorail',
  landmark: 'Landmark',
  town: 'Town',
  peak: 'Peak',
  island: 'Island',
};

export const KIND_COLOR: Record<PlaceKind, string> = {
  mrt: '#ff7066',
  lrt: '#f5a623',
  monorail: '#c084fc',
  landmark: '#38e8ff',
  town: '#7dd3fc',
  peak: '#4ade80',
  island: '#34d399',
};

export function matchesFilter(kind: PlaceKind, filter: MapFilterCategory): boolean {
  if (filter === 'all') return true;
  if (filter === 'transit') return kind === 'mrt' || kind === 'lrt' || kind === 'monorail';
  if (filter === 'landmark') return kind === 'landmark';
  if (filter === 'town') return kind === 'town';
  if (filter === 'nature') return kind === 'peak' || kind === 'island';
  return true;
}

export async function loadIslandCatalog(sg: SgDebugApi): Promise<IslandCatalog> {
  const res = await fetch(ISLAND_INDEX_URL);
  if (!res.ok) {
    throw new Error(`Failed to load ${ISLAND_INDEX_URL} (${res.status})`);
  }
  const raw = (await res.json()) as RawIndexJson;

  // Exact UV bounds matching engine eD.uBaseB: (x0, z0, 1/((nx-1)*cell), 1/((nz-1)*cell))
  const bounds: IslandBounds = {
    x0: raw.terrain.x0,
    z0: raw.terrain.z0,
    width: (raw.terrain.nx - 1) * raw.terrain.cell,
    height: (raw.terrain.nz - 1) * raw.terrain.cell,
    originLat: raw.origin[0],
    originLon: raw.origin[1],
  };

  // Enrich with blurbs from engine landmark definitions (e.g. Marina Bay area landmarks)
  const blurbByName = new Map<string, string>();
  const extraLandmarks: Array<{ name: string; x: number; z: number; blurb?: string }> = [];
  for (const area of sg.areas()) {
    for (const lm of area.landmarks ?? []) {
      if (lm.blurb) {
        blurbByName.set(lm.name.toLowerCase(), lm.blurb);
      }
      extraLandmarks.push(lm);
    }
  }

  const seenNames = new Set<string>();
  const places: PlaceRecord[] = raw.places.map((p, idx) => {
    const lower = p.n.toLowerCase();
    seenNames.add(lower);
    const blurb = blurbByName.get(lower);
    return {
      id: `${p.k}-${idx}`,
      name: p.n,
      x: p.x,
      z: p.z,
      kind: p.k,
      blurb,
      searchKey: `${lower} ${KIND_LABEL[p.k].toLowerCase()}`,
    };
  });

  // Add any bespoke engine landmarks that aren't already listed by exact name in index.json
  for (const lm of extraLandmarks) {
    const lower = lm.name.toLowerCase();
    if (seenNames.has(lower)) continue;
    seenNames.add(lower);
    places.push({
      id: `engine-lm-${lower.replace(/[^a-z0-9]+/g, '-')}`,
      name: lm.name,
      x: lm.x,
      z: lm.z,
      kind: 'landmark',
      blurb: lm.blurb,
      searchKey: `${lower} landmark`,
    });
  }

  // Register curated native TS landmark packs (Batch 7: Bukit Batok / Little Guilin)
  const curatedLandmarks: Array<{
    id: string;
    name: string;
    x: number;
    z: number;
    kind: PlaceKind;
    blurb: string;
  }> = [
    {
      id: 'pack-little-guilin',
      name: 'Little Guilin (Bukit Batok Town Park)',
      x: -11412,
      z: -7842,
      kind: 'landmark',
      blurb: 'Dramatic granite quarry cliffs, emerald lake & octagonal viewing pavilions in Bukit Batok',
    },
    {
      id: 'pack-bukit-batok-nature-park',
      name: 'Bukit Batok Nature Park',
      x: -10239,
      z: -7066,
      kind: 'peak',
      blurb: 'Secondary rainforest hill & quarry lookout pool in Bukit Batok',
    },
  ];
  for (const lm of curatedLandmarks) {
    const lower = lm.name.toLowerCase();
    if (seenNames.has(lower)) continue;
    seenNames.add(lower);
    places.push({
      id: lm.id,
      name: lm.name,
      x: lm.x,
      z: lm.z,
      kind: lm.kind,
      blurb: lm.blurb,
      searchKey: `${lower} ${KIND_LABEL[lm.kind].toLowerCase()} bukit batok heartland`,
    });
  }

  places.sort((a, b) => a.name.localeCompare(b.name));
  return { bounds, places };
}

export function searchPlaces(
  places: PlaceRecord[],
  query: string,
  filter: MapFilterCategory = 'all',
  limit = 24
): PlaceRecord[] {
  const trimmed = query.trim().toLowerCase();
  const filtered =
    filter === 'all' ? places : places.filter((p) => matchesFilter(p.kind, filter));

  if (!trimmed) {
    // Prioritize iconic landmarks & major towns when search box is empty
    const scored = filtered.map((p) => ({
      p,
      score:
        (p.blurb ? 100 : 0) +
        (p.kind === 'landmark' ? 50 : p.kind === 'town' ? 30 : p.kind === 'mrt' ? 15 : 5),
    }));
    scored.sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name));
    return scored.slice(0, limit).map((s) => s.p);
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const scored: Array<{ p: PlaceRecord; score: number }> = [];

  for (const p of filtered) {
    const nameLower = p.name.toLowerCase();
    let score = 0;

    if (nameLower === trimmed) {
      score = 1000;
    } else if (nameLower.startsWith(trimmed)) {
      score = 600 - nameLower.length * 0.5;
    } else if (tokens.every((t) => p.searchKey.includes(t))) {
      score = 320;
      if (nameLower.includes(trimmed)) score += 120;
      if (tokens.some((t) => nameLower.startsWith(t))) score += 60;
    } else {
      // Lightweight subsequence fuzzy match on place name
      let qi = 0;
      for (let i = 0; i < nameLower.length && qi < trimmed.length; i++) {
        if (nameLower[i] === trimmed[qi]) qi++;
      }
      if (qi === trimmed.length) {
        score = 120 - (nameLower.length - trimmed.length);
      }
    }

    if (score > 0) {
      if (p.kind === 'landmark') score += 15;
      else if (p.kind === 'town') score += 8;
      scored.push({ p, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name));
  return scored.slice(0, limit).map((s) => s.p);
}

export function findNearestPlace(
  places: PlaceRecord[],
  x: number,
  z: number
): { place: PlaceRecord; dist: number } | null {
  let best: PlaceRecord | null = null;
  let bestD2 = Infinity;
  for (const p of places) {
    const dx = p.x - x;
    const dz = p.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = p;
    }
  }
  return best ? { place: best, dist: Math.sqrt(bestD2) } : null;
}

export function worldToUv(bounds: IslandBounds, x: number, z: number): [number, number] {
  return [(x - bounds.x0) / bounds.width, (z - bounds.z0) / bounds.height];
}

export function uvToWorld(bounds: IslandBounds, u: number, v: number): [number, number] {
  return [bounds.x0 + u * bounds.width, bounds.z0 + v * bounds.height];
}

export function formatDistance(metres: number): string {
  if (metres < 1000) return `${Math.round(metres)} m`;
  return `${(metres / 1000).toFixed(metres >= 10_000 ? 1 : 2)} km`;
}
