import { describe, expect, it } from 'vitest';
import type { Place, PlanResult, PlanSettings } from '../types';
import { solveRoutes, type DaySpec, type TravelLookup } from './solver';
import { firstPendingDay, mergeReplan, prepareReplan } from './replan';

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

function same(a: { lng: number; lat: number }, b: { lng: number; lat: number }): boolean {
  return a.lng === b.lng && a.lat === b.lat;
}

function uniformTravel(minutes: number, meters = 1000): TravelLookup {
  return {
    durationMin: (a, b) => (same(a, b) ? 0 : minutes),
    distanceMeters: (a, b) => (same(a, b) ? 0 : meters),
  };
}

const settings: PlanSettings = {
  mode: 'walking',
  days: 3,
  startDate: '2026-12-28',
  dayStartMin: 8 * 60,
  dayEndMin: 10 * 60,
  hotel: null,
};

function makePlan(places: Place[], travel: TravelLookup): PlanResult {
  const days: DaySpec[] = Array.from({ length: settings.days }, () => ({
    startMin: settings.dayStartMin,
    endMin: settings.dayEndMin,
    start: null,
    end: null,
  }));
  const out = solveRoutes({ places, days, mode: settings.mode, travel, seed: 9 });
  return {
    mode: settings.mode,
    days: out.days,
    unassigned: out.unassigned,
    totalMeters: out.totalMeters,
    totalTravelMin: out.totalTravelMin,
    generatedAt: 1,
  };
}

describe('重排剩余行程', () => {
  it('已完成站点保留为历史，超时后剩余地点按当前时间/位置重新安排', () => {
    const places = Array.from({ length: 6 }, (_, i) =>
      makePlace(`P${i}`, 120.1 + i * 0.01, 30.2 + (i % 2) * 0.01, { serviceMin: 30 }),
    );
    const travel = uniformTravel(10);
    const plan = makePlan(places, travel);
    // 每天 2 小时、每站 40 分钟（含路程）→ 每天最多 3 站，6 站正好分到前 2 天
    expect(plan.days[0].stops).toHaveLength(3);
    expect(plan.days[1].stops).toHaveLength(3);
    expect(plan.days[2].stops).toHaveLength(0);

    // 第 1 天全部完成；第 2 天完成第 1 站后已经 9:20（当天 10:00 结束）
    plan.days[0].stops.forEach((s) => (s.status = 'done'));
    plan.days[1].stops[0].status = 'done';

    const lastDoneId = plan.days[1].stops[0].placeId;
    const lastDone = places.find((p) => p.id === lastDoneId)!;

    const prep = prepareReplan(plan, places, settings, {
      fromDay: 1,
      nowMin: 9 * 60 + 20,
      startAtNow: true,
    });
    expect(prep.remainingPlaces.map((p) => p.id).sort()).toEqual(
      plan.days[1].stops.slice(1).map((s) => s.placeId).sort(),
    );
    expect(prep.currentLocation).toEqual({ lng: lastDone.lng, lat: lastDone.lat });
    expect(prep.daySpecs[0].startMin).toBe(9 * 60 + 20);
    expect(prep.daySpecs[0].start).toEqual({ lng: lastDone.lng, lat: lastDone.lat });

    const out = solveRoutes({
      places: prep.remainingPlaces,
      days: prep.daySpecs,
      mode: settings.mode,
      travel,
      seed: 9,
    });
    expect(out.unassigned).toEqual([]);
    const merged = mergeReplan(prep, out, settings);

    // 历史保留：第 1 天 3 站 + 第 2 天第 1 站仍是 done
    expect(merged.days[0].stops).toHaveLength(3);
    expect(merged.days[0].stops.every((s) => s.status === 'done')).toBe(true);
    expect(merged.days[1].stops[0].status).toBe('done');
    expect(merged.days[1].stops[0].placeId).toBe(lastDoneId);

    // 剩余 2 站：当前天（9:20-10:00）最多再安排 1 站，另 1 站顺延到第 3 天
    expect(merged.days[1].stops).toHaveLength(2);
    expect(merged.days[2].stops).toHaveLength(1);
    const allIds = merged.days.flatMap((d) => d.stops.map((s) => s.placeId));
    expect(allIds).toHaveLength(6);
    expect(new Set(allIds).size).toBe(6);

    // 新安排的第一站从当前位置出发，且时间不早于当前时间
    const newStop = merged.days[1].stops[1];
    expect(newStop.status).toBe('pending');
    expect(newStop.legFrom).toEqual({ lng: lastDone.lng, lat: lastDone.lat });
    expect(newStop.arrivalMin).toBeGreaterThanOrEqual(9 * 60 + 20);
    expect(merged.days[1].finishMin).toBeLessThanOrEqual(10 * 60 + 1e-6);
    expect(merged.days[2].finishMin).toBeLessThanOrEqual(10 * 60 + 1e-6);
    expect(merged.totalTravelMin).toBeGreaterThan(0);
  });

  it('跳过的站点不进入重排池；第一次重排从第一个待完成日算起', () => {
    const places = Array.from({ length: 4 }, (_, i) =>
      makePlace(`P${i}`, 120.1 + i * 0.01, 30.2, { serviceMin: 30 }),
    );
    const plan = makePlan(places, uniformTravel(10));
    // 每天最多 3 站，4 站 → 第 1 天 3 站，第 2 天 1 站
    expect(plan.days[0].stops).toHaveLength(3);
    expect(plan.days[1].stops).toHaveLength(1);
    expect(firstPendingDay(plan)).toBe(0);

    plan.days[0].stops[0].status = 'done';
    plan.days[0].stops[1].status = 'skipped';
    expect(firstPendingDay(plan)).toBe(0);

    const prep = prepareReplan(plan, places, settings, { fromDay: 0, nowMin: 8 * 60 });
    const remainingIds = prep.remainingPlaces.map((p) => p.id);
    expect(remainingIds).not.toContain(plan.days[0].stops[0].placeId);
    expect(remainingIds).not.toContain(plan.days[0].stops[1].placeId);
    expect(remainingIds).toContain(plan.days[0].stops[2].placeId);
    expect(remainingIds).toContain(plan.days[1].stops[0].placeId);
    // 历史里保留已完成和已跳过
    expect(prep.historyDays[0].stops.map((s) => s.status)).toEqual(['done', 'skipped']);
  });

  it('全部完成时没有待重排站点', () => {
    const places = [makePlace('A', 120.1, 30.2)];
    const plan = makePlan(places, uniformTravel(10));
    plan.days[0].stops[0].status = 'done';
    expect(firstPendingDay(plan)).toBe(-1);
    const prep = prepareReplan(plan, places, settings, { fromDay: 0, nowMin: 9 * 60 });
    expect(prep.remainingPlaces).toEqual([]);
  });
});
