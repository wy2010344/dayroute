/** 基础地理计算与离线估算（无地图 Key 时的兜底方案） */

import type { LatLng, LegResult, TravelMode } from '../types';

const EARTH_RADIUS_M = 6371000;

export function haversineMeters(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface ModeMeta {
  label: string;
  /** 平均速度 km/h */
  speedKmh: number;
  /** 路网绕行系数（相对直线距离） */
  detour: number;
}

export const MODE_META: Record<TravelMode, ModeMeta> = {
  walking: { label: '步行', speedKmh: 4.5, detour: 1.25 },
  cycling: { label: '骑行', speedKmh: 15, detour: 1.2 },
};

/** 离线估算：直线距离 × 绕行系数 ÷ 平均速度 */
export function offlineLeg(from: LatLng, to: LatLng, mode: TravelMode): LegResult {
  const direct = haversineMeters(from, to);
  const meta = MODE_META[mode];
  const distanceMeters = direct * meta.detour;
  const durationSeconds = (distanceMeters / (meta.speedKmh * 1000)) * 3600;
  return {
    distanceMeters,
    durationSeconds,
    path: direct < 1 ? [from] : [from, to],
  };
}
