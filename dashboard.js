(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const review = window.courseVerification;
  const courseAsOf = () => state.snapshot?.meta?.asOf;
  const workbenchMode = window.MACDGP_STATIC ? 'static' : document.body?.dataset.workbenchMode || 'preview';
  const canEditWorkbench = workbenchMode === 'local';
  const canScanQuotes = canEditWorkbench || workbenchMode === 'scan';
  const state = { tab: 'scan', filter: 'all', page: 1, pageSize: 40, query: '', board: 'ALL', snapshot: null, latestStatus: null, rows: [], signalPage: 1, signalPageSize: 40, archivePage: 1, archivePageSize: 50, archiveQuery: '', archiveSide: 'top', archiveState: 'all', archiveBoard: 'all', archiveResult: null, archiveLoading: false, archiveRequest: 0, charts: [], resizeObservers: [], selectedCode: null, period: 'day', chartRequest: 0, chartPending: false, storageDirty: false, stopped: false, lastRefreshAt: null };
  const boardNames = { MAIN: '主板', CHINEXT: '创业板', STAR: '科创板', BJ: '北交所', OTHER: '其他' };
  const taskStateNames = { running:'运行中', connected:'已连接', queued:'排队中', error:'失败', completed:'已完成', partial:'部分完成', idle:'等待中', interrupted:'已中断' };
  Object.assign(state, { verificationPage: 1, verificationPageSize: 50, verificationQuery: '', verificationFilter: 'all', verificationRequest: 0, verificationResult: null, verificationSummary: null, verificationAlerts: [], verificationLoading: false, verificationExpanded: new Set(), verificationDrafts: new Map(), verificationBusy: false, verificationLastLoad: 0, computeLoading: false, computeLastLoad: 0, computeDirty: false, benchmarkActive: false, benchmarkPending: false, extensionPolling: false, notificationEnabled: false, notificationsEnabledAt: 0, alertBaseline: false, knownAlertIds: new Set(), replayActive: false });
  Object.assign(state, { chartData: null, chartError: null, chanlunDecoration: null, chanlunEnabled: true, chanlunCompact: true });
  Object.assign(state, { stockByCode: new Map(), sortedStocks: [], chipCandidateCount: null, chartController: null });
  Object.assign(state, { currentQuoteCodes: new Set(), statusReadFailed: false, snapshotRetry: false });
  Object.assign(state, { quoteProgress: null, quoteProgressError: false, flowPage: 1, flowPageSize: 30 });
  Object.assign(state, { intradayRequest: 0, intradayPending: false, intradayController: null, intradayResult: null });
  Object.assign(state, { courseObservationController: null, courseObservationCheckedAt: 0, courseObservationSnapshot: false, courseObservationHistory: null, courseEventKey: '' });
  Object.assign(state, { intradayLearningRequest: 0, intradayLearningController: null, intradayLearningData: null, intradayLearningCache: new Map() });
  const macdKinds = {
    golden: { label: '金叉', color: '#a82338', upper: false, symbol: '↑' },
    dead: { label: '死叉', color: '#116b4e', upper: true, symbol: '↓' },
    top: { label: '顶背离', color: '#a44c12', upper: true, symbol: '◆' },
    bottom: { label: '底背离', color: '#185d97', upper: false, symbol: '◆' }
  };
  const signalGutter = 36;
  const macdLabelFont = '700 12px "Microsoft YaHei UI", "Segoe UI", sans-serif';
  const macdAttributionRight = 49;
  const macdAttributionInsets = [42, 57];
  state.macdVisible = new Set(Object.keys(macdKinds));
  const pageTitles = {
    scan: ['全市场课程筛选', '沪深北全市场 · MACD 日期窗口、收盘成本估算和图形证据分别核对'],
    backtest: ['回测与复测', '只呈现可复算的 MACD 子条件实验，不等同课程完整绩效'],
    flow: ['资金迹象', '展示盘口和量价代理字段；资金账户身份保持未知'],
    monitor: ['实时监控', '全市场报价 · 盘中分时观察 · 收盘日线候选'],
    archive: ['全市场背离', '已归档的 MACD DIF 顶底背离；各股票日期分开标注'],
    verification: ['核验与提醒', '确认后按实际交易日持续核验；每阶段收盘变化与人工复核分别记录'],
    data: ['数据与算法', '接口、覆盖日期、指标口径及算法门控']
  };
  const fmt = (value, digits = 2) => value == null || !Number.isFinite(Number(value)) ? '--' : Number(value).toFixed(digits);
  const comma = value => Number(value || 0).toLocaleString('en-US');
  const timeText = value => value ? String(value).replace('T', ' ').replace(/\+08:00$/, '') : '--';
  const pct = value => value == null || !Number.isFinite(Number(value)) ? '--' : `${(Number(value) * 100).toFixed(2)}%`;
  const pctPoints = value => value == null || !Number.isFinite(Number(value)) ? '--' : `${Number(value) >= 0 ? '+' : ''}${Number(value).toFixed(2)}%`;
  const chipStatusNames = { ready: '可重估', not_built: '模型构建中', missing_history: '缺少日线', invalid_history: '日线无效', missing_anchor: '缺少价基', stale_anchor: '价基待复核', missing_quote: '缺少报价', invalid_quote: '报价无效', stale_quote: '报价过期', basis_mismatch: '复权价基不符' };

  function chipQuoteVerified(row) {
    return window.MACDGP_STATIC || (quoteIsCurrent(row) && Boolean(row.quote?.receivedAt)
      && row.chipEstimate?.quoteReceivedAt === row.quote.receivedAt);
  }

  function chipPercent(value) {
    if (!Number.isFinite(value)) return '--';
    const display = value.toFixed(2);
    return `${(Number(display) === 55 || Number(display) === 90) ? value.toFixed(4) : display}%`;
  }

  function chipEligible(row) {
    const model = row.chipEstimate;
    if (row.directoryActive === false || model?.available !== true || model.fullWindow !== true
        || model.historyStale !== false || model.model55to90 !== true || !Number.isFinite(model.profitPercent)) return false;
    const reported = Number(model.profitPercent.toFixed(4));
    return reported > 55 && reported < 90 && chipQuoteVerified(row);
  }

  // Derive the main gate from market data, including legacy 1.1.6 snapshots
  // whose state/kind distinguished course-example code prefixes.
  function allMarketObservation(row) {
    return review.isCandidate(row, courseAsOf());
  }

  function chipStatusText(model) {
    if (!model) return '等待模型';
    if (!model.available) return chipStatusNames[model.status] || '暂不可用';
    const limits = [];
    if (model.historyStale) limits.push('历史偏旧');
    if (!model.fullWindow) limits.push(`不足250日 · ${comma(model.usedBars)}日`);
    return limits.join(' / ') || '完整250日';
  }

  function chipBuildText(model = {}) {
    const build = model.build || {};
    const progress = build.progress || build;
    if (build.state === 'error') return '模型构建失败';
    if (build.state === 'queued') return '模型排队中';
    if (build.state === 'running') return `${progress.phase === 'anchors' ? '校准原始价基' : '读取完整日线'} ${comma(progress.completed)} / ${comma(progress.total)}`;
    if (model.state === 'ready' || build.state === 'completed') return `已构建 · 可重估 ${comma(model.available)} / ${comma(model.requested ?? build.requested)}`;
    return '等待模型构建';
  }

  function chipCell(row) {
    const model = row.chipEstimate;
    const percent = model?.available ? chipPercent(model.profitPercent) : '--';
    const title = model ? `独立成交成本估算；${chipStatusText(model)}；历史截至 ${model.historyAsOf || '--'}；应截至 ${model.expectedHistoryAsOf || '--'}；原始价基 ${model.priceBasisDate || '--'}；报价接收 ${timeText(model.quoteReceivedAt)}（非成交时间）${model.reason ? `；${model.reason}` : ''}` : '模型在后台读取历史并校准原始价基，完成后显示；课程WINNER仍待核验。';
    const old = model?.available && !chipQuoteVerified(row);
    const label = old ? '历史估算 · 报价待核' : model?.available ? `估算 · ${chipStatusText(model)}` : chipStatusText(model);
    return `<div class="chip-cell${chipEligible(row) ? ' eligible' : model?.available && (old || model.historyStale || !model.fullWindow) ? ' limited' : ''}" title="${escapeHtml(title)}"><strong>${percent}</strong><small>${escapeHtml(label)}</small></div>`;
  }

  function renderChipDetail(row) {
    const model = row?.chipEstimate;
    if (!model) { $('#chipDetailNote').textContent = '250日成本模型在后台构建；先读取完整历史，再校准原始价基。课程 WINNER 仍待核验。'; return; }
    const result = model.available ? `${chipQuoteVerified(row) ? '估算成本获利' : '历史成本估算 · 报价待核'} ${chipPercent(model.profitPercent)}` : `暂不可重估：${chipStatusText(model)}`;
    const scope = row.directoryActive === false ? '本次目录缺失，不纳入模型筛选。' : '';
    $('#chipDetailNote').textContent = `${result}；${comma(model.usedBars)} / 250日，${chipStatusText(model)}。历史截至 ${model.historyAsOf || '--'}（应截至 ${model.expectedHistoryAsOf || '--'}）；原始价基日 ${model.priceBasisDate || '--'}，参考原始价 ${fmt(model.referencePriceRaw)} / 前复权价 ${fmt(model.referencePriceQfq)}。报价接收 ${timeText(model.quoteReceivedAt)}，接收时间不代表成交时间。${scope}固定历史成交分布，盘中累计量不入模；独立估算不代替课程 WINNER。`;
  }

  function renderChipCoverage(status) {
    const meta = state.snapshot?.meta || {};
    const model = status?.chipModel || meta.chipModel || {};
    const coverage = status?.universeCoverage || meta.universeCoverage || {};
    const directory = status?.universeDirectory || meta.universeDirectory || {};
    const candidates = state.chipCandidateCount;
    const pending = quoteEvidencePending();
    $('#chipModelState').textContent = chipBuildText(model);
    $('#chipCoverageSummary').textContent = pending ? '报价待核，保留上次成本估算。'
      : model.state === 'ready' || model.build?.state === 'completed'
        ? `模型55–90% ${comma(candidates)}只（当前目录、完整250日、历史当前） · 历史应截至 ${model.expectedHistoryAsOf || '--'} · 估算非WINNER`
        : '后台先读取历史，再校准原始价基；固定历史成交分布，盘中累计量不入模。';
    $('#chipCandidateCount').textContent = pending ? '报价待核' : candidates == null ? '构建后核对' : `55–90% · ${comma(candidates)} 只`;
    const boards = ['MAIN', 'CHINEXT', 'STAR', 'BJ'].filter(board => coverage.boards?.[board]);
    const reviewing = status?.scan?.quoteVerificationPending === true;
    const boardText = reviewing ? '' : boards.map(board => { const count = coverage.boards[board]; return `${boardNames[board]} ${comma(count.freshQuotes)} / ${comma(count.total)}（缺${comma(count.missingQuotes)}）`; }).join(' · ');
    const current = coverage.total ?? meta.universeCount;
    const retained = coverage.retainedTotal ?? meta.universeCount;
    $('#universeCoverageLine').textContent = reviewing ? '本轮分板块报价逐股核对中。' : boardText ? `现存目录 ${comma(current)}只 · 本地留存 ${comma(retained)}只 · ${pending ? '缓存报价覆盖' : '本轮有效报价'}：${boardText}` : '等待沪深京分板块报价覆盖；本地留存母池逐项检查。';
    $('#universeCoverageLine').title = !reviewing && coverage.missingCodes?.length ? `本轮缺失报价代码：${coverage.missingCodes.slice(0, 30).join('、')}${coverage.missingCodes.length > 30 ? '…' : ''}` : '本轮目录现存股票的报价覆盖；接口接收时间不代表成交时间。';
    $('#chipModelSourceStatus').textContent = model.state === 'ready' ? `${comma(model.anchorReady)}只价基` : chipBuildText(model);
    const checked = directory.coverageCompletedAt || directory.checkedAt;
    $('#universeSourceNote').textContent = `当前目录 ${comma(current)}只，本地留存 ${comma(retained)}只；本次目录缺失 ${comma(coverage.inactiveCount ?? directory.missingCount)}只保留历史，不据此判断退市。${checked ? `目录核对 ${timeText(checked)}。` : '等待本轮目录核对。'}各板块报价覆盖单独统计。`;
    $('#universeSourceStatus').textContent = directory.coverageComplete ? '目录已核对' : ({ running: '目录核对中', queued: '等待目录核对', error: '目录核对失败' }[directory.state] || '快照母池');
    $('#universeSourceStatus').title = directory.error || `目录模式：${coverage.directoryMode || 'snapshot'}`;
  }

  async function api(path, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    if (window.MACDGP_STATIC) {
      if (method !== 'GET') throw new Error('在线快照只读；请使用电脑端更新数据');
      if (path === '/api/snapshot?view=dashboard') return apiFile('snapshot.json');
      if (path === '/api/status') return apiFile('status.json');
      if (path === '/api/compute') return apiFile('compute.json');
      if (path.startsWith('/api/verification')) return loadStaticVerification(path);
      if (path === '/api/divergence-archive/summary') {
        staticArchivePromise ||= apiFile('divergence-archive.json');
        return staticArchivePromise.then(archive => archive.summary);
      }
      if (path.startsWith('/api/divergence-archive')) return loadStaticArchive(path);
      const chart = path.match(/^\/api\/stock\/(\d{6})\/chart\?period=(day|30m|5m)&view=dashboard$/);
      if (chart) return apiFile(`charts/${chart[1]}-${chart[2]}.json`, options);
      throw new Error('在线快照未包含此数据，请打开电脑端读取行情');
    }
    if (method !== 'GET' && !canEditWorkbench && !(canScanQuotes && method === 'POST' && path === '/api/refresh')) {
      throw new Error('请在本机工作台执行此操作');
    }
    const response = await fetch(path, { cache: 'no-store', ...options });
    const payload = await response.json();
    if (!response.ok) throw Object.assign(new Error(payload.error || payload.message || `HTTP ${response.status}`), { status: response.status, payload });
    if (path.startsWith('/api/snapshot?') && response.headers.get('X-Workbench-Snapshot') === 'history') {
      payload.meta = { ...payload.meta, previewBootstrap: true };
    }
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

  async function apiFile(path, options = {}) {
    const response = await fetch(path, { cache: 'no-store', ...options });
    if (!response.ok) throw new Error('在线快照未包含此周期K线；电脑端可读取实时接口');
    return response.json();
  }

  function setLiveStatus(status) {
    state.latestStatus = status;
    const chip = $('#liveStatus');
    chip.classList.toggle('connected', Boolean(status.connected));
    chip.classList.toggle('error', status.scan?.state === 'error');
    const scan = status.scan || {};
    let label = '行情尚未读取';
    if (scan.state === 'running') label = `全市场扫描 ${comma(scan.done)} / ${comma(scan.total)}`;
    else if (scan.state === 'connected') label = status.sessionActive ? `监控已连接 · ${comma(status.pollIntervalSeconds || 10)} 秒轮询` : `接口已读 · ${status.session === '午间休市' ? '午间最近报价' : '最近报价'} · ${comma(status.pollIntervalSeconds || 10)} 秒轮询`;
    else if (scan.state === 'error') label = '行情接口暂断';
    else if (scan.state === 'queued') label = '全市场扫描排队中';
    chip.innerHTML = `<span class="status-dot"></span>${label}`;
    $('#sessionTag').textContent = status.session || '--';
    $('#updatedAt').textContent = timeText(scan.updatedAt);
    $('#tableFreshness').textContent = scan.updatedAt ? `本机接收 ${timeText(scan.updatedAt)} · ${scan.state === 'error' ? '接口暂断，旧报价仅作缓存' : status.sessionActive ? '报价时戳未核验' : status.session === '午间休市' ? '午间休市，通常为上午最近报价' : '非交易时段通常为最近收盘'}` : '等待首轮全市场行情';
    const coverage = status.universeCoverage || {};
    const freshQuotes = coverage.boards ? Object.values(coverage.boards).reduce((sum, board) => sum + (board.freshQuotes || 0), 0) : scan.cycleSuccess;
    $('#batchStatus').textContent = scan.state === 'connected' ? scan.quoteVerificationPending ? '逐股核对中' : `${comma(freshQuotes)} / ${comma(coverage.total ?? status.universeCount)} 有效` : taskStateNames[scan.state] || '等待扫描';
    renderRefreshSummary(status, freshQuotes);
    renderQuoteGaps(scan);
    renderArchiveRunStatus(status.archiveScan);
    renderMonitorSummary(status);
    if (!state.quoteProgress || progressSupported === false) acceptQuoteProgress(fallbackProgress(status));
    renderChipCoverage(status);
    const storageInput = $('#storageDirectory');
    if (storageInput && !state.storageDirty && document.activeElement !== storageInput && status.storageDirectory) {
      storageInput.value = status.storageDirectory;
    }
  }

  function renderRefreshSummary(status, freshQuotes) {
    const node = $('#refreshSummary');
    if (!node) return;
    if (window.MACDGP_STATIC) {
      node.dataset.state = 'static';
      $('#runtimeUpdateLabel').textContent = `历史快照 · 日线 ${state.snapshot?.meta.asOf || status.dailyAsOf || '--'}`;
      node.textContent = `历史导出快照 · 日线截至 ${state.snapshot?.meta.asOf || status.dailyAsOf || '--'}；此页展示导出时的数据。`;
      return;
    }
    const scan = status.scan || {}, progressScan = state.quoteProgress?.scan || scan, daily = status.dailyRefresh || {};
    const asof = status.dailyAsOf || state.snapshot?.meta.asOf || '--';
    const total = status.universeCoverage?.total ?? status.universeCount;
    const quotes = freshQuotes ?? status.quoteCounts?.quotes ?? 0;
    const running = ['running', 'queued'].includes(progressScan.state);
    const roundError = progressScan.state === 'error';
    const verified = state.quoteProgress?.lastVerified || lastVerified;
    const verifiedMatchesRound = progressScan.state === 'connected' && verified?.coverageVerified === true &&
      verified.startedAt === progressScan.startedAt && (!progressScan.finishedAt || verified.finishedAt === progressScan.finishedAt);
    const currentPending = quoteEvidencePending() || running || roundError || progressScan.quoteVerificationPending === true ||
      (progressScan.state === 'connected' && !verifiedMatchesRound);
    const currentValue = running ? `${comma(progressScan.done)} / ${comma(progressScan.total)}`
      : roundError ? '本轮接口异常' : currentPending ? '本轮逐股核验中'
      : verifiedMatchesRound ? `${comma(verified.valid)} / ${comma(verified.total)} 只有效报价` : `${comma(quotes)} / ${comma(total)} 已接收`;
    const currentNote = roundError ? `本轮接口异常，当前覆盖不沿用缓存；上次已核回执单独保留。${progressScan.lastError ? `错误：${progressScan.lastError}` : ''}`
      : running ? `本轮扫描进行中 · 无效回包 ${comma(progressScan.invalidQuotes || 0)} · 批次失败 ${comma(progressScan.failedBatches || 0)}`
      : verifiedMatchesRound && quotes !== Number(verified.valid)
        ? `逐股回执确认 ${comma(verified.valid)} 只；分板块摘要 ${comma(quotes)} 只，存在 ${comma(Math.abs(quotes - Number(verified.valid)))} 只差异，按逐股核验数展示。`
      : currentPending ? '扫描已到达末项；异常价、昨收回包仍在逐股校验。'
      : `本机接收 ${timeText(progressScan.updatedAt || scan.updatedAt)} · 每 ${comma(status.pollIntervalSeconds || 10)} 秒轮询`;
    const verifiedLine = verified?.coverageVerified
      ? `${comma(verified.valid)} / ${comma(verified.total)} 有效 · ${timeText(verified.finishedAt)} · 缺 ${comma(verified.missing)}${verified.referenceOnlyCount ? `（仅昨收 ${comma(verified.referenceOnlyCount)}）` : ''}`
      : '尚无可展示的已核验轮次';
    const dailyDone = Number(daily.done ?? daily.completed);
    const dailyFailures = Number(daily.failures ?? daily.failed);
    const dailySuccess = Number.isFinite(dailyDone) && Number.isFinite(dailyFailures) ? Math.max(0, dailyDone - dailyFailures) : null;
    const dailyState = daily.state === 'running' ? '重算中' : daily.state === 'partial' ? '部分完成' : daily.state === 'error' ? '失败' : daily.state === 'completed' ? '完成' : '等待交易日数据';
    const dailyDetail = daily.state === 'running' ? `${comma(daily.done)} / ${comma(daily.total)} 项处理 · 失败 ${comma(daily.failures || 0)}`
      : daily.asOf ? `${dailySuccess === null ? '--' : comma(dailySuccess)} / ${comma(dailyDone)} 项成功 · 失败 ${comma(dailyFailures || 0)} · 刷新 ${timeText(daily.updatedAt || daily.generatedAt)}`
      : daily.state === 'error' ? `刷新失败：${daily.error || '请查看实时监控详情'}`
      : `交易日 15:10 后等待完整日线；满足条件后再重算${canEditWorkbench ? '，也可手动更新' : ''}`;
    const session = status.session || '交易时段待核';
    node.dataset.state = scan.state === 'error' || progressScan.state === 'error' ? 'error' : currentPending ? 'pending' : 'ready';
    $('#runtimeUpdateLabel').textContent = `接收更新 ${timeText(progressScan.updatedAt || scan.updatedAt)}`;
    node.innerHTML = `<div class="runtime-grid">
      <section class="runtime-cell" data-state="${progressScan.state === 'error' ? 'error' : running || currentPending ? 'pending' : 'ready'}">
        <div class="runtime-cell-head"><span>全市场报价扫描 · ${escapeHtml(session)}</span><b>${running ? '正在扫描' : roundError ? '接口异常' : currentPending ? '本轮待核' : '已接收'}</b></div>
        <strong>${escapeHtml(currentValue)}</strong><p>${escapeHtml(currentNote)}</p>
      </section>
      <section class="runtime-cell" data-state="${daily.state === 'error' ? 'error' : daily.state === 'partial' ? 'warning' : daily.state === 'running' ? 'pending' : 'ready'}">
        <div class="runtime-cell-head"><span>日线刷新 · 信号按闭合日K</span><b>${escapeHtml(dailyState)}</b></div>
        <strong>截至 ${escapeHtml(asof)}</strong><p>${escapeHtml(dailyDetail)}</p>
      </section>
    </div>
    <div class="runtime-verified"><span>最近已核验报价轮次</span><strong>${escapeHtml(verifiedLine)}</strong></div>
    <p class="runtime-footnote">报价本机接收时间不等于交易所成交时间；日线候选只基于完整收盘 K 线，盘中数据不会提前确认日线信号。</p>`;
  }

  function quoteGapsForScan(scan) {
    const result = scan?.quoteGaps;
    return !window.MACDGP_STATIC && scan?.state === 'connected' && result?.finishedAt === scan.finishedAt
      && result?.missingCount > 0 && Array.isArray(result.verified) ? result : null;
  }

  let lastGapReview = null;
  const shanghaiDay = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);

  function rememberGapReview(receipt, gaps) {
    if (!receipt?.coverageVerified) return;
    const finished = Date.parse(receipt.finishedAt);
    const size = receipt.missing;
    if (finished >= (lastGapReview?.finished ?? 0) && (size === 0 ||
        (gaps?.finishedAt === receipt.finishedAt && gaps.missingCount === size && Array.isArray(gaps.verified)))) {
      lastGapReview = {finished, gaps: size === 0 ? null : gaps};
    }
  }

  function renderQuoteGaps(scan) {
    const panel = $('#quoteGaps');
    const summary = $('#quoteGapSummary');
    const rows = $('#quoteGapRows');
    const current = quoteGapsForScan(scan);
    rememberGapReview(fallbackProgress({scan}).lastFinished, current);
    const at = Date.now();
    const age = at - lastGapReview?.finished;
    const gaps = !window.MACDGP_STATIC && age >= 0 && age <= 5 * 60 * 1000 &&
      shanghaiDay(at) === shanghaiDay(lastGapReview.finished) ? lastGapReview.gaps : null;
    if (!gaps) {
      panel.hidden = true;
      if (rows.childNodes.length) rows.replaceChildren();
      return;
    }
    panel.hidden = false;
    const referenceOnly = new Set(gaps.referenceOnlyCodes || []);
    const inProgress = state.quoteProgress?.scan;
    const busy = ['running', 'queued'].includes(inProgress?.state) &&
      Date.parse(inProgress.startedAt || inProgress.requestedAt) >= lastGapReview.finished;
    const latestFinish = Date.parse(state.quoteProgress?.lastFinished?.finishedAt);
    const historical = current !== gaps || busy || latestFinish > lastGapReview.finished || age >
      (state.latestStatus?.universeCoverage?.quoteMaxAgeSeconds ?? 30) * 1000;
    const count = `${historical ? '最近已核缺报价' : '本轮缺报价'} ${comma(gaps.missingCount)} 只 · ${timeText(gaps.finishedAt)}${referenceOnly.size ? ` · 仅回昨收 ${comma(referenceOnly.size)} 只` : ''}${gaps.verified.length ? ` · 原因已核实 ${comma(gaps.verified.length)} 只` : ''}${gaps.unknownCount ? ` · 原因待核 ${comma(gaps.unknownCount)} 只` : ''}`;
    if (summary.textContent !== count) summary.textContent = count;
    const entries = gaps.verified.map(row => {
      const ref = row.reference;
      const links = (row.sources || []).filter(source => /^https?:\/\//i.test(source.url))
        .map(source => `<a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.label)}</a>`).join(' · ');
      const echo = referenceOnly.has(row.code) ? ' · 行情仅回昨收' : '';
      return `<li><b>${escapeHtml(row.code)} ${escapeHtml(row.name)}</b><span><strong>${escapeHtml(row.state)}</strong> · ${escapeHtml(row.detail)}${echo}</span><span>${ref ? `${escapeHtml(ref.label)} ${fmt(ref.priceYuan)} 元` : ''}${links ? ` · ${links}` : ''}</span></li>`;
    }).join('');
    const checked = [...new Set(gaps.verified.map(row => row.checkedOn))].join('、');
    const unknown = gaps.unknownCount ? `<p class="refresh-detail">原因待核：${escapeHtml(gaps.unknownCodes.map(code => referenceOnly.has(code) ? `${code}（仅回昨收）` : code).join('、'))}${gaps.unknownCount > gaps.unknownCodes.length ? ' 等' : ''}。</p>` : '';
    const html = `${entries ? `<ul class="quote-gap-list">${entries}</ul><p class="refresh-detail">${escapeHtml(checked)} 核实。历史收盘价和发行价仅供参考，不计入本轮报价、信号或筹码估算。</p>` : ''}${unknown}`;
    if (rows.innerHTML !== html) rows.innerHTML = html;
  }

  async function loadResearchFollowup() {
    const node = $('#researchFollowup');
    if (!node || window.MACDGP_STATIC || document.hidden) return;
    try {
      const response = await fetch('/assets/research/course-chip-followup.json', {cache:'no-store'});
      if (!response.ok) return;
      const study = await response.json();
      const baseline = study.baseline || {}, followup = study.followup || {};
      node.innerHTML = `<p><b>全市场筹码研究 · 独立结果</b> · 日线截至 ${escapeHtml(study.asof || '--')} · 固定原文二跑 ${comma(baseline.passed)} / ${comma(baseline.total)} 只参考通过，${comma(baseline.blocked)} 只受阻。</p><p>受阻补核：${comma(followup.done)} / ${comma(followup.total)} · 新增 ${comma(followup.passed)} 只参考通过（${comma(followup.sourceRecovered)} 只补源、${comma(followup.capacityOnly)} 只独立容量实验），剩余 ${comma(followup.blocked)} 只。${followup.auditPassed ? '最终独立对账通过。' : '最终独立对账待完成。'}</p><p class="refresh-detail">${escapeHtml(study.note || '')} · 结果更新 ${escapeHtml(timeText(study.updatedAt))} · <a href="/assets/research/course-chip-followup.html" target="_blank" rel="noopener">查看补核报告</a></p>`;
      node.hidden = false;
    } catch (_) { /* This optional report is installed separately from market polling. */ }
  }

  async function loadGpuResearch() {
    const node = $('#gpuResearchStatus');
    if (!node || window.MACDGP_STATIC || document.hidden || state.gpuResearchPending ||
        Date.now() < (state.gpuResearchNextCheck || 0)) return;
    state.gpuResearchPending = true;
    try {
      const response = await fetch('/assets/research/course-chip-gpu.json', { cache: 'no-store' });
      if (!response.ok) { state.gpuResearchNextCheck = Date.now() + 30000; return; }
      const s = await response.json();
      const ended = s.phase === 'complete';
      state.gpuResearchNextCheck = Date.now() + (ended || s.phase === 'interrupted' ? 30000 : 3000);
      const stateText = s.phase === 'interrupted' ? '已中断' : s.mismatched ? '发现差异' : ended ? '已结束' : '运行中';
      node.innerHTML = `<p><b>全市场GPU重跑 · ${stateText}</b> · 日线截至 ${escapeHtml(s.asof)} · 已处理 ${comma(s.market_done)} / ${comma(s.market_total)}，实际GPU ${comma(s.gpu_calculated)}，CPU与逐日参考通过 ${comma(s.reference_passed)}，差异 ${comma(s.mismatched)}，数据受阻 ${comma(s.source_blocked)}。</p><p class="refresh-detail">主筛选覆盖沪深北；0/60仅作参考。进度 ${escapeHtml(timeText(s.updated_at))} · <a href="/assets/research/course-chip-gpu.html" target="_blank" rel="noopener">查看实时进度与验证结果</a>${ended ? ` · 当期观察 ${comma(s.current_candidates?.length)}，历史证据门通过 ${comma(s.historical_positive?.length)}` : ''}</p>`;
      node.hidden = false;
    } catch (_) { state.gpuResearchNextCheck = Date.now() + 30000; }
    finally { state.gpuResearchPending = false; }
  }

  function renderArchiveRunStatus(scan) {
    const node = $('#archiveRunStatus');
    if (!node) return;
    if (window.MACDGP_STATIC) {
      node.textContent = '历史导出归档 · 生成时间与每只股票的数据日期见下方。';
      return;
    }
    scan ||= {};
    const range = scan.summary?.dataDateRange || {};
    node.dataset.state = scan.state === 'error' || scan.state === 'interrupted' ? 'error' : 'ready';
    if (scan.state === 'running' || scan.state === 'queued') {
      node.textContent = `归档${taskStateNames[scan.state] || '计算中'} · ${comma(scan.done || 0)} / ${comma(scan.total || 0)} · 开始 ${timeText(scan.startedAt)}；完成后自动读取新结果，期间保留上次归档。`;
    } else if (scan.state === 'error' || scan.state === 'interrupted') {
      node.textContent = `归档${taskStateNames[scan.state] || '扫描中断'}：${scan.error || '请稍后重试'}；上次归档继续保留。`;
    } else {
      node.textContent = `最近扫描 ${timeText(scan.updatedAt)} · ${comma(scan.summary?.covered || 0)} / ${comma(scan.summary?.requested || 0)} 只含历史 · 数据截至 ${range.maximum || '--'}。本页按完整日线缓存单独扫描，可点击“重新扫描历史缓存”更新。`;
    }
  }

  function renderMetrics() {
    if (!state.snapshot) return;
    const meta = state.snapshot.meta;
    const coverage = meta.universeCoverage || {};
    const freshQuotes = state.currentQuoteCodes.size;
    const quotesPending = quoteEvidencePending();
    let up = 0, down = 0;
    for (const code of state.currentQuoteCodes) {
      const change = state.stockByCode.get(code)?.quote?.changePct;
      if (change > 0.00001) up += 1;
      else if (change < -0.00001) down += 1;
    }
    const checks = state.courseChecks || review.market(state.snapshot.stocks, courseAsOf());
    const metrics = [
      ['目录现存股票', comma(coverage.total ?? meta.universeCount), `本地留存 ${comma(coverage.retainedTotal ?? meta.universeCount)} 只`],
      ['完整日线', comma(meta.readyCount), `截至 ${meta.asOf || '--'}`],
      ['全市场MACD窗口', comma(checks.total), `同日闭合日线 · ${meta.asOf || '--'}`],
      ['主筛选范围', '沪深北', '主板 / 创业板 / 科创板 / 北交所'],
      [window.MACDGP_STATIC ? '导出时有效报价' : '当前表内有效报价', quotesPending ? '待核' : `${comma(freshQuotes)} / ${comma(coverage.total ?? meta.universeCount)}`, quotesPending ? '未核对当前行情' : `${comma(up)} 涨 · ${comma(down)} 跌`, 'blue'],
      ['候选收盘估算 · 区间内', checks.evaluated ? `${comma(checks.inside)} / ${comma(checks.evaluated)}` : '暂无可比', `另有 ${comma(checks.unavailable)} 只待补 · 非供应商 WINNER`, 'blue']
    ];
    $('#metrics').innerHTML = metrics.map(([label, value, note, cls = '']) => `<div class="metric ${cls}"><div class="metric-label">${label}</div><div class="metric-value">${value}</div><div class="metric-note">${note}</div></div>`).join('');
    $('#asOf').textContent = meta.asOf || '--';
    $('#courseCloseCoverage').textContent = `${comma(checks.evaluated)} / ${comma(checks.total)} 只候选`;
    $('#courseCloseSplit').textContent = `${comma(checks.inside)} / ${comma(checks.outside)} 只`;
    const gaps = [[checks.missing, '缺数据'], [checks.stale, '日期滞后'], [checks.mismatch, '口径待核'], [checks.warmup, '历史不足']];
    $('#courseCloseMissing').textContent = gaps.filter(([n]) => n).map(([n, label]) => `${label} ${comma(n)} 只`).join(' · ');
    $('#finalCount').textContent = '未确认';
    $('#monitorCandidateCount').textContent = comma(checks.total);
  }

  function compareStocks(left, right) {
    const rank = row => allMarketObservation(row) ? 0 : row.macdWindow ? 1 : 2;
    const move = row => quoteIsCurrent(row) && Number.isFinite(row.quote?.changePct) ? row.quote.changePct : -Infinity;
    return rank(left) - rank(right) || move(right) - move(left) || (left.code > right.code ? 1 : left.code < right.code ? -1 : 0);
  }

  function filterRows() {
    const query = state.query.trim().toLowerCase();
    return state.sortedStocks.filter(row => {
      if (state.board !== 'ALL' && row.board !== state.board) return false;
      if (query && !`${row.code} ${row.name}`.toLowerCase().includes(query)) return false;
      if (state.filter === 'window' && !row.macdWindow) return false;
      if (state.filter === 'scope' && !row.originalBoardScope) return false;
      if (state.filter === 'pending' && !allMarketObservation(row)) return false;
      if (state.filter === 'close' && !(allMarketObservation(row) && review.snapshotCost(row, courseAsOf()).state === 'inside')) return false;
      if (state.filter === 'chip' && !chipEligible(row)) return false;
      return true;
    });
  }

  function stateBadge(row) {
    if (row.dataStatus === 'CACHED_HISTORY') return '<span class="badge pending">日线更新失败 · 保留缓存</span>';
    if (allMarketObservation(row)) return courseBadge(row);
    if (row.dataStatus === 'FETCH_ERROR') return '<span class="badge stale">历史数据失败</span>';
    if (row.dataStatus === 'WARMUP_INSUFFICIENT') return '<span class="badge stale">历史预热不足</span>';
    if (row.dataStatus === 'STALE') return '<span class="badge stale">日线偏旧</span>';
    if (!row.macdWindow) return '<span class="muted">窗口外</span>';
    return '<span class="badge watch">MACD命中 · 日线待核</span>';
  }

  function courseBadge(row) {
    const stage = review.stage(row, courseAsOf());
    return `<span class="badge ${stage.tone}" title="${escapeHtml(stage.detail)}">${escapeHtml(stage.label)}</span>`;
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
    const waitingForChip = !total && state.filter === 'chip' && quoteEvidencePending();
    $('#pageText').textContent = total ? `第 ${comma(start + 1)}–${comma(Math.min(start + pageRows.length, total))} 行 / 共 ${comma(total)} 行` : waitingForChip ? '报价待核' : '没有符合筛选条件的股票';
    $('#prevPage').disabled = state.page <= 1;
    $('#nextPage').disabled = state.page >= pages;
    $('#stockRows').innerHTML = pageRows.length ? pageRows.map(row => {
      const quote = row.quote;
      const freshQuote = quoteIsCurrent(row);
      const changeClass = !quote ? '' : quote.changePct >= 0 ? 'change-up' : 'change-down';
      const diff = row.dif == null || row.dea == null ? null : row.dif - row.dea;
      const rowClass = allMarketObservation(row) ? 'candidate-row' : '';
      return `<tr class="${rowClass}">
        <td class="code"><button class="stock-link" data-code="${row.code}" aria-label="打开 ${row.name} ${row.code} K线与指标">${row.code}</button></td>
        <td>${escapeHtml(row.name || '--')}${row.directoryActive === false ? ' <span class="badge stale" title="本次上游目录没有该代码；保留历史，不据此判断退市">本次目录缺失</span>' : ''}</td><td>${boardNames[row.board] || row.board || '--'}</td>
        <td>${quote ? `${fmt(quote.price)}${freshQuote ? '' : ' <span class="muted">缓存</span>'}` : `${fmt(row.close)}${row.close == null ? '' : ' <span class="muted" title="日线收盘，价基见个股K线">日K</span>'}`}</td><td class="${freshQuote ? changeClass : 'muted'}">${freshQuote ? pctPoints(quote.changePct) : row.quoteReferenceOnly ? '仅回昨收' : quote ? '旧报价' : '--'}</td>
        <td>${row.date || '--'}</td><td>${row.crossAge == null ? '--' : `${row.crossAge} 日`}</td><td>${fmt(diff, 3)}</td>
        <td title="${quote ? '报价累计成交量 / 日线20日均量，未按时段折算' : '完整日线成交量 / 前20日均量'}">${fmt(row.volumeRatio, 2)}${row.volumeRatio == null ? '' : !quote ? ' <span class="muted">日K</span>' : !freshQuote ? ' <span class="muted">缓存</span>' : ''}</td><td>${chipCell(row)}</td><td>${stateBadge(row)}</td></tr>`;
    }).join('') : `<tr><td colspan="11" class="loading-cell">${waitingForChip ? '当前报价待核；核对后更新筹码筛选。' : '没有符合筛选条件的股票。'}</td></tr>`;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  function renderBacktest() {
    if (!state.snapshot) return;
    const backtests = state.snapshot.backtests || [];
    const scopeNames = { all_market: '全市场', original_0_60: '0 / 60参考' };
    $('#backtestRows').innerHTML = backtests.length ? backtests.map(row => `<tr><td>${scopeNames[row.scope] || row.scope}</td><td>${row.horizon} 个交易日</td><td>${comma(row.sampleCount)}</td><td>${pct(row.winRate)}</td><td class="${Number(row.meanReturn) >= 0 ? 'gain' : 'loss'}">${pct(row.meanReturn)}</td><td class="${Number(row.medianReturn) >= 0 ? 'gain' : 'loss'}">${pct(row.medianReturn)}</td><td>未计</td></tr>`).join('') : '<tr><td colspan="7" class="loading-cell">还没有 MACD 条件实验结果。</td></tr>';
  }

  function renderCourseGates() {
    if (!state.snapshot) return;
    const { meta, stocks } = state.snapshot;
    const checks = state.courseChecks;
    $('#gateDate').textContent = `筛选日线 ${courseAsOf() || '待核'} · ${comma(meta.universeCoverage?.total ?? stocks.length)} 只目录股票`;
    $('#gateMacd').textContent = `${comma(checks.total)} 只日期窗口命中`;
    $('#gateCost').textContent = `独立 250 日收盘估算可比 ${comma(checks.evaluated)} / ${comma(checks.total)} 只候选，区间内 ${comma(checks.inside)} 只。估算不代替 WINNER。`;
    const evidence = state.marketContext;
    const current = evidence?.available && Date.parse(evidence.validUntil) > Date.now();
    const mode = { close: '收盘快照', receipt_estimate: '接收时点估算' }[evidence?.mode] || '快照';
    $('#gateMarketState').textContent = evidence?.asOf ? `${current ? mode : '上次快照 · 当前待核'} ${timeText(evidence.asOf).slice(0, 16)}` : '市场和板块快照待核';
    $('#gateMarketNote').textContent = `${Number.isInteger(evidence?.valid) ? `快照覆盖 ${comma(evidence.valid)} / ${comma(evidence.total)} 只；` : ''}${document.body.dataset.sectorLive === 'on' ? '分时共振在个股页按闭合时点核验；课程消息单列。' : '课程消息条件和分时同步共振仍需单独核对。'}`;
  }

  function flowEvidence(row) {
    const quote = row.quote;
    const current = quoteIsCurrent(row) && !window.MACDGP_STATIC;
    const depth = Number.isFinite(quote?.bidAskImbalance) && Math.abs(quote.bidAskImbalance) <= 1;
    const valid = value => Number.isFinite(value) && value >= 0;
    const volume = valid(quote?.volumeShares) ? quote.volumeShares : null;
    const amount = valid(quote?.amountYuan) ? quote.amountYuan : null;
    return { current, depth, volume, amount, status: quote ? current ? (sessionActive() ? '近期有效报价' : '盘外最近报价')
      : window.MACDGP_STATIC ? '导出历史' : '缓存报价' : row.quoteReferenceOnly ? '仅回昨收' : '未取到' };
  }

  function filteredFlow() {
    const query = $('#flowSearch').value.trim().toLowerCase();
    const kind = $('#flowEvidence').value, freshness = $('#flowState').value;
    const rows = [];
    const totals = { directory: 0, current: 0, depth: 0, trade: 0, cache: 0 };
    for (const row of state.snapshot.stocks) {
      if (row.directoryActive === false) continue;
      totals.directory++;
      const data = flowEvidence(row);
      const trade = data.volume !== null && data.amount !== null;
      if (data.current) {
        totals.current++;
        totals.depth += Number(data.depth);
        totals.trade += Number(trade);
      } else if (row.quote) totals.cache++;
      if (query && !`${row.code} ${row.name}`.toLowerCase().includes(query)) continue;
      if (freshness === 'current' && !data.current || freshness === 'cache' && (!row.quote || data.current)) continue;
      if (kind === 'depth' && !data.depth || kind === 'trade' && !trade || kind === 'missing' && data.current) continue;
      rows.push({ row, ...data });
    }
    return { rows, totals };
  }

  function flowValues(item) {
    const { row, status, depth, volume, amount } = item, q = row.quote;
    const levels = Number.isInteger(q?.bidLevelCount) && Number.isInteger(q?.askLevelCount) ? `${q.bidLevelCount} / ${q.askLevelCount}` : '--';
    return [status, depth ? pct(q.bidAskImbalance) : '--', levels, volume === null ? '--' : comma(volume),
      amount === null ? '--' : amount.toLocaleString('en-US', {maximumFractionDigits: 2}),
      volume === null || !Number.isFinite(row.volumeRatio) || row.volumeRatio < 0 ? '--' : `${fmt(row.volumeRatio, 2)} 倍`,
      timeText(q?.receivedAt), q?.source || '--'];
  }

  function renderFlow() {
    if (!state.snapshot) return;
    const { rows, totals } = filteredFlow();
    const { flowPageSize: size } = state;
    const pages = Math.max(1, Math.ceil(rows.length / size));
    state.flowPage = Math.min(pages, state.flowPage);
    const offset = (state.flowPage - 1) * size;
    const text = `表内有效 ${comma(totals.current)} / ${comma(totals.directory)} 只 · 有挂单量差 ${comma(totals.depth)} 只 · 有量额 ${comma(totals.trade)} 只 · 缓存 ${comma(totals.cache)} 只`;
    $('#flowCoverage').textContent = window.MACDGP_STATIC ? `历史导出 · 可见报价 ${comma(totals.cache)} / ${comma(totals.directory)} 只` : text;
    $('#flowPageText').textContent = rows.length ? `${comma(offset + 1)}–${comma(Math.min(rows.length, offset + size))} / ${comma(rows.length)} 只` : '没有符合筛选的股票';
    $('#prevFlowPage').disabled = state.flowPage <= 1;
    $('#nextFlowPage').disabled = state.flowPage >= pages;
    $('#flowRows').innerHTML = rows.slice(offset, offset + size).map(item => {
      const [status, ...values] = flowValues(item), {code, name} = item.row;
      return `<tr><td><button class="stock-link" type="button" data-code="${escapeHtml(code)}">${escapeHtml(name)} <span class="code">${escapeHtml(code)}</span></button></td><td><span class="badge ${item.current ? 'watch' : item.row.quote ? 'stale' : 'pending'}">${escapeHtml(status)}</span></td>${values.map(value => `<td>${escapeHtml(value)}</td>`).join('')}</tr>`;
    }).join('') || '<tr><td colspan="9" class="loading-cell">没有符合筛选的股票。</td></tr>';
  }

  function renderSignalTable() {
    if (!state.snapshot) return;
    const candidates = state.sortedStocks.filter(allMarketObservation);
    const pages = Math.max(1, Math.ceil(candidates.length / state.signalPageSize));
    state.signalPage = Math.min(state.signalPage, pages);
    const start = (state.signalPage - 1) * state.signalPageSize;
    const pageRows = candidates.slice(start, start + state.signalPageSize);
    $('#signalCount').textContent = `${comma(candidates.length)} 个`;
    $('#signalPageText').textContent = candidates.length ? `第 ${comma(start + 1)}–${comma(start + pageRows.length)} 个 / 共 ${comma(candidates.length)} 个` : '当前没有课程 MACD 日期窗口候选';
    $('#prevSignalPage').disabled = state.signalPage <= 1;
    $('#nextSignalPage').disabled = state.signalPage >= pages;
    $('#signalRows').innerHTML = pageRows.length ? pageRows.map(row => {
      const fresh = quoteIsCurrent(row);
      return `<tr><td class="signal-code">${row.code}</td><td><button class="signal-name" data-code="${row.code}">${escapeHtml(row.name || row.code)}</button></td>
        <td>${row.quote ? `${fmt(row.quote.price)}${fresh ? '' : ' · 缓存'}` : row.close == null ? '--' : `${fmt(row.close)} · 日K`}</td><td class="${fresh ? row.quote.changePct >= 0 ? 'change-up' : 'change-down' : 'muted'}">${fresh ? pctPoints(row.quote.changePct) : row.quote ? '旧报价' : '--'}</td>
        <td>${row.date || '--'}</td><td>${courseBadge(row)}</td>
        <td>${timeText(row.quote?.receivedAt)}</td></tr>`;
    }).join('') : '<tr><td colspan="7" class="loading-cell">没有当前课程观察候选。</td></tr>';
  }

  const liveScan = {watch: null, source: 'loading', request: null, timer: null};
  const liveSteps = {'1m': 1, '5m': 5};
  const liveConfirmations = {trigger_confirmed: '分时规则确认 · 共振未确认', resonance_confirmed: '共振规则确认'};
  const beijingOffset = 8 * 3600000;

  function liveScanSession(at) {
    const local = new Date(at + beijingOffset);
    const day = local.getUTCDay(), minute = local.getUTCHours() * 60 + local.getUTCMinutes();
    return day > 0 && day < 6 && ((minute >= 570 && minute <= 690) || (minute >= 780 && minute <= 900));
  }

  function liveScanSlot(at, period) {
    if (!liveScanSession(at)) return NaN;
    const step = liveSteps[period];
    const local = new Date(at + beijingOffset);
    const minute = local.getUTCMinutes(), hour = local.getUTCHours();
    if ((hour === 9 && minute < 30 + step) || (hour === 13 && minute < step)) return NaN;
    return Math.floor(at / (step * 60000)) * step * 60000;
  }

  function liveScanClock(at, dated = false) {
    const stamp = new Date(at + beijingOffset).toISOString();
    return `${dated ? `${stamp.slice(5, 10)} ` : ''}${stamp.slice(11, 19)}`;
  }

  function liveScanReceipt(info, period, at) {
    const closed = Date.parse(info?.closedAt), received = Date.parse(info?.receivedAt);
    return info?.classification === 'forward' && info.live === true && info.historical === false &&
      closed <= received && received <= at && liveScanSlot(received, period) === closed ? {closed, received} : null;
  }

  function renderLiveScan(at = Date.now()) {
    const panel = $('#live-signal-panel');
    panel.hidden = Boolean(window.MACDGP_STATIC);
    if (panel.hidden) return;
    const {watch, source} = liveScan;
    const period = $('#liveScanPeriod').value;
    const heartbeat = Date.parse(watch?.heartbeatAt);
    const healthy = source === 'connected' && at >= heartbeat && at - heartbeat < 40000;
    const active = healthy && watch.phase === 'session' && liveScanSession(at);
    const validKey = row => typeof row?.code === 'string' && /^\d{6}$/.test(row.code) && Object.hasOwn(liveSteps, row.period);
    const visiblePeriod = row => period === 'all' || row.period === period;
    const expected = p => liveScanSlot(at, p);
    const streams = (watch?.streams ?? []).filter(validKey);
    const current = [];
    for (const row of streams) {
      const data = row.signal?.data;
      if (!active || row.signal?.current !== true || row.signal.status !== 'closed' || data?.kind !== 'signal' || data.mode !== 'session') continue;
      const clocks = liveScanReceipt(data, row.period, heartbeat);
      if (clocks?.closed === expected(row.period) && clocks.closed === Date.parse(row.expectedClosedAt)) {
        current.push({code: row.code, name: row.name, period: row.period, ...clocks, state: data.state, price: data.close});
      }
    }
    const counts = p => `${active ? current.filter(row => row.period === p).length : '—'} / ${streams.filter(row => row.period === p).length}`;
    const gpu = watch?.compute;
    const execution = Number.isInteger(gpu?.kernelLaunches) ? ` · 后台 CUDA ${gpu.kernelLaunches.toLocaleString('zh-CN')} 次 · CPU 回退 ${(gpu.cpu_fallback || 0).toLocaleString('zh-CN')} 条` : '';
    const coverage = watch ? `1 分钟 ${counts('1m')} · 5 分钟 ${counts('5m')}（当期已核 / 名单） · 采集心跳 ${liveScanClock(heartbeat, true)}${execution}` : '分钟覆盖待核';
    $('#liveScanCoverage').textContent = coverage;
    const oneMinuteCount = streams.filter(row => row.period === '1m').length;
    const fiveMinuteCount = streams.filter(row => row.period === '5m').length;
    const oneMinuteNow = active ? current.filter(row => row.period === '1m').length : null;
    const fiveMinuteNow = active ? current.filter(row => row.period === '5m').length : null;
    $('#period1mStatus').textContent = `${comma(oneMinuteCount)} 只固定监控`;
    $('#period1mNote').textContent = active ? `本周期已核 ${comma(oneMinuteNow)} 路 · 按闭合 K 线更新` :
      `${statusForPeriod(watch, source, healthy)} · 开市后按闭合 K 线更新`;
    $('#period5mStatus').textContent = `${comma(fiveMinuteCount)} 只固定监控`;
    $('#period5mNote').textContent = active ? `本周期已核 ${comma(fiveMinuteNow)} 路 · 按闭合 K 线更新` :
      `${statusForPeriod(watch, source, healthy)} · 开市后按闭合 K 线更新`;
    const statusScan = state.latestStatus?.scan || state.snapshot?.meta?.monitor || {};
    const verifiedQuoteReceipts = [state.quoteProgress?.lastVerified, state.quoteProgress?.lastFinished,
      fallbackProgress({scan: statusScan}).lastFinished]
      .map(withVerification).filter(row => row?.coverageVerified === true)
      .sort((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt));
    const quoteReceipt = verifiedQuoteReceipts[0] || null;
    const quoteTotal = quoteReceipt?.total || statusScan.total;
    const quoteValid = quoteReceipt?.valid ?? null;
    $('#periodQuoteStatus').textContent = Number.isInteger(quoteValid) && Number.isInteger(quoteTotal)
      ? `${comma(quoteValid)} / ${comma(quoteTotal)} 只有效` : '扫描进行中或待核';
    const quoteSession = state.latestStatus?.session || state.snapshot?.meta?.session || '交易时段待核';
    const quoteReceiptTime = quoteReceipt?.finishedAt ? timeText(quoteReceipt.finishedAt) : null;
    $('#periodQuoteNote').textContent = quoteReceipt?.coverageVerified
      ? `${state.quoteProgressError || state.statusReadFailed ? '读取异常 · 最近完成核验' : '最近核验'} ${quoteReceiptTime} · ${quoteSession} · 按轮次分批`
      : state.quoteProgressError || state.statusReadFailed ? '状态读取失败 · 当前覆盖待核'
        : ['running', 'queued'].includes(statusScan.state) ? '本轮扫描进行中 · 完成并核验后显示有效数'
          : `全市场分批轮询 · ${quoteSession}`;
    const dailyRefresh = state.latestStatus?.dailyRefresh || state.snapshot?.meta?.dailyRefresh || {};
    const dailyDate = state.latestStatus?.dailyAsOf || state.snapshot?.meta?.asOf;
    $('#periodDailyStatus').textContent = dailyDate ? `${dailyDate} 总体日线日期` : '日线日期待核';
    $('#periodDailyNote').textContent = dailyRefresh.state === 'running'
      ? `正在刷新 ${dailyRefresh.done || 0} / ${dailyRefresh.total || 0} 项`
      : dailyRefresh.state === 'partial'
        ? `刷新未全覆盖 · ${comma(dailyRefresh.failures || 0)} 项待核 · 各股日期需单独查看`
        : `各股实际日线日期单独核验 · ${dailyRefresh.updatedAt ? timeText(dailyRefresh.updatedAt) : '刷新时间待核'}`;
    const status = state.stopped || watch?.phase === 'stopped' ? '采集已停止' :
      source === 'loading' ? '等待后台回执' : source === 'missing' ? '后台采集未连接' :
      source === 'error' ? '读取中断 · 保留记录' : !healthy ? '心跳过期 · 历史回看' :
      watch.phase === 'disk_paused' ? '磁盘空间不足 · 暂停采集' : active ? '盘中更新' : '非交易时段 · 历史回看';
    const badge = $('#liveScanStatus');
    if (badge.textContent !== status) badge.textContent = status;
    badge.className = `badge ${active ? 'watch' : source === 'loading' ? 'pending' : 'stale'}`;

    const checked = current.filter(visiblePeriod);
    const eligible = checked.filter(row => Object.hasOwn(liveConfirmations, row.state))
      .sort((a, b) => b.closed - a.closed || b.received - a.received);
    const roster = streams.filter(visiblePeriod);
    const awaiting = roster.length - checked.length;
    $('#liveScanCounts').textContent = active ? `${eligible.length} 条确认 · ${checked.filter(row => row.state === 'setup').length} 条形态观察 · ${checked.filter(row => row.state === 'invalidated').length} 条已失效` : '';
    const emptyCurrent = !active ? `${status}，无当前确认` : !roster.length ? '监控名单没有此周期' :
      !roster.some(row => Number.isFinite(expected(row.period))) ? '等待该周期首根闭合 K 线' :
      awaiting ? `当期未见规则确认，另有 ${awaiting} 路待到达或待核` :
      checked.some(row => row.state === 'blocked') ? '已取齐，当期未见规则确认，部分条件待核' : '当期已取齐，未见规则确认';

    const recent = [];
    for (const row of watch?.recent ?? []) {
      if (!validKey(row) || !visiblePeriod(row)) continue;
      const clocks = liveScanReceipt(row, row.period, Math.min(heartbeat, at));
      if (!clocks) continue;
      const label = row.kind === 'observation' && row.mode === 'live' && Array.isArray(row.events) ?
        row.events.map(key => courseEventLabel(key, row.vwapQuality)).filter(Boolean).join('、') :
        row.kind === 'signal' && row.mode === 'session' && Object.hasOwn(liveConfirmations, row.state) ? `当时：${liveConfirmations[row.state]}` : '';
      if (label) recent.push({code: row.code, name: row.name, period: row.period, ...clocks, label});
    }
    const markup = (row, label, confirmed) => {
      const name = escapeHtml(row.name || row.code);
      const stock = state.stockByCode.has(row.code) ? `<button type="button" class="stock-link" data-live-code="${row.code}" data-live-period="${row.period}">${name}</button>` : name;
      return `<tr><td>${stock}<small><span class="code">${row.code}</span> · ${liveSteps[row.period]} 分钟</small></td>` +
        `<td>${confirmed ? `<span class="badge watch">${escapeHtml(label)}</span>` : escapeHtml(label)}${confirmed && Number.isFinite(row.price) ? `<small>闭合价 ${fmt(row.price)} 元</small>` : ''}</td>` +
        `<td>闭合 ${liveScanClock(row.closed, true)}<small>接收 ${liveScanClock(row.received, true)}</small></td></tr>`;
    };
    const empty = label => `<tr><td colspan="3" class="loading-cell">${escapeHtml(label)}</td></tr>`;
    const draw = (id, html) => {
      const body = $(id);
      if (body.dataset.rendered === html) return;
      const focus = document.activeElement;
      const keep = focus?.dataset.liveCode && body.contains(focus) ? focus.dataset : null;
      body.dataset.rendered = html;
      body.innerHTML = html;
      if (keep) body.querySelector(`[data-live-code="${keep.liveCode}"][data-live-period="${keep.livePeriod}"]`)?.focus({preventScroll: true});
    };
    draw('#liveScanCurrent', eligible.map(row => markup(row, liveConfirmations[row.state], true)).join('') || empty(emptyCurrent));
    draw('#liveScanRecent', recent.map(row => markup(row, row.label, false)).join('') || empty(watch ? '最近留存记录中没有此周期的观察事件' : '等待后台事件回执'));
  }

  function statusForPeriod(watch, source, healthy) {
    if (source === 'loading') return '等待后台回执';
    if (source === 'missing') return '后台采集未连接';
    if (source === 'error') return '最近状态读取失败';
    if (watch?.phase === 'stopped') return '采集已停止';
    if (watch?.phase === 'disk_paused') return '磁盘空间不足 · 暂停采集';
    if (source === 'connected' && !healthy) return '心跳过期 · 历史回看';
    if (watch?.phase === 'waiting_session') return '休市 · 显示最近闭合快照';
    return '盘外回看';
  }

  const liveScanVisible = () => !window.MACDGP_STATIC && !state.stopped && state.tab === 'monitor' && !document.hidden;

  function syncLiveScan() {
    if (liveScanVisible()) {
      if (!liveScan.request && liveScan.timer === null) void pollLiveScan();
      return;
    }
    clearTimeout(liveScan.timer);
    liveScan.timer = null;
    liveScan.request?.abort();
    if (liveScan.source === 'connected') liveScan.source = 'loading';
    renderLiveScan();
  }

  async function pollLiveScan() {
    clearTimeout(liveScan.timer);
    liveScan.timer = null;
    if (!liveScanVisible() || liveScan.request) return;
    const request = liveScan.request = new AbortController();
    let timedOut = false;
    const deadline = setTimeout(() => { timedOut = true; request.abort(); }, 5000);
    renderLiveScan();
    try {
      const response = await fetch('/api/intraday/watch', {cache: 'no-store', signal: request.signal});
      if (request.signal.aborted || !liveScanVisible()) return;
      $('#liveWatchLink').hidden = !response.ok && response.status !== 503;
      if (!response.ok && [404, 503].includes(response.status)) { liveScan.source = 'missing'; return; }
      if (!response.ok) throw new Error('watch status unavailable');
      const watch = await response.json();
      if (request.signal.aborted || !liveScanVisible()) return;
      if (watch?.schemaVersion !== 1 || watch.executionAllowed !== false || watch.probability !== null ||
          !Number.isFinite(Date.parse(watch.heartbeatAt)) || !['session', 'waiting_session', 'disk_paused', 'stopped'].includes(watch.phase) ||
          !Array.isArray(watch.streams) || !Array.isArray(watch.recent)) throw new Error('invalid watch receipt');
      liveScan.watch = watch;
      liveScan.source = 'connected';
    } catch (error) {
      if (liveScanVisible() && (!request.signal.aborted || timedOut)) liveScan.source = 'error';
    } finally {
      clearTimeout(deadline);
      liveScan.request = null;
      if (liveScanVisible()) {
        if (timedOut) liveScan.source = 'error';
        renderLiveScan();
        liveScan.timer = setTimeout(pollLiveScan, request.signal.aborted && !timedOut ? 0 : 5000);
      }
    }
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
        ['主扫描器 GPU 参与', usedGpu ? '是' : '否'],
        ...(data.previewCompute ? [['本页 CUDA 内核启动', `${comma(data.previewCompute.kernelLaunches)} 次 · MACD${data.previewCompute.scopes.includes('sector_constituent_pool') ? '、板块汇总' : ''}`]] : [])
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
    $('#benchmarkCompute').disabled = !canEditWorkbench || state.benchmarkActive;
    $('#saveCompute').disabled = !canEditWorkbench || state.benchmarkActive;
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
      $('#replayVerification').disabled = !canEditWorkbench || state.replayActive || state.verificationBusy;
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
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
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
    const scan = status?.scan || meta.monitor || {};
    const progress = state.quoteProgress;
    const progressScan = progress?.scan || scan;
    const coverage = status?.universeCoverage || meta.universeCoverage || {};
    const directory = status?.universeDirectory || meta.universeDirectory || {};
    const model = status?.chipModel || meta.chipModel || {};
    const refresh = status?.dailyRefresh || meta.refresh || meta.dailyRefresh || {};
    const activeRound = ['running', 'queued'].includes(progressScan.state);
    const roundReceipt = progress?.lastFinished || (!progress ? fallbackProgress({scan}).lastFinished : null);
    const roundVerified = Boolean(roundReceipt?.coverageVerified &&
      (!progressScan.startedAt || roundReceipt.startedAt === progressScan.startedAt));
    const quotePending = quoteEvidencePending() || activeRound || progressScan.state === 'error' || progressScan.quoteVerificationPending === true ||
      (Boolean(progress) && progressScan.state === 'connected' && !roundVerified);
    const total = Number(coverage.total ?? meta.universeCount);
    const retained = Number(coverage.retainedTotal ?? meta.universeCount);
    const activeMissing = Number(coverage.inactiveCount ?? directory.missingCount ?? 0);
    const boardEntries = Object.entries(coverage.boards || {});
    const boardTotal = boardEntries.reduce((sum, [, board]) => sum + Number(board.total || 0), 0);
    const quoteCount = boardEntries.reduce((sum, [, board]) => sum + Number(board.freshQuotes || 0), 0);
    const quoteMissing = boardEntries.reduce((sum, [, board]) => sum + Number(board.missingQuotes || 0), 0);
    const modelReady = model.state === 'ready' || model.build?.state === 'completed';
    const numOrNull = value => Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : null;
    const refreshDone = numOrNull(refresh.done ?? refresh.completed);
    const refreshFailed = numOrNull(refresh.failures ?? refresh.failed);
    const refreshSucceeded = numOrNull(refresh.succeeded) ?? (refreshDone !== null && refreshFailed !== null ? Math.max(0, refreshDone - refreshFailed) : null);
    const refreshTotal = numOrNull(refresh.total);
    const dailyPartial = refresh.state === 'partial' || (refreshFailed !== null && refreshFailed > 0);
    const date = meta.asOf || status?.dailyAsOf || refresh.asOf || '--';
    const dailyRows = Array.isArray(state.snapshot.stocks) ? state.snapshot.stocks : [];
    const dailyRowsCount = dailyRows.length;
    const latestDateRows = date === '--' ? 0 : dailyRows.filter(row => row?.date === date).length;
    const olderDateRows = date === '--' ? 0 : dailyRows.filter(row => row?.date && row.date < date).length;
    const undatedRows = dailyRows.filter(row => !row?.date).length;
    const dailyDateCountsAvailable = dailyRowsCount > 0
      && (numOrNull(meta.universeCount) === null || dailyRowsCount === Number(meta.universeCount));
    const rowDataStatuses = meta.dataStatus && typeof meta.dataStatus === 'object'
      ? meta.dataStatus
      : dailyRows.reduce((counts, row) => {
        const key = row?.dataStatus || 'UNKNOWN';
        counts[key] = (counts[key] || 0) + 1;
        return counts;
      }, {});
    const rowStatusCountTotal = Object.values(rowDataStatuses).reduce((sum, count) => sum + (Number.isFinite(Number(count)) ? Number(count) : 0), 0);
    const rowStatusCountsAgree = rowStatusCountTotal === dailyRowsCount;
    const dailyDateStatus = !dailyDateCountsAvailable || !rowStatusCountsAgree ? 'pending'
      : latestDateRows === dailyRowsCount && !dailyPartial ? 'pass' : 'partial';
    const rowStatusText = Object.entries(rowDataStatuses).filter(([, count]) => Number(count) > 0)
      .map(([key, count]) => `${key} ${comma(count)}`).join(' · ');
    const timestampQuality = status?.timestampQuality || meta.sourceTimestampQuality || '交易所时间戳未验证';
    const timestampUnverified = /(?:未验证|未经验证|未核验|未经核验|unverified|not verified)/i.test(timestampQuality);
    const checkedAt = directory.coverageCompletedAt || directory.checkedAt || coverage.directoryAsOf;
    const directoryError = String(directory.error || '');
    const directoryStale = /stale or future-dated/i.test(directoryError);
    const directoryTimeout = /timeout|timed out/i.test(directoryError);
    const directoryLabel = directory.state === 'error'
      ? directoryStale ? '上游名册过期 · 保留旧名册'
        : directoryTimeout ? '目录接口超时 · 保留旧名册' : '目录更新失败 · 保留旧名册'
      : directory.coverageComplete ? '目录已核对' : ({running:'目录核对中',queued:'等待目录核对'}[directory.state] || '目录来源待核');
    const directoryProblem = directory.state !== 'error' ? ''
      : directoryStale ? '上游名册时间戳超出新鲜度校验范围；未用旧名册覆盖本地数据。'
        : directoryTimeout ? '目录请求超时；本地名册继续保留，等待后台重试。'
          : `目录刷新失败；本地名册继续保留。${directoryError}`;
    const cards = [];
    const add = (label, value, check, detail) => cards.push({label, value: String(value ?? '--'), check, detail});
    const displayCheck = {pass:'字段自洽', partial:'部分完成', warning:'有待核项', pending:'待本轮核验', unavailable:'未接入', fail:'不一致'};
    const directoryCountsAgree = Number.isFinite(total) && Number.isFinite(retained) && retained >= total && activeMissing === retained - total && boardTotal === total;
    add('目录现存 / 本地留存', `${comma(total)} / ${comma(retained)}`, directoryCountsAgree ? (directory.state === 'error' ? 'warning' : 'pass') : 'fail',
      `${directoryLabel}${checkedAt ? ` · 最近完整快照 ${timeText(checkedAt)}` : ''}；本次缺失按历史保留，不据此判定退市。${directoryProblem ? ` ${directoryProblem}` : ''}`);
    add('目录更新状态', directoryLabel, directory.state === 'error' ? 'warning' : directory.coverageComplete ? 'pass' : 'pending',
      `来源状态：${directory.state || '未提供'}；有效名册 ${comma(total)} 只。`);
    const refreshDate = refresh.asOf || date;
    const dateMatches = date !== '--' && refreshDate === date && (!model.expectedHistoryAsOf || model.expectedHistoryAsOf === date);
    add('日线最新日期', date, !dateMatches ? 'warning' : dailyDateStatus,
      `数据集最大日期 ${date} · 日线刷新 ${refreshDate} · 模型期望 ${model.expectedHistoryAsOf || '--'}；单个日期有覆盖差异，见逐股日期卡。`);
    const dateCoverageValue = dailyDateCountsAvailable ? `${comma(latestDateRows)} / ${comma(dailyRowsCount)} 达到 ${date}` : '逐股日期明细待核';
    add('逐股日线日期覆盖', dateCoverageValue, dailyDateStatus,
      `比最大日期更早 ${comma(olderDateRows)} 只 · 无日期 ${comma(undatedRows)} 只 · ${rowStatusText || '接口逐股状态待核'}；状态数合计 ${comma(rowStatusCountTotal)} / ${comma(dailyRowsCount)}，只核对接口日期与状态分布。`);
    const boardTotalsAgree = boardTotal === total && quoteCount + quoteMissing === total;
    const scanComplete = progressScan.state === 'connected' && Number(progressScan.done) === Number(progressScan.total) && Number(progressScan.total) > 0;
    const quoteReconciles = boardTotalsAgree && Number(roundReceipt?.valid ?? progressScan.cycleSuccess) === quoteCount && Number(roundReceipt?.missing ?? progressScan.missing) === quoteMissing;
    const quoteCheck = quotePending || !scanComplete ? 'pending' : quoteReconciles ? 'pass' : 'fail';
    const recentVerified = progress?.lastVerified || lastVerified;
    const roundProgress = activeRound ? `${taskStateNames[progressScan.state]} · ${comma(progressScan.done || 0)} / ${comma(progressScan.total || total)}`
      : progressScan.state === 'error' ? '本轮接口异常'
      : quotePending ? `待核 · ${comma(progressScan.done || 0)} / ${comma(progressScan.total || total)}`
      : roundReceipt?.coverageVerified ? `${comma(roundReceipt.valid)} / ${comma(roundReceipt.total)} 只有效报价`
      : '完成扫描，逐股核验回执待核';
    add('当前报价扫描', roundProgress, quotePending ? 'pending' : quoteCheck,
      activeRound ? `本轮接收进度；异常报价 ${comma(progressScan.invalidQuotes || 0)}，批次失败 ${comma(progressScan.failedBatches || 0)}。有效覆盖要等整轮逐股核验。`
      : quotePending ? '本轮扫描或逐股质量检查尚未完成；完成前不把进度当有效覆盖。' : `当前扫描已完成 ${timeText(progressScan.finishedAt)}，并核对分板块合计。`);
    const verifiedValid = numOrNull(recentVerified?.valid);
    const verifiedTotal = numOrNull(recentVerified?.total);
    const verifiedCoverageValid = recentVerified?.coverageVerified === true && verifiedValid !== null && verifiedTotal !== null && verifiedValid + Number(recentVerified.missing || 0) === verifiedTotal;
    add('最近已核报价覆盖', verifiedCoverageValid ? `${comma(verifiedValid)} / ${comma(verifiedTotal)}` : '暂无完整核验回执',
      verifiedCoverageValid ? 'pass' : 'pending',
      verifiedCoverageValid ? `该行只代表 ${timeText(recentVerified.finishedAt)} 的完成轮次 · 缺 ${comma(recentVerified.missing)} · 仅昨收 ${comma(recentVerified.referenceOnlyCount || 0)}。不是当前实时成交保证。`
        : '当前扫描没有完成逐股有效性核验；不引用未完成轮次。');
    const receiptValidCount = numOrNull(roundReceipt?.valid);
    const boardReceiptDelta = receiptValidCount === null ? null : Math.abs(quoteCount - receiptValidCount);
    add('分板块报价与逐股核验', quotePending ? '待本轮核验' : `${comma(quoteCount)} / ${comma(total)} · 逐股 ${receiptValidCount === null ? '--' : comma(receiptValidCount)}`,
      quoteCheck, quotePending ? '等整轮逐股检查完成后，再与各板块目录数对照。'
        : `目录合计 ${comma(boardTotal)}；分板块有效报价 ${comma(quoteCount)}、逐股核验有效 ${receiptValidCount === null ? '无回执' : comma(receiptValidCount)}${boardReceiptDelta ? `，相差 ${comma(boardReceiptDelta)} 只` : ''}。`);
    add('现存目录报价缺失', quotePending ? '待核' : comma(quoteMissing), quoteCheck,
      quotePending ? '本轮核验完成后再列代码；不沿用上一轮缺失名单。'
        : `本轮缺失 ${quoteMissing} 只 ${coverage.missingCodes?.length ? `· ${coverage.missingCodes.slice(0,12).join('、')}${coverage.missingCodes.length > 12 ? '…' : ''}` : ''}`);
    const refreshCountsAgree = refreshDone !== null && refreshFailed !== null && refreshSucceeded !== null && refreshSucceeded + refreshFailed === refreshDone && (refreshTotal === null || refreshDone <= refreshTotal);
    const refreshCheck = !refreshCountsAgree ? 'pending' : dailyPartial ? 'partial' : refresh.state === 'completed' ? 'pass' : 'pending';
    add('日线刷新成功 / 处理数', refreshSucceeded === null ? '--' : `${comma(refreshSucceeded)} / ${comma(refreshDone)}`, refreshCheck,
      `刷新状态 ${taskStateNames[refresh.state] || refresh.state || '待核'} · 失败 ${comma(refreshFailed)} / ${comma(refreshTotal)} · ${timeText(refresh.updatedAt || refresh.generatedAt)}`);
    add('日线刷新失败', refreshFailed === null ? '--' : comma(refreshFailed), refreshCheck,
      '按同一刷新回执计算：成功数 + 失败数 = 已处理数；部分完成不显示为全量通过。');
    add('本机接收时刻', timeText(scan.updatedAt), scan.updatedAt ? 'warning' : 'pending',
      `只证明本机记录了响应时间，不代表上游成交时间；时点状态：${timestampQuality}`);
    add('交易所时间戳', timestampUnverified ? '未验证' : '已提供，需检查', timestampUnverified ? 'warning' : 'pending',
      'TDX ServerTime 解码/交易时点未独立核验；页面接收时间不能当成成交时间。');
    add('第二行情源交叉核验', '未接入', 'unavailable',
      '当前全市场报价来自 TDX 批量接口；没有第二个独立行情源对同一时点逐股比对。内部字段对账不能替代外部行情核验。');
    const buildStatus = model.build?.state;
    const buildCheck = modelReady ? 'pass' : buildStatus === 'error' ? 'fail' : 'pending';
    add('成本模型状态', quotePending && modelReady ? '已构建 · 当前报价待核' : chipBuildText(model),
      quotePending && modelReady ? 'pending' : buildCheck,
      `${model.model || model.build?.model || '模型版本待核'} · ${model.isEstimate === true || model.build?.isEstimate === true ? '估算模型' : '模型属性待核'} · ${quotePending ? '当前可重估数待本轮报价核验。' : '不等于供应商 WINNER。'}`);
    const readyCount = numOrNull(model.modelReady), anchorCount = numOrNull(model.anchorReady), requested = numOrNull(model.requested ?? model.build?.requested);
    const anchorValid = modelReady && readyCount !== null && anchorCount !== null && requested !== null && anchorCount <= readyCount && readyCount <= requested;
    add('模型 / 原始价基', anchorValid ? `${comma(readyCount)} / ${comma(anchorCount)}` : '--', anchorValid ? 'pass' : 'pending',
      '已构建模型数 / 原始日线价基已校准数；数量关系应为价基 ≤ 模型 ≤ 请求数。');
    const available = numOrNull(model.available), unavailable = numOrNull(model.unavailable);
    const availableValid = modelReady && available !== null && requested !== null && available <= requested && (unavailable === null || available + unavailable === requested);
    add('模型可重估 / 请求数', quotePending ? '待本轮报价核验' : availableValid ? `${comma(available)} / ${comma(requested)}` : '--',
      quotePending ? 'pending' : availableValid ? 'pass' : 'pending',
      quotePending ? '扫描完成前不把上一轮报价对应的估算数当作当前结果。'
        : `暂不可重估 ${comma(unavailable)}；缺价基、报价、历史或价基不符均单列。`);
    const full = numOrNull(model.fullWindow), partialHistory = numOrNull(model.partialHistory);
    const windowsValid = modelReady && full !== null && partialHistory !== null && readyCount !== null && full + partialHistory === readyCount;
    add('完整250日 / 不足250日', windowsValid ? `${comma(full)} / ${comma(partialHistory)}` : '--', windowsValid ? 'pass' : 'pending',
      '完整窗口与不足250日历史之和须等于成功建模数；不足窗口不作为完整条件。');
    const staleHistory = numOrNull(model.historyStale);
    add('模型历史偏旧', modelReady && staleHistory !== null ? comma(staleHistory) : '--', modelReady && staleHistory !== null && readyCount !== null && staleHistory <= readyCount ? 'pass' : 'pending',
      `按模型过期门槛统计；逐股历史截至日期与模型期望日期分开。`);
    const basisMismatch = numOrNull(model.basisMismatch);
    add('报价价基不符', quotePending ? '待本轮报价核验' : modelReady && basisMismatch !== null ? comma(basisMismatch) : '--',
      quotePending ? 'pending' : modelReady && basisMismatch !== null && anchorCount !== null && basisMismatch <= anchorCount ? 'pass' : 'pending',
      quotePending ? '该数依赖当前报价与原始价基对照；本轮结束前不沿用上一轮数字。'
        : '前复权日线与原始价基校准差异；不一致对象排除当前估算。');
    const candidateCount = state.chipCandidateCount;
    add('模型55–90%（完整且当前）', quotePending ? '待本轮报价核验' : modelReady && candidateCount != null ? comma(candidateCount) : '--',
      quotePending ? 'pending' : modelReady && candidateCount != null ? 'pass' : 'pending',
      '严格 55% < 估算值 < 90%，并要求完整250日、历史未过期及本轮有效报价；不是 WINNER。');
    add('模型历史应截至', model.expectedHistoryAsOf || '--', model.expectedHistoryAsOf && model.expectedHistoryAsOf === date ? 'pass' : 'warning',
      `最新数据集截至 ${date}；历史过旧股数另列。`);
    add('本次目录缺失 · 留存历史', `${comma(activeMissing)} 只`, directoryCountsAgree ? (directory.state === 'error' ? 'warning' : 'pass') : 'fail',
      `留存池 ${comma(retained)} − 当前目录 ${comma(total)} = ${comma(retained-total)}；由目录名册差异产生，不推断退市。`);
    add('WINNER / 收盘获利', model.vendorWinnerVerified === true ? '字段已验证' : '未接入 / 未验证', model.vendorWinnerVerified === true ? 'pass' : 'unavailable',
      '当前 250日独立成交成本估算不能替代供应商 WINNER，也不能作为课程获利门控通过证据。');
    const courseBacktest = meta.courseBacktest || 'NOT_RUN';
    add('完整课程回测', String(courseBacktest).startsWith('NOT_RUN') ? '未运行' : '有记录，需审范围', String(courseBacktest).startsWith('NOT_RUN') ? 'unavailable' : 'warning',
      String(courseBacktest).startsWith('NOT_RUN') ? '现有 MACD 子条款回测不等于包含筹码、图形、分时与情境的完整课程回测。' : String(courseBacktest));
    const boardNamesOrdered = ['MAIN', 'CHINEXT', 'STAR', 'BJ'];
    for (const board of boardNamesOrdered) {
      const item = coverage.boards?.[board];
      if (!item) { add(`${boardNames[board]}有效报价 / 目录`, '无该板块数据', 'pending', '分板块目录或报价覆盖字段缺失。'); continue; }
      const boardValid = Number(item.total) >= 0 && Number(item.freshQuotes) + Number(item.missingQuotes) === Number(item.total);
      const boardCheck = quotePending ? 'pending' : !boardValid ? 'fail'
        : quoteCheck === 'fail' ? 'warning' : item.missingQuotes ? 'partial' : 'pass';
      add(`${boardNames[board]}有效报价 / 目录`, quotePending ? `待核 · ${comma(item.total)} 只` : `${comma(item.freshQuotes)} / ${comma(item.total)} · 缺 ${comma(item.missingQuotes)}`, boardCheck,
        `同一目录版本的分板块回执；${quotePending ? '扫描轮次完成并核验后确认报价有效数。'
          : !boardValid ? '本板块有效与缺失数不能加总到目录数。'
          : quoteCheck === 'fail' ? '本板块数量自洽，但全局分板块汇总与逐股核验有差异；未推断到具体板块。'
          : '本板块有效数与缺失数加总等于目录数。'}`);
    }
    const groups = [
      {id:'universe', title:'目录与报价轮次', open:true, labels:['目录现存 / 本地留存','目录更新状态','当前报价扫描','最近已核报价覆盖','分板块报价合计核对','现存目录报价缺失','本次目录缺失 · 留存历史','主板有效报价 / 目录','创业板有效报价 / 目录','科创板有效报价 / 目录','北交所有效报价 / 目录']},
      {id:'daily', title:'日线更新与时点', open:true, labels:['日线最新日期','逐股日线日期覆盖','日线刷新成功 / 处理数','日线刷新失败','本机接收时刻','交易所时间戳','第二行情源交叉核验']},
      {id:'chip', title:'250 日成本估算', open:false, labels:['成本模型状态','模型 / 原始价基','模型可重估 / 请求数','完整250日 / 不足250日','模型历史偏旧','报价价基不符','模型55–90%（完整且当前）','模型历史应截至']},
      {id:'course', title:'课程字段与完整性', open:false, labels:['WINNER / 收盘获利','完整课程回测']}
    ];
    const groupedLabels = new Set(groups.flatMap(group => group.labels));
    const ungrouped = cards.filter(card => !groupedLabels.has(card.label));
    if (ungrouped.length) groups.push({id:'other', title:'其他覆盖字段', open:false, labels:ungrouped.map(card => card.label)});
    const counts = Object.fromEntries(['pass','partial','warning','pending','unavailable','fail'].map(key => [key, cards.filter(card => card.check === key).length]));
    const labels = [`${counts.pass} 项数值/口径一致`, `${counts.partial} 项部分完成`, `${counts.warning} 项有待核`, `${counts.pending} 项等待本轮数据`, `${counts.unavailable} 项未接入`, `${counts.fail} 项不一致`];
    $('#qualityValidationBadge').textContent = counts.fail ? `${counts.fail} 项不一致` : counts.pending || counts.warning || counts.unavailable || counts.partial ? '部分核验 · 有未完成项' : '已对账';
    $('#qualityValidationBadge').dataset.check = counts.fail ? 'fail' : counts.pending || counts.warning ? 'warning' : counts.unavailable || counts.partial ? 'partial' : 'pass';
    $('#qualitySummary').textContent = labels.join(' · ');
    $('#qualityNote').textContent = `快照生成 ${timeText(meta.snapshotBuiltAt || status?.snapshotBuiltAt)}；报价轮次 ${scan.finishedAt ? timeText(scan.finishedAt) : '未完成'}；日线截至 ${date}。指标一致性核验不等于买入信号有效或未来收益保证。`;
    $('#qualityGrid').innerHTML = `<div class="quality-groups">${groups.map(group => {
      const items = cards.filter(card => group.labels.includes(card.label));
      const failed = items.filter(card => card.check === 'fail').length;
      const waiting = items.filter(card => ['pending','warning','partial','unavailable'].includes(card.check)).length;
      const status = failed ? 'fail' : waiting ? 'partial' : 'pass';
      return `<details class="quality-group" data-group="${group.id}" ${group.open ? 'open' : ''}><summary><span><b>${escapeHtml(group.title)}</b><small>${items.length} 项 · ${waiting ? `${waiting} 项需留意` : '数量已对账'}</small></span><em data-check="${status}">${failed ? `${failed}项不一致` : waiting ? '有待核' : '已对账'}</em></summary><div class="quality-subgrid">${items.map(card => `<div class="quality-stat" data-check="${card.check}"><span>${escapeHtml(card.label)}</span><b>${escapeHtml(card.value)}</b><small>${escapeHtml(card.detail)}</small><em>${displayCheck[card.check]}</em></div>`).join('')}</div></details>`;
    }).join('')}</div>`;
  }

  function renderMonitorSummary(status) {
    const scan = status.scan || {};
    const pending = scan.quoteVerificationPending === true;
    const daily = status.dailyRefresh || {};
    const counts = status.quoteCounts || {};
    const model = status.chipModel || {};
    const coverage = status.universeCoverage || {};
    const quoteCount = coverage.boards ? Object.values(coverage.boards).reduce((sum, board) => sum + (board.freshQuotes || 0), 0) : (scan.cycleSuccess || 0);
    const values = [
      ['轮询目标', `每 ${comma(status.pollIntervalSeconds || 10)} 秒一轮`], ['目录现存 / 留存', `${comma(coverage.total ?? status.universeCount)} / ${comma(coverage.retainedTotal ?? status.universeCount)}`],
      ['快照有效报价', pending ? '状态与快照待对齐' : `${comma(quoteCount)} / ${comma(coverage.total ?? status.universeCount)}`],
      ['交易时段', status.sessionActive ? status.session || '--' : status.session === '午间休市' ? '午间休市 · 上午最近报价' : `${status.session || '非交易时段'} · 通常为最近收盘`],
      ['快照涨 / 跌 / 平', pending ? '待核' : `${comma(counts.up)} / ${comma(counts.down)} / ${comma(counts.flat)}`],
      ['状态接收时间', timeText(scan.updatedAt)],
      ['日线 / 信号刷新', `${taskStateNames[daily.state] || '等待中'} · ${comma(daily.done || 0)} / ${comma(daily.total || status.universeCount || 0)}`],
      ['成本模型构建', chipBuildText(model)], ['模型可重估 / 价基不符', model.state === 'ready' ? `${comma(model.available)} / ${comma(model.basisMismatch)}` : '--']
    ];
    $('#monitorSummary').innerHTML = values.map(([label, value]) => `<div class="monitor-stat"><span>${label}</span><b>${escapeHtml(value)}</b></div>`).join('');
    const errors = scan.errors || [];
    const quoteErrors = errors.length ? `<b>报价数据问题：</b> ${errors.map(row => row.batchStart ? `${escapeHtml(row.batchStart)} (${row.count}) ${escapeHtml(row.error)}` : `${escapeHtml(row.symbol || '')} ${escapeHtml(row.kind === 'previous_close_only' ? '仅回昨收，无本时段报价' : row.error)}`).join('<br>')}` : scan.lastError ? escapeHtml(scan.lastError) : '';
    const refreshError = daily.error ? `<b>日线刷新：</b> ${escapeHtml(daily.error)}` : '';
    const modelError = model.build?.error ? `<b>成本模型：</b> ${escapeHtml(model.build.error)}` : '';
    $('#monitorErrors').innerHTML = [quoteErrors, refreshError, modelError].filter(Boolean).join('<br>');
  }

  let snapshotPending;
  function loadSnapshot(refresh = false) {
    if (!snapshotPending) snapshotPending = readSnapshot(refresh).catch(error => {
      state.snapshotRetry = true;
      updateSnapshotRows();
      throw error;
    }).finally(() => { snapshotPending = null; renderScanPhases(); });
    return snapshotPending;
  }

  async function readSnapshot(refresh) {
    const suffix = window.MACDGP_STATIC ? '' : refresh ? '&refresh=1' : '&bootstrap=1';
    const snapshot = await api(`/api/snapshot?view=dashboard${suffix}`);
    if (!snapshot?.meta || !Array.isArray(snapshot.stocks)) throw new Error('市场快照格式无效');
    const recovering = state.snapshotRetry || state.snapshot?.meta.previewBootstrap;
    state.snapshot = snapshot;
    state.snapshotRetry = false;
    state.stockByCode = new Map(snapshot.stocks.map(row => [row.code, row]));
    state.courseChecks = review.market(snapshot.stocks, snapshot.meta.asOf);
    const meta = snapshot.meta;
    if (meta.previewBootstrap) {
      showCachedSnapshot('正在核对最新快照');
      $('#sessionTag').textContent = '快照缓存';
      $('#updatedAt').textContent = timeText(meta.monitor?.updatedAt);
      $('#refreshSummary').textContent = `已读取缓存名单 · 快照生成 ${timeText(meta.snapshotBuiltAt)} · 当前报价待核。`;
    } else if (!window.MACDGP_STATIC && meta.monitor && (!state.latestStatus || recovering ||
        (meta.monitor.quoteVerificationPending === false &&
         Date.parse(meta.monitor.finishedAt) >= Date.parse(state.latestStatus.scan?.finishedAt)))) {
      state.statusReadFailed = false;
      const status = { ...state.latestStatus, ...meta, scan: meta.monitor, quoteCounts: meta.breadth, dailyAsOf: meta.asOf,
        connected: (meta.breadth?.quotes || 0) > 0 && meta.monitor.state !== 'error' };
      setLiveStatus(status);
      latestDailyRefreshAt = status.dailyRefresh?.updatedAt;
      latestChipBuildAt = status.chipModel?.build?.finishedAt || status.chipModel?.build?.builtAt;
      latestDirectoryAt = status.universeDirectory?.coverageCompletedAt;
      statusInitialized = true;
    }
    const receipt = fallbackProgress({ scan: meta.monitor }).lastFinished;
    if (!meta.previewBootstrap && receipt?.coverageVerified) {
      rememberVerified(receipt);
      renderQuoteGaps(meta.monitor);
    }
    updateSnapshotRows(true);
    renderBacktest();
    renderCourseGates();
    renderScanPhases();
    renderManualQuoteResult();
    renderQuality(state.latestStatus || meta);
  }

  function showCachedSnapshot(message) {
    $('#liveStatus').classList.remove('connected');
    $('#liveStatus').innerHTML = `<span class="status-dot"></span>${escapeHtml(message)}`;
    $('#tableFreshness').textContent = '当前报价待核；保留上次报价和估算。';
  }

  function updateSnapshotRows(newSnapshot = false) {
    if (!state.snapshot) return;
    const previous = state.currentQuoteCodes;
    const current = currentQuoteCodes();
    const pending = quoteEvidencePending();
    if (!newSnapshot && pending === state.quoteEvidenceUnverified
        && current.size === previous.size && [...current].every(code => previous.has(code))) return;
    state.quoteEvidenceUnverified = pending;
    state.currentQuoteCodes = current;
    state.sortedStocks = state.snapshot.stocks.slice().sort(compareStocks);
    state.chipCandidateCount = state.snapshot.stocks.filter(chipEligible).length;
    renderMetrics(); renderTable(); renderSignalTable();
    if (state.tab === 'flow') renderFlow();
    renderChipCoverage(state.latestStatus || state.snapshot.meta);
    if (state.selectedCode && $('#stockDialog').open) {
      const selected = state.stockByCode.get(state.selectedCode);
      if (selected) {
        renderQuoteStrip(selected);
        if (state.chartData) renderChartEvidence(state.chartData);
        else { renderChipDetail(selected); renderCourseEvidence(selected, state.chartPending ? 'loading' : undefined); }
        renderStockDepth(selected);
      }
    }
  }

  let snapshotRequestedFor = null;
  let latestDailyRefreshAt = null;
  let latestChipBuildAt = null;
  let latestDirectoryAt = null;
  let statusPending = false;
  let statusInitialized = false;
  let statusStartedAt = 0;
  let quoteScanRequest = null;
  let manualQuoteResult = null;
  let progressSupported;
  let progressPending = false;
  const verifiedRounds = new Map();
  let lastVerified = null;

  function fallbackProgress(status) {
    const scan = status.scan || {};
    const busy = scan.state === 'running' || scan.state === 'queued';
    const startedAt = busy ? scan.lastSuccessfulStartedAt : scan.startedAt;
    const finishedAt = scan.finishedAt;
    const start = Date.parse(startedAt), end = Date.parse(finishedAt);
    let lastFinished = null;
    if (Number.isFinite(start) && end >= start && (!busy || scan.updatedAt === finishedAt &&
        (scan.state === 'queued' || Date.parse(scan.startedAt) >= end))) {
      const complete = scan.state === 'connected' && Number.isInteger(scan.total) && scan.done === scan.total &&
        Number.isInteger(scan.cycleSuccess) && scan.cycleSuccess > 0 && scan.missing === scan.total - scan.cycleSuccess;
      if (busy || complete || scan.state === 'error') {
        const coverageVerified = complete && !scan.quoteVerificationPending && Array.isArray(scan.referenceOnlyCodes);
        lastFinished = { startedAt, finishedAt, scanId: busy ? null : scan.scanId, state: scan.state === 'error' ? 'error' : 'completed',
          coverageVerified, elapsedMs: (!busy && scan.elapsedMs != null) ? scan.elapsedMs : end - start,
          ...(coverageVerified ? {valid: scan.cycleSuccess, total: scan.total, missing: scan.missing,
            referenceOnlyCount: scan.referenceOnlyCodes.length} : {}), error: scan.lastError };
      }
    }
    return { scan, lastFinished, session: status.session, sessionActive: status.sessionActive };
  }

  function sameRound(a, b) {
    return Boolean(a && b && (a.scanId && b.scanId ? a.scanId === b.scanId :
      a.startedAt && a.finishedAt && a.startedAt === b.startedAt && a.finishedAt === b.finishedAt));
  }

  function roundKey(result) { return result?.scanId || (result?.startedAt && result?.finishedAt && `${result.startedAt}/${result.finishedAt}`); }

  function rememberVerified(receipt) {
    if (!receipt?.coverageVerified) return;
    verifiedRounds.set(roundKey(receipt), receipt);
    if (verifiedRounds.size > 12) verifiedRounds.delete(verifiedRounds.keys().next().value);
    if (!lastVerified || Date.parse(receipt.finishedAt) >= Date.parse(lastVerified.finishedAt)) lastVerified = receipt;
  }

  function withVerification(finished) {
    return verifiedRounds.get(roundKey(finished)) || finished;
  }

  let snapshotRetryKey = null;
  function updateRoundSnapshot(result, collecting = false) {
    const end = Date.parse(result?.finishedAt);
    const key = roundKey(result);
    if (!state.snapshot || window.MACDGP_STATIC || !key || !Number.isFinite(end) || end < snapshotRequestedFor?.end) return;
    const pendingRound = () => {
      const monitor = state.snapshot.meta.monitor;
      const shown = Date.parse(monitor?.finishedAt);
      const current = fallbackProgress({scan:monitor}).lastFinished;
      return !Number.isFinite(shown) || end > shown || (end === shown && result.state === 'completed' &&
        (!current?.coverageVerified || !sameRound(current, result)));
    };
    if (!pendingRound()) return;
    // Allow one extra verification attempt if a previous response was taken
    // mid-scan and this same finish is still observable afterwards.
    if (snapshotRequestedFor?.key === key) {
      if (collecting || snapshotPending || snapshotRetryKey === key) return;
      snapshotRetryKey = key;
    } else snapshotRequestedFor = {key, end};
    const begin = () => {
      if (!pendingRound() && !state.snapshotRetry) return;
      loadSnapshot(true).catch(error => showCachedSnapshot(`快照更新失败：${error.message}`));
    };
    if (snapshotPending) snapshotPending.then(begin, begin); else begin();
  }

  function renderScanPhases() {
    const progress = state.quoteProgress;
    if (!progress || window.MACDGP_STATIC) return;
    const scan = progress.scan, result = withVerification(progress.lastFinished);
    const start = Date.parse(result?.startedAt), end = Date.parse(result?.finishedAt);
    const elapsedMs = Number.isFinite(Number(result?.elapsedMs)) && Number(result.elapsedMs) > 0 ? Number(result.elapsedMs) :
      Number.isFinite(start) && Number.isFinite(end) && end > start ? end - start : null;
    const running = scan.state === 'running', complete = result?.state === 'completed';
    const total = scan.total || 0, done = scan.state === 'queued' ? 0 : Math.min(total, scan.done || 0);
    const percent = total ? Math.round(100 * done / total) : 0;
    const text = (id, value) => { const node = $(`#${id}`); if (node.textContent !== value) node.textContent = value; };
    $('#scanProgress').style.width = `${percent}%`;
    $('#scanProgressTrack').setAttribute('aria-valuenow', String(percent));
    text('scanCollectValue', state.quoteProgressError ? '进度读取失败' : running ? `${comma(done)} / ${comma(total)} 只 · ${percent}%` :
      scan.state === 'queued' ? '排队中' : scan.state === 'error' ? '扫描异常' : complete ? '本轮取数结束' : '等待行情');
    const batches = Number.isInteger(scan.batchesDone) && scan.batchesTotal > 0 ? ` · ${comma(scan.batchesDone)} / ${comma(scan.batchesTotal)} 批` : '';
    const failures = scan.failedBatches ? ` · 失败 ${comma(scan.failedBatches)} 批` : '';
    text('scanCollectNote', state.quoteProgressError ? '下次读取时自动复查' : running ? `开始 ${timeText(scan.startedAt).slice(11, 19)}${batches}${failures}` :
      result ? `最近结束 ${timeText(result.finishedAt).slice(11, 19)} · ${elapsedMs == null ? '耗时待核' : `${(elapsedMs / 1000).toFixed(1)} 秒`}` : '等待第一轮');
    text('scanVerifyValue', result?.coverageVerified ? `有效 ${comma(result.valid)} / ${comma(result.total)} 只` : complete ? '同轮报价待核' : '等待完成轮次');
    text('scanVerifyNote', result?.coverageVerified ? `${timeText(result.finishedAt).slice(11, 19)} · 缺 ${comma(result.missing)} 只 · 仅回昨收 ${comma(result.referenceOnlyCount)} 只` :
      lastVerified ? `上次已核 ${timeText(lastVerified.finishedAt).slice(11, 19)} · ${comma(lastVerified.valid)} / ${comma(lastVerified.total)} 只` : '异常价和昨收回包单独校验');
    const meta = state.snapshot?.meta || {};
    const tableResult = fallbackProgress({scan: meta.monitor}).lastFinished;
    const aligned = !meta.previewBootstrap && tableResult?.coverageVerified && sameRound(tableResult, result);
    text('scanPublishValue', state.snapshotRetry ? '更新失败 · 保留原表' : aligned ? '同轮结果已上表' : snapshotPending ? '读取新快照' :
      meta.previewBootstrap ? '保留缓存表' : meta.snapshotBuiltAt ? '表格已更新 · 同轮待对齐' : '等待快照');
    text('scanPublishNote', meta.snapshotBuiltAt ? `表格生成 ${timeText(meta.snapshotBuiltAt).slice(11, 19)}` : '报价与闭合日线分别更新');
    $('#scanCollectPhase').dataset.state = state.quoteProgressError || scan.state === 'error' ? 'error' : running ? 'busy' : 'ready';
    $('#scanVerifyPhase').dataset.state = result?.coverageVerified ? 'ready' : 'busy';
    $('#scanPublishPhase').dataset.state = state.snapshotRetry ? 'error' : aligned ? 'ready' : 'busy';
  }

  function acceptQuoteProgress(progress) {
    if (window.MACDGP_STATIC) return;
    if (progress.observedAt && Date.parse(progress.observedAt) < Date.parse(state.quoteProgress?.observedAt)) return;
    rememberVerified(progress.lastVerified);
    rememberVerified(progress.lastFinished);
    rememberVerified(progress.requested);
    rememberGapReview(progress.lastVerified, progress.lastVerified?.quoteGaps);
    state.quoteProgress = progress;
    state.quoteProgressError = false;
    renderQuoteGaps(state.statusReadFailed ? null : state.latestStatus?.scan);
    observeQuoteScan(progress);
    updateRoundSnapshot(progress.lastFinished, progress.scan.state === 'running' || progress.scan.state === 'queued');
    renderScanPhases();
    if (state.latestStatus) {
      const fresh = state.latestStatus.universeCoverage?.boards
        ? Object.values(state.latestStatus.universeCoverage.boards).reduce((sum, board) => sum + Number(board.freshQuotes || 0), 0)
        : state.latestStatus.scan?.cycleSuccess;
      renderRefreshSummary(state.latestStatus, fresh);
      if (state.snapshot) renderQuality(state.latestStatus);
    }
  }

  function renderQuoteScanControls() {
    for (const id of ['refreshNow', 'refreshMonitor']) {
      const button = $(`#${id}`);
      button.hidden = !canScanQuotes;
      button.disabled = !canScanQuotes || quoteScanRequest !== null;
    }
    $('#localQuoteScan').hidden = workbenchMode !== 'preview' || !['127.0.0.1', 'localhost'].includes(window.location.hostname);
  }

  function showQuoteScan(message, tone = 'ready') {
    const result = $('#quoteScanResult');
    if (result.textContent !== message) result.textContent = message;
    result.dataset.state = tone;
    result.hidden = false;
  }

  function finishQuoteScan(message, tone) {
    clearTimeout(quoteScanRequest?.timer);
    quoteScanRequest = null;
    showQuoteScan(message, tone);
    renderQuoteScanControls();
  }

  function renderManualQuoteResult() {
    if (!manualQuoteResult || quoteScanRequest) return;
    const { result, progress, newer } = manualQuoteResult;
    const receipt = withVerification(result);
    const scan = state.snapshot?.meta?.monitor;
    const gaps = sameRound(receipt, scan) ? quoteGapsForScan(scan) : null;
    const reasons = gaps?.verified.length ? ` · 原因已核实 ${comma(gaps.verified.length)} 只` : '';
    const newerVerified = lastVerified && Date.parse(lastVerified.finishedAt) > Date.parse(receipt.finishedAt) ? lastVerified : null;
    const coverage = receipt.coverageVerified ? `有效 ${comma(receipt.valid)} / ${comma(receipt.total)} 只 · 缺 ${comma(receipt.missing)} 只 · 仅回昨收 ${comma(receipt.referenceOnlyCount)} 只${reasons}` : '本轮报价待核';
    const session = progress.sessionActive ? '' : ` · ${progress.session || '非交易时段'}`;
    const later = !receipt.coverageVerified && newerVerified ? `；更新轮 ${timeText(newerVerified.finishedAt).slice(11, 19)} 已核 ${comma(newerVerified.valid)} / ${comma(newerVerified.total)} 只` : '';
    showQuoteScan(`${newer ? '已收到更新轮次' : '扫描完成'} · ${coverage} · 取数 ${(receipt.elapsedMs / 1000).toFixed(1)} 秒 · 本机结束 ${timeText(receipt.finishedAt)}${session}${later}`);
  }

  function observeQuoteScan(progress) {
    const request = quoteScanRequest;
    if (!request?.ack) { renderManualQuoteResult(); return; }
    const { scan } = progress;
    const result = progress.requested || progress.lastFinished;
    const start = Date.parse(result?.startedAt), end = Date.parse(result?.finishedAt);
    const matches = request.scanId ? result?.scanId === request.scanId : end > request.floor && end > request.priorEnd &&
      (request.joined || start >= request.floor) && (!request.startedAt || start >= request.startedAt);
    if (matches) {
      if (result.state === 'error') return finishQuoteScan(`本轮扫描异常 · ${result.error || '行情未返回有效报价'}`, 'error');
      manualQuoteResult = { result, progress, newer: !request.scanId && request.startedAt && start > request.startedAt };
      clearTimeout(request.timer);
      quoteScanRequest = null;
      renderManualQuoteResult();
      renderQuoteScanControls();
      return;
    }
    const activeStart = Date.parse(scan.startedAt);
    if (scan.state === 'running' && (request.scanId ? scan.scanId === request.scanId :
        Number.isFinite(activeStart) && (request.joined || activeStart >= request.floor) && (!request.startedAt || request.startedAt === activeStart))) {
      request.startedAt ||= activeStart;
      request.done = Math.max(request.done || 0, scan.done || 0);
      showQuoteScan(`正在扫描 · ${comma(request.done)} / ${comma(scan.total)} 只`);
    }
  }

  async function pollQuoteProgress() {
    if (window.MACDGP_STATIC || document.hidden || state.stopped || progressPending || progressSupported === false) return;
    progressPending = true;
    try {
      const scanId = quoteScanRequest?.scanId;
      const query = /^[0-9a-f]{32}$/.test(scanId || '') ? `?id=${scanId}` : '';
      const progress = await api(`/api/quote-scan${query}`, { signal: AbortSignal.timeout(8000) });
      if (progress.schemaVersion !== 1 || !progress.scan) throw new Error('进度格式未核');
      progressSupported = true;
      acceptQuoteProgress(progress);
    } catch (error) {
      if (error.status === 404) { progressSupported = false; void pollStatus(true); }
      else { state.quoteProgressError = true; renderScanPhases(); }
    } finally { progressPending = false; }
  }

  async function pollStatus(force = false) {
    if (state.stopped || document.hidden) return;
    updateSnapshotRows();
    if (statusPending || (snapshotPending && (!state.snapshot || state.snapshot.meta.previewBootstrap))) return;
    if (!force && quoteScanRequest && progressSupported !== false) return;
    if (!force && !quoteScanRequest && !window.MACDGP_STATIC && !state.snapshotRetry && state.latestStatus?.sessionActive === false
        && state.latestStatus?.dailyRefresh?.state !== 'running' && Date.now() - statusStartedAt < 9000) return;
    statusStartedAt = Date.now();
    statusPending = true;
    try {
      const status = await api('/api/status', { signal: AbortSignal.timeout(8000) });
      state.statusReadFailed = false;
      setLiveStatus(status);
      if (state.snapshot?.meta.previewBootstrap || state.snapshotRetry) showCachedSnapshot('正在核对最新快照');
      updateSnapshotRows();
      if ($('#stockDialog').open && state.stockByCode.has(state.selectedCode)) {
        const selected = state.stockByCode.get(state.selectedCode);
        renderQuoteStrip(selected);
        if (state.chartData) syncQuoteLine(state.chartData, selected);
      }
      if (state.snapshot) renderQuality(status);
      updateRoundSnapshot(fallbackProgress(status).lastFinished, ['running', 'queued'].includes(status.scan?.state));
      let snapshotChanged = false;
      if (status.dailyRefresh?.updatedAt && status.dailyRefresh.updatedAt !== latestDailyRefreshAt && status.dailyRefresh.state !== 'running') {
        latestDailyRefreshAt = status.dailyRefresh.updatedAt;
        snapshotChanged ||= statusInitialized;
      }
      const model = status.chipModel || {};
      const chipBuildAt = model.build?.finishedAt || model.build?.builtAt;
      if (chipBuildAt && chipBuildAt !== latestChipBuildAt && model.build.state === 'completed') {
        latestChipBuildAt = chipBuildAt;
        snapshotChanged ||= statusInitialized;
      }
      const directoryAt = status.universeDirectory?.coverageCompletedAt;
      if (directoryAt && directoryAt !== latestDirectoryAt) {
        latestDirectoryAt = directoryAt;
        snapshotChanged ||= statusInitialized;
      }
      statusInitialized = true;
      if (state.tab === 'archive' && status.archiveScan?.state === 'completed' &&
          status.archiveScan.summary?.observedAt !== state.archiveResult?.summary?.observedAt && !state.archiveLoading) {
        await loadArchive();
      }
      if (snapshotChanged || !state.snapshot || state.snapshotRetry || state.snapshot.meta.previewBootstrap) {
        loadSnapshot(true).catch(error => showCachedSnapshot(`快照更新失败：${error.message}`));
      }
    } catch (error) {
      state.statusReadFailed = true;
      renderQuoteGaps(null);
      updateSnapshotRows();
      $('#liveStatus').classList.add('error');
      showCachedSnapshot(`行情更新失败：${error.message}`);
      if (state.snapshot) renderQuality(state.latestStatus || state.snapshot.meta);
    } finally { statusPending = false; }
  }

  async function refreshNow() {
    if (!canScanQuotes || quoteScanRequest) return;
    const time = Date.now();
    const priorEnd = Math.max(0, ...[state.quoteProgress?.lastFinished?.finishedAt, state.latestStatus?.scan?.finishedAt,
      state.snapshot?.meta?.monitor?.finishedAt].map(at => Date.parse(at)).filter(Number.isFinite));
    const request = quoteScanRequest = { priorEnd };
    manualQuoteResult = null;
    renderQuoteScanControls();
    showQuoteScan('正在请求全市场扫描…');
    try {
      let result;
      try {
        result = await api('/api/refresh', { method: 'POST', signal: AbortSignal.timeout(10000) });
      } catch (error) {
        if (error.status !== 409) throw error;
        request.joined = true;
        result = error.payload;
      }
      request.ack = true;
      request.scanId = result?.scanId;
      const dispatched = Date.parse(result?.requestedAt);
      request.floor = Math.floor((Number.isFinite(dispatched) ? dispatched : time) / 1000) * 1000;
      request.timer = window.setTimeout(() => finishQuoteScan('暂未收到本轮扫描结果，请查看实时监控。', 'error'), 45000);
      showQuoteScan(request.joined ? '已接入正在运行的扫描…' : '扫描已受理，等待本轮报价…');
      if (state.quoteProgress) observeQuoteScan(state.quoteProgress);
      if (progressSupported === false) void pollStatus(true); else void pollQuoteProgress();
    } catch (error) {
      finishQuoteScan(`扫描请求未确认 · ${error.message}`, 'error');
    }
  }

  async function refreshDaily() {
    const button = $('#refreshDaily');
    button.disabled = true;
    try {
      await api('/api/daily-refresh', { method: 'POST' });
      await pollStatus(true);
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
      await Promise.all([loadSnapshot(true), pollStatus(true)]);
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
      syncLiveScan();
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
    if (!Object.hasOwn(pageTitles, tab)) return;
    state.tab = tab;
    document.body.dataset.activeTab = tab;
    document.querySelectorAll('.nav-tab').forEach(button => button.setAttribute('aria-current', button.dataset.tab === tab ? 'page' : 'false'));
    document.querySelectorAll('.tab-view').forEach(view => { view.hidden = view.id !== `view-${tab}`; });
    $('#pageTitle').textContent = pageTitles[tab][0];
    $('#pageSubtitle').textContent = pageTitles[tab][1];
    syncLiveScan();
    if ((tab === 'monitor' || tab === 'data') && !window.MACDGP_STATIC) void pollQuoteProgress();
    if (tab === 'flow') renderFlow();
    if (tab === 'backtest') renderCourseGates();
    if (tab === 'archive') loadArchive();
    if (tab === 'verification') loadVerification();
    if (tab === 'data') { loadCompute(); if (!window.MACDGP_STATIC) pollBenchmark(); }
  }

  function destroyCharts() {
    clearChanlunDecoration();
    state.chartData = null;
    state.chartError = null;
    $('#chanlunQuality').textContent = '缠论 V3 等待当前周期完整 K 线。';
    $('#chanlunQuality').dataset.state = 'waiting';
    if (state.macdAnnotations) {
      for (const { series, primitive } of state.macdAnnotations.layers) series.detachPrimitive(primitive);
      state.macdAnnotations = null;
    }
    setMacdControls(false);
    $('#macdSignalList').replaceChildren();
    delete $('#macdChart').dataset.period;
    state.chartSeries = null;
    state.quoteLine = null;
    state.resizeObservers.forEach(observer => observer.disconnect());
    state.resizeObservers = [];
    state.charts.forEach(chart => chart.remove());
    state.charts = [];
    for (const id of ['priceChart', 'volumeChart', 'macdChart', 'oscChart']) $(`#${id}`).replaceChildren();
  }

  const shanghaiClock = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const shanghaiDate = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit'
  });
  const shanghaiYear = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric' });

  function shanghaiTick(time, kind) {
    const tick = LightweightCharts.TickMarkType;
    return (kind === tick.Year ? shanghaiYear : kind === tick.Month || kind === tick.DayOfMonth
      ? shanghaiDate : shanghaiClock).format(time * 1000);
  }

  let chartLibrary;
  function loadChartLibrary() {
    if (window.LightweightCharts) return Promise.resolve();
    if (!chartLibrary) chartLibrary = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'assets/lightweight-charts.standalone.production.js';
      script.onload = resolve;
      script.onerror = () => { script.remove(); reject(new Error('K线图组件未加载')); };
      document.head.append(script);
    }).catch(error => { chartLibrary = null; throw error; });
    return chartLibrary;
  }

  function makeChart(id, height, intraday, signalSpace = false) {
    const container = $(`#${id}`);
    const scaleMargins = value => ({ top: signalGutter / value, bottom: signalGutter / value });
    const chart = LightweightCharts.createChart(container, {
      width: Math.max(1, container.clientWidth), height,
      layout: { background: { type: 'solid', color: '#ffffff' }, textColor: '#52666d', fontSize: 11, fontFamily: 'Microsoft YaHei UI, sans-serif', attributionLogo: true },
      grid: { vertLines: { color: '#f0f3f3' }, horzLines: { color: '#edf1f1' } },
      rightPriceScale: { borderColor: '#e4eaea', minimumWidth: 80, ...(signalSpace ? { scaleMargins: scaleMargins(height) } : {}) },
      timeScale: { borderColor: '#e4eaea', timeVisible: intraday, secondsVisible: false, rightOffset: 3, barSpacing: 7,
        ...(intraday ? { tickMarkFormatter: shanghaiTick } : {}) },
      crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
      localization: { locale: 'zh-CN', priceFormatter: value => Number(value).toFixed(2),
        ...(intraday ? { timeFormatter: value => `${shanghaiDate.format(value * 1000)} ${shanghaiClock.format(value * 1000)}` } : {}) }
    });
    const observer = new ResizeObserver(entries => {
      const width = Math.floor(entries[0].contentRect.width), nextHeight = Math.floor(entries[0].contentRect.height);
      if (width > 0 && nextHeight > 0) chart.applyOptions({ width, height: nextHeight,
        ...(signalSpace ? { rightPriceScale: { scaleMargins: scaleMargins(nextHeight) } } : {}) });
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

  function collectMacdAnnotations(data) {
    const { bars } = data;
    const marks = [];
    for (let index = 1; index < bars.length; index++) {
      const previous = bars[index - 1], bar = bars[index];
      if (previous.is_closed !== true || bar.is_closed !== true ||
        !Number.isFinite(previous.macd) || !Number.isFinite(bar.macd)) continue;
      const kind = previous.macd <= 0 && bar.macd > 0 ? 'golden' : previous.macd >= 0 && bar.macd < 0 ? 'dead' : null;
      if (kind) marks.push({ id: `${kind}:${bar.time}`, index, bar, kind });
    }
    for (const event of data.divergence?.events || []) {
      if (!['top', 'bottom'].includes(event.kind) || (!event.difDivergence && !event.histogramDivergence)) continue;
      const { first, second, availableIndex: index } = event;
      const bar = bars[index];
      if (!first || !second || bar?.is_closed !== true || bar.time !== event.availableTime ||
        first.index >= second.index || second.index >= index ||
        ![first, second].every(point => bars[point.index]?.is_closed === true && bars[point.index].time === point.time)) continue;
      const indicatorPair = [first, second].map(point => {
        if (event.difDivergence) return { time: point.time, value: point.dif };
        const peakBar = bars[point.histogramPeakIndex];
        return { time: peakBar?.time, value: point.histogramPeak };
      });
      marks.push({ id: event.id, index, bar, kind: event.kind, event, indicatorPair });
    }
    return marks.sort((a, b) => a.index - b.index);
  }

  function createMacdPrimitive(marks, onPrice) {
    let chart, series, update;
    const renderer = {
      draw(target) {
        if (!chart || !series) return;
        target.useMediaCoordinateSpace(({ context: ctx, mediaSize: { width, height } }) => {
          const xAt = time => time == null ? null : chart.timeScale().timeToCoordinate(time);
          const point = (time, value) => {
            const x = xAt(time), y = Number.isFinite(value) ? series.priceToCoordinate(value) : null;
            return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
          };
          const positions = [];
          const laneInsets = [12, 27, 12, 27, ...macdAttributionInsets];
          const lanes = laneInsets.map(() => []);
          // The bundled chart's attribution occupies x=10–45 and the bottom 10–29 px.
          const overlapsAttribution = (left, right, y) => left < macdAttributionRight && right > 6 && y + 9 > height - 32 && y - 9 < height - 7;
          ctx.save();
          ctx.beginPath(); ctx.rect(0, 0, width, height); ctx.clip();
          for (const mark of marks) {
            if (!state.macdVisible.has(mark.kind)) continue;
            const { color, upper } = macdKinds[mark.kind];
            const inactive = mark.event?.state === 'invalidated';
            const focused = state.macdFocus === mark.id;
            if (mark.event) {
              const pair = onPrice ? [mark.event.first, mark.event.second].map(p => ({ time: p.time, value: p.price })) : mark.indicatorPair;
              const [a, b] = pair.map(p => point(p.time, p.value));
              if (a && b && Math.max(a.x, b.x) >= 0 && Math.min(a.x, b.x) <= width) {
                ctx.strokeStyle = color; ctx.globalAlpha = focused ? 1 : inactive ? .34 : .72;
                ctx.lineWidth = focused ? 2 : 1.25; ctx.setLineDash([4, 3]);
                ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
                for (const p of [a, b]) { ctx.beginPath(); ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2); ctx.stroke(); }
              }
            }
            const anchor = point(mark.bar.time, onPrice ? mark.bar[upper ? 'high' : 'low'] : mark.bar.dif);
            if (!anchor || anchor.x < 0 || anchor.x > width) continue;
            const x = Math.min(width - 7, Math.max(7, anchor.x));
            positions.push({ mark, anchor, x, color, upper, inactive, focused });
          }

          // Keep text in the chart margins and give the latest visible mark of each type priority.
          ctx.font = macdLabelFont;
          ctx.textBaseline = 'middle';
          const lastOfKind = new Map(positions.map(item => [item.mark.kind, item]));
          const textSlots = lanes.map(() => []);
          const priority = item => item.focused ? 2 : lastOfKind.get(item.mark.kind) === item ? 1 : 0;
          positions.sort((a, b) => priority(b) - priority(a) || b.mark.index - a.mark.index);
          const shown = positions.filter(item => {
            const base = item.upper ? 0 : overlapsAttribution(item.x - 8, item.x + 8, height - laneInsets[2]) ? 4 : 2;
            const lane = [base, base + 1].find(id => lanes[id].every(other => Math.abs(other.x - item.x) >= 12));
            if (lane == null) return false;
            const inset = laneInsets[lane];
            Object.assign(item, { lane, y: item.upper ? inset : height - inset });
            lanes[lane].push(item);
            return true;
          });
          for (const item of shown) {
            const { x, lane } = item;
            const text = macdKinds[item.mark.kind].label;
            const size = ctx.measureText(text).width;
            for (const left of [x + 8, x - 8 - size]) {
              const right = left + size;
              if (left < 3 || right > width - 3 || overlapsAttribution(left - 2, right + 2, item.y) ||
                lanes[lane].some(other => other !== item && other.x > left - 7 && other.x < right + 7) ||
                textSlots[lane].some(slot => left < slot.right + 5 && right > slot.left - 5)) continue;
              item.label = { text, left };
              textSlots[lane].push({ left, right });
              break;
            }
          }
          for (const { anchor, x, y, color, label, focused } of shown) {
            if (!label && !focused) continue;
            ctx.globalAlpha = focused ? .85 : .30; ctx.strokeStyle = color; ctx.lineWidth = 1;
            ctx.setLineDash([2, 3]);
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(anchor.x, anchor.y); ctx.stroke();
          }
          ctx.globalAlpha = 1;
          ctx.setLineDash([]);
          for (const { mark, x, y, color, inactive, label, focused } of shown) {
            ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
            if (!mark.event) {
              const symbol = macdKinds[mark.kind].symbol;
              ctx.font = '700 16px "Segoe UI", sans-serif'; ctx.textAlign = 'center';
              ctx.strokeText(symbol, x, y); ctx.fillStyle = color; ctx.fillText(symbol, x, y);
            } else {
              const r = focused ? 5.5 : 4.5;
              ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
              ctx.stroke(); ctx.fillStyle = inactive ? '#fff' : color; ctx.fill();
              ctx.strokeStyle = color; ctx.lineWidth = 1.4; ctx.stroke();
            }
            if (label) {
              ctx.font = macdLabelFont; ctx.textAlign = 'left';
              ctx.lineJoin = 'round'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.strokeText(label.text, label.left, y);
              ctx.fillStyle = color; ctx.fillText(label.text, label.left, y);
            }
          }
          ctx.restore();
        });
      }
    };
    const pane = { zOrder: () => 'top', renderer: () => renderer };
    return {
      attached(params) { chart = params.chart; series = params.series; update = params.requestUpdate; update(); },
      detached() { chart = series = update = null; },
      paneViews: () => [pane],
      refresh() { update?.(); }
    };
  }

  function setMacdControls(ready) {
    for (const control of document.querySelectorAll('[data-macd-filter]')) control.disabled = !ready;
    $('#macdSignalToggle').disabled = !ready;
  }

  function renderMacdRecord() {
    const list = $('#macdSignalList');
    if (list.hidden || !state.macdAnnotations) return;
    const marks = state.macdAnnotations.marks.filter(mark => state.macdVisible.has(mark.kind));
    if (!marks.length) {
      list.innerHTML = `<li class="empty-note">${state.macdVisible.size ? '当前周期没有这些已确认的标记。' : '标记均已隐藏。'}</li>`;
      return;
    }
    list.innerHTML = marks.reverse().map(({ kind, bar, event, id }) => {
      const { label, symbol } = macdKinds[kind];
      const evidence = !event ? (kind === 'golden' ? 'DIF 上穿 DEA' : 'DIF 下穿 DEA') :
        `${event.difDivergence ? event.histogramDivergence ? 'DIF 与柱峰' : 'DIF' : '柱峰'} · 比较 ${timeText(event.first.timeText)} → ${timeText(event.second.timeText)}${event.state === 'invalidated' ? ' · 随后越界' : ''}`;
      return `<li><button type="button" data-macd-event="${escapeHtml(id)}" ${state.macdFocus === id ? 'aria-current="true"' : ''}><b class="macd-${kind}">${symbol} ${label}</b><time>${escapeHtml(timeText(bar.time_text))}</time><small>${escapeHtml(evidence)}</small></button></li>`;
    }).join('');
  }

  function renderMacdAnnotations(data) {
    const marks = collectMacdAnnotations(data);
    const layers = [[state.chartSeries.candles, true], [state.chartSeries.difSeries, false]].map(([series, onPrice]) => {
      const primitive = createMacdPrimitive(marks, onPrice);
      series.attachPrimitive(primitive);
      return { series, primitive };
    });
    state.macdAnnotations = { marks, layers };
    $('#macdChart').dataset.period = data.period;
    setMacdControls(true);
    renderMacdRecord();
  }

  function focusMacdAnnotation(button) {
    const found = state.macdAnnotations?.marks.find(mark => mark.id === button.dataset.macdEvent);
    if (!found) return;
    state.macdFocus = found.id;
    const from = Math.max(-1, Math.min(found.index - 28, (found.event?.first.index ?? found.index) - 5));
    const to = Math.min(state.chartData.bars.length + 2, found.index + 22);
    state.charts[0].timeScale().setVisibleLogicalRange({ from, to });
    $('#macdSignalList [aria-current]')?.removeAttribute('aria-current');
    button.setAttribute('aria-current', 'true');
    state.macdAnnotations.layers.forEach(({ primitive }) => primitive.refresh());
  }

  function clearChanlunDecoration() {
    const decoration = state.chanlunDecoration;
    if (decoration) decoration.series.detachPrimitive(decoration.primitive);
    state.chanlunDecoration = null;
    const container = $('#priceChart');
    for (const key of ['chanlunState', 'chanlunStrokes', 'chanlunSegments', 'chanlunCenters', 'chanlunSignals']) delete container.dataset[key];
  }

  function chanlunSignalConfirmed(signal, payload) {
    return signal.confirmed === true && signal.confirmation_status === 'confirmed'
      && payload.confirmation_provenance?.mode === 'causal_replay' && payload.quality?.snapshot_only !== true;
  }

  function drawChanlunLabels(ctx, { width, height }, labels, occupied) {
    if (!labels.length) return;
    ctx.font = macdLabelFont;
    // Bottom MACD marks next to the attribution use two higher rows.
    const fallbackWidth = macdAttributionRight + 22 + Math.max(...Object.values(macdKinds).map(item => ctx.measureText(item.label).width));
    occupied.push({ left: 0, right: fallbackWidth, top: height - macdAttributionInsets.at(-1) - 12, bottom: height });

    ctx.font = '500 10px "Microsoft YaHei UI", "Segoe UI", sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const accepted = [], fractalXs = new Map();
    const intersects = (a, b) => a.left < b.right + 3 && a.right > b.left - 3 && a.top < b.bottom + 3 && a.bottom > b.top - 3;
    labels.sort((a, b) => b.priority - a.priority || b.anchor.x - a.anchor.x);
    for (const item of labels) {
      const { anchor, above, fractalKind, text } = item;
      if (anchor.x < 0 || anchor.x >= width || anchor.y < 0 || anchor.y >= height) continue;
      const nearby = fractalXs.get(fractalKind) || [];
      if (fractalKind && nearby.some(x => Math.abs(x - anchor.x) < 46)) continue;
      const metrics = ctx.measureText(text);
      const right = Math.max(metrics.width, metrics.actualBoundingBoxRight || 0) + 2;
      const left = Math.max(0, metrics.actualBoundingBoxLeft || 0) + 2;
      const up = Math.max(6, metrics.actualBoundingBoxAscent || 0) + 2;
      const down = Math.max(6, metrics.actualBoundingBoxDescent || 0) + 2;
      const dir = above ? -1 : 1;
      let placement;
      for (const offset of [dir * 11, dir * 25, -dir * 12, dir * 39, -dir * 26]) {
        const y = anchor.y + offset;
        if (y - up < signalGutter + 2 || y + down > height - signalGutter - 2) continue;
        for (const x of [anchor.x + 5, anchor.x - right - 4, anchor.x - right / 2]) {
          const box = { left: x - left, right: x + right, top: y - up, bottom: y + down };
          if (box.left >= 2 && box.right <= width - 2 && !occupied.some(other => intersects(box, other))) {
            placement = { ...item, x, y, box };
            occupied.push(box);
            break;
          }
        }
        if (placement) break;
      }
      if (!placement) continue;
      accepted.push(placement);
      if (fractalKind) { nearby.push(anchor.x); fractalXs.set(fractalKind, nearby); }
    }

    ctx.setLineDash([]); ctx.lineWidth = .8; ctx.globalAlpha = .55;
    for (const { anchor, y, box, color } of accepted) {
      if (Math.abs(y - anchor.y) <= 14) continue;
      ctx.strokeStyle = color;
      ctx.beginPath(); ctx.moveTo(anchor.x, anchor.y);
      ctx.lineTo(Math.max(box.left + 2, Math.min(box.right - 2, anchor.x)), y < anchor.y ? box.bottom - 2 : box.top + 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1; ctx.lineWidth = 2.5; ctx.strokeStyle = '#fff';
    for (const { text, x, y, color } of accepted) {
      ctx.strokeText(text, x, y);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
    }
  }

  function createChanlunPrimitive(data, compact) {
    const payload = data.chanlun;
    const layers = payload.layers;
    const timeKey = value => `${typeof value}:${value}`;
    const times = new Set(data.bars.map(bar => timeKey(bar.time)));
    const finite = value => value != null && value !== '' && Number.isFinite(Number(value));
    const hasTime = value => value != null && times.has(timeKey(value));
    // Only project the engine's original bar times; never create an extra time-axis point.
    const lines = key => (Array.isArray(layers[key]) ? layers[key] : []).filter(item =>
      hasTime(item.start_time) && hasTime(item.end_time) && finite(item.start_price) && finite(item.end_price));
    const strokes = lines('strokes');
    const segments = lines('segments');
    const centers = (Array.isArray(layers.centers) ? layers.centers : []).filter(item =>
      hasTime(item.start_time) && hasTime(item.end_time) && finite(item.zd) && finite(item.zg)
      && Number(item.zd) <= Number(item.zg) && item.certificate?.passed !== false);
    const fractals = (Array.isArray(layers.fractals) ? layers.fractals : []).filter(item => hasTime(item.time) && finite(item.price));
    const signals = (Array.isArray(layers.signals) ? layers.signals : []).filter(item => hasTime(item.time) && finite(item.price));
    let chart = null;
    let series = null;
    const renderer = {
      draw(target) {
        if (!chart || !series) return;
        target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
          const point = (time, price) => {
            const x = chart.timeScale().timeToCoordinate(time);
            const y = series.priceToCoordinate(Number(price));
            return x != null && y != null && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
          };
          const labels = [], markers = [];
          const label = (text, anchor, color, priority, above, fractalKind) => {
            labels.push({ text, anchor, color, priority, above, fractalKind });
          };
          const reserveMarker = (x, y, r) => {
            if (!compact && x >= 0 && x < mediaSize.width) markers.push({ left: x - r, right: x + r, top: y - r, bottom: y + r });
          };
          ctx.save();
          ctx.beginPath(); ctx.rect(0, 0, mediaSize.width, mediaSize.height); ctx.clip();
          for (const item of centers) {
            const a = point(item.start_time, item.zg);
            const b = point(item.end_time, item.zd);
            if (!a || !b) continue;
            const left = Math.min(a.x, b.x), top = Math.min(a.y, b.y);
            const width = Math.max(2, Math.abs(b.x - a.x)), height = Math.max(2, Math.abs(b.y - a.y));
            ctx.fillStyle = 'rgba(181,130,57,.07)'; ctx.fillRect(left, top, width, height);
            ctx.strokeStyle = item.state === 'broken' ? '#a6a096' : '#b58239'; ctx.lineWidth = 1; ctx.setLineDash([]);
            ctx.strokeRect(left, top, width, height);
            if (!compact && width >= 44 && left >= 0 && left < mediaSize.width - 36) {
              const centerState = { formed: '新成', extended: '延伸', leaving: '离开中', broken: '已脱离' }[item.state] || '结构';
              label(`中枢 R${item.rank ?? '?'} · ${centerState}`, { x: left + 3, y: top }, '#946a30', 3, false);
            }
          }
          const drawLines = (items, color, width, name) => {
            for (const item of items) {
              const a = point(item.start_time, item.start_price), b = point(item.end_time, item.end_price);
              if (!a || !b || Math.max(a.x, b.x) < 0 || Math.min(a.x, b.x) > mediaSize.width) continue;
              const formed = item.state === 'confirmed';
              ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(formed ? [] : [4, 3]);
              ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
              if (!compact && name === '线段') label(`${formed ? '' : '形成中'}${name}`, b, color, formed ? 3 : 2, Number(item.end_price) >= Number(item.start_price));
            }
          };
          drawLines(strokes, '#287b99', 1.2, '笔');
          drawLines(segments, '#79579c', 2, '线段');
          ctx.setLineDash([]);
          if (!compact) {
            const visibleFractals = fractals.map(item => ({ item, p: point(item.time, item.price) }))
              .filter(({ p }) => p && p.x >= 0 && p.x <= mediaSize.width);
            for (const { item, p } of visibleFractals) {
              const top = item.kind === 'top';
              ctx.fillStyle = '#6e8187'; ctx.beginPath(); ctx.arc(p.x, p.y, 2, 0, Math.PI * 2); ctx.fill();
              reserveMarker(p.x, p.y, 2);
              label(top ? '顶分型' : '底分型', p, '#596f77', 1, top, item.kind);
            }
          }
          for (const item of signals) {
            const p = point(item.time, item.price); if (!p) continue;
            const confirmed = chanlunSignalConfirmed(item, payload) && hasTime(item.confirmed_time);
            const terminal = ['invalidated', 'withdrawn'].includes(item.confirmation_status);
            const sell = /sell|卖/i.test(`${item.class || ''} ${item.label || ''}`);
            const color = terminal ? '#929a9d' : sell ? '#a66b39' : '#19786b';
            const direction = sell ? 1 : -1;
            const y = p.y + direction * -7;
            const evidence = confirmed ? point(item.confirmed_time, item.price) : null;
            if (Math.max(p.x, evidence?.x ?? p.x) < 0 || Math.min(p.x, evidence?.x ?? p.x) > mediaSize.width) continue;
            const marker = (x, filled) => {
              ctx.strokeStyle = color; ctx.fillStyle = filled ? color : '#ffffff'; ctx.lineWidth = 1.2; ctx.setLineDash([]);
              ctx.beginPath(); ctx.moveTo(x, y + direction * 4); ctx.lineTo(x - 3.5, y - direction * 3); ctx.lineTo(x + 3.5, y - direction * 3); ctx.closePath(); ctx.fill(); ctx.stroke();
              reserveMarker(x, y, 5);
            };
            marker(p.x, false);
            if (evidence) {
              // Confirmation belongs to its evidence bar, never the earlier structural anchor.
              ctx.strokeStyle = color; ctx.lineWidth = .7; ctx.setLineDash([2, 3]);
              ctx.beginPath(); ctx.moveTo(p.x, y); ctx.lineTo(evidence.x, y); ctx.stroke();
              marker(evidence.x, true);
            }
            if (terminal) { ctx.beginPath(); ctx.moveTo(p.x - 4, y - 4); ctx.lineTo(p.x + 4, y + 4); ctx.stroke(); }
            if (!compact) {
              const status = confirmed ? '逐根规则确认' : item.confirmation_status === 'invalidated' ? '失效' : item.confirmation_status === 'withdrawn' ? '撤回' : '候选';
              label(`${item.label || item.class || '结构信号'} · ${status}`, { x: evidence?.x ?? p.x, y }, color, confirmed ? 5 : 4, sell);
            }
          }
          drawChanlunLabels(ctx, mediaSize, labels, markers);
          ctx.restore();
        });
      }
    };
    const view = { zOrder: () => 'top', renderer: () => renderer };
    return {
      counts: { strokes: strokes.length, segments: segments.length, centers: centers.length, signals: signals.length },
      attached(params) { chart = params.chart; series = params.series; params.requestUpdate(); },
      detached() { chart = null; series = null; },
      paneViews: () => [view]
    };
  }

  function renderChanlunLayers(data) {
    clearChanlunDecoration();
    const note = $('#chanlunQuality');
    const container = $('#priceChart');
    const payload = data?.chanlun;
    const quality = payload?.quality || {};
    const supported = payload?.schema === 'macdgp.chanlun.v3' && payload.layers;
    const mode = payload?.confirmation_provenance?.mode || quality.confirmation_mode;
    note.dataset.confirmationMode = mode || 'unavailable';
    $('#chanlunCompact').disabled = !state.chanlunEnabled;
    if (!supported || quality.state !== 'ready') {
      const empty = quality.state === 'no_closed_bars';
      note.dataset.state = container.dataset.chanlunState = empty ? 'no_closed_bars' : 'unavailable';
      note.textContent = empty ? '缠论 V3：当前周期没有完整 K 线，暂不生成结构。' : '缠论 V3：当前响应未提供可用图层。';
      note.title = payload?.schema || '';
      return;
    }
    const layer = createChanlunPrimitive(data, state.chanlunCompact);
    let layerState = state.chanlunEnabled ? 'ready' : 'off';
    if (state.chanlunEnabled && state.chartSeries?.candles) {
      try {
        state.chartSeries.candles.attachPrimitive(layer);
        state.chanlunDecoration = { series: state.chartSeries.candles, primitive: layer };
      } catch (error) {
        layerState = 'unavailable';
        note.title = `图层未显示：${error.message}`;
      }
    }
    container.dataset.chanlunState = note.dataset.state = layerState;
    for (const [key, value] of Object.entries(layer.counts)) container.dataset[`chanlun${key[0].toUpperCase()}${key.slice(1)}`] = String(value);
    const signals = Array.isArray(payload.layers.signals) ? payload.layers.signals : [];
    const confirmed = signals.filter(signal => chanlunSignalConfirmed(signal, payload)).length;
    const confirmation = mode === 'causal_replay' && quality.snapshot_only !== true
      ? `历史逐根回放 · 逐根规则确认 ${confirmed}（非当前订阅确认）` : '几何快照 · 信号仅候选';
    note.textContent = `缠论 V3${layerState === 'off' ? ' · 图层已隐藏' : layerState === 'unavailable' ? ' · 绘图不可用' : ''}：笔 ${layer.counts.strokes} / 线段 ${layer.counts.segments} / 中枢 ${layer.counts.centers} / 信号 ${layer.counts.signals}。完整 K 线 ${quality.closed_count ?? '--'} / ${quality.input_count ?? '--'}，排除形成中 ${quality.forming_excluded ?? '--'}；结构截至 ${timeText(payload.as_of)}。${confirmation}；实线为结构已成，虚线为形成中。空心标结构锚点，实心标逐根证据时刻并以虚细线连接；纵坐标为结构锚价，非确认 K 成交价。来源 ${payload.source || '--'} · ${payload.adjustment || '--'} · ${payload.engine || '--'}。各周期独立计算，中枢 R 为结构阶数；未证明严格原文等价，仅供研究，不作为交易建议。`;
    if (layerState !== 'unavailable') note.title = `配置 ${payload.profile || '--'}；定义 ${payload.definition_mode || '--'}；输入 SHA-256 ${payload.input_sha256 || '--'}；近似损失 ${(payload.approximation_loss || []).map(item => typeof item === 'string' ? item : JSON.stringify(item)).join('；') || '未列出'}`;
  }

  function buildCharts(data) {
    destroyCharts();
    if (!window.LightweightCharts) throw new Error('K线图组件未加载');
    const bars = data.bars || [];
    if (!bars.length) throw new Error('接口没有返回 K 线');
    const intraday = state.period !== 'day';
    const price = makeChart('priceChart', $('#priceChart').clientHeight || 320, intraday, true);
    const candles = price.addSeries(LightweightCharts.CandlestickSeries, {
      upColor: '#c73e46', downColor: '#267a58', borderUpColor: '#c73e46', borderDownColor: '#267a58',
      wickUpColor: '#c73e46', wickDownColor: '#267a58', priceLineVisible: true, lastValueVisible: true
    });
    candles.setData(bars.map(row => ({ time: row.time, open: row.open, high: row.high, low: row.low, close: row.close })));
    addLine(price, bars, 'ma5', '#276eaa');
    addLine(price, bars, 'ma10', '#c18a23');
    addLine(price, bars, 'ma20', '#8768aa');
    addLine(price, bars, 'ma60', '#148478');
    addLine(price, bars, 'ma120', '#6c7a80');
    addLine(price, bars, 'boll_upper', '#a9b1b3');
    addLine(price, bars, 'boll_mid', '#c7cdce');
    addLine(price, bars, 'boll_lower', '#a9b1b3');

    const volume = makeChart('volumeChart', $('#volumeChart').clientHeight || 105, intraday);
    const vol = volume.addSeries(LightweightCharts.HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false });
    vol.setData(bars.map(row => ({ time: row.time, value: row.volume, color: row.close >= row.open ? '#d68183' : '#73a98b' })));
    addLine(volume, bars, 'volume_ma5', '#2b769e');
    addLine(volume, bars, 'volume_ma20', '#c18a23');

    const macd = makeChart('macdChart', $('#macdChart').clientHeight || 172, intraday, true);
    const hist = macd.addSeries(LightweightCharts.HistogramSeries, { priceLineVisible: false, lastValueVisible: false });
    hist.setData(bars.map(row => ({ time: row.time, value: row.macd, color: row.macd >= 0 ? '#d68183' : '#73a98b' })));
    const difSeries = addLine(macd, bars, 'dif', '#276eaa', 2);
    addLine(macd, bars, 'dea', '#c18a23', 2);

    const osc = makeChart('oscChart', $('#oscChart').clientHeight || 105, intraday);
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
    const visibleBars = Math.min(intraday ? 180 : 140, Math.max(45, Math.floor($('#priceChart').clientWidth / 5)));
    const from = Math.max(0, to - visibleBars);
    price.timeScale().setVisibleLogicalRange({ from, to: to + 2 });
    state.chartSeries = { price, macd, candles, difSeries };
    state.chartData = data;
    renderChanlunLayers(data);
    renderMacdAnnotations(data);
  }

  function currentBar(data) {
    return data.bars?.findLast(row => row.is_closed === true) || null;
  }

  function quoteEvidencePending() {
    const scan = state.latestStatus?.scan || state.snapshot?.meta.monitor || {};
    return !window.MACDGP_STATIC && (state.statusReadFailed || state.snapshotRetry || scan.quoteVerificationPending === true
      || state.snapshot?.meta.previewBootstrap === true || scan.state === 'error');
  }

  function currentQuoteCodes() {
    const {meta, stocks} = state.snapshot;
    const admitted = new Set();
    const isStatic = window.MACDGP_STATIC;
    const scan = state.latestStatus?.scan || meta.monitor || {};
    if (quoteEvidencePending()) return admitted;
    const floor = Date.parse(scan.lastSuccessfulStartedAt || scan.startedAt);
    const limit = state.latestStatus?.universeCoverage?.quoteMaxAgeSeconds ?? meta.universeCoverage?.quoteMaxAgeSeconds ?? 30;
    const now = Date.now();
    for (const row of stocks) {
      const quote = row.quote;
      if (row.quoteFresh !== true || !quote || row.directoryActive === false) continue;
      if (!isStatic) {
        const received = Date.parse(quote.receivedAt);
        const age = (now - received) / 1000;
        if (!(age >= 0 && age <= limit) || received < floor) continue;
        if (quote.upstreamFreshness !== undefined || String(quote.source || '').includes('via market-api')) {
          const upstreamAge = (now - Date.parse(quote.upstreamReceivedAt)) / 1000;
          if (quote.upstreamFreshness !== 'fresh' || !(upstreamAge >= -5 && upstreamAge <= 30)
              || !Number.isFinite(quote.cacheAgeMs) || quote.cacheAgeMs < 0 || quote.cacheAgeMs / 1000 + age > 30) continue;
        }
      }
      admitted.add(row.code);
    }
    return admitted;
  }

  function quoteIsCurrent(row) {
    return Boolean(row && state.currentQuoteCodes.has(row.code));
  }

  function sessionActive() {
    return !window.MACDGP_STATIC && (state.latestStatus?.sessionActive ?? state.snapshot?.meta?.sessionActive) === true;
  }

  function quoteBasisLabel(row) {
    if (!row?.quote) return '日线收盘';
    if (window.MACDGP_STATIC) return '导出快照报价（未复权）';
    if (!quoteIsCurrent(row)) return '缓存报价（未复权）';
    return sessionActive() ? '本轮报价（未复权）' : '盘外最近报价（未复权）';
  }

  function syncQuoteLine(data, row) {
    const candles = state.chartSeries?.candles;
    if (!candles) return;
    const quote = row?.quote;
    const valid = data.period !== 'day' && data.quality?.source === 'tdx' && !data.quality?.cacheStatus &&
      quoteIsCurrent(row) && sessionActive() && timeText(quote?.receivedAt).slice(0, 10) ===
      timeText(data.quality.latestBar).slice(0, 10) && Number.isFinite(quote?.price) && quote.price > 0;
    const price = valid ? quote.price : null;
    if (state.quoteLine?.price === price) return;
    if (state.quoteLine) candles.removePriceLine(state.quoteLine.line);
    state.quoteLine = price == null ? null : { price, line: candles.createPriceLine({
      price, color: '#b3541d', lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dashed,
      axisLabelVisible: true, title: '未复权报价'
    }) };
  }

  function renderIndicatorGrid(data) {
    const bar = currentBar(data);
    if (!bar) { $('#indicatorGrid').replaceChildren(); return; }
    const selected = state.stockByCode.get(state.selectedCode);
    const quote = selected?.quote;
    const fresh = quoteIsCurrent(selected);
    const volumeRatio = bar.volume != null && bar.volume_ma20 > 0 ? bar.volume / bar.volume_ma20 : null;
    const items = [
      ['指标截至（北京时间）', timeText(bar.time_text || bar.trade_date)], ['最近完整K线收盘', fmt(bar.close, 3)],
      ['MA5', fmt(bar.ma5)], ['MA10', fmt(bar.ma10)], ['MA20', fmt(bar.ma20)], ['MA60', fmt(bar.ma60)],
      ['MA120', fmt(bar.ma120)], ['BOLL上轨', fmt(bar.boll_upper)], ['BOLL中轨', fmt(bar.boll_mid)], ['BOLL下轨', fmt(bar.boll_lower)],
      ['DIF', fmt(bar.dif, 3)], ['DEA', fmt(bar.dea, 3)], ['MACD柱', fmt(bar.macd, 3)], ['RSI6', fmt(bar.rsi6, 1)],
      ['RSI14', fmt(bar.rsi14, 1)], ['KDJ K', fmt(bar.kdj_k, 1)], ['KDJ D', fmt(bar.kdj_d, 1)], ['KDJ J', fmt(bar.kdj_j, 1)],
      ['ATR14', fmt(bar.atr14)], ['VOL-MA5', fmt(bar.volume_ma5, 0)], ['本根量 / 20根均量（含本根）', fmt(volumeRatio, 2)],
      [quote ? quoteBasisLabel(selected) : '未复权报价', quote ? fmt(quote.price, 3) : '未取到'],
      ['报价接收时间', timeText(quote?.receivedAt)],
      [sessionActive() ? '涨跌幅' : '最近报价涨跌幅', fresh ? pctPoints(quote?.changePct) : quote ? '旧报价' : '--'],
      [quote && !fresh ? '缓存五档挂单差' : '五档挂单差', quote?.bidAskImbalance == null ? '--' : pct(quote.bidAskImbalance)]
    ];
    const model = selected?.chipEstimate;
    items.push([model?.available && !chipQuoteVerified(selected) ? '历史成本估算 · 报价待核' : '成本获利 · 独立估算', model?.available ? chipPercent(model.profitPercent) : chipStatusText(model)],
      ['成本模型日K', model ? `${comma(model.usedBars)} / 250日` : '--'], ['成本模型历史截至', model?.historyAsOf || '--'],
      ['成本模型原始价基日', model?.priceBasisDate || '--'], ['模型55–90%筛选', selected && chipEligible(selected) ? '范围内 · 估算非WINNER' : '未入选']);
    $('#indicatorGrid').innerHTML = items.map(([label, value]) => `<div class="indicator-cell"><span>${label}</span><b>${escapeHtml(value)}</b></div>`).join('');
    renderChipDetail(selected);
  }

  function renderQuoteStrip(row) {
    const quote = row.quote;
    const fresh = Boolean(quote && quoteIsCurrent(row));
    const items = [
      [quoteBasisLabel(row), fmt(quote ? quote.price : row.close, 3)],
      ['涨跌幅', fresh ? pctPoints(quote.changePct) : row.quoteReferenceOnly ? '仅回昨收' : quote ? '旧报价' : '--'],
      ['最高 / 最低', quote ? `${fmt(quote.high, 3)} / ${fmt(quote.low, 3)}` : '--'],
      ['成交量', Number.isFinite(quote?.volumeShares) ? `${fmt(quote.volumeShares / 10000, 2)} 万股` : '--'],
      ['成交额', Number.isFinite(quote?.amountYuan) ? `${fmt(quote.amountYuan / 100000000)} 亿元` : '--'],
      ['五档挂单差', quote?.bidAskImbalance == null ? '--' : pct(quote.bidAskImbalance)]
    ];
    $('#quoteStrip').innerHTML = items.map(([label, value]) => `<div class="quote-stat"><span>${label}</span><b>${escapeHtml(value)}</b></div>`).join('');
  }

  function renderStockDepth(row) {
    const imbalance = row.quote?.bidAskImbalance;
    const when = window.MACDGP_STATIC ? '导出时' : !quoteIsCurrent(row) ? '缓存' : sessionActive() ? '本轮' : '盘外最近';
    $('#flowDetail').textContent = imbalance == null
      ? '该报价没有完整五档数据。盘口不能用于确认主力或散户账户身份。'
      : `${when}五档挂单量差代理 ${pct(imbalance)}（报价接收 ${timeText(row.quote.receivedAt)}）。挂单簿快照不能证明成交方向或账户身份。`;
  }

  function formatCourseState(row) {
    return `筛选日线：${review.macd(row, courseAsOf()).label}。完整课程结果未确认。`;
  }

  function renderCourseEvidence(row, load) {
    if (!row) return;
    $('#courseDetail').textContent = formatCourseState(row);
    review.renderStock($('#courseVerificationFields'), row, courseAsOf(), state.chartData, state.courseDayChart, load, state.courseDayChartLoad);
  }

  function intradayValue(...values) {
    return values.find(value => value !== null && value !== undefined);
  }

  function intradayMetric(label, value, note = '') {
    return `<div class="intraday-metric"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b>${note ? `<small>${escapeHtml(note)}</small>` : ''}</div>`;
  }

  const courseEvents = { death_cross: '闭合死叉', golden_cross: '闭合金叉', negative_contraction: '负柱连续缩短',
    vwap_reclaimed: '收盘站回均价', vwap_lost: '收盘跌破均价', top_divergence: 'MACD 顶背离',
    bottom_divergence: 'MACD 底背离', higher_high_less_volume: '更高价格峰对应较少成交' };
  const courseEventTime = at => timeText(at).slice(11, 16);
  const courseSmall = value => Number.isFinite(value) && value !== 0 && Math.abs(value) < .00005 ? value.toExponential(2) : fmt(value, 4);
  function courseEventLabel(key, quality) {
    if (!Object.hasOwn(courseEvents, key)) return '';
    return courseEvents[key] + (key.startsWith('vwap_') && quality === 'typical_price_proxy' ? '（估算）' : '');
  }

  function renderCourseSequence(sequence) {
    const key = sequence ? JSON.stringify(sequence) : '';
    if (key === state.courseEventKey) return;
    state.courseEventKey = key;
    const watch = sequence?.deathWatch;
    const stages = watch ? [
      watch.priorGoldenAt && watch.previousDeathAt ? `${courseEventTime(watch.previousDeathAt)} 前一次死叉` : '',
      watch.priorGoldenAt ? `${courseEventTime(watch.priorGoldenAt)} 其后金叉` : '',
      `${courseEventTime(watch.at)} ${watch.priorGoldenAt ? '再度死叉' : '死叉后观察'}`,
      watch.contractionAt ? `${courseEventTime(watch.contractionAt)} 首次连续缩柱` : '',
      watch.goldenAt ? `${courseEventTime(watch.goldenAt)} 后续金叉` : '',
      watch.averageEvent ? `最近均价变化 ${courseEventTime(watch.averageEvent.at)} ${courseEventLabel(watch.averageEvent.kind)}` : ''
    ].filter(Boolean) : [];
    $('#courseDeathWatch').textContent = stages.length ? `${stages.join(' · ')}。新候选继续观察；已有持仓另核背景与风险。` : '';
    const entries = Array.isArray(sequence?.timeline) ? sequence.timeline : [];
    $('#courseEventLog').hidden = !entries.length;
    $('#courseEventTotal').textContent = `当日闭合事件 · ${sequence?.eventBars || 0} 根${sequence?.eventBars > entries.length ? `（最近 ${entries.length} 根）` : ''}`;
    $('#courseEventRows').innerHTML = [...entries].reverse().map(entry => {
      const name = entry.events.map(event => courseEventLabel(event, entry.vwapQuality)).filter(Boolean).join(' · ');
      return `<li><time datetime="${escapeHtml(entry.at)}">${escapeHtml(courseEventTime(entry.at))}</time><b>${escapeHtml(name)}</b><span>收 ${escapeHtml(fmt(entry.close, 3))} · 柱 ${escapeHtml(courseSmall(entry.hist))} · ${escapeHtml(comma(entry.volumeShares))} 股</span></li>`;
    }).join('');
  }

  function resetCourseObservation(message, mode = 'loading') {
    $('#courseObservation').dataset.mode = mode;
    $('#courseObservationTime').textContent = message;
    $('#courseObservationEvents').textContent = '';
    $('#courseObservationFields').innerHTML = '';
    $('#courseObservationPivots').textContent = '';
    renderCourseSequence(null);
  }

  function cancelCourseObservation() {
    state.courseObservationController?.abort();
    state.courseObservationController = null;
    state.courseObservationCheckedAt = 0;
    state.courseObservationSnapshot = false;
  }

  function renderCourseObservation(data) {
    const mode = data.mode;
    const row = data.observation;
    const minute = data.period === '5m' ? '5 分钟' : '1 分钟';
    const asOf = data.lastClosedAt ? ` · ${minute}闭合 ${timeText(data.lastClosedAt)}` : '';
    const received = data.sourceQuality?.receivedAt ? ` · 行情接收 ${timeText(data.sourceQuality.receivedAt)}` : '';
    const reason = data.sourceQuality?.middayClock?.status === 'unresolved' ? '分钟午间时间戳待核' : ({ minute_gap: '当日分钟缺口', warmup_insufficient: 'MACD 预热不足', zero_current_volume: '本根零成交',
      invalid_bars: '行情格式或重复记录异常', missing_closed_bars: '缺少闭合分钟' })[data.reason] || '无可用证据';
    if (!row?.eligible) {
      resetCourseObservation(`观察待核：${reason}${asOf}${received}`, 'unavailable');
      return;
    }
    const freshness = ({ live: '盘中闭合观察', snapshot: '盘外历史快照', stale: '更新待到 · 上一根闭合回看' })[mode] || '观察待核';
    $('#courseObservation').dataset.mode = mode;
    const compute = macdComputeText(data.sourceQuality?.compute);
    $('#courseObservationTime').textContent = [freshness + asOf + received, compute].filter(Boolean).join(' · ');
    const events = (Array.isArray(row.events) ? row.events : []).map(key => courseEventLabel(key, row.vwapQuality)).filter(Boolean);
    const eventText = events.length ? `${mode === 'live' ? '本根观察' : '该根历史观察'}：${events.join(' · ')}` : '该根无新增观察信号';
    if ($('#courseObservationEvents').textContent !== eventText) $('#courseObservationEvents').textContent = eventText;
    const small = courseSmall;
    const hist = row.hist;
    const negative = hist < 0 && row.histChange != null
      ? row.histChange > 0 ? `负柱缩短 · ${row.negativeContractionSteps || 1} 次` : row.histChange < 0 ? '负柱增长' : '负柱持平' : '';
    const lastCross = row.lastCross ? `${courseEvents[row.lastCross.kind] || '交叉'} ${timeText(row.lastCross.at).slice(11, 16)}` : '当日无可核交叉';
    const average = Number.isFinite(row.vwap) ? `${row.close > row.vwap ? '线上' : row.close < row.vwap ? '线下' : '与均价相同'} · 收 ${fmt(row.close, 3)} / 均 ${fmt(row.vwap, 3)}${row.vwapQuality === 'typical_price_proxy' ? '（估算）' : ''}`
      : row.vwapQuality === 'amount_volume_mismatch' ? '量额不符 · 均价待核' : '均价待核';
    const volume = `${comma(row.volumeShares)} 股${row.volumeRatio20 == null ? '' : ` · 前20根均量的 ${fmt(row.volumeRatio20)} 倍`}`;
    const move = row.change > 0 ? '本根收高' : row.change < 0 ? '本根收低' : row.change === 0 ? '本根持平' : '本根成交量';
    const fields = [[mode === 'live' ? '今日最近交叉' : '该交易日最近交叉', lastCross], ['MACD 柱', `${small(hist)}${negative ? ` · ${negative}` : ''}`],
      ['价格与日内均价', average], [move, volume]];
    $('#courseObservationFields').innerHTML = fields.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('');
    const timeOf = at => timeText(at).slice(11, 16);
    const pivot = (name, item, shares = false) => item ? `${name} ${timeOf(item.confirmedAt)} 确认（${timeOf(item.previousAt)}→${timeOf(item.pivotAt)}，价 ${fmt(item.previousPrice, 3)}→${fmt(item.price, 3)}；${shares ? `量 ${comma(item.previousVolume)}→${comma(item.volume)} 股` : `柱 ${small(item.previousHist)}→${small(item.hist)}`}）` : '';
    $('#courseObservationPivots').textContent = [pivot('当日最近顶背离', row.lastTopDivergence), pivot('当日最近底背离', row.lastBottomDivergence),
      pivot('当日最近高点量弱', row.lastHigherHighLessVolume, true)].filter(Boolean).join('；');
    renderCourseSequence(data.sequence);
  }

  async function loadCourseObservation(force = false) {
    if (window.MACDGP_STATIC || !state.selectedCode || !$('#stockDialog').open || document.hidden || state.stopped || state.courseObservationController) return;
    if (!force && state.courseObservationSnapshot && !sessionActive() && Date.now() - state.courseObservationCheckedAt < 60000) return;
    const code = state.selectedCode, period = $('#intradayPeriod').value;
    const controller = new AbortController();
    state.courseObservationController = controller;
    const current = () => state.courseObservationController === controller && !controller.signal.aborted && !state.stopped
      && !document.hidden && $('#stockDialog').open && code === state.selectedCode && period === $('#intradayPeriod').value;
    try {
      const data = await api(`/api/stock/${code}/intraday-observation?period=${encodeURIComponent(period)}`, { signal: controller.signal });
      if (!current()) return;
      if (data.code !== code || data.period !== period) throw new Error('股票或周期不匹配');
      renderCourseObservation(data);
      state.courseObservationCheckedAt = Date.now();
      state.courseObservationSnapshot = data.mode === 'snapshot';
    } catch (error) {
      if (current() && error.name !== 'AbortError') resetCourseObservation('分钟观察暂不可用，等待行情恢复。', 'unavailable');
    } finally {
      if (state.courseObservationController === controller) state.courseObservationController = null;
    }
  }

  async function renderCourseObservationReview() {
    if (!$('#stockDialog').open || !$('#courseObservationReview').open) return;
    const status = $('#courseObservationHistory');
    status.textContent = '读取固定样本复盘…';
    const period = $('#intradayPeriod').value;
    try {
      state.courseObservationHistory ??= apiFile('assets/research/course-observation-review.json');
      const data = await state.courseObservationHistory;
      if (period !== $('#intradayPeriod').value || !$('#stockDialog').open || !$('#courseObservationReview').open) return;
      const sample = data.minute[period];
      const direction = Object.entries(sample.testDeath).map(([h, row]) => `${h} 分钟下跌 ${comma(row.down)}/${comma(row.observed)}`);
      status.textContent = `固定样本 ${comma(sample.stocks)} 股 · ${data.start} 至 ${data.end} · 死叉 ${comma(sample.deathCross)} 次。历史测试段：${direction.join('，')}。日线另回放 ${comma(data.daily.stocks)} 股，死叉 ${comma(data.daily.deathCross)} 次。比例是后续价格方向，不是实盘胜率。`;
    } catch {
      state.courseObservationHistory = null;
      if (period === $('#intradayPeriod').value) status.textContent = '本机暂无可用的观察复盘摘要。';
    }
  }

  function resetIntraday(message = '正在读取完整分钟 K 线与背景周期…', staticMode = false) {
    state.intradayResult = null;
    $('#trendSetup').hidden = true;
    $('#trendSetup').open = false;
    $('#intradayPanel').dataset.state = staticMode ? 'blocked' : 'waiting';
    $('#intradayState').textContent = staticMode ? '历史快照 · 不运行实时分析' : '等待分析';
    $('#intradayUpdated').textContent = message;
    $('#intradayMetrics').innerHTML = [
      ['DIF', '--'], ['DEA', '--'], ['MACD 柱', '--'],
      ['量 / 前20根均量', '--'], ['日内均价', '--'], ['最后完整分钟', '--']
    ].map(([label, value]) => intradayMetric(label, value)).join('');
    $('#intradayGates').innerHTML = '';
    $('#intradayTrigger').textContent = staticMode ? '电脑端连接有效分钟行情后，可复算当前股票的触发、确认与失效条件。' : '等待确认触发条件与失效边界。';
    $('#intradayQuality').textContent = '未收盘分钟不用于规则确认。日、周、月背景各自按已完成周期计算。';
    $('#intradaySources').textContent = '';
    $('#intradaySourceRows').innerHTML = '';
  }

  function cancelIntraday() {
    state.intradayRequest += 1;
    state.intradayController?.abort();
    state.intradayController = null;
    state.intradayPending = false;
    $('#refreshIntraday').disabled = Boolean(window.MACDGP_STATIC);
  }

  function macdComputeText(receipt) {
    if (receipt?.macdBackend === 'cuda' && receipt.kernelLaunches > 0) return 'MACD：CUDA 实算';
    if (receipt?.macdBackend === 'cpu_fallback') return 'MACD：CPU 回退';
    return '';
  }

  function renderIntraday(data) {
    const minute = data.evidence?.minute || {};
    const features = data.features || {};
    const quality = data.dataQuality || {};
    const trigger = data.trigger || {};
    const rawState = String(data.state || 'waiting').toLowerCase();
    const confirmedStates = new Set(['confirmed', 'trigger_confirmed', 'resonance_confirmed', 'signal_confirmed']);
    const invalidatedStates = new Set(['invalidated', 'invalid', 'expired']);
    const signalState = confirmedStates.has(rawState) ? 'confirmed' : invalidatedStates.has(rawState) ? 'invalidated'
      : /blocked|unavailable|error|stale/.test(rawState) ? 'blocked' : 'waiting';
    const snapshot = quality.mode === 'dated_snapshot';
    const liveEligible = quality.liveEligible === true;
    const panelState = snapshot ? 'snapshot' : !liveEligible && signalState === 'confirmed' ? 'waiting' : signalState;
    const stateLabels = { confirmed: '规则条件已确认', trigger_confirmed: '分时触发已确认', resonance_confirmed: '共振条件已确认',
      candidate: '候选 · 等待确认', setup: '候选 · 等待确认', waiting: '等待条件', wait: '等待条件',
      blocked: '数据受阻', unavailable: '数据不足', invalidated: '信号已失效', invalid: '信号已失效', expired: '信号已过期' };
    $('#intradayPanel').dataset.state = panelState;
    const signalLabel = data.stateLabel || stateLabels[rawState] || '观察 · 核对条件';
    $('#intradayState').textContent = snapshot ? `盘外历史快照 · ${signalLabel}`
      : quality.liveEligible === false ? `非实时 · ${signalLabel}`
      : !liveEligible ? `时效待核 · ${signalLabel}` : signalLabel;
    const lastClosed = intradayValue(minute.lastClosedAt, minute.latestClosedBar, minute.time, minute.asOf, features.last_closed_at);
    const asOf = timeText(data.asOf);
    const profile = $('#intradayProfile').selectedOptions[0]?.textContent || '';
    const source = data.sourceQuality || {};
    const reused = source.responseCached === true ? ' · 短缓存，保留原分析时间'
      : source.minute?.inputReused ? ' · 复用同一分钟内取得的行情' : '';
    $('#intradayUpdated').textContent = `${data.period === '5m' ? '5 分钟' : '1 分钟'}触发 · ${profile}背景 · 分析时点 ${asOf}${snapshot ? ' · 仅回看已取得行情' : !liveEligible ? ' · 本轮时效不满足实时条件' : ''}${reused}`;
    const dif = intradayValue(minute.dif, features.dif, features.minute_dif);
    const dea = intradayValue(minute.dea, features.dea, features.minute_dea);
    const hist = intradayValue(minute.hist, minute.histogram, features.hist, features.minute_hist);
    const volumeRatio = intradayValue(minute.volumeRatio20, minute.volume_ratio20, features.volumeRatio20, features.volume_ratio20, features.volume_ratio_20);
    const closedVolume = source.minute?.latestClosedBar === lastClosed ? source.minute?.latestClosedVolumeShares : null;
    const vwap = intradayValue(minute.vwap?.value, minute.vwap, features.vwap);
    const vwapKind = intradayValue(minute.vwapQuality, minute.vwap?.quality, quality.vwapQuality, features.vwap_quality);
    const vwapNote = ({ exact: '成交额 / 成交量', amount_volume: '成交额 / 成交量', amount_over_volume: '成交额 / 成交量',
      proxy: '典型价格加权代理', typical_price_proxy: '典型价格加权代理', unavailable: '缺少可核对成交量',
      missing_session_prefix: '缺少日内起始分钟', zero_volume: '日内成交量为零', amount_volume_mismatch: '成交额与量价口径不符' })[vwapKind]
      || (typeof vwapKind === 'string' ? vwapKind : '口径见数据说明');
    $('#intradayMetrics').innerHTML = [
      intradayMetric('DIF', fmt(dif, 4)), intradayMetric('DEA', fmt(dea, 4)),
      intradayMetric('MACD 柱', fmt(hist, 4), '2 × (DIF − DEA)'),
      intradayMetric('量 / 前20根均量', volumeRatio == null ? '--' : `${fmt(volumeRatio)} 倍`,
        Number.isFinite(closedVolume) ? `本根 ${comma(closedVolume)} 股 · 均量不含本根` : '已收盘分钟 · 均量不含本根'),
      intradayMetric('日内均价', fmt(vwap, 3), vwapNote),
      intradayMetric('最后完整分钟', lastClosed ? timeText(lastClosed) : '--', '以供应商 K 线时间为准')
    ].join('');
    const gates = Array.isArray(data.gates) ? data.gates : [];
    $('#intradayGates').innerHTML = gates.map(gate => {
      const result = gate.passed === true ? 'pass' : gate.passed === false ? 'fail' : 'unknown';
      const verdict = result === 'pass' ? '满足' : result === 'fail' ? '未满足' : '待核';
      const resultLabel = gate.required === false ? `${verdict} · 参考` : verdict;
      const reason = gate.key === 'sector' && gate.passed == null ? source.sector?.reason || gate.reason : gate.reason;
      return `<div class="intraday-gate" data-result="${result}"><div><b>${escapeHtml(gate.label || gate.key || '确认条件')}</b><span>${resultLabel}</span></div><p>${escapeHtml(reason || '本轮没有可用证据')}</p></div>`;
    }).join('');
    const confirmedAt = intradayValue(trigger.confirmedAt, trigger.confirmed_at);
    const invalidBelow = intradayValue(trigger.invalidBelow, trigger.invalid_below);
    const triggerParts = [];
    if (trigger.label || trigger.kind) triggerParts.push(`触发：${trigger.label || ({ golden_cross: '收盘金叉', macd_golden_cross: '收盘金叉' })[trigger.kind] || trigger.kind}`);
    if (confirmedAt) triggerParts.push(`${snapshot || !liveEligible ? '历史规则确认于' : '规则确认于'} ${timeText(confirmedAt)}`);
    if (invalidBelow != null) triggerParts.push(`失效边界：后续完整分钟最低价低于 ${fmt(invalidBelow, 3)}`);
    if (trigger.reason) triggerParts.push(String(trigger.reason));
    $('#intradayTrigger').textContent = triggerParts.join('；') || '当前没有已确认触发；请逐项核对背景、量价与板块证据。';
    const setup = data.period === '5m' ? data.trendSetup : null;
    $('#trendSetup').hidden = !setup;
    if (setup) {
      const labels = {snapshot:'盘外回看',pending:'待核',waiting:'条件未齐',watch:'形态观察',withdrawn:'已撤下',candidate:'研究条件齐备'};
      const names = {data:'连续六根',day:'日线',confirmation:'30 分钟',risk:'原风险门控',vwap:'成交均价',macd:'MACD 柱',pullback:'缩量回踩',reclaim:'放量收回',distance:'距低点限制'};
      $('#trendSetupState').textContent = ` · ${labels[setup.state] || '待核'}`;
      $('#trendSetupReason').textContent = `${setup.reason || '证据待核'}。历史回放未建立优势，成交可行性待核。`;
      $('#trendSetupPrices').textContent = setup.close == null ? '当前窗口边界待核' : `收盘 ${fmt(setup.close)} 元 · 收回门槛 ${fmt(setup.reclaimAbove)} 元 · 回踩低点 ${fmt(setup.support)} 元 · 距低点 ${fmt(setup.riskPct)}% · 回踩量 ${fmt(setup.pullVolumeRatio)} 倍 · 收回量 ${fmt(setup.reclaimVolumeRatio)} 倍`;
      const board = setup.boardAtClose;
      $('#trendSetupBoard').textContent = board ? `${board.name} · 闭合前 ${board.rounds ?? 0} 轮 · 同行相对强度 ${Number.isFinite(board.stockVsPeersPctPoints) ? fmt(board.stockVsPeersPctPoints) + ' 个百分点' : '待核'} · 本轮 ${setup.boardNow ? timeText(setup.boardNow.finishedAt) : '待核'}` : '闭合时点暂无可用行业持续性证据';
      $('#trendSetupGates').textContent = Object.entries(setup.tests || {}).map(([key,value]) => `${names[key] || key}：${value === true ? '过' : value === false ? '未过' : '待核'}`).join(' · ');
    }
    const qualityNotes = [quality.reason, quality.note, quality.timestampQuality, quality.vwapQuality,
      data.sourceQuality?.note, data.sourceQuality?.timestampQuality].filter(value => typeof value === 'string' && value);
    if (Array.isArray(quality.warnings)) qualityNotes.push(...quality.warnings.filter(value => typeof value === 'string'));
    $('#intradayQuality').textContent = qualityNotes.join('；') || '使用已收盘分钟与已完成背景周期。缺失或过期证据保持待核；分钟和日线价格分别计算，不拼接复权价。';
    const confirmation = data.evidence?.confirmation || {};
    const sector = data.evidence?.sector || {};
    const series = (input, usedAt) => [input?.source && `${input.source.toUpperCase()}${input.status === 'degraded' ? ' 备用数据' : ''}`,
      usedAt && `本轮用至 ${timeText(usedAt)}`, input?.receivedAt && `接收 ${timeText(input.receivedAt)}`,
      input?.inputReused && '短期复用'].filter(Boolean).join(' · ');
    const sourceRows = [
      ['触发 K 线', lastClosed ? `${series(source.minute, lastClosed)}${Number.isFinite(closedVolume) ? ` · 本根 ${comma(closedVolume)} 股` : ''}` : '未取得可用闭合 K 线'],
      ['确认 K 线', confirmation.asOf ? `${series(source.confirmation, confirmation.asOf)} · 同一行情桥另取周期 · 共同收盘 ${comma(confirmation.sharedCloseCount)} 根／冲突 ${comma(confirmation.sharedCloseMismatchCount)} 根` : '未取得可用确认 K 线'],
      ['日／周／月背景', [['日', data.evidence?.day], ['周', data.evidence?.week], ['月', data.evidence?.month]].map(([label, row]) =>
        `${label} ${row?.asOf ? timeText(row.asOf).slice(0, 10) : '缺失'}${row?.asOf && !row.available ? '（预热不足）' : ''}`).join(' · ') + (source.daily?.inputReused ? ' · 日线短期复用' : '')],
      ['板块证据', sector.available === true ? [`${source.sector?.sectorName || sector.sectorCode} · ${sector.source}`,
        `报价收齐 ${timeText(sector.asOf)}`, sector.availableAt && `计算完成 ${timeText(sector.availableAt)}`,
        `同行 ${comma(sector.coveredCount)}/${comma(sector.memberCount)} 只 · 上涨 ${pct(sector.breadth * 100)} · 等权 ${pct(sector.returnPct)}`].filter(Boolean).join(' · ')
        : source.sector?.status === 'invalid' ? '板块快照格式无效' : source.sector?.reason || sector.reason || '缺少带成分及可用时点的板块快照']
    ];
    const compute = macdComputeText(source.compute);
    if (compute) sourceRows.push(['计算后端', `${compute} · 量价和规则判断由 CPU 完成`]);
    if (source.minute?.middayClock?.status === 'unresolved') sourceRows.push(['午间时间戳', '待原生 5 分钟 K 线交叉核对']);
    else if (source.minute?.middayClock?.corrections?.length) sourceRows.push(['午间时间戳', '异常 13:00 标签已与原生 5 分钟量价对账，归回 11:30']);
    $('#intradaySourceRows').innerHTML = sourceRows.map(([label, item]) => `<li><b>${escapeHtml(label)}</b>${escapeHtml(item)}</li>`).join('');
    const sources = [];
    if (source.minute?.receivedAt) sources.push(`分钟本机接收 ${timeText(source.minute.receivedAt)}`);
    if (data.modelVersion) sources.push(`规则版本 ${data.modelVersion}`);
    if (data.inputHash) sources.push(`输入校验 ${String(data.inputHash).slice(0, 16)}`);
    if (Array.isArray(data.sourceErrors) && data.sourceErrors.length) {
      const errors = data.sourceErrors.map(error => typeof error === 'string' ? error : [error.component || error.source || error.period, error.error || error.reason].filter(Boolean).join('：')).filter(Boolean);
      if (errors.length) sources.push(`来源受阻：${errors.join('；')}`);
    }
    $('#intradaySources').textContent = sources.join(' · ');
  }

  function cancelIntradayLearning() {
    state.intradayLearningRequest += 1;
    state.intradayLearningController?.abort();
    state.intradayLearningController = null;
  }

  function renderLearningCases() {
    const data = state.intradayLearningData;
    const horizon = $('#intradayCaseHorizon').value;
    const triggerOnly = $('#intradayCaseRule').value === 'trigger';
    const selected = triggerOnly ? data?.trigger?.[horizon] : data?.horizons?.[horizon]?.rule;
    $('#intradayLearningTable').innerHTML = data?.status === 'available' ? ['5', '15', '30'].map(span => {
      const {rule, sector} = data.horizons[span];
      const tally = triggerOnly ? data.trigger[span] : rule;
      const sectorCount = !sector.evaluable ? '板块共振待核' : sector.triggered
        ? `板块共振后上涨 ${comma(sector.upAfterTrigger)}/${comma(sector.triggered)}` : '可判样本无板块共振';
      const counts = `测试可判 ${comma(tally.evaluable)}/${comma(tally.observedLabels)}${triggerOnly ? '' : ` · ${sectorCount}`}`;
      return intradayMetric(`未来 ${span} 分钟 · 触发后上涨`, tally.triggered ? `${comma(tally.upAfterTrigger)} / ${comma(tally.triggered)}` : tally.evaluable ? '无触发' : '证据不足', counts);
    }).join('') : '';
    const labels = { true_positive: '触发后上涨', false_positive: '触发后未上涨', false_negative: '未触发但上涨' };
    const gateLabels = { macd:'MACD', volume:'成交量', vwap:'日内均价', confirmation:'分钟确认', risk:'失效检查', day:'日线', week:'周线', month:'月线' };
    const examples = selected?.examples || [];
    const formatTime = value => value ? timeText(value).slice(11, 16) : '--';
    const byKind = new Map(examples.map(row => [row.kind, row]));
    $('#intradayLearningCases').innerHTML = !selected ? '' : Object.entries(labels).map(([key, label]) => {
      const row = byKind.get(key);
      if (!row) return `<li><b>${label}</b>${selected.evaluable ? '本测试段无此类样本' : '证据不足，无法归类'}</li>`;
      const failed = (row.failedGates || []).map(gate => gateLabels[gate] || gate).join('、');
      return `<li><b>${label}</b>${escapeHtml(row.code)} · ${escapeHtml(timeText(row.asOf).slice(0, 16))} · ${escapeHtml(pct(row.returnFraction))}（${escapeHtml(formatTime(row.nextOpenBar))} 闭合 K 线的开盘价 → ${escapeHtml(formatTime(row.labelEnd))} 收盘价）${failed ? ` · 未过：${escapeHtml(failed)}` : ''}</li>`;
    }).join('');
    const model = data?.models?.[horizon];
    const assessment = !model ? '' : model.validationAccepted ? '验证段通过预设门槛；尚无独立前瞻验证' : '没有候选模型通过预设验证门槛';
    $('#intradayLearningModel').textContent = model ? `${horizon} 分钟 · ${assessment} · 验证 Brier：常数基线 ${fmt(model.validationPriorBrier, 4)}，其余最佳 ${fmt(model.validationBestNonPriorBrier, 4)}。` : '';
  }

  function renderIntradayLearning(data, message) {
    state.intradayLearningData = data;
    const ready = data?.status === 'available';
    const status = $('#intradayLearningStatus');
    $('#intradayCaseTools').hidden = !ready;
    status.textContent = ready ? `${data.period === '1m' ? '1' : '5'} 分钟 · ${$('#intradayProfile').selectedOptions[0]?.textContent || ''} · 固定样本 ${comma(data.stocks)} 股、${comma(data.observations)} 个时点。回放 ${data.dateRange.join(' 至 ')}；测试在 ${data.validationThrough} 之后。案例取同类中最早出现的时点，显示价格变化。` : message || '暂无可用的历史学习批次。';
    renderLearningCases();
  }

  async function loadIntradayLearning() {
    cancelIntradayLearning();
    if (!$('#stockDialog').open || !$('#intradayLearning').open) return;
    const period = $('#intradayPeriod').value, profile = $('#intradayProfile').value;
    const key = `${period}/${profile}`;
    const cached = state.intradayLearningCache.get(key);
    if (cached && Date.now() - cached.at < 120000) return renderIntradayLearning(cached.data);
    const request = state.intradayLearningRequest;
    const controller = new AbortController();
    state.intradayLearningController = controller;
    const isCurrent = () => request === state.intradayLearningRequest && $('#intradayLearning').open && $('#stockDialog').open;
    renderIntradayLearning(null, '正在读取历史测试与案例…');
    try {
      const options = {signal: controller.signal};
      let data;
      if (window.MACDGP_STATIC) {
        const doc = await apiFile('assets/research/intraday-learning-reference.json', options);
        const selected = doc.periods?.[period];
        if (selected?.profiles?.[profile]) data = {...selected, status:'available', horizons:selected.profiles[profile]};
      } else {
        data = await api(`/api/intraday/learning?period=${encodeURIComponent(period)}&profile=${encodeURIComponent(profile)}`, options);
      }
      if (!isCurrent()) return;
      renderIntradayLearning(data);
      if (data?.status === 'available') state.intradayLearningCache.set(key, {at:Date.now(), data});
    } catch (error) {
      if (isCurrent() && error.name !== 'AbortError') renderIntradayLearning(null, '暂时无法读取历史学习参考。');
    } finally {
      if (isCurrent()) state.intradayLearningController = null;
    }
  }

  async function loadIntraday(showLoading = false) {
    if (!state.selectedCode || !$('#stockDialog').open || state.stopped || state.intradayPending) return;
    if (window.MACDGP_STATIC) {
      resetIntraday('静态页面不包含实时分钟流；请使用电脑端学习与复核。', true);
      return;
    }
    const code = state.selectedCode;
    const period = $('#intradayPeriod').value;
    const profile = $('#intradayProfile').value;
    const request = ++state.intradayRequest;
    const controller = new AbortController();
    state.intradayController = controller;
    state.intradayPending = true;
    $('#refreshIntraday').disabled = true;
    if (showLoading || !state.intradayResult) resetIntraday();
    const isCurrent = () => !state.stopped && request === state.intradayRequest && code === state.selectedCode && period === $('#intradayPeriod').value
      && profile === $('#intradayProfile').value && $('#stockDialog').open;
    try {
      const data = await api(`/api/stock/${code}/intraday-signal?period=${encodeURIComponent(period)}&profile=${encodeURIComponent(profile)}`, { signal: controller.signal });
      if (!isCurrent()) return;
      if (data?.code !== code || data.period !== period || data.profile !== profile) throw new Error('股票、周期或背景不匹配');
      state.intradayResult = data;
      renderIntraday(data);
    } catch (error) {
      if (!isCurrent() || error.name === 'AbortError') return;
      resetIntraday(`本轮分析未取得有效数据：${error.message}`);
      $('#intradayPanel').dataset.state = 'blocked';
      $('#intradayState').textContent = '分析受阻';
      $('#intradayTrigger').textContent = '本轮条件未核对，等待有效行情后再分析。';
    } finally {
      if (request === state.intradayRequest) {
        state.intradayPending = false;
        state.intradayController = null;
        $('#refreshIntraday').disabled = false;
      }
    }
  }

  async function openStock(code, intradayPeriod) {
    const row = state.stockByCode.get(code);
    if (!row) return;
    state.selectedCode = code;
    if (intradayPeriod) $('#intradayPeriod').value = intradayPeriod;
    state.period = 'day';
    state.macdFocus = null;
    state.courseDayChart = null;
    state.courseDayChartLoad = null;
    $('#courseVerificationPanel').open = false;
    $('#dialogTitle').textContent = `${row.name}  ${row.code}`;
    $('#dialogMeta').textContent = `${boardNames[row.board] || row.board} · 筛选用日线 ${row.date || '--'} · ${stateBadgeText(row)}`;
    $('#courseDetail').textContent = formatCourseState(row);
    $('#courseCaseLink').href = `assets/research/course-case-replay.html?code=${encodeURIComponent(row.code)}`;
    renderStockDepth(row);
    $('#chartStatus').textContent = '正在读取日线行情…';
    $('#chartProvenance').textContent = '行情来源与指标口径将在数据返回后显示。';
    renderQuoteStrip(row);
    renderChipDetail(row);
    $('#indicatorGrid').innerHTML = '';
    destroyCharts();
    if (!$('#stockDialog').open) $('#stockDialog').showModal();
    cancelIntraday();
    cancelCourseObservation();
    resetCourseObservation(window.MACDGP_STATIC ? '静态历史页 · 无分钟行情' : '等待读取闭合分时行情');
    resetIntraday();
    document.querySelectorAll('.period-button').forEach(button => button.classList.toggle('active', button.dataset.period === 'day'));
    loadCourseObservation(true);
    const chart = loadChart('day');
    loadIntraday(true);
    if ($('#intradayLearning').open) loadIntradayLearning();
    if ($('#courseObservationReview').open) renderCourseObservationReview();
    await chart;
  }

  function stateBadgeText(row) {
    if (allMarketObservation(row)) return review.stage(row, courseAsOf()).label;
    return ({ READY: '观察', STALE: '筛选数据偏旧', CACHED_HISTORY: '日线更新失败，保留缓存',
      FETCH_ERROR: '历史数据读取失败', WARMUP_INSUFFICIENT: '历史预热不足' })[row.dataStatus] || '待核对';
  }

  async function loadChart(period, showLoading = true) {
    if (!state.selectedCode) return;
    if (state.period !== period) state.macdFocus = null;
    state.period = period;
    const request = ++state.chartRequest;
    const code = state.selectedCode;
    state.chartController?.abort();
    const controller = new AbortController();
    state.chartController = controller;
    const previousRange = state.plottedCode === code && state.plottedPeriod === period
      ? state.charts[0]?.timeScale().getVisibleLogicalRange() : null;
    if (state.plottedCode !== code || state.plottedPeriod !== period) {
      if (state.charts.length) destroyCharts();
      $('#indicatorGrid').replaceChildren();
      $('#barFreshnessNote').textContent = '等待当前周期完整K线。';
    }
    state.chartPending = true;
    renderCourseEvidence(state.stockByCode.get(code), 'loading');
    if (showLoading) {
      $('#chartStatus').textContent = '正在读取行情与复算指标…';
      $('#chartProvenance').textContent = '';
    }
    try {
      const [data] = await Promise.all([
        api(`/api/stock/${code}/chart?period=${encodeURIComponent(period)}&view=dashboard`, { signal: controller.signal }),
        loadChartLibrary()
      ]);
      if (request !== state.chartRequest || code !== state.selectedCode || period !== state.period || !$('#stockDialog').open) return;
      if (data?.code !== code || data.period !== period || !data.quality || !data.bars?.length) throw new Error('股票、周期或K线内容不匹配');
      if (!state.charts.length || !data.plotRevision || data.plotRevision !== state.chartData?.plotRevision) {
        buildCharts(data);
        if (previousRange) state.charts[0].timeScale().setVisibleLogicalRange(previousRange);
      } else state.chartData = data;
      state.plottedCode = code;
      state.plottedPeriod = period;
      state.chartError = null;
      if (period === 'day') { state.courseDayChart = data; state.courseDayChartLoad = null; }
      renderChartEvidence(data);
    } catch (error) {
      if (request !== state.chartRequest || code !== state.selectedCode || period !== state.period || error.name === 'AbortError') return;
      controller.abort();
      state.chartError = error.message || '未取得有效K线';
      if (period === 'day') state.courseDayChartLoad = 'error';
      if (state.chartData) renderChartEvidence(state.chartData);
      else {
        for (const id of ['priceChart', 'volumeChart', 'macdChart', 'oscChart']) $(`#${id}`).innerHTML = `<div class="chart-error">${escapeHtml(state.chartError)}<br>当前周期行情未取得。</div>`;
        $('#chartStatus').textContent = '行情读取失败';
        $('#chartProvenance').textContent = `更新失败：${state.chartError}。接口未返回有效K线。`;
        renderCourseEvidence(state.stockByCode.get(code), 'error');
      }
    } finally {
      if (request === state.chartRequest) { state.chartPending = false; state.chartController = null; }
    }
  }

  function renderChartEvidence(data) {
    const quality = data.quality;
    const row = state.stockByCode.get(data.code);
    syncQuoteLine(data, state.chartError ? null : row);
    renderIndicatorGrid(data);
    renderCourseEvidence(row, state.chartError ? 'error' : undefined);
    const quoteTime = timeText(row?.quote?.receivedAt);
    const barStatus = state.chartError ? '更新失败 · 保留原图'
      : quality.cacheStatus === 'daily-history' ? '行情暂不可用 · 本地日线存档'
      : quality.cacheStatus === 'previous-chart' ? '行情暂不可用 · 上次取得的K线'
      : quality.forming ? '含形成中K线' : '末根K线已闭合';
    const cached = !state.chartError && quality.responseCached ? ' · 短缓存' : '';
    $('#chartStatus').textContent = `${quality.count} 根 · ${barStatus}${cached} · 最后完整 ${timeText(quality.latestClosedBar)}`;
    const chartBasis = data.period === 'day' ? '日K为THS前复权，未复权报价另列。' : '分钟K为TDX未复权。';
    $('#barFreshnessNote').textContent = `${quality.latestClosedBar ? `指标截至 ${timeText(quality.latestClosedBar)}（北京时间）。` : '没有完整K线；不展示收盘指标。'}${chartBasis}`;
    const origin = quality.cacheStatus === 'daily-history' ? '本地日线存档（THS）'
      : `${quality.endpoint} (${quality.source}) · ${state.chartError || quality.cacheStatus === 'previous-chart' ? '上次接收' : 'K线接收'} ${timeText(quality.receivedAt)}`;
    const failure = state.chartError ? `更新失败：${state.chartError}。` : '';
    $('#chartProvenance').textContent = [`${failure}K线来源 ${origin} · ${quality.adjustment} · 报价接收 ${quoteTime}（非成交时间） · 价格 CNY／成交量 股`, macdComputeText(quality.compute)].filter(Boolean).join(' · ');
  }

  function exportCsv() {
    if (state.tab === 'verification') return exportVerification();
    if (state.tab === 'archive') return downloadArchivePage();
    if (!state.snapshot) return;
    if (state.tab === 'flow') {
      const csv = [['代码', '名称', '报价状态', '挂单量差', '接口买/卖档', '成交量(股)', '成交额(元)', '量/20日均量', '接口接收(非成交)', '行情来源'],
        ...filteredFlow().rows.map(item => [item.row.code, item.row.name, ...flowValues(item)])];
      const field = value => {
        const text = String(value ?? '');
        return `"${(/^[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text).replaceAll('"', '""')}"`;
      };
      return downloadText(csv.map(row => row.map(field).join(',')).join('\r\n'), '课程策略资金迹象.csv');
    }
    const headings = ['代码', '名称', '板块', '日线日期', '价格', '接口涨跌幅', 'DIF', 'DEA', 'MACD柱', '距金叉交易日', '0/60参考标签', 'WINNER状态', '课程阶段',
      '当前目录可见', '成本模型状态', '估算成本获利(%)', '模型55–90%入选', '模型历史日K数量', '模型完整250日', '模型历史偏旧', '模型历史截至', '模型历史应截至', '原始价基日期',
      '原始参考价', '前复权参考价', '原始/前复权因子', '模型报价接收时间(非成交时间)', '独立估算', '供应商WINNER已核验', '盘中累计量入模', '价格口径', '报价接收时间(非成交时间)', '收盘估算状态', '收盘获利估算(%)', '收盘估算数据日', '收盘估算口径'];
    const yesNo = value => value == null ? '' : value ? '是' : '否';
    const rows = state.rows.map(row => { const model = row.chipEstimate, cost = review.snapshotCost(row, courseAsOf()); return [row.code, row.name, boardNames[row.board] || row.board, row.date,
      row.quote?.price ?? row.close, !quoteIsCurrent(row) || row.quote?.changePct == null ? '' : `${row.quote.changePct.toFixed(2)}%`, row.dif, row.dea, row.hist,
      row.crossAge, row.originalBoardScope ? '是' : '否', row.winnerField,
      allMarketObservation(row) ? 'MACD_HIT_CHIP_AND_CHART_REVIEW_PENDING' : row.courseState,
      row.directoryActive === false ? '本次目录缺失' : row.directoryActive === true ? '是' : '未核对', model?.status || 'not_built', model?.profitPercent, yesNo(chipEligible(row)), model?.usedBars,
      yesNo(model?.fullWindow), yesNo(model?.historyStale), model?.historyAsOf, model?.expectedHistoryAsOf, model?.priceBasisDate,
      model?.referencePriceRaw, model?.referencePriceQfq, model?.adjustmentFactor, model?.quoteReceivedAt, yesNo(model?.isEstimate), yesNo(model?.vendorWinnerVerified), yesNo(model?.intradayVolumeIncluded), quoteBasisLabel(row), row.quote?.receivedAt,
      review.costText(cost), cost.value, cost.day, cost.origin || cost.detail]; });
    const csv = [headings, ...rows].map(row => row.map(value => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n');
    downloadText(csv, '课程策略全市场筛选.csv');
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
    $('#live-sector-members').addEventListener('click', event => { const button = event.target.closest('[data-rotation-code]'); if (button) openStock(button.dataset.rotationCode, '5m'); });
    $('#prevPage').addEventListener('click', () => { state.page = Math.max(1, state.page - 1); renderTable(); });
    $('#nextPage').addEventListener('click', () => { state.page += 1; renderTable(); });
    $('#prevSignalPage').addEventListener('click', () => { state.signalPage = Math.max(1, state.signalPage - 1); renderSignalTable(); });
    $('#nextSignalPage').addEventListener('click', () => { state.signalPage += 1; renderSignalTable(); });
    $('#signalRows').addEventListener('click', event => { const button = event.target.closest('[data-code]'); if (button) openStock(button.dataset.code); });
    $('#liveScanPeriod').addEventListener('change', () => renderLiveScan());
    $('#live-signal-panel').addEventListener('click', event => {
      const button = event.target.closest('[data-live-code]');
      if (button) void openStock(button.dataset.liveCode, button.dataset.livePeriod);
    });
    $('#openGateCandidates').addEventListener('click', () => {
      switchTab('scan');
      state.query = ''; state.board = 'ALL'; $('#search').value = ''; $('#board').value = 'ALL';
      $('[data-filter="pending"]').click(); $('#search').focus({preventScroll:true});
    });
    for (const id of ['flowSearch', 'flowEvidence', 'flowState']) {
      $(`#${id}`).addEventListener(id === 'flowSearch' ? 'input' : 'change', () => { state.flowPage = 1; renderFlow(); });
    }
    $('#flowRows').addEventListener('click', event => { const button = event.target.closest('[data-code]'); if (button) openStock(button.dataset.code); });
    $('#prevFlowPage').addEventListener('click', () => { state.flowPage = Math.max(1, state.flowPage - 1); renderFlow(); });
    $('#nextFlowPage').addEventListener('click', () => { state.flowPage++; renderFlow(); });
    document.addEventListener('course-market-context', event => { state.marketContext = event.detail; renderCourseGates(); });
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
    $('#stockDialog').addEventListener('close', () => {
      state.chartRequest += 1; state.chartController?.abort(); state.chartController = null;
      state.chartPending = false; cancelIntraday(); cancelCourseObservation(); destroyCharts();
      cancelIntradayLearning();
    });
    $('#refreshChart').addEventListener('click', () => loadChart(state.period, true));
    $('#refreshIntraday').addEventListener('click', () => { loadCourseObservation(true); loadIntraday(true); });
    for (const id of ['intradayPeriod', 'intradayProfile']) {
      $(`#${id}`).addEventListener('change', () => {
        if (id === 'intradayPeriod') {
          cancelCourseObservation(); resetCourseObservation('等待读取闭合分时行情');
          loadCourseObservation(true); renderCourseObservationReview();
        }
        cancelIntraday(); loadIntraday(true); loadIntradayLearning();
      });
    }
    $('#courseObservationReview').addEventListener('toggle', renderCourseObservationReview);
    $('#intradayLearning').addEventListener('toggle', loadIntradayLearning);
    $('#intradayCaseHorizon').addEventListener('change', renderLearningCases);
    $('#intradayCaseRule').addEventListener('change', renderLearningCases);
    for (const control of document.querySelectorAll('[data-macd-filter]')) {
      control.addEventListener('change', () => {
        if (control.checked) state.macdVisible.add(control.dataset.macdFilter);
        else state.macdVisible.delete(control.dataset.macdFilter);
        state.macdAnnotations?.layers.forEach(({ primitive }) => primitive.refresh());
        renderMacdRecord();
      });
    }
    $('#macdSignalToggle').addEventListener('click', event => {
      const list = $('#macdSignalList');
      list.hidden = !list.hidden;
      event.currentTarget.setAttribute('aria-expanded', String(!list.hidden));
      renderMacdRecord();
    });
    $('#macdSignalList').addEventListener('click', event => {
      const button = event.target.closest('[data-macd-event]');
      if (button) focusMacdAnnotation(button);
    });
    $('#chanlunLayers').addEventListener('change', event => {
      state.chanlunEnabled = event.target.checked;
      $('#chanlunCompact').disabled = !state.chanlunEnabled;
      if (state.chartData) renderChanlunLayers(state.chartData);
    });
    $('#chanlunCompact').addEventListener('change', event => {
      state.chanlunCompact = event.target.checked;
      if (state.chartData) renderChanlunLayers(state.chartData);
    });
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
    document.addEventListener('visibilitychange', () => {
      syncLiveScan();
      if (document.hidden) cancelCourseObservation();
      else { pollStatus(true); if (state.tab === 'monitor' || quoteScanRequest) pollQuoteProgress(); pollExtensions(); loadCourseObservation(true); }
    });
    document.querySelectorAll('.period-button').forEach(button => button.addEventListener('click', () => {
      document.querySelectorAll('.period-button').forEach(item => item.classList.toggle('active', item === button));
      loadChart(button.dataset.period, true);
    }));
  }

  async function init() {
    wireEvents();
    syncLiveScan();
    renderQuoteScanControls();
    if (!canEditWorkbench) {
      for (const id of ['stopMonitor', 'refreshDaily', 'refreshArchive', 'saveStorageDirectory', 'replayVerification', 'saveCompute', 'benchmarkCompute']) {
        $(`#${id}`).hidden = true;
      }
      for (const id of ['storageDirectory', 'computeBackend', 'computeWorkers']) $(`#${id}`).disabled = true;
    }
    if (!window.MACDGP_STATIC) {
      window.setInterval(pollStatus, 3000);
      window.setInterval(() => { if (state.tab === 'monitor' || state.tab === 'data' || quoteScanRequest) void pollQuoteProgress(); }, 1100);
    }
    await loadSnapshot();
    const initialTab = new URLSearchParams(window.location.search).get('tab');
    if (initialTab) switchTab(initialTab);
    if (initialTab === 'monitor' && window.location.hash === '#live-signal-panel' && !window.MACDGP_STATIC) {
      requestAnimationFrame(() => window.scrollTo(0, $('#live-signal-panel').getBoundingClientRect().top + window.scrollY));
    }
    if (!window.MACDGP_STATIC && state.snapshot.meta.previewBootstrap) {
      loadSnapshot(true).catch(error => {
        $('#liveStatus').classList.add('error');
        showCachedSnapshot(`快照更新失败：${error.message}`);
      });
    }
    loadResearchFollowup();
    loadGpuResearch();
    if (window.MACDGP_STATIC) {
      await pollStatus();
      $('#liveStatus').textContent = '在线历史快照 · 非实时';
      $('#pageSubtitle').textContent = `历史研究快照，截至 ${state.snapshot.meta.asOf}；实时行情请使用电脑端。`;
      for (const id of ['refreshNow', 'refreshMonitor', 'refreshDaily', 'saveStorageDirectory', 'stopMonitor', 'refreshChart','refreshArchive','replayVerification','enableNotifications','saveCompute','benchmarkCompute']) {
        $(`#${id}`).disabled = true;
        $(`#${id}`).title = '在线历史快照；电脑端提供此操作';
      }
      $('#storageDirectory').disabled = true;
      for (const id of ['intradayPeriod', 'intradayProfile', 'refreshIntraday']) {
        $(`#${id}`).disabled = true;
        $(`#${id}`).title = '静态快照不运行实时分时分析；请使用电脑端';
      }
      resetIntraday('静态页面不包含实时分钟流；请使用电脑端学习与复核。', true);
      $('#computeBackend').disabled = true; $('#computeWorkers').disabled = true;
      $('#notificationStatus').textContent = '静态模式只展示导出时提醒；系统通知和已读操作请使用电脑端。';
    } else { window.setInterval(pollExtensions, 3000); window.setInterval(loadResearchFollowup, 30000); window.setInterval(loadGpuResearch, 3000); }
    window.setInterval(() => {
      if (!window.MACDGP_STATIC && !document.hidden && !state.stopped && $('#stockDialog').open && !state.chartPending) loadChart(state.period, false);
    }, 60000);
    window.setInterval(() => {
      if (!window.MACDGP_STATIC && !document.hidden && !state.stopped && $('#stockDialog').open && !state.intradayPending) loadIntraday();
    }, 10000);
    if (!window.MACDGP_STATIC) window.setInterval(loadCourseObservation, 5000);
  }

  init().catch(error => {
    $('#liveStatus').classList.add('error');
    $('#liveStatus').innerHTML = `<span class="status-dot"></span>页面初始化失败：${escapeHtml(error.message)}`;
    $('#stockRows').innerHTML = `<tr><td colspan="11" class="loading-cell">${escapeHtml(error.message)}</td></tr>`;
  });
})();
