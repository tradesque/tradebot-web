'use strict'
const $ = selector => document.querySelector(selector)
let epoch, testnet, tab, selected, items = []
let busy = false, lastSync = 0, refreshing = false

// Keep the original ID for all trading requests. Disambiguate across both tabs.
function displayOrderId(id) {
  if (!/^single_\d{7,}$/.test(id)) return id
  const digits = id.slice(7)
  let length = 6
  while (length < digits.length && items.some(({fields}) =>
    fields.id !== id && fields.id.endsWith(digits.slice(-length)))) length++
  return '#' + digits.slice(-length)
}

function stopDistance(entry, stop) {
  const base = Number(entry), price = Number(stop)
  if (!(base > 0 && price > 0 && Number.isFinite(base) && Number.isFinite(price))) return ''
  return (Math.abs(price - base) / base * 100).toFixed(2) + '%'
}

function symbolLabel(symbol) {
  const label = document.createElement('b')
  label.className = 'order-symbol'
  label.textContent = symbol
  return label
}

function sideBadge(direction) {
  const badge = document.createElement('b')
  badge.className = 'side-badge ' + direction
  badge.textContent = direction === 'long' ? '多' : '空'
  return badge
}

function pnlLabel(value) {
  const label = document.createElement('b')
  label.className = value > 0 ? 'profit' : value < 0 ? 'loss' : ''
  label.textContent = value == null ? '—' : (value > 0 ? '+' : '') + Number(value).toFixed(2) + 'R'
  return label
}

function notice(message) {
  $('#notice').textContent = message
  $('#notice').hidden = !message
}

function show(next, order = null) {
  tab = next
  selected = order
  $('#new').hidden = tab !== 'new'
  $('#orders').hidden = tab === 'new' || !!selected
  $('#edit').hidden = !selected
  if (selected) $('#edit').src = formPath(selected.status === 'active' ? 'active' : 'waiting')
  else $('#edit').removeAttribute('src')
  for (const button of document.querySelectorAll('nav button')) {
    button.setAttribute('aria-current', button.dataset.tab === tab)
  }
  render()
}

function render() {
  if (pairUI.enabled) return
  const list = $('#orders')
  if (list.hidden) return
  const current = items.filter(item => tab === 'active'
    ? item.status === 'active' || (item.status === 'partially_filled' && item.filled > 0)
    : item.status !== 'active')
  if (!current.length) {
    list.textContent = tab === 'active' ? '目前無持倉' : '目前無掛單'
    return
  }
  const buttons = current.map(item => {
    const f = item.fields
    const active = tab === 'active'
    const partial = item.status === 'partially_filled'
    const button = document.createElement('button')
    const title = document.createElement('strong')
    const mode = item.mode === '幣安限價掛單' ? '限價掛單' : item.mode
    title.append(symbolLabel(f.symbol.replace(/USDT$/i, '')), ' ', sideBadge(f.direction))
    if (active) title.append('  ', f.averageCost || '—', '  ', f.leverage + '×')
    else title.append(' · ', mode, '  ', f.targetPrice ?? '—')
    if (item.pending) title.append(' · 撤單核對中')
    const detail = document.createElement('span')
    detail.textContent = active ? '數量 ' + (partial ? item.filled : f.quantity) :
      '已成交 ' + item.filled + ' / ' + f.plannedQuantity
    if (partial && f.remainingQuantity != null) detail.textContent += ' · 未成交 ' + f.remainingQuantity
    const price = document.createElement('span')
    const stop = f.currentStopLoss ?? f.stopLossPrice
    const distance = stopDistance(active ? f.averageCost : f.targetPrice, stop)
    price.textContent = '現價 ' + (item.price || '—') + ' · 停損 ' + (stop ?? '—')
    if (distance) price.append(' · ', distance)
    if (item.r != null) price.append(' · ', pnlLabel(item.r))
    if (String(f.atrCloseExit) === 'true') {
      detail.textContent += ' · ' + f.period + ' 收線' + (f.atrCloseStop != null ? ' ATR ' + f.atrCloseStop : '') +
        ' · 達 ' + f.atrActivationR + 'R 改觸價'
    } else if (Number(f.atrActivationR) > 0) detail.textContent += ' · 達 ' + f.atrActivationR + 'R 啟動 ATR'
    if (String(f.atrAfterTP) === 'true') detail.textContent += ' · TP 成交後啟動 ATR'
    const id = document.createElement('small')
    id.title = f.id
    id.textContent = displayOrderId(f.id) + (item.pending ? '' : partial ? '　管理剩餘掛單 ›' : '　調整 ›')
    if (partial) {
      const badge = document.createElement('b')
      badge.className = 'partial-badge'
      badge.textContent = '部分成交'
      id.className = 'partial-footer'
      id.append(badge)
    }
    button.append(title, detail, price, id)
    button.disabled = item.pending
    button.onclick = () => { notice(''); show(tab, item) }
    return button
  })
  list.replaceChildren(...buttons)
}

let refreshPending = false
async function refresh() {
  if (!preview && (!token || (epoch && document.hidden))) return
  if (refreshing) { refreshPending = true; return }
  refreshing = true
  try {
    const pair = pairUI.enabled
    const result = await api(pair ? 'orders?mode=pair' : 'orders')
    if (pair !== pairUI.enabled) return
    if (epoch && epoch !== result.epoch) {
      lastSync = 0
      $('#sync').textContent = '已斷線'
      notice('Bot 已重啟，請重新登入')
      return
    }
    epoch = result.epoch
    testnet = result.testnet
    $('#env').textContent = preview ? '模擬版' : testnet ? '測試網' : 'live'
    $('#env').classList.toggle('live', !testnet)
    lastSync = Date.now()
    $('#sync').textContent = preview ? '不會送單' : '已同步'
    if (pair) return pairUI.update(result.orders)
    const changed = JSON.stringify(items) !== JSON.stringify(result.orders)
    items = result.orders
    if (changed) render()
  } catch (e) {
    lastSync = 0
    $('#sync').textContent = '資料可能過期'
    if (!epoch) throw e
  } finally {
    refreshing = false
    if (refreshPending) {
      refreshPending = false
      refresh()
    }
  }
}

function formParams() {
  if (!selected) return {}
  return {...selected.fields, displayId: displayOrderId(selected.fields.id)}
}
let marketRequest
function loadSymbols() {
  marketRequest ??= api('symbols')
  return marketRequest
}
async function symbolResponse() {
  const symbols = await loadSymbols()
  return {json: () => symbols.filter(s => /[^A-Z0-9]/.test(s))}
}

async function submitForm(raw, source) {
  if (pairUI.enabled || busy || source !== $(selected ? '#edit' : '#new').contentWindow) return
  if (raw === 'cancelOperation') return show(tab)
  if (raw === 'cancelSingleOrder') return show('waiting')
  if (!preview && (!navigator.onLine || Date.now() - lastSync > 10000)) {
    notice('資料未同步，未送單。請確認連線後再試。')
    return
  }
  const data = Object.fromEntries(new URLSearchParams(raw))
  let action = 'new'
  if (selected) {
    if ((data.id || data.closeOrder || data.cancelOrder) !== selected.fields.id) return
    action = data.closeOrder ? 'close' : data.cancelOrder ? 'cancel' : 'modify'
    delete data.id
  } else {
    const type = {market:'市價', limit:'限價掛單', trigger_market:'觸價市價'}[data.priceType]
    const entry = data.priceType === 'market' ? '' : ' ' + data.orderPrice
    const stop = data.stopLossType === 'percent' ? data.stopLossPercent + '%' : data.stopLossPrice
    const target = data.enableFixedR === 'true' ? data.fixedR : data.takeProfitR
    const usesAtr = data.enableATRBreakeven === 'true' || ![data.enableFixedR, data.enableBreakeven, data.enableTrailing].includes('true')
    const takeProfit = Number(target) > 0 ? '停利 ' + target + 'R × ' + (data.takeProfitPercent || 100) + '%' : usesAtr ? '純 ATR 出場（不掛 TP）' : '未設 R 倍數停利'
    const atr = data.atrCloseExit === 'true' ? ' · ATR 達 ' + data.atrActivationR + 'R 前看 ' + data.period + ' 收線，達標後觸價'
      : Number(data.atrActivationR) > 0 ? ' · 達 ' + data.atrActivationR + 'R 啟動 ATR'
      : data.atrAfterTP === 'true' ? ' · TP 成交後啟動 ATR' : ''
    if (!confirm([preview ? '模擬下單' : testnet ? '測試網下單' : 'live 下單', data.symbol + ' ' +
      (data.direction === 'long' ? '【多】' : '【空】') + ' ' + data.leverage + '×',
      type + entry, '風險 ' + data.R + ' USDT · 停損 ' + stop, takeProfit + atr].join('\n'))) return
  }
  busy = true
  for (const el of document.querySelectorAll('iframe, nav, #logout, #switcher')) el.inert = true
  notice('處理中，請勿重複送出…')
  try {
    const result = await api('command', {action, epoch, nonce: crypto.randomUUID(),
      id: selected?.fields.id, revision: selected?.revision, data})
    await refresh()
    show(action === 'new' ? (data.priceType === 'market' ? 'active' : 'waiting') : tab)
    notice(result.message.replace(/single_\d+/g, displayOrderId))
  } catch (e) {
    notice(preview ? e.message : e.message + '。如已送出，請先查核交易所狀態，勿重送。')
  } finally {
    busy = false
    for (const el of document.querySelectorAll('iframe, nav, #logout, #switcher')) el.inert = false
  }
}

function openApp() {
  $('main').hidden = false
  show('new')
  $('#new').src = formPath('new')
}

function formPath(name) {
  return './' + name + (document.documentElement.hasAttribute('data-static') ? '.html' : '')
}

$('#logout').onclick = () => location.reload()
for (const button of document.querySelectorAll('nav button')) {
  button.onclick = () => { notice(''); if (pairUI.enabled) pairUI.show(button.dataset.tab); else show(button.dataset.tab); refresh() }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js')
