const cdn = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5.6.1/dist';
let loading;

/** MapLibre GL JS(SDK) 로더 — 위치 선택 지도와 공용으로 씁니다. */
export function loadSDK() {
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

const fallback = 'https://tiles.openfreemap.org/styles/positron';
/** 지도 스타일: 기본은 자체 스타일(/maps/hantang-style.json), 실패 시 OpenFreeMap Positron. */
export function atlasStyles() {
  const override = import.meta.env.VITE_MAP_STYLE_URL?.trim();
  const primary = !override || override.replace(/\/$/, '') === fallback ? '/maps/hantang-style.json' : override;
  return { primary, fallback };
}

export async function createAtlasMap(container, signal, deselect, options = {}) {
  const sdk = await loadSDK();
  signal.throwIfAborted();
  const style = atlasStyles().primary;
  async function open(style) {
    const map = new sdk.Map({
      container, center: [126.978, 37.5665], zoom: 11,
      style,
      // 페이지 안에 넣은 지도: 한 손가락 스크롤은 페이지로, 두 손가락(또는 Ctrl+휠)으로 지도 조작
      cooperativeGestures: Boolean(options.cooperative),
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false
    });
    const observer = new ResizeObserver(() => map.resize());
    observer.observe(container);
    const dispose = () => { observer.disconnect(); map.remove(); };
    signal.addEventListener('abort', dispose, { once: true });
    await new Promise((resolve, reject) => {
      const finish = error => {
        clearTimeout(timer);
        map.off('load', ready);
        map.off('error', failed);
        signal.removeEventListener('abort', cancelled);
        if (error) reject(error); else resolve();
      };
      const ready = () => finish();
      const failed = event => finish(event.error ?? new Error('Map resources unavailable'));
      const cancelled = () => finish(new Error('Map closed'));
      const timer = setTimeout(() => finish(new Error('Map timed out')), 15000);
      signal.addEventListener('abort', cancelled, { once: true });
      map.on('error', failed);
      map.once('load', ready);
    }).catch(error => {
      signal.removeEventListener('abort', dispose);
      if (!signal.aborted) dispose();
      throw error;
    });
    return map;
  }
  let map;
  try {
    map = await open(style);
  } catch (error) {
    signal.throwIfAborted();
    console.warn('Hantang atlas: using Positron fallback', error);
    map = await open(fallback);
  }
  async function addTextures() {
    if (signal.aborted || map.getStyle()?.name !== 'HANTANG MAP — Retro Bathhouse Atlas') return;
    for (const layerId of ['water', 'park']) {
      const pattern = layerId + '-pattern';
      try {
        const image = await map.loadImage('/maps/textures/' + pattern + '.png');
        if (signal.aborted || !map.getLayer(layerId)) return;
        if (!map.hasImage(pattern)) map.addImage(pattern, image.data, { pixelRatio: 2 });
        if (map.getLayer(pattern)) continue;
        const layers = map.getStyle().layers;
        const i = layers.findIndex(l => l.id === layerId);
        const { type, source, filter, 'source-layer': sourceLayer } = layers[i];
        map.addLayer({ id: pattern, type, source, 'source-layer': sourceLayer, filter,
          minzoom: layerId === 'water' ? 8 : 12,
          paint: { 'fill-pattern': pattern, 'fill-opacity': layerId === 'water' ? 0.55 : 0.45 }
        }, layers[i + 1]?.id);
      } catch (error) { if (!signal.aborted) console.warn('Atlas texture unavailable:', pattern, error); }
    }
  }
  map.on('style.load', addTextures);
  void addTextures();
  map.on('click', e => deselect(e.lngLat));
  const valid = points => points.filter(p => Number.isFinite(p.lng) && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90);
  return {
    center(lng, lat, zoom) { map.easeTo({ center: [lng, lat], zoom: zoom ?? map.getZoom() }); },
    zoom(delta) { map.zoomTo(map.getZoom() + delta); },
    setCooperative(on) {
      const h = map.cooperativeGestures;
      if (h) { if (on) h.enable(); else h.disable(); }
      container.style.touchAction = on ? '' : 'none';
    },
    fit(points) {
      const bounds = new sdk.LngLatBounds();
      valid(points).forEach(p => bounds.extend([p.lng, p.lat]));
      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 32, maxZoom: valid(points).length === 1 ? 13 : 15, duration: 0 });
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
        for (const [cell, group] of groups) {
          const p = group[0];
          let element;
          if (group.length === 1) element = render(p);
          else {
            element = document.createElement('button');
            element.type = 'button';
            element.className = 'atlas-cluster';
            element.textContent = String(group.length);
            element.setAttribute('aria-label', group.length + '개 장소 확대');
            element.onclick = e => { e.stopPropagation(); map.easeTo({ center: [p.lng,p.lat], zoom: map.getZoom() + 2 }); };
          }
          const wrapper = document.createElement('div');
          wrapper.style.zIndex = element.dataset.selected === 'true' ? '2' : '1';
          wrapper.style.pointerEvents = 'none';
          element.style.pointerEvents = 'auto';
          wrapper.appendChild(element);
          // Cluster badges occupy the centre of their screen cell; single pins retain exact geographic anchors.
          const position = group.length === 1 ? [p.lng, p.lat] : map.unproject(cell.split(':').map(n => Number(n) * 48 + 24));
          markers.push(new sdk.Marker({ element: wrapper, anchor: group.length === 1 ? 'bottom' : 'center' }).setLngLat(position).addTo(map));
        }
      };
      draw();
      map.on('moveend', draw);
      return () => { map.off('moveend', draw); clear(); };
    }
  };
}
