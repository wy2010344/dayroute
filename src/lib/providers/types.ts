/** 地图与路线服务适配层接口：高德 / 百度 / 离线估算共用 */

import type {
  LatLng,
  LegResult,
  Place,
  PlanResult,
  ProviderId,
  SearchResult,
  Theme,
  TravelMode,
} from '../../types';

export interface MapCallbacks {
  onSelectPlace(placeId: string): void;
  /** 地图选点（已转换为 GCJ-02） */
  onPickPoint(point: LatLng): void;
}

export interface DraftPoint {
  lng: number;
  lat: number;
  label?: string;
}

export interface MapUpdateData {
  places: Place[];
  plan: PlanResult | null;
  selectedPlaceId: string | null;
  pickMode: boolean;
  hotel: { name: string; lng: number; lat: number } | null;
  mode: TravelMode;
  myLocation: LatLng | null;
  /** 正在添加/编辑地点的坐标预览（地图上显示临时标记） */
  draftPoint?: DraftPoint | null;
}

export interface MapAdapter {
  mount(container: HTMLElement, callbacks: MapCallbacks, theme: Theme): Promise<void>;
  update(data: MapUpdateData): void;
  fit(data: MapUpdateData): void;
  /** 将视野移动到指定坐标（定位当前位置时使用） */
  focus(point: LatLng, zoom?: number): void;
  setTheme(theme: Theme): void;
  destroy(): void;
}

export interface GeoService {
  readonly providerId: ProviderId;
  search(query: string): Promise<SearchResult[]>;
  getLeg(from: LatLng, to: LatLng, mode: TravelMode): Promise<LegResult>;
}
