# Fly Around SG — Engineering & AI Agent Playbook

This file is the authoritative engineering contract for `/home/antigravity/fly-around-sg`. Read it before planning or editing any code.

---

## 1. Architecture & Coordinate Lock

- **Stack:** Vite 6 + TypeScript (`strict: true`) + Three.js `r188` + Web Workers (`tile.worker`). Zero React/Vue/Svelte; lean vanilla DOM + CSS UI.
- **Scale & Origin (IMMUTABLE):**
  - `1 Three.js unit = 1 metre` (`+X` east, `+Y` up, `+Z` south).
  - Origin `(0, 0, 0)` is locked to **`1.285° N, 103.856° E`** (Marina Bay). Every tile, terrain cell, building footprint, sign, working-world feature, and bespoke landmark is projected to this exact origin. Never shift it.
- **100% Offline / Self-Hosted Runtime:**
  - Zero runtime external API calls (no live map/tile servers, no Google 3D Tiles, no third-party analytics).
  - All compiled datasets live under `public/v/` and `public/assets/`.
  - Keep any future raw GIS / OSM / LTA / HDB / satellite downloads in the gitignored `.data-cache/` directory and bake compact runtime files offline via scripts in `scripts/`.
- **Landmark Cutouts:** Every custom/hero landmark must declare OSM footprint cutouts (`replaces: [...]`) so bulk massing buildings never clip through bespoke geometry.

---

## 2. Mandatory Workflow Loop (Every Batch)

1. **Plan First, Execute Second:** Read the relevant code, write a concrete plan (files to change, engineering specs, Preservation List, and verification steps), and wait for user approval before editing code.
2. **Small Cohesive Batches:** One focused capability, refactor, or landmark pack per batch. Never mix unrelated refactors.
3. **Strict Verification Loop:**
   ```
   Build (`npm run build`) → Typecheck (`npm run typecheck`) → Audit / Playwright Screenshot QA (`npm run qa:smoke`) → Single cohesive commit
   ```
4. **Never Trust Text Summaries of 3D Scenes:** Visually inspect rendered Playwright screenshots (using `window.__sg.shot(...)`) across fixed angles and multiple times of day before shipping any visual or geometry change.

---

## 3. Preservation List (Must Never Regress)

Every batch must explicitly verify and preserve:
- **Whole-island streaming:** All 126,846 buildings across 3,621 tiles (`public/v/c5ead046a904/island/`), 30 m terrain (`terrain.bin`), far LOD (`far.bin`), working world (`working.bin`), zoning (`zones.bin`), and 3D signs (`signs.bin`).
- **80+ bespoke procedural landmarks & districts** (Marina Bay core, Changi Airport, Orchard, Chinatown, Little India, Kampong Glam, Singapore River, Sentosa, East Coast Park, Labrador, HarbourFront, etc.).
- **Walk & Fly controls:** Third-person avatar + zoom-to-first-person, `W A S D`, `Shift`, `Space`, drag-to-look, collision resolution, `F` to toggle Fly (`E`/`Q` altitude, smart auto-landing).
- **Mobile experience:** Dual-thumb touch controls, floating mobile pad (`Fly`/`Walk`, `▲`/`▼`, `Time`, `Menu`), and half-res mobile textures (`/v/53ecde80944c/tex/s/*`, `/v/c5ead046a904/island/s/base.webp`). Never block mobile users.
- **Real-time Singapore sky & UI:** Continuous 24-hour `Asia/Singapore` astronomical clock (sun, moon, stars, night skyglow), 8 time presets (`Shift+1–8`, `0` live, `T` cycle), 9 quick-jump places (`1–9`), `H`/`?` menu, `L` copy view link, and opening still transition (`/open/*.webp`).
- **Query params & automation API:** `?at=`, `?place=`, `?area=`, `?time=`, `?tod=`, `?date=`, `?fly=`, `?quality=`, `?dpr=`, `?level=`, `?open=`, `?clean`, `?noareas`, `?nordb`, `?noshop`, and `window.__sg` (`ready`, `able`, `areas`, `travel`, `go`, `latlon`, `fly`, `pos`, `teleport`, `goal`, `atGoal`, `shot`, `time`, `hideSigns`, `quality`, `settle`, `stats`, `resetStats`, `cost`).

---

## 4. Three.js Performance & Visual Standards

- **Instancing & Static Freezing:** Use `THREE.InstancedMesh` for repeated cars, trees, shrubs, grass blades, and street furniture. Freeze `matrixAutoUpdate = false` on all static tile/landmark meshes and cache distant skyline shadows.
- **Depth, Shadows & Shaders:**
  - Preserve reversed depth buffer (`reversedDepthBuffer: true`), custom Cascaded Shadow Maps (`SunLight`), and the frame-budgeted shader warm-up pipeline (`env.forge.sift()` / `pump()`).
  - Pre-compile any newly added/refactored materials with `compileAsync` / `forge.admit()` to eliminate turn-corner shader stutter.
  - Prefer fake interior-mapping glazing shaders over real Three.js glass transmission passes.
- **Materials, Water & Lighting:**
  - Self-host all PBR textures (WebP) with mobile variants where appropriate.
  - Keep lighting, fog, planar water reflections, PMREM/local reflection probes, and landmark night lighting coordinated under the continuous time-of-day clock.
  - Keep world loading staged and frame-budgeted so initial views become interactive quickly.
- **Adaptive Quality:** Maintain `smooth` / `cinematic` adaptive stepping (DPR → shadow cadence → tile radius) and support a future `?lite=1` safe mode for low-end GPUs.

---

## 5. Production Resilience & Deployment Standards (Local-First Until Approved)

- **Stale Chunk Recovery:** Keep a `vite:preloadError` listener that cleanly reloads once on hashed-chunk 404s after a deploy.
- **WebGL Context Loss:** Handle `webglcontextlost` (`event.preventDefault()` + non-destructive recovery banner) alongside `webglcontextrestored`.
- **Caching (when deploying to Vercel later):** Configure `vercel.json` with split `Cache-Control` headers:
  - Hashed `/assets/*` and `/v/*`: `public, max-age=31536000, immutable`
  - Unhashed static media (`/open/*`, `/menu/*`, `/share.jpg`): `public, max-age=86400`
  - HTML (`/` / `index.html`): `public, max-age=0, must-revalidate`

---

## 6. Automated QA Requirements

- **`npm run verify:assets`:** Confirms all mirrored tiles, binaries, textures, and chunks exist with exact counts and zero references to Google 3D Tiles or Vercel Analytics.
- **`npm run qa:smoke`:** Runs headless Chromium Playwright against `vite preview`, asserting zero external network requests, zero 404s, zero console/page errors, working UI/controls, and capturing Day + Night Marina Bay screenshots via `window.__sg.shot(...)`.
- **`scripts/audit-buildings.mjs` (added when landmark geometry refactors begin):** Raycast corner checks to flag floating, sunken, or overlapping custom landmark meshes automatically.
