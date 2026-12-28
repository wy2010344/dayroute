/** 根据配置创建地图适配器与路线服务 */

import type { ProviderConfig, ProviderId } from '../../types';
import { SvgMapAdapter } from '../map/SvgMap';
import { AmapGeo, AmapMapAdapter } from './amap';
import { BaiduGeo, BaiduMapAdapter } from './baidu';
import { OfflineGeo } from './offline';
import { TencentGeo, TencentMapAdapter } from './tencent';
import type { GeoService, MapAdapter } from './types';

export function createGeoService(providerId: ProviderId, config: ProviderConfig): GeoService {
  if (providerId === 'amap') {
    const key = config.amapKey.trim();
    if (!key) throw new Error('请先在设置中填写高德 JS API Key');
    return new AmapGeo(key, config.amapSecurityCode.trim());
  }
  if (providerId === 'baidu') {
    const ak = config.baiduAk.trim();
    if (!ak) throw new Error('请先在设置中填写百度地图 AK');
    return new BaiduGeo(ak);
  }
  if (providerId === 'tencent') {
    const key = config.tencentKey.trim();
    if (!key) throw new Error('请先在设置中填写腾讯地图 Key');
    return new TencentGeo(key);
  }
  return new OfflineGeo();
}

export function createMapAdapter(providerId: ProviderId, config: ProviderConfig): MapAdapter {
  if (providerId === 'amap') {
    const key = config.amapKey.trim();
    if (!key) throw new Error('请先在设置中填写高德 JS API Key');
    return new AmapMapAdapter(key, config.amapSecurityCode.trim());
  }
  if (providerId === 'baidu') {
    const ak = config.baiduAk.trim();
    if (!ak) throw new Error('请先在设置中填写百度地图 AK');
    return new BaiduMapAdapter(ak);
  }
  if (providerId === 'tencent') {
    const key = config.tencentKey.trim();
    if (!key) throw new Error('请先在设置中填写腾讯地图 Key');
    return new TencentMapAdapter(key);
  }
  return new SvgMapAdapter();
}

export type { GeoService, MapAdapter } from './types';
