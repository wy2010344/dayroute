import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './styles.css';
import App from './App';

createRoot(document.getElementById('root')!).render(<App />);

// 仅在正式构建且非本地主机时注册 Service Worker，避免本地预览被旧缓存干扰
const IS_LOCAL_HOST =
  typeof location !== 'undefined' &&
  (location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    location.hostname === '[::1]' ||
    location.hostname === '::1');

if ('serviceWorker' in navigator) {
  if (IS_LOCAL_HOST) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((reg) => reg.unregister()));
      if ('caches' in window) {
        caches.keys().then((keys) =>
          keys.filter((k) => k.startsWith('dayroute-')).forEach((k) => caches.delete(k)),
        );
      }
    });
  } else if (import.meta.env.PROD) {
    window.addEventListener('load', () => {
      registerSW({
        immediate: true,
        onRegisterError(err) {
          console.warn('Service worker registration failed:', err);
        },
      });
    });
  }
}
