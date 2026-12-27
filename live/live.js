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
