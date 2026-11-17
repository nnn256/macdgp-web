(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const state = { tab: 'scan', filter: 'all', page: 1, pageSize: 40, query: '', board: 'ALL', snapshot: null, rows: [], signalPage: 1, signalPageSize: 40, archivePage: 1, archivePageSize: 50, archiveQuery: '', archiveSide: 'top', archiveState: 'all', archiveBoard: 'all', archiveResult: null, archiveLoading: false, archiveRequest: 0, charts: [], resizeObservers: [], selectedCode: null, period: 'day', chartRequest: 0, chartPending: false, storageDirty: false, stopped: false, lastRefreshAt: null };
  const boardNames = { MAIN: '主板', CHINEXT: '创业板', STAR: '科创板', BJ: '北交所', OTHER: '其他' };
  Object.assign(state, { verificationPage: 1, verificationPageSize: 50, verificationQuery: '', verificationFilter: 'all', verificationRequest: 0, verificationResult: null, verificationSummary: null, verificationAlerts: [], verificationLoading: false, verificationExpanded: new Set(), verificationDrafts: new Map(), verificationBusy: false, verificationLastLoad: 0, computeLoading: false, computeLastLoad: 0, computeDirty: false, benchmarkActive: false, benchmarkPending: false, extensionPolling: false, notificationEnabled: false, notificationsEnabledAt: 0, alertBaseline: false, knownAlertIds: new Set(), replayActive: false });
  const pageTitles = {
    scan: ['全市场课程筛选', 'MACD日期窗口筛选 · 命中项仍须核验筹码与图形条件'],
    backtest: ['回测与复测', '只呈现可复算的 MACD 子条件实验，不等同课程完整绩效'],
    flow: ['资金迹象', '展示盘口和量价代理字段；资金账户身份保持未知'],
    monitor: ['实时监控', '全市场批次轮询 · 课程日线信号等待收盘确认'],
    archive: ['全市场背离', '已归档的 MACD DIF 顶底背离；各股票日期分开标注'],
    verification: ['核验与提醒', '确认后按实际交易日持续核验；每阶段收盘变化与人工复核分别记录'],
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
      if (path === '/api/compute') return apiFile('compute.json');
      if (path.startsWith('/api/verification')) return loadStaticVerification(path);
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
  let staticVerificationPromise;
  async function loadStaticVerification(path) {
    if (path === '/api/verification/summary') {
      try { return await apiFile('verification-summary.json'); }
      catch (_) { return (await staticVerification()).summary || {}; }
    }
    const payload = await staticVerification();
    if (path.startsWith('/api/verification/alerts')) {
      const rows = (payload.alerts || []).filter(row => !row.readAt);
      return { rows, total: rows.length, page: 1, pageSize: rows.length };
    }
    if (path === '/api/verification/status') return { state: 'snapshot', staticMode: true };
    const params = new URLSearchParams(path.split('?')[1] || '');
    const query = (params.get('q') || '').trim().toLowerCase();
    const filter = params.get('state') || 'all';
    const rows = (payload.signals || payload.rows || []).filter(row => {
      if (query && !`${row.code} ${row.name}`.toLowerCase().includes(query)) return false;
      return filter === 'all' || (filter === 'reviewed' ? row.review?.verified : filter === 'historical' ? row.historical : row.status === filter);
    }).sort((a,b) => String(b.confirmedAt || '').localeCompare(String(a.confirmedAt || '')) || String(a.id).localeCompare(String(b.id)));
    const pageSize = Math.max(1, Math.min(100, Number(params.get('pageSize')) || 50));
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    const page = Math.min(totalPages, Math.max(1, Number(params.get('page')) || 1));
    return { rows: rows.slice((page-1)*pageSize, page*pageSize), total: rows.length, page, pageSize, totalPages };
  }

  function staticVerification() {
    if (!staticVerificationPromise) staticVerificationPromise = apiFile('verification.json').catch(error => { staticVerificationPromise = null; throw error; });
    return staticVerificationPromise;
  }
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

  const bytesText = value => value == null || !Number.isFinite(Number(value)) ? '未取得' : `${(Number(value)/1073741824).toFixed(1)} GB`;
  const dateText = value => value ? String(value).slice(0,10) : '--';
  const localNowText = () => new Date().toLocaleString('zh-CN', {hour12:false,timeZone:'Asia/Shanghai'});
  const verificationStates = { pending:'跟踪中', complete:'阶段完成', pending_data:'等待数据' };
  const pendingReasons = { confirmation_close_revised:'确认日收盘口径修订，暂停新增核验',daily_price_revision:'已存日K价格修订，暂停新增核验',daily_series_gap:'新旧日K不重叠，等待连续数据',missing_daily_bars:'缺少同口径日线',missing_closed_daily_bars:'缺少完整日线',daily_data_stale_or_no_new_security_session:'日线偏旧或暂无新的个股交易日' };
  const verificationMessage = (message, error = false) => { const node = $('#verificationStatus'); node.textContent = message; node.classList.toggle('error', error); };
  const verifiedRows = () => state.verificationResult?.rows || [];

  async function loadCompute() {
    if (state.computeLoading) return;
    state.computeLoading = true;
    state.computeLastLoad = Date.now();
    try {
      const data = await api('/api/compute');
      const hardware = data.hardware || {}, system = data.system || {}, process = data.process || {}, gpu = data.gpu || {}, execution = data.execution || {};
      const performance = data.performance || data.lastPerformance || data.lastScan || execution.performance || {};
      const config = data.config || execution.config || {};
      if (!state.computeDirty) { $('#computeBackend').value = config.backend || execution.requestedBackend || 'auto'; $('#computeWorkers').value = config.workers ?? ''; }
      const usedGpu = performance.actualGpuUsed === true || execution.actualGpuUsed === true;
      const backend = performance.backend || execution.backend || '未记录';
      const executionLabel = performance.backend ? (usedGpu ? `${backend} · GPU 已使用` : `${backend} · CPU 执行`) : `尚无执行记录 · 推荐 ${backend}`;
      const memoryLoad = Number(system.memoryLoadPercent);
      const cards = [
        ['CPU', hardware.cpuName || '未取得型号', `${comma(hardware.logicalCores)} 个逻辑核心${data.cpu?.numbaAvailable ? ' · Numba 可用' : ''}`],
        ['系统可用内存', bytesText(system.availableMemoryBytes), `总量 ${bytesText(hardware.totalMemoryBytes)} · 进程占用 ${bytesText(process.rssBytes)}`],
        ['显卡', gpu.name || (gpu.available ? '检测到设备' : '未检测到可用设备'), `显存 ${bytesText(gpu.freeMemoryBytes)} / ${bytesText(gpu.totalMemoryBytes)} · ${gpu.kernelTested ? '内核已测试' : '内核未测试'}`],
        ['实际计算后端', executionLabel, `并发 ${comma(performance.workers || execution.recommendedWorkers)} · 每批 ${comma(execution.batchSize)} · 在途上限 ${comma(execution.maxInflight)}`]
      ];
      $('#computeGrid').innerHTML = cards.map(([label,value,note], index) => `<div class="compute-card"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b><small>${escapeHtml(note)}</small>${index === 1 && Number.isFinite(memoryLoad) ? `<div class="resource-meter" role="meter" aria-label="系统内存使用率" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.max(0,Math.min(100,memoryLoad))}"><i style="width:${Math.max(0,Math.min(100,memoryLoad))}%"></i></div><small>已用 ${fmt(memoryLoad,1)}%</small>` : ''}</div>`).join('');
      const seconds = performance.elapsedSeconds;
      $('#computeExecution').innerHTML = [
        ['本次 / 最近耗时', seconds == null ? '尚无执行记录' : `${fmt(seconds,2)} 秒`],
        ['缓存命中 / 未命中', `${comma(performance.cacheHits)} / ${comma(performance.cacheMisses)}`],
        ['内存预留', bytesText(execution.memoryReserveBytes)],
        ['实际 GPU 参与', usedGpu ? '是' : '否']
      ].map(([key,value]) => `<span class="header-tag">${escapeHtml(key)} <b>${escapeHtml(value)}</b></span>`).join('') + `<span class="execution-note">${escapeHtml(gpu.reason || '设备可用性与本次实际计算分别记录。')}${window.MACDGP_STATIC ? ' 此处为导出时资源快照，不是当前电脑状态。' : ''}</span>`;
      const observed = data.observedAt || data.updatedAt;
      $('#computeMeta').textContent = `${window.MACDGP_STATIC ? '静态资源快照' : '本机资源'} · ${observed ? '更新 '+timeText(observed) : window.MACDGP_STATIC ? '导出时间未记录' : '读取于 '+localNowText()} · 显卡检测成功不等于扫描已使用 GPU`;
      if (data.benchmark) renderBenchmark(data.benchmark);
      state.computeLastLoad = Date.now();
    } catch (error) {
      $('#computeMeta').textContent = window.MACDGP_STATIC ? '静态网页未包含资源快照；电脑端可读取本机 CPU、内存和显卡。' : `资源状态暂不可读：${error.message}`;
      if (!state.computeLastLoad) $('#computeGrid').innerHTML = '<div class="empty-note">当前没有可展示的资源数据。</div>';
    } finally { state.computeLoading = false; }
  }

  async function saveComputeConfig() {
    const button = $('#saveCompute'), output = $('#computeConfigStatus');
    const rawWorkers = $('#computeWorkers').value.trim();
    const workers = rawWorkers ? Number(rawWorkers) : null;
    if (workers != null && (!Number.isInteger(workers) || workers < 1 || workers > 8)) { output.textContent = '并发数需为 1–8 的整数，或留空自动选择。'; return; }
    button.disabled = true;
    try {
      const result = await api('/api/compute/config', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({backend:$('#computeBackend').value,workers})});
      state.computeDirty = false;
      output.textContent = result.message || result.reason || (result.saved ? '计算设置已保存，后续扫描使用此配置；真实后端以执行记录为准。' : '计算设置未保存。');
      await loadCompute();
    } catch (error) { output.textContent = `设置未保存：${error.message}`; }
    finally { button.disabled = false; }
  }

  function renderBenchmark(data) {
    state.benchmarkActive = data.state === 'running' || data.state === 'queued';
    $('#benchmarkCompute').disabled = Boolean(window.MACDGP_STATIC || state.benchmarkActive);
    $('#saveCompute').disabled = Boolean(window.MACDGP_STATIC || state.benchmarkActive);
    const result = data.result || data;
    const equality = result.sameValues ?? result.equivalent ?? result.passed ?? result.parityPassed;
    const seconds = result.elapsedSeconds ?? data.elapsedSeconds;
    $('#computeBenchmark').textContent = state.benchmarkActive ? '正在后台验证 CPU / GPU 同值和实际耗时；完成前不改变计算标签。' : data.state === 'idle' ? '尚未执行显卡验证与测速。' : `显卡验证：${equality === true ? '同值核对通过' : equality === false ? '同值核对未通过' : data.state === 'error' ? '失败' : 'GPU 同值未验证'} · 总耗时 ${seconds == null ? '未记录' : fmt(seconds,3)+' 秒'}${result.cpuSeconds == null ? '' : ' · CPU '+fmt(result.cpuSeconds,4)+' 秒'}${result.gpuSeconds == null ? '' : ' · GPU '+fmt(result.gpuSeconds,4)+' 秒'}${result.gpuSpeedup == null ? '' : ' · GPU相对速度 '+fmt(result.gpuSpeedup,2)+'×'}${result.backend ? ' · 本批较快后端 '+result.backend : ''}${result.error || data.error || result.reason ? ' · '+(result.error || data.error || result.reason) : ''}`;
  }

  async function pollBenchmark() {
    if (state.benchmarkPending || window.MACDGP_STATIC) return;
    state.benchmarkPending = true;
    try { renderBenchmark(await api('/api/compute/benchmark/status')); }
    catch (error) { $('#computeBenchmark').textContent = `测速状态暂不可读：${error.message}`; }
    finally { state.benchmarkPending = false; }
  }

  async function benchmarkCompute() {
    if (state.benchmarkActive) return;
    $('#benchmarkCompute').disabled = true;
    try { const result = await api('/api/compute/benchmark', {method:'POST'}); renderBenchmark(result); await pollBenchmark(); }
    catch (error) { $('#computeBenchmark').textContent = `显卡验证未启动：${error.message}`; $('#benchmarkCompute').disabled = false; }
  }

  async function loadVerification({ silent = false } = {}) {
    const request = ++state.verificationRequest;
    state.verificationLastLoad = Date.now();
    let loaded = false;
    state.verificationLoading = true;
    $('#downloadVerification').disabled = true;
    if (!silent) verificationMessage(window.MACDGP_STATIC ? '读取导出的核验快照…' : '读取核验记录…');
    const params = new URLSearchParams({ page:state.verificationPage, pageSize:state.verificationPageSize, q:state.verificationQuery, state:state.verificationFilter });
    try {
      const results = await Promise.allSettled([
        api('/api/verification?' + params), api('/api/verification/summary'),
        api('/api/verification/alerts?unread=true'), api('/api/verification/status')
      ]);
      if (request !== state.verificationRequest) return;
      if (results[0].status !== 'fulfilled') throw results[0].reason;
      if (results[0].value.total && !results[0].value.rows.length && state.verificationPage > results[0].value.totalPages) { state.verificationPage = results[0].value.totalPages; return loadVerification({silent}); }
      state.verificationResult = results[0].value;
      state.verificationResult.filters = {q:state.verificationQuery,state:state.verificationFilter};
      loaded = true;
      state.verificationPage = results[0].value.page;
      if (results[1].status === 'fulfilled') state.verificationSummary = results[1].value;
      if (results[2].status === 'fulfilled') { state.verificationAlerts = results[2].value.rows || []; handleAlertNotifications(state.verificationAlerts); }
      renderVerification(); renderVerificationSummary(); renderVerificationAlerts();
      const status = results[3].status === 'fulfilled' ? results[3].value : {};
      state.replayActive = status.state === 'running' || status.state === 'queued';
      $('#replayVerification').disabled = Boolean(window.MACDGP_STATIC || state.replayActive || state.verificationBusy);
      if (state.replayActive) verificationMessage(`历史缓存回填中 ${comma(status.done || status.processed || 0)} / ${comma(status.total || 0)}；回填完成后自动读取记录。`);
      else if (status.state === 'error' || status.state === 'interrupted') verificationMessage(`历史回填未完成：${status.error || status.reason || '任务中断'}。已有核验记录保留。`, true);
      else verificationMessage(window.MACDGP_STATIC ? '静态模式：显示导出时的核验记录；回填、备注保存和提醒已读操作请使用电脑端。' : `核验记录已更新 ${localNowText()}。阶段天数从确认后下一根完整交易日累计；等待数据时不补算。`);
      state.verificationLastLoad = Date.now();
    } catch (error) {
      if (request !== state.verificationRequest) return;
      verificationMessage(window.MACDGP_STATIC ? '静态网页未包含核验快照；请使用电脑端生成核验记录后重新导出网页。' : `核验记录读取失败：${error.message}`, !window.MACDGP_STATIC);
      if (!state.verificationResult) $('#verificationRows').innerHTML = '<tr><td colspan="7" class="loading-cell">暂无可展示的核验记录。</td></tr>';
    } finally {
      if (request === state.verificationRequest) { state.verificationLoading = false; $('#downloadVerification').disabled = !loaded || !state.verificationResult?.total; }
    }
  }

  function renderVerificationSummary() {
    const data = state.verificationSummary || {};
    const values = [['跟踪记录',data.total],['跟踪中 / 待数据',`${comma(data.pending)} / ${comma(data.pendingData)}`],['阶段完成 / 人工复核',`${comma(data.complete)} / ${comma(data.reviewed)}`],['历史回填 / 未读提醒',`${comma(data.historical)} / ${comma(data.unreadAlerts)}`]];
    $('#verificationMetrics').innerHTML = values.map(([label,value]) => `<div class="verification-metric"><span>${label}</span><b>${typeof value === 'string' ? value : comma(value)}</b></div>`).join('');
    const scope = window.MACDGP_STATIC && data.snapshotRows != null ? `静态仅最近 ${comma(data.snapshotRows)} 条；完整 ${comma(data.total)} 条请在电脑端查看 · ` : '';
    $('#verificationMeta').textContent = `${scope}记录截至 ${timeText(data.asOf)} · 阶段 ${(data.stageDays || [1,3,5,10,20]).join(' / ')} 个实际交易日 · 顶背离复核下行，底背离复核上行`;
    const badge = $('#verificationBadge'); badge.textContent = comma(data.unreadAlerts); badge.hidden = !data.unreadAlerts;
  }

  function renderVerification() {
    const result = state.verificationResult;
    if (!result) return;
    $('#verificationPageText').textContent = result.total ? `第 ${comma((result.page-1)*result.pageSize+1)}–${comma((result.page-1)*result.pageSize+result.rows.length)} 条 / 共 ${comma(result.total)} 条` : '没有符合条件的核验记录';
    $('#prevVerificationPage').disabled = result.page <= 1 || state.verificationLoading;
    $('#nextVerificationPage').disabled = result.page*result.pageSize >= result.total || state.verificationLoading;
    $('#verificationRows').innerHTML = result.rows.length ? result.rows.map(row => {
      const id = escapeHtml(row.id), open = state.verificationExpanded.has(row.id);
      const label = verificationStates[row.status] || row.status || '未知';
      return `<tr><td><button class="stock-link" data-code="${escapeHtml(row.code)}">${escapeHtml(row.code)} ${escapeHtml(row.name || '')}</button><small>${row.kind === 'top' ? '顶背离 · 下行复核' : '底背离 · 上行复核'}</small></td><td>${escapeHtml(dateText(row.confirmedAt))}<small>首次 ${escapeHtml(timeText(row.firstRecordedAt))}</small></td><td>${escapeHtml(row.dataAsOf || '--')}<small>${row.pendingData ? escapeHtml(pendingReasons[row.pendingReason] || row.pendingReason || '待完整日线数据') : '完整日线'}</small></td><td><span class="verify-days">${comma(row.actualElapsedDays)}</span> 个交易日</td><td>${row.nextStageDays == null ? '全部阶段完成' : `${row.nextStageDays} 日阶段`}<small>${row.nextStageDays == null ? '' : `还需 ${comma(row.remainingDays)} 个实际交易日`}</small></td><td><span class="badge ${row.pendingData ? 'pending' : row.status === 'complete' ? 'watch' : 'blue'}">${escapeHtml(label)}</span><small>${row.historical ? '历史回填' : '持续跟踪'}${row.review?.verified ? ' · 已人工复核' : ''}${row.boundaryBreachedAt ? ' · 价格已越界' : ''}</small></td><td><button class="button detail-toggle" data-detail="${id}" aria-expanded="${open}" aria-controls="verification-detail-${id}">${open ? '收起' : '展开'}</button></td></tr>${open ? verificationDetail(row) : ''}`;
    }).join('') : '<tr><td colspan="7" class="loading-cell">没有符合筛选条件的核验记录。</td></tr>';
    $('#prevVerificationPage').disabled = result.page <= 1;
    $('#nextVerificationPage').disabled = result.page*result.pageSize >= result.total;
  }

  function verificationDetail(row) {
    const id = escapeHtml(row.id);
    const review = state.verificationDrafts.get(row.id) || row.review || {};
    const stages = (row.stages || []).map(stage => {
      const complete = stage.status === 'complete';
      const directional = stage.directionalReturn;
      const direction = !complete ? '等待数据' : directional == null ? '未知' : directional > 0 ? '符合背离方向' : directional < 0 ? '与背离方向相反' : '收盘持平';
      return `<tr><td>${stage.days} 日</td><td>${complete ? '已完成' : `待 ${comma(stage.remainingDays)} 个交易日`}</td><td>${escapeHtml(dateText(stage.targetDate))}</td><td>${fmt(stage.close)}</td><td class="${stage.rawReturn > 0 ? 'change-up' : stage.rawReturn < 0 ? 'change-down' : ''}">${pct(stage.rawReturn)}</td><td>${escapeHtml(direction)}<small>方向调整 ${pct(directional)}</small></td><td>${stage.boundaryBreachedAt ? escapeHtml(dateText(stage.boundaryBreachedAt)) : complete ? '阶段内未越界' : '--'}</td></tr>`;
    }).join('');
    return `<tr class="verification-detail-row" id="verification-detail-${id}"><td colspan="7"><div class="verification-detail"><div><div class="verification-detail-meta"><span>确认日基准收盘 <b>${fmt(row.baselineClose)}</b>（${escapeHtml(dateText(row.baselineAt))}）</span><span>价格边界 <b>${fmt(row.boundaryPrice)}</b></span><span>最近核验 ${escapeHtml(timeText(row.lastCheckedAt))}</span><span>算法 ${escapeHtml(row.algorithmVersion || '--')}</span></div><div class="table-wrap"><table class="verification-stage-table"><thead><tr><th>阶段</th><th>实际天数状态</th><th>阶段交易日</th><th>收盘价</th><th>收盘涨跌</th><th>方向复核</th><th>越界日期</th></tr></thead><tbody>${stages || '<tr><td colspan="7">暂无阶段记录。</td></tr>'}</tbody></table></div><p class="verification-note">收盘变化相对确认日收盘；顶背离的方向调整值为涨跌幅取反，底背离为原涨跌幅。记录用于复核观察，不自动判定课程通过。</p><button class="button" data-code="${escapeHtml(row.code)}">打开 K 线与 MACD</button></div><form class="verification-review" data-review-form="${id}"><label for="review-note-${id}">人工复核备注</label><textarea id="review-note-${id}" name="note" maxlength="4000" ${window.MACDGP_STATIC ? 'disabled' : ''}>${escapeHtml(review.note || '')}</textarea><label class="review-check"><input type="checkbox" name="verified" ${review.verified ? 'checked' : ''} ${window.MACDGP_STATIC ? 'disabled' : ''}>已人工核对本条记录</label><button class="button primary" type="submit" ${window.MACDGP_STATIC ? 'disabled' : ''}>保存复核</button><p>保存于 ${escapeHtml(timeText(row.review?.reviewedAt))}。人工复核与各阶段数值分别保留。</p><div role="status" class="review-status"></div></form></div></td></tr>`;
  }

  function renderVerificationAlerts() {
    const rows = state.verificationAlerts;
    $('#verificationAlerts').innerHTML = rows.length ? rows.map(alert => `<div class="verification-alert ${alert.readAt ? '' : 'unread'}"><div><b>${escapeHtml(alert.code || '')} ${escapeHtml(alert.name || '')} · ${alert.type === 'stage_complete' ? `${alert.days} 日阶段完成` : '新确认背离'}</b><p>${escapeHtml(alert.message || '')}</p><small>${escapeHtml(timeText(alert.createdAt))}${alert.historical || alert.payload?.historical ? ' · 历史回填' : ''}</small></div><div class="verification-actions"><button class="button" data-alert-stock="${escapeHtml(alert.code || '')}">查看个股</button><button class="button" data-alert-ack="${escapeHtml(alert.id)}" ${window.MACDGP_STATIC ? 'disabled' : ''}>标为已读</button></div></div>`).join('') : '<div class="empty-note">暂无未读提醒。新确认事件及后续阶段完成会在此记录。</div>';
  }

  function handleAlertNotifications(alerts) {
    for (const alert of alerts) {
      const known = state.knownAlertIds.has(alert.id);
      state.knownAlertIds.add(alert.id);
      if (known || !state.alertBaseline || !state.notificationEnabled || window.MACDGP_STATIC || alert.historical || alert.payload?.historical || alert.readAt || new Date(alert.createdAt).getTime() < state.notificationsEnabledAt || Notification.permission !== 'granted') continue;
      if (!['new_signal','stage_complete'].includes(alert.type)) continue;
      const notification = new Notification(`${alert.code} ${alert.name || ''} · 背离核验`, { body:alert.message || (alert.type === 'stage_complete' ? `${alert.days} 日阶段完成` : '新确认背离'), tag:`macdgp-${alert.id}` });
      notification.onclick = () => { window.focus(); switchTab('verification'); notification.close(); };
    }
    state.alertBaseline = true;
  }

  async function enableNotifications() {
    if (window.MACDGP_STATIC) return;
    if (!('Notification' in window)) { $('#notificationStatus').textContent = '当前浏览器不支持系统通知；页内提醒仍可使用。'; return; }
    let permission;
    try { permission = await Notification.requestPermission(); }
    catch (error) { $('#notificationStatus').textContent = `系统通知未启用：${error.message}。页内提醒仍可使用。`; return; }
    state.notificationEnabled = permission === 'granted';
    state.notificationsEnabledAt = Date.now();
    $('#notificationStatus').textContent = state.notificationEnabled ? '本次打开期间已启用系统通知。仅新到提醒会通知，已加载记录和历史回填不弹出。' : '未获系统通知授权；继续使用页内提醒。';
    $('#enableNotifications').textContent = state.notificationEnabled ? '系统通知已启用' : '重新启用系统通知';
  }

  async function saveVerificationReview(form) {
    const button = form.querySelector('button[type="submit"]'), output = form.querySelector('.review-status');
    button.disabled = true;
    try {
      const row = await api(`/api/verification/${encodeURIComponent(form.dataset.reviewForm)}/review`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ note:form.elements.note.value, verified:form.elements.verified.checked }) });
      const index = verifiedRows().findIndex(item => item.id === row.id); if (index >= 0) state.verificationResult.rows[index] = row;
      state.verificationDrafts.delete(row.id);
      output.textContent = '复核已保存';
      state.verificationSummary = await api('/api/verification/summary'); renderVerificationSummary();
    } catch (error) { output.textContent = `保存失败：${error.message}`; }
    finally { button.disabled = false; }
  }

  async function acknowledgeVerificationAlert(button) {
    button.disabled = true;
    try { await api(`/api/verification/alerts/${encodeURIComponent(button.dataset.alertAck)}/ack`, { method:'POST' }); await loadVerification({silent:true}); }
    catch (error) { verificationMessage(`提醒未标记：${error.message}`, true); button.disabled = false; }
  }

  async function replayVerification() {
    if (state.verificationBusy || state.replayActive) return;
    state.verificationBusy = true; $('#replayVerification').disabled = true;
    try { const response = await api('/api/verification/replay', {method:'POST'}); state.replayActive = response.state === 'running' || response.state === 'queued'; verificationMessage(response.message || response.reason || '本机历史缓存回填已启动；页面将自动读取进度。'); await loadVerification({silent:true}); }
    catch (error) { verificationMessage(`历史缓存回填未启动：${error.message}`, true); }
    finally { state.verificationBusy = false; $('#replayVerification').disabled = Boolean(window.MACDGP_STATIC || state.replayActive); }
  }

  function downloadText(text, filename, type = 'text/csv;charset=utf-8') {
    const url = URL.createObjectURL(new Blob(['\ufeff',text], {type}));
    const link = document.createElement('a'); link.href = url; link.download = filename; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function exportVerification() {
    if (state.verificationLoading || !state.verificationResult?.total) return;
    const button = $('#downloadVerification'); button.disabled = true;
    const params = new URLSearchParams(state.verificationResult.filters || {q:state.verificationQuery,state:state.verificationFilter});
    try {
      if (window.MACDGP_STATIC) {
        const payload = await loadStaticVerification('/api/verification?' + params + '&pageSize=100&page=1');
        const all = await staticVerification();
        const selected = new Set();
        for (let page = 1; page <= payload.totalPages; page++) { const result = await loadStaticVerification('/api/verification?' + params + `&pageSize=100&page=${page}`); result.rows.forEach(row => selected.add(row.id)); }
        const rows = (all.signals || all.rows || []).filter(row => selected.has(row.id));
        const columns = ['id','code','name','kind','confirmedAt','firstRecordedAt','dataAsOf','actualElapsedDays','nextStageDays','status','historical'];
        const stageColumns = [1,3,5,10,20].flatMap(days => ['status','targetDate','close','rawReturn','directionalReturn','boundaryBreachedAt'].map(key => `day${days}_${key}`));
        const csv = [columns.concat(stageColumns,['reviewVerified','reviewNote']), ...rows.map(row => columns.map(key => row[key] ?? '').concat([1,3,5,10,20].flatMap(days => { const stage = row.stages?.find(item => item.days === days) || {}; return ['status','targetDate','close','rawReturn','directionalReturn','boundaryBreachedAt'].map(key => stage[key] ?? ''); }),[row.review?.verified || false,row.review?.note || '']))].map(row => row.map(value => `"${String(value).replaceAll('"','""')}"`).join(',')).join('\r\n');
        downloadText(csv,'MACD核验记录_静态筛选.csv');
      } else {
        const response = await fetch('/api/verification/export.csv?' + params, {cache:'no-store'});
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        downloadText(await response.text(),'MACD核验记录_筛选.csv');
      }
      verificationMessage(`已导出当前筛选的全部 ${comma(state.verificationResult.total)} 条核验记录。`);
    } catch (error) { verificationMessage(`导出失败：${error.message}`, true); }
    finally { button.disabled = false; }
  }

  async function pollExtensions() {
    if (window.MACDGP_STATIC || document.hidden || state.stopped || state.extensionPolling) return;
    state.extensionPolling = true;
    try {
      if (state.tab === 'data' && Date.now()-state.computeLastLoad >= 10000) await loadCompute();
      if (state.tab === 'data' && state.benchmarkActive) await pollBenchmark();
      if (state.tab === 'verification' && !state.verificationLoading && !state.verificationBusy && !$('#verificationRows').contains(document.activeElement) && Date.now()-state.verificationLastLoad >= 10000) await loadVerification({silent:true});
    } finally { state.extensionPolling = false; }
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

  let snapshotPending;
  function loadSnapshot() {
    if (!snapshotPending) snapshotPending = readSnapshot().finally(() => { snapshotPending = null; });
    return snapshotPending;
  }

  async function readSnapshot() {
    const snapshot = await api('/api/snapshot');
    state.snapshot = snapshot;
    state.rows = snapshot.stocks;
    renderMetrics(); renderTable(); renderBacktest(); renderSignalTable();
    $('#asOf').textContent = snapshot.meta.asOf || '--';
    renderQuality(snapshot.meta.monitor);
  }

  let latestFinishedAt = null;
  let latestDailyRefreshAt = null;
  let statusPending = false;
  let statusInitialized = false;
  async function pollStatus() {
    if (state.stopped || statusPending || document.hidden) return;
    statusPending = true;
    try {
      const status = await api('/api/status');
      setLiveStatus(status);
      if (state.snapshot) renderQuality(status);
      let snapshotChanged = false;
      if (status.scan?.finishedAt && status.scan.finishedAt !== latestFinishedAt && status.scan.state !== 'running') {
        latestFinishedAt = status.scan.finishedAt;
        snapshotChanged = statusInitialized;
      }
      if (status.dailyRefresh?.updatedAt && status.dailyRefresh.updatedAt !== latestDailyRefreshAt && status.dailyRefresh.state !== 'running') {
        latestDailyRefreshAt = status.dailyRefresh.updatedAt;
        snapshotChanged = statusInitialized;
      }
      statusInitialized = true;
      if (snapshotChanged) await loadSnapshot();
    } catch (error) {
      $('#liveStatus').classList.add('error');
      $('#liveStatus').innerHTML = `<span class="status-dot"></span>状态读取失败：${escapeHtml(error.message)}`;
    } finally { statusPending = false; }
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
    if (tab === 'verification') loadVerification();
    if (tab === 'data') { loadCompute(); if (!window.MACDGP_STATIC) pollBenchmark(); }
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
    if (state.tab === 'verification') return exportVerification();
    if (state.tab === 'archive') return downloadArchivePage();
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
    $('#verificationSearch').addEventListener('input', event => { state.verificationQuery = event.target.value; state.verificationPage = 1; loadVerification(); });
    $('#verificationState').addEventListener('change', event => { state.verificationFilter = event.target.value; state.verificationPage = 1; loadVerification(); });
    $('#prevVerificationPage').addEventListener('click', () => { if (!state.verificationLoading) { state.verificationPage = Math.max(1,state.verificationPage-1); loadVerification(); } });
    $('#nextVerificationPage').addEventListener('click', () => { if (!state.verificationLoading) { state.verificationPage += 1; loadVerification(); } });
    $('#refreshVerification').addEventListener('click', () => loadVerification());
    $('#replayVerification').addEventListener('click', replayVerification);
    $('#downloadVerification').addEventListener('click', exportVerification);
    $('#enableNotifications').addEventListener('click', enableNotifications);
    $('#refreshCompute').addEventListener('click', loadCompute);
    $('#computeBackend').addEventListener('change', () => { state.computeDirty = true; });
    $('#computeWorkers').addEventListener('input', () => { state.computeDirty = true; });
    $('#saveCompute').addEventListener('click', saveComputeConfig);
    $('#benchmarkCompute').addEventListener('click', benchmarkCompute);
    $('#verificationRows').addEventListener('click', event => {
      const stock = event.target.closest('[data-code]'); if (stock) { openStock(stock.dataset.code); return; }
      const detail = event.target.closest('[data-detail]'); if (!detail) return;
      if (state.verificationExpanded.has(detail.dataset.detail)) state.verificationExpanded.delete(detail.dataset.detail);
      else state.verificationExpanded.add(detail.dataset.detail);
      renderVerification();
    });
    $('#verificationRows').addEventListener('submit', event => { const form = event.target.closest('[data-review-form]'); if (form) { event.preventDefault(); saveVerificationReview(form); } });
    $('#verificationRows').addEventListener('input', event => { const form = event.target.closest('[data-review-form]'); if (form) state.verificationDrafts.set(form.dataset.reviewForm,{note:form.elements.note.value,verified:form.elements.verified.checked}); });
    $('#verificationRows').addEventListener('change', event => { const form = event.target.closest('[data-review-form]'); if (form) state.verificationDrafts.set(form.dataset.reviewForm,{note:form.elements.note.value,verified:form.elements.verified.checked}); });
    $('#verificationAlerts').addEventListener('click', event => {
      const ack = event.target.closest('[data-alert-ack]'); if (ack) { acknowledgeVerificationAlert(ack); return; }
      const stock = event.target.closest('[data-alert-stock]'); if (stock) openStock(stock.dataset.alertStock);
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { pollStatus(); pollExtensions(); } });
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
      for (const id of ['refreshNow', 'refreshMonitor', 'refreshDaily', 'saveStorageDirectory', 'stopMonitor', 'refreshChart','refreshArchive','replayVerification','enableNotifications','saveCompute','benchmarkCompute']) {
        $(`#${id}`).disabled = true;
        $(`#${id}`).title = '在线历史快照；电脑端提供此操作';
      }
      $('#storageDirectory').disabled = true;
      $('#computeBackend').disabled = true; $('#computeWorkers').disabled = true;
      $('#notificationStatus').textContent = '静态模式只展示导出时提醒；系统通知和已读操作请使用电脑端。';
    } else { window.setInterval(pollStatus, 3000); window.setInterval(pollExtensions, 3000); }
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
