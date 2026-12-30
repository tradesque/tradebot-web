'use strict'

const pairUI = (() => {
  const panel = $('#pair-panel'), form = $('#pair-form'), list = $('#pair-list')
  const field = name => form.elements.namedItem(name)
  const value = name => field(name).value
  const num = name => Number(value(name))
  const base = name => value(name).trim().toUpperCase()
  const fmt = x => x == null ? '—' : String(Number(Number(x).toPrecision(10)))
  const levels = ['SL','TP','preservePercent','savePercent','trailingCondition','trailingAmount']
  const sizes = ['RPercent','R','Leverage']
  const modes = {market:'立即市價', book_slices:'第一檔分批', trigger_market:'觸價雙腿市價'}
  const titles = {new:'多空下單', waiting:'多空掛單', active:'多空持倉', alert:'到價提醒'}
  let page, editing, rows = [], quote, quoteKey, symbols = [], debounce, loading = false
  const key = () => JSON.stringify([base('long'), base('short')])
  const isAlert = () => page === 'alert'
  const partial = () => editing?.group === 'waiting' && editing.fields.filled > 0

  function toggle(pair) {
    if (busy || pair === !panel.hidden) return
    $('#single-tab').setAttribute('aria-pressed', !pair)
    $('#pair-tab').setAttribute('aria-pressed', pair)
    $('[data-tab=alert]').hidden = !pair
    notice('')
    panel.hidden = !pair
    lastSync = 0
    if (pair) {
      for (const el of document.querySelectorAll('iframe, #orders')) el.hidden = true
      selected = null
      rows = []
      open('new')
      loadSymbols().then(names => {
        symbols = names
        $('#pair-symbols').replaceChildren(...names.map(s => new Option(s, s)))
        requestQuote()
      }).catch(() => notice('幣種清單暫不可用，請重新登入'))
    } else {
      show('new')
    }
    refresh()
  }

  function visible(name, on, fixed = false) {
    const el = field(name)
    el.parentElement.hidden = !on
    el.disabled = !on || fixed
  }

  function layout() {
    const alert = isAlert(), active = page === 'active', locked = partial()
    const pending = value('mode') !== 'market'
    for (const name of ['long','short']) visible(name, true, !!editing)
    $('#pair-flip').hidden = !!editing
    visible('mode', !alert && !active, !!editing)
    visible('limitOrderPrice', !alert && !active && pending, locked)
    for (const name of sizes) visible(name, !alert, active || locked)
    visible('sign', active)
    for (const name of ['SL','TP','strategy']) visible(name, !alert, locked)
    for (const name of levels.slice(2)) {
      const type = name.startsWith('trailing') ? 't' : 'b'
      visible(name, !alert && value('strategy').includes(type), locked)
    }
    visible('memo', alert)
    visible('alert_price', alert)
    $('#pair-save').hidden = locked
    $('#pair-save').textContent = alert ? '建立提醒' : editing ? '儲存修改' : pending ? '建立多空掛單' : '確認多空下單'
    $('#pair-remove').hidden = !editing
    $('#pair-remove').textContent = active ? '兩腳平倉' : '撤銷未成交餘量'
    const sl = Math.abs(percent('SL'))
    const margin = num('R') * 200 / sl / num('Leverage')
    $('#pair-estimate').textContent = !alert && !active && margin > 0 && Number.isFinite(margin)
      ? '雙腿估算保證金 ' + margin.toFixed(2) + ' USDT · 單腳名目 ' + (num('R') * 100 / sl).toFixed(2) + ' USDT' : ''
    $('#pair-hint').textContent = alert ? '依建立時比價決定穿越方向，觸發一次後移除。背景提醒請在通知勾選「比價到價」。'
      : locked ? '已部分成交，僅能撤銷剩餘掛單。'
      : active ? (editing?.fields.preserved ? '保本已觸發，修改設定不會重設觸發狀態。' : '變更停損或停利可能立即觸發兩腳平倉。')
      : !pending ? '兩腳同批送市價單，實際成交請分別核對。' : value('mode') === 'book_slices' ? '第一檔可成交比價達標後分批進場。'
      : '最後成交比價達標後，兩腳同批送出市價單，成交價可能不同。'
  }

  function percent(name) {
    if (field(name).disabled && !partial()) return 0
    const sign = name === 'SL' && page === 'active' ? num('sign') : name === 'SL' ? -1 : 1
    const raw = sign * num(name)
    const old = editing?.fields
    if (old && old.RPercent === num('RPercent') && raw === Number(fmt(old[name] / old.RPercent))) return old[name]
    return Number((raw * num('RPercent')).toFixed(3))
  }

  function resetQuote() {
    quote = quoteKey = null
    $('#pair-ratio').textContent = '—'
    $('#pair-prices').textContent = '請選擇兩個不同幣種'
    clearTimeout(debounce)
    debounce = setTimeout(requestQuote, 300)
  }

  async function requestQuote() {
    const a = base('long'), b = base('short'), query = key()
    if (panel.hidden || form.hidden || document.hidden || loading || a === b ||
        !symbols.includes(a) || !symbols.includes(b)) return
    loading = true
    try {
      const result = await api('quote?' + new URLSearchParams({symbol:a, short:b}))
      if (query !== key()) return
      quoteKey = query
      quote = result
      $('#pair-ratio').textContent = fmt(result.ratio)
      $('#pair-prices').textContent = a + ' ' + fmt(result.long) + ' / ' + b + ' ' + fmt(result.short)
    } catch {
      if (key() === query) {
        quote = null
        $('#pair-ratio').textContent = '—'
        $('#pair-prices').textContent = '報價暫不可用'
      }
    } finally {
      loading = false
      if (key() !== query) requestQuote()
    }
  }

  function open(next, order = null) {
    page = next
    editing = order
    form.hidden = !order && !['new','alert'].includes(page)
    list.hidden = !!order || page === 'new'
    $('#pair-title').textContent = (order ? '調整' : '') + titles[page]
    $('#pair-back').hidden = !order
    for (const el of document.querySelectorAll('nav button')) el.setAttribute('aria-current', el.dataset.tab === page)
    form.reset()
    if (order) {
      const f = order.fields
      for (const name of ['long','short','mode','limitOrderPrice',...sizes]) {
        if (f[name] != null) field(name).value = f[name]
      }
      field('sign').value = f.SL < 0 ? '-1' : '1'
      for (const name of levels) field(name).value = fmt(Math.abs(f[name] / f.RPercent))
      field('strategy').value = (f.preservePercent ? 'b' : '') + (f.trailingCondition ? 't' : '')
    } else if (preview) {
      for (const [name, v] of Object.entries({long:'BTC', short:'ETH', R:10, RPercent:2, Leverage:5, TP:3})) field(name).value = v
    }
    panel.scrollTop = 0
    resetQuote()
    layout()
    renderList()
  }

  function renderList() {
    if (list.hidden) return
    const current = rows.filter(r => r.group === page)
    if (!current.length) {
      list.textContent = '目前沒有' + titles[page]
      return
    }
    list.replaceChildren(...current.map(row => {
      const f = row.fields
      const button = document.createElement('button')
      const line = (...parts) => {
        const span = document.createElement('span')
        span.append(...parts)
        button.append(span)
      }
      button.append(sideBadge('long'), ' ', symbolLabel(f.long), ' / ',
        sideBadge('short'), ' ', symbolLabel(f.short), '　', modes[f.mode] || '')
      line('目前比價 ' + fmt(row.ratio))
      if (row.group === 'alert') {
        line((f.direction === 'up' ? '向上' : '向下') + '穿越 ' + f.alert_price + '　' + f.memo)
      } else {
        if (row.group === 'active') {
          line('多 ' + f.longQty + ' × ' + f.longPrice + '　空 ' + f.shortQty + ' × ' + f.shortPrice)
          line('浮動 ', pnlLabel(row.pnl == null ? null : (row.pnl / f.RPercent).toFixed(2)),
            '　MFE ' + (row.mfe == null ? '—' : (row.mfe / f.RPercent).toFixed(2) + 'R'))
        } else line('目標 ≤ ' + f.limitOrderPrice + '　已成交 / 剩餘 ' + fmt(f.filled) + ' / ' + fmt(f.remaining) + ' USDT')
        line('風險 ' + f.R + ' USDT　' + f.Leverage + '×　SL ' + fmt(f.SL / f.RPercent) + 'R　TP ' + fmt(f.TP / f.RPercent) + 'R')
      }
      line(row.id + '　' + (row.locked || (isAlert() ? '刪除提醒 ›' : '調整 ›')))
      button.disabled = !!row.locked
      button.onclick = () => {
        if (isAlert()) send('cancel', row)
        else open(row.group, row)
      }
      return button
    }))
  }

  function params() {
    const data = {}
    if (!editing) {
      data.long = base('long')
      data.short = base('short')
      if (!symbols.includes(data.long) || !symbols.includes(data.short) || data.long === data.short) throw Error('請選兩個不同的有效幣種')
    }
    if (isAlert()) {
      if (!(num('alert_price') > 0)) throw Error('提醒比價須大於零')
      return {...data, alert_price:num('alert_price'), memo:value('memo')}
    }
    if (!editing) data.mode = value('mode')
    if (page !== 'active') {
      for (const name of sizes) {
        if (!(num(name) > 0)) throw Error('請確認風險、槓桿及 1R 比例')
        data[name] = num(name)
      }
      if (value('mode') !== 'market') {
        if (!(num('limitOrderPrice') > 0)) throw Error('掛單比價須大於零')
        data.limitOrderPrice = num('limitOrderPrice')
      }
    }
    for (const name of levels) {
      data[name] = percent(name)
      if (!field(name).disabled && !data[name] && !(page === 'active' && name === 'SL')) throw Error('請確認 R 數，換算後不可為零')
    }
    if (data.SL >= data.TP || (data.preservePercent && data.savePercent >= data.preservePercent) ||
        (data.trailingCondition && data.preservePercent >= data.trailingCondition)) throw Error('請確認停損、停利及保本啟動順序')
    return data
  }

  async function send(action, row = editing) {
    if (busy) return
    if (!preview && (!navigator.onLine || Date.now() - lastSync > 10000)) return notice('資料尚未同步，請稍後再試')
    let data = {}
    try {
      if (['new','modify'].includes(action)) data = params()
    } catch (e) { return notice(e.message) }
    const group = row?.group || (isAlert() ? 'alert' : data.mode === 'market' ? 'active' : 'waiting')
    const f = {...row?.fields, ...data}
    const verb = action === 'close' ? '兩腳市價平倉' : action === 'cancel' ? (group === 'alert' ? '刪除提醒' : '撤銷未成交餘量')
      : action === 'modify' ? '儲存修改' : group === 'alert' ? '新增提醒' : modes[f.mode]
    const lines = [(preview ? '模擬' : testnet ? '測試網' : 'live') + ' · ' + verb, '【多】' + f.long + ' ／ 【空】' + f.short]
    if (row) lines.push('編號 ' + row.id)
    if (group === 'alert') lines.push('提醒比價 ' + f.alert_price)
    if (group === 'waiting') {
      lines.push('掛單比價 ≤ ' + f.limitOrderPrice)
      if (action !== 'cancel' && quote && quoteKey === key() && quote.ratio <= f.limitOrderPrice) lines.push('目前比價已達標，可能立即成交')
    }
    if (group !== 'alert' && action !== 'cancel') {
      lines.push('風險 ' + f.R + ' USDT · ' + f.Leverage + '× · 1R = ' + f.RPercent + '%',
        'SL ' + f.SL + '% · TP ' + f.TP + '%')
      if (f.preservePercent) lines.push('保本 ' + f.preservePercent + '% → ' + f.savePercent + '%')
      if (f.trailingCondition) lines.push('移動 ' + f.trailingCondition + '% · 回吐 ' + f.trailingAmount + '%')
    }
    if (!confirm(lines.join('\n'))) return
    if (!preview && (!navigator.onLine || Date.now() - lastSync > 10000)) {
      notice('確認已逾時，請核對最新資料後再操作')
      refresh()
      return
    }
    busy = true
    const controls = [panel, $('nav'), $('#switcher'), $('#logout')]
    controls.forEach(el => el.inert = true)
    notice('處理中，請勿重複送出…')
    try {
      const result = await api('command', {mode:'pair', group, action, data, epoch, nonce:crypto.randomUUID(),
        id:row?.id, revision:row?.revision})
      rows = []
      open(group)
      notice(result.message)
    } catch (e) {
      notice(e.message + (preview ? '' : '。請核對狀態，勿重複送單。'))
    } finally {
      busy = false
      controls.forEach(el => el.inert = false)
      refresh()
    }
  }

  $('#pair-tab').onclick = () => toggle(true)
  $('#single-tab').onclick = () => toggle(false)
  $('#pair-back').onclick = () => open(page)
  $('#pair-remove').onclick = () => send(page === 'active' ? 'close' : 'cancel')
  $('#pair-flip').onclick = () => {
    const old = value('long')
    field('long').value = value('short')
    field('short').value = old
    field('limitOrderPrice').value = field('alert_price').value = ''
    resetQuote()
  }
  form.oninput = e => {
    if (['long','short'].includes(e.target.name)) resetQuote()
    layout()
  }
  form.onsubmit = e => { e.preventDefault(); if (!partial()) send(editing ? 'modify' : 'new') }
  setInterval(requestQuote, 3000)
  return {get enabled() { return !panel.hidden }, show:open, update(result) {
    if (JSON.stringify(rows) !== JSON.stringify(result)) {
      rows = result
      renderList()
    }
  }}
})()
