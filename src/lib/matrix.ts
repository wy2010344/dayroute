/** 构建地点间出行时间/距离矩阵（带缓存与并发控制） */

import type { LatLng, ProviderId, TravelMode } from '../types';
import { legCache, legKey } from './cache';
import { offlineLeg } from './geo';
import type { GeoService } from './providers/types';
import type { TravelLookup } from './solver';

export interface MatrixOptions {
  providerId: ProviderId;
  service: GeoService;
  points: LatLng[];
  mode: TravelMode;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

export interface MatrixResult {
  travel: TravelLookup;
  failed: number;
}

const keyOf = (p: LatLng) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`;
const pairKey = (i: number, j: number) => `${i}>${j}`;

function makeLookup(
  index: Map<string, number>,
  dur: number[][],
  dist: number[][],
  paths: Map<string, LatLng[]>,
): TravelLookup {
  const idxOf = (p: LatLng): number => {
    const found = index.get(keyOf(p));
    if (found == null) throw new Error('坐标不在路线矩阵中');
    return found;
  };
  return {
    durationMin: (a, b) => dur[idxOf(a)][idxOf(b)],
    distanceMeters: (a, b) => dist[idxOf(a)][idxOf(b)],
    path: (a, b) => paths.get(pairKey(idxOf(a), idxOf(b))) ?? null,
  };
}

export async function buildTravelMatrix(opts: MatrixOptions): Promise<MatrixResult> {
  const { providerId, service, points, mode } = opts;
  const coords: LatLng[] = [];
  const index = new Map<string, number>();
  for (const p of points) {
    const k = keyOf(p);
    if (!index.has(k)) {
      index.set(k, coords.length);
      coords.push({ lng: p.lng, lat: p.lat });
    }
  }
  const n = coords.length;
  const dur: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const dist: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const paths = new Map<string, LatLng[]>();

  const apply = (
    i: number,
    j: number,
    durationSec: number,
    distanceMeters: number,
    pathIJ: LatLng[],
    pathJI: LatLng[],
  ) => {
    const minutes = Math.max(0, durationSec) / 60;
    const meters = Math.max(0, distanceMeters);
    dur[i][j] = dur[j][i] = minutes;
    dist[i][j] = dist[j][i] = meters;
    paths.set(pairKey(i, j), pathIJ);
    paths.set(pairKey(j, i), pathJI);
  };

  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) pairs.push([i, j]);
  }
  const total = pairs.length;

  // 离线估算无需异步请求
  if (providerId === 'offline') {
    for (const [i, j] of pairs) {
      const leg = offlineLeg(coords[i], coords[j], mode);
      const path = leg.path.length ? leg.path : [coords[i], coords[j]];
      apply(i, j, leg.durationSeconds, leg.distanceMeters, path, path.slice().reverse());
    }
    opts.onProgress?.(total, total);
    return { travel: makeLookup(index, dur, dist, paths), failed: 0 };
  }

  let failed = 0;
  let attempted = 0;
  let succeeded = 0;
  let lastError: unknown = null;
  let cursor = 0;
  let done = 0;

  const worker = async (): Promise<void> => {
    while (true) {
      if (opts.signal?.aborted) throw new DOMException('已取消', 'AbortError');
      const idx = cursor++;
      if (idx >= pairs.length) break;
      const [i, j] = pairs[idx];
      const from = coords[i];
      const to = coords[j];
      const kIJ = legKey(providerId, mode, from, to);
      const kJI = legKey(providerId, mode, to, from);
      const cachedIJ = legCache.get(kIJ);
      const cachedJI = cachedIJ ? null : legCache.get(kJI);

      if (cachedIJ || cachedJI) {
        const leg = (cachedIJ ?? cachedJI)!;
        const basePath = leg.path.length ? leg.path : [from, to];
        const pathIJ = cachedIJ ? basePath : basePath.slice().reverse();
        const pathJI = cachedIJ ? basePath.slice().reverse() : basePath;
        if (!cachedIJ) legCache.set(kIJ, { ...leg, path: pathIJ });
        if (!cachedJI) legCache.set(kJI, { ...leg, path: pathJI });
        apply(i, j, leg.durationSeconds, leg.distanceMeters, pathIJ, pathJI);
      } else {
        attempted++;
        try {
          const leg = await service.getLeg(from, to, mode);
          const path = leg.path.length ? leg.path : [from, to];
          const rev = path.slice().reverse();
          legCache.set(kIJ, { ...leg, path });
          legCache.set(kJI, { ...leg, path: rev });
          apply(i, j, leg.durationSeconds, leg.distanceMeters, path, rev);
          succeeded++;
          lastError = null;
        } catch (err) {
          if (opts.signal?.aborted) throw new DOMException('已取消', 'AbortError');
          failed++;
          lastError = err;
          // 连续失败（例如 Key 无效、配额耗尽）时直接失败，避免空等 N² 次请求
          if (attempted >= 3 && succeeded === 0) throw err;
          const est = offlineLeg(from, to, mode);
          const path = est.path.length ? est.path : [from, to];
          apply(i, j, est.durationSeconds, est.distanceMeters, path, path.slice().reverse());
        }
      }
      done++;
      opts.onProgress?.(done, total);
    }
  };

  const workerCount = Math.min(2, pairs.length || 1);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (failed > 0 && succeeded === 0 && attempted > 0) {
    throw lastError ?? new Error('路线服务不可用');
  }
  return { travel: makeLookup(index, dur, dist, paths), failed };
}
