import { useMemo, useState } from 'react';
import type { LatLng, Place, PlanResult, PlanSettings } from '../types';
import { firstPendingDay } from '../lib/replan';
import { wgs84ToGcj02 } from '../lib/coords';
import {
  addDaysISO,
  formatClock,
  formatDateCN,
  minutesOfNow,
  parseClock,
  parseISODate,
  todayISO,
} from '../lib/time';
import Modal from './Modal';
import { LocateIcon, RefreshIcon } from './Icons';

interface ReplanModalProps {
  plan: PlanResult;
  places: Place[];
  settings: PlanSettings;
  onClose: () => void;
  onConfirm: (opts: {
    fromDay: number;
    nowMin: number;
    location: LatLng | null | undefined;
    startAtNow: boolean;
  }) => void;
}

type LocMode = 'auto' | 'none' | 'geo';

function diffDays(fromISO: string, toISO: string): number {
  const a = parseISODate(fromISO);
  const b = parseISODate(toISO);
  if (!a || !b) return NaN;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export default function ReplanModal({ plan, places, settings, onClose, onConfirm }: ReplanModalProps) {
  const firstPending = firstPendingDay(plan);
  const todayIndex = diffDays(settings.startDate, todayISO());
  const hasToday = Number.isFinite(todayIndex) && todayIndex >= 0 && todayIndex < settings.days;
  const minSelectable = hasToday ? todayIndex : Math.max(0, firstPending);
  const defaultFromDay = hasToday ? Math.max(0, Math.max(firstPending, todayIndex)) : Math.max(0, firstPending);

  const [fromDay, setFromDay] = useState(defaultFromDay);
  const [nowText, setNowText] = useState(() => formatClock(minutesOfNow()));
  const [locMode, setLocMode] = useState<LocMode>('auto');
  const [geoLoc, setGeoLoc] = useState<LatLng | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const byId = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);

  const pendingCount = useMemo(
    () => plan.days.reduce((sum, d) => sum + d.stops.filter((s) => s.status === 'pending').length, 0),
    [plan],
  );

  const doneStops = useMemo(() => {
    const out: Array<{ name: string; day: number }> = [];
    plan.days.forEach((day, d) => {
      day.stops.forEach((s) => {
        if (s.status === 'done') {
          const p = byId.get(s.placeId);
          if (p) out.push({ name: p.name, day: d + 1 });
        }
      });
    });
    return out;
  }, [plan, byId]);

  const autoLabel = useMemo(() => {
    const last = doneStops[doneStops.length - 1];
    if (last) return `最后一个完成地点：${last.name}`;
    if (settings.hotel) return `住宿点：${settings.hotel.name || '住宿点'}`;
    return '不指定起点，从第一站开始';
  }, [doneStops, settings.hotel]);

  const isCurrentDay = hasToday && fromDay === todayIndex;

  function locate() {
    setGeoError(null);
    if (!('geolocation' in navigator)) {
      setGeoError('当前浏览器不支持定位');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const gcj = wgs84ToGcj02(pos.coords.longitude, pos.coords.latitude);
        setGeoLoc(gcj);
        setLocMode('geo');
        setLocating(false);
      },
      (err) => {
        setGeoError(err.message || '定位失败，请检查权限');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    );
  }

  function confirm() {
    const nowMin = parseClock(nowText);
    if (nowMin == null) {
      setError('请填写有效的当前时间（HH:MM）');
      return;
    }
    if (locMode === 'geo' && !geoLoc) {
      setError('还没有获取到当前位置，请先点击定位或改用其他选项');
      return;
    }
    onConfirm({
      fromDay,
      nowMin,
      location: locMode === 'auto' ? undefined : locMode === 'none' ? null : geoLoc,
      startAtNow: isCurrentDay,
    });
  }

  if (firstPending < 0 && plan.unassigned.length === 0) {
    return (
      <Modal title="重新规划剩余行程" onClose={onClose}>
        <p className="hint">当前没有待完成的站点。你可以撤销某个已完成/已跳过的站点，或者修改地点后重新规划。</p>
      </Modal>
    );
  }

  return (
    <Modal
      title="重新规划剩余行程"
      subtitle="已完成/已跳过的站点会保留为历史记录；未完成和上次未安排的地点会重新参与排序。"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose} type="button">
            取消
          </button>
          <button className="btn btn-primary" onClick={confirm} type="button">
            <RefreshIcon size={15} />
            重排剩余 {pendingCount + plan.unassigned.length} 站
          </button>
        </>
      }
    >
      <div className="replan-form">
        <div className="replan-row">
          <label className="field">
            <span className="field-label">从第几天开始重排</span>
            <select value={fromDay} onChange={(e) => setFromDay(Number(e.target.value))}>
              {plan.days.map((day, d) => {
                if (d < minSelectable) return null;
                const pending = day.stops.filter((s) => s.status === 'pending').length;
                return (
                  <option key={d} value={d}>
                    第 {d + 1} 天 · {formatDateCN(addDaysISO(settings.startDate, d))}
                    {d === todayIndex ? '（今天）' : ''}
                    {pending > 0 ? `（${pending} 站待完成）` : '（无待完成）'}
                  </option>
                );
              })}
            </select>
          </label>
        </div>

        {isCurrentDay ? (
          <>
            <div className="replan-row">
              <label className="field">
                <span className="field-label">当前时间</span>
                <input
                  type="time"
                  value={nowText}
                  onChange={(e) => {
                    setNowText(e.target.value);
                    setError(null);
                  }}
                />
              </label>
              <div className="field">
                <span className="field-label">当前位置</span>
                <div className="loc-options">
                  <label className={`loc-option${locMode === 'auto' ? ' is-active' : ''}`}>
                    <input
                      type="radio"
                      name="loc"
                      checked={locMode === 'auto'}
                      onChange={() => setLocMode('auto')}
                    />
                    <span>自动（{autoLabel}）</span>
                  </label>
                  <label className={`loc-option${locMode === 'none' ? ' is-active' : ''}`}>
                    <input
                      type="radio"
                      name="loc"
                      checked={locMode === 'none'}
                      onChange={() => setLocMode('none')}
                    />
                    <span>不指定（从第一站自由开始）</span>
                  </label>
                  <label className={`loc-option${locMode === 'geo' ? ' is-active' : ''}`}>
                    <input
                      type="radio"
                      name="loc"
                      checked={locMode === 'geo'}
                      onChange={() => setLocMode('geo')}
                      disabled={!geoLoc}
                    />
                    <span>
                      {geoLoc
                        ? `当前定位（${geoLoc.lng.toFixed(5)}, ${geoLoc.lat.toFixed(5)}）`
                        : '当前定位（尚未获取）'}
                    </span>
                  </label>
                </div>
                <button
                  className="btn btn-sm loc-btn"
                  type="button"
                  onClick={locate}
                  disabled={locating}
                >
                  <LocateIcon size={14} />
                  {locating ? '定位中…' : geoLoc ? '重新定位' : '获取当前位置'}
                </button>
                {geoError && <p className="hint warn">{geoError}</p>}
              </div>
            </div>
            <p className="hint">
              当前时间早于每日开始时间时，会按原定开始时间出发；晚于每日结束时间时，剩余地点会尽量顺延到后面的天。
            </p>
          </>
        ) : (
          <p className="hint">
            从第 {fromDay + 1} 天开始重排：当天按原定 {formatClock(settings.dayStartMin)} 从
            {settings.hotel ? `住宿点「${settings.hotel.name || '住宿点'}」` : '第一站'}出发，当前时间与位置不生效。
            {!hasToday && ' 出发日期可能已过，可先在「地点与设置」里修改出发日期。'}
          </p>
        )}

        <div className="replan-summary">
          <div>
            <strong>待重排：</strong>
            {pendingCount} 个站点
            {plan.unassigned.length > 0 && ` + ${plan.unassigned.length} 个上次未安排地点`}
          </div>
          {doneStops.length > 0 && (
            <div>
              <strong>保留历史：</strong>
              {doneStops.map((s) => `第${s.day}天·${s.name}`).join('、')}
            </div>
          )}
        </div>

        {error && <p className="form-error">{error}</p>}
      </div>
    </Modal>
  );
}
