/** 地点可见性辅助：隐藏的地点保留在列表中，但不参与规划、不显示在地图 */
import type { Place } from '../types';

export function isPlaceEnabled(p: Place): boolean {
  return p.enabled !== false;
}

export function visiblePlaces(places: Place[]): Place[] {
  return places.filter(isPlaceEnabled);
}
