'use strict'
const preview = false
let token

// The public Pages copy has no trading API. Leave registration and login closed.
const publicPages = location.hostname.endsWith('.github.io')
const canConnect = !publicPages && window.top === window && window.isSecureContext
if (publicPages) {
  $('#public-info').hidden = false
} else if (!canConnect) {
  $('#error').textContent = '請直接開啟專用 HTTPS 交易網址'
} else {
  $('#sign-in').disabled = false
  $('#login details').hidden = false
}

async function api(path, body) {
  const response = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET', mode: 'same-origin', referrerPolicy: 'same-origin', redirect: 'error',
    headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
    body: body && JSON.stringify(body), cache: 'no-store',
    signal: AbortSignal.timeout(body ? 60000 : 10000)
  })
  if (response.status === 401 && !busy) location.reload()
  if (response.status >= 500) throw Error('服務尚未就緒或連線異常')
  const result = await response.json()
  if (!response.ok) throw Error(result.error)
  return result
}

function decode(value) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
}

function encode(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function auth(path, body) {
  const response = await fetch('/auth/' + path, {
    method: 'POST', mode: 'same-origin', referrerPolicy: 'same-origin', redirect: 'error', headers: {'Content-Type':'application/json'},
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.error)
  return result
}

async function authenticate(register) {
  const controls = document.querySelectorAll('#login button')
  if (!canConnect || $('#sign-in').disabled) return
  for (const button of controls) button.disabled = true
  $('#error').textContent = ''
  try {
    if (!window.isSecureContext || !window.PublicKeyCredential) throw Error('請在支援 Passkey 的瀏覽器使用 HTTPS 開啟')
    const code = $('#pair').value.trim()
    if (register && !code) throw Error('請先輸入一次性配對碼')
    $('#pair').value = ''
    const {ticket, publicKey} = await auth('options', register ? {action:'register', code} : {action:'login'})
    publicKey.challenge = decode(publicKey.challenge)
    if (register) publicKey.user.id = decode(publicKey.user.id)
    const key = register ? await navigator.credentials.create({publicKey}) : await navigator.credentials.get({publicKey})
    const response = {clientDataJSON:encode(key.response.clientDataJSON)}
    if (register) {
      response.attestationObject = encode(key.response.attestationObject)
    } else {
      response.signature = encode(key.response.signature)
      response.authenticatorData = encode(key.response.authenticatorData)
      response.userHandle = encode(key.response.userHandle)
    }
    const result = await auth('finish', {ticket, credential:{
      id:key.id, rawId:encode(key.rawId), type:key.type, response
    }})
    if (register) {
      $('#login details').open = false
      $('#error').textContent = '註冊完成，請使用 Passkey 登入'
      return
    }
    token = result.token
    await refresh()
    $('#login').hidden = true
    openApp()
    startAlerts()
    setInterval(refresh, 3000)
    document.addEventListener('visibilitychange', refresh)
  } catch (e) {
    token = ''
    $('#error').textContent = e.name === 'NotAllowedError' ? '已取消或未完成 Passkey 驗證' : e.message
  } finally {
    for (const button of controls) button.disabled = false
  }
}

$('#login').onsubmit = event => { event.preventDefault(); authenticate(false) }
$('#register').onclick = () => authenticate(true)
$('#logout').onclick = async () => {
  $('main').hidden = true
  try { await api('logout', {}) } finally { token = ''; location.reload() }
}

// Use fetch for SSE so the Passkey session stays in the Authorization header.
let streamController, lastEvent = ''
function showEvent(item) {
  const list = $('#history')
  if (!lastEvent) list.replaceChildren()
  lastEvent = item.id
  const row = document.createElement('li')
  const text = document.createElement('small')
  text.textContent = item.body
  row.append(new Date(item.at * 1000).toLocaleTimeString('zh-TW'), '  ', item.title, text)
  list.prepend(row)
  if (list.children.length > 50) list.lastChild.remove()
  const alert = document.createElement('button')
  alert.dataset.kind = item.kind.replace(/^pair_/, "")
  const close = document.createElement('span')
  close.textContent = '×'
  alert.append(close, item.title, text.cloneNode(true))
  alert.onclick = () => alert.remove()
  $('#alerts').prepend(alert)
  if (alert.dataset.kind !== 'error') setTimeout(() => alert.remove(), 5500)
}

async function listen() {
  streamController?.abort()
  const controller = streamController = new AbortController()
  const signal = controller.signal
  while (token && !signal.aborted) {
    let timer
    const attempt = new AbortController()
    const stop = () => attempt.abort()
    signal.addEventListener('abort', stop)
    try {
      const headers = {Authorization:'Bearer ' + token, Accept:'text/event-stream'}
      if (lastEvent) headers['Last-Event-ID'] = lastEvent
      timer = setTimeout(stop, 30000)
      const response = await fetch('/api/events', {headers, signal:attempt.signal,
        mode:'same-origin', cache:'no-store', redirect:'error'})
      if (response.status === 401) return
      if (!response.ok) throw Error()
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let pending = ''
      $('#stream-state').textContent = '頁內即時通知已連線'
      while (!signal.aborted) {
        const {done, value} = await reader.read()
        if (done) break
        clearTimeout(timer)
        timer = setTimeout(stop, 35000)
        pending += decoder.decode(value, {stream:true})
        const blocks = pending.split('\n\n')
        pending = blocks.pop()
        for (const block of blocks) {
          if (block.startsWith('data: ')) showEvent(JSON.parse(block.slice(6)))
        }
      }
    } catch {
      // Orders and Telegram continue independently.
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      stop()
    }
    if (!signal.aborted) {
      $('#stream-state').textContent = '頁內通知中斷，正在重連…'
      await new Promise(resolve => setTimeout(resolve, 3000))
    }
  }
}

let pushManager, subscription, pushConfig
const pushRequest = action => api('push', {action, endpoint:subscription?.endpoint})
const pushButtons = document.querySelectorAll('#push-actions button')
function displaySettings(config) {
  pushConfig = config
  const enabled = config.kinds.length > 0
  $('#push-state').textContent = enabled ? '已開啟' : '未開啟'
  $('#subscribe').textContent = enabled ? '儲存設定' : '開啟推播'
  $('#subscribe').disabled = !pushManager
  $('#test-push').disabled = !enabled
  $('#unsubscribe').disabled = !enabled
  $('#clear-push').disabled = !config.count
  if (enabled) {
    for (const box of document.querySelectorAll('#categories input')) box.checked = config.kinds.includes(box.value)
    $('#details').checked = config.details
  }
}

async function pushAction(action) {
  $('#push-result').textContent = ''
  for (const button of pushButtons) button.disabled = true
  try {
    if (action === 'status') {
      if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) {
        const registration = await Promise.race([navigator.serviceWorker.ready,
          new Promise(resolve => setTimeout(resolve, 4000))])
        pushManager = registration?.pushManager
        subscription = await pushManager?.getSubscription()
      }
      if (!pushManager) $('#push-result').textContent = '無法啟用推播，請確認已從主畫面開啟或使用支援的瀏覽器。'
      displaySettings(await pushRequest('status'))
    } else if (action === 'subscribe') {
      const kinds = [...document.querySelectorAll('#categories input:checked')].map(box => box.value)
      if (!kinds.length) throw Error('請至少選擇一種通知')
      if (await Notification.requestPermission() !== 'granted') throw Error('請在系統設定允許通知')
      const key = pushConfig.publicKey
      if (subscription && encode(subscription.options.applicationServerKey) !== key) {
        await subscription.unsubscribe()
        subscription = null
      }
      subscription ??= await pushManager.subscribe({userVisibleOnly:true, applicationServerKey:decode(key)})
      displaySettings(await api('push', {action, subscription:subscription.toJSON(), kinds, details:$('#details').checked}))
      $('#push-result').textContent = '設定已儲存，可以測試推播。'
    } else if (action === 'test') {
      $('#push-result').textContent = '8 秒後推播。測試手錶請現在鎖定 iPhone。'
      displaySettings(await pushRequest(action))
      $('#push-result').textContent = '推播服務已受理，請查看裝置。'
    } else {
      if (action === 'clear' && !confirm('確定關閉所有裝置的背景推播？')) return
      displaySettings(await pushRequest(action))
      await subscription?.unsubscribe()
      subscription = null
      $('#push-result').textContent = '背景推播已關閉。'
    }
  } catch (e) {
    $('#push-result').textContent = e.message || '操作失敗，請重試'
  } finally {
    if (pushConfig) displaySettings(pushConfig)
  }
}

function startAlerts() {
  listen()
  document.addEventListener('visibilitychange', () => { if (!document.hidden && token) listen() })
  $('#notifications').hidden = false
  $('#notifications').onclick = () => {
    $('#preferences').showModal()
    pushAction('status')
  }
  $('#dismiss').onclick = () => $('#preferences').close()
  for (const button of pushButtons) button.onclick = () => pushAction(button.id === 'test-push' ? 'test' :
    button.id === 'clear-push' ? 'clear' : button.id)
}
