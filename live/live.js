'use strict'
const preview = false
let token
const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches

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
  if (response.status === 401 && !busy) {
    // The installed app can resume with an expired in-memory session.
    // Never retry an initial login failure or a deliberate logout.
    returnToLogin(installed && !!epoch && path !== 'logout')
  }
  if (response.status >= 500) throw Error('服務尚未就緒或連線異常')
  const result = await response.json()
  if (!response.ok) throw Error(result.error)
  return result
}

// Only a foreground return or an explicit visit can extend a session.
let renewing = false
async function renewSession() {
  if (renewing || !token || document.hidden || $('main').hidden) return
  renewing = true
  try {
    await api('session/renew', {})
  } catch (error) {
    if (token && !document.hidden && !$('main').hidden && !busy) {
      notice('登入期限未確認，請檢查連線後再點「下單」')
    }
  } finally {
    renewing = false
  }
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

// Remember only a public credential identifier after a successful ceremony.
// Never expose the owner's ID through the public options endpoint.
const hintName = 'tradesque.passkey.id'
function rememberPasskey(id) {
  try {
    if (localStorage.getItem(hintName) === '!' && id) return
    if (id) localStorage.setItem(hintName, id)
    else localStorage.removeItem(hintName)
  } catch { /* Private browsing may disable storage. */ }
}

function preferPasskey(publicKey) {
  if (publicKey.allowCredentials?.length) return false
  try {
    const id = localStorage.getItem(hintName)
    if (!id || !/^[A-Za-z0-9_-]{2,1364}$/.test(id)) return false
    publicKey.allowCredentials = [{type:'public-key', id:decode(id)}]
    publicKey.hints = ['client-device']
    return true
  } catch { return false }
}

function returnToLogin(reverify = false) {
  history.replaceState({...history.state, manualLogin:!reverify}, '')
  location.reload()
}

let autoRequest
async function authenticate(register, automatic = false) {
  let preferred = false
  const controls = document.querySelectorAll('#login button')
  if (!canConnect || $('#sign-in').disabled) return
  cancelScheduledLogin()
  autoRequest?.abort()
  autoRequest = null
  const request = automatic ? new AbortController() : null
  if (automatic) autoRequest = request
  else for (const button of controls) button.disabled = true
  $('#error').textContent = ''
  $('#login-status').textContent = automatic ? '正在準備自動登入…' : ''
  try {
    if (!window.isSecureContext || !window.PublicKeyCredential) throw Error('請在支援 Passkey 的瀏覽器使用 HTTPS 開啟')
    const code = register ? $('#pair').value.trim() : ''
    if (register && !code) throw Error('請先輸入一次性配對碼')
    if (register) $('#pair').value = ''
    else $('#login details').open = false
    const {ticket, publicKey} = await auth('options', register ? {action:'register', code} : {action:'login'})
    if (request?.signal.aborted) return
    if (automatic && document.hidden) {
      scheduleLogin()
      return
    }
    if (automatic) $('#login-status').textContent = '正在要求通行密鑰。若未出現系統視窗，請點上方按鈕。'
    publicKey.challenge = decode(publicKey.challenge)
    if (register) publicKey.user.id = decode(publicKey.user.id)
    else preferred = preferPasskey(publicKey)
    const key = register ? await navigator.credentials.create({publicKey})
      : await navigator.credentials.get({publicKey, signal:request?.signal})
    if (request?.signal.aborted) return
    // Once the user has verified, finish this ceremony before accepting another.
    autoRequest = null
    for (const button of controls) button.disabled = true
    const response = {clientDataJSON:encode(key.response.clientDataJSON)}
    if (register) {
      response.attestationObject = encode(key.response.attestationObject)
    } else {
      response.signature = encode(key.response.signature)
      response.authenticatorData = encode(key.response.authenticatorData)
      if (!key.response.userHandle?.byteLength) {
        // Some authenticators omit the handle for a targeted request. Keep
        // discovery enabled here so the server can still verify the handle.
        if (preferred) rememberPasskey('!')
        preferred = false
        throw Error('此裝置需要選擇帳號，請再按一次「使用 Passkey 登入」')
      }
      response.userHandle = encode(key.response.userHandle)
    }
    const result = await auth('finish', {ticket, credential:{
      id:key.id, rawId:encode(key.rawId), type:key.type, response
    }})
    rememberPasskey(encode(key.rawId))
    preferred = false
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
    document.addEventListener('visibilitychange', renewSession)
    window.addEventListener('pageshow', event => { if (event.persisted) renewSession() })
    window.addEventListener('focus', renewSession)
    for (const button of document.querySelectorAll('#switcher button, nav [data-tab="new"]')) {
      button.addEventListener('click', renewSession)
    }
  } catch (e) {
    if (request?.signal.aborted) return
    token = ''
    if (automatic && ['NotAllowedError', 'AbortError', 'SecurityError'].includes(e.name)) {
      $('#error').textContent = '請點選「使用 Passkey 登入」繼續'
      return
    }
    if (preferred) rememberPasskey(null)
    $('#error').textContent = e.name === 'NotAllowedError' ? '已取消或未完成 Passkey 驗證' : e.message
  } finally {
    if (request === autoRequest) autoRequest = null
    if (!request?.signal.aborted) {
      $('#login-status').textContent = ''
      for (const button of controls) button.disabled = false
    }
  }
}

$('#sign-in').onclick = () => authenticate(false)
$('#login details').ontoggle = event => {
  const container = $('#pair-controls')
  container.replaceChildren()
  if (!event.target.open || !canConnect) return
  cancelScheduledLogin()
  autoRequest?.abort()
  $('#login-status').textContent = ''
  container.append($('#pair-template').content.cloneNode(true))
  $('#register').onclick = () => authenticate(true)
  $('#pair').onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing) authenticate(true)
  }
}
$('#logout').onclick = async () => {
  $('main').hidden = true
  try { await api('logout', {}) } finally { token = ''; returnToLogin() }
}

// Use fetch for SSE so the Passkey session stays in the Authorization header.
let streamController, lastEvent = ''
let historyRequest = 0, historyCursor = null
const historyIds = new Set()

// 只轉換舊通知的報表行，保留成交價、數量和原始紀錄。
const reportNumber = new Intl.NumberFormat('en-US', {
  useGrouping:false, minimumFractionDigits:2, maximumFractionDigits:2
})
function notificationBody(item) {
  if (!['exit', 'pair_exit'].includes(item.kind)) return item.body
  return item.body
    .replace(/^手續費 (-?[\d.]+) USDT（開 [^\n]+）$/gm,
      (_, fee) => '手續費 ' + reportNumber.format(fee) + ' USDT')
    .replace(/^(已實現損益|淨損益) (-?[\d.]+) USDT（(?:淨 R )?(-?[\d.]+)R）$/gm,
      (_, label, value, r) => label + ' ' + reportNumber.format(value) + ' USDT（' + reportNumber.format(r) + 'R）')
}

function addHistory(item, newest) {
  if (historyIds.has(item.id)) return
  historyIds.add(item.id)
  const list = $('#history')
  const row = document.createElement('li')
  const stamp = document.createElement('time')
  const date = new Date(item.at * 1000)
  stamp.dateTime = date.toISOString()
  stamp.textContent = date.toLocaleString('zh-TW', {hour12:false})
  const heading = document.createElement('strong')
  heading.textContent = item.title
  const body = document.createElement('small')
  for (const line of notificationBody(item).split('\n')) {
    if (body.childNodes.length) body.append('\n')
    const amount = /^(?:已實現損益|淨損益) (-?[0-9.]+) USDT/.exec(line)
    if (!amount || !Number(amount[1])) {
      body.append(line)
      continue
    }
    const value = document.createElement('span')
    value.className = Number(amount[1]) > 0 ? 'profit' : 'loss'
    value.textContent = line
    body.append(value)
  }
  row.dataset.id = item.id
  row.dataset.kind = item.kind.replace(/^pair_/, '')
  row.append(stamp, heading, body)
  if (newest) list.prepend(row)
  else list.append(row)
  if (list.childElementCount > 1000) {
    historyIds.delete(list.lastChild.dataset.id)
    list.lastChild.remove()
  }
}

async function loadHistory(older = false) {
  const request = ++historyRequest
  const more = $('#older-events')
  const state = $('#log-state')
  if (!older) {
    historyIds.clear()
    historyCursor = null
    $('#history').replaceChildren()
    more.hidden = true
  }
  state.textContent = '讀取中…'
  more.disabled = true
  try {
    const result = await api('events?history=1' + (historyCursor ? '&before=' + encodeURIComponent(historyCursor) : ''))
    if (request !== historyRequest) return
    for (const event of result.events) addHistory(event, false)
    historyCursor = result.before
    more.hidden = !historyCursor
    more.textContent = '載入更多'
    state.textContent = result.storageError ? '主機儲存異常，紀錄可能不完整' :
      historyIds.size ? '保留最近 ' + result.limit.toLocaleString('zh-TW') + ' 筆 · 依裝置時間顯示' : '尚無通知'
  } catch {
    if (request !== historyRequest) return
    state.textContent = '無法取得通知紀錄'
    more.textContent = '重試'
    more.hidden = false
  } finally {
    if (request === historyRequest) more.disabled = false
  }
}

function notificationTab(history) {
  $('#log-tab').setAttribute('aria-pressed', history)
  $('#settings-tab').setAttribute('aria-pressed', !history)
  $('#log-panel').hidden = !history
  $('#settings-panel').hidden = history
  $('#preferences').scrollTop = 0
  if (history) loadHistory()
  else pushAction('status')
}

function showEvent(item) {
  lastEvent = item.id
  if ($('#preferences').open && !$('#log-panel').hidden) {
    addHistory(item, true)
    if ($('#log-state').textContent === '尚無通知') $('#log-state').textContent = '依裝置時間顯示'
  }
  const text = document.createElement('small')
  text.textContent = notificationBody(item)
  const alert = document.createElement('button')
  alert.dataset.kind = item.kind.replace(/^pair_/, "")
  const close = document.createElement('span')
  close.textContent = '×'
  alert.append(close, item.title, text)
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
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !token) return
    listen()
    if ($('#preferences').open && !$('#log-panel').hidden) loadHistory()
  })
  $('#notifications').hidden = false
  $('#notifications').onclick = () => {
    $('#preferences').showModal()
    notificationTab(true)
  }
  $('#log-tab').onclick = () => notificationTab(true)
  $('#settings-tab').onclick = () => notificationTab(false)
  $('#older-events').onclick = () => loadHistory(!!historyCursor)
  $('#preferences').onclose = () => {
    historyRequest++
    historyIds.clear()
    $('#history').replaceChildren()
  }
  $('#dismiss').onclick = () => $('#preferences').close()
  for (const button of pushButtons) button.onclick = () => pushAction(button.id === 'test-push' ? 'test' :
    button.id === 'clear-push' ? 'clear' : button.id)
}

// A Home Screen app may have separate storage from Safari. Wait for its
// first visible frame rather than requesting credentials during startup.
let loginFrame
function cancelScheduledLogin() {
  window.removeEventListener('pageshow', scheduleLogin)
  document.removeEventListener('visibilitychange', scheduleLogin)
  cancelAnimationFrame(loginFrame)
}

function scheduleLogin() {
  cancelScheduledLogin()
  if (document.hidden) {
    document.addEventListener('visibilitychange', scheduleLogin)
    return
  }
  loginFrame = requestAnimationFrame(() => {
    if (document.hidden) return scheduleLogin()
    if (!token && !$('#login details').open) authenticate(false, true)
  })
}

if (canConnect && window.PublicKeyCredential) {
  if (history.state?.manualLogin) {
    history.replaceState({...history.state, manualLogin:false}, '')
  } else {
    let known = false
    try { known = !!localStorage.getItem(hintName) } catch { /* Optional hint. */ }
    if (installed || known) {
      if (document.readyState === 'complete') scheduleLogin()
      else window.addEventListener('pageshow', scheduleLogin, {once:true})
    }
  }
}
