/** localStorage 持久化与路线结果缓存（纯前端、无后端） */

import type { LatLng, LegResult, ProviderId, TravelMode } from '../types';

const LEG_KEY = 'dayroute.legs.v1';
const MAX_LEG_ENTRIES = 900;

export function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function saveJSON(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function coordKey(p: LatLng): string {
  return `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`;
}

export function legKey(providerId: ProviderId, mode: TravelMode, from: LatLng, to: LatLng): string {
  return `${providerId}|${mode}|${coordKey(from)}|${coordKey(to)}`;
}

interface StoredLeg extends LegResult {
  t: number;
}

/** 点对点路线缓存：避免重复消耗高德/百度配额，同时给地图绘制提供 polyline */
class LegCache {
  private map = new Map<string, StoredLeg>();
  private loaded = false;
  private dirty = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = localStorage.getItem(LEG_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw) as Record<string, StoredLeg>;
      for (const [k, v] of Object.entries(obj)) {
        if (v && typeof v.durationSeconds === 'number' && typeof v.distanceMeters === 'number') {
          this.map.set(k, v);
        }
      }
    } catch {
      /* 损坏的缓存直接忽略 */
    }
  }

  get(key: string): LegResult | null {
    this.ensureLoaded();
    const v = this.map.get(key);
    if (!v) return null;
    return { distanceMeters: v.distanceMeters, durationSeconds: v.durationSeconds, path: v.path ?? [] };
  }

  set(key: string, leg: LegResult): void {
    this.ensureLoaded();
    this.map.set(key, {
      distanceMeters: leg.distanceMeters,
      durationSeconds: leg.durationSeconds,
      path: leg.path ?? [],
      t: Date.now(),
    });
    if (this.map.size > MAX_LEG_ENTRIES) {
      const entries = [...this.map.entries()].sort((a, b) => a[1].t - b[1].t);
      const removeCount = Math.ceil(MAX_LEG_ENTRIES * 0.2);
      for (let i = 0; i < removeCount; i++) this.map.delete(entries[i][0]);
    }
    this.dirty = true;
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 500);
  }

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.dirty) return;
    this.dirty = false;
    const obj: Record<string, StoredLeg> = {};
    for (const [k, v] of this.map) obj[k] = v;
    if (!saveJSON(LEG_KEY, obj)) {
      // 超出 localStorage 配额时清空，避免影响主状态保存
      try {
        localStorage.removeItem(LEG_KEY);
      } catch {
        /* ignore */
      }
    }
  }

  clear(): void {
    this.ensureLoaded();
    this.map.clear();
    this.dirty = true;
    this.flush();
  }
}

export const legCache = new LegCache();
