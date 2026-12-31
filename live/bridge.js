if (window === window.top) location.replace("./")

// Keep the existing forms and their validation in isolated documents.
window.Telegram = {WebApp: {
  ready() {}, expand() {}, sendData(raw) { parent.submitForm(raw, window) }
}}

document.addEventListener('DOMContentLoaded', async () => {
  for (const input of document.querySelectorAll('input[type=number]')) {
    if (input.id !== 'fixedStopLossR') input.inputMode = 'decimal'
  }
  document.addEventListener('submit', e => e.preventDefault())
  const symbol = document.querySelector('#symbol')
  const stop = document.querySelector('#stopLossPrice, #stopLossPriceInput')
  const stopType = document.querySelector('#stopLossType, #stopLossInputType')
  const priceType = document.querySelector('#priceType')
  const entry = document.querySelector('#orderPrice, #targetPrice')
  const distance = document.createElement('small')
  distance.id = 'stopDistance'
  distance.setAttribute('aria-live', 'polite')
  stop.after(distance)
  let marketPrice
  function showDistance() {
    const base = priceType?.value === 'market' ? marketPrice
      : entry ? entry.value : document.querySelector('#averageCost').textContent
    distance.textContent = stopType.value === 'price' ? parent.stopDistance(base, stop.value) : ''
  }
  stop.addEventListener('input', showDistance)
  entry?.addEventListener('input', showDistance)
  stopType.addEventListener('change', showDistance)
  priceType?.addEventListener('change', showDistance)
  document.querySelector('#orderPriceGroup button')?.addEventListener('click', showDistance)
  window.addEventListener('load', showDistance)
  if (!symbol) {
    const leverage = document.querySelector("select#leverage")
    const fields = parent.formParams()
    const value = fields.leverage
    if (fields.remainingQuantity != null) {
      document.querySelector('h2').textContent = '單幣 · 部分成交'
      document.querySelector('#targetPrice').readOnly = true
      document.querySelector('.btn-danger').textContent = '撤銷未成交餘量'
      const info = document.querySelector('.info-group')
      for (const [label, value] of [['已成交', fields.quantity], ['成交均價', fields.averageCost],
                                    ['未成交', fields.remainingQuantity]]) {
        const name = document.createElement('div')
        name.className = 'info-label'
        name.textContent = label
        const amount = document.createElement('div')
        amount.className = 'info-value'
        amount.textContent = value
        info.append(name, amount)
      }
    }
    if (leverage && value && ![...leverage.options].some(o => o.value === String(value))) {
      leverage.add(new Option(value + "x", value))
    }
    return
  }
  for (const id of ["orderPrice", "stopLossPrice", "stopLossPercent"]) {
    document.getElementById(id).addEventListener("input", updateValidationInfo)
  }
  symbol.autocapitalize = 'characters'
  const output = document.createElement('output')
  symbol.after(output)
  const list = document.createElement('datalist')
  list.id = 'symbols'
  symbol.after(list)
  symbol.setAttribute('list', list.id)
  const name = () => symbol.value.trim().toUpperCase()
  function resetQuote() {
    output.textContent = ''
    marketPrice = undefined
    showDistance()
  }
  symbol.addEventListener('input', resetQuote)
  const markets = new Set()
  let running = false
  async function update() {
    const code = name()
    if (running || document.hidden || window.frameElement.hidden) return
    if (!code || !markets.has(code)) {
      output.textContent = code ? '請確認標的代號' : ''
      return
    }
    running = true
    try {
      const result = await parent.api('quote?symbol=' + encodeURIComponent(code))
      if (code !== name()) return
      marketPrice = result.price
      output.textContent = code + '  ·  ' + marketPrice
      showDistance()
    } catch {
      if (code !== name()) return
      resetQuote()
      output.textContent = '報價暫不可用'
    } finally { running = false }
  }
  try {
    const names = await parent.loadSymbols()
    for (const name of names) {
      markets.add(name)
      list.append(new Option(name, name))
    }
    let debounce
    symbol.addEventListener('input', () => {
      clearTimeout(debounce)
      debounce = setTimeout(update, 300)
    })
    document.querySelector('#chineseSymbolSelect').addEventListener('change', () => {
      resetQuote()
      update()
    })
    setTimeout(update, 0)
    setInterval(update, 3000)
  } catch { output.textContent = '幣種清單暫不可用，請重新登入' }
})
