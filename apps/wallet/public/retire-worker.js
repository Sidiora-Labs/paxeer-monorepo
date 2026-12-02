self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      const workerName = new URL(self.location.href).pathname
        .split('/')
        .pop()
        .replace(/\.js$/, '')
        .toLowerCase();
      await Promise.all(
        names
          .filter((name) => name.toLowerCase().includes(workerName))
          .map((name) => caches.delete(name))
      );
      await self.registration.unregister();
    })()
  );
});
