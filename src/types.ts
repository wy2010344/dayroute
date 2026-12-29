/** 全局共享类型定义 */

export type TravelMode = 'walking' | 'cycling';

export type ProviderId = 'offline' | 'amap' | 'baidu' | 'tencent';

export type Theme = 'dark' | 'light';

export interface LatLng {
  lng: number;
  lat: number;
}

/** 地点（坐标统一存 GCJ-02，展示时按 provider 转换） */
export interface Place extends LatLng {
  id: string;
  name: string;
  address?: string;
  /** 停留/办事时长（分钟） */
  serviceMin: number;
  /** 最早开始时间（分钟，自 00:00 起）；null 表示不限 */
  earliestMin: number | null;
  /** 最晚到达时间（分钟，自 00:00 起）；null 表示不限 */
  latestMin: number | null;
  /** 必去 / 可选 */
  required: boolean;
  /** 是否显示并参与规划；false 表示已隐藏（保留在地点列表，不参与规划、不显示在地图） */
  enabled?: boolean;
  note?: string;
}

export interface ProviderConfig {
  amapKey: string;
  amapSecurityCode: string;
  baiduAk: string;
  tencentKey: string;
}

export interface PlanSettings {
  mode: TravelMode;
  days: number;
  /** 出发日期 YYYY-MM-DD */
  startDate: string;
  dayStartMin: number;
  dayEndMin: number;
  /** 住宿点：设置后每天从住宿点出发并返回；null 表示自由起终点 */
  hotel: (LatLng & { name: string }) | null;
}

export interface StopVisit {
  placeId: string;
  /** 到达时刻（分钟，浮点） */
  arrivalMin: number;
  waitMin: number;
  serviceStartMin: number;
  departureMin: number;
  /** 从上一站（或当天起点）到本站的耗时与距离 */
  travelMin: number;
  travelMeters: number;
  /** 到本站这一段的实际出发坐标（重排后可能不是上一站）；null 表示自由起点 */
  legFrom?: LatLng | null;
  status: 'pending' | 'done' | 'skipped';
}

export interface DayPlan {
  stops: StopVisit[];
  /** 当天实际起点（住宿点 / 重排时的当前位置）；null 表示从第一站自由开始 */
  startAt: LatLng | null;
  /** 当天终点（住宿点）；null 表示自由终点 */
  endAt: LatLng | null;
  /** 从最后一站返回当天终点的耗时/距离；自由终点为 0 */
  returnMin: number;
  returnMeters: number;
  finishMin: number;
  totalMeters: number;
  totalTravelMin: number;
  totalWaitMin: number;
}

export interface UnassignedPlace {
  placeId: string;
  reason: 'time-window' | 'capacity' | 'optional';
}

export interface PlanResult {
  mode: TravelMode;
  days: DayPlan[];
  unassigned: UnassignedPlace[];
  totalMeters: number;
  totalTravelMin: number;
  generatedAt: number;
}

export interface LegResult {
  distanceMeters: number;
  durationSeconds: number;
  path: LatLng[];
}

export interface SearchResult extends LatLng {
  name: string;
  address?: string;
}

/** 一条独立的规划任务：地点、设置与方案互不影响 */
export interface PlanTask {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  places: Place[];
  settings: PlanSettings;
  plan: PlanResult | null;
}

export interface AppState {
  version: 2;
  tasks: PlanTask[];
  activeTaskId: string;
  providerId: ProviderId;
  providerConfig: ProviderConfig;
  theme: Theme;
}
