(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const number = (value, digits = 2) => value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString('zh-CN', {maximumFractionDigits:digits, minimumFractionDigits:digits});
  const count = value => number(value, 0);
  const pct = value => value == null ? '—' : `${number(value)}%`;
  const yes = value => value ? '是' : '否';
  const ruleNames = {macd:'仅 MACD', winner:'MACD + 获利估算', retained:'主规则 + 旧峰保持', new_lower:'主规则 + 低价新峰增长'};
  const variants = ['macd','winner','retained','new_lower'];
  const eventNames = {closed:'已闭合',waiting_horizon:'未满持有期',waiting_next_session:'等待下一交易日',entry_suspended:'入场日无可用交易',entry_no_bar:'入场日无可用交易',entry_raw_missing:'缺少入场原价',entry_price_missing:'入场价格缺失',entry_open_risk_rejected:'入场开盘价风险门受阻',entry_gap_risk:'入场开盘价风险门受阻',entry_limit_risk:'入场开盘价风险门受阻',entry_lot_insufficient:'预算不足最小手数',exit_raw_missing:'缺少退出原价',exit_blocked:'退出受阻',entry_blocked:'入场受阻',no_next_session:'等待下一交易日',waiting_entry:'等待入场'};
  const stateName = value => eventNames[value] || (value ? `其他状态（${value}）` : '未记录');
  const statusText = value => ({passed:'数据核验通过',source_blocked:'数据受阻',mismatch:'计算有差异'}[value] || '未完成核验');
  const pageSize = 12, recordPageSize = 30;
  let catalog, dataset, index, selected = null, stockPage = 0, recordPage = 0, view = 'daily';
  let requestId = 0, datasetRequestId = 0, comparisonId = 0, exportRows = [], exportColumns = [], filteredStocks = [];
  const indexCache = new Map();
  const params = new URLSearchParams(location.search);
  let desiredCode = /^\d{6}$/.test(params.get('code') || '') ? params.get('code') : '002579';

  async function json(file) {
    const response = await fetch(file, {cache:'no-store', signal:AbortSignal.timeout(20000)});
    if (!response.ok) throw new Error(`档案暂不可读（HTTP ${response.status}）`);
    return response.json();
  }
  async function packed(file, descriptor) {
    if (!('DecompressionStream' in window) || !crypto.subtle) throw new Error('请使用新版 Edge 或 Chrome 打开历史查询。');
    const response = await fetch(file, {cache:'no-store', signal:AbortSignal.timeout(30000)});
    if (!response.ok) throw new Error(`历史记录读取失败（HTTP ${response.status}）`);
    const buffer = await response.arrayBuffer();
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map(v => v.toString(16).padStart(2,'0')).join('');
    if (buffer.byteLength !== descriptor.bytes || hash !== descriptor.sha256) throw new Error('档案完整性校验失败，请重新加载；本次结果未展示。');
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    return JSON.parse(await new Response(stream).text());
  }
  function indexFor(batch) {
    if (!indexCache.has(batch.id)) {
      const task = packed(`history/${batch.index.file}`, batch.index).then(value => {
        if (value.build_id !== catalog.build_id || value.dataset_id !== batch.id || value.asof !== batch.asof || value.stocks.length !== batch.total) throw new Error('批次目录身份不一致。');
        return value;
      }).catch(error => { indexCache.delete(batch.id); throw error; });
      indexCache.set(batch.id, task);
    }
    return indexCache.get(batch.id);
  }
  function updateURL() {
    const url = new URL(location.href);
    url.search = new URLSearchParams({run:dataset.id, ...(selected ? {code:selected.code} : {})}).toString();
    history.replaceState(null, '', url);
  }
  function renderBatch() {
    $('batch-note').textContent = `${dataset.note} 闭合日线截至 ${dataset.asof}；最终核验 ${dataset.verified_at || '未记录'}。`;
    const items = [['全市场目录',dataset.total],['有源通过',dataset.counts.passed],['数据受阻',dataset.counts.source_blocked],['当期观察',dataset.counts.candidates],['历史证据门', dataset.kind === 'main' ? null : dataset.counts.history_positive]];
    $('batch-metrics').innerHTML = items.map(([name,value]) => `<span>${name}<b>${value == null ? '不适用' : count(value)}</b></span>`).join('');
    $('stock-state').querySelector('[value="positive"]').disabled = dataset.kind === 'main';
    if (dataset.kind === 'main' && $('stock-state').value === 'positive') $('stock-state').value = 'all';
    const currentBoard = $('board').value;
    const boards = [...new Set(index.stocks.map(r => r.board))];
    $('board').innerHTML = '<option value="all">全部板块</option>' + boards.map(b => `<option value="${escape(b)}">${escape(b)}</option>`).join('');
    $('board').value = boards.includes(currentBoard) ? currentBoard : 'all';
    ['date-from','date-to'].forEach(id => { $(id).max = dataset.asof; });
    $('connection').textContent = `已读取 ${catalog.datasets.length} 个历史批次 · 当前批次 ${count(index.stocks.length)} 只 · 目录与逐股文件均校验 SHA-256`;
  }
  function matches() {
    if (!index) return [];
    const query = $('query').value.trim().toLocaleLowerCase(), board = $('board').value, state = $('stock-state').value;
    return index.stocks.filter(row => (!query || row.code.includes(query) || row.name.toLocaleLowerCase().includes(query)) &&
      (board === 'all' || row.board === board) &&
      (state === 'all' || state === 'current' && row.current_candidate || state === 'blocked' && row.status === 'source_blocked' || state === 'passed' && row.status === 'passed' || state === 'positive' && row.history_positive));
  }
  function renderStocks() {
    filteredStocks = matches();
    const pages = Math.max(1, Math.ceil(filteredStocks.length / pageSize));
    stockPage = Math.max(0, Math.min(stockPage, pages - 1));
    $('match-count').textContent = `${count(filteredStocks.length)} 只`;
    $('stock-list').innerHTML = filteredStocks.slice(stockPage*pageSize, (stockPage+1)*pageSize).map(row => {
      const blocked = row.status === 'source_blocked';
      const label = blocked ? '数据受阻' : row.current_candidate ? '当期命中' : '当期未命中';
      return `<button type="button" class="stock-row" data-code="${row.code}" aria-pressed="${selected?.code === row.code}"><span class="stock-line"><span><span class="stock-code">${row.code}</span><strong>${escape(row.name)}</strong></span><span class="stock-state ${blocked ? 'blocked' : row.current_candidate ? 'hit' : ''}">${label}</span></span><small>${escape(row.board)} · ${blocked ? '尚不能判断有无信号' : `末根 ${escape(row.last_date)} · ${count(row.stock_days)} 根`}</small></button>`;
    }).join('') || '<p class="empty">没有匹配股票，请调整代码、名称或筛选条件。</p>';
    $('stock-page').textContent = `${stockPage+1} / ${pages}`;
    $('stock-prev').disabled = stockPage <= 0; $('stock-next').disabled = stockPage >= pages - 1;
    $('export-stocks').disabled = !filteredStocks.length;
  }
  async function switchDataset(id) {
    const ticket = ++datasetRequestId;
    ++requestId; ++comparisonId;
    const next = catalog.datasets.find(d => d.id === id);
    selected = null; index = null; stockPage = 0; dataset = next; filteredStocks = [];
    $('export-stocks').disabled = true;
    $('detail-tools').hidden = true; $('evidence-note').hidden = true;
    $('stock-title').textContent = '正在读取所选批次…'; $('stock-badge').textContent = '加载中';
    $('stock-summary').innerHTML = ''; $('stock-subtitle').textContent = next.label;
    $('stock-list').innerHTML = '<p class="empty">正在读取股票目录…</p>';
    $('connection').textContent = '正在校验批次目录…';
    try {
      const value = await indexFor(next);
      if (ticket !== datasetRequestId) return;
      index = value; renderBatch(); renderStocks();
      const code = filteredStocks.some(r => r.code === desiredCode) ? desiredCode : filteredStocks[0]?.code;
      if (code) await selectStock(code);
      else { $('stock-title').textContent = '当前条件没有匹配股票'; $('stock-badge').textContent = '请调整检索'; updateURL(); }
    } catch (error) { if (ticket === datasetRequestId) { $('connection').textContent = error.message; $('stock-title').textContent = '批次读取失败'; $('stock-list').innerHTML = '<p class="empty">刷新页面可重试；未展示其他批次数据。</p>'; } }
  }
  async function selectStock(code) {
    if (!index || !/^\d{6}$/.test(code)) return;
    const meta = index.stocks.find(r => r.code === code);
    if (!meta) return;
    const ticket = ++requestId, batch = dataset;
    ++comparisonId; selected = null; desiredCode = code;
    $('detail').setAttribute('aria-busy','true'); $('detail-tools').hidden = true;
    $('stock-title').textContent = `${code} ${meta.name}`; $('stock-badge').textContent = '校验档案中';
    $('stock-subtitle').textContent = `${batch.label} · 正在按需加载个股记录`;
    $('stock-summary').innerHTML = ''; $('evidence-note').hidden = true;
    $('comparison').hidden = true; $('comparison').innerHTML = '';
    try {
      const path = `history/${catalog.build_id}/${batch.id}/stocks/${code}.json.gz`;
      const value = await packed(path, meta.packet);
      if (ticket !== requestId) return;
      if (value.code !== code || value.build_id !== catalog.build_id || value.dataset_id !== batch.id || value.asof !== batch.asof) throw new Error('股票与批次身份校验失败。');
      selected = value; recordPage = 0;
      if (value.kind === 'main') view = ['snapshot','divergences','statistics','validation'].includes(view) ? view : 'snapshot';
      else view = ['daily','events','statistics','validation'].includes(view) ? view : 'daily';
      renderStock(); renderStocks(); updateURL();
    } catch (error) {
      if (ticket === requestId) { $('stock-badge').textContent = '读取失败'; $('stock-subtitle').textContent = error.message; }
    } finally { if (ticket === requestId) $('detail').setAttribute('aria-busy','false'); }
  }
  function renderStock() {
    const s = selected, main = s.kind === 'main', blocked = s.status === 'source_blocked';
    $('missed-study').href = `course-missed.html?code=${s.code}`;
    $('stock-badge').textContent = statusText(s.status);
    $('stock-subtitle').textContent = `${dataset.label} · 固定截止 ${dataset.asof} · 实际末根 ${s.last_date || '无可用来源'}${main && !s.fresh && !blocked ? '（缓存滞后）' : ''}`;
    const latest = s.latest || {}, snapshot = s.snapshot || {};
    const summary = main ? [['闭合 K 线',count(s.stock_days)],['金叉交易日年龄',snapshot.crossAge >= 0 ? count(snapshot.crossAge) : '未记录'],['前复权收盘',number(snapshot.close)],['当期 MACD 命中',blocked ? '无法判断' : yes(s.current_candidate)]] :
      [['闭合 K 线',count(s.stock_days)],['估算获利',pct(latest.winner_pct)],['金叉交易日年龄',latest.cross_age >= 0 ? count(latest.cross_age) : '未记录'],['当期观察命中',blocked ? '无法判断' : yes(s.current_candidate)]];
    $('stock-summary').innerHTML = summary.map(([key,value]) => `<div class="summary-item">${key}<b>${escape(value)}</b></div>`).join('');
    $('evidence-note').hidden = false;
    $('evidence-note').textContent = blocked ? `${s.error_label || '来源受阻'}。没有有效数据，不能归为“没有信号”或零收益。` : main ?
      '原项目快照与历史 DIF 背离可查；只保存市场级回测汇总。原项目数据口径与研究分支分别保留。' :
      `冻结历史收益证据门：${s.history_positive ? '通过' : '未通过'}。需前段至少10笔、后段至少5笔，两段净均值为正且后段双成本均值为正；通过也不构成未来盈利验证。`;
    $('detail-tools').hidden = false; $('variant-label').hidden = main;
    document.querySelectorAll('[data-view]').forEach(button => {
      button.hidden = main ? ['daily','events'].includes(button.dataset.view) : ['snapshot','divergences'].includes(button.dataset.view);
      button.setAttribute('aria-selected',String(button.dataset.view === view));
    });
    renderView();
  }
  function within(date) {
    const from = $('date-from').value, to = $('date-to').value;
    return (!from || date >= from) && (!to || date <= to);
  }
  function table(columns, rows) {
    if (!rows.length) return '<p class="empty">此批次和筛选条件下没有记录；未补造交易或收益。</p>';
    return `<table><thead><tr>${columns.map(c => `<th scope="col">${escape(c.label)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${columns.map(c => {
      const value = row[c.key], label = c.format ? c.format(value) : value ?? '—';
      const sign = c.percent && Number.isFinite(value) ? value > 0 ? 'positive' : value < 0 ? 'negative' : '' : '';
      return `<td class="${c.numeric ? 'num ' : ''}${c.wrap ? 'wrap ' : ''}${sign}">${escape(label)}</td>`;
    }).join('')}</tr>`).join('')}</tbody></table>`;
  }
  function kv(rows) { return `<table class="kv"><tbody>${rows.map(([key,value]) => `<tr><th scope="row">${escape(key)}</th><td>${escape(value ?? '未记录')}</td></tr>`).join('')}</tbody></table>`; }
  function renderView() {
    if (!selected) return;
    const s = selected, main = s.kind === 'main', variant = $('variant').value;
    const from = $('date-from').value, to = $('date-to').value;
    const invalid = !!(from && to && from > to) || !!(to && to > dataset.asof) || !!(from && from > dataset.asof);
    $('date-warning').hidden = !invalid;
    $('date-warning').textContent = from && to && from > to ? '起始日期不能晚于结束日期。' : `本批数据截至 ${dataset.asof}，请选择范围内日期。`;
    document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.view === view)));
    $('signals-only').closest('label').hidden = view !== 'daily';
    $('event-state-label').hidden = view !== 'events';
    $('view-options').hidden = !['daily','events'].includes(view);
    $('export-detail').disabled = false; $('export-detail').hidden = ['validation','snapshot'].includes(view);
    $('record-pager').hidden = false;
    exportRows = []; exportColumns = [];
    let rows = [], columns = [], note = '';
    if (view === 'daily') {
      const columnNames = s.daily_columns || [];
      const bit = 1 << variants.indexOf(variant);
      rows = (s.daily || []).map(values => Object.fromEntries(columnNames.map((key,i) => [key,values[i]])))
        .filter(row => !invalid && within(row.date) && (!$('signals-only').checked || !!(row.rule_bits & bit)))
        .map(row => ({...row,rule_hit:!!(row.rule_bits & bit), unknown_pct:row.unknown_initial_mass == null ? null : row.unknown_initial_mass*100})).reverse();
      columns = [{key:'date',label:'闭合日期'},{key:'rule_hit',label:'所选规则命中',format:yes},{key:'winner_pct',label:'估算获利',format:pct,numeric:true},
        {key:'macd_cross_age',label:'金叉年龄',format:v => v >= 0 ? count(v) : '未记录',numeric:true},
        {key:'macd_dif',label:'DIF',format:v => number(v,4),numeric:true},{key:'macd_dea',label:'DEA',format:v => number(v,4),numeric:true},
        {key:'peak_hfq',label:'模型峰价（后复权）',format:number,numeric:true},{key:'old_region_retention',label:'旧峰保留倍数',format:number,numeric:true},
        {key:'new_region_gain_pp',label:'新峰增量（百分点）',format:number,numeric:true},{key:'unknown_pct',label:'初始未知质量',format:pct,numeric:true}];
      note = `${ruleNames[variant]} · 每日闭合条件，非逐笔成交；获利比例为模型估算。按闭合日期筛选。`;
    } else if (view === 'events') {
      const state = $('event-state').value;
      rows = (s.events?.[variant] || []).filter(row => !invalid && within(row.signal_date) && (state === 'all' || state === 'closed' && row.status === 'closed' || state === 'unclosed' && row.status !== 'closed')).slice().reverse();
      columns = [{key:'signal_date',label:'信号日'},{key:'entry_date',label:'假设入场日'},{key:'exit_date',label:'假设退出日'},
        {key:'status',label:'执行状态',format:stateName},{key:'net_pct',label:'净收益',format:pct,numeric:true,percent:true},
        {key:'double_cost_net_pct',label:'双成本净收益',format:pct,numeric:true,percent:true},
        {key:'double_cost_status',label:'双成本状态',format:stateName},{key:'quantity',label:'假设数量',format:count,numeric:true}];
      note = `${ruleNames[variant]} · 主7交易日、次交易日开盘、费用与执行风险门、非重叠。日期筛选按信号日；未闭合收益留空。这些是历史假设记录。`;
    } else if (view === 'statistics') {
      if (main) {
        rows = (dataset.native_backtests || []).map(r => ({...r, win_pct:r.winRate*100,mean_pct:r.meanReturn*100}));
        columns = [{key:'scope',label:'原生统计范围',format:v => v === 'all_market' ? '全市场' : '课程0/60参考子集'},
          {key:'horizon',label:'持有K线数'},{key:'sampleCount',label:'样本数',format:count,numeric:true},
          {key:'win_pct',label:'胜率',format:pct,numeric:true},{key:'mean_pct',label:'平均收益（无费用）',format:pct,numeric:true,percent:true}];
        note = '原项目市场级完整区间汇总，非本只股票；允许重叠、未计成本。日期筛选不改变此汇总。';
      } else {
        rows = Object.entries(s.statistics?.[variant] || {}).map(([horizon,stats]) => ({horizon:Number(horizon),...stats})).sort((a,b) => a.horizon-b.horizon);
        columns = [{key:'horizon',label:'持有交易日'},{key:'closed',label:'闭合笔数',format:count,numeric:true},
          {key:'pending',label:'其他终态/未闭合',format:count,numeric:true},{key:'mean_net_pct',label:'平均净收益',format:pct,numeric:true,percent:true},
          {key:'win_pct',label:'胜率',format:pct,numeric:true},{key:'train_n',label:'前段样本',format:count,numeric:true},
          {key:'train_mean_pct',label:'前段净均值',format:pct,numeric:true,percent:true},{key:'test_n',label:'后段样本',format:count,numeric:true},
          {key:'test_mean_pct',label:'后段净均值',format:pct,numeric:true,percent:true},{key:'double_cost_test_mean_pct',label:'后段双成本',format:pct,numeric:true,percent:true},
          {key:'historical_positive',label:'证据门通过',format:yes}];
        note = `${ruleNames[variant]} · 本只股票完整批次区间，日期筛选不改变统计。2026-07-01为分界，前段剔除跨界退出；2/5/10/20日只提供汇总，逐笔入口仅7日。`;
      }
    } else if (view === 'divergences') {
      rows = (s.divergences || []).filter(row => !invalid && within(row.confirmed_at)).slice().sort((a,b) => b.confirmed_at.localeCompare(a.confirmed_at));
      columns = [{key:'kind',label:'类型',format:v => v === 'top' ? '顶背离' : '底背离'},{key:'first_date',label:'第一峰点日'},
        {key:'second_date',label:'第二峰点日'},{key:'confirmed_at',label:'实际确认日'},
        {key:'state',label:'截至批次末的状态',format:v => v === 'invalidated' ? '边界已越过' : v === 'boundary_intact' ? '边界未越过' : v},
        {key:'invalidated_at',label:'越界日'},{key:'dif_evidence',label:'DIF证据',format:yes},{key:'histogram_evidence',label:'同时有柱峰证据',format:yes}];
      note = '原项目已保存 DIF 背离事件；不含仅有柱峰证据的背离。按实际确认日筛选，状态为批次末观察结果，不能倒用后续越界信息。';
    } else if (view === 'snapshot') {
      const r = s.snapshot || {};
      $('history-table').innerHTML = kv([['数据实际末日',r.date],['快照缓存是否到达截止日',yes(s.fresh)],['有效闭合K线',count(r.bars)],
        ['金叉交易日年龄',r.crossAge >= 0 ? count(r.crossAge) : '未记录'],['MACD窗口命中',yes(r.macdWindow)],['DIF高于DEA',yes(r.difAboveDea)],
        ['前复权收盘',number(r.close)],['DIF',number(r.dif,6)],['DEA',number(r.dea,6)],['MACD柱',number(r.hist,6)],
        ['是否可与原项目当期快照直接对照',yes(s.native_comparable)],['已保存DIF背离数量',count(s.divergences?.length)]]);
      note = '原项目冻结快照。缓存末日可能早于批次截止，已单独显示；未从后续行情填补历史。';
    } else if (view === 'validation') {
      const v = s.validation || {}, p = s.provenance || {}, c = s.data_checks || {};
      const values = [['批次',dataset.label],['来源运行',dataset.source_run],['固定截止日',dataset.asof],['实际末根',s.last_date],
        ['数据状态',statusText(s.status)],['逐股文件SHA-256',p.result_sha256],['核验文件SHA-256',p.check_sha256],
        ['特征文件SHA-256',p.features_sha256],['批次独立审计SHA-256',dataset.source_verification_sha256],
        ['逐股压缩档案SHA-256',index.stocks.find(r => r.code === s.code)?.packet.sha256],
        ['档案构建版本',catalog.build_id]];
      if (!main && s.status === 'passed') values.push(['真实GPU参与',yes(v.actual_gpu_used)],['独立逐日参考等价',v.model_equivalence_passed ? '通过' : '本批未记录，参见后续参考批次'],
        ['参考股票日',count(v.reference_days)],['未来前缀检查',v.future_prefix_verified ? '通过' : '本批未记录'],
        ['双源收盘一致',c.close_quote_matches == null ? '未记录' : yes(c.close_quote_matches)],
        ['原文回执数',count(c.source_receipts)],['初始历史缺年',(c.early_year_source_gaps || []).join('、') || '无'],
        ['参考最大误差',Object.entries(v.reference_max_errors || {}).map(([key,value]) => `${key}: ${Number(value).toExponential(3)}`).join('；') || '本批未记录'],
        ['峰顶验证范围','共同最大平台成员诊断，不表示唯一峰位或官方筹码一致']);
      if (s.error_label) values.push(['受阻分类',s.error_label],['受阻原始信息',s.error]);
      values.push(['未来盈利验证','未完成'],['原课完整等价','尚未核准']);
      $('history-table').innerHTML = kv(values);
      note = '数据与档案可追溯；哈希一致说明文件未变，不代替模型正确性或盈利证据。受阻项始终与无信号分开。';
    }
    $('table-note').textContent = note;
    if (['snapshot','validation'].includes(view)) { $('record-pager').hidden = true; return; }
    exportRows = rows; exportColumns = columns;
    const pages = Math.max(1, Math.ceil(rows.length/recordPageSize));
    recordPage = Math.max(0, Math.min(recordPage, pages-1));
    $('history-table').innerHTML = table(columns, rows.slice(recordPage*recordPageSize,(recordPage+1)*recordPageSize));
    $('record-page').textContent = `${count(rows.length)} 条 · ${recordPage+1} / ${pages}`;
    $('record-prev').disabled = recordPage === 0; $('record-next').disabled = recordPage >= pages-1;
    $('export-detail').disabled = !rows.length;
  }
  async function compareStock() {
    if (!selected) return;
    const code = selected.code, ticket = ++comparisonId;
    $('comparison').hidden = false; $('comparison').innerHTML = '<p class="empty">正在读取各历史批次目录…</p>';
    try {
      const rows = await Promise.all(catalog.datasets.map(async batch => {
        const value = await indexFor(batch), row = value.stocks.find(r => r.code === code);
        return {batch:batch.label,asof:batch.asof,last:row?.last_date,status:row ? statusText(row.status) : '名册无此代码',
          current:row?.status === 'source_blocked' ? '无法判断' : row ? yes(row.current_candidate) : '不适用',
          positive:batch.kind === 'main' ? '不适用' : row?.status === 'source_blocked' ? '未验证' : row ? yes(row.history_positive) : '不适用',kind:batch.kind};
      }));
      if (ticket !== comparisonId || selected?.code !== code) return;
      $('comparison').innerHTML = '<p class="muted" style="padding:0 12px">同一股票的批次快照。来源版本、实际末日和规则可能不同；此表不构成策略收益排名。</p>' + table([
        {key:'batch',label:'批次'},{key:'asof',label:'固定截止'},{key:'last',label:'实际末日'},
        {key:'status',label:'数据核验'},{key:'current',label:'各自规则当期命中'},{key:'positive',label:'历史证据门'}], rows);
    } catch (error) { if (ticket === comparisonId) $('comparison').innerHTML = `<p class="empty">${escape(error.message)}</p>`; }
  }
  function csvCell(value) {
    if (value == null || typeof value === 'number' && !Number.isFinite(value)) return '""';
    let text = String(value);
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g,'""') + '"';
  }
  function downloadCSV(filename, columns, rows) {
    const prefix = [{key:'_batch',label:'批次'},{key:'_asof',label:'固定截止'},{key:'_code',label:'股票代码'},{key:'_name',label:'股票名称'}];
    const all = [...prefix, ...columns];
    const text = '\uFEFF' + [all.map(c => csvCell(c.label + (c.format === pct ? '（%）' : ''))).join(','), ...rows.map(r => all.map(c => {
      let value = ({_batch:dataset.label,_asof:dataset.asof,_code:r.code || selected?.code,_name:r.name || selected?.name})[c.key];
      if (!c.key.startsWith('_')) value = r[c.key];
      if (typeof value === 'boolean') value = yes(value);
      else if (c.key === 'status' && value != null) value = view === 'events' && rows === exportRows ? stateName(value) : statusText(value);
      else if (c.key === 'double_cost_status' && value != null) value = stateName(value);
      else if (c.key === 'scope' && value != null) value = value === 'all_market' ? '全市场' : '课程0/60参考子集';
      else if (c.key === 'kind' && value != null) value = value === 'top' ? '顶背离' : '底背离';
      else if (c.key === 'state' && value != null) value = value === 'invalidated' ? '边界已越过' : value === 'boundary_intact' ? '边界未越过' : value;
      return csvCell(value);
    }).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8;'}));
    const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  ['query','board','stock-state'].forEach(id => $(id).addEventListener(id === 'query' ? 'input' : 'change', () => { stockPage = 0; renderStocks(); }));
  $('dataset').addEventListener('change', event => switchDataset(event.target.value));
  $('stock-list').addEventListener('click', event => { const node = event.target.closest('[data-code]'); if (node) selectStock(node.dataset.code); });
  $('query').addEventListener('keydown', event => { if (event.key === 'Enter' && filteredStocks.length) selectStock(filteredStocks[0].code); });
  document.querySelectorAll('[data-example]').forEach(button => button.addEventListener('click', () => { $('query').value = button.dataset.example; $('board').value = 'all'; $('stock-state').value = 'all'; stockPage = 0; renderStocks(); if (filteredStocks.length) selectStock(filteredStocks[0].code); }));
  $('clear-search').addEventListener('click', () => { $('query').value = ''; $('board').value = 'all'; $('stock-state').value = 'all'; stockPage = 0; renderStocks(); });
  $('stock-prev').addEventListener('click', () => { stockPage--; renderStocks(); });
  $('stock-next').addEventListener('click', () => { stockPage++; renderStocks(); });
  ['variant','date-from','date-to','signals-only','event-state'].forEach(id => $(id).addEventListener('change', () => { recordPage = 0; renderView(); }));
  $('clear-dates').addEventListener('click', () => { $('date-from').value = ''; $('date-to').value = ''; recordPage = 0; renderView(); });
  document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => { view = button.dataset.view; recordPage = 0; renderView(); }));
  $('record-prev').addEventListener('click', () => { recordPage--; renderView(); });
  $('record-next').addEventListener('click', () => { recordPage++; renderView(); });
  $('compare').addEventListener('click', compareStock);
  $('export-stocks').addEventListener('click', () => downloadCSV(`历史名单-${dataset.id}.csv`,[
    {key:'board',label:'板块'},{key:'status',label:'数据状态'},{key:'last_date',label:'实际末日'},
    {key:'current_candidate',label:'当期命中'},{key:'history_positive',label:'历史证据门通过'}], filteredStocks));
  $('export-detail').addEventListener('click', () => downloadCSV(`历史-${dataset.id}-${selected.code}-${view}.csv`, exportColumns, exportRows));
  async function initialize() {
    try {
      catalog = await json('history/catalog.json');
      if (catalog.schema !== 1 || !/^[a-z0-9-]+$/.test(catalog.build_id) || !catalog.datasets?.length) throw new Error('历史目录格式不支持。');
      for (const batch of catalog.datasets) if (!/^[a-z0-9-]+$/.test(batch.id) || batch.index.file !== `${catalog.build_id}/${batch.id}/index.json.gz`) throw new Error('历史目录路径无效。');
      $('dataset').innerHTML = catalog.datasets.map(d => `<option value="${escape(d.id)}">${escape(d.label)} · 截至 ${escape(d.asof)}</option>`).join('');
      $('dataset').disabled = false;
      const wanted = catalog.datasets.find(d => d.id === params.get('run'))?.id || catalog.default_dataset;
      $('dataset').value = wanted;
      $('archive-stamp').textContent = `索引生成 ${catalog.created_at} · 构建 ${catalog.build_id} · 只接入已完成并通过最终审计的批次；中断或失败尝试仍保留在原目录，未混入通过样本。`;
      await switchDataset(wanted);
    } catch (error) { $('connection').textContent = `历史档案暂不可用：${error.message}`; $('stock-title').textContent = '请刷新重试'; }
  }
  initialize();
})();
