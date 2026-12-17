(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const time = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai', dateStyle:'short', timeStyle:'medium', hourCycle:'h23'});
  const number = new Intl.NumberFormat('zh-CN');
  const fmt = n => n == null ? '—' : number.format(n);
  const hist = $('history-gpu-state');
  const main = $('gpu-state');
  const params = new URLSearchParams(location.search);
  const pin = params.get('code'), scope = params.get('scope');
  const diagnostic = Boolean(main && params.get('mode') === 'diagnostic');
  const expectedScope = diagnostic ? 'partial_verified_prefixes' : 'verified_prefixes';
  const run = main ? params.get('run') : null;
  const runPattern = /^course-latest-(20\d{6})-v[1-9]\d*$/;
  const codeLink = /^\d{6}$/.test(pin || '');
  const scopeLink = ['not-fit','earlier','blocked','difference'].includes(scope);
  let state, index, loading, timer, busy = false, page = 0;
  const size = 25;
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const gpuLabels = {passed:'对账通过',difference:'存在差异',source_blocked:'来源受阻'};
  const fitLabels = {fitted:'已参与拟合',warmup:'日线未满 120 根',no_eligible_observation:'无合格观察日',no_closed_label:'无已闭合标签',
    no_double_cost_label:'缺双成本标签',no_comparable_group:'无可比同组样本',source_blocked:'无可核验历史'};
  const coverageLabels = {latest:'同日核验',through_intermediate:'较早日线',prior_only:'沿用旧档',history_blocked:'历史受阻'};

  async function response(path) {
    const r = await fetch(path, {cache:'no-store', signal:AbortSignal.timeout(10000)});
    if (!r.ok) throw Error(`HTTP ${r.status}`);
    return r;
  }
  async function json(path) { return (await response(path)).json(); }
  function latestTime(streams) {
    const closed = Math.max(...streams.map(s => Date.parse(s.closed_at)).filter(Number.isFinite));
    return Number.isFinite(closed) ? time.format(closed) : '暂无';
  }
  async function minute() {
    const line = $('history-minute-state');
    try {
      const p = await json('course-continuous-minute.json');
      const age = (Date.now() - Date.parse(p.heartbeat_at)) / 1000;
      if (p.schema !== 1 || !['session','waiting_session','stale'].includes(p.state) || !(age >= -2) ||
          !count(p.forward_bars) || !Array.isArray(p.streams) || !count(p.coverage?.['1m']?.requested) ||
          !count(p.coverage?.['5m']?.requested)) throw Error('collector_not_current');
      if (p.state === 'stale' || age > 60) {
        line.textContent = `实时采集心跳已过期 · 最后心跳 ${time.format(Date.parse(p.heartbeat_at))}（北京时间） · 已入库 ${fmt(p.forward_bars)} 条`;
        return;
      }
      const a = p.coverage['1m'], b = p.coverage['5m'];
      const scope = `1 分钟 ${p.state === 'session' ? fmt(a.closed)+' / ' : ''}${fmt(a.requested)} 路 · 5 分钟 ${p.state === 'session' ? fmt(b.closed)+' / ' : ''}${fmt(b.requested)} 路`;
      line.textContent = `${p.state === 'session' ? '盘中采样' : '等待交易时段'} · ${scope} · 已入库 ${fmt(p.forward_bars)} 条 · 最近闭合 ${latestTime(p.streams)}`;
    } catch { line.textContent = '实时采集心跳暂不可用'; }
  }
  function validate(p) {
    const match = runPattern.exec(p.run_id);
    const totals = ['roster','checked','computed','passed','differences','source_blocked','computed_latest','computed_earlier','current_not_fit_passed'];
    if (p.schema !== 1 || p.scope !== expectedScope || !match || (run && p.run_id !== run) || match[1] !== p.asof?.replaceAll('-', '') ||
        !Number.isFinite(Date.parse(p.updated_at)) || !totals.every(k => count(p[k])) || p.roster === 0 ||
        !['running','complete','differences','blocked'].includes(p.phase) || p.checked > p.roster || p.computed > p.roster ||
        p.passed + p.differences !== p.computed_latest + p.computed_earlier ||
        (p.phase === 'blocked' ? p.computed < p.passed + p.differences : p.computed !== p.passed + p.differences)) throw Error('invalid_gpu_status');
    if (p.stock_index && (p.checked !== p.roster || p.computed + p.source_blocked !== p.roster || !count(p.current_not_fit) ||
        p.current_not_fit_passed > p.current_not_fit)) throw Error('invalid_gpu_completion');
  }
  function renderState(p) {
    const view = p.phase==='running' && Date.now()-Date.parse(p.updated_at)>120000 ? '状态超时，等待后台更新' :
      {running:'后台计算中',complete:'GPU 与 CPU 对账完成',differences:'核算完成，有差异待查',blocked:'后台核算受阻'}[p.phase];
    const line = `${p.asof} · ${diagnostic ? '部分覆盖复核 · ' : ''}${view} · 已核算 ${fmt(p.computed)} / 名册 ${fmt(p.roster)} 只`;
    if (hist) hist.textContent = line;
    if (!main) return;
    if (state?.stock_index?.sha256 !== p.stock_index?.sha256 || state?.run_id !== p.run_id) {
      page = 0; index = null;
      $('gpu-filters').hidden = $('gpu-table').hidden = $('gpu-pager').hidden = $('gpu-error').hidden = true;
      $('gpu-page-count').textContent = $('gpu-error').textContent = '';
      $('gpu-load').hidden = false;
    }
    main.textContent = line;
    $('gpu-summary').hidden = false;
    $('gpu-detail').hidden = !p.stock_index;
    const items = [['已处理', `${fmt(p.checked)} / ${fmt(p.roster)}`],['GPU 实算', fmt(p.computed)],['同日 / 较早日线', `${fmt(p.computed_latest)} / ${fmt(p.computed_earlier)}`],
      ['来源受阻',fmt(p.source_blocked)],['计算差异', fmt(p.differences)],['同日未拟合且已核对',`${fmt(p.current_not_fit_passed)} / ${fmt(p.current_not_fit)}`]];
    const values = items.map(([key,value]) => {
      const label = document.createElement('span'), total = document.createElement('b');
      total.textContent = value; label.append(key, total); return label;
    });
    $('gpu-counts').replaceChildren(...values);
    $('gpu-batch-note').textContent = `更新 ${time.format(Date.parse(p.updated_at))}（北京时间） · CUDA 内核 ${fmt(p.kernel_launches)} 次 · 已参与拟合 ${fmt(p.fit_stocks)} 只、${fmt(p.fit_days)} 股票日`;
  }
  async function poll() {
    if (busy || document.hidden) return;
    clearTimeout(timer); busy = true;
    const readGPU = async () => {
      try {
        if (run !== null && !runPattern.test(run)) throw Error('invalid_gpu_batch');
        const path = run ? `${run}-gpu-${diagnostic ? 'diagnostic' : 'close'}-status.json` :
          diagnostic ? 'course-gpu-diagnostic-status.json' : 'course-gpu-close-status.json';
        const p = await json(path);
        if (diagnostic && p.scope === expectedScope && typeof p.asof === 'string' &&
            (p.phase === 'fitting' || p.phase === 'blocked' && !count(p.computed))) {
          main.textContent = `${p.asof} 部分覆盖复核 · ${p.phase === 'fitting' ? '正在核对拟合样本' : '拟合样本核验受阻'}`;
          return;
        }
        validate(p); renderState(p); state = p;
        if (main && (codeLink || scopeLink) && p.stock_index && !index && !loading && !$('gpu-error').textContent) {
          void loadIndex();
        }
      } catch {
        const note = state ? `${state.asof} · GPU 状态暂不可用` :
          run ? '该批次的 GPU 核算状态暂不可用' : '后台 GPU 状态暂不可用';
        (hist || main).textContent = note;
      }
    };
    try { await Promise.all([readGPU(), hist ? minute() : null]); }
    finally { busy = false; if (!document.hidden) timer = setTimeout(poll, 15000); }
  }
  async function loadIndex() {
    if (loading || !state?.stock_index) return;
    const expected = state, d = expected.stock_index;
    loading = true; $('gpu-error').hidden = true; $('gpu-error').textContent = ''; $('gpu-load').disabled = true;
    try {
      const suffix = diagnostic ? 'gpu-diagnostic-stocks' : 'gpu-stocks';
      if (d.file !== `${expected.run_id}-${suffix}.json.gz` || !count(d.bytes) || d.bytes > 1000000 || !/^[0-9a-f]{64}$/.test(d.sha256)) throw Error();
      const blob = await (await response(d.file)).arrayBuffer();
      const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256',blob))].map(x=>x.toString(16).padStart(2,'0')).join('');
      if (blob.byteLength !== d.bytes || sha !== d.sha256) throw Error();
      const data = JSON.parse(await new Response(new Blob([blob]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
      const fields = ['code','name','coverage','last','gpu','bars','ranked','closed','fit','fit_status','reason'];
      if (data.schema !== 1 || data.run_id !== expected.run_id || data.asof !== expected.asof ||
          JSON.stringify(data.fields) !== JSON.stringify(fields) || !Array.isArray(data.rows) || data.rows.length !== expected.roster ||
          data.rows.some((r,i) => !Array.isArray(r) || r.length !== fields.length || !/^\d{6}$/.test(r[0]) || (i>0 && data.rows[i-1][0]>=r[0])) ||
          data.rows.filter(r => r[2]==='latest' && r[8]===0).length !== expected.current_not_fit) throw Error();
      if (state.run_id !== expected.run_id || state.stock_index?.sha256 !== d.sha256) return;
      index = data.rows; $('gpu-filters').hidden = false; $('gpu-load').hidden = true; renderRows();
    } catch {
      if (state.run_id === expected.run_id && state.stock_index?.sha256 === d.sha256) {
        $('gpu-error').textContent = '逐股明细读取或校验失败。'; $('gpu-error').hidden = false;
      }
    } finally { loading = false; $('gpu-load').disabled = false; }
  }
  function renderRows() {
    if (!index) return;
    const query = $('gpu-search').value.trim().toLowerCase(), filter = $('gpu-filter').value;
    const rows = index.filter(r => `${r[0]} ${r[1]}`.toLowerCase().includes(query) && (filter==='all' ||
      filter==='not-fit' && r[2]==='latest' && r[8]===0 || filter==='earlier' && ['through_intermediate','prior_only'].includes(r[2]) ||
      filter==='blocked' && r[2]==='history_blocked' || filter==='difference' && r[4]==='difference'));
    const pages = Math.max(1,Math.ceil(rows.length/size)); page = Math.max(0,Math.min(page,pages-1));
    $('gpu-page-count').textContent = rows.length ? `${fmt(rows.length)} 只 · 第 ${page+1} / ${pages} 页` : '没有匹配的股票';
    $('gpu-table').hidden = !rows.length;
    $('gpu-pager').hidden = pages===1;
    $('gpu-prev').disabled = page===0; $('gpu-next').disabled = page===pages-1;
    $('gpu-rows').replaceChildren(...rows.slice(page*size,(page+1)*size).map(r => {
      const values = [`${r[0]} ${r[1]}`, `${r[3] ?? '—'} · ${coverageLabels[r[2]]}`, gpuLabels[r[4]],
        ...r.slice(6,9).map(n => r[4]==='source_blocked' ? '—' : fmt(n)), `${fitLabels[r[9]] || r[9]}${r[10] ? ` · ${r[10]}` : ''}`];
      const row = document.createElement('tr');
      values.forEach((v,i) => {
        const cell = document.createElement(i===0?'th':'td'); if (i===0) cell.scope='row';
        if (i>=3 && i<=5) cell.className='num'; if (i===6) cell.className='wrap';
        cell.textContent = v; row.append(cell);
      });
      return row;
    }));
  }
  if (main) {
    if (diagnostic) {
      $('gpu-mode').textContent = '部分覆盖复核';
      $('gpu-scope-note').hidden = false;
    } else if (run) {
      $('gpu-mode').textContent = '固定收盘批次';
    }
    if (codeLink) $('gpu-search').value = pin;
    if (scopeLink) $('gpu-filter').value = scope;
    $('gpu-load').addEventListener('click',loadIndex);
    $('gpu-search').addEventListener('input',() => {page=0;renderRows();});
    $('gpu-filter').addEventListener('change',() => {page=0;renderRows();});
    $('gpu-prev').addEventListener('click',() => {page--;renderRows();});
    $('gpu-next').addEventListener('click',() => {page++;renderRows();});
  }
  document.addEventListener('visibilitychange',() => {if(document.hidden)clearTimeout(timer);else void poll();});
  if (main || hist) void poll();
})();
