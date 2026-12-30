'use strict'

// This adapter has no credentials, network requests or durable order storage.
const preview = true
const prices = {BTC: 96300, ETH: 3450, SOL: 182, BNB: 665, XRP: 2.12, DOGE: 0.32, '範例幣': 10}
const initial = {
  symbol: 'BTC', period: '1h', direction: 'long', R: '10', priceType: 'market',
  stopLossType: 'percent', stopLossPercent: '2', adjustATR: '2', leverage: '10',
  stopLossMode: 'none', takeProfitR: '3', takeProfitPercent: '50'
}
let draft = JSON.stringify(initial)
window.demoStorage = {
  getItem() { return draft },
  setItem(key, value) { draft = value }
}
let counter = 0
const orders = new Map()

function buildOrder(data, previous) {
  const id = previous?.fields.id || 'DEMO-' + String(++counter).padStart(3, '0')
  const price = prices[data.symbol]
  if (!price) throw Error('模擬版請選擇清單中的幣種')
  const active = data.priceType === 'market'
  const entry = active ? (previous?.fields.averageCost ?? price) : Number(data.targetPrice ?? data.orderPrice)
  const sign = data.direction === 'long' ? 1 : -1
  const round = value => Number(value.toPrecision(8))
  const stop = data.stopLossType === 'percent'
    ? round(entry * (1 - sign * Number(data.stopLossPercent) / 100)) : Number(data.stopLossPrice)
  if (!(stop > 0 && entry > 0) || ((!active || !previous) && sign * (entry - stop) <= 0)) {
    throw Error('請確認進場方向與模擬停損價格')
  }
  const risk = Math.abs(entry - stop)
  const quantity = previous?.fields.quantity ?? round(Number(data.R) / risk)
  const fields = {...data, id, symbol: data.symbol + 'USDT', enableScaling: data.enableScaling ?? false}
  if (active) Object.assign(fields, {averageCost: entry, currentStopLoss: stop, quantity, realizedProfit: 0})
  else Object.assign(fields, {targetPrice: entry, stopLossPrice: stop, plannedQuantity: quantity})
  return {
    fields, price, filled: 0, status: active ? 'active' : 'waiting_entry',
    mode: data.priceType === 'trigger_market' ? '觸價市價' : '限價掛單',
    r: active ? previous?.r ?? 0 : null
  }
}

function saveDemo(data, previous) {
  const order = buildOrder(data, previous)
  orders.set(order.fields.id, order)
  return order
}

const demoPairs = new Map()
function demoPair({action, id, group, data}) {
  if (action === 'cancel' || action === 'close') demoPairs.delete(id)
  else {
    const f = {...demoPairs.get(id)?.fields, ...data}
    id ??= 'PAIR-' + ++counter
    const x = prices[f.long], y = prices[f.short], ratio = x / y
    if (group === 'active') {
      const notional = f.R * 100 / Math.abs(f.SL)
      if (action === 'new') Object.assign(f, {longPrice:x, shortPrice:y, longQty:notional/x, shortQty:notional/y})
    } else if (group === 'alert') f.direction = ratio < f.alert_price ? 'up' : 'down'
    else Object.assign(f, {filled:0, remaining:f.R})
    demoPairs.set(id, {group, id, fields:f, ratio, pnl:0, mfe:0})
  }
  return {message:'模擬操作完成，未送出交易'}
}

async function api(path, body) {
  if (path === 'orders?mode=pair') return {orders:[...demoPairs.values()].reverse(), epoch:'preview', testnet:true}
  if (path === 'command' && body.mode === 'pair') return demoPair(body)
  if (path.startsWith('quote?') && path.includes('&short=')) {
    const q = new URLSearchParams(path.split('?')[1])
    const a = prices[q.get('symbol')], b = prices[q.get('short')]
    return {long:a, short:b, ratio:a/b}
  }
  if (path === 'symbols') return Object.keys(prices)
  if (path.startsWith('quote?')) return {price: prices[new URLSearchParams(path.split('?')[1]).get('symbol')]}
  if (path === 'orders') return {orders: [...orders.values()].reverse(), epoch: 'preview', testnet: true}
  if (path !== 'command') throw Error('不支援此操作')
  const {action, id, data} = body
  if (action === 'new') saveDemo(data)
  else {
    const old = orders.get(id)
    if (!old) throw Error('找不到模擬訂單')
    if (action === 'modify') {
      saveDemo({...old.fields, ...data, symbol: old.fields.symbol.slice(0, -4)}, old)
    } else if (action === 'cancel' || action === 'close') orders.delete(id)
  }
  return {message: {new:'已建立模擬訂單', modify:'已修改模擬訂單', cancel:'已撤銷模擬掛單', close:'已模擬平倉'}[action]}
}

saveDemo({...initial, symbol:'SOL', priceType:'trigger_market', orderPrice:'176', leverage:'5'})
saveDemo({...initial, symbol:'BTC', priceType:'limit', orderPrice:'94100'})
const sample = saveDemo({...initial, symbol:'ETH', direction:'short'})
Object.assign(sample.fields, {averageCost:3500, currentStopLoss:3570, quantity:0.142857})
sample.r = 0.71
$('#logout').textContent = '重置'
refresh().then(openApp)
