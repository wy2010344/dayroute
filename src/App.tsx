import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type {
  AppState,
  LatLng,
  Place,
  PlanResult,
  PlanSettings,
  PlanTask,
  ProviderConfig,
  ProviderId,
  Theme,
} from './types';
import { legCache, loadJSON, saveJSON } from './lib/cache';
import { defaultSettings, samplePlaces } from './lib/sample';
import { createGeoService, type GeoService } from './lib/providers';
import { buildTravelMatrix } from './lib/matrix';
import { solveRoutes, type DaySpec } from './lib/solver';
import { emptyDay, mergeReplan, prepareReplan } from './lib/replan';
import { buildExportJSON, buildICS, downloadText, parseImportedJSON } from './lib/export';
import { locateCurrentPosition } from './lib/locate';
import {
  createTask,
  freshState,
  getActiveTask,
  migrateV1State,
  newTaskId,
  normalizeAppState,
  STATE_KEY_V1,
  STATE_KEY_V2,
} from './lib/tasks';
import { todayISO } from './lib/time';
import { isPlaceEnabled, visiblePlaces } from './lib/places';
import MapView from './components/MapView';
import PlacePanel from './components/PlacePanel';
import PlanPanel from './components/PlanPanel';
import SettingsModal from './components/SettingsModal';
import ReplanModal from './components/ReplanModal';
import TaskListPanel from './components/TaskListPanel';
import Modal from './components/Modal';
import {
  BikeIcon,
  CloseIcon,
  ChevronDownIcon,
  InstallIcon,
  ListIcon,
  MapPinIcon,
  MoonIcon,
  PlusIcon,
  RouteIcon,
  SearchIcon,
  SettingsIcon,
  SunIcon,
  WalkIcon,
} from './components/Icons';

const PROVIDER_LABEL: Record<ProviderId, string> = {
  offline: '离线估算',
  amap: '高德地图',
  baidu: '百度地图',
  tencent: '腾讯地图',
};

interface Loaded {
  state: AppState;
  stored: boolean;
}

function loadInitialState(): Loaded {
  const v2 = normalizeAppState(loadJSON<any>(STATE_KEY_V2, null));
  if (v2) return { stored: true, state: v2 };

  const migrated = migrateV1State(loadJSON<any>(STATE_KEY_V1, null));
  if (migrated) {
    saveJSON(STATE_KEY_V2, migrated);
    try {
      localStorage.removeItem(STATE_KEY_V1);
    } catch {
      /* ignore */
    }
    return { stored: true, state: migrated };
  }
  return { stored: false, state: freshState() };
}

type Notice = { kind: 'info' | 'error'; text: string };

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};

export default function App() {
  const loadedRef = useRef<Loaded | null>(null);
  if (!loadedRef.current) loadedRef.current = loadInitialState();
  const [state, setState] = useState<AppState>(loadedRef.current.state);

  const stateRef = useRef(state);
  stateRef.current = state;
  const task = getActiveTask(state);

  const [tab, setTab] = useState<'places' | 'plan'>(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    return t === 'plan' ? 'plan' : 'places';
  });
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [pickMode, setPickMode] = useState(false);
  const [pickedPoint, setPickedPoint] = useState<{ lng: number; lat: number; token: number } | null>(null);
  const [draftPoint, setDraftPoint] = useState<{ lng: number; lat: number; label?: string } | null>(null);
  const [modal, setModal] = useState<'settings' | 'replan' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState<{ label: string; done: number; total: number } | null>(null);
  const [fitToken, setFitToken] = useState(0);
  const [myLocation, setMyLocation] = useState<LatLng | null>(null);
  const [locating, setLocating] = useState(false);
  const [locateToken, setLocateToken] = useState(0);
  const [panelOpen, setPanelOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.innerWidth >= 900;
  });
  const [taskListOpen, setTaskListOpen] = useState(false);
  const [taskRailOpen, setTaskRailOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('dayroute.ui.taskRail') !== '0';
    } catch {
      return true;
    }
  });
  const [sheetFull, setSheetFull] = useState(false);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const sheetDrag = useRef<{ pointerId: number; startY: number; dy: number; moved: boolean } | null>(null);
  const sheetDragMoved = useRef(false);
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);

  // 持久化（防抖）
  useEffect(() => {
    const t = window.setTimeout(() => saveJSON(STATE_KEY_V2, state), 150);
    return () => window.clearTimeout(t);
  }, [state]);

  // 同步浏览器状态栏颜色
  useEffect(() => {
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', state.theme === 'dark' ? '#0b0b0f' : '#f5f5f7');
  }, [state.theme]);

  // 记住桌面任务列表展开状态
  useEffect(() => {
    try {
      localStorage.setItem('dayroute.ui.taskRail', taskRailOpen ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [taskRailOpen]);

  // 同步桌面浮动面板宽度，供地图悬浮按钮定位
  useEffect(() => {
    const shell = shellRef.current;
    const ws = workspaceRef.current;
    if (!shell || !ws) return;
    const apply = () => ws.style.setProperty('--shell-w', `${Math.round(shell.getBoundingClientRect().width)}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(shell);
    return () => ro.disconnect();
  }, []);

  // 主题色
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', state.theme === 'dark' ? '#08110f' : '#eef2f0');
  }, [state.theme]);

  // PWA 安装提示
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as InstallPromptEvent);
    };
    const onInstalled = () => setInstallEvent(null);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    navigator.storage?.persist?.().catch(() => {
      /* 忽略：浏览器可能拒绝持久化 */
    });
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  // 提示自动消失
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), notice.kind === 'error' ? 8000 : 4500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const geo = useMemo<GeoService>(() => {
    try {
      return createGeoService(state.providerId, state.providerConfig);
    } catch {
      return createGeoService('offline', state.providerConfig);
    }
  }, [state.providerId, state.providerConfig]);

  const updateActiveTask = useCallback((updater: (t: PlanTask) => PlanTask) => {
    setState((s) => ({
      ...s,
      tasks: s.tasks.map((t) =>
        t.id === s.activeTaskId ? { ...updater(t), updatedAt: Date.now() } : t,
      ),
    }));
  }, []);

  const notifyPlanCleared = useCallback(() => {
    const active = getActiveTask(stateRef.current);
    if (active.plan) {
      setNotice({ kind: 'info', text: '行程内容已变化，请重新规划' });
    }
  }, []);

  const resetViewState = useCallback(() => {
    setSelectedPlaceId(null);
    setPickMode(false);
    setPickedPoint(null);
    setFitToken((n) => n + 1);
  }, []);

  const locate = useCallback(async (silent = false): Promise<LatLng | null> => {
    setLocating(true);
    try {
      const point = await locateCurrentPosition();
      setMyLocation(point);
      setLocateToken((n) => n + 1);
      if (!silent) setNotice({ kind: 'info', text: '已定位到当前位置' });
      return point;
    } catch (err) {
      setNotice({ kind: 'error', text: `定位失败：${(err as Error).message}` });
      return null;
    } finally {
      setLocating(false);
    }
  }, []);

  const handleSettingsChange = useCallback(
    (patch: Partial<PlanSettings>) => {
      notifyPlanCleared();
      updateActiveTask((t) => ({ ...t, settings: { ...t.settings, ...patch }, plan: null }));
    },
    [notifyPlanCleared, updateActiveTask],
  );

  const handleAddPlace = useCallback(
    (place: Place) => {
      notifyPlanCleared();
      updateActiveTask((t) => ({ ...t, places: [...t.places, place], plan: null }));
      setSelectedPlaceId(place.id);
      setPickMode(false);
      setFitToken((n) => n + 1);
    },
    [notifyPlanCleared, updateActiveTask],
  );

  const handleUpdatePlace = useCallback(
    (place: Place) => {
      notifyPlanCleared();
      updateActiveTask((t) => ({
        ...t,
        places: t.places.map((p) => (p.id === place.id ? place : p)),
        plan: null,
      }));
      setSelectedPlaceId(place.id);
      setPickMode(false);
      setFitToken((n) => n + 1);
    },
    [notifyPlanCleared, updateActiveTask],
  );

  const handleDeletePlace = useCallback(
    (id: string) => {
      notifyPlanCleared();
      updateActiveTask((t) => ({ ...t, places: t.places.filter((p) => p.id !== id), plan: null }));
      setSelectedPlaceId((cur) => (cur === id ? null : cur));
      setFitToken((n) => n + 1);
    },
    [notifyPlanCleared, updateActiveTask],
  );

  const handleTogglePlace = useCallback(
    (id: string) => {
      const active = getActiveTask(stateRef.current);
      const target = active.places.find((p) => p.id === id);
      if (!target) return;
      const willEnable = !isPlaceEnabled(target);
      notifyPlanCleared();
      updateActiveTask((t) => ({
        ...t,
        places: t.places.map((p) => (p.id === id ? { ...p, enabled: willEnable } : p)),
        plan: null,
      }));
      if (!willEnable) setSelectedPlaceId((cur) => (cur === id ? null : cur));
      setFitToken((n) => n + 1);
      setNotice({
        kind: 'info',
        text: willEnable
          ? `已显示「${target.name}」，参与规划`
          : `已隐藏「${target.name}」，不参与规划与地图显示`,
      });
    },
    [notifyPlanCleared, updateActiveTask],
  );

  const handleShowAllPlaces = useCallback(() => {
    const active = getActiveTask(stateRef.current);
    if (!active.places.some((p) => !isPlaceEnabled(p))) return;
    notifyPlanCleared();
    updateActiveTask((t) => ({
      ...t,
      places: t.places.map((p) => ({ ...p, enabled: true })),
      plan: null,
    }));
    setFitToken((n) => n + 1);
    setNotice({ kind: 'info', text: '已显示全部地点' });
  }, [notifyPlanCleared, updateActiveTask]);

  const handleLoadSample = useCallback(() => {
    updateActiveTask((t) => ({
      ...t,
      places: samplePlaces(),
      settings: { ...defaultSettings(), startDate: t.settings.startDate || todayISO() },
      plan: null,
    }));
    setSelectedPlaceId(null);
    setFitToken((n) => n + 1);
    setNotice({ kind: 'info', text: '已加载示例行程（杭州两日步行），点击「开始规划」试试' });
  }, [updateActiveTask]);

  const handlePickPoint = useCallback((p: LatLng) => {
    if (!pickMode) return;
    setPickedPoint({ lng: p.lng, lat: p.lat, token: Date.now() });
    setDraftPoint({ lng: p.lng, lat: p.lat, label: '新地点' });
    setPickMode(false);
    // 移动端选点后自动把抽屉拉回半屏，展示已回填的表单
    if (window.innerWidth < 900) {
      setSheetFull(false);
      setPanelOpen(true);
    }
  }, [pickMode]);

  const cancelPick = useCallback(() => {
    setPickMode(false);
    if (window.innerWidth < 900) {
      setSheetFull(false);
      setPanelOpen(true);
    }
  }, []);

  useEffect(() => {
    if (!pickMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelPick();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pickMode, cancelPick]);

  const runPlan = useCallback(async () => {
    if (busyRef.current) return;
    const s = stateRef.current;
    const t = getActiveTask(s);
    const activePlaces = visiblePlaces(t.places);
    if (!t.places.length) {
      setNotice({ kind: 'error', text: '请先添加至少一个地点' });
      return;
    }
    if (!activePlaces.length) {
      setNotice({ kind: 'error', text: '所有地点都已被隐藏，请至少显示一个地点后再规划' });
      return;
    }
    if (t.settings.dayEndMin <= t.settings.dayStartMin) {
      setNotice({ kind: 'error', text: '每天结束时间必须晚于开始时间' });
      return;
    }
    busyRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy({ label: '正在计算路线', done: 0, total: 0 });
    try {
      const service = createGeoService(s.providerId, s.providerConfig);
      const hotel = t.settings.hotel;
      const points: LatLng[] = activePlaces.map((p) => ({ lng: p.lng, lat: p.lat }));
      if (hotel) points.push({ lng: hotel.lng, lat: hotel.lat });

      const { travel, failed } = await buildTravelMatrix({
        providerId: s.providerId,
        service,
        points,
        mode: t.settings.mode,
        signal: controller.signal,
        onProgress: (done, total) => setBusy({ label: '正在计算路线', done, total }),
      });

      setBusy({ label: '正在优化顺序与时间窗', done: 0, total: 0 });
      await new Promise((r) => window.setTimeout(r, 20));

      const daySpecs: DaySpec[] = Array.from({ length: t.settings.days }, () => ({
        startMin: t.settings.dayStartMin,
        endMin: t.settings.dayEndMin,
        start: hotel ? { lng: hotel.lng, lat: hotel.lat } : null,
        end: hotel ? { lng: hotel.lng, lat: hotel.lat } : null,
      }));
      const out = solveRoutes({
        places: activePlaces,
        days: daySpecs,
        mode: t.settings.mode,
        travel,
      });
      const plan: PlanResult = {
        mode: t.settings.mode,
        days: out.days,
        unassigned: out.unassigned,
        totalMeters: out.totalMeters,
        totalTravelMin: out.totalTravelMin,
        generatedAt: Date.now(),
      };
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.map((x) => (x.id === t.id ? { ...x, plan, updatedAt: Date.now() } : x)),
      }));
      setTab('plan');
      setFitToken((n) => n + 1);
      if (window.innerWidth < 900) {
        setPanelOpen(false);
        setSheetFull(false);
      }
      if (failed > 0) {
        setNotice({ kind: 'info', text: `有 ${failed} 段路线请求失败，已用离线估算替代` });
      } else if (out.unassigned.length > 0) {
        setNotice({ kind: 'info', text: `方案已生成，但有 ${out.unassigned.length} 个地点未能安排` });
      }
    } catch (err) {
      const e = err as Error;
      if (e.name === 'AbortError') setNotice({ kind: 'info', text: '已取消规划' });
      else setNotice({ kind: 'error', text: `规划失败：${e.message}` });
    } finally {
      busyRef.current = false;
      abortRef.current = null;
      setBusy(null);
    }
  }, []);

  const runReplan = useCallback(
    async (opts: {
      fromDay: number;
      nowMin: number;
      location: LatLng | null | undefined;
      startAtNow: boolean;
    }) => {
      if (busyRef.current) return;
      const s = stateRef.current;
      const t = getActiveTask(s);
      if (!t.plan) return;
      setModal(null);
      busyRef.current = true;
      const controller = new AbortController();
      abortRef.current = controller;
      setBusy({ label: '正在重排剩余行程', done: 0, total: 0 });
      try {
        const prep = prepareReplan(t.plan, t.places, t.settings, opts);
        let out;
        let failed = 0;
        if (!prep.remainingPlaces.length) {
          out = {
            days: prep.daySpecs.map(() => emptyDay()),
            unassigned: [],
            totalMeters: 0,
            totalTravelMin: 0,
          };
        } else {
          const service = createGeoService(s.providerId, s.providerConfig);
          const points: LatLng[] = prep.remainingPlaces.map((p) => ({ lng: p.lng, lat: p.lat }));
          for (const spec of prep.daySpecs) {
            if (spec.start) points.push(spec.start);
            if (spec.end) points.push(spec.end);
          }
          const matrix = await buildTravelMatrix({
            providerId: s.providerId,
            service,
            points,
            mode: t.settings.mode,
            signal: controller.signal,
            onProgress: (done, total) => setBusy({ label: '正在重排剩余行程', done, total }),
          });
          failed = matrix.failed;
          setBusy({ label: '正在优化剩余顺序', done: 0, total: 0 });
          await new Promise((r) => window.setTimeout(r, 20));
          out = solveRoutes({
            places: prep.remainingPlaces,
            days: prep.daySpecs,
            mode: t.settings.mode,
            travel: matrix.travel,
          });
        }
        const plan = mergeReplan(prep, out, t.settings);
        setState((prev) => ({
          ...prev,
          tasks: prev.tasks.map((x) => (x.id === t.id ? { ...x, plan, updatedAt: Date.now() } : x)),
        }));
        setTab('plan');
        setFitToken((n) => n + 1);
        if (window.innerWidth < 900) {
          setPanelOpen(false);
          setSheetFull(false);
        }
        if (failed > 0) {
          setNotice({ kind: 'info', text: `有 ${failed} 段路线请求失败，已用离线估算替代` });
        } else if (out.unassigned.length > 0) {
          setNotice({ kind: 'info', text: `重排完成，仍有 ${out.unassigned.length} 个地点未能安排` });
        } else {
          setNotice({ kind: 'info', text: '已按当前时间与位置重排剩余行程' });
        }
      } catch (err) {
        const e = err as Error;
        if (e.name === 'AbortError') setNotice({ kind: 'info', text: '已取消重排' });
        else setNotice({ kind: 'error', text: `重排失败：${e.message}` });
      } finally {
        busyRef.current = false;
        abortRef.current = null;
        setBusy(null);
      }
    },
    [],
  );

  const handleToggleStatus = useCallback(
    (dayIndex: number, stopIndex: number, status: 'pending' | 'done' | 'skipped') => {
      updateActiveTask((t) => {
        if (!t.plan) return t;
        const days = t.plan.days.map((day, d) =>
          d === dayIndex
            ? {
                ...day,
                stops: day.stops.map((st, i) => (i === stopIndex ? { ...st, status } : st)),
              }
            : day,
        );
        return { ...t, plan: { ...t.plan, days } };
      });
    },
    [updateActiveTask],
  );

  const handleSaveSettings = useCallback(
    (pid: ProviderId, config: ProviderConfig) => {
      const prev = stateRef.current;
      const changed =
        pid !== prev.providerId ||
        config.amapKey !== prev.providerConfig.amapKey ||
        config.amapSecurityCode !== prev.providerConfig.amapSecurityCode ||
        config.baiduAk !== prev.providerConfig.baiduAk ||
        config.tencentKey !== prev.providerConfig.tencentKey;
      const next: AppState = { ...prev, providerId: pid, providerConfig: config };
      setState(next);
      saveJSON(STATE_KEY_V2, next);
      setModal(null);
      if (changed) {
        setNotice({ kind: 'info', text: '设置已保存，正在重新加载地图…' });
        window.setTimeout(() => window.location.reload(), 500);
      } else {
        setNotice({ kind: 'info', text: '设置已保存' });
      }
    },
    [],
  );

  const handleFallbackOffline = useCallback(() => {
    const prev = stateRef.current;
    const next: AppState = { ...prev, providerId: 'offline' };
    setState(next);
    saveJSON(STATE_KEY_V2, next);
    setNotice({ kind: 'info', text: '已切换到离线估算模式' });
  }, []);

  const handleClearCache = useCallback(() => {
    legCache.clear();
    setNotice({ kind: 'info', text: '路线缓存已清除，下次规划会重新请求路线' });
  }, []);

  const handleExportJSON = useCallback(() => {
    const t = getActiveTask(stateRef.current);
    downloadText(
      `dayroute-${t.settings.startDate}.json`,
      buildExportJSON(t.places, t.settings, t.plan, t.name),
      'application/json;charset=utf-8',
    );
    setNotice({ kind: 'info', text: '已导出当前任务的方案 JSON（不含地图 Key）' });
  }, []);

  const handleExportICS = useCallback(() => {
    const t = getActiveTask(stateRef.current);
    if (!t.plan) return;
    downloadText(
      `dayroute-${t.settings.startDate}.ics`,
      buildICS(t.plan, t.places, t.settings),
      'text/calendar;charset=utf-8',
    );
    setNotice({ kind: 'info', text: '已导出 .ics 日历文件，可导入系统日历获得出发提醒' });
  }, []);

  const handleImportJSON = useCallback(
    (file: File) => {
      file
        .text()
        .then((text) => {
          const data = parseImportedJSON(text);
          const name = data.name?.trim() || '导入的规划';
          const now = Date.now();
          const imported: PlanTask = {
            id: newTaskId(),
            name,
            createdAt: now,
            updatedAt: now,
            places: data.places,
            settings: data.settings,
            plan: data.plan,
          };
          setState((s) => ({ ...s, tasks: [...s.tasks, imported], activeTaskId: imported.id }));
          resetViewState();
          setTab(data.plan ? 'plan' : 'places');
          setNotice({
            kind: 'info',
            text: `已导入为新规划任务「${name}」，共 ${data.places.length} 个地点`,
          });
        })
        .catch((err) => {
          setNotice({ kind: 'error', text: `导入失败：${(err as Error).message}` });
        });
    },
    [resetViewState],
  );

  const handleClearPlan = useCallback(() => {
    if (!window.confirm('确定清空当前方案吗？地点列表会保留。')) return;
    updateActiveTask((t) => ({ ...t, plan: null }));
    setNotice({ kind: 'info', text: '已清空方案' });
  }, [updateActiveTask]);

  const handleSwitchTask = useCallback(
    (id: string) => {
      const current = stateRef.current;
      if (id === current.activeTaskId) return;
      const target = current.tasks.find((t) => t.id === id);
      if (!target) return;
      setState((s) => ({ ...s, activeTaskId: id }));
      resetViewState();
      setTab(target.plan ? 'plan' : 'places');
    },
    [resetViewState],
  );

  const handleCreateTask = useCallback(
    (name: string, withSample: boolean) => {
      const created = createTask(name, { withSample });
      setState((s) => ({ ...s, tasks: [...s.tasks, created], activeTaskId: created.id }));
      resetViewState();
      setTab('places');
      setNotice({ kind: 'info', text: `已新建规划任务「${created.name}」` });
    },
    [resetViewState],
  );

  const handleRenameTask = useCallback((id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setState((s) => ({
      ...s,
      tasks: s.tasks.map((t) => (t.id === id ? { ...t, name: trimmed, updatedAt: Date.now() } : t)),
    }));
    setNotice({ kind: 'info', text: `已重命名为「${trimmed}」` });
  }, []);

  const handleDeleteTask = useCallback(
    (id: string) => {
      const s = stateRef.current;
      if (s.tasks.length <= 1) return;
      const idx = s.tasks.findIndex((t) => t.id === id);
      if (idx < 0) return;
      const removed = s.tasks[idx];
      const remaining = s.tasks.filter((t) => t.id !== id);
      const nextActive =
        s.activeTaskId === id ? remaining[Math.min(idx, remaining.length - 1)] : null;
      setState((prev) => ({
        ...prev,
        tasks: prev.tasks.filter((t) => t.id !== id),
        activeTaskId: nextActive ? nextActive.id : prev.activeTaskId,
      }));
      if (nextActive) {
        resetViewState();
        setTab(nextActive.plan ? 'plan' : 'places');
      }
      setNotice({ kind: 'info', text: `已删除规划任务「${removed.name}」` });
    },
    [resetViewState],
  );

  // 移动端底部抽屉：上拉全屏 / 下拉半屏 / 再下拉收起
  const onSheetPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    sheetDrag.current = { pointerId: e.pointerId, startY: e.clientY, dy: 0, moved: false };
    sheetDragMoved.current = false;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    sidebarRef.current?.classList.add('is-dragging');
  }, []);

  const onSheetPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const d = sheetDrag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dy = e.clientY - d.startY;
    d.dy = dy;
    if (Math.abs(dy) > 6) {
      d.moved = true;
      sheetDragMoved.current = true;
    }
    const el = sidebarRef.current;
    if (el) {
      const clamped = dy < 0 ? Math.max(dy, -36) : dy;
      el.style.transform = `translateY(${clamped}px)`;
    }
  }, []);

  const onSheetPointerEnd = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const d = sheetDrag.current;
      if (!d || d.pointerId !== e.pointerId) return;
      sheetDrag.current = null;
      const el = sidebarRef.current;
      if (el) {
        el.style.transform = '';
        el.classList.remove('is-dragging');
      }
      if (!d.moved) return;
      const dy = d.dy;
      if (dy <= -36) {
        setSheetFull(true);
      } else if (dy >= 90) {
        setPanelOpen(false);
        setSheetFull(false);
      } else if (dy >= 36) {
        if (sheetFull) setSheetFull(false);
        else {
          setPanelOpen(false);
          setSheetFull(false);
        }
      }
    },
    [sheetFull],
  );

  const cancelBusy = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const toggleTheme = useCallback(() => {
    setState((s) => ({ ...s, theme: (s.theme === 'dark' ? 'light' : 'dark') as Theme }));
  }, []);

  const installApp = useCallback(async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    try {
      await installEvent.userChoice;
    } catch {
      /* ignore */
    }
    setInstallEvent(null);
  }, [installEvent]);

  const modeLabel = task.settings.mode === 'cycling' ? '骑行' : '步行';

  return (
    <div className={`app theme-${state.theme}`}>
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <RouteIcon size={20} />
          </div>
          <div className="brand-text">
            <h1>
              行迹 <span>DayRoute</span>
            </h1>
            <p>运动路线 · 时间窗 · 超时重排</p>
          </div>
        </div>
        <div className="topbar-actions">
          <button
            className="provider-chip"
            onClick={() => setModal('settings')}
            title="切换地图数据源"
          >
            <span className={`provider-dot is-${state.providerId}`} />
            {PROVIDER_LABEL[state.providerId]}
          </button>
          {installEvent && (
            <button className="icon-btn" onClick={() => void installApp()} title="安装到桌面" aria-label="安装应用">
              <InstallIcon size={18} />
            </button>
          )}
          <button
            className="icon-btn"
            onClick={toggleTheme}
            title={state.theme === 'dark' ? '切换到浅色' : '切换到深色'}
            aria-label="切换主题"
          >
            {state.theme === 'dark' ? <SunIcon size={18} /> : <MoonIcon size={18} />}
          </button>
          <button className="icon-btn" onClick={() => setModal('settings')} title="设置" aria-label="设置">
            <SettingsIcon size={18} />
          </button>
        </div>
      </header>

      <div className="workspace" ref={workspaceRef}>
        <div className="desk-shell" ref={shellRef}>
        <aside className={`task-rail${taskRailOpen ? '' : ' is-closed'}`} aria-label="规划任务列表">
          {taskRailOpen ? (
            <TaskListPanel
              tasks={state.tasks}
              activeTaskId={state.activeTaskId}
              busy={!!busy}
              onSwitch={handleSwitchTask}
              onCreate={handleCreateTask}
              onRename={handleRenameTask}
              onDelete={handleDeleteTask}
              onCollapse={() => setTaskRailOpen(false)}
            />
          ) : (
            <div className="task-rail-mini">
              <button
                type="button"
                className="icon-btn rail-expand"
                onClick={() => setTaskRailOpen(true)}
                title="展开任务列表"
                aria-label="展开任务列表"
              >
                <ListIcon size={17} />
              </button>
            </div>
          )}
        </aside>

        <aside
          ref={sidebarRef}
          className={`sidebar${panelOpen ? '' : ' is-closed'}${panelOpen && sheetFull ? ' is-full' : ''}`}
          aria-hidden={!panelOpen}
        >
          <div
            className="sheet-grabber"
            role="button"
            tabIndex={0}
            aria-label={sheetFull ? '下拉收起到半屏' : '上拉展开到全屏'}
            title={sheetFull ? '下拉收起到半屏' : '上拉展开到全屏'}
            onPointerDown={onSheetPointerDown}
            onPointerMove={onSheetPointerMove}
            onPointerUp={onSheetPointerEnd}
            onPointerCancel={onSheetPointerEnd}
            onClick={() => {
              if (!sheetDragMoved.current) setSheetFull((f) => !f);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setSheetFull((f) => !f);
              }
            }}
          >
            <span />
          </div>
          <div className="mobile-task-bar">
            <button
              type="button"
              className="mobile-task-current"
              onClick={() => setTaskListOpen(true)}
              title="切换、搜索或管理规划任务"
            >
              <RouteIcon size={15} />
              <span>{task.name}</span>
              <ChevronDownIcon size={15} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setTaskListOpen(true)}
              title="搜索或管理规划任务"
              aria-label="搜索或管理规划任务"
            >
              <SearchIcon size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setTaskListOpen(true)}
              title="新建规划任务"
              aria-label="新建规划任务"
            >
              <PlusIcon size={16} />
            </button>
          </div>
          <div className="tabs" role="tablist">
            <button
              role="tab"
              aria-selected={tab === 'places'}
              className={`tab${tab === 'places' ? ' is-active' : ''}`}
              onClick={() => setTab('places')}
            >
              <MapPinIcon size={15} />
              地点与设置
              <span className="tab-count">{task.places.length}</span>
            </button>
            <button
              role="tab"
              aria-selected={tab === 'plan'}
              className={`tab${tab === 'plan' ? ' is-active' : ''}`}
              onClick={() => setTab('plan')}
            >
              <RouteIcon size={15} />
              行程方案
              {task.plan && (
                <span className="tab-count">
                  {task.plan.days.reduce((n, d) => n + d.stops.length, 0)}
                </span>
              )}
            </button>
            <button
              type="button"
              className="icon-btn tab-collapse"
              onClick={() => {
                setPanelOpen(false);
                setSheetFull(false);
              }}
              title="收起面板，只看地图"
              aria-label="收起面板，只看地图"
            >
              <ChevronDownIcon size={16} />
            </button>
          </div>

          <div className="mode-ribbon">
            {task.settings.mode === 'cycling' ? <BikeIcon size={14} /> : <WalkIcon size={14} />}
            <span>
              {modeLabel} · {task.settings.days} 天
            </span>
            {task.plan && <span className="ribbon-sep">·</span>}
            {task.plan && (
              <span>
                {task.plan.days.reduce((n, d) => n + d.stops.length, 0)} 个站点已安排
              </span>
            )}
          </div>

          {tab === 'places' ? (
            <PlacePanel
              places={task.places}
              settings={task.settings}
              providerId={geo.providerId}
              geo={geo}
              busy={!!busy}
              pickMode={pickMode}
              pickedPoint={pickedPoint}
              selectedPlaceId={selectedPlaceId}
              hasPlan={!!task.plan}
              onSettingsChange={handleSettingsChange}
              onAddPlace={handleAddPlace}
              onUpdatePlace={handleUpdatePlace}
              onDeletePlace={handleDeletePlace}
              onTogglePlace={handleTogglePlace}
              onShowAllPlaces={handleShowAllPlaces}
              onSelectPlace={setSelectedPlaceId}
              onPickModeChange={(on) => {
                setPickMode(on);
                if (on) {
                  setTab('places');
                  // 移动端开始选点时先收起抽屉，让地图完整露出
                  if (window.innerWidth < 900) {
                    setSheetFull(false);
                    setPanelOpen(false);
                  }
                }
              }}
              onDraftPointChange={setDraftPoint}
              onPickConsumed={() => setPickedPoint(null)}
              onLocate={() => locate(true)}
              onPlan={() => void runPlan()}
              onLoadSample={handleLoadSample}
            />
          ) : (
            <PlanPanel
              plan={task.plan}
              places={task.places}
              settings={task.settings}
              busy={!!busy}
              onOpenReplan={() => setModal('replan')}
              onToggleStatus={handleToggleStatus}
              onExportJSON={handleExportJSON}
              onExportICS={handleExportICS}
              onImportJSON={handleImportJSON}
              onClearPlan={handleClearPlan}
              onGoPlaces={() => setTab('places')}
              onSelectPlace={(id) => setSelectedPlaceId(id)}
            />
          )}
        </aside>
        </div>

        <main className="map-pane">
          {!panelOpen && (
            <button
              type="button"
              className="panel-reopen"
              onClick={() => {
                setSheetFull(false);
                setPanelOpen(true);
              }}
              title="打开行程面板"
              aria-label="打开行程面板"
            >
              <RouteIcon size={16} />
              <span>{task.name}</span>
              <ChevronDownIcon size={14} />
            </button>
          )}
          <MapView
            providerId={state.providerId}
            config={state.providerConfig}
            theme={state.theme}
            places={visiblePlaces(task.places)}
            plan={task.plan}
            selectedPlaceId={selectedPlaceId}
            pickMode={pickMode}
            hotel={task.settings.hotel}
            mode={task.settings.mode}
            myLocation={myLocation}
            locateToken={locateToken}
            locating={locating}
            fitToken={fitToken}
            draftPoint={draftPoint}
            onSelectPlace={setSelectedPlaceId}
            onPickPoint={handlePickPoint}
            onCancelPick={cancelPick}
            onLocate={() => void locate()}
            onFallback={handleFallbackOffline}
            onOpenSettings={() => setModal('settings')}
          />
        </main>
      </div>

      {notice && (
        <div className={`toast is-${notice.kind}`} role="alert">
          <span>{notice.text}</span>
          <button className="toast-close" onClick={() => setNotice(null)} aria-label="关闭提示">
            <CloseIcon size={14} />
          </button>
        </div>
      )}

      {busy && (
        <div className="busy-overlay" role="status" aria-live="polite">
          <div className="busy-card">
            <div className="spinner" />
            <strong>
              {busy.label}
              {busy.total > 0 ? ` ${busy.done} / ${busy.total}` : '…'}
            </strong>
            <p>
              {busy.total > 0
                ? '正在逐对获取路线时长，结果会缓存到本机；可随时取消。'
                : '正在求解带时间窗的访问顺序，请稍候。'}
            </p>
            {busy.total > 0 && (
              <div className="progress">
                <div
                  className="progress-bar"
                  style={{ width: `${Math.round((busy.done / busy.total) * 100)}%` }}
                />
              </div>
            )}
            <button className="btn btn-sm" onClick={cancelBusy}>
              取消
            </button>
          </div>
        </div>
      )}

      {modal === 'settings' && (
        <SettingsModal
          providerId={state.providerId}
          config={state.providerConfig}
          onClose={() => setModal(null)}
          onSave={handleSaveSettings}
          onClearCache={handleClearCache}
        />
      )}

      {modal === 'replan' && task.plan && (
        <ReplanModal
          plan={task.plan}
          places={task.places}
          settings={task.settings}
          onClose={() => setModal(null)}
          onConfirm={(opts) => void runReplan(opts)}
        />
      )}

      {taskListOpen && (
        <Modal
          title="规划任务"
          subtitle="搜索、切换或管理你的规划任务"
          onClose={() => setTaskListOpen(false)}
        >
          <TaskListPanel
            tasks={state.tasks}
            activeTaskId={state.activeTaskId}
            busy={!!busy}
            onSwitch={handleSwitchTask}
            onCreate={handleCreateTask}
            onRename={handleRenameTask}
            onDelete={handleDeleteTask}
            onRequestClose={() => setTaskListOpen(false)}
            hideTitle
          />
        </Modal>
      )}
    </div>
  );
}
