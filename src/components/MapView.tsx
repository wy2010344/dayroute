import { useEffect, useRef, useState } from 'react';
import type { LatLng, Place, PlanResult, ProviderConfig, ProviderId, Theme, TravelMode } from '../types';
import { createMapAdapter, type MapAdapter } from '../lib/providers';
import type { DraftPoint, MapUpdateData } from '../lib/providers/types';
import { InfoIcon, LocateIcon, MapPinIcon } from './Icons';

interface MapViewProps {
  providerId: ProviderId;
  config: ProviderConfig;
  theme: Theme;
  places: Place[];
  plan: PlanResult | null;
  selectedPlaceId: string | null;
  pickMode: boolean;
  hotel: { name: string; lng: number; lat: number } | null;
  mode: TravelMode;
  myLocation: LatLng | null;
  locateToken: number;
  locating: boolean;
  /** 变化时触发地图自适应视野 */
  fitToken: number;
  draftPoint: DraftPoint | null;
  onSelectPlace: (id: string) => void;
  onPickPoint: (p: LatLng) => void;
  onCancelPick: () => void;
  onLocate: () => void;
  onFallback: () => void;
  onOpenSettings: () => void;
}

export default function MapView(props: MapViewProps) {
  const {
    providerId,
    config,
    theme,
    places,
    plan,
    selectedPlaceId,
    pickMode,
    hotel,
    mode,
    myLocation,
    locateToken,
    locating,
    fitToken,
    draftPoint,
    onSelectPlace,
    onPickPoint,
    onCancelPick,
    onLocate,
    onFallback,
    onOpenSettings,
  } = props;

  const hostRef = useRef<HTMLDivElement | null>(null);
  const adapterRef = useRef<MapAdapter | null>(null);
  const callbacksRef = useRef({ onSelectPlace, onPickPoint });
  callbacksRef.current = { onSelectPlace, onPickPoint };

  const dataRef = useRef<MapUpdateData>({
    places,
    plan,
    selectedPlaceId,
    pickMode,
    hotel,
    mode,
    myLocation,
    draftPoint,
  });
  dataRef.current = { places, plan, selectedPlaceId, pickMode, hotel, mode, myLocation, draftPoint };

  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);

  // 创建 / 销毁地图适配器
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    setError(null);
    setLoading(true);

    let adapter: MapAdapter;
    try {
      adapter = createMapAdapter(providerId, config);
    } catch (err) {
      setError((err as Error).message);
      setLoading(false);
      return;
    }
    adapterRef.current = adapter;

    adapter
      .mount(
        host,
        {
          onSelectPlace: (id) => callbacksRef.current.onSelectPlace(id),
          onPickPoint: (p) => callbacksRef.current.onPickPoint(p),
        },
        theme,
      )
      .then(() => {
        if (cancelled) return;
        setLoading(false);
        adapter.update(dataRef.current);
        setReady((n) => n + 1);
      })
      .catch((err) => {
        if (cancelled) return;
        setError((err as Error).message);
        setLoading(false);
      });

    return () => {
      cancelled = true;
      adapter.destroy();
      if (adapterRef.current === adapter) adapterRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId, config.amapKey, config.amapSecurityCode, config.baiduAk, config.tencentKey, reloadKey]);

  // 数据变化时重绘
  useEffect(() => {
    if (ready > 0) adapterRef.current?.update(dataRef.current);
  }, [places, plan, selectedPlaceId, pickMode, hotel, mode, myLocation, draftPoint, ready]);

  // 主题切换
  useEffect(() => {
    adapterRef.current?.setTheme(theme);
  }, [theme]);

  // 自适应视野
  useEffect(() => {
    if (ready > 0) adapterRef.current?.fit(dataRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitToken, ready]);

  // 定位后移动视野到当前位置
  useEffect(() => {
    if (ready > 0 && locateToken > 0 && dataRef.current.myLocation) {
      adapterRef.current?.focus(dataRef.current.myLocation, 15);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locateToken, ready]);

  return (
    <div className={`map-view${pickMode ? ' is-picking' : ''}`}>
      <div ref={hostRef} className="map-host" />
      {loading && !error && <div className="map-loading">正在加载地图…</div>}
      {pickMode && !error && (
        <div className="map-pick-hint">
          <span className="map-pick-dot" />
          <MapPinIcon size={15} />
          <span>点击地图任意位置选点</span>
          <button type="button" className="map-pick-cancel" onClick={onCancelPick}>
            取消
          </button>
        </div>
      )}
      {!error && (
        <button
          type="button"
          className={`map-locate${myLocation ? ' is-active' : ''}${locating ? ' is-loading' : ''}`}
          onClick={onLocate}
          disabled={locating || loading}
          title={myLocation ? '重新定位当前位置' : '定位当前位置'}
          aria-label="定位当前位置"
        >
          <LocateIcon size={17} />
          <span>{locating ? '定位中…' : myLocation ? '已定位' : '定位'}</span>
        </button>
      )}
      {error && (
        <div className="map-error">
          <InfoIcon size={22} />
          <div>
            <strong>地图加载失败</strong>
            <p>{error}</p>
            <div className="map-error-actions">
              <button className="btn btn-primary btn-sm" onClick={() => setReloadKey((n) => n + 1)}>
                重试
              </button>
              <button className="btn btn-sm" onClick={onOpenSettings}>
                去设置
              </button>
              <button className="btn btn-sm" onClick={onFallback}>
                切换离线估算
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
