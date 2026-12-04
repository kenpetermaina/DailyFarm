import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute, setCatchHandler } from 'workbox-routing';
import { ExpirationPlugin } from 'workbox-expiration';
import { NetworkFirst, StaleWhileRevalidate } from 'workbox-strategies';
import { createSafeReadCacheKey } from './pwa/cache-policy.js';

const SUPABASE_ORIGIN = import.meta.env.VITE_SUPABASE_URL || '';
const NAVIGATION_CACHE = 'dairyfarm-navigation-v1';
const READONLY_CACHE = 'dairyfarm-readonly-v1';
const ACTIVE_CACHES = new Set([NAVIGATION_CACHE, READONLY_CACHE]);
const CACHE_MAX_AGE = 7 * 24 * 60 * 60;

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
clientsClaim();

registerRoute(
  new NavigationRoute(new NetworkFirst({
    cacheName: NAVIGATION_CACHE,
    networkTimeoutSeconds: 3,
    plugins: [
      new CacheableResponsePlugin({ statuses: [200] }),
      new ExpirationPlugin({ maxEntries: 40, maxAgeSeconds: CACHE_MAX_AGE }),
    ],
  })),
);

registerRoute(
  ({ request }) => createSafeReadCacheKey(request, SUPABASE_ORIGIN) !== null,
  new StaleWhileRevalidate({
    cacheName: READONLY_CACHE,
    plugins: [
      {
        cacheKeyWillBeUsed: async ({ request }) => createSafeReadCacheKey(request, SUPABASE_ORIGIN),
      },
      new CacheableResponsePlugin({ statuses: [200] }),
      new ExpirationPlugin({ maxEntries: 500, maxAgeSeconds: CACHE_MAX_AGE }),
    ],
  }),
);

setCatchHandler(async ({ request }) => {
  if (request.destination === 'document') {
    return (await matchPrecache('/offline.html')) || Response.error();
  }
  return Response.error();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(
    names
      .filter((name) => name.startsWith('dairyfarm-') && !ACTIVE_CACHES.has(name))
      .map((name) => caches.delete(name)),
  )));
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('sync', (event) => {
  if (event.tag !== 'dairyfarm-outbox') return;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
    clients.forEach((client) => client.postMessage({ type: 'SYNC_OUTBOX' }));
  }));
});
