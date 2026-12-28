/** 离线估算服务：不依赖任何地图 Key，用直线距离 × 绕行系数 ÷ 平均速度估算 */

import type { GeoService } from './types';
import { offlineLeg } from '../geo';

export class OfflineGeo implements GeoService {
  readonly providerId = 'offline' as const;

  async search(_query: string): Promise<[]> {
    return [];
  }

  async getLeg(from: Parameters<GeoService['getLeg']>[0], to: Parameters<GeoService['getLeg']>[1], mode: Parameters<GeoService['getLeg']>[2]) {
    return offlineLeg(from, to, mode);
  }
}
