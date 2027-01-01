// Service worker: shows phone / computer notifications from Tech Fusion, even when the website is closed.
// It does nothing else (no offline copies), so the website is always the latest version.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { /* not ours: show the plain message below */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Tech Fusion', {
    body: d.body || 'You have an update. Tap to open.',
    icon: '/icons/icon-192.png',
    tag: d.tag || undefined,
    renotify: Boolean(d.tag),
    data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  let url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin);
  if (url.origin !== self.location.origin) url = new URL('/', self.location.origin);
  e.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Reuse the same page if it is open, so a half-filled form on another page is never lost.
    const clean = (p) => p.replace(/\.html$/, '');
    const same = pages.find((c) => clean(new URL(c.url).pathname) === clean(url.pathname) && !new URL(c.url).searchParams.has('new'));
    if (same) {
      try {
        await same.focus();
        const moved = await same.navigate(url.href);
        if (moved) return;
      } catch (err) { /* open a new window instead */ }
    }
    await self.clients.openWindow(url.href);
  })());
});
