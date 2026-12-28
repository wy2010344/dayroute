import { describe, expect, it } from 'vitest';
import { bd09ToGcj02, gcj02ToBd09, gcj02ToWgs84, wgs84ToGcj02 } from './coords';
import { offlineLeg } from './geo';
import { formatClock, formatDateCN, formatDuration, parseClock, addDaysISO } from './time';
import { buildExportJSON, buildICS, parseImportedJSON } from './export';
import { emptyDay } from './replan';
import type { Place, PlanResult, PlanSettings } from '../types';

describe('坐标转换', () => {
  it('WGS-84 ↔ GCJ-02 往返误差在 1 米内', () => {
    const wgs = { lng: 120.1512, lat: 30.2592 };
    const gcj = wgs84ToGcj02(wgs.lng, wgs.lat);
    // 国内坐标应有明显偏移
    expect(Math.abs(gcj.lng - wgs.lng) + Math.abs(gcj.lat - wgs.lat)).toBeGreaterThan(0.001);
    const back = gcj02ToWgs84(gcj.lng, gcj.lat);
    expect(back.lng).toBeCloseTo(wgs.lng, 6);
    expect(back.lat).toBeCloseTo(wgs.lat, 6);
  });

  it('GCJ-02 ↔ BD-09 往返误差极小', () => {
    const gcj = { lng: 120.1512, lat: 30.2592 };
    const bd = gcj02ToBd09(gcj.lng, gcj.lat);
    const back = bd09ToGcj02(bd.lng, bd.lat);
    expect(back.lng).toBeCloseTo(gcj.lng, 6);
    expect(back.lat).toBeCloseTo(gcj.lat, 6);
  });
});

describe('时间工具', () => {
  it('解析与格式化时钟', () => {
    expect(parseClock('08:30')).toBe(510);
    expect(parseClock('8:05')).toBe(485);
    expect(parseClock('24:00')).toBeNull();
    expect(parseClock('08:60')).toBeNull();
    expect(formatClock(510)).toBe('08:30');
    expect(formatClock(24 * 60 + 5)).toBe('00:05');
    expect(formatDuration(45)).toBe('45 分钟');
    expect(formatDuration(135)).toBe('2 小时 15 分');
  });

  it('日期加减与中文格式', () => {
    expect(addDaysISO('2026-12-28', 1)).toBe('2026-12-29');
    expect(addDaysISO('2026-12-31', 1)).toBe('2027-01-01');
    expect(formatDateCN('2026-12-28')).toBe('12月28日 周一');
  });
});

describe('离线估算', () => {
  it('骑行耗时明显短于步行，距离为直线距离乘绕行系数', () => {
    const a = { lng: 120.15, lat: 30.25 };
    const b = { lng: 120.16, lat: 30.25 };
    const walk = offlineLeg(a, b, 'walking');
    const bike = offlineLeg(a, b, 'cycling');
    // 纬度 30° 处 0.01 经度约 964 米，步行绕行系数 1.25 → 约 1205 米
    expect(walk.distanceMeters).toBeGreaterThan(1100);
    expect(walk.distanceMeters).toBeLessThan(1300);
    expect(bike.distanceMeters).toBeCloseTo(walk.distanceMeters * (1.2 / 1.25), 5);
    expect(bike.durationSeconds).toBeLessThan(walk.durationSeconds / 2.5);
    expect(offlineLeg(a, a, 'walking').durationSeconds).toBe(0);
  });
});

describe('导入导出', () => {
  const places: Place[] = [
    {
      id: 'p1',
      name: '测试地点',
      lng: 120.15,
      lat: 30.25,
      serviceMin: 30,
      earliestMin: 9 * 60,
      latestMin: 17 * 60,
      required: true,
    },
  ];
  const settings: PlanSettings = {
    mode: 'walking',
    days: 1,
    startDate: '2026-12-28',
    dayStartMin: 8 * 60,
    dayEndMin: 18 * 60,
    hotel: null,
  };
  const plan: PlanResult = {
    mode: 'walking',
    days: [
      {
        ...emptyDay(),
        stops: [
          {
            placeId: 'p1',
            arrivalMin: 9 * 60 + 10,
            waitMin: 20,
            serviceStartMin: 9 * 60 + 30,
            departureMin: 10 * 60,
            travelMin: 10,
            travelMeters: 800,
            status: 'pending',
          },
        ],
        finishMin: 10 * 60,
        totalMeters: 800,
        totalTravelMin: 10,
      },
    ],
    unassigned: [],
    totalMeters: 800,
    totalTravelMin: 10,
    generatedAt: 1,
  };

  it('JSON 导出不包含地图 Key，且可重新导入', () => {
    const json = buildExportJSON(places, settings, plan);
    expect(json).not.toContain('amapKey');
    expect(json).not.toContain('baiduAk');
    const parsed = parseImportedJSON(json);
    expect(parsed.places).toHaveLength(1);
    expect(parsed.places[0].earliestMin).toBe(540);
    expect(parsed.settings).toEqual(settings);
    expect(parsed.plan?.days[0].stops).toHaveLength(1);
  });

  it('导入非法内容会抛出明确错误', () => {
    expect(() => parseImportedJSON('not json')).toThrow('JSON');
    expect(() => parseImportedJSON('{"places":[]}')).toThrow('有效地点');
  });

  it('生成 .ics 日历事件并带 15 分钟提醒', () => {
    const ics = buildICS(plan, places, settings);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('DTSTART:20261228T093000');
    expect(ics).toContain('DTEND:20261228T100000');
    expect(ics).toContain('SUMMARY:第 1 天 · 测试地点');
    expect(ics).toContain('TRIGGER:-PT15M');
    expect(ics).toContain('END:VCALENDAR');
  });
});
