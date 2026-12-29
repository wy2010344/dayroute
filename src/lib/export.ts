/** 方案导出/导入：JSON 备份与 .ics 日历提醒 */

import type { DayPlan, Place, PlanResult, PlanSettings, StopVisit } from '../types';
import { addDaysISO, dateAtMinutes, formatICSDate, formatClock, todayISO } from './time';
import { emptyDay } from './replan';

export interface ExportedData {
  app: 'dayroute';
  version: 1;
  exportedAt: string;
  name?: string;
  places: Place[];
  settings: PlanSettings;
  plan: PlanResult | null;
}

/** 导出时绝不包含地图 Key 等敏感配置 */
export function buildExportJSON(
  places: Place[],
  settings: PlanSettings,
  plan: PlanResult | null,
  name?: string,
): string {
  const data: ExportedData = {
    app: 'dayroute',
    version: 1,
    exportedAt: new Date().toISOString(),
    ...(name ? { name } : {}),
    places,
    settings,
    plan,
  };
  return JSON.stringify(data, null, 2);
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && isFinite(v);
}

function normalizePlace(raw: any): Place | null {
  if (!raw || typeof raw !== 'object') return null;
  const lng = Number(raw.lng);
  const lat = Number(raw.lat);
  if (!isNum(lng) || !isNum(lat)) return null;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  const earliest = raw.earliestMin == null ? null : Number(raw.earliestMin);
  const latest = raw.latestMin == null ? null : Number(raw.latestMin);
  return {
    id: String(raw.id ?? `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    name: String(raw.name ?? '未命名地点'),
    address: raw.address ? String(raw.address) : undefined,
    lng,
    lat,
    serviceMin: isNum(Number(raw.serviceMin)) && Number(raw.serviceMin) >= 0 ? Number(raw.serviceMin) : 30,
    earliestMin: earliest != null && isNum(earliest) ? earliest : null,
    latestMin: latest != null && isNum(latest) ? latest : null,
    required: raw.required !== false,
    enabled: raw.enabled !== false,
    note: raw.note ? String(raw.note) : undefined,
  };
}

function normalizeSettings(raw: any): PlanSettings {
  const s = raw && typeof raw === 'object' ? raw : {};
  const daysRaw = Number(s.days);
  const hotel =
    s.hotel && isNum(Number(s.hotel.lng)) && isNum(Number(s.hotel.lat))
      ? { name: String(s.hotel.name ?? '住宿点'), lng: Number(s.hotel.lng), lat: Number(s.hotel.lat) }
      : null;
  return {
    mode: s.mode === 'cycling' ? 'cycling' : 'walking',
    days: Math.min(14, Math.max(1, Math.round(isNum(daysRaw) ? daysRaw : 1))),
    startDate: /^\d{4}-\d{2}-\d{2}$/.test(String(s.startDate ?? '')) ? String(s.startDate) : todayISO(),
    dayStartMin: isNum(Number(s.dayStartMin)) ? Number(s.dayStartMin) : 8 * 60,
    dayEndMin: isNum(Number(s.dayEndMin)) ? Number(s.dayEndMin) : 21 * 60,
    hotel,
  };
}

function normalizeStop(raw: any): StopVisit | null {
  if (!raw || typeof raw !== 'object' || !raw.placeId) return null;
  const num = (v: unknown, d = 0) => (isNum(Number(v)) ? Number(v) : d);
  return {
    placeId: String(raw.placeId),
    arrivalMin: num(raw.arrivalMin),
    waitMin: num(raw.waitMin),
    serviceStartMin: num(raw.serviceStartMin),
    departureMin: num(raw.departureMin),
    travelMin: num(raw.travelMin),
    travelMeters: num(raw.travelMeters),
    legFrom:
      raw.legFrom === null
        ? null
        : raw.legFrom && isNum(Number(raw.legFrom.lng)) && isNum(Number(raw.legFrom.lat))
          ? { lng: Number(raw.legFrom.lng), lat: Number(raw.legFrom.lat) }
          : undefined,
    status: raw.status === 'done' || raw.status === 'skipped' ? raw.status : 'pending',
  };
}

function normalizeDay(raw: any): DayPlan {
  if (!raw || typeof raw !== 'object') return emptyDay();
  const stops = Array.isArray(raw.stops) ? raw.stops.map(normalizeStop).filter((s: StopVisit | null): s is StopVisit => !!s) : [];
  const num = (v: unknown, d = 0) => (isNum(Number(v)) ? Number(v) : d);
  return {
    stops,
    startAt: raw.startAt && isNum(Number(raw.startAt.lng)) && isNum(Number(raw.startAt.lat)) ? { lng: Number(raw.startAt.lng), lat: Number(raw.startAt.lat) } : null,
    endAt: raw.endAt && isNum(Number(raw.endAt.lng)) && isNum(Number(raw.endAt.lat)) ? { lng: Number(raw.endAt.lng), lat: Number(raw.endAt.lat) } : null,
    returnMin: num(raw.returnMin),
    returnMeters: num(raw.returnMeters),
    finishMin: num(raw.finishMin),
    totalMeters: num(raw.totalMeters),
    totalTravelMin: num(raw.totalTravelMin),
    totalWaitMin: num(raw.totalWaitMin),
  };
}

function normalizePlan(raw: any, settings: PlanSettings): PlanResult | null {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.days)) return null;
  const days = raw.days.map(normalizeDay);
  const unassigned = Array.isArray(raw.unassigned)
    ? raw.unassigned
        .filter((u: any) => u && u.placeId)
        .map((u: any) => ({
          placeId: String(u.placeId),
          reason: u.reason === 'time-window' || u.reason === 'capacity' ? u.reason : 'optional',
        }))
    : [];
  return {
    mode: raw.mode === 'cycling' ? 'cycling' : settings.mode,
    days,
    unassigned,
    totalMeters: days.reduce((s: number, d: DayPlan) => s + d.totalMeters, 0),
    totalTravelMin: days.reduce((s: number, d: DayPlan) => s + d.totalTravelMin, 0),
    generatedAt: isNum(Number(raw.generatedAt)) ? Number(raw.generatedAt) : Date.now(),
  };
}

export function parseImportedJSON(text: string): {
  name?: string;
  places: Place[];
  settings: PlanSettings;
  plan: PlanResult | null;
} {
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('文件不是有效的 JSON');
  }
  if (!raw || typeof raw !== 'object') throw new Error('文件内容格式不正确');
  const rawPlaces = Array.isArray(raw.places) ? raw.places : Array.isArray(raw) ? raw : null;
  if (!rawPlaces) throw new Error('文件里没有找到地点列表');
  const places = rawPlaces.map(normalizePlace).filter((p: Place | null): p is Place => !!p);
  if (!places.length) throw new Error('没有可导入的有效地点');
  const settings = normalizeSettings(raw.settings);
  const plan = normalizePlan(raw.plan, settings);
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : undefined;
  return { name, places, settings, plan };
}

function escapeICS(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** 把方案转成 iCalendar：每个待完成/已完成站点一个事件，提前 15 分钟提醒 */
export function buildICS(plan: PlanResult, places: Place[], settings: PlanSettings): string {
  const byId = new Map(places.map((p) => [p.id, p]));
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DayRoute//Route Planner//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:行迹 · 行程安排',
  ];
  const now = formatICSDate(new Date());
  plan.days.forEach((day, d) => {
    const date = addDaysISO(settings.startDate, d);
    day.stops.forEach((visit, idx) => {
      if (visit.status === 'skipped') return;
      const place = byId.get(visit.placeId);
      if (!place) return;
      const start = dateAtMinutes(date, visit.serviceStartMin);
      const end = dateAtMinutes(date, Math.max(visit.departureMin, visit.serviceStartMin + 1));
      const summary = `第 ${d + 1} 天 · ${place.name}`;
      const descParts = [
        `到达 ${formatClock(visit.arrivalMin)}，开始 ${formatClock(visit.serviceStartMin)}，离开 ${formatClock(visit.departureMin)}`,
        place.address ? `地址：${place.address}` : '',
        place.note ? `备注：${place.note}` : '',
      ].filter(Boolean);
      lines.push(
        'BEGIN:VEVENT',
        `UID:${escapeICS(place.id)}-${d}-${idx}-${date}@dayroute`,
        `DTSTAMP:${now}`,
        `DTSTART:${formatICSDate(start)}`,
        `DTEND:${formatICSDate(end)}`,
        `SUMMARY:${escapeICS(summary)}`,
        `LOCATION:${escapeICS([place.name, place.address].filter(Boolean).join(' '))}`,
        `DESCRIPTION:${escapeICS(descParts.join('\n'))}`,
        'BEGIN:VALARM',
        'TRIGGER:-PT15M',
        'ACTION:DISPLAY',
        `DESCRIPTION:${escapeICS(summary)}`,
        'END:VALARM',
        'END:VEVENT',
      );
    });
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
