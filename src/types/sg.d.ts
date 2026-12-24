import type * as THREE from 'three';

export interface SgShotConfig {
  pos: [number, number, number];
  look: [number, number, number];
  fov?: number;
  tod?: number;
}

export interface SgPosState {
  x: number;
  y: number;
  z: number;
  area?: string;
  flying: boolean;
  heading: number;
  speed: number;
}

export interface SgStats {
  frame50: number;
  frame95: number;
  cpu50: number;
  cpu95: number;
  calls: number;
  tris: number;
  loadMs: number;
  dpr: number;
  quality: 'smooth' | 'cinematic' | string;
  gpu: string;
  tiles?: number;
  textures: number;
  geometries: number;
}

export interface SgLandmarkMeta {
  id: string;
  name: string;
  x: number;
  z: number;
  r?: number;
  blurb?: string;
}

export interface SgRouteMeta {
  name: string;
  pts: Array<[number, number]>;
}

export interface SgAreaSummary {
  id: string;
  name: string;
  routes?: SgRouteMeta[];
  shots?: unknown[];
  landmarks?: SgLandmarkMeta[];
}

export interface SgTileRecord {
  key: string;
  i: number;
  j: number;
  state: number;
  block?: {
    lights?: Float32Array;
  };
}

export interface SgTrafficLane {
  p: Float32Array;
  n: number;
  len: number;
  key: string;
  f?: Float32Array;
}

export interface SgEnvUniforms {
  uHaze: { value: THREE.Color };
  uHazeSun: { value: THREE.Color };
  uZenith: { value: THREE.Color };
  uSkM: { value: THREE.Vector4 };
  uSkT: { value: THREE.Vector3 };
  uSun: { value: THREE.Vector3 };
  uSunCol: { value: THREE.Color };
  uNight: { value: number };
  uTime: { value: number };
}

export interface SgGameInstance {
  scene: THREE.Scene;
  cam: THREE.PerspectiveCamera;
  r: THREE.WebGLRenderer;
  canvas: HTMLCanvasElement;
  going: boolean;
  dpr: number;
  fixed: boolean;
  quality: 'smooth' | 'cinematic' | string;
  shot: SgShotConfig | null;
  frames: number[];
  size: () => void;
  setQuality: (mode: 'smooth' | 'cinematic') => void;
  fly: {
    on: boolean;
    pos: THREE.Vector3;
    yaw: number;
    pitch: number;
    speed: number;
  };
  player: {
    pos: THREE.Vector3;
    yaw: number;
    pitch: number;
    heading: number;
    speed: number;
    update: (dt: number) => void;
  };
  region: {
    height: (x: number, z: number) => number;
    world?: {
      groundAt?: (x: number, z: number) => number | null;
    };
    fromLatLon: (lat: number, lon: number) => [number, number];
    toLatLon: (x: number, z: number) => [number, number];
    tiles: Map<string, SgTileRecord>;
    have?: Set<string>;
    traffic?: {
      all: SgTrafficLane[];
    };
    radius?: number;
    nearR?: number;
    sharpR?: number;
    idle: boolean;
  };
  env: {
    hour: number;
    live: boolean;
    night: number;
    exposure: number;
    exposed: number;
    every: number;
    sunI: number;
    hemiI: number;
    envI: number;
    sun: THREE.DirectionalLight;
    hemi: THREE.HemisphereLight;
    stars: THREE.Points;
    u: SgEnvUniforms;
    shadows: (size: number) => void;
    apply: (rebuildEnv?: boolean) => void;
    update: (dt: number, cam: THREE.Camera) => void;
    forge?: {
      sift: () => void;
      pump: () => void;
      busy: () => boolean;
      fence: unknown;
      many: number;
    };
  };
  frame: (dt: number) => void;
}

export interface SgDebugApi {
  game: SgGameInstance;
  three: () => Promise<typeof THREE>;
  ready: () => boolean;
  able: () => boolean;
  areas: () => SgAreaSummary[];
  travel: (areaId: string) => Promise<void>;
  go: (x: number, z: number, headingRad?: number, alt?: number, pitchRad?: number) => Promise<void>;
  latlon: (lat: number, lon: number) => [number, number];
  fly: (on: boolean) => void;
  pos: () => SgPosState;
  teleport: (x: number, z: number, headingRad?: number) => void;
  goal: (x: number, z: number, autoRun?: boolean) => void;
  atGoal: () => boolean;
  shot: (config: SgShotConfig | null) => void;
  time: (hourOrPreset: number | 'morning' | 'day' | 'golden' | 'dusk' | 'night') => void;
  hideSigns: (hidden: boolean) => void;
  quality: (mode: 'smooth' | 'cinematic') => void;
  settle: (timeoutMs?: number) => Promise<number>;
  stats: () => SgStats;
  resetStats: () => void;
  cost: (frames?: number) => { p50: number; p95: number };
}

declare global {
  interface Window {
    __sg?: SgDebugApi;
    webkitAudioContext?: typeof AudioContext;
  }
}

export {};
