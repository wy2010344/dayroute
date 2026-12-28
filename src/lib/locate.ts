/** 浏览器定位：WGS-84 转 GCJ-02，统一给地图与重排使用 */

import type { LatLng } from '../types';
import { wgs84ToGcj02 } from './coords';

export function locateCurrentPosition(timeoutMs = 10000): Promise<LatLng> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      reject(new Error('当前浏览器不支持定位'));
      return;
    }
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      reject(new Error('定位需要 HTTPS 或 localhost 环境'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const gcj = wgs84ToGcj02(pos.coords.longitude, pos.coords.latitude);
        resolve({ lng: gcj.lng, lat: gcj.lat });
      },
      (err) => {
        const messages: Record<number, string> = {
          1: '定位权限被拒绝，请在浏览器设置中允许获取位置',
          2: '暂时无法获取当前位置，请检查系统定位服务',
          3: '定位超时，请重试',
        };
        reject(new Error(messages[err.code] || err.message || '定位失败'));
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 },
    );
  });
}
