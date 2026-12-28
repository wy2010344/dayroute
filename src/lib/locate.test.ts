import { afterEach, describe, expect, it, vi } from 'vitest';
import { locateCurrentPosition } from './locate';
import { wgs84ToGcj02 } from './coords';

describe('定位当前位置', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('成功时把 WGS-84 坐标转换为 GCJ-02', async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (ok: (pos: any) => void) =>
          ok({ coords: { longitude: 120.15, latitude: 30.25 } }),
      },
    });
    const point = await locateCurrentPosition();
    const expected = wgs84ToGcj02(120.15, 30.25);
    expect(point.lng).toBeCloseTo(expected.lng, 6);
    expect(point.lat).toBeCloseTo(expected.lat, 6);
  });

  it('权限被拒绝时返回可读的中文错误', async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (_ok: unknown, fail: (err: any) => void) => fail({ code: 1 }),
      },
    });
    await expect(locateCurrentPosition()).rejects.toThrow('定位权限被拒绝');
  });

  it('浏览器不支持定位时明确报错', async () => {
    vi.stubGlobal('navigator', {});
    await expect(locateCurrentPosition()).rejects.toThrow('当前浏览器不支持定位');
  });
});
