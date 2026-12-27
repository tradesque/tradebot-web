// Network only. Never cache trading state or queue commands for replay.
self.addEventListener('fetch', event => {
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => new Response(
      '<meta charset="utf-8"><meta name="viewport" content="width=device-width"><p>目前離線，無法交易。請恢復連線後重新整理。</p>',
      {headers: {'Content-Type':'text/html; charset=utf-8'}}
    )))
  }
})
