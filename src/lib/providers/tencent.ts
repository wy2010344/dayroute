/** 腾讯地图适配：JS API GL + 服务类附加库（Key + 域名白名单），全部在浏览器端调用 */

import type { LatLng, LegResult, SearchResult, Theme, TravelMode } from '../../types';
import { dayColor, buildDayLegs, collectMarkers } from '../routes';
import { RequestQueue } from './requestQueue';
import type { GeoService, MapAdapter, MapCallbacks, MapUpdateData } from './types';

let tencentLoader: { key: string; promise: Promise<any> } | null = null;

/** 动态加载腾讯地图 JS API GL（含服务类附加库，同一页面只加载一次） */
export function loadTencent(key: string): Promise<any> {
  if (typeof window === 'undefined') return Promise.reject(new Error('仅支持浏览器环境'));
  if (window.TMap) return Promise.resolve(window.TMap);
  if (tencentLoader?.key === key) return tencentLoader.promise;

  const promise = new Promise<any>((resolve, reject) => {
    const script = document.createElement('script');
    script.async = true;
    script.charset = 'utf-8';
    script.src =
      'https://map.qq.com/api/gljs?v=1.exp&libraries=service&key=' + encodeURIComponent(key);
    let settled = false;
    let timer: number | undefined;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) window.clearTimeout(timer);
      script.onload = null;
      script.onerror = null;
      fn();
    };
    timer = window.setTimeout(() => done(() => reject(new Error('腾讯地图脚本加载超时'))), 15000);
    script.onload = () =>
      done(() => {
        if (window.TMap) resolve(window.TMap);
        else reject(new Error('腾讯地图脚本已加载，但 TMap 未就绪'));
      });
    script.onerror = () =>
      done(() => reject(new Error('腾讯地图脚本加载失败，请检查网络或 Key 是否正确')));
    document.head.appendChild(script);
  }).catch((err) => {
    if (tencentLoader?.key === key) tencentLoader = null;
    throw err;
  });

  tencentLoader = { key, promise };
  return promise;
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(message));
      }
    }, ms);
    Promise.resolve(p).then(
      (v) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(v);
        }
      },
      (err) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          reject(err);
        }
      },
    );
  });
}

function readLatLng(loc: any): LatLng | null {
  if (!loc) return null;
  const lng = Number(loc.lng);
  const lat = Number(loc.lat);
  if (!isFinite(lng) || !isFinite(lat)) return null;
  return { lng, lat };
}

export class TencentGeo implements GeoService {
  readonly providerId = 'tencent' as const;
  private queue = new RequestQueue(1, 300);

  constructor(private readonly key: string) {}

  private sdk(): Promise<any> {
    return loadTencent(this.key);
  }

  private suggest(TMap: any, keyword: string): Promise<any[]> {
    return new Promise<any[]>((resolve) => {
      try {
        const service = TMap.service?.Suggestion;
        if (!service) {
          resolve([]);
          return;
        }
        const suggestion = new service({ pageSize: 8 });
        let settled = false;
        const finish = (arr: any[]) => {
          if (!settled) {
            settled = true;
            resolve(arr);
          }
        };
        const timer = window.setTimeout(() => finish([]), 12000);
        Promise.resolve(suggestion.getSuggestions({ keyword }))
          .then((res: any) => {
            window.clearTimeout(timer);
            const arr = Array.isArray(res?.data)
              ? res.data
              : Array.isArray(res?.result?.data)
                ? res.result.data
                : [];
            finish(arr);
          })
          .catch(() => {
            window.clearTimeout(timer);
            finish([]);
          });
      } catch {
        resolve([]);
      }
    });
  }

  async search(query: string): Promise<SearchResult[]> {
    const q = query.trim();
    if (!q) return [];
    const TMap = await this.sdk();

    const suggestions = await this.suggest(TMap, q);
    const fromSuggestions: SearchResult[] = [];
    for (const item of suggestions) {
      const loc = readLatLng(item?.location);
      if (!loc) continue;
      fromSuggestions.push({
        name: String(item?.title ?? q),
        address: item?.address ? String(item.address) : undefined,
        ...loc,
      });
    }
    if (fromSuggestions.length) return fromSuggestions;

    // 没有提示结果时退回地理编码
    try {
      const Geocoder = TMap.service?.Geocoder;
      if (!Geocoder) return [];
      const geocoder = new Geocoder();
      if (typeof geocoder.getLocation !== 'function') return [];
      const res: any = await withTimeout(
        geocoder.getLocation({ address: q }),
        12000,
        '腾讯地图地理编码超时',
      );
      const loc = readLatLng(res?.result?.location);
      if (!loc) return [];
      return [
        {
          name: String(res?.result?.title ?? q),
          address: res?.result?.address ? String(res.result.address) : q,
          ...loc,
        },
      ];
    } catch {
      return [];
    }
  }

  getLeg(from: LatLng, to: LatLng, mode: TravelMode): Promise<LegResult> {
    return this.queue.run(async () => {
      const TMap = await this.sdk();
      const Ctor = mode === 'walking' ? TMap.service?.Walking : TMap.service?.Bicycling;
      if (!Ctor) {
        throw new Error(
          mode === 'walking' ? '腾讯地图步行路线服务不可用' : '腾讯地图骑行路线服务不可用',
        );
      }
      const router = new Ctor();
      const res: any = await withTimeout(
        router.search({
          from: new TMap.LatLng(from.lat, from.lng),
          to: new TMap.LatLng(to.lat, to.lng),
        }),
        15000,
        '腾讯地图路线请求超时',
      );
      if (res?.status != null && Number(res.status) !== 0) {
        throw new Error(String(res?.message || '腾讯地图路线规划失败'));
      }
      const route = res?.result?.routes?.[0];
      if (!route) throw new Error('腾讯地图未返回可用路线');
      const rawPath: any[] = Array.isArray(route.polyline) ? route.polyline : [];
      const path = rawPath
        .map((pt: any) => readLatLng(pt))
        .filter((p): p is LatLng => !!p);
      if (!path.length) path.push(from, to);
      const distance = Number(route.distance) || 0;
      // 腾讯步行/骑行返回的 duration 单位为分钟
      let durationSeconds = (Number(route.duration) || 0) * 60;
      if (durationSeconds <= 0 && distance > 0) {
        durationSeconds = distance / (mode === 'walking' ? 1.25 : 4.2);
      }
      return { distanceMeters: distance, durationSeconds, path };
    });
  }
}

const iconCache = new Map<string, string>();

/** 用 canvas 生成圆形数字/符号标记的 PNG data URL，供 MultiMarker 使用 */
function markerIcon(
  text: string,
  color: string,
  opts: { selected?: boolean; muted?: boolean },
): string {
  const key = `${text}|${color}|${opts.selected ? 1 : 0}|${opts.muted ? 1 : 0}`;
  const cached = iconCache.get(key);
  if (cached) return cached;

  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const c = size / 2;
  const radius = opts.selected ? 40 : 36;
  ctx.save();
  if (opts.muted) ctx.globalAlpha = 0.55;
  ctx.beginPath();
  ctx.arc(c, c, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = opts.selected ? 8 : 6;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${text.length > 1 ? 34 : 42}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, c, c + 2);
  ctx.restore();

  const url = canvas.toDataURL('image/png');
  if (iconCache.size > 400) iconCache.clear();
  iconCache.set(key, url);
  return url;
}

export class TencentMapAdapter implements MapAdapter {
  private map: any = null;
  private TMap: any = null;
  private container: HTMLElement | null = null;
  private callbacks!: MapCallbacks;
  private polylineLayer: any = null;
  private markerLayer: any = null;
  private data: MapUpdateData | null = null;
  private theme: Theme = 'dark';
  private disposed = false;

  constructor(private readonly key: string) {}

  async mount(container: HTMLElement, callbacks: MapCallbacks, theme: Theme): Promise<void> {
    this.container = container;
    this.callbacks = callbacks;
    this.theme = theme;
    const TMap = await loadTencent(this.key);
    if (this.disposed) return;
    this.TMap = TMap;
    container.innerHTML = '';
    const domId = container.id || 'dayroute-tmap';
    container.id = domId;

    const first = this.data?.places[0];
    this.map = new TMap.Map(domId, {
      center: new TMap.LatLng(first?.lat ?? 39.915, first?.lng ?? 116.404),
      zoom: 12,
      viewMode: '2D',
      mapStyleId: theme === 'dark' ? 'DARK' : 'LIGHT',
      showControl: true,
    });

    this.polylineLayer = new TMap.MultiPolyline({
      id: 'dayroute-routes',
      map: this.map,
      styles: {},
      geometries: [],
      zIndex: 10,
    });
    this.markerLayer = new TMap.MultiMarker({
      id: 'dayroute-markers',
      map: this.map,
      styles: {},
      geometries: [],
      zIndex: 20,
      isStopPropagation: true,
    });
    this.markerLayer.on('click', (evt: any) => {
      const id = evt?.geometry?.id;
      if (id && id !== '__hotel__' && id !== '__me__') this.callbacks.onSelectPlace(String(id));
    });
    this.map.on('click', (evt: any) => {
      const ll = readLatLng(evt?.latLng);
      if (ll) this.callbacks.onPickPoint(ll);
    });
  }

  update(data: MapUpdateData): void {
    this.data = data;
    if (this.map) this.redraw();
  }

  private redraw(): void {
    const data = this.data;
    if (!data || !this.map || !this.TMap || !this.polylineLayer || !this.markerLayer) return;
    const { places, plan, selectedPlaceId, hotel, mode, myLocation, draftPoint } = data;
    const TMap = this.TMap;

    const polyStyles: Record<string, any> = {};
    const polyGeoms: any[] = [];
    if (plan) {
      plan.days.forEach((day, d) => {
        const legs = buildDayLegs(day, places, mode, 'tencent');
        legs.forEach((leg, i) => {
          if (leg.path.length < 2) return;
          const styleId = `d${d}-${leg.kind}`;
          if (!polyStyles[styleId]) {
            polyStyles[styleId] = new TMap.PolylineStyle({
              color: dayColor(d),
              width: leg.kind === 'return' ? 3 : 5,
              borderWidth: 0,
              lineCap: 'round',
              dashArray: leg.kind === 'return' ? [8, 8] : [0, 0],
            });
          }
          polyGeoms.push({
            id: `r-${d}-${i}`,
            styleId,
            paths: leg.path.map((p) => new TMap.LatLng(p.lat, p.lng)),
          });
        });
      });
    }
    this.polylineLayer.setStyles(polyStyles);
    this.polylineLayer.setGeometries(polyGeoms);

    const markerStyles: Record<string, any> = {};
    const markerGeoms: any[] = [];
    const addMarker = (
      id: string,
      pos: LatLng,
      text: string,
      color: string,
      opts: { selected?: boolean; muted?: boolean },
    ) => {
      const styleId = `m-${text}-${color.replace('#', '')}-${opts.selected ? 's' : ''}${opts.muted ? 'm' : ''}`;
      if (!markerStyles[styleId]) {
        markerStyles[styleId] = new TMap.MarkerStyle({
          width: 40,
          height: 40,
          anchor: { x: 20, y: 20 },
          src: markerIcon(text, color, opts),
        });
      }
      markerGeoms.push({
        id,
        styleId,
        position: new TMap.LatLng(pos.lat, pos.lng),
      });
    };

    for (const info of collectMarkers(places, plan)) {
      const selected = info.place.id === selectedPlaceId;
      const muted = info.status === 'unplanned' || info.status === 'skipped';
      const text =
        info.order != null ? String(info.order) : info.status === 'skipped' ? '×' : '+';
      addMarker(info.place.id, info.place, text, info.color, { selected, muted });
    }

    if (hotel) {
      addMarker('__hotel__', hotel, '宿', '#5e5ce6', {});
    }

    if (myLocation) {
      addMarker('__me__', myLocation, '我', '#007aff', {});
    }

    if (draftPoint) {
      addMarker('__draft__', draftPoint, '+', '#0a84ff', { selected: true });
    }

    this.markerLayer.setStyles(markerStyles);
    this.markerLayer.setGeometries(markerGeoms);
  }

  focus(point: LatLng, zoom = 15): void {
    if (!this.map || !this.TMap) return;
    try {
      this.map.setCenter(new this.TMap.LatLng(point.lat, point.lng));
      this.map.setZoom(zoom);
    } catch {
      /* ignore */
    }
  }

  fit(data: MapUpdateData): void {
    this.data = data;
    if (!this.map || !this.TMap) return;
    this.redraw();
    const TMap = this.TMap;
    const { places, plan, hotel } = data;
    const pts: LatLng[] = [];
    const seen = new Set<string>();
    const add = (p: LatLng) => {
      const key = `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`;
      if (seen.has(key)) return;
      seen.add(key);
      pts.push(p);
    };
    if (plan) {
      plan.days.forEach((day) => {
        day.stops.forEach((s) => {
          const place = places.find((p) => p.id === s.placeId);
          if (place) add(place);
        });
        if (day.startAt) add(day.startAt);
        if (day.endAt) add(day.endAt);
      });
    } else {
      places.forEach(add);
    }
    if (hotel) add(hotel);
    if (!pts.length) return;

    if (pts.length === 1) {
      try {
        this.map.setCenter(new TMap.LatLng(pts[0].lat, pts[0].lng));
        this.map.setZoom(14);
      } catch {
        /* ignore */
      }
      return;
    }
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const p of pts) {
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
    }
    try {
      const sw = new TMap.LatLng(minLat, minLng);
      const ne = new TMap.LatLng(maxLat, maxLng);
      const bounds = new TMap.LatLngBounds(sw, ne);
      this.map.fitBounds(bounds, { padding: 70, maxZoom: 16 });
    } catch {
      /* ignore */
    }
  }

  setTheme(theme: Theme): void {
    this.theme = theme;
    if (this.map) {
      try {
        this.map.setMapStyleId(theme === 'dark' ? 'DARK' : 'LIGHT');
      } catch {
        /* ignore */
      }
    }
  }

  destroy(): void {
    this.disposed = true;
    try {
      this.polylineLayer?.setMap?.(null);
      this.markerLayer?.setMap?.(null);
    } catch {
      /* ignore */
    }
    this.polylineLayer = null;
    this.markerLayer = null;
    if (this.map) {
      try {
        this.map.destroy?.();
      } catch {
        /* ignore */
      }
      this.map = null;
    }
    if (this.container) this.container.innerHTML = '';
  }
}
