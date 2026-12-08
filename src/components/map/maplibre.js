const cdn = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5.6.1/dist';
let loading;

function loadSDK() {
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = cdn + '/maplibre-gl.js';
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = cdn + '/maplibre-gl.css';
      const fail = () => {
        script.remove();
        css.remove();
        loading = undefined;
        reject(new Error('MapLibre load failed'));
      };
      Promise.all([script, css].map(node => new Promise((done, failed) => {
        node.onload = done;
        node.onerror = failed;
        document.head.appendChild(node);
      }))).then(() => resolve(window.maplibregl), fail);
    });
  }
  return loading;
}

export async function createAtlasMap(container, signal, deselect) {
  const sdk = await loadSDK();
  signal.throwIfAborted();
  const map = new sdk.Map({
    container, center: [126.978, 37.5665], zoom: 11,
    style: import.meta.env.VITE_MAP_STYLE_URL || {
      version: 8,
      sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' } },
      layers: [{ id: 'base', type: 'raster', source: 'osm' }]
    }
  });
  const observer = new ResizeObserver(() => map.resize());
  observer.observe(container);
  const dispose = () => { observer.disconnect(); map.remove(); };
  signal.addEventListener('abort', dispose, { once: true });
  await new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timer);
      map.off('load', ready);
      signal.removeEventListener('abort', cancelled);
      if (error) reject(error); else resolve();
    };
    const ready = () => finish();
    const cancelled = () => finish(new Error('Map closed'));
    const timer = setTimeout(() => finish(new Error('Map timed out')), 15000);
    signal.addEventListener('abort', cancelled, { once: true });
    map.once('load', ready);
  });
  map.on('click', deselect);
  const valid = points => points.filter(p => Number.isFinite(p.lng) && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90);
  return {
    center(lng, lat, zoom) { map.easeTo({ center: [lng, lat], zoom: zoom ?? map.getZoom() }); },
    zoom(delta) { map.zoomTo(map.getZoom() + delta); },
    fit(points) {
      const bounds = new sdk.LngLatBounds();
      valid(points).forEach(p => bounds.extend([p.lng, p.lat]));
      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 32, maxZoom: 15, duration: 0 });
    },
    markers(points, render) {
      let markers = [];
      const clear = () => { markers.forEach(m => m.remove()); markers = []; };
      const draw = () => {
        clear();
        const groups = new Map();
        for (const p of valid(points)) {
          const xy = map.project([p.lng, p.lat]);
          const key = map.getZoom() >= 15 ? p.id : Math.floor(xy.x / 48) + ':' + Math.floor(xy.y / 48);
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(p);
        }
        for (const group of groups.values()) {
          const p = group[0];
          let element;
          if (group.length === 1) element = render(p);
          else {
            element = document.createElement('button');
            element.className = 'rounded-full bg-pine px-3 py-2 text-white shadow-float';
            element.textContent = String(group.length);
            element.setAttribute('aria-label', group.length + '개 장소 확대');
            element.onclick = e => { e.stopPropagation(); map.easeTo({ center: [p.lng,p.lat], zoom: map.getZoom() + 2 }); };
          }
          const wrapper = document.createElement('div');
          wrapper.appendChild(element);
          markers.push(new sdk.Marker({ element: wrapper }).setLngLat([p.lng,p.lat]).addTo(map));
        }
      };
      draw();
      map.on('moveend', draw);
      return () => { map.off('moveend', draw); clear(); };
    }
  };
}
