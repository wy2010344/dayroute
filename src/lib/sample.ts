/** 默认设置与示例行程（杭州两日步行） */

import type { Place, PlanSettings } from '../types';
import { todayISO } from './time';

export function defaultSettings(): PlanSettings {
  return {
    mode: 'walking',
    days: 2,
    startDate: todayISO(),
    dayStartMin: 8 * 60 + 30,
    dayEndMin: 18 * 60 + 30,
    hotel: null,
  };
}

export function samplePlaces(): Place[] {
  return [
    {
      id: 'sample-duanqiao',
      name: '断桥残雪',
      address: '杭州市西湖区北山街',
      lng: 120.1512,
      lat: 30.2592,
      serviceMin: 30,
      earliestMin: null,
      latestMin: null,
      required: true,
      note: '西湖十景之一，适合作为起点',
    },
    {
      id: 'sample-museum',
      name: '浙江省博物馆（孤山馆区）',
      address: '杭州市西湖区孤山路 25 号',
      lng: 120.1421,
      lat: 30.2543,
      serviceMin: 60,
      earliestMin: 9 * 60,
      latestMin: 16 * 60,
      required: true,
    },
    {
      id: 'sample-lingyin',
      name: '灵隐寺',
      address: '杭州市西湖区法云弄 1 号',
      lng: 120.1014,
      lat: 30.2409,
      serviceMin: 90,
      earliestMin: 7 * 60,
      latestMin: 17 * 60,
      required: true,
    },
    {
      id: 'sample-longjing',
      name: '龙井村',
      address: '杭州市西湖区龙井村',
      lng: 120.1227,
      lat: 30.2281,
      serviceMin: 60,
      earliestMin: 9 * 60,
      latestMin: 18 * 60,
      required: false,
      note: '可选：时间充裕时去喝茶',
    },
    {
      id: 'sample-leifeng',
      name: '雷峰塔',
      address: '杭州市西湖区南山路 15 号',
      lng: 120.1487,
      lat: 30.2316,
      serviceMin: 60,
      earliestMin: 8 * 60,
      latestMin: 19 * 60,
      required: true,
    },
    {
      id: 'sample-hefang',
      name: '河坊街',
      address: '杭州市上城区河坊街',
      lng: 120.1695,
      lat: 30.2426,
      serviceMin: 60,
      earliestMin: 10 * 60,
      latestMin: 21 * 60,
      required: true,
    },
  ];
}
