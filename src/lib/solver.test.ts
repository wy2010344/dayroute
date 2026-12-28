import { describe, expect, it } from 'vitest';
import type { DayPlan, Place, TravelMode } from '../types';
import { solveRoutes, type DaySpec, type SolveInput, type TravelLookup } from './solver';
import { offlineLeg } from './geo';

type LatLngLike = { lng: number; lat: number };

function makePlace(id: string, lng: number, lat: number, patch: Partial<Place> = {}): Place {
  return {
    id,
    name: id,
    lng,
    lat,
    serviceMin: 30,
    earliestMin: null,
    latestMin: null,
    required: true,
    ...patch,
  };
}

function samePoint(a: LatLngLike, b: LatLngLike): boolean {
  return a.lng === b.lng && a.lat === b.lat;
}

/** 任意两个不同坐标之间的时长/距离都相同的测试路网 */
function uniformTravel(minutes: number, meters = 1000): TravelLookup {
  return {
    durationMin: (a, b) => (samePoint(a, b) ? 0 : minutes),
    distanceMeters: (a, b) => (samePoint(a, b) ? 0 : meters),
  };
}

/** 到远点的路程特别长的简化路网：用于测试可选点取舍 */
function hubTravel(minutesToFar: number): TravelLookup {
  const far = { lng: 121, lat: 30 };
  return {
    durationMin: (a, b) => {
      if (samePoint(a, b)) return 0;
      const aFar = samePoint(a, far);
      const bFar = samePoint(b, far);
      return aFar || bFar ? minutesToFar : 10;
    },
    distanceMeters: (a, b) => (samePoint(a, b) ? 0 : 1000),
  };
}

function day(
  startMin: number,
  endMin: number,
  start: LatLngLike | null = null,
  end: LatLngLike | null = null,
): DaySpec {
  return { startMin, endMin, start, end };
}

function assertWindowsRespected(place: Place, visit: DayPlan['stops'][number]) {
  expect(visit.arrivalMin).toBeGreaterThanOrEqual(0);
  expect(visit.serviceStartMin).toBeGreaterThanOrEqual(visit.arrivalMin - 1e-6);
  if (place.earliestMin != null) {
    expect(visit.serviceStartMin).toBeGreaterThanOrEqual(place.earliestMin - 1e-6);
    expect(visit.serviceStartMin).toBeCloseTo(Math.max(visit.arrivalMin, place.earliestMin), 5);
  }
  if (place.latestMin != null) {
    expect(visit.arrivalMin).toBeLessThanOrEqual(place.latestMin + 1e-6);
  }
  expect(visit.departureMin).toBeCloseTo(visit.serviceStartMin + place.serviceMin, 5);
}

describe('solveRoutes', () => {
  it('单日：满足最早/最晚时间窗并自动等待', () => {
    const places = [
      makePlace('A', 120.15, 30.25, { serviceMin: 30 }),
      makePlace('B', 120.16, 30.25, { serviceMin: 60, earliestMin: 9 * 60, latestMin: 9 * 60 + 15 }),
      makePlace('C', 120.14, 30.25, { serviceMin: 20, latestMin: 8 * 60 + 25 }),
    ];
    const out = solveRoutes({
      places,
      // 从住宿点 8:00 出发，第一站也需要 10 分钟路程
      days: [day(8 * 60, 20 * 60, { lng: 120.1, lat: 30.2 })],
      mode: 'walking',
      travel: uniformTravel(10),
      seed: 1,
    });
    expect(out.unassigned).toEqual([]);
    const stops = out.days[0].stops;
    expect(stops.map((s) => s.placeId)).toEqual(['C', 'B', 'A']);
    // C 必须在最前：8:10 到达，8:30 离开
    expect(stops[0].arrivalMin).toBeCloseTo(8 * 60 + 10, 5);
    expect(stops[0].departureMin).toBeCloseTo(8 * 60 + 30, 5);
    // B 8:40 到达，等待 20 分钟到 9:00 开始
    expect(stops[1].arrivalMin).toBeCloseTo(8 * 60 + 40, 5);
    expect(stops[1].waitMin).toBeCloseTo(20, 5);
    expect(stops[1].serviceStartMin).toBeCloseTo(9 * 60, 5);
    expect(stops[1].departureMin).toBeCloseTo(10 * 60, 5);
    // A 10:10 到达
    expect(stops[2].arrivalMin).toBeCloseTo(10 * 60 + 10, 5);
    for (const s of stops) {
      const p = places.find((x) => x.id === s.placeId)!;
      assertWindowsRespected(p, s);
    }
    expect(out.days[0].finishMin).toBeLessThanOrEqual(20 * 60);
  });

  it('必去点时间窗不可行时标记为 time-window，其余点正常安排', () => {
    const places = [
      makePlace('ok', 120.15, 30.25),
      makePlace('tooEarly', 120.16, 30.25, { latestMin: 7 * 60 }),
    ];
    const out = solveRoutes({
      places,
      days: [day(8 * 60, 18 * 60)],
      mode: 'walking',
      travel: uniformTravel(10),
    });
    expect(out.days[0].stops.map((s) => s.placeId)).toEqual(['ok']);
    expect(out.unassigned).toEqual([{ placeId: 'tooEarly', reason: 'time-window' }]);
  });

  it('多天：按每日容量拆分，超出容量的必去点标记为 capacity', () => {
    const places = Array.from({ length: 9 }, (_, i) =>
      makePlace(`P${i}`, 120.1 + i * 0.01, 30.25, { serviceMin: 45 }),
    );
    // 每天 4 小时，每站 45 分钟 + 10 分钟路程：每天最多 4 站
    const out = solveRoutes({
      places,
      days: [day(8 * 60, 12 * 60), day(8 * 60, 12 * 60)],
      mode: 'walking',
      travel: uniformTravel(10),
      seed: 7,
    });
    const totalStops = out.days.reduce((n, d) => n + d.stops.length, 0);
    expect(totalStops).toBe(8);
    expect(out.unassigned).toHaveLength(1);
    expect(out.unassigned[0].reason).toBe('capacity');
    for (const d of out.days) {
      expect(d.stops.length).toBeGreaterThan(0);
      expect(d.finishMin).toBeLessThanOrEqual(12 * 60 + 1e-6);
      for (const s of d.stops) {
        const p = places.find((x) => x.id === s.placeId)!;
        assertWindowsRespected(p, s);
      }
    }
    const ids = out.days.flatMap((d) => d.stops.map((s) => s.placeId));
    expect(new Set(ids).size).toBe(8);
  });

  it('可选点：绕路成本高于惩罚时放弃，提高惩罚后会安排', () => {
    const near = makePlace('near', 120.15, 30.25, { serviceMin: 30, required: true });
    const far = makePlace('far', 121, 30, { serviceMin: 30, required: false });

    const dropped = solveRoutes({
      places: [near, far],
      days: [day(8 * 60, 18 * 60)],
      mode: 'walking',
      travel: hubTravel(100),
      optionalPenaltyMin: 60,
    });
    expect(dropped.days[0].stops.map((s) => s.placeId)).toEqual(['near']);
    expect(dropped.unassigned).toEqual([{ placeId: 'far', reason: 'optional' }]);

    const kept = solveRoutes({
      places: [near, far],
      days: [day(8 * 60, 18 * 60)],
      mode: 'walking',
      travel: hubTravel(100),
      optionalPenaltyMin: 200,
    });
    expect(kept.unassigned).toEqual([]);
    expect(kept.days[0].stops.map((s) => s.placeId).sort()).toEqual(['far', 'near']);
  });

  it('住宿点：每天从住宿点出发并返回，计入往返耗时与距离', () => {
    const hotel = { lng: 120.1, lat: 30.2 };
    const places = [makePlace('A', 120.15, 30.25, { serviceMin: 30 })];
    const out = solveRoutes({
      places,
      days: [day(8 * 60, 18 * 60, hotel, hotel)],
      mode: 'walking',
      travel: uniformTravel(20, 1500),
      seed: 3,
    });
    expect(out.unassigned).toEqual([]);
    const d = out.days[0];
    expect(d.startAt).toEqual(hotel);
    expect(d.endAt).toEqual(hotel);
    expect(d.stops[0].arrivalMin).toBeCloseTo(8 * 60 + 20, 5);
    expect(d.stops[0].departureMin).toBeCloseTo(8 * 60 + 50, 5);
    expect(d.returnMin).toBeCloseTo(20, 5);
    expect(d.returnMeters).toBeCloseTo(1500, 5);
    expect(d.finishMin).toBeCloseTo(9 * 60 + 10, 5);
    expect(d.totalTravelMin).toBeCloseTo(40, 5);
    expect(d.totalMeters).toBeCloseTo(3000, 5);
    expect(out.totalMeters).toBeCloseTo(3000, 5);
    expect(d.stops[0].legFrom).toEqual(hotel);
  });

  it('相同 seed 结果可复现', () => {
    const places = Array.from({ length: 6 }, (_, i) =>
      makePlace(`P${i}`, 120.1 + i * 0.012, 30.2 + (i % 3) * 0.01, {
        serviceMin: 30 + (i % 2) * 15,
        earliestMin: i === 2 ? 10 * 60 : null,
        latestMin: i === 4 ? 15 * 60 : null,
        required: i !== 5,
      }),
    );
    const input: SolveInput = {
      places,
      days: [day(8 * 60, 16 * 60), day(8 * 60, 16 * 60)],
      mode: 'walking',
      travel: uniformTravel(12),
      seed: 123,
    };
    const a = solveRoutes(input);
    const b = solveRoutes(input);
    expect(a).toEqual(b);
  });

  it('骑行比步行更快（接入离线估算路网）', () => {
    const places = [
      makePlace('A', 120.15, 30.25, { serviceMin: 30 }),
      makePlace('B', 120.18, 30.27, { serviceMin: 30 }),
      makePlace('C', 120.12, 30.23, { serviceMin: 30 }),
    ];
    const makeLookup = (mode: TravelMode): TravelLookup => ({
      durationMin: (a, b) => offlineLeg(a, b, mode).durationSeconds / 60,
      distanceMeters: (a, b) => offlineLeg(a, b, mode).distanceMeters,
    });
    const walk = solveRoutes({
      places,
      days: [day(8 * 60, 20 * 60)],
      mode: 'walking',
      travel: makeLookup('walking'),
      seed: 5,
    });
    const bike = solveRoutes({
      places,
      days: [day(8 * 60, 20 * 60)],
      mode: 'cycling',
      travel: makeLookup('cycling'),
      seed: 5,
    });
    expect(walk.unassigned).toEqual([]);
    expect(bike.unassigned).toEqual([]);
    expect(bike.totalTravelMin).toBeLessThan(walk.totalTravelMin * 0.5);
  });
});
