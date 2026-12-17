'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const number = new Intl.NumberFormat('zh-CN');
  const names = {target:'达标模型',cost_aware:'兼顾成本模型',trend_baseline:'MA20 距离基准'};
  const periods = {train:'2026 年以前：拟合与初筛',validation:'2026 年上半年：筛选',test:'2026-07-01 起：后段历史检验'};
  const progressText = {prepare:'核对并读取逐股档案',train:'训练排序模型',eval_train:'回放发现段',eval_validation:'回放筛选段',eval_test:'回放后段',awaiting_audit:'计算完成，等待复核与发布'};
  let data, batch, timer, request, replayPage = 0, replayRequest;
  const lists = new Map();
  const pageSize = 18;
  const n = value => number.format(value);
  const pct = value => Number.isFinite(value) ? `${value.toFixed(2)}%` : '—';
  const signed = (value,suffix='') => Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toFixed(2)}${suffix}` : '—';

  function node(tag,text,className) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (className) el.className = className;
    return el;
  }
  function pair(a,b) { return `${n(a)} / ${n(b)}`; }
  function cell(row,text,className='num') { row.append(node('td',text,className)); }
  function rowFor(name, note) {
    const row = node('tr');
    row.dataset.model = name;
    const th = node('th',names[name]);
    th.scope = 'row';
    if (note) th.append(node('span',note,'status-text'));
    row.append(th);
    return row;
  }
  function signTone(value) {
    return value > 0 ? 'num positive' : value < 0 ? 'num negative' : 'num';
  }

  function journal(code='') {
    const params = new URLSearchParams({run:data.run_id});
    if (code) params.set('code',code);
    return `course-research-journal.html?${params}#notes`;
  }

  function renderCost() {
    $('cost-review').hidden = !data.review;
    if (!data.review) return;
    const item = data.review[$('cost-model').value], t = item.total;
    $('cost-fact').textContent = `${n(t.n)} 条非重叠双成本记录：盈利 ${n(t.profit)} 条（平均 ${signed(t.profit_mean,'%')}），亏损 ${n(t.loss)} 条（平均 ${signed(t.loss_mean,'%')}），持平 ${n(t.flat)} 条。全部均值 ${signed(t.mean,'%')}。`;
    const precise = x => Number.isFinite(x) && x!==0 && Math.abs(x)<.005 ? `${x.toFixed(4)}%` : signed(x,'%');
    $('cost-rows').replaceChildren(...Object.entries(item.months).map(([ym,x])=>{
      const tr=node('tr'); cell(tr,`${ym.slice(0,4)}-${ym.slice(4)}`,''); cell(tr,n(x.n));
      cell(tr,`${pair(x.profit,x.loss)} / ${n(x.flat)}`); cell(tr,precise(x.profit_mean)); cell(tr,precise(x.loss_mean)); cell(tr,precise(x.mean),signTone(x.mean)); return tr;
    }));
    $('write-review').href=journal();
  }

  function renderPeriod() {
    const stage = document.querySelector('[name="period"]:checked').value;
    const result = data.folds.find(row => row.fold === stage);
    $('period-note').textContent = `${periods[stage]} · 排序池 ${n(result.pool)} 个股票日，每种方法先入选 ${n(result.selected_slots)} 个。`;
    const metrics = [], coverage = [];
    for (const name of Object.keys(names)) {
      const m = result.models[name];
      const passed = data.decision.screens[name]?.[stage];
      const note = name === 'trend_baseline' ? '未训练，同样数量对照' : stage === 'test'
        ? (data.decision.selected === name ? (data.historical_gate_retained ? '通过后段历史门槛' : '未通过后段历史门槛') : '未进入后段候选，仅作对照')
        : (passed ? '通过本段筛查' : '未通过本段筛查');
      const row = rowFor(name,note);
      const rates = node('td',null,'num');
      rates.append(node('span',pct(m.target_rate_pct),'target-rate'), node('span',pct(m.control_target_pct),'narrow-only control-rate'));
      row.append(rates);
      cell(row,pct(m.control_target_pct),'num wide-only');
      cell(row,signed(m.target_lift_pp),signTone(m.target_lift_pp));
      cell(row,signed(m.nonoverlap_double_mean_pct,'%'),signTone(m.nonoverlap_double_mean_pct));
      cell(row,pair(m.closed,m.selected),'num wide-only');
      metrics.push(row);
      const info = rowFor(name);
      cell(info,pair(m.closed,m.selected)); cell(info,pair(m.matched,m.closed));
      cell(info,n(m.unresolved)); cell(info,n(m.cross_boundary)); cell(info,pair(m.nonoverlap_double_n,m.nonoverlap_closed));
      cell(info,pair(m.weeks_positive_lift,m.matched_weeks));
      coverage.push(info);
    }
    $('model-rows').replaceChildren(...metrics);
    $('coverage-rows').replaceChildren(...coverage);
  }

  function renderReplay() {
    const name = $('replay-model').value;
    const q = $('replay-query').value.trim().toLowerCase();
    const group = lists.get(name);
    if (!group) return;
    const matches = group.filter(row => row.code.includes(q) || row.name.toLowerCase().includes(q));
    const pages = Math.max(1,Math.ceil(matches.length/pageSize));
    replayPage = Math.min(replayPage,pages-1);
    const rows = matches.slice(replayPage*pageSize,(replayPage+1)*pageSize).map(hit => {
      const row = node('tr');
      const title = node('td');
      const link = node('a',`${hit.code} ${hit.name}`);
      link.href = `course-missed.html?code=${encodeURIComponent(hit.code)}`;
      title.append(link); row.append(title);
      cell(row,hit.board,''); cell(row,hit.ready?'就绪':'未就绪',''); cell(row,pair(hit.rank,hit.cohort_size));
      const notes=node('td'), a=node('a','写复盘'); a.href=journal(hit.code); a.setAttribute('aria-label',`写 ${hit.code} 的复盘`); notes.append(a); row.append(notes);
      return row;
    });
    if (!rows.length) {
      const row = node('tr'), empty = node('td','当前排序的历史入选记录中没有该股票。','empty');
      empty.colSpan = 5; row.append(empty); rows.push(row);
    }
    $('replay-rows').replaceChildren(...rows);
    $('replay-count').textContent = `${names[name]}：匹配 ${n(matches.length)} / ${n(group.length)} 条。`;
    $('replay-page').textContent = `${replayPage+1} / ${pages}`;
    $('replay-prev').disabled = replayPage===0;
    $('replay-next').disabled = replayPage+1>=pages;
  }

  async function showReplay() {
    replayRequest?.abort(); replayRequest=null;
    if (!data || !$('replay').open) return;
    const ident=$('replay-model').value;
    $('replay-retry').hidden=true;
    if (lists.has(ident)) { renderReplay(); return; }
    $('replay-rows').replaceChildren(); $('replay-count').textContent='正在核对历史名单…';
    $('replay-page').textContent='—'; $('replay-prev').disabled=$('replay-next').disabled=true;
    const ctrl=new AbortController(); replayRequest=ctrl;
    try {
      const ref=data.replay_files[ident];
      const part=await courseResearch.read(batch,ref.sha256,'replay',ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (part.model!==ident || !Array.isArray(part.rows) || part.rows.length!==ref.count) throw Error('历史名单与模型不匹配。');
      lists.set(ident,part.rows); renderReplay();
    } catch(e) {
      if (!ctrl.signal.aborted) { $('replay-count').textContent=e.message; $('replay-retry').hidden=false; }
    } finally { if (replayRequest===ctrl) replayRequest=null; }
  }

  function render(result) {
    data = result;
    lists.clear();
    if (result.replay) for (const [name,rows] of Object.entries(result.replay)) lists.set(name,rows);
    const pick = data.decision.selected;
    $('decision').classList.toggle('held',!data.historical_gate_retained);
    $('decision').textContent = !pick ? '两种模型均未通过早期筛查，生产规则继续沿用原版。'
      : data.historical_gate_retained ? `${names[pick]}通过后段历史门槛，仍需后续独立样本确认。生产规则继续沿用原版。`
      : `${names[pick]}通过筛选段，但后段未通过历史门槛。结果保留供复盘，生产规则继续沿用原版。`;
    const overview = [
      ['全市场冻结名册',data.universe],['有源股票',data.counts.passed_stocks],
      ['来源受阻，未训练',data.counts.source_blocked],['发现段拟合股票日',data.train_fit_days],
    ];
    $('population').replaceChildren(...overview.map(([label,value]) => {
      const box = node('div',null,'summary-item');
      box.append(node('b',n(value)),node('span',label));
      return box;
    }));
    $('replay-note').textContent = `${data.asof}，${n(data.replay_pool)} 个原规则未命中的可排序股票日。历史排序复盘，后续收益尚未闭合。`;
    const check = data.verification;
    const rankedDays = data.folds.reduce((sum,fold)=>sum+fold.pool,0);
    $('audit-note').textContent = `复核已通过：核对 ${n(check.score_rows_checked)} 个未命中观察日，其中 ${n(rankedDays)} 个用于分段排序。${n(check.ranking_digests_matched)} 组排序名单一致；复算训练权重和执行汇总，差异 ${n(check.differences)}。`;
    $('speed-note').textContent = `本机复用冻结数据：读档、训练、回放共 ${data.elapsed_seconds.toFixed(1)} 秒，其中训练 ${data.stage_seconds.train.toFixed(1)} 秒；独立复核另用 ${check.elapsed_seconds.toFixed(1)} 秒。`;
    if (Number.isFinite(data.repeat_seconds)) $('speed-note').textContent += ` 本次逐份核对档案后，复用月数据重新训练和回放 ${data.repeat_seconds.toFixed(1)} 秒。`;
    renderPeriod(); renderCost(); if ($('replay').open) showReplay();
    $('result').hidden = false;
  }

  async function refresh() {
    clearTimeout(timer);
    if (request) request.abort();
    const controller = new AbortController(); request = controller;
    const {signal} = controller;
    $('retry').hidden = true;
    try {
      const status = await courseResearch.status(signal);
      if (signal.aborted) return;
      $('run-date').textContent = `冻结日线截至 ${status.asof} · 历史研究`;
      $('run-progress').hidden = status.phase === 'complete' || status.phase === 'failed';
      if (status.phase === 'complete') {
        const result = await courseResearch.read(status,status.view_sha256??status.result_sha256,status.view_sha256?'summary':'legacy',signal);
        if (!result.verification?.passed || result.verification.differences!==0 || result.production_rule_changed!==false) throw Error('训练核验记录不一致。');
        if (signal.aborted) return;
        batch=status;
        render(result);
        $('run-status').textContent = '训练、回放与独立复核完成';
      } else if (status.phase === 'failed') {
        $('run-status').textContent = '本批次未完成，未发布研究结果。';
        $('retry').hidden = false;
      } else {
        $('run-progress').max = Math.max(Number(status.total)||0,1);
        $('run-progress').value = Number(status.done)||0;
        $('run-status').textContent = `${progressText[status.phase] || '正在读取'} · ${pair(status.done,status.total)}`;
        if (!document.hidden) timer = setTimeout(refresh,3000);
      }
    } catch (error) {
      if (!signal.aborted) {
        $('run-progress').hidden = true;
        $('run-status').textContent = error.message;
        $('retry').hidden = false;
      }
    } finally {
      if (request === controller) request = null;
    }
  }

  document.querySelectorAll('[name="period"]').forEach(control => control.addEventListener('change',renderPeriod));
  $('replay').addEventListener('toggle',showReplay);
  $('replay-model').onchange=()=>{replayPage=0; showReplay();};
  $('replay-query').oninput=()=>{replayPage=0; if (data) renderReplay();};
  $('replay-retry').onclick=showReplay;
  $('cost-model').onchange=renderCost;
  $('replay-prev').onclick = () => { replayPage=Math.max(0,replayPage-1); renderReplay(); };
  $('replay-next').onclick = () => { replayPage++; renderReplay(); };
  $('retry').onclick = refresh;
  document.addEventListener('visibilitychange',()=> {
    if (document.hidden) clearTimeout(timer);
    else if (!data && !request && $('retry').hidden) refresh();
  });
  refresh();
})();
