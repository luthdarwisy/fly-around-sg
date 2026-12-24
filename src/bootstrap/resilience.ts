const PRELOAD_RELOAD_KEY = 'flyaroundsg:preload-reloaded-at';
const PRELOAD_COOLDOWN_MS = 15_000;

/**
 * Installs production resilience guards:
 * 1. Reloads cleanly once on Vite stale-chunk preload 404s after a deploy.
 * 2. Intercepts webglcontextlost to prevent a dead black screen and show recovery feedback.
 */
export function installResilience(canvas: HTMLCanvasElement | null): void {
  window.addEventListener('vite:preloadError', (event) => {
    try {
      const last = Number(sessionStorage.getItem(PRELOAD_RELOAD_KEY) || '0');
      const now = Date.now();
      if (now - last > PRELOAD_COOLDOWN_MS) {
        sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(now));
        event.preventDefault();
        window.location.reload();
      }
    } catch {
      // Ignore storage errors in restricted private browsing modes.
    }
  });

  if (!canvas) return;

  let banner: HTMLDivElement | null = null;

  const removeBanner = () => {
    banner?.remove();
    banner = null;
  };

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    if (banner) return;

    banner = document.createElement('div');
    banner.setAttribute('role', 'alert');
    Object.assign(banner.style, {
      position: 'fixed',
      inset: '0',
      zIndex: '999',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '12px',
      padding: '24px',
      background: 'rgba(13, 21, 26, 0.88)',
      backdropFilter: 'blur(12px)',
      color: '#ffffff',
      textAlign: 'center',
      font: '500 15px/1.5 system-ui, sans-serif',
    });

    const msg = document.createElement('p');
    msg.style.margin = '0';
    msg.textContent = 'The 3D graphics context was paused by the browser. Restoring…';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Reload view';
    btn.addEventListener('click', () => window.location.reload());

    banner.append(msg, btn);
    document.body.append(banner);
  });

  canvas.addEventListener('webglcontextrestored', () => {
    removeBanner();
  });
}
