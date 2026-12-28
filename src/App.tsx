import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppState,
  LatLng,
  Place,
  PlanResult,
  PlanSettings,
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
import { todayISO } from './lib/time';
import MapView from './components/MapView';
import PlacePanel from './components/PlacePanel';
import PlanPanel from './components/PlanPanel';
import SettingsModal from './components/SettingsModal';
import ReplanModal from './components/ReplanModal';
import {
  BikeIcon,
  CloseIcon,
  InstallIcon,
  MapPinIcon,
  MoonIcon,
  RouteIcon,
  SettingsIcon,
  SunIcon,
  WalkIcon,
} from './components/Icons';

const STATE_KEY = 'dayroute.state.v1';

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

function freshState(): AppState {
  return {
    version: 1,
    providerId: 'offline',
    providerConfig: { amapKey: '', amapSecurityCode: '', baiduAk: '', tencentKey: '' },
    theme: 'dark',
    places: samplePlaces(),
    settings: defaultSettings(),
    plan: null,
  };
}

function loadInitialState(): Loaded {
  const raw = loadJSON<any>(STATE_KEY, null);
  if (raw && raw.version === 1 && Array.isArray(raw.places) && raw.settings) {
    const base = freshState();
    return {
      stored: true,
      state: {
        ...base,
        providerId:
          raw.providerId === 'amap' || raw.providerId === 'baidu' || raw.providerId === 'tencent'
            ? raw.providerId
            : 'offline',
        providerConfig: { ...base.providerConfig, ...(raw.providerConfig ?? {}) },
        theme: raw.theme === 'light' ? 'light' : 'dark',
        places: raw.places,
        settings: { ...base.settings, ...raw.settings },
        plan: raw.plan ?? null,
      },
    };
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

  const [tab, setTab] = useState<'places' | 'plan'>(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    return t === 'plan' ? 'plan' : 'places';
  });
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [pickMode, setPickMode] = useState(false);
  const [pickedPoint, setPickedPoint] = useState<{ lng: number; lat: number; token: number } | null>(null);
  const [modal, setModal] = useState<'settings' | 'replan' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState<{ label: string; done: number; total: number } | null>(null);
  const [fitToken, setFitToken] = useState(0);
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);

  // 持久化（防抖）
  useEffect(() => {
    const t = window.setTimeout(() => saveJSON(STATE_KEY, state), 150);
    return () => window.clearTimeout(t);
  }, [state]);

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

  const notifyPlanCleared = useCallback(() => {
    if (stateRef.current.plan) {
      setNotice({ kind: 'info', text: '行程内容已变化，请重新规划' });
    }
  }, []);

  const handleSettingsChange = useCallback(
    (patch: Partial<PlanSettings>) => {
      notifyPlanCleared();
      setState((s) => ({ ...s, settings: { ...s.settings, ...patch }, plan: null }));
    },
    [notifyPlanCleared],
  );

  const handleAddPlace = useCallback(
    (place: Place) => {
      notifyPlanCleared();
      setState((s) => ({ ...s, places: [...s.places, place], plan: null }));
      setSelectedPlaceId(place.id);
      setPickMode(false);
      setFitToken((n) => n + 1);
    },
    [notifyPlanCleared],
  );

  const handleUpdatePlace = useCallback(
    (place: Place) => {
      notifyPlanCleared();
      setState((s) => ({ ...s, places: s.places.map((p) => (p.id === place.id ? place : p)), plan: null }));
      setSelectedPlaceId(place.id);
      setPickMode(false);
      setFitToken((n) => n + 1);
    },
    [notifyPlanCleared],
  );

  const handleDeletePlace = useCallback(
    (id: string) => {
      notifyPlanCleared();
      setState((s) => ({ ...s, places: s.places.filter((p) => p.id !== id), plan: null }));
      setSelectedPlaceId((cur) => (cur === id ? null : cur));
      setFitToken((n) => n + 1);
    },
    [notifyPlanCleared],
  );

  const handleLoadSample = useCallback(() => {
    setState((s) => ({
      ...s,
      places: samplePlaces(),
      settings: { ...defaultSettings(), startDate: s.settings.startDate || todayISO() },
      plan: null,
    }));
    setSelectedPlaceId(null);
    setFitToken((n) => n + 1);
    setNotice({ kind: 'info', text: '已加载示例行程（杭州两日步行），点击「开始规划」试试' });
  }, []);

  const handlePickPoint = useCallback((p: LatLng) => {
    if (!pickMode) return;
    setPickedPoint({ lng: p.lng, lat: p.lat, token: Date.now() });
    setPickMode(false);
  }, [pickMode]);

  const runPlan = useCallback(async () => {
    if (busyRef.current) return;
    const s = stateRef.current;
    if (!s.places.length) {
      setNotice({ kind: 'error', text: '请先添加至少一个地点' });
      return;
    }
    if (s.settings.dayEndMin <= s.settings.dayStartMin) {
      setNotice({ kind: 'error', text: '每天结束时间必须晚于开始时间' });
      return;
    }
    busyRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy({ label: '正在计算路线', done: 0, total: 0 });
    try {
      const service = createGeoService(s.providerId, s.providerConfig);
      const hotel = s.settings.hotel;
      const points: LatLng[] = s.places.map((p) => ({ lng: p.lng, lat: p.lat }));
      if (hotel) points.push({ lng: hotel.lng, lat: hotel.lat });

      const { travel, failed } = await buildTravelMatrix({
        providerId: s.providerId,
        service,
        points,
        mode: s.settings.mode,
        signal: controller.signal,
        onProgress: (done, total) => setBusy({ label: '正在计算路线', done, total }),
      });

      setBusy({ label: '正在优化顺序与时间窗', done: 0, total: 0 });
      await new Promise((r) => window.setTimeout(r, 20));

      const daySpecs: DaySpec[] = Array.from({ length: s.settings.days }, () => ({
        startMin: s.settings.dayStartMin,
        endMin: s.settings.dayEndMin,
        start: hotel ? { lng: hotel.lng, lat: hotel.lat } : null,
        end: hotel ? { lng: hotel.lng, lat: hotel.lat } : null,
      }));
      const out = solveRoutes({
        places: s.places,
        days: daySpecs,
        mode: s.settings.mode,
        travel,
      });
      const plan: PlanResult = {
        mode: s.settings.mode,
        days: out.days,
        unassigned: out.unassigned,
        totalMeters: out.totalMeters,
        totalTravelMin: out.totalTravelMin,
        generatedAt: Date.now(),
      };
      setState((prev) => ({ ...prev, plan }));
      setTab('plan');
      setFitToken((n) => n + 1);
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
      if (!s.plan) return;
      setModal(null);
      busyRef.current = true;
      const controller = new AbortController();
      abortRef.current = controller;
      setBusy({ label: '正在重排剩余行程', done: 0, total: 0 });
      try {
        const prep = prepareReplan(s.plan, s.places, s.settings, opts);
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
            mode: s.settings.mode,
            signal: controller.signal,
            onProgress: (done, total) => setBusy({ label: '正在重排剩余行程', done, total }),
          });
          failed = matrix.failed;
          setBusy({ label: '正在优化剩余顺序', done: 0, total: 0 });
          await new Promise((r) => window.setTimeout(r, 20));
          out = solveRoutes({
            places: prep.remainingPlaces,
            days: prep.daySpecs,
            mode: s.settings.mode,
            travel: matrix.travel,
          });
        }
        const plan = mergeReplan(prep, out, s.settings);
        setState((prev) => ({ ...prev, plan }));
        setTab('plan');
        setFitToken((n) => n + 1);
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
      setState((s) => {
        if (!s.plan) return s;
        const days = s.plan.days.map((day, d) =>
          d === dayIndex
            ? {
                ...day,
                stops: day.stops.map((st, i) => (i === stopIndex ? { ...st, status } : st)),
              }
            : day,
        );
        return { ...s, plan: { ...s.plan, days } };
      });
    },
    [],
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
      saveJSON(STATE_KEY, next);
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
    saveJSON(STATE_KEY, next);
    setNotice({ kind: 'info', text: '已切换到离线估算模式' });
  }, []);

  const handleClearCache = useCallback(() => {
    legCache.clear();
    setNotice({ kind: 'info', text: '路线缓存已清除，下次规划会重新请求路线' });
  }, []);

  const handleExportJSON = useCallback(() => {
    const s = stateRef.current;
    downloadText(
      `dayroute-${s.settings.startDate}.json`,
      buildExportJSON(s.places, s.settings, s.plan),
      'application/json;charset=utf-8',
    );
    setNotice({ kind: 'info', text: '已导出方案 JSON（不含地图 Key）' });
  }, []);

  const handleExportICS = useCallback(() => {
    const s = stateRef.current;
    if (!s.plan) return;
    downloadText(
      `dayroute-${s.settings.startDate}.ics`,
      buildICS(s.plan, s.places, s.settings),
      'text/calendar;charset=utf-8',
    );
    setNotice({ kind: 'info', text: '已导出 .ics 日历文件，可导入系统日历获得出发提醒' });
  }, []);

  const handleImportJSON = useCallback((file: File) => {
    file
      .text()
      .then((text) => {
        const data = parseImportedJSON(text);
        setState((s) => ({ ...s, places: data.places, settings: data.settings, plan: data.plan }));
        setSelectedPlaceId(null);
        setTab(data.plan ? 'plan' : 'places');
        setFitToken((n) => n + 1);
        setNotice({ kind: 'info', text: `已导入 ${data.places.length} 个地点` });
      })
      .catch((err) => {
        setNotice({ kind: 'error', text: `导入失败：${(err as Error).message}` });
      });
  }, []);

  const handleClearPlan = useCallback(() => {
    if (!window.confirm('确定清空当前方案吗？地点列表会保留。')) return;
    setState((s) => ({ ...s, plan: null }));
    setNotice({ kind: 'info', text: '已清空方案' });
  }, []);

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

  const modeLabel = state.settings.mode === 'cycling' ? '骑行' : '步行';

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
            <p>按天规划 · 时间窗 · 超时重排</p>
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

      <div className="workspace">
        <aside className="sidebar">
          <div className="tabs" role="tablist">
            <button
              role="tab"
              aria-selected={tab === 'places'}
              className={`tab${tab === 'places' ? ' is-active' : ''}`}
              onClick={() => setTab('places')}
            >
              <MapPinIcon size={15} />
              地点与设置
              <span className="tab-count">{state.places.length}</span>
            </button>
            <button
              role="tab"
              aria-selected={tab === 'plan'}
              className={`tab${tab === 'plan' ? ' is-active' : ''}`}
              onClick={() => setTab('plan')}
            >
              <RouteIcon size={15} />
              行程方案
              {state.plan && (
                <span className="tab-count">
                  {state.plan.days.reduce((n, d) => n + d.stops.length, 0)}
                </span>
              )}
            </button>
          </div>

          <div className="mode-ribbon">
            {state.settings.mode === 'cycling' ? <BikeIcon size={14} /> : <WalkIcon size={14} />}
            <span>
              {modeLabel} · {state.settings.days} 天
            </span>
            {state.plan && <span className="ribbon-sep">·</span>}
            {state.plan && (
              <span>
                {state.plan.days.reduce((n, d) => n + d.stops.length, 0)} 个站点已安排
              </span>
            )}
          </div>

          {tab === 'places' ? (
            <PlacePanel
              places={state.places}
              settings={state.settings}
              providerId={geo.providerId}
              geo={geo}
              busy={!!busy}
              pickMode={pickMode}
              pickedPoint={pickedPoint}
              selectedPlaceId={selectedPlaceId}
              hasPlan={!!state.plan}
              onSettingsChange={handleSettingsChange}
              onAddPlace={handleAddPlace}
              onUpdatePlace={handleUpdatePlace}
              onDeletePlace={handleDeletePlace}
              onSelectPlace={setSelectedPlaceId}
              onPickModeChange={(on) => {
                setPickMode(on);
                if (on) setTab('places');
              }}
              onPickConsumed={() => setPickedPoint(null)}
              onPlan={() => void runPlan()}
              onLoadSample={handleLoadSample}
            />
          ) : (
            <PlanPanel
              plan={state.plan}
              places={state.places}
              settings={state.settings}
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

        <main className="map-pane">
          <MapView
            providerId={state.providerId}
            config={state.providerConfig}
            theme={state.theme}
            places={state.places}
            plan={state.plan}
            selectedPlaceId={selectedPlaceId}
            pickMode={pickMode}
            hotel={state.settings.hotel}
            mode={state.settings.mode}
            fitToken={fitToken}
            onSelectPlace={setSelectedPlaceId}
            onPickPoint={handlePickPoint}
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

      {modal === 'replan' && state.plan && (
        <ReplanModal
          plan={state.plan}
          places={state.places}
          settings={state.settings}
          onClose={() => setModal(null)}
          onConfirm={(opts) => void runReplan(opts)}
        />
      )}
    </div>
  );
}
