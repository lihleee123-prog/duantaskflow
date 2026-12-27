/**
 * TaskFlow Service Worker
 * - Precache tài nguyên tĩnh (inject bởi vite-plugin-pwa)
 * - Cache-first cho assets, network-first cho API
 * - Nhận và hiển thị Web Push notifications
 * - Xử lý notification click → mở/focus tab
 */
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst, StaleWhileRevalidate } from 'workbox-strategies';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { ExpirationPlugin } from 'workbox-expiration';

// Inject manifest từ vite-plugin-pwa
precacheAndRoute(self.__WB_MANIFEST || []);
cleanupOutdatedCaches();

// ── Routing strategies ──────────────────────────────────────────────────────

// API calls → Network-first (timeout 10s rồi fallback cache)
registerRoute(
  ({ url }) => url.pathname.startsWith('/api/'),
  new NetworkFirst({
    cacheName: 'taskflow-api-v1',
    networkTimeoutSeconds: 10,
    plugins: [
      new CacheableResponsePlugin({ statuses: [200] }),
      new ExpirationPlugin({ maxEntries: 50, maxAgeSeconds: 5 * 60 }),
    ],
  })
);

// Google Fonts & static CDN → Cache-first
registerRoute(
  ({ url }) =>
    url.origin === 'https://fonts.googleapis.com' ||
    url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'taskflow-fonts-v1',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 20, maxAgeSeconds: 365 * 24 * 60 * 60 }),
    ],
  })
);

// Images → Stale-while-revalidate
registerRoute(
  ({ request }) => request.destination === 'image',
  new StaleWhileRevalidate({
    cacheName: 'taskflow-images-v1',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 60, maxAgeSeconds: 30 * 24 * 60 * 60 }),
    ],
  })
);

// SPA navigation → trả index.html từ precache
registerRoute(
  new NavigationRoute(
    async ({ request }) => {
      try {
        return await fetch(request);
      } catch {
        const cache = await caches.open('workbox-precache-v2-' + self.location.origin);
        const cached = await cache.match('/index.html');
        return cached || Response.error();
      }
    }
  )
);

// ── Web Push ─────────────────────────────────────────────────────────────────

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let data = {};
  try {
    data = event.data.json();
  } catch {
    data = { title: 'TaskFlow', body: event.data.text() };
  }

  const title = data.title || 'TaskFlow';
  const options = {
    body: data.body || '',
    icon: data.icon || '/icons/icon192.png',
    badge: data.badge || '/icons/badge72.png',
    tag: data.tag || 'taskflow-notification',
    renotify: true,
    requireInteraction: data.requireInteraction || false,
    silent: false,
    data: {
      url: data.url || '/',
      taskId: data.taskId || null,
    },
    actions: [
      { action: 'open', title: 'Mở TaskFlow' },
      { action: 'dismiss', title: 'Bỏ qua' },
    ],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'dismiss') return;

  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        // Nếu đã có tab TaskFlow mở → focus
        for (const client of windowClients) {
          const clientUrl = new URL(client.url);
          if (clientUrl.origin === self.location.origin) {
            client.focus();
            client.postMessage({ type: 'NOTIFICATION_CLICK', url: targetUrl });
            return;
          }
        }
        // Chưa có tab → mở tab mới
        return clients.openWindow(targetUrl);
      })
  );
});

// Nhận message từ app để skip waiting ngay (autoUpdate)
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
