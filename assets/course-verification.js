(() => {
  'use strict';

  const days = 250;
  const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  const positive = value => Number.isFinite(value) && value > 0;
  const percent = value => Number.isFinite(value) && value >= 0 && value <= 100;
  const priceMatches = (a, b) => positive(a) && positive(b) && Math.abs(a - b) <= 5e-9;
  const strictRange = value => value > 55 && value < 90;
  const showPct = value => `${value.toFixed(4).replace(/(\.\d{2}\d*?)0+$/, '$1')}%`;
  const fmt = value => value.toFixed(3);
  const time = value => value.replace('T', ' ').replace(/\+08:00$/, '');
  const labels = { inside: '区间内', outside: '区间外', stale: '日期滞后', missing: '缺数据', mismatch: '口径待核', warmup: '历史不足' };
  const sources = { not_built: '成本模型尚未构建', missing_history: '没有成本模型日线', invalid_history: '成本模型日线无效',
    missing_anchor: '报价模型缺可比价基', stale_anchor: '报价价基待更新', missing_quote: '没有可用报价',
    invalid_quote: '报价字段无效', stale_quote: '报价过期', basis_mismatch: '报价与成本价基不符' };

  function macd(row, target) {
    if (row?.directoryActive === false) return { state: 'missing', label: '本次目录缺席', detail: '留存历史，本轮不计入全市场候选。' };
    const day = date(row?.date);
    if (!day) return { state: 'missing', label: '缺闭合日线', detail: '当前没有可用于筛选的闭合日线。' };
    if (!date(target) || day > target) return { state: 'missing', label: '筛选日期待核', detail: `个股日线 ${day}；筛选截至 ${target || '待定'}。` };
    if (day < target || row.dataStatus === 'STALE' || row.dataStatus === 'CACHED_HISTORY') {
      return { state: 'stale', label: '日线缓存待更新', detail: `个股日线 ${day}；筛选截至 ${target}。` };
    }
    if (row.dataStatus === 'WARMUP_INSUFFICIENT') return { state: 'warmup', label: '日线预热不足', detail: `${day} · 筛选需至少 120 根闭合日 K。` };
    if (row.dataStatus !== 'READY' || typeof row.macdWindow !== 'boolean') return { state: 'missing', label: '日线数据待补', detail: `${day} · 还不能判定日期窗口。` };
    const age = Number.isInteger(row.crossAge) && row.crossAge >= 0 ? `最近金叉距今 ${row.crossAge} 根日 K` : '计算区间无金叉记录';
    const dif = typeof row.difAboveDea === 'boolean' ? `；DIF ${row.difAboveDea ? '高于' : '未高于'} DEA` : '';
    return { state: row.macdWindow ? 'inside' : 'outside', label: row.macdWindow ? '日期窗口命中' : '日期窗口未命中', detail: `${day} · ${age}${dif}。` };
  }

  function isCandidate(row, target) {
    return row.directoryActive !== false && row.dataStatus === 'READY' && row.macdWindow === true && date(target) !== null && row.date === target;
  }

  function result(value, day, close, origin) {
    return { state: strictRange(value) ? 'inside' : 'outside', value, day, close, origin };
  }

  function snapshotCost(row, target) {
    const model = row?.chipEstimate;
    const day = date(model?.historyAsOf);
    const unavailable = (state, detail) => ({ state, day, detail });
    if (!day) return unavailable('missing', sources[model?.status] || '等待读取完整成本模型日线');
    if (!date(target) || day > target) return unavailable('mismatch', '模型日期与筛选日期不匹配');
    if (day < target || model.historyStale === true) return unavailable('stale', `模型截至 ${day}；筛选截至 ${target}`);
    if (model.fullWindow === false || (Number.isInteger(model.usedBars) && model.usedBars < days)) return unavailable('warmup', `已有 ${model.usedBars ?? '未知'} / 250 根闭合日 K`);
    if (model.fullWindow !== true || model.usedBars !== days || model.historyStale !== false ||
        model.isEstimate !== true || model.intradayVolumeIncluded !== false || day !== row.date ||
        model.expectedHistoryAsOf !== day) return unavailable('mismatch', '不能确认完整的同日收盘估算口径');
    if (model.closedProfitPercent != null) {
      return percent(model.closedProfitPercent) && priceMatches(model.referenceCloseQfq, row.close)
        ? result(model.closedProfitPercent, day, model.referenceCloseQfq, 'THS 前复权 · 闭合日 K')
        : unavailable('mismatch', '模型与筛选快照的前复权收盘价不符');
    }
    // Older servers expose only quote revaluation. Use it only when its
    // dated OHLC anchor and exact model reference price agree with this close.
    if (model.available !== true || model.status !== 'ready' || row.quoteFresh !== true) {
      return unavailable('missing', sources[model.status] || '缺少能与收盘价对齐的旧版模型结果');
    }
    if (model.priceBasisDate !== day || model.quoteSessionBasis !== 'same_daily_bar' || !priceMatches(model.referencePriceQfq, row.close)) {
      return unavailable('mismatch', '报价模型未与该日收盘价对齐');
    }
    if (!percent(model.profitPercent) || model.model55to90 !== strictRange(model.profitPercent)) {
      return unavailable('mismatch', '估算值或区间标记不一致');
    }
    return result(model.profitPercent, day, row.close, 'THS 前复权 · 与收盘价对齐');
  }

  function market(rows, target) {
    const counts = { total: 0, evaluated: 0, inside: 0, outside: 0, unavailable: 0, stale: 0, missing: 0, mismatch: 0, warmup: 0 };
    for (const row of rows) {
      if (!isCandidate(row, target)) continue;
      const state = snapshotCost(row, target).state;
      counts.total++;
      counts[state]++;
    }
    counts.evaluated = counts.inside + counts.outside;
    counts.unavailable = counts.total - counts.evaluated;
    return counts;
  }

  const periods = { day: ['日线', 'ths', '前复权（THS）'], '30m': ['30 分钟', 'tdx', '不复权（TDX）'], '5m': ['5 分钟', 'tdx', '不复权（TDX）'] };
  const memo = new WeakMap();
  function chartFacts(chart, code) {
    if (!chart || chart.code !== code || !Object.hasOwn(periods, chart.period)) return null;
    if (memo.has(chart)) return memo.get(chart);
    const [period, source, adjustment] = periods[chart.period];
    const q = chart.quality || {};
    const archive = chart.period === 'day' && q.source === 'ths archival cache' && q.adjustment === '前复权（历史快照）';
    if ((!archive && (q.source !== source || q.adjustment !== adjustment)) || !Array.isArray(chart.bars)) return null;
    const closed = chart.bars.filter(bar => bar?.is_closed === true);
    const bar = closed.at(-1), prior = closed.at(-2);
    if (!bar || typeof bar.time_text !== 'string' || q.latestClosedBar !== bar.time_text || !date(bar.trade_date) ||
        bar.time_text.slice(0, 10) !== bar.trade_date || !Number.isFinite(Date.parse(bar.time_text)) || !positive(bar.close)) return null;
    const facts = { period, day: bar.trade_date, at: bar.time_text, source: archive ? '历史快照 · 前复权' : `${source.toUpperCase()} ${chart.period === 'day' ? '前复权' : '未复权'}`,
      cached: Boolean(q.cacheStatus || archive), close: bar.close, macd: bar.macd, prevMacd: prior?.macd, ma20: bar.ma20, divergences: [] };
    const dv = chart.divergence;
    if (dv?.period === chart.period && dv.closedBars === closed.length && dv.summary) {
      const last = Date.parse(facts.at);
      for (const [key, label] of [['latestTop', '顶背离'], ['latestBottom', '底背离']]) {
        const event = dv.summary[key];
        const confirmed = Date.parse(event?.availableTimeText);
        const invalidated = Date.parse(event?.invalidatedTimeText);
        const intact = event?.state === 'boundary_intact';
        if (!Number.isFinite(confirmed) || confirmed > last ||
            (!intact && !(event.state === 'invalidated' && invalidated >= confirmed && invalidated <= last))) continue;
        const evidence = [event.difDivergence ? 'DIF' : '', event.histogramDivergence ? '柱峰' : ''].filter(Boolean).join('＋');
        if (evidence) facts.divergences.push(`${label} ${time(event.availableTimeText).slice(0, chart.period === 'day' ? 10 : 16)} 确认（${evidence}，${intact ? '未越界' : `已越界 ${time(event.invalidatedTimeText).slice(0, chart.period === 'day' ? 10 : 16)}`}）`);
      }
    }
    if (chart.period === 'day') facts.cost = closeFromBars(closed, bar.close);
    memo.set(chart, facts);
    return facts;
  }

  function closeFromBars(closed, reference) {
    if (closed.length < days) return { state: 'warmup', detail: `该图仅有 ${closed.length} / 250 根闭合日 K` };
    let earlier = '', total = 0, below = 0;
    for (let i = closed.length - days; i < closed.length; i++) {
      const { trade_date: day, low, high, open, close, volume } = closed[i];
      if (!date(day) || day <= earlier || ![high, low, open, close].every(positive) ||
          high < low || open < low || open > high || close < low || close > high || !Number.isFinite(volume) || volume < 0) {
        return { state: 'mismatch', detail: '图表日线存在重复、乱序或无效价量' };
      }
      earlier = day;
      total += volume;
      const share = high === low ? Number(low < reference) : Math.max(0, Math.min(1, (reference - low) / (high - low)));
      below += share * volume;
    }
    if (!(total > 0) || !Number.isFinite(total)) return { state: 'missing', detail: '250 根图表日 K 无有效成交量' };
    const value = Math.round(Math.max(0, Math.min(100, below / total * 100)) * 10000) / 10000;
    return result(value, earlier, reference, 'THS 前复权 · 个股闭合日 K');
  }

  function stockCost(row, target, dayChart, dayChartLoad) {
    const model = snapshotCost(row, target);
    const facts = chartFacts(dayChart, row.code);
    const chart = facts?.cost;
    if (!chart || !date(target) || chart.day !== target) return { ...model, chartIssue: chart?.value == null ? chart?.detail : undefined };
    if (model.value == null) return { ...chart, chartOnly: true, chartIssue: model.detail,
      origin: facts.cached || dayChartLoad === 'error' ? `${chart.origin} · 缓存` : chart.origin };
    if (!priceMatches(chart.close, model.close) || chart.state !== model.state || Math.abs(chart.value - model.value) > 0.0001 + 1e-10) {
      return { state: 'mismatch', day: target, detail: `个股图 ${showPct(chart.value)}，筛选快照 ${showPct(model.value)}；两版日线估算未对齐。` };
    }
    return model;
  }

  function costText(cost) {
    return cost.value != null ? `${showPct(cost.value)} · ${labels[cost.state]}` : labels[cost.state];
  }

  function stage(row, target) {
    const cost = snapshotCost(row, target);
    return { label: `MACD命中 · 估算${cost.value != null ? labels[cost.state] : `：${labels[cost.state]}`}`,
      tone: cost.state === 'inside' ? 'watch' : cost.state === 'outside' ? 'stale' : 'pending',
      detail: `${costText(cost)}${cost.detail ? ` · ${cost.detail}` : ''}；供应商 WINNER 和原课图形均未核验。` };
  }

  function graph(chart, row, target, load) {
    const facts = chartFacts(chart, row.code);
    if (!facts) return ['missing', load === 'loading' ? '等待读取闭合 K 线' : '没有可核对的闭合 K 线',
      '双线合一的线定义和容差尚未核定。'];
    const stale = date(target) !== null && facts.day < target;
    const future = date(target) !== null && facts.day > target;
    const close = `${facts.period} · ${time(facts.at)} · ${facts.source}${load === 'error' || facts.cached ? ' · 缓存' : ''}`;
    const points = [close];
    if (positive(facts.ma20)) {
      const diff = facts.close - facts.ma20;
      points.push(`收盘 ${fmt(facts.close)} ${Math.abs(diff) <= 1e-9 ? '与 MA20 相同' : diff > 0 ? '高于 MA20' : '低于 MA20'} ${fmt(facts.ma20)}`);
    }
    if (Number.isFinite(facts.macd) && Number.isFinite(facts.prevMacd)) {
      let shape = '';
      if (facts.macd < 0 && facts.prevMacd < 0) shape = facts.macd > facts.prevMacd ? '负柱缩短' : facts.macd < facts.prevMacd ? '负柱增长' : '负柱持平';
      else if (facts.macd > 0 && facts.prevMacd > 0) shape = facts.macd > facts.prevMacd ? '正柱增长' : facts.macd < facts.prevMacd ? '正柱缩短' : '正柱持平';
      else if (facts.macd > 0) shape = '本根金叉';
      else if (facts.macd < 0) shape = '本根死叉';
      else shape = '柱值为零';
      points.push(`MACD ${shape}（${fmt(facts.prevMacd)} → ${fmt(facts.macd)}）`);
    }
    if (facts.divergences.length) points.push(`图内最近确认：${facts.divergences.join('；')}`);
    points.push('双线合一的线定义和容差尚未核定。');
    return [stale ? 'stale' : future || load === 'error' ? 'mismatch' : 'observed', stale ? '图形证据滞后' : future ? '图表晚于筛选快照' : load === 'error' || facts.cached ? '图形证据 · 缓存' : '已读取图形证据', points.join('。')];
  }

  function renderStock(node, row, target, chart, dayChart, load, dayChartLoad) {
    const macdGate = macd(row, target);
    const cost = stockCost(row, target, dayChart, dayChartLoad);
    const evidence = graph(chart, row, target, load);
    const costDetail = cost.value == null
      ? [cost.detail, cost.chartIssue, '严格 55% < 估算获利 < 90%。'].filter(Boolean).join('。')
      : `${cost.day} · ${cost.origin} · 收 ${fmt(cost.close)}。严格 55% < 估算获利 < 90%。${cost.chartOnly ? `此值仅供个股查看${cost.chartIssue ? `；筛选快照：${cost.chartIssue}` : ''}。` : ''}`;
    const fields = [
      ['MACD 日线窗口', macdGate.state, macdGate.label, macdGate.detail],
      ['供应商 WINNER / 收盘获利', 'missing', '未核验', '当前行情源未提供可核验的同日收盘获利字段。'],
      ['收盘获利 · 250 日估算', cost.state, costText(cost), costDetail],
      ['走势与分时图形', ...evidence]
    ];
    const key = JSON.stringify(fields);
    if (key === node.dataset.content) return;
    node.dataset.content = key;
    const doc = node.ownerDocument;
    node.replaceChildren(...fields.map(([title, state, value, detail]) => {
      const group = doc.createElement('div');
      const dt = doc.createElement('dt'); dt.textContent = title;
      const dd = doc.createElement('dd'); dd.dataset.state = state;
      const b = doc.createElement('b'); b.textContent = value;
      const small = doc.createElement('small'); small.textContent = detail;
      dd.append(b, small);
      group.append(dt, dd);
      return group;
    }));
  }

  const api = Object.freeze({ macd, isCandidate, snapshotCost, market, stage, chartFacts, stockCost, costText, graph, renderStock });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.courseVerification = api;
})();
