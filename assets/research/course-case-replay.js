(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const names = { observed: '部分可复算', proxy: '研究代理', context: '课堂情境', unresolved: '关键证据待核' };
  const events = { golden_cross: '闭合金叉', death_cross: '闭合死叉' };
  const quantity = new Intl.NumberFormat('zh-CN');
  const fmt = (x, digits = 2) => Number.isFinite(x) ? x.toFixed(digits) : '待核';
  const labelTime = at => at.slice(0, 16).replace('T', ' ');
  const tag = (node, status, text) => { node.dataset.tone = status; node.textContent = text; };
  let data, selected, marketCursor = 0, lectureCursor = 0;
  const currentSeries = () => $('market-variant').value === 'alternate' ? selected.series.alternate : selected.series;

  function element(kind, text, className) {
    const node = document.createElement(kind);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function svg(kind, attributes, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', kind);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text) node.textContent = text;
    return node;
  }

  function marketChart(rows, daily) {
    const chart = $('chart');
    const left = 83, right = 748;
    const x = i => left + (right - left) * i / Math.max(1, rows.length - 1);
    const points = rows.flatMap(row => [row.close, row.vwap].filter(Number.isFinite));
    const min = Math.min(...points), max = Math.max(...points);
    const padding = Math.max((max - min) * .09, .01);
    const top = 16, bottom = daily ? 109 : 137;
    const low = min - padding, high = max + padding;
    const y = price => bottom - (bottom - top) * (price - low) / (high - low);
    const guides = [top, (top + bottom) / 2, bottom];
    const pieces = guides.flatMap((at, i) => [svg('line', {class: 'axis', x1: left, y1: at, x2: right, y2: at}),
      svg('text', {x: 5, y: at + 5}, fmt([high, (high + low) / 2, low][i]))]);
    function line(key, className) {
      let join = false;
      let path = '';
      rows.forEach((r, i) => {
        if (!Number.isFinite(r[key])) { join = false; return; }
        path += `${join ? 'L' : 'M'}${x(i).toFixed(2)},${y(r[key]).toFixed(2)} `;
        join = true;
      });
      if (path) pieces.push(svg('path', {class: className, d: path}));
    }
    line('close', 'price');
    if (!daily) line('vwap', 'avg');
    const lastIndex = rows.length - 1;
    const last = rows[lastIndex];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.event || i === lastIndex) {
        const dot = svg('circle', {class: `dot ${r.event || ''}`, cx: x(i), cy: y(r.close), r: r.event ? 4.5 : 3.5});
        dot.append(svg('title', {}, `${labelTime(r.at)} ${r.close}${r.event ? ' · ' + events[r.event] : ''}`));
        pieces.push(dot);
      }
    }
    const width = Math.min(12, Math.max(1, (right - left) / Math.max(1, rows.length) * .58));
    if (daily) {
      const zero = 147, margin = 23;
      const extreme = Math.max(.0001, ...rows.map(row => Math.abs(row.hist)));
      pieces.push(svg('text', {x: 5, y: zero + 4}, 'MACD'), svg('line', {class: 'axis', x1: left, x2: right, y1: zero, y2: zero}));
      rows.forEach((r, i) => {
        const h = Math.abs(r.hist) / extreme * margin;
        if (h > 0) pieces.push(svg('rect', {class: r.hist >= 0 ? 'up' : 'down', x: x(i) - width / 2,
          y: r.hist >= 0 ? zero - h : zero, width, height: h}));
      });
    }
    const peak = Math.max(1, ...rows.map(row => row.volume));
    const volY = 220;
    pieces.push(svg('text', {x: 5, y: volY - 16}, '成交量'), svg('line', {class: 'axis', x1: left, x2: right, y1: volY, y2: volY}));
    rows.forEach((r, i) => {
      const height = r.volume / peak * (daily ? 34 : 57);
      if (height > 0) pieces.push(svg('rect', {class: 'volume', x: x(i) - width / 2, y: volY - height, width, height}));
    });
    const axisLabel = r => daily ? r.at.slice(5, 10) : r.at.slice(11, 16);
    pieces.push(svg('text', {x: left, y: 240}, axisLabel(rows[0])));
    if (lastIndex > 0) pieces.push(svg('text', {x: right, y: 240, 'text-anchor': 'end'}, axisLabel(last)));
    chart.replaceChildren(...pieces);
    chart.dataset.visibleBars = String(rows.length);
    chart.setAttribute('aria-label', `截至 ${labelTime(last.at)} 的 ${rows.length} 根闭合 K 线，${daily ? '价格、MACD 与成交量' : '价格、均价与成交量'}`);
  }

  function renderMarket() {
    const series = currentSeries();
    $('market').hidden = !series;
    if (!series) {
      $('chart').replaceChildren();
      delete $('chart').dataset.visibleBars;
      $('market-anchor').textContent = '';
      return;
    }
    const point = series.rows[marketCursor];
    const daily = series.period === '日线';
    $('market-period').textContent = series.period;
    $('market-period').hidden = Boolean(selected.series.alternate);
    $('market-variant-box').hidden = !selected.series.alternate;
    $('cursor').max = series.rows.length - 1;
    $('cursor').value = marketCursor;
    $('cursor').setAttribute('aria-valuetext', labelTime(point.at));
    $('bar-first').disabled = $('bar-prev').disabled = marketCursor === 0;
    $('bar-end').disabled = $('bar-next').disabled = marketCursor === series.rows.length - 1;
    $('market-time').textContent = `闭合至 ${labelTime(point.at)} 北京时间 · ${marketCursor + 1} / ${series.rows.length}`;
    const metrics = [['收盘价', fmt(point.close)], ['成交量（股）', quantity.format(point.volume)], ...(daily ?
      [['DIF', fmt(point.dif, 4)], ['DEA', fmt(point.dea, 4)], ['MACD 柱', fmt(point.hist, 4)],
        ['本根交叉', events[point.event] || '无']] : [['累计分时均价', fmt(point.vwap, 4)],
        ['收盘与均价', Number.isFinite(point.vwap) ? point.close < point.vwap ? '线下' : point.close > point.vwap ? '线上' : '相同' : '待核']])];
    $('market-values').replaceChildren(...metrics.map(([name, value]) => {
      const pair = element('div');
      const dd = element('dd', value);
      if (name === '本根交叉' && point.event) dd.dataset.event = point.event;
      pair.append(element('dt', name), dd);
      return pair;
    }));
    $('plot-caption').textContent = daily ? '收盘价 · MACD 柱 · 成交量' : '收盘价（实线）· 累计分时均价（虚线）· 成交量';
    $('market-basis').textContent = series.basis;
    const confirm = point.confirmation5m;
    $('market-anchor').textContent = (point.screen ? '与原屏显示值对齐。' : '') + (confirm ?
      ` 同一光标下，5 分钟 K 线闭合至 ${confirm.at.slice(11, 16)}，收 ${fmt(confirm.close)}，均价 ${fmt(confirm.vwap, 4)}。` : '');
    marketChart(series.rows.slice(0, marketCursor + 1), daily);
  }

  function renderLecture() {
    const step = selected.steps[lectureCursor];
    $('step-title').textContent = step.title;
    $('step-text').textContent = step.text;
    $('step-source').textContent = `课程原稿 ${step.transcriptAt}`;
    $('step-number').textContent = `${lectureCursor + 1} / ${selected.steps.length}`;
    $('step-prev').disabled = lectureCursor === 0;
    $('step-next').disabled = lectureCursor + 1 >= selected.steps.length;
  }

  function renderCase() {
    selected = data.cases.find(row => row.id === $('case-select').value);
    marketCursor = lectureCursor = 0;
    $('market-variant').value = 'primary';
    $('case-title').textContent = `${selected.name}${selected.code ? ' ' + selected.code : ''} · ${selected.title}`;
    tag($('case-status'), selected.status, selected.series ? '行情片段可核' : '课堂证据');
    $('case-issue').textContent = selected.openIssue;
    $('lecture').open = !selected.series;
    $('case-gaps').open = false;
    renderMarket();
    renderLecture();
  }

  function renderLedger() {
    const filter = $('rule-filter').value;
    const rows = data.rules.filter(row => filter === 'all' || row.status === filter);
    $('rule-count').textContent = `${rows.length} / ${data.rules.length} 条`;
    $('rule-list').replaceChildren(...rows.map(rule => {
      const item = element('li'), detail = element('details'), summary = element('summary');
      const state = element('span', null, 'tag');
      tag(state, rule.status, names[rule.status]);
      summary.append(element('span', rule.id, 'rule-id'), document.createTextNode(`${rule.topic} `), state);
      const refs = element('div', null, 'rule-meta');
      for (const id of rule.cases) {
        const row = data.cases.find(c => c.id === id);
        const link = element('a', `${id} ${row.name}`, 'rule-link');
        link.href = `?case=${id}#replay`;
        refs.append(link);
      }
      detail.append(summary, element('p', rule.coverage), element('p', `待核：${rule.openIssue}`, 'note muted'),
        element('p', `课程原稿：${rule.transcriptTimes.join('、')}`, 'note muted'), refs);
      item.append(detail);
      return item;
    }));
  }

  async function start() {
    try {
      const response = await fetch('course-case-replay.json');
      if (!response.ok) throw new Error('replay data unavailable');
      data = await response.json();
      if (data.schemaVersion !== 1 || data.cases.length !== 16 || data.rules.length !== 44) throw new Error('invalid replay data');
      const query = new URLSearchParams(location.search);
      const code = query.get('code');
      const matches = /^[0-9]{6}$/.test(code || '') ? data.cases.filter(c => c.code === code) : [];
      const asked = data.cases.find(c => c.id === query.get('case'));
      const caseId = asked?.id || matches.find(c => c.series)?.id || matches[0]?.id || 'C14';
      for (const row of data.cases) {
        const option = element('option', `${row.id} ${row.name} · ${row.title}`);
        option.value = row.id;
        $('case-select').append(option);
      }
      $('case-select').value = caseId;
      const summary = Object.keys(names).map(key => `${names[key]} ${data.ruleCounts[key]}`).join(' · ');
      const noCase = !asked && /^[0-9]{6}$/.test(code || '') && !matches.length ? `${code} 暂无对应课堂案例，默认打开 C14 煌上煌。` : '';
      $('scope').textContent = `${data.rules.length} 条原课规则 · ${data.cases.length} 个案例 · ${data.caseCounts.market_slice} 例有可核行情。${summary}。${noCase}`;
      renderCase();
      renderLedger();
      $('replay').hidden = $('ledger').hidden = false;
    } catch (error) {
      $('scope').textContent = '暂时无法读取核对数据。';
      console.error(error);
    }
  }

  $('case-select').addEventListener('change', renderCase);
  $('rule-filter').addEventListener('change', renderLedger);
  function seek(i) { marketCursor = Math.max(0, Math.min(i, currentSeries().rows.length - 1)); renderMarket(); }
  $('market-variant').addEventListener('change', () => seek(0));
  $('cursor').addEventListener('input', e => seek(Number(e.target.value)));
  $('bar-first').addEventListener('click', () => seek(0));
  $('bar-prev').addEventListener('click', () => seek(marketCursor - 1));
  $('bar-next').addEventListener('click', () => seek(marketCursor + 1));
  $('bar-end').addEventListener('click', () => seek(currentSeries().rows.length - 1));
  $('step-prev').addEventListener('click', () => { lectureCursor--; renderLecture(); });
  $('step-next').addEventListener('click', () => { lectureCursor++; renderLecture(); });
  start();
})();
