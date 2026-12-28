import { useEffect, useMemo, useRef, useState } from 'react';
import type { Place, PlanResult, PlanSettings } from '../types';
import {
  addDaysISO,
  formatClock,
  formatDateCN,
  formatDistance,
  formatDuration,
  minutesOfNow,
  parseISODate,
  relativeDayLabel,
  todayISO,
} from '../lib/time';
import { dayColor } from '../lib/routes';
import {
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  DownloadIcon,
  MapPinIcon,
  RefreshIcon,
  RouteIcon,
  SkipIcon,
  SparkIcon,
  TrashIcon,
  UploadIcon,
} from './Icons';
import ContourArt from './ContourArt';

interface PlanPanelProps {
  plan: PlanResult | null;
  places: Place[];
  settings: PlanSettings;
  busy: boolean;
  onOpenReplan: () => void;
  onToggleStatus: (dayIndex: number, stopIndex: number, status: 'pending' | 'done' | 'skipped') => void;
  onExportJSON: () => void;
  onExportICS: () => void;
  onImportJSON: (file: File) => void;
  onClearPlan: () => void;
  onGoPlaces: () => void;
  onSelectPlace: (id: string) => void;
}

function diffDays(fromISO: string, toISO: string): number {
  const a = parseISODate(fromISO);
  const b = parseISODate(toISO);
  if (!a || !b) return NaN;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

const REASON_LABEL: Record<string, string> = {
  'time-window': '时间窗无法满足',
  capacity: '天数或每日时长不足',
  optional: '可选点，当前行程不划算',
};

export default function PlanPanel(props: PlanPanelProps) {
  const {
    plan,
    places,
    settings,
    busy,
    onOpenReplan,
    onToggleStatus,
    onExportJSON,
    onExportICS,
    onImportJSON,
    onClearPlan,
    onGoPlaces,
    onSelectPlace,
  } = props;

  const fileRef = useRef<HTMLInputElement | null>(null);
  const [nowMin, setNowMin] = useState(() => minutesOfNow());

  useEffect(() => {
    const t = window.setInterval(() => setNowMin(minutesOfNow()), 30000);
    return () => window.clearInterval(t);
  }, []);

  const placeById = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);
  const pendingCount = useMemo(
    () => (plan ? plan.days.reduce((sum, d) => sum + d.stops.filter((s) => s.status === 'pending').length, 0) : 0),
    [plan],
  );
  const canReplan = !!plan && (pendingCount > 0 || plan.unassigned.length > 0);

  if (!plan) {
    return (
      <div className="panel-scroll">
        <div className="empty-state">
          <ContourArt />
          <h3>还没有规划方案</h3>
          <p>
            在「地点」里添加想去的地方，设置最早/最晚到达时间和停留时长，点击开始规划，就会按天排出顺序与时刻表。
          </p>
          <div className="empty-steps">
            <span>
              <b>1</b> 添加地点与时间窗
            </span>
            <span>
              <b>2</b> 选择步行 / 骑行与天数
            </span>
            <span>
              <b>3</b> 开始规划，超时后一键重排
            </span>
          </div>
          <button className="btn btn-primary" onClick={onGoPlaces} disabled={busy}>
            <MapPinIcon size={15} />
            去添加地点
          </button>
        </div>
      </div>
    );
  }

  const todayIndex = diffDays(settings.startDate, todayISO());
  const modeLabel = plan.mode === 'cycling' ? '骑行' : '步行';

  return (
    <div className="panel-scroll">
      <section className="plan-summary">
        <div className="plan-summary-head">
          <div>
            <div className="plan-title">
              <RouteIcon size={16} />
              {plan.days.length} 天{modeLabel}行程
            </div>
            <div className="plan-sub">
              总计 {formatDistance(plan.totalMeters)} · 路上 {formatDuration(plan.totalTravelMin)}
              {plan.unassigned.length > 0 && <span className="warn-text"> · {plan.unassigned.length} 个未安排</span>}
            </div>
          </div>
          <span className="stamp">{new Date(plan.generatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} 生成</span>
        </div>

        <div className="plan-actions">
          <button
            className="btn btn-primary btn-sm"
            onClick={onOpenReplan}
            disabled={busy || !canReplan}
            title={!canReplan ? '没有待完成的站点' : '设置当前时间与位置，重排剩余行程'}
          >
            <RefreshIcon size={14} />
            超时重排{pendingCount > 0 ? `（剩 ${pendingCount} 站）` : plan.unassigned.length > 0 ? `（${plan.unassigned.length} 个未安排）` : ''}
          </button>
          <button className="btn btn-sm" onClick={onExportICS} disabled={busy} title="导出日历提醒（.ics）">
            <CalendarIcon size={14} />
            .ics
          </button>
          <button className="btn btn-sm" onClick={onExportJSON} disabled={busy} title="导出方案备份（JSON）">
            <DownloadIcon size={14} />
            JSON
          </button>
          <button className="btn btn-sm" onClick={() => fileRef.current?.click()} disabled={busy} title="导入方案备份（JSON）">
            <UploadIcon size={14} />
            导入
          </button>
          <button className="btn btn-sm btn-danger-ghost" onClick={onClearPlan} disabled={busy} title="清空当前方案">
            <TrashIcon size={14} />
            清空
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportJSON(file);
              e.target.value = '';
            }}
          />
        </div>
      </section>

      {plan.days.map((day, d) => {
        const date = addDaysISO(settings.startDate, d);
        const isToday = d === todayIndex;
        const rel = relativeDayLabel(date);
        const color = dayColor(d);
        const hasStops = day.stops.length > 0;
        return (
          <section key={d} className={`day-card${isToday ? ' is-today' : ''}`} style={{ ['--day-color' as string]: color }}>
            <div className="day-head">
              <div className="day-title">
                <span className="day-dot" />
                <strong>第 {d + 1} 天</strong>
                <span className="day-date">
                  {formatDateCN(date)}
                  {rel && ` · ${rel}`}
                </span>
                {isToday && <span className="today-badge">今天</span>}
              </div>
              <div className="day-metrics">
                {hasStops ? (
                  <>
                    {formatDistance(day.totalMeters)} · {formatDuration(day.totalTravelMin)}
                  </>
                ) : (
                  '自由活动'
                )}
              </div>
            </div>

            {!hasStops ? (
              <div className="day-empty">这一天没有安排地点，可以休息或自由探索。</div>
            ) : (
              <ol className="stop-list">
                {day.stops.map((visit, idx) => {
                  const place = placeById.get(visit.placeId);
                  if (!place) return null;
                  const overdue = isToday && visit.status === 'pending' && nowMin > visit.arrivalMin + 1;
                  const activeOrder = day.stops
                    .slice(0, idx + 1)
                    .filter((s) => s.status !== 'skipped').length;
                  return (
                    <li
                      key={`${visit.placeId}-${idx}`}
                      className={`stop-item is-${visit.status}${overdue ? ' is-overdue' : ''}`}
                    >
                      <div className="stop-time">
                        <strong>{formatClock(visit.arrivalMin)}</strong>
                        <span>至 {formatClock(visit.departureMin)}</span>
                      </div>
                      <div className="stop-rail">
                        <span className="stop-num">
                          {visit.status === 'skipped' ? '×' : visit.status === 'done' ? '✓' : activeOrder}
                        </span>
                      </div>
                      <div className="stop-body">
                        <button className="stop-name" onClick={() => onSelectPlace(place.id)} title="在地图上查看">
                          {place.name}
                        </button>
                        <div className="stop-meta">
                          {visit.travelMeters > 0 || visit.travelMin > 0 ? (
                            <span className="chip">
                              {modeLabel} {formatDuration(visit.travelMin)} · {formatDistance(visit.travelMeters)}
                            </span>
                          ) : (
                            <span className="chip">起点</span>
                          )}
                          {visit.waitMin >= 1 && <span className="chip">等待 {Math.round(visit.waitMin)} 分</span>}
                          {place.earliestMin != null && (
                            <span className="chip">最早 {formatClock(place.earliestMin)} 后</span>
                          )}
                          {place.latestMin != null && (
                            <span className="chip chip-warn">最晚 {formatClock(place.latestMin)} 前</span>
                          )}
                          {overdue && <span className="chip chip-danger">已超时</span>}
                          {visit.status === 'done' && <span className="chip chip-ok">已完成</span>}
                          {visit.status === 'skipped' && <span className="chip chip-muted">已跳过</span>}
                        </div>
                        {place.address && <div className="stop-addr">{place.address}</div>}
                      </div>
                      <div className="stop-actions">
                        {visit.status === 'pending' ? (
                          <>
                            <button
                              className="icon-btn ok"
                              onClick={() => onToggleStatus(d, idx, 'done')}
                              disabled={busy}
                              title="标记为已完成"
                              aria-label={`标记 ${place.name} 已完成`}
                            >
                              <CheckIcon size={15} />
                            </button>
                            <button
                              className="icon-btn"
                              onClick={() => onToggleStatus(d, idx, 'skipped')}
                              disabled={busy}
                              title="跳过这一站"
                              aria-label={`跳过 ${place.name}`}
                            >
                              <SkipIcon size={15} />
                            </button>
                          </>
                        ) : (
                          <button
                            className="icon-btn"
                            onClick={() => onToggleStatus(d, idx, 'pending')}
                            disabled={busy}
                            title="撤销，恢复为待完成"
                            aria-label={`恢复 ${place.name}`}
                          >
                            <RefreshIcon size={15} />
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}

            {hasStops && (
              <div className="day-foot">
                <ClockIcon size={13} />
                <span>
                  {day.returnMeters > 0 || day.returnMin > 0
                    ? `返回住宿点 ${formatDuration(day.returnMin)} · ${formatDistance(day.returnMeters)}，`
                    : ''}
                  预计 {formatClock(day.finishMin)} 结束
                </span>
              </div>
            )}
          </section>
        );
      })}

      {plan.unassigned.length > 0 && (
        <section className="unassigned-card">
          <div className="section-title">
            <span>未安排（{plan.unassigned.length}）</span>
          </div>
          <div className="unassigned-list">
            {plan.unassigned.map((u) => {
              const place = placeById.get(u.placeId);
              if (!place) return null;
              return (
                <button key={u.placeId} className="unassigned-item" onClick={() => onSelectPlace(place.id)}>
                  <MapPinIcon size={14} />
                  <span>
                    <strong>{place.name}</strong>
                    <em>{REASON_LABEL[u.reason] ?? u.reason}</em>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="hint">
            可以放宽时间窗、增加天数或每日时长、改为可选点，或者把它们留到下次重排再尝试。
          </p>
        </section>
      )}

      <div className="plan-tip">
        <SparkIcon size={15} />
        <p>
          时刻表按估算的{modeLabel}时长计算。实际走慢了或想跳过某站时：标记完成/跳过，或点「超时重排」按当前时间与位置重新安排剩余地点。
        </p>
      </div>
    </div>
  );
}
