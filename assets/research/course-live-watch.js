(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const integer = new Intl.NumberFormat('zh-CN');
  const names = {death_cross: '闭合死叉', golden_cross: '闭合金叉', negative_contraction: '负柱连续收窄',
    vwap_reclaimed: '收回均价', vwap_lost: '跌破均价', top_divergence: '顶背离观察',
    bottom_divergence: '底背离观察', higher_high_less_volume: '价创新高、量减'};
  const states = {blocked: '待核', waiting: '等待触发', setup: '形态观察', trigger_confirmed: '分时规则确认',
    resonance_confirmed: '共振规则确认', invalidated: '信号已失效'};
  const qualities = {amount_over_volume: '成交额÷股数', typical_price_proxy: '典型价估算',
    amount_volume_mismatch: '量额不一致', missing_session_prefix: '分时缺口'};
  const attempts = {waiting: '等待首根', pending: '待到达或待核', unavailable: '本轮未取得'};
  const chipReasons = {missing_anchor: '价格基准待核', missing_history: '日线历史不足',
    basis_mismatch: '价基准不一致', missing_quote: '报价缺失', stale_quote: '报价过期'};
  const time = value => typeof value === 'string' ? value.slice(5, 19).replace('T', ' ') : '待核';
  const date = value => typeof value === 'string' && value.length >= 10 ? value.slice(0, 10) : '待核';
  const num = (value, places = 2) => Number.isFinite(value) ? value.toFixed(places) : '待核';
  const shares = value => Number.isFinite(value) ? `${integer.format(value)} 股` : '量待核';
  const counts = (x, y) => Number.isInteger(x) && Number.isInteger(y) ? `${integer.format(x)} / ${integer.format(y)}` : '待核';
  const periodName = value => value === '1m' ? '1 分钟' : '5 分钟';
  const shortTime = value => value ? value.slice(11, 16) : '待观察';
  const change = value => Number.isFinite(value) ? `${value > 0 ? '+' : ''}${num(value)}%` : '涨跌待核';
  let state = null, transportOkay = false, pending = null, timer, minutePage = 0, chipPage = 0;

  function node(tag, text) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    return el;
  }
  function cell(title, ...lines) {
    const td = node('td', title);
    td.append(...lines.filter(Boolean).map(line => node('small', line)));
    return td;
  }
  function dataRow(cells, current = false) {
    const tr = node('tr');
    tr.dataset.current = String(current);
    tr.append(...cells);
    return tr;
  }
  function empty(columns, message) {
    const content = cell(message);
    content.colSpan = columns;
    content.className = 'empty';
    return dataRow([content]);
  }
  function metric(title, value) {
    const out = node('div');
    out.append(node('dt', title), node('dd', value));
    return out;
  }
  function age(value) {
    return (Date.now() - Date.parse(value)) / 1000;
  }
  function within(value, seconds) {
    const elapsed = age(value);
    return elapsed >= -1 && elapsed < seconds;
  }
  function shanghaiSession() {
    const local = new Date(Date.now() + 8 * 60 * 60 * 1000);
    const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
    return local.getUTCDay() > 0 && local.getUTCDay() < 6 &&
      ((minute >= 570 && minute <= 690) || (minute >= 780 && minute <= 900));
  }
  const collectorHealthy = () => transportOkay && state.phase !== 'stopped' && within(state.heartbeatAt, 40);
  const liveMinute = (row, view) => collectorHealthy() && state.phase === 'session' && shanghaiSession() &&
    view?.current && within(view.data?.closedAt, row.period === '1m' ? 60 : 300);
  const match = (row, filter) => `${row.code} ${row.name}`.toLowerCase().includes(filter.trim().toLowerCase());
  const gate = value => value === true ? '通过' : value === false ? '未过' : '待核';

  function minuteRow(row) {
    const obs = row.observation?.data;
    const signal = row.signal?.data;
    const current = liveMinute(row, row.observation);
    const signalCurrent = liveMinute(row, row.signal);
    const timing = current ? '当期闭合' : !collectorHealthy() ? '采集未连接' : state.phase === 'disk_paused' ? '采集已暂停' :
      state.phase !== 'session' ? '盘外快照' : attempts[row.observation?.status] || '等待核验';
    const w = obs?.deathWatch;
    const g = signal?.gates;
    return dataRow([
      cell(row.name, `${row.code} · ${periodName(row.period)}`),
      cell(timing, `闭合 ${time(obs?.closedAt)}`, `接收 ${time(obs?.receivedAt)}`,
        row.expectedClosedAt && !current ? `应到 ${time(row.expectedClosedAt)}` : null),
      cell(`柱 ${num(obs?.hist, 4)} · 收 ${num(obs?.close)}`,
        `DIF ${num(obs?.dif, 4)} · DEA ${num(obs?.dea, 4)}`,
        `${shares(obs?.volume)} · 量比 ${num(obs?.volumeRatio20)}`,
        `均价 ${num(obs?.vwap, 3)} · ${qualities[obs?.vwapQuality] || '待核'}`),
      w ? cell(`死叉 ${shortTime(w.at)}`, `缩柱 ${shortTime(w.contractionAt)} · 金叉 ${shortTime(w.goldenAt)}`,
        w.averageEvent ? `${names[w.averageEvent.kind]} ${shortTime(w.averageEvent.at)}` : null,
        w.priorGoldenAt ? `${shortTime(w.priorGoldenAt)} 金叉后再死叉` : null) : cell(obs?.closedAt ? '无当日可核死叉' : '待核'),
      cell(g ? `日 ${gate(g.day)} · 周 ${gate(g.week)} · 月 ${gate(g.month)}` : '背景待核',
        `确认周期 ${gate(g?.confirmation)} · 板块 ${gate(g?.sector)}`,
        states[signal?.state] ? `${signalCurrent ? '' : '非当前 · '}${states[signal.state]}` : '分时规则待核',
        [obs, signal].some(item => item?.compute?.backend === 'cpu_fallback') ? 'MACD · 有 CPU 回退' :
          [obs, signal].every(item => item?.compute?.backend === 'cuda' && item.compute.kernelLaunches > 0) ? 'MACD · CUDA' : null,
        signal?.closedAt !== obs?.closedAt ? `规则依据 ${time(signal?.closedAt)}` : null)
    ], !!current);
  }

  function pageRows(rows, page, size, stem) {
    const max = Math.max(0, Math.ceil(rows.length / size) - 1);
    const index = Math.min(max, Math.max(page, 0));
    $(`${stem}page`).textContent = rows.length ? `${index + 1} / ${max + 1} 页 · ${rows.length} 条` : '0 条';
    $(`${stem}prev`).disabled = index === 0;
    $(`${stem}next`).disabled = index === max;
    return [rows.slice(index * size, (index + 1) * size), index];
  }

  function renderMinutes() {
    const period = $('period').value;
    const rows = state.streams.filter(row => (period === 'all' || row.period === period) && match(row, $('minute-query').value));
    const [rank, index] = pageRows(rows, minutePage, 12, 'minute-');
    minutePage = index;
    $('minutes').replaceChildren(...(rank.length ? rank.map(minuteRow) : [empty(5, '没有匹配的分时记录')]));
  }

  function renderEvents() {
    const rows = state.recent.map(row => dataRow([cell(row.name, row.code), cell(periodName(row.period)),
      cell(time(row.closedAt), `接收 ${time(row.receivedAt)}`),
      cell(row.events.map(e => names[e] || e).join('、') || states[row.state] || '待核') ]));
    $('events').replaceChildren(...(rows.length ? rows : [empty(4, '尚无前瞻事件记录')]));
  }

  function renderChips() {
    const market = state.market;
    const useQuotes = collectorHealthy() && state.phase === 'session' && shanghaiSession() && market?.sessionPacket && !state.marketError;
    const current = row => useQuotes && row.quoteCurrent && within(row.quoteReceivedAt, 30);
    const comparable = row => current(row) && row.chipCurrent && row.fullWindow;
    const admitted = row => comparable(row) && row.chipBand;
    const scope = $('chip-scope').value;
    const all = (market?.tracking || []).filter(row => match(row, $('chip-query').value) &&
      (scope === 'all' || (scope === 'band' ? admitted(row) : !comparable(row))));
    const [rank, index] = pageRows(all, chipPage, 12, 'chip-');
    chipPage = index;
    const label = row => admitted(row) ? '当前区间通过' : comparable(row) ? '区间未过' :
      row.chipCurrent && current(row) ? '窗口不足 · 待核' : Number.isFinite(row.chipEstimate) ?
        '历史估算 / 待核' : chipReasons[row.chipState] || '筹码待核';
    $('market-line').textContent = market ? `最近采集 ${time(market.receivedAt)} · 原名单 ${market.tracking.length} 只 · 历史日线 ${date(market.dailyAsOf)}` : '等待市场快照';
    $('chips').replaceChildren(...(rank.length ? rank.map(row => dataRow([
      cell(row.name, row.code), cell(`${num(row.price)} 元 · ${change(row.changePct)}`,
        `${current(row) ? '当期' : '历史 / 待核'} ${time(row.quoteReceivedAt)}`),
      cell(Number.isFinite(row.chipEstimate) ? `${num(row.chipEstimate)}%` : '待核'),
      cell(date(row.chipHistory)), cell(label(row))], !!admitted(row))) :
      [empty(5, market ? '没有符合当前筛选的名单记录' : '正在等待可核行情') ]));
  }

  function render() {
    if (!state) return;
    $('board').hidden = false;
    $('phase').textContent = state.phase === 'stopped' ? '采集已停止' : !collectorHealthy() ? '心跳已中断 · 历史记录' :
      state.phase === 'disk_paused' ? '磁盘空间不足 · 暂停采集' : state.phase === 'session' ? '盘中观察时段' : '等待交易时段 · 盘外快照';
    const cover = p => counts(state.streams.filter(row => row.period === p && liveMinute(row, row.observation) && liveMinute(row, row.signal)).length,
      state.streams.filter(row => row.period === p).length);
    const kernel = (value, empty = '待核') => Number.isSafeInteger(value) && value >= 0 ? integer.format(value) : empty;
    const scheduler = state.scheduler;
    const compute = state.compute;
    $('metrics').replaceChildren(metric('采集心跳 · 北京时间', time(state.heartbeatAt)),
      metric('最近全市场报价覆盖', state.market?.cycleVerified ? counts(state.market.completedResponses, state.market.universe) : '待核'),
      metric('1 分钟当期 / 名单', cover('1m')), metric('5 分钟当期 / 名单', cover('5m')),
      ...(scheduler ? [metric('取数并发上限 / 配置', counts(scheduler.activeLimit, scheduler.configuredWorkers))] : []),
      ...(compute ? [metric('本次启动后 · MACD CUDA / CPU 回退',
        `${kernel(compute.kernelLaunches, '0')} 次内核 / ${kernel(compute.cpu_fallback, '0')} 条`)] : []));
    renderMinutes(); renderEvents(); renderChips();
    $('problems').replaceChildren(...(state.errors.length ? state.errors.map(row => node('li',
      `${time(row.receivedAt)} · ${row.code || '市场快照'} ${row.period || ''} · ${row.error}`)) : [node('li', '最近无采集错误')]));
  }

  async function refresh() {
    clearTimeout(timer);
    if (document.hidden || pending) return;
    const request = pending = new AbortController();
    const deadline = setTimeout(() => request.abort(), 5000);
    try {
      const response = await fetch('/api/intraday/watch', {cache: 'no-store', signal: request.signal});
      if (!response.ok) throw new Error('后台观察尚未连接');
      const fresh = await response.json();
      if (fresh.schemaVersion !== 1 || fresh.executionAllowed !== false || fresh.probability !== null ||
          !Array.isArray(fresh.streams) || !Array.isArray(fresh.recent) || !Array.isArray(fresh.errors)) throw new Error('采集状态格式未核准');
      state = fresh;
      transportOkay = true;
      $('watch-error').hidden = true;
    } catch (error) {
      transportOkay = false;
      $('watch-error').textContent = error.name === 'AbortError' ? '等待采集状态回包' : error.message;
      $('watch-error').hidden = false;
      if (!state) $('phase').textContent = '采集状态不可用';
    } finally {
      clearTimeout(deadline);
      pending = null;
      render();
      if (!document.hidden) timer = setTimeout(refresh, 5000);
    }
  }

  const resetMinutes = () => { minutePage = 0; if (state) renderMinutes(); };
  const resetChips = () => { chipPage = 0; if (state) renderChips(); };
  $('period').addEventListener('change', resetMinutes);
  $('minute-query').addEventListener('input', resetMinutes);
  $('chip-scope').addEventListener('change', resetChips);
  $('chip-query').addEventListener('input', resetChips);
  $('minute-prev').addEventListener('click', () => { minutePage--; renderMinutes(); });
  $('minute-next').addEventListener('click', () => { minutePage++; renderMinutes(); });
  $('chip-prev').addEventListener('click', () => { chipPage--; renderChips(); });
  $('chip-next').addEventListener('click', () => { chipPage++; renderChips(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(timer); else refresh(); });
  refresh();
})();
