/** 路线绘制相关的公共计算：每日配色、活动站点、分段路径与标记信息 */

import type { DayPlan, LatLng, Place, PlanResult, ProviderId, StopVisit, TravelMode } from '../types';
import { legCache, legKey } from './cache';

/** 户外地图配色：陶土橙 / 松林绿 / 赭石黄 / 岩蓝 / 梅紫 / 橄榄 / 湖青 / 赭褐 */
export const DAY_COLORS = [
  '#c8572b',
  '#3f6b52',
  '#b07d1f',
  '#4f6d8f',
  '#8a4f6d',
  '#6b7a45',
  '#2f7a74',
  '#9c5a34',
];

export function dayColor(dayIndex: number): string {
  return DAY_COLORS[((dayIndex % DAY_COLORS.length) + DAY_COLORS.length) % DAY_COLORS.length];
}

export interface ActiveStop {
  place: Place;
  visit: StopVisit;
  /** 在 day.stops 中的原始下标 */
  indexInDay: number;
  /** 当天第几站（跳过已跳过的站点后重新编号） */
  order: number;
}

/** 跳过已标记为 skipped 的站点 */
export function activeStopsOfDay(day: DayPlan, places: Place[]): ActiveStop[] {
  const byId = new Map(places.map((p) => [p.id, p]));
  const out: ActiveStop[] = [];
  day.stops.forEach((visit, indexInDay) => {
    if (visit.status === 'skipped') return;
    const place = byId.get(visit.placeId);
    if (place) out.push({ place, visit, indexInDay, order: out.length + 1 });
  });
  return out;
}

function pathBetween(providerId: ProviderId, mode: TravelMode, from: LatLng, to: LatLng): LatLng[] {
  if (providerId !== 'offline') {
    const cached = legCache.get(legKey(providerId, mode, from, to));
    if (cached?.path && cached.path.length > 1) return cached.path;
  }
  return [from, to];
}

export interface DayLeg {
  from: LatLng;
  to: LatLng;
  path: LatLng[];
  kind: 'leg' | 'return';
  toStopIndex: number | null;
}

/** 生成某一天的实际折线路径（GCJ-02） */
export function buildDayLegs(
  day: DayPlan,
  places: Place[],
  mode: TravelMode,
  providerId: ProviderId,
): DayLeg[] {
  const byId = new Map(places.map((p) => [p.id, p]));
  const legs: DayLeg[] = [];
  let prev: LatLng | null = day.startAt ? { lng: day.startAt.lng, lat: day.startAt.lat } : null;
  let skippedSinceActive = false;
  day.stops.forEach((visit, indexInDay) => {
    if (visit.status === 'skipped') {
      skippedSinceActive = true;
      return;
    }
    const place = byId.get(visit.placeId);
    if (!place) return;
    const to = { lng: place.lng, lat: place.lat };
    let from: LatLng | null;
    if (visit.legFrom !== undefined && !skippedSinceActive) {
      from = visit.legFrom ? { lng: visit.legFrom.lng, lat: visit.legFrom.lat } : null;
    } else {
      from = prev;
    }
    if (from) {
      legs.push({
        from,
        to,
        path: pathBetween(providerId, mode, from, to),
        kind: 'leg',
        toStopIndex: indexInDay,
      });
    }
    prev = to;
    skippedSinceActive = false;
  });
  if (day.endAt && prev) {
    const end = { lng: day.endAt.lng, lat: day.endAt.lat };
    legs.push({
      from: prev,
      to: end,
      path: pathBetween(providerId, mode, prev, end),
      kind: 'return',
      toStopIndex: null,
    });
  }
  return legs;
}

export interface MarkerInfo {
  place: Place;
  dayIndex: number | null;
  order: number | null;
  color: string;
  status: StopVisit['status'] | 'unplanned';
}

/** 地图标记信息：已安排的点显示天数配色与序号，未安排的点为灰色 */
export function collectMarkers(places: Place[], plan: PlanResult | null): MarkerInfo[] {
  const infos = new Map<string, MarkerInfo>();
  if (plan) {
    const byId = new Map(places.map((p) => [p.id, p]));
    plan.days.forEach((day, d) => {
      const active = activeStopsOfDay(day, places);
      const orderById = new Map(active.map((a) => [a.visit.placeId, a.order]));
      day.stops.forEach((visit) => {
        const place = byId.get(visit.placeId);
        if (!place) return;
        if (visit.status === 'skipped') {
          infos.set(place.id, { place, dayIndex: d, order: null, color: '#8b8373', status: 'skipped' });
          return;
        }
        infos.set(place.id, {
          place,
          dayIndex: d,
          order: orderById.get(place.id) ?? null,
          color: dayColor(d),
          status: visit.status,
        });
      });
    });
  }
  return places.map(
    (p) =>
      infos.get(p.id) ?? {
        place: p,
        dayIndex: null,
        order: null,
        color: '#a99c85',
        status: 'unplanned' as const,
      },
  );
}
