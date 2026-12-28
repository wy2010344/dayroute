import { describe, expect, it } from 'vitest';
import {
  createTask,
  freshState,
  getActiveTask,
  migrateV1State,
  nextTaskName,
  normalizeAppState,
} from './tasks';
import { defaultSettings, samplePlaces } from './sample';

describe('多规划任务', () => {
  it('旧版单任务状态可迁移为一条规划任务，保留地点、设置、方案与地图配置', () => {
    const settings = { ...defaultSettings(), days: 3, mode: 'cycling' as const };
    const old = {
      version: 1,
      providerId: 'tencent',
      providerConfig: { amapKey: 'a', amapSecurityCode: 's', baiduAk: 'b', tencentKey: 't' },
      theme: 'light',
      places: samplePlaces(),
      settings,
      plan: {
        mode: 'cycling',
        days: [],
        unassigned: [],
        totalMeters: 0,
        totalTravelMin: 0,
        generatedAt: 123,
      },
    };
    const state = migrateV1State(old);
    expect(state).not.toBeNull();
    expect(state!.version).toBe(2);
    expect(state!.tasks).toHaveLength(1);
    expect(state!.tasks[0].places).toHaveLength(6);
    expect(state!.tasks[0].settings.days).toBe(3);
    expect(state!.tasks[0].settings.mode).toBe('cycling');
    expect(state!.tasks[0].plan?.generatedAt).toBe(123);
    expect(state!.providerId).toBe('tencent');
    expect(state!.providerConfig.tencentKey).toBe('t');
    expect(state!.theme).toBe('light');
    expect(state!.activeTaskId).toBe(state!.tasks[0].id);
  });

  it('规范化多任务状态：过滤无效任务、修正失效的当前任务、补齐缺失配置', () => {
    const normalized = normalizeAppState({
      version: 2,
      activeTaskId: 'missing',
      providerId: 'unknown',
      providerConfig: { baiduAk: 'bk' },
      theme: 'dark',
      tasks: [
        null,
        { id: 't1', name: '任务一', places: [{ lng: 120.1, lat: 30.2 }], settings: { days: 99 } },
        { id: 't1', name: '重复 id', places: [], settings: {} },
      ],
    });
    expect(normalized).not.toBeNull();
    expect(normalized!.tasks).toHaveLength(2);
    expect(normalized!.tasks[0].id).toBe('t1');
    expect(normalized!.tasks[1].id).not.toBe('t1');
    expect(normalized!.activeTaskId).toBe('t1');
    expect(normalized!.providerId).toBe('offline');
    expect(normalized!.providerConfig).toEqual({
      amapKey: '',
      amapSecurityCode: '',
      baiduAk: 'bk',
      tencentKey: '',
    });
    expect(normalized!.tasks[0].settings.days).toBe(14);
    expect(normalized!.tasks[0].settings.mode).toBe('walking');
    expect(normalized!.tasks[0].settings.dayStartMin).toBe(8 * 60 + 30);
  });

  it('非 v2 状态返回 null，避免覆盖损坏数据', () => {
    expect(normalizeAppState({ version: 1, places: [] })).toBeNull();
    expect(normalizeAppState({ version: 2, tasks: [] })).toBeNull();
    expect(migrateV1State({ version: 2 })).toBeNull();
  });

  it('新建任务默认空白，可选加载示例地点；任务名自动去重', () => {
    const blank = createTask('  我的周末  ');
    expect(blank.name).toBe('我的周末');
    expect(blank.places).toHaveLength(0);
    expect(blank.plan).toBeNull();
    expect(blank.settings.mode).toBe('walking');

    const withSample = createTask('示例', { withSample: true });
    expect(withSample.places).toHaveLength(6);

    const tasks = [createTask('新规划 1'), createTask('新规划 2')];
    expect(nextTaskName(tasks)).toBe('新规划 3');
    expect(nextTaskName([createTask('杭州')])).toBe('新规划 1');
  });

  it('初始状态自带一条示例任务；当前任务失效时回退到第一条', () => {
    const state = freshState();
    expect(state.tasks).toHaveLength(1);
    expect(state.tasks[0].places.length).toBeGreaterThan(0);
    expect(getActiveTask(state).id).toBe(state.activeTaskId);
    expect(getActiveTask({ ...state, activeTaskId: 'gone' }).id).toBe(state.tasks[0].id);
  });
});
