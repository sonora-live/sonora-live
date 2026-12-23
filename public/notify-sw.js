// Part of the service worker (workbox.importScripts in vite.config.ts). Android shows a notification only through the
// service worker, and it is told here that somebody tapped it: back to the lesson (src/app/notify.ts).
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((pages) => {
      // (else the one looked at last; or the lesson again, if its page is gone: a phone closes pages it needs room for)
      const page = pages.find((p) => p.url === e.notification.data) ?? pages[0];
      return page ? page.focus() : self.clients.openWindow(e.notification.data);
    }),
  );
});
