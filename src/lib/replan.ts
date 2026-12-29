/** 超时/未完成后的重排：保留已完成历史，把剩余地点放回求解器重新规划 */

import type { DayPlan, LatLng, Place, PlanResult, PlanSettings, StopVisit } from '../types';
import type { DaySpec, SolveOutput } from './solver';
import { isPlaceEnabled } from './places';

export interface ReplanOptions {
  /** 0-based 起始天 */
  fromDay: number;
  /** 当前时刻（分钟），仅当 startAtNow 为 true 时生效 */
  nowMin: number;
  /** undefined = 自动（最后完成地点 / 住宿点）；null = 不指定；LatLng = 指定坐标 */
  currentLocation?: LatLng | null;
  /** 是否从“现在的时间与位置”开始重排第一天；默认 true；重排未来某天时传 false */
  startAtNow?: boolean;
}

export interface ReplanPrep {
  fromDay: number;
  /** 长度 = settings.days；d < fromDay 保留当天记录，d >= fromDay 仅保留已完成站点 */
  historyDays: DayPlan[];
  remainingPlaces: Place[];
  /** 对应 fromDay..end 的求解日配置 */
  daySpecs: DaySpec[];
  currentLocation: LatLng | null;
}

export function emptyDay(): DayPlan {
  return {
    stops: [],
    startAt: null,
    endAt: null,
    returnMin: 0,
    returnMeters: 0,
    finishMin: 0,
    totalMeters: 0,
    totalTravelMin: 0,
    totalWaitMin: 0,
  };
}

function trimDay(day: DayPlan, keep: (s: StopVisit) => boolean, settings: PlanSettings): DayPlan {
  const stops = day.stops.filter(keep);
  const removed = stops.length !== day.stops.length;
  const returnMin = removed ? 0 : day.returnMin;
  const returnMeters = removed ? 0 : day.returnMeters;
  const last = stops[stops.length - 1];
  const finishMin = last ? last.departureMin + returnMin : settings.dayStartMin;
  return {
    stops,
    startAt: day.startAt,
    endAt: removed ? null : day.endAt,
    returnMin,
    returnMeters,
    finishMin,
    totalMeters: stops.reduce((s, x) => s + x.travelMeters, 0) + returnMeters,
    totalTravelMin: stops.reduce((s, x) => s + x.travelMin, 0) + returnMin,
    totalWaitMin: stops.reduce((s, x) => s + x.waitMin, 0),
  };
}

/** 找到第一个还有待完成站点的天；没有则返回 -1 */
export function firstPendingDay(plan: PlanResult): number {
  for (let d = 0; d < plan.days.length; d++) {
    if (plan.days[d].stops.some((s) => s.status === 'pending')) return d;
  }
  return -1;
}

/** 自动推断当前位置：最后一个已完成站点，否则住宿点 */
export function autoCurrentLocation(plan: PlanResult, places: Place[], settings: PlanSettings): LatLng | null {
  const byId = new Map(places.map((p) => [p.id, p]));
  for (let d = plan.days.length - 1; d >= 0; d--) {
    const stops = plan.days[d].stops;
    for (let i = stops.length - 1; i >= 0; i--) {
      if (stops[i].status === 'done') {
        const place = byId.get(stops[i].placeId);
        if (place) return { lng: place.lng, lat: place.lat };
      }
    }
  }
  return settings.hotel ? { lng: settings.hotel.lng, lat: settings.hotel.lat } : null;
}

export function prepareReplan(
  plan: PlanResult,
  places: Place[],
  settings: PlanSettings,
  opts: ReplanOptions,
): ReplanPrep {
  const fromDay = Math.min(Math.max(0, opts.fromDay), Math.max(0, settings.days - 1));

  // 所有未完成站点 + 上次未安排的地点进入重排池
  const remainingIds = new Set<string>();
  plan.days.forEach((day) => {
    day.stops.forEach((s) => {
      if (s.status === 'pending') remainingIds.add(s.placeId);
    });
  });
  plan.unassigned.forEach((u) => remainingIds.add(u.placeId));

  const historyDays: DayPlan[] = [];
  for (let d = 0; d < settings.days; d++) {
    const old = plan.days[d] ?? emptyDay();
    // 已完成与已跳过的站点都保留为历史，未完成站点回到重排池
    historyDays.push(trimDay(old, (s) => s.status !== 'pending', settings));
  }

  const remainingPlaces = places.filter((p) => remainingIds.has(p.id) && isPlaceEnabled(p));
  const autoLoc = autoCurrentLocation(plan, places, settings);
  const currentLocation = opts.currentLocation === undefined ? autoLoc : opts.currentLocation;
  const hotel = settings.hotel ? { lng: settings.hotel.lng, lat: settings.hotel.lat } : null;
  const startAtNow = opts.startAtNow !== false;

  const daySpecs: DaySpec[] = [];
  for (let d = fromDay; d < settings.days; d++) {
    const isFirst = d === fromDay;
    if (isFirst && startAtNow) {
      daySpecs.push({
        startMin: Math.max(opts.nowMin, settings.dayStartMin),
        endMin: settings.dayEndMin,
        start: currentLocation,
        end: hotel,
      });
    } else {
      daySpecs.push({
        startMin: settings.dayStartMin,
        endMin: settings.dayEndMin,
        start: hotel,
        end: hotel,
      });
    }
  }

  return { fromDay, historyDays, remainingPlaces, daySpecs, currentLocation };
}

export function mergeReplan(prep: ReplanPrep, out: SolveOutput, settings: PlanSettings): PlanResult {
  const days: DayPlan[] = [];
  for (let d = 0; d < settings.days; d++) {
    if (d < prep.fromDay) {
      days.push(prep.historyDays[d]);
      continue;
    }
    const i = d - prep.fromDay;
    const hist = prep.historyDays[d];
    const solved = out.days[i] ?? emptyDay();
    const spec = prep.daySpecs[i];
    const remainingById = new Map(prep.remainingPlaces.map((p) => [p.id, p]));
    const solvedStops = solved.stops.map((s, idx) => {
      const prev =
        idx === 0
          ? spec.start
          : (() => {
              const p = remainingById.get(solved.stops[idx - 1].placeId);
              return p ? { lng: p.lng, lat: p.lat } : null;
            })();
      return { ...s, legFrom: prev ? { lng: prev.lng, lat: prev.lat } : null };
    });
    const stops = [...hist.stops, ...solvedStops];
    const lastHist = hist.stops[hist.stops.length - 1];
    const finishMin = solved.stops.length
      ? solved.finishMin
      : lastHist
        ? lastHist.departureMin
        : settings.dayStartMin;
    days.push({
      stops,
      startAt: hist.stops.length ? hist.startAt : spec.start,
      endAt: solved.stops.length ? spec.end : hist.endAt,
      returnMin: solved.returnMin,
      returnMeters: solved.returnMeters,
      finishMin,
      totalMeters: hist.totalMeters + solved.totalMeters,
      totalTravelMin: hist.totalTravelMin + solved.totalTravelMin,
      totalWaitMin: hist.totalWaitMin + solved.totalWaitMin,
    });
  }

  return {
    mode: settings.mode,
    days,
    unassigned: out.unassigned,
    totalMeters: days.reduce((s, d) => s + d.totalMeters, 0),
    totalTravelMin: days.reduce((s, d) => s + d.totalTravelMin, 0),
    generatedAt: Date.now(),
  };
}
