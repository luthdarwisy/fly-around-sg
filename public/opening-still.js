/* Show the opening still for the nearest Singapore hour while the live 3D view builds. */
(() => {
  const q = new URLSearchParams(location.search);
  if (
    /wait|soft/.test(q.get('open') || '') ||
    ['at', 'place', 'area', 'fly', 'noareas'].some((k) => q.has(k))
  ) {
    return;
  }
  const H = [0, 6.6, 6.9, 7.2, 7.7, 8.5, 10, 12, 14, 16, 17.5, 18.3, 18.8, 19.1, 19.35, 19.7, 21];
  const N = {
    dawn: 7,
    morning: 9,
    midday: 12.5,
    afternoon: 17,
    sunset: 18.8,
    dusk: 19.3,
    night: 21,
    late: 3,
  };
  const t = q.get('time') || q.get('tod');
  const h = t ? (N[t.toLowerCase()] ?? +t) : (Date.now() / 36e5 + 8) % 24;
  if (!(h >= 0 && h <= 24)) return;
  const d = (x) => Math.min(Math.abs(x - h), 24 - Math.abs(x - h));
  const n = H.reduce((a, b) => (d(b) < d(a) ? b : a));
  const i = new Image();
  i.id = 'still';
  i.alt = 'Marina Bay';
  i.fetchPriority = 'high';
  i.src = `/open/${innerWidth < innerHeight ? 'tall' : 'wide'}-${n}.webp`;
  i.decode().then(
    () => {
      const load = document.getElementById('load');
      const view = document.getElementById('view');
      if (!load || !view) return;
      view.after(i);
      requestAnimationFrame(() => performance.mark('still'));
    },
    () => {
      /* Opening still is optional progressive enhancement */
    }
  );
})();
