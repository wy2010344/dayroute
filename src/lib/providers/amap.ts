/** 高德地图适配：JS API 2.0（Key + 安全密钥 + 域名白名单），全部在浏览器端调用 */

import type { LatLng, LegResult, SearchResult, Theme, TravelMode } from '../../types';
import { dayColor, buildDayLegs, collectMarkers } from '../routes';
import { RequestQueue } from './requestQueue';
import type { GeoService, MapAdapter, MapCallbacks, MapUpdateData } from './types';

let amapLoader: { key: string; promise: Promise<any> } | null = null;

/** 动态加载高德 JS API 2.0（同一页面只加载一次） */
export function loadAmap(key: string, securityCode: string): Promise<any> {
  if (typeof window === 'undefined') return Promise.reject(new Error('仅支持浏览器环境'));
  if (window.AMap) return Promise.resolve(window.AMap);
  if (amapLoader?.key === key) return amapLoader.promise;

  const promise = new Promise<any>((resolve, reject) => {
    window._AMapSecurityConfig = { securityJsCode: securityCode };
    const script = document.createElement('script');
    script.async = true;
    script.src =
      'https://webapi.amap.com/maps?v=2.0&key=' +
      encodeURIComponent(key) +
      '&plugin=AMap.Geocoder,AMap.PlaceSearch,AMap.Walking,AMap.Riding,AMap.Scale,AMap.ToolBar';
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
    timer = window.setTimeout(() => done(() => reject(new Error('高德地图脚本加载超时'))), 15000);
    script.onload = () =>
      done(() => {
        if (window.AMap) resolve(window.AMap);
        else reject(new Error('高德地图脚本已加载，但 AMap 未就绪'));
      });
    script.onerror = () =>
      done(() => reject(new Error('高德地图脚本加载失败，请检查网络或 Key 是否正确')));
    document.head.appendChild(script);
  }).catch((err) => {
    if (amapLoader?.key === key) amapLoader = null;
    throw err;
  });

  amapLoader = { key, promise };
  return promise;
}

function parseLngLats(path: any[]): LatLng[] {
  const out: LatLng[] = [];
  for (const pt of path ?? []) {
    const lng = Array.isArray(pt) ? Number(pt[0]) : Number(pt?.lng);
    const lat = Array.isArray(pt) ? Number(pt[1]) : Number(pt?.lat);
    if (isFinite(lng) && isFinite(lat)) out.push({ lng, lat });
  }
  return out;
}

export class AmapGeo implements GeoService {
  readonly providerId = 'amap' as const;
  // 个人 Key 的 Web 服务 QPS 较低，串行 + 间隔发送避免触发限流
  private queue = new RequestQueue(1, 350);

  constructor(
    private readonly key: string,
    private readonly securityCode: string,
  ) {}

  private sdk(): Promise<any> {
    return loadAmap(this.key, this.securityCode);
  }

  async search(query: string): Promise<SearchResult[]> {
    const q = query.trim();
    if (!q) return [];
    const AMap = await this.sdk();
    const pois = await new Promise<any[]>((resolve) => {
      try {
        const ps = new AMap.PlaceSearch({ pageSize: 8, extensions: 'base' });
        let settled = false;
        const finish = (arr: any[]) => {
          if (!settled) {
            settled = true;
            resolve(arr);
          }
        };
        const timer = window.setTimeout(() => finish([]), 12000);
        ps.search(q, (status: string, result: any) => {
          window.clearTimeout(timer);
          if (status === 'complete' && result?.poiList?.pois?.length) finish(result.poiList.pois);
          else finish([]);
        });
      } catch {
        resolve([]);
      }
    });
    const fromPois = pois
      .map((p) => ({
        name: String(p.name ?? q),
        address: p.address ? String(p.address) : undefined,
        lng: Number(p.location?.lng),
        lat: Number(p.location?.lat),
      }))
      .filter((x) => isFinite(x.lng) && isFinite(x.lat));
    if (fromPois.length) return fromPois;

    // 没有 POI 结果时退回地理编码
    const geocodes = await new Promise<any[]>((resolve) => {
      try {
        const geocoder = new AMap.Geocoder({});
        let settled = false;
        const finish = (arr: any[]) => {
          if (!settled) {
            settled = true;
            resolve(arr);
          }
        };
        const timer = window.setTimeout(() => finish([]), 12000);
        geocoder.getLocation(q, (status: string, result: any) => {
          window.clearTimeout(timer);
          if (status === 'complete' && result?.geocodes?.length) finish(result.geocodes);
          else finish([]);
        });
      } catch {
        resolve([]);
      }
    });
    return geocodes
      .map((g) => ({
        name: String(g.formattedAddress ?? q),
        address: g.formattedAddress ? String(g.formattedAddress) : undefined,
        lng: Number(g.location?.lng),
        lat: Number(g.location?.lat),
      }))
      .filter((x) => isFinite(x.lng) && isFinite(x.lat));
  }

  getLeg(from: LatLng, to: LatLng, mode: TravelMode): Promise<LegResult> {
    return this.queue.run(async () => {
      let lastErr: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          return await this.requestLeg(from, to, mode);
        } catch (err) {
          lastErr = err;
          const msg = err instanceof Error ? err.message : String(err);
          const retryable = /QPS|LIMIT|EXCEED|TIMEOUT|超时|繁忙|频繁|TOO_MANY/i.test(msg);
          if (!retryable || attempt === 2) break;
          await new Promise((r) => window.setTimeout(r, 700 * (attempt + 1)));
        }
      }
      throw lastErr;
    });
  }

  private async requestLeg(from: LatLng, to: LatLng, mode: TravelMode): Promise<LegResult> {
    const AMap = await this.sdk();
    return new Promise<LegResult>((resolve, reject) => {
      const Ctor = mode === 'walking' ? AMap.Walking : AMap.Riding;
      if (!Ctor) {
        reject(new Error(mode === 'walking' ? '高德步行规划插件未加载' : '高德骑行规划插件未加载'));
        return;
      }
      const router = new Ctor({});
      const start = new AMap.LngLat(from.lng, from.lat);
      const end = new AMap.LngLat(to.lng, to.lat);
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('高德路线请求超时'));
        }
      }, 15000);
      router.search(start, end, (status: string, result: any) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        if (status !== 'complete') {
          const info =
            typeof result === 'string'
              ? result
              : String(result?.info ?? result?.message ?? '高德路线规划失败');
          reject(new Error(info));
          return;
        }
        const route = result?.routes?.[0];
        if (!route) {
          reject(new Error('高德未返回可用路线'));
          return;
        }
        const steps = route.steps ?? route.rides ?? [];
        let path: LatLng[] = [];
        for (const step of steps) path = path.concat(parseLngLats(step.path ?? []));
        if (!path.length) path = [from, to];
        resolve({
          distanceMeters: Number(route.distance) || 0,
          durationSeconds: Number(route.time) || 0,
          path,
        });
      });
    });
  }
}

export class AmapMapAdapter implements MapAdapter {
  private map: any = null;
  private AMap: any = null;
  private container: HTMLElement | null = null;
  private callbacks!: MapCallbacks;
  private overlays: any[] = [];
  private data: MapUpdateData | null = null;
  private theme: Theme = 'dark';
  private disposed = false;

  constructor(
    private readonly key: string,
    private readonly securityCode: string,
  ) {}

  async mount(container: HTMLElement, callbacks: MapCallbacks, theme: Theme): Promise<void> {
    this.container = container;
    this.callbacks = callbacks;
    this.theme = theme;
    const AMap = await loadAmap(this.key, this.securityCode);
    if (this.disposed) return;
    this.AMap = AMap;
    container.innerHTML = '';
    this.map = new AMap.Map(container, {
      zoom: 12,
      viewMode: '2D',
      resizeEnable: true,
      mapStyle: theme === 'dark' ? 'amap://styles/dark' : 'amap://styles/normal',
    });
    this.map.on('click', (e: any) => {
      if (e?.lnglat) {
        this.callbacks.onPickPoint({ lng: Number(e.lnglat.lng), lat: Number(e.lnglat.lat) });
      }
    });
  }

  update(data: MapUpdateData): void {
    this.data = data;
    if (this.map) this.redraw();
  }

  private clearOverlays(): void {
    if (this.map) {
      for (const overlay of this.overlays) {
        try {
          this.map.remove(overlay);
        } catch {
          /* ignore */
        }
      }
    }
    this.overlays = [];
  }

  private redraw(): void {
    const data = this.data;
    if (!data || !this.map || !this.AMap) return;
    const { places, plan, selectedPlaceId, hotel, mode, myLocation, draftPoint } = data;
    const AMap = this.AMap;
    const map = this.map;
    this.clearOverlays();

    if (plan) {
      plan.days.forEach((day, d) => {
        for (const leg of buildDayLegs(day, places, mode, 'amap')) {
          if (leg.path.length < 2) continue;
          const path = leg.path.map((p) => [p.lng, p.lat]);
          // 暖白描边，让路线在深色底图上更清晰
          const casing = new AMap.Polyline({
            path,
            strokeColor: '#f6efe1',
            strokeWeight: leg.kind === 'return' ? 5.5 : 8.5,
            strokeOpacity: leg.kind === 'return' ? 0.28 : 0.55,
            strokeStyle: leg.kind === 'return' ? 'dashed' : 'solid',
            lineJoin: 'round',
            lineCap: 'round',
            zIndex: 40 + d,
          });
          map.add(casing);
          this.overlays.push(casing);
          const line = new AMap.Polyline({
            path,
            strokeColor: dayColor(d),
            strokeWeight: leg.kind === 'return' ? 2.8 : 4.5,
            strokeOpacity: leg.kind === 'return' ? 0.65 : 0.95,
            strokeStyle: leg.kind === 'return' ? 'dashed' : 'solid',
            lineJoin: 'round',
            lineCap: 'round',
            zIndex: 50 + d,
          });
          map.add(line);
          this.overlays.push(line);
        }
      });
    }

    for (const info of collectMarkers(places, plan)) {
      const selected = info.place.id === selectedPlaceId;
      const content = document.createElement('div');
      content.className =
        'map-pin' +
        (selected ? ' is-selected' : '') +
        (info.status === 'done' ? ' is-done' : '') +
        (info.status === 'skipped' || info.status === 'unplanned' ? ' is-muted' : '');
      content.style.setProperty('--pin-color', info.color);
      content.textContent = info.order != null ? String(info.order) : info.status === 'skipped' ? '×' : '+';
      content.title = info.place.name;
      const marker = new AMap.Marker({
        position: [info.place.lng, info.place.lat],
        content,
        anchor: 'center',
        zIndex: selected ? 300 : 200,
      });
      marker.on('click', () => this.callbacks.onSelectPlace(info.place.id));
      map.add(marker);
      this.overlays.push(marker);
    }

    if (hotel) {
      const el = document.createElement('div');
      el.className = 'map-pin is-hotel';
      el.textContent = '宿';
      el.title = hotel.name || '住宿点';
      const marker = new AMap.Marker({
        position: [hotel.lng, hotel.lat],
        content: el,
        anchor: 'center',
        zIndex: 250,
      });
      map.add(marker);
      this.overlays.push(marker);
    }

    if (myLocation) {
      const el = document.createElement('div');
      el.className = 'map-pin is-me';
      el.textContent = '我';
      el.title = '当前位置';
      const marker = new AMap.Marker({
        position: [myLocation.lng, myLocation.lat],
        content: el,
        anchor: 'center',
        zIndex: 260,
      });
      map.add(marker);
      this.overlays.push(marker);
    }

    if (draftPoint) {
      const el = document.createElement('div');
      el.className = 'map-pin is-draft';
      el.textContent = '+';
      el.title = draftPoint.label || '新地点';
      const marker = new AMap.Marker({
        position: [draftPoint.lng, draftPoint.lat],
        content: el,
        anchor: 'center',
        zIndex: 320,
      });
      map.add(marker);
      this.overlays.push(marker);
    }
  }

  focus(point: LatLng, zoom = 15): void {
    if (!this.map) return;
    try {
      this.map.setZoomAndCenter(zoom, [point.lng, point.lat]);
    } catch {
      /* ignore */
    }
  }

  fit(data: MapUpdateData): void {
    this.data = data;
    if (!this.map) return;
    this.redraw();
    if (this.overlays.length) {
      try {
        this.map.setFitView(this.overlays, false, [70, 70, 70, 70], 16);
      } catch {
        /* ignore */
      }
    }
  }

  setTheme(theme: Theme): void {
    this.theme = theme;
    if (this.map) {
      try {
        this.map.setMapStyle(theme === 'dark' ? 'amap://styles/dark' : 'amap://styles/normal');
      } catch {
        /* ignore */
      }
    }
  }

  destroy(): void {
    this.disposed = true;
    this.clearOverlays();
    if (this.map) {
      try {
        this.map.destroy();
      } catch {
        /* ignore */
      }
      this.map = null;
    }
    if (this.container) this.container.innerHTML = '';
  }
}
