/// <reference lib="webworker" />
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';

declare const self: ServiceWorkerGlobalScope;

// 应用壳由 vite-plugin-pwa 注入并预缓存
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => /^dayroute-.*-v\d+$/.test(key)).map((key) => caches.delete(key)),
      ),
    ),
  );
});

// 导航请求：优先网络，离线时回退到缓存的应用壳
registerRoute(
  new NavigationRoute(
    new NetworkFirst({
      cacheName: 'dayroute-navigation',
      networkTimeoutSeconds: 5,
    }),
  ),
);

// 高德/百度/腾讯地图 SDK 脚本：网络优先并缓存，离线时可继续打开已缓存版本
registerRoute(
  ({ url }) =>
    /(^|\.)(webapi\.amap\.com|api\.map\.baidu\.com|map\.qq\.com|mapapi\.qq\.com)$/i.test(url.hostname) &&
    (url.pathname.endsWith('.js') || /\/(maps|api|api\/gljs)$/i.test(url.pathname)),
  new NetworkFirst({ cacheName: 'dayroute-sdk', networkTimeoutSeconds: 6 }),
);

// 地图瓦片：缓存优先，限制数量避免占满空间
registerRoute(
  ({ url }) =>
    /(^|\.)(autonavi\.com|bdimg\.com|gtimg\.com|map\.qq\.com)$/i.test(url.hostname) &&
    /\.(png|jpg|jpeg|webp|pbf)$/i.test(url.pathname),
  new CacheFirst({
    cacheName: 'dayroute-tiles',
    plugins: [new ExpirationPlugin({ maxEntries: 450, purgeOnQuotaError: true })],
  }),
);

// 同源其他静态资源
registerRoute(
  ({ url, request }) => url.origin === self.location.origin && request.mode !== 'navigate',
  new CacheFirst({ cacheName: 'dayroute-assets' }),
);

export {};
