self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))

// Network only. Never cache trading state or queue commands for replay.
self.addEventListener('fetch', event => {
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => new Response(
      '<meta charset="utf-8"><meta name="viewport" content="width=device-width"><p>目前離線，無法交易。請恢復連線後重新整理。</p>',
      {headers: {'Content-Type':'text/html; charset=utf-8'}}
    )))
  }
})

self.addEventListener('push', event => {
  const {id, title, body} = event.data.json()
  event.waitUntil(self.registration.showNotification(title, {
    body, tag:id, icon:'./icon-192.png?v=20261231'
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:'window', includeUncontrolled:true})
    const existing = windows.find(w => w.frameType === 'top-level' && w.url.startsWith(self.registration.scope))
    return existing ? existing.focus() : self.clients.openWindow(self.registration.scope)
  })())
})
