import { describe, expect, it } from 'vitest';
import type { Place, PlanResult, PlanSettings } from '../types';
import { isPlaceEnabled, visiblePlaces } from './places';
import { solveRoutes, type DaySpec, type TravelLookup } from './solver';
import { prepareReplan } from './replan';
import { buildExportJSON, parseImportedJSON } from './export';
import { normalizeAppState } from './tasks';
import { defaultSettings } from './sample';

function makePlace(id: string, patch: Partial<Place> = {}): Place {
  return {
    id,
    name: id,
    lng: 120.1,
    lat: 30.2,
    serviceMin: 30,
    earliestMin: null,
    latestMin: null,
    required: true,
    ...patch,
  };
}

const travel: TravelLookup = {
  durationMin: (a, b) => (a.lng === b.lng && a.lat === b.lat ? 0 : 10),
  distanceMeters: (a, b) => (a.lng === b.lng && a.lat === b.lat ? 0 : 1000),
};

describe('地点显示 / 隐藏', () => {
  it('未设置 enabled 视为显示，enabled: false 的地点不进入可见列表', () => {
    const places = [makePlace('A'), makePlace('B', { enabled: false }), makePlace('C', { enabled: true })];
    expect(isPlaceEnabled(places[0])).toBe(true);
    expect(isPlaceEnabled(places[1])).toBe(false);
    expect(visiblePlaces(places).map((p) => p.id)).toEqual(['A', 'C']);
  });

  it('重排时隐藏的地点不进入重排池', () => {
    const places = [makePlace('A'), makePlace('B'), makePlace('C', { enabled: false })];
    const settings: PlanSettings = { ...defaultSettings(), days: 1 };
    const days: DaySpec[] = [{ startMin: 8 * 60, endMin: 18 * 60, start: null, end: null }];
    const out = solveRoutes({ places, days, mode: settings.mode, travel, seed: 3 });
    const plan: PlanResult = {
      mode: settings.mode,
      days: out.days,
      unassigned: out.unassigned,
      totalMeters: out.totalMeters,
      totalTravelMin: out.totalTravelMin,
      generatedAt: 1,
    };
    const prep = prepareReplan(plan, places, settings, { fromDay: 0, nowMin: 8 * 60 });
    expect(prep.remainingPlaces.map((p) => p.id).sort()).toEqual(['A', 'B']);
  });

  it('导出、导入与状态规范化都保留隐藏标记', () => {
    const places = [makePlace('A', { enabled: false }), makePlace('B')];
    const settings = defaultSettings();
    const exported = buildExportJSON(places, settings, null, '取快递');
    const parsed = parseImportedJSON(exported);
    expect(parsed.places.find((p) => p.id === 'A')?.enabled).toBe(false);
    expect(parsed.places.find((p) => p.id === 'B')?.enabled).toBe(true);

    const state = normalizeAppState({
      version: 2,
      activeTaskId: 't1',
      tasks: [{ id: 't1', name: '取快递', places: [{ ...places[0] }, { lng: 120.1, lat: 30.2 }], settings }],
    });
    expect(state!.tasks[0].places[0].enabled).toBe(false);
    expect(state!.tasks[0].places[1].enabled).toBe(true);
  });
});
