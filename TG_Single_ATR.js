// 共用於單幣新單、掛單和持倉修改。只送出目前模式可見的條件。
const atrExit = (() => {
    const field = id => document.getElementById(id);
    const active = !!field('atrModeInputs');
    const tp = field(active ? 'takeProfitR_atr' : 'takeProfitR');
    const percent = field('takeProfitPercent');
    const exit = field('atrExitMode');
    const start = field('atrAfterTP');
    const threshold = field('atrActivationR');
    const close = field('atrCloseExit');
    const period = field('period');
    const interval = () => period ? period.value : field('atrPeriod').textContent;
    const closeExit = () => !threshold.disabled && close.checked;
    const afterFill = start.querySelector('[value="true"]');
    let preferredStart = 'false';

    function restore(target, timing, activation, mode, closeEnabled) {
        close.checked = String(closeEnabled) === "true";
        exit.value = mode || (Number(target) > 0 ? 'tp' : 'atr');
        preferredStart = Number(activation) > 0 ? 'r' : timing;
        threshold.value = activation || '';
        update();
    }

    function update() {
        const atr = active ? isATRMode : ['none', 'atr_breakeven'].includes(field('stopLossMode').value);
        const combined = active ? field('atrBreakevenEnabled').checked : field('stopLossMode').value === 'atr_breakeven';
        const withTp = atr && exit.value === 'tp';
        const share = Number(percent.value);
        const canWait = combined && withTp && share > 0 && share < 100;
        field('atrExitGroup').hidden = field('atrStartGroup').hidden = !atr;
        tp.disabled = atr && !withTp;
        tp.closest('.form-group').hidden = tp.disabled;
        percent.disabled = !withTp;
        field('tpPercentGroup').style.display = withTp ? 'block' : 'none';
        afterFill.hidden = afterFill.disabled = !canWait;
        start.disabled = !atr;
        start.value = preferredStart === 'true' && !canWait ? 'false' : preferredStart;
        close.disabled = threshold.disabled = field('atrThresholdGroup').hidden = !atr || start.value !== 'r';
        field('atrCloseHint').textContent = '達標前看 ' + interval() + ' 收線，多單收低、空單收高才出場。達標後觸線即出場。';
        field('tpRemainder').textContent = !(share > 0 && share <= 100) ? '停利比例須大於 0 且不超過 100%'
            : share === 100 ? '達標時全部停利' : '剩餘 ' + Number((100 - share).toFixed(8)) + '% 由 ATR 管理';
    }

    function validate() {
        update();
        let error;
        if (!percent.disabled && !(Number(tp.value) > 0)) error = '請輸入大於 0 的 TP 目標 R';
        else if (!percent.disabled && !(Number(percent.value) > 0 && Number(percent.value) <= 100)) error = '停利比例須大於 0 且不超過 100%';
        else if (!threshold.disabled && !(Number(threshold.value) > 0)) error = '請輸入大於 0 的 ATR 啟動 R';
        if (error) alert(error);
        return !error;
    }

    const afterTP = () => !start.disabled && start.value === 'true';
    const activation = () => threshold.disabled ? '0' : threshold.value;
    start.addEventListener('change', () => { preferredStart = start.value; update(); });
    exit.addEventListener('change', update);
    percent.addEventListener('input', update);
    if (period) period.addEventListener("change", update);
    return {closeExit, restore, update, validate, afterTP, activation,
        target: () => tp.disabled ? '0' : tp.value || '0',
        preference: () => preferredStart,
        summary: () => start.disabled ? '' : '\n' + (tp.disabled ? '純 ATR 出場 · ' : '') +
            (afterTP() ? 'TP 成交後啟動 ATR' : threshold.disabled ? '立即啟動 ATR' : '達 ' + activation() + 'R 啟動 ATR') +
            (closeExit() ? '（達標前看 ' + interval() + ' 收線，達標後觸價）' : '')
    };
})();
