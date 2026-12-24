# Fly Around SG — Project Context

## Purpose
Whole-island interactive 3D Singapore explorer (walk + fly across 3,621 tiles, 126,846 buildings, 80+ bespoke procedural landmarks, GTA-style radar & full-screen map, 3D sky waypoint beacon, tropical rain & night street-lamp glow, animated pedestrians with rain umbrellas, parallax interior-mapping glass, heartland HDB void-deck depth, Bukit Batok Little Guilin pack, and procedural Singapore soundscape).

## Stack & Coordinate Lock
- **Frontend:** Vite 6 + TypeScript (`strict: true`, zero `@ts-ignore` / `as any`) + Three.js `r188` + Web Workers (`tile.worker`). Zero React/Vue/Svelte; lean vanilla DOM + CSS UI.
- **Scale & Origin (IMMUTABLE):** `1 unit = 1 metre`, origin `(0, 0, 0)` locked at `1.285° N, 103.856° E`.
- **Backend / Database:** None (100% static frontend). Zero runtime external API calls on default boot; only opt-in `Live SG` weather queries `https://api.open-meteo.com` with explicit 3s timeout (`AbortSignal.timeout`) and clean offline fallback.

## Hosting & Caching (Vercel)
- **Production Repo & Branch:** `luthdarwisy/fly-around-sg` (`main` → `https://fly-around-sg.vercel.app`)
- **Staging Branch:** `staging` (Vercel Preview deployment — verify here before promoting to `main`).
- **Serverless Functions:** `0` (`api/` unused).
- **Cache-Control Policy (`vercel.json`):**
  - `/assets/*` and `/v/*`: `public, max-age=31536000, immutable` (content-hashed / versioned)
  - `/open/*`, `/menu/*`, `/share.jpg`: `public, max-age=86400`
  - `/` and `/index.html`: `public, max-age=0, must-revalidate`
- **Security Headers (`vercel.json`):** `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and strict CSP permitting `'self'`, `worker-src 'self' blob:`, `img-src 'self' data: blob:`, and `connect-src 'self' https://api.open-meteo.com` (zero `'unsafe-inline'` scripts).

## Privacy & Brand Guidelines
- **Jurisdiction:** Singapore (PDPA). Zero user accounts, zero PII collection, zero third-party analytics/trackers.
- **Client Storage:** Only namespaced, versioned non-PII UI preferences under `fly-around-sg:v1:*` with safe JSON parsing and schema fallback.
- **Visual Tone:** Clean, restrained dark glassmorphic HUD (`rgba(11, 15, 22, 0.78)` with soft cyan/gold accents) that stays out of the way of Singapore's skyline across Phone (`390×844`), Tablet (`768×1024`), and Desktop (`1280×800` / `1920×1080`).
