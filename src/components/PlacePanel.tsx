import { useEffect, useRef, useState } from 'react';
import type { LatLng, Place, PlanSettings, ProviderId, SearchResult } from '../types';
import type { GeoService } from '../lib/providers/types';
import { formatClock, parseClock, todayISO } from '../lib/time';
import { isPlaceEnabled } from '../lib/places';
import {
  BikeIcon,
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  CloseIcon,
  EditIcon,
  EyeIcon,
  EyeOffIcon,
  LocateIcon,
  MapPinIcon,
  PlusIcon,
  SearchIcon,
  SparkIcon,
  TargetIcon,
  TrashIcon,
  WalkIcon,
} from './Icons';

interface PlacePanelProps {
  places: Place[];
  settings: PlanSettings;
  providerId: ProviderId;
  geo: GeoService;
  busy: boolean;
  pickMode: boolean;
  pickedPoint: { lng: number; lat: number; token: number } | null;
  selectedPlaceId: string | null;
  hasPlan: boolean;
  onSettingsChange: (patch: Partial<PlanSettings>) => void;
  onAddPlace: (place: Place) => void;
  onUpdatePlace: (place: Place) => void;
  onDeletePlace: (id: string) => void;
  onTogglePlace: (id: string) => void;
  onShowAllPlaces: () => void;
  onSelectPlace: (id: string | null) => void;
  onPickModeChange: (on: boolean) => void;
  onDraftPointChange: (p: { lng: number; lat: number; label?: string } | null) => void;
  onPickConsumed: () => void;
  onLocate: () => Promise<LatLng | null>;
  onPlan: () => void;
  onLoadSample: () => void;
}

interface FormState {
  name: string;
  address: string;
  lng: string;
  lat: string;
  service: string;
  earliest: string;
  latest: string;
  required: boolean;
  note: string;
}

const EMPTY_FORM: FormState = {
  name: '',
  address: '',
  lng: '',
  lat: '',
  service: '30',
  earliest: '',
  latest: '',
  required: true,
  note: '',
};

function newId(): string {
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export default function PlacePanel(props: PlacePanelProps) {
  const {
    places,
    settings,
    providerId,
    geo,
    busy,
    pickMode,
    pickedPoint,
    selectedPlaceId,
    hasPlan,
    onSettingsChange,
    onAddPlace,
    onUpdatePlace,
    onDeletePlace,
    onTogglePlace,
    onShowAllPlaces,
    onSelectPlace,
    onPickModeChange,
    onDraftPointChange,
    onPickConsumed,
    onLocate,
    onPlan,
    onLoadSample,
  } = props;

  const [locating, setLocating] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const formRef = useRef<HTMLDivElement | null>(null);

  const draftLng = Number(form.lng);
  const draftLat = Number(form.lat);
  const draftValid =
    form.lng.trim() !== '' &&
    form.lat.trim() !== '' &&
    isFinite(draftLng) &&
    isFinite(draftLat) &&
    draftLng >= -180 &&
    draftLng <= 180 &&
    draftLat >= -90 &&
    draftLat <= 90;

  // 表单中的坐标实时同步到地图，显示临时选点标记
  useEffect(() => {
    if (!formOpen || !draftValid) {
      onDraftPointChange(null);
      return;
    }
    onDraftPointChange({ lng: draftLng, lat: draftLat, label: editingId ? '修改位置' : '新地点' });
  }, [formOpen, draftValid, draftLng, draftLat, editingId, onDraftPointChange]);

  // 地图选点回填
  useEffect(() => {
    if (!pickedPoint) return;
    setForm((f) => ({ ...f, lng: pickedPoint.lng.toFixed(6), lat: pickedPoint.lat.toFixed(6) }));
    setFormOpen(true);
    setFormError(null);
    onPickConsumed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedPoint?.token]);

  function patchForm(patch: Partial<FormState>) {
    setForm((f) => ({ ...f, ...patch }));
    setFormError(null);
  }

  async function fillWithMyLocation() {
    if (locating) return;
    setLocating(true);
    try {
      const point = await onLocate();
      if (point) {
        patchForm({ lng: point.lng.toFixed(6), lat: point.lat.toFixed(6) });
      }
    } finally {
      setLocating(false);
    }
  }

  function resetForm() {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setFormOpen(false);
    setFormError(null);
    setSearchResults([]);
    setSearchError(null);
    onPickModeChange(false);
  }

  function startAdd() {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setFormError(null);
    setFormOpen(true);
    setSearchResults([]);
    setSearchError(null);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 30);
  }

  function startEdit(p: Place) {
    setEditingId(p.id);
    setForm({
      name: p.name,
      address: p.address ?? '',
      lng: p.lng.toFixed(6),
      lat: p.lat.toFixed(6),
      service: String(p.serviceMin),
      earliest: p.earliestMin != null ? formatClock(p.earliestMin) : '',
      latest: p.latestMin != null ? formatClock(p.latestMin) : '',
      required: p.required,
      note: p.note ?? '',
    });
    setFormOpen(true);
    setFormError(null);
    onSelectPlace(p.id);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 30);
  }

  async function doSearch() {
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setSearchError(null);
    setSearchResults([]);
    try {
      const res = await geo.search(q);
      setSearchResults(res);
      if (!res.length) {
        setSearchError(
          providerId === 'offline'
            ? '离线估算模式不支持搜索：请在地图上点选，或手动输入经纬度'
            : '没有找到匹配的地点，换个关键词试试',
        );
      }
    } catch (err) {
      setSearchError((err as Error).message);
    } finally {
      setSearching(false);
    }
  }

  function applySearchResult(r: SearchResult) {
    setForm((f) => ({
      ...f,
      name: f.name.trim() ? f.name : r.name,
      address: r.address ?? f.address,
      lng: r.lng.toFixed(6),
      lat: r.lat.toFixed(6),
    }));
    setFormOpen(true);
    setSearchResults([]);
    setFormError(null);
  }

  function submitForm() {
    const name = form.name.trim();
    const lng = Number(form.lng);
    const lat = Number(form.lat);
    if (!name) {
      setFormError('请填写地点名称');
      return;
    }
    if (!form.lng.trim() || !form.lat.trim() || !isFinite(lng) || !isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
      setFormError('请填写有效的经纬度，或点击「地图选点」');
      return;
    }
    const service = Number(form.service);
    if (!isFinite(service) || service < 0 || service > 600) {
      setFormError('停留时长需在 0–600 分钟之间');
      return;
    }
    const earliest = form.earliest.trim() ? parseClock(form.earliest) : null;
    if (form.earliest.trim() && earliest == null) {
      setFormError('最早到达时间格式应为 HH:MM');
      return;
    }
    const latest = form.latest.trim() ? parseClock(form.latest) : null;
    if (form.latest.trim() && latest == null) {
      setFormError('最晚到达时间格式应为 HH:MM');
      return;
    }
    if (earliest != null && latest != null && latest < earliest) {
      setFormError('最晚到达时间不能早于最早到达时间');
      return;
    }
    const place: Place = {
      id: editingId ?? newId(),
      name,
      address: form.address.trim() || undefined,
      lng,
      lat,
      serviceMin: Math.round(service),
      earliestMin: earliest,
      latestMin: latest,
      required: form.required,
      enabled: editingId ? places.find((p) => p.id === editingId)?.enabled !== false : true,
      note: form.note.trim() || undefined,
    };
    if (editingId) onUpdatePlace(place);
    else onAddPlace(place);
    resetForm();
  }

  const hiddenCount = places.filter((p) => !isPlaceEnabled(p)).length;
  const visibleCount = places.length - hiddenCount;
  const hotel = settings.hotel;
  const setHotel = (patch: Partial<NonNullable<PlanSettings['hotel']>>) => {
    if (!hotel) return;
    onSettingsChange({ hotel: { ...hotel, ...patch } });
  };

  return (
    <div className="panel-scroll">
      <section className="section">
        <div className="section-title">
          <span>行程设置</span>
          {hasPlan && <span className="stale-badge">修改后需重新规划</span>}
        </div>

        <div className="segmented" role="group" aria-label="出行方式">
          <button
            className={`seg-btn${settings.mode === 'walking' ? ' is-active' : ''}`}
            onClick={() => onSettingsChange({ mode: 'walking' })}
            disabled={busy}
          >
            <WalkIcon size={16} />
            步行
          </button>
          <button
            className={`seg-btn${settings.mode === 'cycling' ? ' is-active' : ''}`}
            onClick={() => onSettingsChange({ mode: 'cycling' })}
            disabled={busy}
          >
            <BikeIcon size={16} />
            骑行
          </button>
        </div>

        <div className="form-grid two">
          <label className="field">
            <span className="field-label">天数</span>
            <div className="stepper">
              <button
                type="button"
                onClick={() => onSettingsChange({ days: Math.max(1, settings.days - 1) })}
                disabled={busy || settings.days <= 1}
                aria-label="减少一天"
              >
                −
              </button>
              <strong>{settings.days} 天</strong>
              <button
                type="button"
                onClick={() => onSettingsChange({ days: Math.min(14, settings.days + 1) })}
                disabled={busy || settings.days >= 14}
                aria-label="增加一天"
              >
                +
              </button>
            </div>
          </label>
          <label className="field">
            <span className="field-label">
              <CalendarIcon size={13} /> 出发日期
            </span>
            <input
              type="date"
              value={settings.startDate}
              max="2099-12-31"
              onChange={(e) => onSettingsChange({ startDate: e.target.value || todayISO() })}
              disabled={busy}
            />
          </label>
          <label className="field">
            <span className="field-label">每天开始</span>
            <input
              type="time"
              value={formatClock(settings.dayStartMin)}
              onChange={(e) => {
                const v = parseClock(e.target.value);
                if (v != null) onSettingsChange({ dayStartMin: v });
              }}
              disabled={busy}
            />
          </label>
          <label className="field">
            <span className="field-label">每天结束</span>
            <input
              type="time"
              value={formatClock(settings.dayEndMin)}
              onChange={(e) => {
                const v = parseClock(e.target.value);
                if (v != null) onSettingsChange({ dayEndMin: v });
              }}
              disabled={busy}
            />
          </label>
        </div>

        <div className="hotel-box">
          <label className="check-row">
            <input
              type="checkbox"
              checked={!!hotel}
              onChange={(e) => {
                if (e.target.checked) {
                  const base = places[0] ?? { lng: 120.1512, lat: 30.2592 };
                  onSettingsChange({
                    hotel: { name: '住宿点', lng: base.lng, lat: base.lat },
                  });
                } else {
                  onSettingsChange({ hotel: null });
                }
              }}
              disabled={busy}
            />
            <span>每天从住宿点出发并返回</span>
          </label>
          {hotel ? (
            <div className="hotel-fields">
              <input
                type="text"
                value={hotel.name}
                placeholder="住宿点名称"
                onChange={(e) => setHotel({ name: e.target.value })}
                disabled={busy}
              />
              <div className="inline-two">
                <input
                  key={`hotel-lng-${hotel.lng}`}
                  type="text"
                  inputMode="decimal"
                  defaultValue={Number.isFinite(hotel.lng) ? String(hotel.lng) : ''}
                  placeholder="经度"
                  onBlur={(e) => {
                    const v = Number(e.target.value);
                    if (e.target.value.trim() !== '' && isFinite(v) && v >= -180 && v <= 180) setHotel({ lng: v });
                  }}
                  disabled={busy}
                />
                <input
                  key={`hotel-lat-${hotel.lat}`}
                  type="text"
                  inputMode="decimal"
                  defaultValue={Number.isFinite(hotel.lat) ? String(hotel.lat) : ''}
                  placeholder="纬度"
                  onBlur={(e) => {
                    const v = Number(e.target.value);
                    if (e.target.value.trim() !== '' && isFinite(v) && v >= -90 && v <= 90) setHotel({ lat: v });
                  }}
                  disabled={busy}
                />
              </div>
              <p className="hint">不设置时，每天从第一站开始、在最后一站结束（自由起终点）。</p>
            </div>
          ) : (
            <p className="hint">不设置时，每天从第一站开始、在最后一站结束（自由起终点）。</p>
          )}
        </div>
      </section>

      <section className="section">
        <div className="section-title">
          <span>
            地点（{hiddenCount > 0 ? `${visibleCount}/${places.length}` : places.length}）
          </span>
          {!formOpen && (
            <button className="link-btn" onClick={startAdd} disabled={busy}>
              <PlusIcon size={14} /> 添加地点
            </button>
          )}
        </div>

        {hiddenCount > 0 && (
          <div className="visibility-bar">
            <div className="visibility-info">
              <EyeOffIcon size={15} />
              <span>
                已隐藏 {hiddenCount} 个地点，不参与规划与地图显示
              </span>
            </div>
            <div className="visibility-actions">
              <button className="btn btn-sm" onClick={onShowAllPlaces} disabled={busy}>
                全部显示
              </button>
              <button
                className="btn btn-sm btn-primary"
                onClick={onPlan}
                disabled={busy || visibleCount === 0}
                title="按当前显示的地点重新规划路线"
              >
                <TargetIcon size={14} />
                重新规划
              </button>
            </div>
          </div>
        )}

        {formOpen && (
          <div className="place-form" ref={formRef}>
            <div className="place-form-head">
              <div>
                <strong>{editingId ? '编辑地点' : '添加新地点'}</strong>
                <span>{editingId ? '修改后记得保存' : '搜索、地图选点或手动填写坐标'}</span>
              </div>
              <button
                type="button"
                className="icon-btn place-form-close"
                onClick={resetForm}
                disabled={busy}
                title="关闭表单"
                aria-label="关闭表单"
              >
                <CloseIcon size={15} />
              </button>
            </div>

            <div className="form-block">
              <div className="form-block-title">
                <SearchIcon size={14} /> 搜索地点
              </div>
              <div className="search-row">
                <div className="search-input">
                  <SearchIcon size={15} />
                  <input
                    type="text"
                    value={searchQuery}
                    placeholder={providerId === 'offline' ? '离线模式请手动填写或地图选点' : '搜索地点 / 地址'}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void doSearch();
                      }
                    }}
                    disabled={busy || searching}
                  />
                </div>
                <button
                  className="btn btn-sm"
                  onClick={() => void doSearch()}
                  disabled={busy || searching || !searchQuery.trim()}
                >
                  {searching ? '搜索中…' : '搜索'}
                </button>
              </div>
              {searchError && <p className="hint warn">{searchError}</p>}
              {searchResults.length > 0 && (
                <div className="search-results">
                  {searchResults.map((r, i) => (
                    <button key={i} className="search-result" onClick={() => applySearchResult(r)}>
                      <MapPinIcon size={14} />
                      <span>
                        <strong>{r.name}</strong>
                        {r.address && <em>{r.address}</em>}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="form-block">
              <div className="form-block-title">
                <MapPinIcon size={14} /> 基本信息
              </div>
              <label className="field">
                <span className="field-label">名称 *</span>
                <input
                  type="text"
                  value={form.name}
                  placeholder="例如：灵隐寺"
                  onChange={(e) => patchForm({ name: e.target.value })}
                  disabled={busy}
                />
              </label>
              <label className="field">
                <span className="field-label">地址（可选）</span>
                <input
                  type="text"
                  value={form.address}
                  placeholder="街道 / 门牌"
                  onChange={(e) => patchForm({ address: e.target.value })}
                  disabled={busy}
                />
              </label>
            </div>

            <div className={`form-block pick-block${pickMode ? ' is-picking' : ''}`}>
              <div className="form-block-title">
                <LocateIcon size={14} /> 位置
              </div>
              <div className="pick-actions">
                <button
                  type="button"
                  className={`pick-btn${pickMode ? ' is-active' : ''}`}
                  onClick={() => onPickModeChange(!pickMode)}
                  disabled={busy}
                >
                  <MapPinIcon size={17} />
                  <span>
                    <strong>{pickMode ? '请点击地图…' : '在地图上选点'}</strong>
                    <em>{pickMode ? '点击地图任意位置，Esc 取消' : '直观点选，地图实时预览'}</em>
                  </span>
                </button>
                <button
                  type="button"
                  className="pick-btn"
                  onClick={() => void fillWithMyLocation()}
                  disabled={busy || locating}
                >
                  <TargetIcon size={17} />
                  <span>
                    <strong>{locating ? '定位中…' : '使用当前位置'}</strong>
                    <em>一键填入我的坐标</em>
                  </span>
                </button>
              </div>
              <div className="coords-row">
                <label className="field">
                  <span className="field-label">经度</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={form.lng}
                    placeholder="120.000000"
                    onChange={(e) => patchForm({ lng: e.target.value })}
                    disabled={busy}
                  />
                </label>
                <label className="field">
                  <span className="field-label">纬度</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={form.lat}
                    placeholder="30.000000"
                    onChange={(e) => patchForm({ lat: e.target.value })}
                    disabled={busy}
                  />
                </label>
              </div>
              {draftValid ? (
                <div className="coords-status is-ok">
                  <CheckIcon size={13} /> 已选位置 · {draftLng.toFixed(4)}, {draftLat.toFixed(4)}
                </div>
              ) : (
                <div className="coords-status">尚未选择位置，可地图选点、搜索或输入坐标</div>
              )}
            </div>

            <div className="form-block">
              <div className="form-block-title">
                <ClockIcon size={14} /> 到访安排
              </div>
              <div className="form-grid two">
                <label className="field">
                  <span className="field-label">停留时长（分钟）</span>
                  <input
                    type="number"
                    min={0}
                    max={600}
                    step={5}
                    value={form.service}
                    onChange={(e) => patchForm({ service: e.target.value })}
                    disabled={busy}
                  />
                </label>
                <div className="field">
                  <span className="field-label">类型</span>
                  <div className="segmented compact">
                    <button
                      type="button"
                      className={`seg-btn${form.required ? ' is-active' : ''}`}
                      onClick={() => patchForm({ required: true })}
                      disabled={busy}
                    >
                      必去
                    </button>
                    <button
                      type="button"
                      className={`seg-btn${!form.required ? ' is-active' : ''}`}
                      onClick={() => patchForm({ required: false })}
                      disabled={busy}
                    >
                      可选
                    </button>
                  </div>
                </div>
              </div>
              <div className="form-grid two">
                <label className="field">
                  <span className="field-label">最早到达（几点后）</span>
                  <input
                    type="time"
                    value={form.earliest}
                    onChange={(e) => patchForm({ earliest: e.target.value })}
                    disabled={busy}
                  />
                </label>
                <label className="field">
                  <span className="field-label">最晚到达（几点前）</span>
                  <input
                    type="time"
                    value={form.latest}
                    onChange={(e) => patchForm({ latest: e.target.value })}
                    disabled={busy}
                  />
                </label>
              </div>
              <div className="time-presets">
                <button
                  type="button"
                  className="preset-chip"
                  onClick={() => patchForm({ earliest: '', latest: '' })}
                  disabled={busy}
                >
                  不限时间
                </button>
                <button
                  type="button"
                  className="preset-chip"
                  onClick={() => patchForm({ earliest: '09:00', latest: '12:00' })}
                  disabled={busy}
                >
                  上午 9–12 点
                </button>
                <button
                  type="button"
                  className="preset-chip"
                  onClick={() => patchForm({ earliest: '13:00', latest: '18:00' })}
                  disabled={busy}
                >
                  下午 1–6 点
                </button>
                <button
                  type="button"
                  className="preset-chip"
                  onClick={() => patchForm({ latest: '17:00' })}
                  disabled={busy}
                >
                  17 点前到
                </button>
              </div>
              <p className="hint">时间窗留空表示不限；早于「最早到达」到达会自动等待。</p>
            </div>

            <div className="form-block">
              <div className="form-block-title">
                <EditIcon size={14} /> 备注
              </div>
              <label className="field">
                <input
                  type="text"
                  value={form.note}
                  placeholder="门票、预约信息等（可选）"
                  onChange={(e) => patchForm({ note: e.target.value })}
                  disabled={busy}
                />
              </label>
            </div>

            {formError && <p className="form-error">{formError}</p>}

            <div className="form-actions">
              <button className="btn btn-primary form-submit" onClick={submitForm} disabled={busy}>
                <CheckIcon size={15} />
                {editingId ? '保存修改' : '添加到行程'}
              </button>
              <button className="btn" onClick={resetForm} disabled={busy}>
                取消
              </button>
            </div>
          </div>
        )}

        {places.length === 0 && !formOpen && (
          <div className="empty-box">
            <SparkIcon size={20} />
            <p>还没有地点。添加几个想去的地方，或者先加载一份示例行程。</p>
            <button className="btn btn-sm" onClick={onLoadSample} disabled={busy}>
              加载示例行程
            </button>
          </div>
        )}

        <div className="place-list">
          {places.map((p) => {
            const selected = p.id === selectedPlaceId;
            const hidden = !isPlaceEnabled(p);
            return (
              <div
                key={p.id}
                className={`place-card${selected ? ' is-selected' : ''}${hidden ? ' is-hidden' : ''}`}
                onClick={() => onSelectPlace(selected ? null : p.id)}
              >
                <div className="place-main">
                  <div className="place-name">
                    <MapPinIcon size={14} />
                    <span>{p.name}</span>
                    <em className={`tag${p.required ? '' : ' tag-muted'}`}>{p.required ? '必去' : '可选'}</em>
                    {hidden && <em className="tag tag-hidden">已隐藏</em>}
                  </div>
                  {p.address && <div className="place-addr">{p.address}</div>}
                  <div className="place-chips">
                    <span className="chip">
                      <ClockIcon size={12} /> 停留 {p.serviceMin} 分
                    </span>
                    {p.earliestMin != null && (
                      <span className="chip">最早 {formatClock(p.earliestMin)} 后</span>
                    )}
                    {p.latestMin != null && (
                      <span className="chip chip-warn">最晚 {formatClock(p.latestMin)} 前</span>
                    )}
                  </div>
                </div>
                <div className="place-actions">
                  <button
                    className={`icon-btn vis-btn${hidden ? ' is-off' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePlace(p.id);
                    }}
                    disabled={busy}
                    aria-label={hidden ? `显示 ${p.name}` : `隐藏 ${p.name}`}
                    aria-pressed={!hidden}
                    title={hidden ? '显示（参与规划与地图显示）' : '隐藏（不参与规划与地图显示）'}
                  >
                    {hidden ? <EyeOffIcon size={15} /> : <EyeIcon size={15} />}
                  </button>
                  <button
                    className="icon-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      startEdit(p);
                    }}
                    disabled={busy}
                    aria-label={`编辑 ${p.name}`}
                    title="编辑"
                  >
                    <EditIcon size={15} />
                  </button>
                  <button
                    className="icon-btn danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeletePlace(p.id);
                    }}
                    disabled={busy}
                    aria-label={`删除 ${p.name}`}
                    title="删除"
                  >
                    <TrashIcon size={15} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="panel-foot">
        <button
          className="btn btn-primary btn-block"
          onClick={onPlan}
          disabled={busy || visibleCount === 0}
        >
          <TargetIcon size={16} />
          {busy ? '正在规划…' : hasPlan ? '重新规划全部地点' : '开始规划'}
        </button>
      </div>
    </div>
  );
}
