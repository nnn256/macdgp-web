(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const state = { tab: 'scan', filter: 'all', page: 1, pageSize: 40, query: '', board: 'ALL', snapshot: null, rows: [], signalPage: 1, signalPageSize: 40, archivePage: 1, archivePageSize: 50, archiveQuery: '', archiveSide: 'top', archiveState: 'all', archiveBoard: 'all', archiveResult: null, archiveLoading: false, archiveRequest: 0, charts: [], resizeObservers: [], selectedCode: null, period: 'day', chartRequest: 0, chartPending: false, storageDirty: false, stopped: false, lastRefreshAt: null };
  const boardNames = { MAIN: '主板', CHINEXT: '创业板', STAR: '科创板', BJ: '北交所', OTHER: '其他' };
  const pageTitles = {
    scan: ['全市场课程筛选', 'MACD日期窗口筛选 · 命中项仍须核验筹码与图形条件'],
    backtest: ['回测与复测', '只呈现可复算的 MACD 子条件实验，不等同课程完整绩效'],
    flow: ['资金迹象', '展示盘口和量价代理字段；资金账户身份保持未知'],
    monitor: ['实时监控', '全市场批次轮询 · 课程日线信号等待收盘确认'],
    archive: ['全市场背离', '已归档的 MACD DIF 顶底背离；各股票日期分开标注'],
    data: ['数据与算法', '接口、覆盖日期、指标口径及算法门控']
  };
  const fmt = (value, digits = 2) => value == null || !Number.isFinite(Number(value)) ? '--' : Number(value).toFixed(digits);
  const comma = value => Number(value || 0).toLocaleString('en-US');
  const timeText = value => value ? String(value).replace('T', ' ').replace(/\+08:00$/, '') : '--';
  const pct = value => value == null || !Number.isFinite(Number(value)) ? '--' : `${(Number(value) * 100).toFixed(2)}%`;
  const pctPoints = value => value == null || !Number.isFinite(Number(value)) ? '--' : `${Number(value) >= 0 ? '+' : ''}${Number(value).toFixed(2)}%`;

  async function api(path, options = {}) {
    if (window.MACDGP_STATIC) {
      if (options.method && options.method !== 'GET') throw new Error('在线快照只读；请使用电脑端更新数据');
      if (path === '/api/snapshot') return apiFile('snapshot.json');
      if (path === '/api/status') return apiFile('status.json');
      if (path === '/api/divergence-archive/summary') {
        staticArchivePromise ||= apiFile('divergence-archive.json');
        return staticArchivePromise.then(archive => archive.summary);
      }
      if (path.startsWith('/api/divergence-archive')) return loadStaticArchive(path);
      const chart = path.match(/^\/api\/stock\/(\d{6})\/chart\?period=(day|30m|5m)$/);
      if (chart) return apiFile(`charts/${chart[1]}-${chart[2]}.json`);
      throw new Error('在线快照未包含此数据，请打开电脑端读取行情');
    }
    const response = await fetch(path, { cache: 'no-store', ...options });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
    return payload;
  }

  let staticArchivePromise;
  async function loadStaticArchive(path) {
    staticArchivePromise ||= apiFile('divergence-archive.json');
    const archive = await staticArchivePromise;
    const params = new URLSearchParams(path.split('?')[1] || '');
    const side = params.get('side') === 'bottom' ? 'bottom' : 'top';
    const page = Math.max(1, Number(params.get('page') || 1));
    const pageSize = Math.max(1, Math.min(100, Number(params.get('pageSize') || 50)));
    const q = (params.get('q') || '').trim().toLowerCase();
    const board = params.get('board') || 'all';
    const stateFilter = params.get('state') || 'all';
    const rows = (archive.events[side] || []).filter(row => {
      if (q && !`${row.code} ${row.name}`.toLowerCase().includes(q)) return false;
      if (board !== 'all' && row.board !== board) return false;
      if (stateFilter !== 'all' && row.state !== stateFilter) return false;
      return true;
    });
    rows.sort((a, b) => String(b.confirmedAt || '').localeCompare(String(a.confirmedAt || '')) ||
      String(b.dataAsOf || '').localeCompare(String(a.dataAsOf || '')) || String(b.code).localeCompare(String(a.code)));
    return { summary: archive.summary, side, page, pageSize, total: rows.length, rows: rows.slice((page - 1) * pageSize, page * pageSize) };
  }

  async function apiFile(path) {
    const response = await fetch(path, { cache: 'no-store' });
    if (!response.ok) throw new Error('在线快照未包含此周期K线；电脑端可读取实时接口');
    return response.json();
  }

  function setLiveStatus(status) {
    const chip = $('#liveStatus');
    chip.classList.toggle('connected', Boolean(status.connected));
    chip.classList.toggle('error', status.scan?.state === 'error');
    const scan = status.scan || {};
    let label = '行情尚未读取';
    if (scan.state === 'running') label = `全市场扫描 ${comma(scan.done)} / ${comma(scan.total)}`;
    else if (scan.state === 'connected') label = status.sessionActive ? `监控已连接 · ${Math.round(status.pollIntervalSeconds / 60)} 分钟` : `接口已读 · ${status.session}`;
    else if (scan.state === 'error') label = '行情接口暂断';
    else if (scan.state === 'queued') label = '全市场扫描排队中';
    chip.innerHTML = `<span class="status-dot"></span>${label}`;
    $('#sessionTag').textContent = status.session || '--';
    $('#updatedAt').textContent = timeText(scan.updatedAt);
    $('#tableFreshness').textContent = scan.updatedAt ? `本机接收 ${timeText(scan.updatedAt)} · 报价时戳未核验` : '等待首轮全市场行情';
    const percent = scan.total ? Math.min(100, scan.done / scan.total * 100) : 0;
    $('#scanProgress').style.width = `${percent}%`;
    $('#batchStatus').textContent = scan.state === 'connected' ? `${comma(scan.cycleSuccess)} / ${comma(status.universeCount)} 有效` : scan.state;
    renderMonitorSummary(status);
    const storageInput = $('#storageDirectory');
    if (storageInput && !state.storageDirty && document.activeElement !== storageInput && status.storageDirectory) {
      storageInput.value = status.storageDirectory;
    }
  }

  function renderMetrics() {
    if (!state.snapshot) return;
    const meta = state.snapshot.meta;
    const breadth = meta.breadth || {};
    const metrics = [
      ['全市场股票', comma(meta.universeCount), '沪深京四板块母池'],
      ['完整日线', comma(meta.readyCount), `截至 ${meta.asOf || '--'}`],
      ['MACD窗口命中', comma(meta.macdWindowCount), '候选观察，不是买点'],
      ['原课 0 / 60 范围', comma(meta.originalBoardMacdCount), '筹码条件待核'],
      ['当前有效报价', `${comma(breadth.quotes)} / ${comma(meta.universeCount)}`, `${comma(breadth.up)} 涨 · ${comma(breadth.down)} 跌`, 'blue'],
      ['完整课程信号', '待核', 'WINNER 与图形条件未通过', 'warning']
    ];
    $('#metrics').innerHTML = metrics.map(([label, value, note, cls = '']) => `<div class="metric ${cls}"><div class="metric-label">${label}</div><div class="metric-value">${value}</div><div class="metric-note">${note}</div></div>`).join('');
    $('#asOf').textContent = meta.asOf || '--';
    $('#finalCount').textContent = '待核';
    $('#monitorCandidateCount').textContent = comma(meta.originalBoardMacdCount);
  }

  function filterRows() {
    const query = state.query.trim().toLowerCase();
    return state.snapshot.stocks.filter(row => {
      if (state.board !== 'ALL' && row.board !== state.board) return false;
      if (query && !`${row.code} ${row.name}`.toLowerCase().includes(query)) return false;
      if (state.filter === 'window' && !row.macdWindow) return false;
      if (state.filter === 'scope' && !row.originalBoardScope) return false;
      if (state.filter === 'pending' && row.courseState !== 'MACD_HIT_CHIP_AND_CHART_REVIEW_PENDING') return false;
      return true;
    }).sort((a, b) => {
      const rank = row => row.courseState === 'MACD_HIT_CHIP_AND_CHART_REVIEW_PENDING' ? 0 : row.macdWindow ? 1 : 2;
      return rank(a) - rank(b) || (b.quote?.changePct ?? -Infinity) - (a.quote?.changePct ?? -Infinity) || a.code.localeCompare(b.code);
    });
  }

  function stateBadge(row) {
    if (row.dataStatus === 'CACHED_HISTORY') return '<span class="badge pending">日线更新失败 · 保留缓存</span>';
    if (row.courseState === 'MACD_HIT_CHIP_AND_CHART_REVIEW_PENDING') return '<span class="badge pending">MACD命中 · 筹码待核</span>';
    if (row.courseState === 'MACD_HIT_OUTSIDE_ORIGINAL_CODE_SCOPE') return '<span class="badge blue">全市场扩展候选</span>';
    if (row.dataStatus === 'FETCH_ERROR') return '<span class="badge stale">历史数据失败</span>';
    if (row.dataStatus === 'WARMUP_INSUFFICIENT') return '<span class="badge stale">历史预热不足</span>';
    if (row.dataStatus === 'STALE') return '<span class="badge stale">日线偏旧</span>';
    if (!row.macdWindow) return '<span class="muted">窗口外</span>';
    return '<span class="badge watch">MACD命中 · 范围扩展</span>';
  }

  function renderTable() {
    if (!state.snapshot) return;
    state.rows = filterRows();
    const total = state.rows.length;
    const pages = Math.max(1, Math.ceil(total / state.pageSize));
    state.page = Math.min(state.page, pages);
    const start = (state.page - 1) * state.pageSize;
    const pageRows = state.rows.slice(start, start + state.pageSize);
    $('#rowCount').textContent = `${comma(total)} 行`;
    $('#pageText').textContent = total ? `第 ${comma(start + 1)}–${comma(Math.min(start + pageRows.length, total))} 行 / 共 ${comma(total)} 行` : '没有符合筛选条件的股票';
    $('#prevPage').disabled = state.page <= 1;
    $('#nextPage').disabled = state.page >= pages;
    $('#stockRows').innerHTML = pageRows.length ? pageRows.map(row => {
      const quote = row.quote;
      const freshQuote = Boolean(quote && row.quoteFresh);
      const changeClass = !quote ? '' : quote.changePct >= 0 ? 'change-up' : 'change-down';
      const diff = row.dif == null || row.dea == null ? null : row.dif - row.dea;
      const rowClass = row.courseState === 'MACD_HIT_CHIP_AND_CHART_REVIEW_PENDING' ? 'candidate-row' : '';
      return `<tr class="${rowClass}">
        <td class="code"><button class="stock-link" data-code="${row.code}" aria-label="打开 ${row.name} ${row.code} K线与指标">${row.code}</button></td>
        <td>${escapeHtml(row.name || '--')}</td><td>${boardNames[row.board] || row.board || '--'}</td>
        <td>${quote ? `${fmt(quote.price)}${freshQuote ? '' : ' <span class="muted">缓存</span>'}` : fmt(row.close)}</td><td class="${freshQuote ? changeClass : 'muted'}">${freshQuote ? pctPoints(quote.changePct) : quote ? '旧报价' : '--'}</td>
        <td>${row.date || '--'}</td><td>${row.crossAge == null ? '--' : `${row.crossAge} 日`}</td><td>${fmt(diff, 3)}</td>
        <td>${fmt(row.volumeRatio, 2)}</td><td>${stateBadge(row)}</td></tr>`;
    }).join('') : '<tr><td colspan="10" class="loading-cell">没有符合筛选条件的股票。</td></tr>';
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function renderBacktest() {
    if (!state.snapshot) return;
    const backtests = state.snapshot.backtests || [];
    const scopeNames = { all_market: '全市场', original_0_60: '原课 0 / 60' };
    $('#backtestRows').innerHTML = backtests.length ? backtests.map(row => `<tr><td>${scopeNames[row.scope] || row.scope}</td><td>${row.horizon} 个交易日</td><td>${comma(row.sampleCount)}</td><td>${pct(row.winRate)}</td><td class="${Number(row.meanReturn) >= 0 ? 'gain' : 'loss'}">${pct(row.meanReturn)}</td><td class="${Number(row.medianReturn) >= 0 ? 'gain' : 'loss'}">${pct(row.medianReturn)}</td><td>未计</td></tr>`).join('') : '<tr><td colspan="7" class="loading-cell">还没有 MACD 条件实验结果。</td></tr>';
    $('#backtestDefinition').textContent = state.snapshot.meta.backtestDefinition || '复测口径随结果版本保存';
  }

  function renderSignalTable() {
    if (!state.snapshot) return;
    const candidates = state.snapshot.stocks.filter(row => row.liveSignal?.kind === 'COURSE_MACD_OBSERVATION')
      .sort((a, b) => Number(Boolean(b.quoteFresh)) - Number(Boolean(a.quoteFresh)) ||
        (b.quote?.changePct || 0) - (a.quote?.changePct || 0) || a.code.localeCompare(b.code));
    const pages = Math.max(1, Math.ceil(candidates.length / state.signalPageSize));
    state.signalPage = Math.min(state.signalPage, pages);
    const start = (state.signalPage - 1) * state.signalPageSize;
    const pageRows = candidates.slice(start, start + state.signalPageSize);
    $('#signalCount').textContent = `${comma(candidates.length)} 个`;
    $('#signalPageText').textContent = candidates.length ? `第 ${comma(start + 1)}–${comma(start + pageRows.length)} 个 / 共 ${comma(candidates.length)} 个` : '当前没有课程 MACD 日期窗口候选';
    $('#prevSignalPage').disabled = state.signalPage <= 1;
    $('#nextSignalPage').disabled = state.signalPage >= pages;
    $('#signalRows').innerHTML = pageRows.length ? pageRows.map(row => {
      const fresh = Boolean(row.quoteFresh && row.quote);
      const signal = row.liveSignal;
      return `<tr><td class="signal-code">${row.code}</td><td><button class="signal-name" data-code="${row.code}">${escapeHtml(row.name || row.code)}</button></td>
        <td>${row.quote ? fmt(row.quote.price) : fmt(row.close)}</td><td class="${fresh ? row.quote.changePct >= 0 ? 'change-up' : 'change-down' : 'muted'}">${fresh ? pctPoints(row.quote.changePct) : row.quote ? '旧报价' : '--'}</td>
        <td>${signal.asOf || '--'}</td><td><span class="badge ${fresh ? 'pending' : 'stale'}">${escapeHtml(signal.state)}</span></td>
        <td>${timeText(signal.quoteReceivedAt || signal.generatedAt)}</td></tr>`;
    }).join('') : '<tr><td colspan="7" class="loading-cell">没有当前课程观察候选。</td></tr>';
  }

  async function loadArchive() {
    const request = ++state.archiveRequest;
    state.archiveLoading = true;
    const body = $('#archiveRows');
    if (!state.archiveResult) body.innerHTML = '<tr><td colspan="8" class="loading-cell">读取归档…</td></tr>';
    try {
      const params = new URLSearchParams({
        side: state.archiveSide, page: state.archivePage, pageSize: state.archivePageSize,
        q: state.archiveQuery, board: state.archiveBoard, state: state.archiveState
      });
      const response = await api('/api/divergence-archive?' + params);
      if (request !== state.archiveRequest) return;
      state.archiveResult = response;
      renderArchive();
    } catch (error) {
      if (request !== state.archiveRequest) return;
      body.innerHTML = `<tr><td colspan="8" class="loading-cell">归档读取失败：${escapeHtml(error.message)}</td></tr>`;
      $('#archiveMeta').textContent = '未能读取历史归档';
    } finally {
      if (request === state.archiveRequest) state.archiveLoading = false;
    }
  }

  function renderArchive() {
    const result = state.archiveResult;
    if (!result) return;
    const summary = result.summary;
    const range = summary.dataDateRange || {};
    const sideName = result.side === 'top' ? '顶背离' : '底背离';
    $('#archiveMeta').textContent = `归档生成 ${timeText(summary.observedAt)} · 数据日期 ${range.minimum || '--'} 至 ${range.maximum || '--'} · 历史缓存，仅复盘`;
    const counts = summary.difEventCounts || {};
    const metrics = [['母池股票', comma(summary.requested)], ['归档覆盖', `${comma(summary.covered)} / ${comma(summary.requested)}`],
      ['历史顶背离事件', comma(counts.top)], ['历史底背离事件', comma(counts.bottom)]];
    $('#archiveMetrics').innerHTML = metrics.map(([name,value]) => `<div class="archive-metric"><span>${name}</span><b>${value}</b></div>`).join('');
    $('#archivePageText').textContent = result.total ? `第 ${comma((result.page-1)*result.pageSize+1)}–${comma((result.page-1)*result.pageSize+result.rows.length)} 项 / ${comma(result.total)} 项 ${sideName}` : `没有符合条件的${sideName}`;
    $('#prevArchivePage').disabled = result.page <= 1;
    $('#nextArchivePage').disabled = result.page * result.pageSize >= result.total;
    $('#archiveRows').innerHTML = result.rows.length ? result.rows.map(row => `<tr>
      <td class="archive-code"><button class="stock-link" data-code="${escapeHtml(row.code)}" aria-label="打开 ${escapeHtml(row.name || row.code)} ${escapeHtml(row.code)} K线与指标">${escapeHtml(row.code)}</button></td><td>${escapeHtml(row.name || '--')}</td><td>${escapeHtml(boardNames[row.board] || row.board || '--')}</td>
      <td>${escapeHtml(row.dataAsOf || '--')}<small class="archive-stale">历史缓存</small></td>
      <td>${fmt(row.firstPrice)} / ${fmt(row.firstDif,4)}<small class="archive-stale">${escapeHtml(timeText(row.firstTime))}</small></td>
      <td>${fmt(row.secondPrice)} / ${fmt(row.secondDif,4)}<small class="archive-stale">${escapeHtml(timeText(row.secondTime))}</small></td>
      <td>${escapeHtml(timeText(row.confirmedAt))}<small class="archive-stale">确认延后 ${row.confirmationDelayBars} 根 · 距今归档 ${row.ageBars} 根</small></td>
      <td class="${row.state === 'invalidated' ? 'loss' : 'gain'}">${row.state === 'invalidated' ? '后续越界' : '归档范围内未越界'}</td></tr>`).join('') : '<tr><td colspan="8" class="loading-cell">没有符合筛选条件的历史事件。</td></tr>';
  }

  function downloadArchivePage() {
    const rows = state.archiveResult?.rows || [];
    if (!rows.length) return;
    const columns = ['code','name','board','dataAsOf','firstTime','firstPrice','firstDif','secondTime','secondPrice','secondDif','confirmedAt','confirmationDelayBars','ageBars','state','invalidationBoundary','invalidatedAt'];
    const csv = [columns, ...rows.map(row => columns.map(key => row[key] ?? ''))]
      .map(row => row.map(value => '"' + String(value).replaceAll('"','""') + '"').join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
    const link = document.createElement('a'); link.href = url; link.download = `MACD历史${state.archiveSide === 'top' ? '顶' : '底'}背离_第${state.archivePage}页.csv`; link.click(); URL.revokeObjectURL(url);
  }

  async function refreshArchive() {
    const button = $('#refreshArchive');
    button.disabled = true;
    try {
      await api('/api/divergence-archive/scan', { method: 'POST' });
      for (let attempt = 0; attempt < 240; attempt++) {
        const status = await api('/api/divergence-archive/status');
        if (status.state === 'completed') {
          state.archivePage = 1;
          await loadArchive();
          return;
        }
        if (status.state === 'error' || status.state === 'interrupted') throw new Error(status.error || '历史扫描中断');
        $('#archiveMeta').textContent = `正在扫描本机历史缓存 ${comma(status.done || 0)} / ${comma(status.total || 5580)}；旧归档保留至新扫描完成。`;
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      throw new Error('扫描仍在后台进行；稍后刷新归档页查看结果。');
    } catch (error) {
      $('#archiveMeta').textContent = `扫描未更新旧归档：${error.message}`;
      await loadArchive();
    } finally { button.disabled = false; }
  }

  function renderQuality(status) {
    if (!state.snapshot) return;
    const meta = state.snapshot.meta;
    const breadth = meta.breadth || {};
    const scan = status?.scan || meta.monitor || {};
    const values = [
      ['母池股票', `${comma(meta.universeCount)} 只`], ['日线最新日期', meta.asOf || '--'],
      ['本轮报价覆盖', `${comma(scan.cycleSuccess || 0)} / ${comma(meta.universeCount)}`],
      ['报价缺失', comma(scan.missing ?? (meta.universeCount - (breadth.quotes || 0)))],
      ['日线成功', comma(meta.refresh?.succeeded)], ['日线失败', comma(meta.refresh?.failed)],
      ['数据接收时刻', timeText(scan.updatedAt)], ['交易时间戳', '未验证'],
      ['WINNER / 收盘获利', '未接入'], ['完整课程回测', '未运行']
    ];
    $('#qualityGrid').innerHTML = values.map(([label, value]) => `<div class="quality-stat"><span>${label}</span><b>${escapeHtml(value)}</b></div>`).join('');
  }

  function renderMonitorSummary(status) {
    const scan = status.scan || {};
    const daily = status.dailyRefresh || {};
    const counts = status.quoteCounts || {};
    const values = [
      ['轮询状态', scan.state || '等待'], ['已扫描股票', `${comma(scan.done || 0)} / ${comma(scan.total || status.universeCount || 0)}`],
      ['本轮有效报价', comma(scan.cycleSuccess || 0)], ['本轮缺失报价', comma(scan.missing ?? (status.universeCount - (scan.cycleSuccess || 0)))],
      ['接口接收时间', timeText(scan.updatedAt)], ['交易时段', status.session || '--'],
      ['涨 / 跌 / 平', `${comma(counts.up)} / ${comma(counts.down)} / ${comma(counts.flat)}`],
      ['异常报价行', comma(scan.invalidQuotes || 0)], ['分组失败', comma(scan.failedBatches || 0)],
      ['日线 / 信号刷新', `${daily.state || 'idle'} · ${comma(daily.done || 0)} / ${comma(daily.total || status.universeCount || 0)}`]
    ];
    $('#monitorSummary').innerHTML = values.map(([label, value]) => `<div class="monitor-stat"><span>${label}</span><b>${escapeHtml(value)}</b></div>`).join('');
    const errors = scan.errors || [];
    const quoteErrors = errors.length ? `<b>报价数据问题：</b> ${errors.map(row => row.batchStart ? `${escapeHtml(row.batchStart)} (${row.count}) ${escapeHtml(row.error)}` : `${escapeHtml(row.symbol || '')} ${escapeHtml(row.error)}`).join('<br>')}` : scan.lastError ? escapeHtml(scan.lastError) : '';
    const refreshError = daily.error ? `<b>日线刷新：</b> ${escapeHtml(daily.error)}` : '';
    $('#monitorErrors').innerHTML = [quoteErrors, refreshError].filter(Boolean).join('<br>');
  }

  async function loadSnapshot() {
    const snapshot = await api('/api/snapshot');
    state.snapshot = snapshot;
    state.rows = snapshot.stocks;
    renderMetrics(); renderTable(); renderBacktest(); renderSignalTable();
    $('#asOf').textContent = snapshot.meta.asOf || '--';
    renderQuality(snapshot.meta.monitor);
  }

  let latestFinishedAt = null;
  let latestDailyRefreshAt = null;
  async function pollStatus() {
    if (state.stopped) return;
    try {
      const status = await api('/api/status');
      setLiveStatus(status);
      if (state.snapshot) renderQuality(status);
      if (status.scan?.finishedAt && status.scan.finishedAt !== latestFinishedAt && status.scan.state !== 'running') {
        latestFinishedAt = status.scan.finishedAt;
        await loadSnapshot();
      }
      if (status.dailyRefresh?.updatedAt && status.dailyRefresh.updatedAt !== latestDailyRefreshAt && status.dailyRefresh.state !== 'running') {
        latestDailyRefreshAt = status.dailyRefresh.updatedAt;
        await loadSnapshot();
      }
    } catch (error) {
      $('#liveStatus').classList.add('error');
      $('#liveStatus').innerHTML = `<span class="status-dot"></span>状态读取失败：${escapeHtml(error.message)}`;
    }
  }

  async function refreshNow() {
    const button = $('#refreshNow');
    button.disabled = true;
    try {
      await api('/api/refresh', { method: 'POST' });
      await pollStatus();
    } catch (error) {
      button.title = error.message;
      if (!/already running/i.test(error.message)) window.alert(`全市场刷新失败：${error.message}`);
    } finally {
      window.setTimeout(() => { button.disabled = false; }, 1200);
    }
  }

  async function refreshDaily() {
    const button = $('#refreshDaily');
    button.disabled = true;
    try {
      await api('/api/daily-refresh', { method: 'POST' });
      await pollStatus();
    } catch (error) {
      button.title = error.message;
    } finally {
      window.setTimeout(() => { button.disabled = false; }, 1500);
    }
  }

  async function saveStorageDirectory() {
    const input = $('#storageDirectory');
    const status = $('#storageStatus');
    const button = $('#saveStorageDirectory');
    const path = input.value.trim();
    button.disabled = true;
    status.textContent = '正在检查目录并迁移现有数据…';
    try {
      const result = await api('/api/storage-directory', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path })
      });
      state.storageDirty = false;
      input.value = result.dataDirectory;
      status.textContent = `数据目录已切换；${comma(result.stockCount)} 只股票快照与现有缓存已保留。`;
      await Promise.all([loadSnapshot(), pollStatus()]);
    } catch (error) {
      status.textContent = `切换失败：${error.message}`;
    } finally {
      button.disabled = false;
    }
  }

  async function stopMonitor() {
    const button = $('#stopMonitor');
    button.disabled = true;
    try {
      await api('/api/shutdown', { method: 'POST' });
      state.stopped = true;
      $('#liveStatus').classList.remove('connected');
      $('#liveStatus').classList.add('error');
      $('#liveStatus').innerHTML = '<span class="status-dot"></span>监控已停止 · 从 macdgp 快捷方式重新启动';
      button.textContent = '已停止';
    } catch (error) {
      button.disabled = false;
      button.title = error.message;
    }
  }

  function switchTab(tab) {
    if (!pageTitles[tab]) return;
    state.tab = tab;
    document.querySelectorAll('.nav-tab').forEach(button => button.setAttribute('aria-selected', String(button.dataset.tab === tab)));
    document.querySelectorAll('.tab-view').forEach(view => { view.hidden = view.id !== `view-${tab}`; });
    $('#pageTitle').textContent = pageTitles[tab][0];
    $('#pageSubtitle').textContent = pageTitles[tab][1];
    if (tab === 'archive') loadArchive();
  }

  function destroyCharts() {
    if (state.divergenceDecoration) {
      state.divergenceDecoration.markerPlugin?.detach();
      state.divergenceDecoration.overlays.forEach(series => state.chartSeries?.macd?.removeSeries(series));
    }
    state.divergenceDecoration = null;
    state.chartSeries = null;
    state.resizeObservers.forEach(observer => observer.disconnect());
    state.resizeObservers = [];
    state.charts.forEach(chart => chart.remove());
    state.charts = [];
    for (const id of ['priceChart', 'volumeChart', 'macdChart', 'oscChart']) $(`#${id}`).replaceChildren();
  }

  function makeChart(id, height, intraday) {
    const container = $(`#${id}`);
    const chart = LightweightCharts.createChart(container, {
      width: Math.max(1, container.clientWidth), height,
      layout: { background: { type: 'solid', color: '#ffffff' }, textColor: '#718087', fontSize: 9, fontFamily: 'Microsoft YaHei UI, sans-serif', attributionLogo: true },
      grid: { vertLines: { color: '#f0f3f3' }, horzLines: { color: '#edf1f1' } },
      rightPriceScale: { borderColor: '#e4eaea', minimumWidth: 80 },
      timeScale: { borderColor: '#e4eaea', timeVisible: intraday, secondsVisible: false, rightOffset: 3, barSpacing: 7 },
      crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
      localization: { locale: 'zh-CN', priceFormatter: value => Number(value).toFixed(2) }
    });
    const observer = new ResizeObserver(entries => {
      const width = Math.floor(entries[0]?.contentRect.width || container.clientWidth);
      if (width > 0) chart.applyOptions({ width });
    });
    observer.observe(container);
    state.resizeObservers.push(observer);
    state.charts.push(chart);
    return chart;
  }

  function lineData(bars, key) {
    // Whitespace preserves the common bar index while indicators warm up.
    // Removing those dates shifts an independently drawn pane to the left.
    return bars.map(row => row[key] != null && Number.isFinite(Number(row[key]))
      ? { time: row.time, value: Number(row[key]) }
      : { time: row.time });
  }

  function addLine(chart, bars, key, color, width = 1) {
    const series = chart.addSeries(LightweightCharts.LineSeries, { color, lineWidth: width, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
    series.setData(lineData(bars, key));
    return series;
  }

  function renderMacdDivergences(data) {
    const pane = state.chartSeries?.macd;
    const difSeries = state.chartSeries?.difSeries;
    if (!pane || !difSeries) return;
    const bars = data.bars || [];
    const events = (data.divergence?.events || []).filter(event => event.difDivergence);
    const overlays = [];
    const markers = [];
    for (const event of events) {
      const first = event.first;
      const second = event.second;
      const confirmed = bars[event.availableIndex];
      if (!first || !second || !confirmed) continue;
      const isTop = event.kind === 'top';
      const color = event.state === 'invalidated' ? '#889398' : isTop ? '#b06335' : '#176d64';
      const link = pane.addSeries(LightweightCharts.LineSeries, {
        color, lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dashed,
        lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false
      });
      link.setData([
        { time: first.time, value: first.dif },
        { time: second.time, value: second.dif }
      ]);
      overlays.push(link);
      const side = isTop ? '顶' : '底';
      const suffix = event.histogramDivergence ? ' / 柱弱' : '';
      const invalid = event.state === 'invalidated' ? ' / 已越界' : '';
      const position = isTop ? 'aboveBar' : 'belowBar';
      markers.push(
        { id: event.id + '-p1', time: first.time, position, color, shape: 'circle', text: side + 'P1', size: 1 },
        { id: event.id + '-p2', time: second.time, position, color, shape: 'circle', text: side + 'P2', size: 1 },
        { id: event.id + '-confirmed', time: event.availableTime, position, color,
          shape: isTop ? 'arrowDown' : 'arrowUp', text: side + '确认' + suffix + invalid, size: 1 }
      );
    }
    const markerPlugin = markers.length ? LightweightCharts.createSeriesMarkers(difSeries, markers) : null;
    state.divergenceDecoration = { overlays, markerPlugin };
  }

  function buildCharts(data) {
    destroyCharts();
    if (!window.LightweightCharts) throw new Error('K线图组件未加载');
    const bars = data.bars || [];
    if (!bars.length) throw new Error('接口没有返回 K 线');
    const intraday = state.period !== 'day';
    const price = makeChart('priceChart', 320, intraday);
    const candles = price.addSeries(LightweightCharts.CandlestickSeries, {
      upColor: '#c73e46', downColor: '#267a58', borderUpColor: '#c73e46', borderDownColor: '#267a58',
      wickUpColor: '#c73e46', wickDownColor: '#267a58', priceLineVisible: true, lastValueVisible: true
    });
    candles.setData(bars.map(row => ({ time: row.time, open: row.open, high: row.high, low: row.low, close: row.close })));
    const selectedRow = state.snapshot?.stocks.find(row => row.code === state.selectedCode);
    const liveQuote = selectedRow?.quoteFresh ? selectedRow.quote : null;
    if (liveQuote && Number.isFinite(Number(liveQuote.price)) && Number(liveQuote.price) > 0) {
      candles.createPriceLine({
        price: Number(liveQuote.price), color: '#b3541d', lineWidth: 1,
        lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: true,
        title: 'TDX最新价'
      });
    }
    addLine(price, bars, 'ma5', '#276eaa');
    addLine(price, bars, 'ma10', '#c18a23');
    addLine(price, bars, 'ma20', '#8768aa');
    addLine(price, bars, 'ma60', '#148478');
    addLine(price, bars, 'ma120', '#6c7a80');
    addLine(price, bars, 'boll_upper', '#a9b1b3');
    addLine(price, bars, 'boll_mid', '#c7cdce');
    addLine(price, bars, 'boll_lower', '#a9b1b3');

    const volume = makeChart('volumeChart', 105, intraday);
    const vol = volume.addSeries(LightweightCharts.HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false });
    vol.setData(bars.map(row => ({ time: row.time, value: row.volume, color: row.close >= row.open ? '#d68183' : '#73a98b' })));
    addLine(volume, bars, 'volume_ma5', '#2b769e');
    addLine(volume, bars, 'volume_ma20', '#c18a23');

    const macd = makeChart('macdChart', 105, intraday);
    const hist = macd.addSeries(LightweightCharts.HistogramSeries, { priceLineVisible: false, lastValueVisible: false });
    hist.setData(bars.map(row => ({ time: row.time, value: row.macd, color: row.macd >= 0 ? '#d68183' : '#73a98b' })));
    const difSeries = addLine(macd, bars, 'dif', '#276eaa');
    addLine(macd, bars, 'dea', '#c18a23');

    const osc = makeChart('oscChart', 115, intraday);
    const rsi14 = addLine(osc, bars, 'rsi14', '#276eaa');
    rsi14.createPriceLine({ price: 70, color: '#d5aaaa', lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: false, title: '70' });
    rsi14.createPriceLine({ price: 30, color: '#a8c8b4', lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: false, title: '30' });
    addLine(osc, bars, 'rsi6', '#148478');
    addLine(osc, bars, 'kdj_k', '#c18a23');
    addLine(osc, bars, 'kdj_d', '#8768aa');
    addLine(osc, bars, 'kdj_j', '#c15d69');

    let syncing = false;
    for (const chart of state.charts) {
      chart.timeScale().subscribeVisibleLogicalRangeChange(range => {
        if (!range || syncing) return;
        syncing = true;
        for (const other of state.charts) if (other !== chart) other.timeScale().setVisibleLogicalRange(range);
        syncing = false;
      });
    }
    const to = bars.length - 1;
    const from = Math.max(0, to - (intraday ? 180 : 140));
    price.timeScale().setVisibleLogicalRange({ from, to: to + 2 });
    state.chartSeries = { price, macd, candles, difSeries };
    renderMacdDivergences(data);
    renderIndicatorGrid(data);
  }

  function currentBar(data) {
    const closed = (data.bars || []).filter(row => row.is_closed);
    return closed[closed.length - 1] || data.bars?.[data.bars.length - 1] || null;
  }

  function renderIndicatorGrid(data) {
    const bar = currentBar(data);
    if (!bar) return;
    const selected = state.snapshot?.stocks.find(row => row.code === state.selectedCode);
    const quote = selected?.quote;
    const volumeRatio = bar.volume_ma20 ? bar.volume / bar.volume_ma20 : null;
    const items = [
      ['指标截至', bar.trade_date || bar.time_text?.slice(0, 10) || '--'], ['最近完整K线收盘', fmt(bar.close)],
      ['MA5', fmt(bar.ma5)], ['MA10', fmt(bar.ma10)], ['MA20', fmt(bar.ma20)], ['MA60', fmt(bar.ma60)],
      ['MA120', fmt(bar.ma120)], ['BOLL上轨', fmt(bar.boll_upper)], ['BOLL中轨', fmt(bar.boll_mid)], ['BOLL下轨', fmt(bar.boll_lower)],
      ['DIF', fmt(bar.dif, 3)], ['DEA', fmt(bar.dea, 3)], ['MACD柱', fmt(bar.macd, 3)], ['RSI6', fmt(bar.rsi6, 1)],
      ['RSI14', fmt(bar.rsi14, 1)], ['KDJ K', fmt(bar.kdj_k, 1)], ['KDJ D', fmt(bar.kdj_d, 1)], ['KDJ J', fmt(bar.kdj_j, 1)],
      ['ATR14', fmt(bar.atr14)], ['VOL-MA5', fmt(bar.volume_ma5, 0)], ['VOL / VOL-MA20', fmt(volumeRatio, 2)],
      [selected?.quoteFresh ? '本轮未复权报价' : '缓存未复权报价', quote ? fmt(quote.price) : '未取到'],
      ['报价接收时间', selected?.quoteFresh ? timeText(quote.receivedAt) : quote ? timeText(quote.receivedAt) : '--'],
      ['实时涨跌幅', selected?.quoteFresh ? pctPoints(quote.changePct) : quote ? '旧报价' : '--'],
      ['五档挂单差', quote?.bidAskImbalance == null ? '--' : pct(quote.bidAskImbalance)]
    ];
    $('#indicatorGrid').innerHTML = items.map(([label, value]) => `<div class="indicator-cell"><span>${label}</span><b>${escapeHtml(value)}</b></div>`).join('');
  }

  function renderQuoteStrip(row) {
    const quote = row.quote;
    const fresh = Boolean(quote && row.quoteFresh);
    const items = [
      [fresh ? '最新报价' : quote ? '缓存报价' : '最新报价', quote ? fmt(quote.price) : fmt(row.close)],
      ['涨跌幅', fresh ? pctPoints(quote.changePct) : quote ? '旧报价' : '--'],
      ['最高 / 最低', quote ? `${fmt(quote.high)} / ${fmt(quote.low)}` : '--'],
      ['成交量', quote ? `${(quote.volumeShares / 10000).toFixed(1)} 万股` : '--'],
      ['成交额', quote ? `${(quote.amountYuan / 100000000).toFixed(2)} 亿元` : '--'],
      ['五档挂单差', quote?.bidAskImbalance == null ? '--' : pct(quote.bidAskImbalance)]
    ];
    $('#quoteStrip').innerHTML = items.map(([label, value]) => `<div class="quote-stat"><span>${label}</span><b>${escapeHtml(value)}</b></div>`).join('');
  }

  function formatCourseState(row) {
    if (row.courseState === 'MACD_HIT_CHIP_AND_CHART_REVIEW_PENDING') return `MACD日期窗口命中（${row.crossAge} 个交易日前）。原课 0 / 60 范围匹配；收盘获利 55%–90% 字段不可用，走势 / 分时 / 筹码峰 / 板块背景仍待核。最终课程信号保持未知。`;
    if (row.courseState === 'MACD_HIT_OUTSIDE_ORIGINAL_CODE_SCOPE') return 'MACD日期窗口命中，但代码不在原课 0 / 60 范围；作为全市场扩展观察项单独显示。';
    if (row.dataStatus !== 'READY') return `日线状态：${row.dataStatus || '未知'}。当前没有足够数据进入课程 MACD 日期筛选。`;
    return '不在课程 MACD 日期窗口；指标仅用于观察，不自动判断走势结构或买卖点。';
  }

  async function openStock(code) {
    const row = state.snapshot?.stocks.find(item => item.code === code);
    if (!row) return;
    state.selectedCode = code;
    state.period = 'day';
    $('#dialogTitle').textContent = `${row.name}  ${row.code}`;
    $('#dialogMeta').textContent = `${boardNames[row.board] || row.board} · 日线 ${row.date || '--'} · ${stateBadgeText(row)}`;
    $('#courseDetail').textContent = formatCourseState(row);
    $('#flowDetail').textContent = row.quote?.bidAskImbalance == null
      ? '当前报价没有完整五档数据。任何盘口差都只代表挂单簿快照，无法确认主动力或散户账户身份。'
      : `买卖五档挂单量差代理 ${pct(row.quote.bidAskImbalance)}。这是瞬时挂单簿快照，不能证明成交方向、主力行为或散户行为。`;
    $('#chartStatus').textContent = '正在读取日线行情…';
    $('#chartProvenance').textContent = '行情来源与指标口径将在数据返回后显示。';
    renderQuoteStrip(row);
    $('#indicatorGrid').innerHTML = '';
    destroyCharts();
    if (!$('#stockDialog').open) $('#stockDialog').showModal();
    document.querySelectorAll('.period-button').forEach(button => button.classList.toggle('active', button.dataset.period === 'day'));
    await loadChart('day');
  }

  function stateBadgeText(row) {
    if (row.courseState === 'MACD_HIT_CHIP_AND_CHART_REVIEW_PENDING') return 'MACD候选 / 待核';
    if (row.courseState === 'MACD_HIT_OUTSIDE_ORIGINAL_CODE_SCOPE') return '市场扩展候选';
    return row.dataStatus || '观察';
  }

  async function loadChart(period, showLoading = true) {
    if (!state.selectedCode) return;
    state.period = period;
    const request = ++state.chartRequest;
    const code = state.selectedCode;
    const previousRange = state.plottedCode === code && state.plottedPeriod === period
      ? state.charts[0]?.timeScale().getVisibleLogicalRange() : null;
    state.chartPending = true;
    if (showLoading) {
      $('#chartStatus').textContent = '正在读取行情与复算指标…';
      $('#chartProvenance').textContent = '';
    }
    try {
      const data = await api(`/api/stock/${code}/chart?period=${encodeURIComponent(period)}`);
      if (request !== state.chartRequest || code !== state.selectedCode || period !== state.period || !$('#stockDialog').open) return;
      buildCharts(data);
      if (previousRange) state.charts[0].timeScale().setVisibleLogicalRange(previousRange);
      state.plottedCode = code;
      state.plottedPeriod = period;
      const q = data.quality;
      const row = state.snapshot.stocks.find(item => item.code === code);
      if (row) renderQuoteStrip(row);
      const quoteTime = row?.quote ? timeText(row.quote.receivedAt) : '--';
      $('#chartStatus').textContent = `${q.count} 根 · ${q.forming ? '最新K线形成中' : '最新K线已收盘'} · 最后完整 ${timeText(q.latestClosedBar)}`;
      $('#barFreshnessNote').textContent = `完整K线指标截至 ${timeText(q.latestClosedBar)}。${row?.quoteFresh ? `上方 TDX 未复权报价 ${fmt(row.quote.price)}，本机接收于 ${quoteTime}。` : '本轮没有新报价；上方报价为缓存值。'} ${period === 'day' ? '日K与指标为 THS 前复权口径。' : '分钟K与 TDX 报价均为未复权口径。'}`;
      $('#chartProvenance').textContent = `K线来源 ${q.endpoint} (${q.source}) · ${q.adjustment} · 价格 CNY / 成交量 shares / 成交额 CNY · K线请求接收 ${timeText(q.requestedAt)} · 报价本机接收 ${quoteTime} · ${q.timestampQuality} · 指标采用标准 OHLCV 公式，不代表课程原文定义。`;
    } catch (error) {
      if (request !== state.chartRequest || code !== state.selectedCode || period !== state.period) return;
      if (!state.charts.length) for (const id of ['priceChart', 'volumeChart', 'macdChart', 'oscChart']) $(`#${id}`).innerHTML = `<div class="chart-error">${escapeHtml(error.message)}<br>当前周期行情未取得。</div>`;
      $('#chartStatus').textContent = '行情读取失败';
      $('#chartProvenance').textContent = `更新失败：${error.message}。${state.charts.length ? '保留原图；日期与指标没有更新。' : '接口未返回有效K线。'}`;
    } finally {
      if (request === state.chartRequest) state.chartPending = false;
    }
  }

  function exportCsv() {
    if (!state.snapshot) return;
    const headings = ['代码', '名称', '板块', '日线日期', '最新接口价', '接口涨跌幅', 'DIF', 'DEA', 'MACD柱', '距金叉交易日', '原课0/60范围', 'WINNER状态', '课程阶段'];
    const rows = state.rows.map(row => [row.code, row.name, boardNames[row.board] || row.board, row.date,
      row.quote?.price ?? row.close, row.quote?.changePct == null ? '' : `${row.quote.changePct.toFixed(2)}%`, row.dif, row.dea, row.hist,
      row.crossAge, row.originalBoardScope ? '是' : '否', row.winnerField, row.courseState]);
    const csv = [headings, ...rows].map(row => row.map(value => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = '课程策略全市场筛选.csv'; link.click(); URL.revokeObjectURL(url);
  }

  function wireEvents() {
    document.querySelectorAll('.nav-tab').forEach(button => button.addEventListener('click', () => switchTab(button.dataset.tab)));
    $('#search').addEventListener('input', event => { state.query = event.target.value; state.page = 1; renderTable(); });
    $('#board').addEventListener('change', event => { state.board = event.target.value; state.page = 1; renderTable(); });
    document.querySelectorAll('[data-filter]').forEach(button => button.addEventListener('click', () => {
      state.filter = button.dataset.filter; state.page = 1;
      document.querySelectorAll('[data-filter]').forEach(item => item.classList.toggle('active', item === button)); renderTable();
    }));
    $('#stockRows').addEventListener('click', event => { const button = event.target.closest('[data-code]'); if (button) openStock(button.dataset.code); });
    $('#prevPage').addEventListener('click', () => { state.page = Math.max(1, state.page - 1); renderTable(); });
    $('#nextPage').addEventListener('click', () => { state.page += 1; renderTable(); });
    $('#prevSignalPage').addEventListener('click', () => { state.signalPage = Math.max(1, state.signalPage - 1); renderSignalTable(); });
    $('#nextSignalPage').addEventListener('click', () => { state.signalPage += 1; renderSignalTable(); });
    $('#signalRows').addEventListener('click', event => { const button = event.target.closest('[data-code]'); if (button) openStock(button.dataset.code); });
    $('#archiveRows').addEventListener('click', event => { const button = event.target.closest('[data-code]'); if (button) openStock(button.dataset.code); });
    $('#refreshNow').addEventListener('click', refreshNow);
    $('#refreshMonitor').addEventListener('click', refreshNow);
    $('#refreshDaily').addEventListener('click', refreshDaily);
    $('#storageDirectory').addEventListener('input', () => { state.storageDirty = true; $('#storageStatus').textContent = '路径有更改，保存后会迁移当前数据。'; });
    $('#saveStorageDirectory').addEventListener('click', saveStorageDirectory);
    $('#stopMonitor').addEventListener('click', stopMonitor);
    $('#downloadCsv').addEventListener('click', exportCsv);
    $('#closeDialog').addEventListener('click', () => $('#stockDialog').close());
    $('#stockDialog').addEventListener('click', event => { if (event.target === $('#stockDialog')) $('#stockDialog').close(); });
    $('#stockDialog').addEventListener('close', () => { state.chartRequest += 1; state.chartPending = false; destroyCharts(); });
    $('#refreshChart').addEventListener('click', () => loadChart(state.period, true));
    $('#archiveSearch').addEventListener('input', event => { state.archiveQuery = event.target.value; state.archivePage = 1; loadArchive(); });
    $('#archiveSide').addEventListener('change', event => { state.archiveSide = event.target.value; state.archivePage = 1; loadArchive(); });
    $('#archiveState').addEventListener('change', event => { state.archiveState = event.target.value; state.archivePage = 1; loadArchive(); });
    $('#archiveBoard').addEventListener('change', event => { state.archiveBoard = event.target.value; state.archivePage = 1; loadArchive(); });
    $('#prevArchivePage').addEventListener('click', () => { state.archivePage = Math.max(1, state.archivePage-1); loadArchive(); });
    $('#nextArchivePage').addEventListener('click', () => { state.archivePage += 1; loadArchive(); });
    $('#downloadArchive').addEventListener('click', downloadArchivePage);
    $('#refreshArchive').addEventListener('click', refreshArchive);
    document.querySelectorAll('.period-button').forEach(button => button.addEventListener('click', () => {
      document.querySelectorAll('.period-button').forEach(item => item.classList.toggle('active', item === button));
      loadChart(button.dataset.period, true);
    }));
  }

  async function init() {
    wireEvents();
    await Promise.all([loadSnapshot(), pollStatus()]);
    if (window.MACDGP_STATIC) {
      $('#liveStatus').textContent = '在线历史快照 · 非实时';
      $('#pageSubtitle').textContent = `历史研究快照，截至 ${state.snapshot.meta.asOf}；实时行情请使用电脑端。`;
      for (const id of ['refreshNow', 'refreshMonitor', 'refreshDaily', 'saveStorageDirectory', 'stopMonitor', 'refreshChart','refreshArchive']) {
        $(`#${id}`).disabled = true;
        $(`#${id}`).title = '在线历史快照；电脑端提供此操作';
      }
      $('#storageDirectory').disabled = true;
    } else window.setInterval(pollStatus, 3000);
    window.setInterval(() => {
      if (!window.MACDGP_STATIC && !state.stopped && $('#stockDialog').open && !state.chartPending) loadChart(state.period, false);
    }, 60000);
  }

  init().catch(error => {
    $('#liveStatus').classList.add('error');
    $('#liveStatus').innerHTML = `<span class="status-dot"></span>页面初始化失败：${escapeHtml(error.message)}`;
    $('#stockRows').innerHTML = `<tr><td colspan="10" class="loading-cell">${escapeHtml(error.message)}</td></tr>`;
  });
})();
