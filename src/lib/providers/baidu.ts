/** 百度地图适配（JS API GL）：内部坐标统一为 GCJ-02，与百度交互时转换为 BD-09 */

import type { LatLng, LegResult, SearchResult, Theme, TravelMode } from '../../types';
import { bd09ToGcj02, gcj02ToBd09 } from '../coords';
import { dayColor, buildDayLegs, collectMarkers } from '../routes';
import { RequestQueue } from './requestQueue';
import type { GeoService, MapAdapter, MapCallbacks, MapUpdateData } from './types';

let baiduLoader: { ak: string; promise: Promise<any> } | null = null;

/** 动态加载百度地图 JS API GL */
export function loadBaidu(ak: string): Promise<any> {
  if (typeof window === 'undefined') return Promise.reject(new Error('仅支持浏览器环境'));
  if (window.BMapGL) return Promise.resolve(window.BMapGL);
  if (baiduLoader?.ak === ak) return baiduLoader.promise;

  const promise = new Promise<any>((resolve, reject) => {
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://api.map.baidu.com/api?type=webgl&v=1.0&ak=' + encodeURIComponent(ak);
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
    timer = window.setTimeout(() => done(() => reject(new Error('百度地图脚本加载超时'))), 15000);
    script.onload = () =>
      done(() => {
        if (window.BMapGL) resolve(window.BMapGL);
        else reject(new Error('百度地图脚本已加载，但 BMapGL 未就绪'));
      });
    script.onerror = () =>
      done(() => reject(new Error('百度地图脚本加载失败，请检查网络或 AK 是否正确')));
    document.head.appendChild(script);
  }).catch((err) => {
    if (baiduLoader?.ak === ak) baiduLoader = null;
    throw err;
  });

  baiduLoader = { ak, promise };
  return promise;
}

function toBdPoint(B: any, p: LatLng): any {
  const bd = gcj02ToBd09(p.lng, p.lat);
  return new B.Point(bd.lng, bd.lat);
}

export class BaiduGeo implements GeoService {
  readonly providerId = 'baidu' as const;
  private queue = new RequestQueue(1, 220);

  constructor(private readonly ak: string) {}

  private sdk(): Promise<any> {
    return loadBaidu(this.ak);
  }

  async search(query: string): Promise<SearchResult[]> {
    const q = query.trim();
    if (!q) return [];
    const B = await this.sdk();

    const pois = await new Promise<any[]>((resolve) => {
      try {
        if (!B.LocalSearch) {
          resolve([]);
          return;
        }
        let settled = false;
        const finish = (arr: any[]) => {
          if (!settled) {
            settled = true;
            resolve(arr);
          }
        };
        const timer = window.setTimeout(() => finish([]), 12000);
        const local = new B.LocalSearch(null, {
          pageCapacity: 8,
          onSearchComplete: (results: any) => {
            window.clearTimeout(timer);
            const arr: any[] = [];
            try {
              if (results && typeof results.getCurrentNumPois === 'function') {
                const count = Number(results.getCurrentNumPois()) || 0;
                for (let i = 0; i < count; i++) {
                  const poi = results.getPoi(i);
                  if (poi) arr.push(poi);
                }
              } else if (Array.isArray(results?.poiList)) {
                arr.push(...results.poiList);
              }
            } catch {
              /* ignore */
            }
            finish(arr);
          },
        });
        local.search(q);
      } catch {
        resolve([]);
      }
    });

    const fromPois = pois
      .map((p) => {
        const pt = p.point ?? p.location;
        const gcj = pt ? bd09ToGcj02(Number(pt.lng), Number(pt.lat)) : null;
        return {
          name: String(p.title ?? p.name ?? q),
          address: p.address ? String(p.address) : undefined,
          lng: gcj?.lng ?? NaN,
          lat: gcj?.lat ?? NaN,
        };
      })
      .filter((x) => isFinite(x.lng) && isFinite(x.lat));
    if (fromPois.length) return fromPois;

    // 没有 POI 结果时退回地理编码
    const point = await new Promise<any>((resolve) => {
      try {
        const geocoder = new B.Geocoder();
        let settled = false;
        const finish = (pt: any) => {
          if (!settled) {
            settled = true;
            resolve(pt);
          }
        };
        const timer = window.setTimeout(() => finish(null), 12000);
        geocoder.getPoint(q, (pt: any) => {
          window.clearTimeout(timer);
          finish(pt);
        });
      } catch {
        resolve(null);
      }
    });
    if (!point) return [];
    const gcj = bd09ToGcj02(Number(point.lng), Number(point.lat));
    if (!isFinite(gcj.lng) || !isFinite(gcj.lat)) return [];
    return [{ name: q, address: q, ...gcj }];
  }

  getLeg(from: LatLng, to: LatLng, mode: TravelMode): Promise<LegResult> {
    return this.queue.run(async () => {
      const B = await this.sdk();
      const Ctor = mode === 'walking' ? B.WalkingRoute : B.RidingRoute;
      if (!Ctor) {
        throw new Error(mode === 'walking' ? '百度步行路线规划不可用' : '百度骑行路线规划不可用');
      }
      const start = toBdPoint(B, from);
      const end = toBdPoint(B, to);
      return new Promise<LegResult>((resolve, reject) => {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            reject(new Error('百度路线请求超时'));
          }
        }, 15000);
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          fn();
        };
        try {
          const router = new Ctor(null, {
            onSearchComplete: (results: any) => {
              finish(() => {
                try {
                  const plan = results?.getPlan?.(0);
                  const route = plan?.getRoute?.(0);
                  if (!route) {
                    reject(new Error('百度未返回可用路线'));
                    return;
                  }
                  const rawPath: any[] = route.getPath?.() ?? [];
                  const path = rawPath
                    .map((pt: any) => bd09ToGcj02(Number(pt.lng), Number(pt.lat)))
                    .filter((p) => isFinite(p.lng) && isFinite(p.lat));
                  if (!path.length) path.push(from, to);
                  const distance =
                    Number(
                      typeof route.getDistance === 'function' ? route.getDistance(false) : route.distance,
                    ) || 0;
                  let duration =
                    Number(
                      typeof route.getDuration === 'function' ? route.getDuration(false) : route.duration,
                    ) || 0;
                  // 部分百度版本返回分钟；按合理速度上限归一化为秒
                  const maxSpeed = mode === 'walking' ? 3 : 12;
                  if (duration > 0 && distance > 0 && distance / duration > maxSpeed) duration *= 60;
                  resolve({ distanceMeters: distance, durationSeconds: duration, path });
                } catch (err) {
                  reject(err instanceof Error ? err : new Error('解析百度路线失败'));
                }
              });
            },
          });
          router.search(start, end);
        } catch (err) {
          finish(() => reject(err instanceof Error ? err : new Error('百度路线请求失败')));
        }
      });
    });
  }
}

export class BaiduMapAdapter implements MapAdapter {
  private map: any = null;
  private B: any = null;
  private container: HTMLElement | null = null;
  private callbacks!: MapCallbacks;
  private overlays: any[] = [];
  private data: MapUpdateData | null = null;
  private theme: Theme = 'dark';
  private disposed = false;

  constructor(private readonly ak: string) {}

  async mount(container: HTMLElement, callbacks: MapCallbacks, theme: Theme): Promise<void> {
    this.container = container;
    this.callbacks = callbacks;
    this.theme = theme;
    const B = await loadBaidu(this.ak);
    if (this.disposed) return;
    this.B = B;
    container.innerHTML = '';
    this.map = new B.Map(container);
    const first = this.data?.places[0];
    const center = first ? gcj02ToBd09(first.lng, first.lat) : { lng: 116.404, lat: 39.915 };
    this.map.centerAndZoom(new B.Point(center.lng, center.lat), 12);
    this.map.enableScrollWheelZoom(true);
    this.map.addEventListener('click', (e: any) => {
      const pt = e?.latlng ?? e?.point;
      if (pt) {
        const gcj = bd09ToGcj02(Number(pt.lng), Number(pt.lat));
        if (isFinite(gcj.lng) && isFinite(gcj.lat)) this.callbacks.onPickPoint(gcj);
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
          this.map.removeOverlay(overlay);
        } catch {
          /* ignore */
        }
      }
    }
    this.overlays = [];
  }

  private makeLabel(text: string, point: LatLng, color: string, selected: boolean): any {
    const B = this.B;
    const label = new B.Label(text, {
      position: toBdPoint(B, point),
      offset: new B.Size(-14, -14),
    });
    try {
      label.setStyle({
        color: '#ffffff',
        fontSize: '13px',
        fontWeight: '600',
        width: '28px',
        height: '28px',
        lineHeight: '28px',
        textAlign: 'center',
        borderRadius: '50%',
        backgroundColor: color,
        border: selected ? '3px solid #ffffff' : '2px solid rgba(255,255,255,0.85)',
        padding: '0',
        cursor: 'pointer',
        boxShadow: '0 4px 12px rgba(0,0,0,0.35)',
      });
    } catch {
      /* ignore */
    }
    return label;
  }

  private redraw(): void {
    const data = this.data;
    if (!data || !this.map || !this.B) return;
    const { places, plan, selectedPlaceId, hotel, mode, myLocation, draftPoint } = data;
    const B = this.B;
    const map = this.map;
    this.clearOverlays();

    if (plan) {
      plan.days.forEach((day, d) => {
        for (const leg of buildDayLegs(day, places, mode, 'baidu')) {
          if (leg.path.length < 2) continue;
          try {
            const points = leg.path.map((p) => toBdPoint(B, p));
            const line = new B.Polyline(points, {
              strokeColor: dayColor(d),
              strokeWeight: leg.kind === 'return' ? 3 : 5,
              strokeOpacity: leg.kind === 'return' ? 0.55 : 0.9,
              strokeStyle: leg.kind === 'return' ? 'dashed' : 'solid',
            });
            map.addOverlay(line);
            this.overlays.push(line);
          } catch {
            /* ignore */
          }
        }
      });
    }

    for (const info of collectMarkers(places, plan)) {
      const selected = info.place.id === selectedPlaceId;
      const text = info.order != null ? String(info.order) : info.status === 'skipped' ? '×' : '+';
      const label = this.makeLabel(text, info.place, info.color, selected);
      try {
        label.addEventListener('click', () => this.callbacks.onSelectPlace(info.place.id));
      } catch {
        /* ignore */
      }
      map.addOverlay(label);
      this.overlays.push(label);
    }

    if (hotel) {
      const label = this.makeLabel('宿', { lng: hotel.lng, lat: hotel.lat }, '#5e5ce6', false);
      map.addOverlay(label);
      this.overlays.push(label);
    }

    if (myLocation) {
      const label = this.makeLabel('我', myLocation, '#007aff', false);
      map.addOverlay(label);
      this.overlays.push(label);
    }

    if (draftPoint) {
      const label = this.makeLabel('+', draftPoint, '#0a84ff', true);
      map.addOverlay(label);
      this.overlays.push(label);
    }
  }

  focus(point: LatLng, zoom = 15): void {
    if (!this.map || !this.B) return;
    try {
      this.map.centerAndZoom(toBdPoint(this.B, point), zoom);
    } catch {
      /* ignore */
    }
  }

  fit(data: MapUpdateData): void {
    this.data = data;
    if (!this.map || !this.B) return;
    this.redraw();
    const pts: any[] = [];
    const B = this.B;
    const { places, plan, hotel } = data;
    const seen = new Set<string>();
    const add = (p: LatLng) => {
      const key = `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`;
      if (seen.has(key)) return;
      seen.add(key);
      pts.push(toBdPoint(B, p));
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
    if (pts.length) {
      try {
        this.map.setViewport(pts, { margins: [70, 70, 70, 70] });
      } catch {
        /* ignore */
      }
    }
  }

  setTheme(theme: Theme): void {
    this.theme = theme;
  }

  destroy(): void {
    this.disposed = true;
    this.clearOverlays();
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
