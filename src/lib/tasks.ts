/** 多规划任务：创建、命名、旧版单任务状态迁移与状态规范化 */

import type {
  AppState,
  PlanResult,
  PlanSettings,
  PlanTask,
  ProviderConfig,
  ProviderId,
} from '../types';
import { defaultSettings, samplePlaces } from './sample';

export const STATE_KEY_V2 = 'dayroute.state.v2';
export const STATE_KEY_V1 = 'dayroute.state.v1';

function asObject(v: unknown): any {
  return v && typeof v === 'object' ? v : {};
}

export function newTaskId(): string {
  return `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function defaultProviderConfig(): ProviderConfig {
  return { amapKey: '', amapSecurityCode: '', baiduAk: '', tencentKey: '' };
}

export function pickProviderId(v: unknown): ProviderId {
  return v === 'amap' || v === 'baidu' || v === 'tencent' ? v : 'offline';
}

function normalizeConfig(raw: unknown): ProviderConfig {
  const c = asObject(raw);
  return {
    amapKey: String(c.amapKey ?? ''),
    amapSecurityCode: String(c.amapSecurityCode ?? ''),
    baiduAk: String(c.baiduAk ?? ''),
    tencentKey: String(c.tencentKey ?? ''),
  };
}

export function createTask(
  name: string,
  opts: { withSample?: boolean; id?: string; now?: number } = {},
): PlanTask {
  const now = opts.now ?? Date.now();
  return {
    id: opts.id ?? newTaskId(),
    name: name.trim() || '未命名规划',
    createdAt: now,
    updatedAt: now,
    places: opts.withSample ? samplePlaces() : [],
    settings: defaultSettings(),
    plan: null,
  };
}

export function nextTaskName(tasks: PlanTask[]): string {
  const names = new Set(tasks.map((t) => t.name));
  let n = 1;
  while (names.has(`新规划 ${n}`)) n++;
  return `新规划 ${n}`;
}

function normalizeTask(raw: any, index: number, now: number): PlanTask | null {
  if (!raw || typeof raw !== 'object') return null;
  const places = Array.isArray(raw.places)
    ? raw.places
        .filter(
          (p: any) => p && typeof p === 'object' && isFinite(Number(p.lng)) && isFinite(Number(p.lat)),
        )
        .map((p: any) => ({ ...p, enabled: p.enabled !== false }))
    : [];
  const base = defaultSettings();
  const s = asObject(raw.settings);
  const hotel =
    s.hotel && isFinite(Number(s.hotel.lng)) && isFinite(Number(s.hotel.lat))
      ? { name: String(s.hotel.name ?? '住宿点'), lng: Number(s.hotel.lng), lat: Number(s.hotel.lat) }
      : null;
  const daysNum = Number(s.days);
  const settings: PlanSettings = {
    mode: s.mode === 'cycling' ? 'cycling' : 'walking',
    days: Math.min(14, Math.max(1, Math.round(isFinite(daysNum) && s.days != null ? daysNum : base.days))),
    startDate: /^\d{4}-\d{2}-\d{2}$/.test(String(s.startDate ?? '')) ? String(s.startDate) : base.startDate,
    dayStartMin:
      s.dayStartMin != null && isFinite(Number(s.dayStartMin)) ? Number(s.dayStartMin) : base.dayStartMin,
    dayEndMin:
      s.dayEndMin != null && isFinite(Number(s.dayEndMin)) ? Number(s.dayEndMin) : base.dayEndMin,
    hotel,
  };
  const plan: PlanResult | null =
    raw.plan && typeof raw.plan === 'object' && Array.isArray(raw.plan.days) ? raw.plan : null;
  return {
    id: String(raw.id ?? newTaskId()),
    name: String(raw.name ?? `规划 ${index + 1}`).trim() || `规划 ${index + 1}`,
    createdAt: isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : now,
    updatedAt: isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : now,
    places,
    settings,
    plan,
  };
}

export function normalizeAppState(raw: any): AppState | null {
  if (!raw || typeof raw !== 'object' || raw.version !== 2 || !Array.isArray(raw.tasks)) return null;
  const now = Date.now();
  const tasks: PlanTask[] = [];
  const seen = new Set<string>();
  raw.tasks.forEach((t: any, i: number) => {
    const task = normalizeTask(t, i, now);
    if (!task) return;
    if (seen.has(task.id)) task.id = newTaskId();
    seen.add(task.id);
    tasks.push(task);
  });
  if (!tasks.length) return null;
  const active = tasks.find((t) => t.id === raw.activeTaskId);
  return {
    version: 2,
    tasks,
    activeTaskId: active ? active.id : tasks[0].id,
    providerId: pickProviderId(raw.providerId),
    providerConfig: normalizeConfig(raw.providerConfig),
    theme: raw.theme === 'light' ? 'light' : 'dark',
  };
}

export function migrateV1State(raw: any): AppState | null {
  if (!raw || typeof raw !== 'object' || raw.version !== 1 || !Array.isArray(raw.places) || !raw.settings) {
    return null;
  }
  const task = normalizeTask(
    {
      id: 'task-migrated',
      name: '我的规划',
      places: raw.places,
      settings: raw.settings,
      plan: raw.plan,
    },
    0,
    Date.now(),
  );
  if (!task) return null;
  return {
    version: 2,
    tasks: [task],
    activeTaskId: task.id,
    providerId: pickProviderId(raw.providerId),
    providerConfig: normalizeConfig(raw.providerConfig),
    theme: raw.theme === 'light' ? 'light' : 'dark',
  };
}

export function freshState(): AppState {
  const task = createTask('杭州两日步行（示例）', { withSample: true, id: 'task-default' });
  return {
    version: 2,
    tasks: [task],
    activeTaskId: task.id,
    providerId: 'offline',
    providerConfig: defaultProviderConfig(),
    theme: 'light',
  };
}

export function getActiveTask(state: AppState): PlanTask {
  return state.tasks.find((t) => t.id === state.activeTaskId) ?? state.tasks[0];
}
