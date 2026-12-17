(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const int = new Intl.NumberFormat('zh-CN');
  const percent = new Intl.NumberFormat('zh-CN', {style:'percent', maximumFractionDigits:2});
  const estimateFmt = new Intl.NumberFormat('zh-CN', {minimumFractionDigits:2, maximumFractionDigits:4});
  const n = value => Number.isFinite(value) ? int.format(value) : '—';
  const ratio = (part, total) => `${n(part)} / ${n(total)}`;
  const create = (tag, text) => {const e=document.createElement(tag); if (text != null) e.textContent=text; return e;};
  const fields = (id, pairs) => $(id).replaceChildren(...pairs.map(([key,value])=>{
    const row=create('div'); row.append(create('dt',key),create('dd',value)); return row;
  }));
  const clean = v => v.trim().toLocaleLowerCase('zh-CN').replace(/\s+/g,'');
  const lab = {latest:'到截止日',through_intermediate:'只到中间日',prior_only:'保留旧档',history_blocked:'历史未通过'};
  const dayStatus = {current:'本批闭合',stale:'旧档',unavailable:'无可读存档'};
  const flag = {equal:'与快照一致',stale_current_flag_cleared:'旧信号未计入当期',failed_refresh_reused_stale_flag:'刷新失败，沿用已清除当期标志的旧档',
    failed_refresh_previous_hit:'刷新失败，旧信号未计入当期',unexplained:'快照差异待核',different_input:'两份输入不可比'};
  const isWindow = r => r.status==='current' && r.macd_window;
  const hitCost = r => isWindow(r) && r.cost?.state==='inside';
  const costText = r => {
    if (r.cost?.value!=null) return `${estimateFmt.format(r.cost.value)}%`;
    return {warmup:'不足 250 根',missing_volume:'无有效成交量',ohlc_conflict:'价格字段冲突',stale:'旧档未计算'}[r.cost?.state] || '—';
  };
  const shape = r => {
    if (!r) return '无已确认记录';
    const evidence=[r.dif?'DIF':null,r.histogram?'柱峰':null].filter(Boolean).join('、');
    return `${r.confirmed}（${evidence}${r.breached ? `；${r.breached} 越界` : ''}）`;
  };
  let summary, directory, pending, matches=[], page=0;
  const PAGE=15;

  function show(s) {
    const w=s.workbench, t=s.training, proof=s.reconciliation;
    const needed=Math.ceil(s.roster*t.min_ratio), missed=s.roster-t.latest;
    $('batch').textContent=`${s.asof} 收盘档案`;
    fields('coverage', [['工作台存档到截止日',ratio(w.current,s.roster)],['训练配对到截止日',ratio(t.latest,s.roster)],
                       ['独立带日期收盘价',ratio(t.dated_quotes,s.roster)]]);
    $('decision').textContent=`本批复训已对账，覆盖率 ${percent.format(t.latest/s.roster)}，尚缺 ${n(missed)} 只。发布需 ${n(needed)} 只（${percent.format(t.min_ratio)}），当前已发布训练仍截至 ${t.published_asof}。`;
    fields('proof', [['指标复算值',n(w.indicator_values)],['背离记录',n(w.divergence_events)],
                     ['指标或背离有差异',ratio(s.compute_differences,w.current+w.stale)],
                     ['快照差异未解释',n(proof.unexplained)]]);
    const explained=Object.entries(proof.review_causes).filter(([k])=>k!=='unexplained').reduce((sum,[,value])=>sum+value,0);
    $('snapshot-note').textContent=`存档未到截止日 ${n(w.stale)} 只，无可读取存档 ${n(w.unavailable)} 只。${n(explained)} 条历史金叉与当期标志不同，已按过期或回退规则对账。`;
    $('macd-note').textContent=`当期窗口 ${n(w.macd_window)} 只，其中 ${n(w.window_dif_reversed)} 只 DIF 已不高于 DEA。窗口与 250 日交易成本估算区间同时满足 ${n(w.window_cost_inside)} 只，其中 ${n(w.window_cost_inside_dif_above)} 只 DIF 仍高于 DEA。官方 WINNER 和原课图形条件未确认。`;
    fields('training', [['补查样本',n(t.recheck.sampled)],['补查通过并到截止日',n(t.recheck.latest)],
                         ['新增观察股票日',n(t.new_observations)],['复训拟合股票日',n(t.fits.latest)]]);
    const m=t.historical_target;
    $('train-note').textContent=`历史回放：7 日净收益达 5% 比例 ${percent.format(m.target_rate_pct/100)}，同组对照 ${percent.format(m.control_target_pct/100)}。按股去除重叠后 ${n(m.nonoverlap_closed)} 条，双倍成本净均值 ${percent.format(m.nonoverlap_double_mean_pct/100)}。独立计算对账差异 ${n(t.verified.differences)}，策略收益门槛未通过。`;
    $('audit').hidden=false;
  }

  function details(item, updateUrl=true) {
    $('stock-title').textContent=`${item.code} ${item.name}`;
    const t=item.training, q=item.shape;
    let macd=item.macd_window ? (isWindow(item)?'当期窗口':'历史窗口') : '无窗口';
    if (item.status==='unavailable') macd='无数据';
    else if (item.macd_window && !item.dif_above) macd+='；DIF 已不高于 DEA';
    fields('stock-fields', [['存档截止',item.day || '—'],['快照对照',flag[item.snapshot_state] || '无可比存档'],
      ['MACD',macd],['250 日获利估算',costText(item)],['最近顶背离确认',q ? shape(q.latest_top) : '—'],
      ['最近底背离确认',q ? shape(q.latest_bottom) : '—'],['训练输入',lab[t.status]],['训练最后核验日',t.last || '—']]);
    const badYears=Object.entries(t.response_issues).filter(([,v])=>v.kind==='wrong_year')
      .map(([k,v])=>`原${k==='hfq'?'后复权':'原价'}响应年份不符（${v.date}）`);
    const sourceNote=Object.values(t.receipt_source).includes('content_recheck') ? '已采用补查通过的响应' : null;
    $('stock-reason').textContent=[item.reason,t.reason,...badYears,sourceNote].filter(Boolean).join('；');
    $('selected-stock').hidden=false;
    if (updateUrl) {
      const url=new URL(location.href);url.searchParams.set('code',item.code);history.replaceState(null,'',url);
    }
  }
  function cell(text, sub, muted=false) {
    const el=create('td',text);
    if (muted) el.className='gap-color';
    if (sub) el.append(create('small',sub));
    return el;
  }
  function render() {
    const body=$('stock-body');
    body.replaceChildren(...matches.slice(page*PAGE,(page+1)*PAGE).map(({r})=>{
      const tr=create('tr'), first=create('td');
      const button=create('button',`${r.code} ${r.name}`);button.type='button';button.className='stock-link';
      button.addEventListener('click',()=>details(r)); first.append(button);
      tr.append(first,cell(r.day||'—',dayStatus[r.status],r.status!=='current'),
        cell(costText(r),r.cost?.state==='inside'?'区间内':r.cost?.state==='outside'?'区间外':null),
        cell(r.training.last||'—',lab[r.training.status],r.training.status!=='latest'));
      return tr;
    }));
    $('stock-count').textContent=`${n(matches.length)} 只`;
    $('empty').hidden=matches.length>0; $('stocks').hidden=!matches.length;
    $('pager').hidden=matches.length<=PAGE;
    $('position').textContent=`${page+1} / ${Math.ceil(matches.length/PAGE)}`;
    $('previous').disabled=page===0;$('next').disabled=(page+1)*PAGE>=matches.length;
  }
  async function fetchIndex(s) {
    const d=s.detail;
    if (d.file!==`course-close-${s.asof.replaceAll('-','')}-stocks.json.gz` || !crypto.subtle) throw new Error('缺少可核验的逐股文件');
    const response=await fetch(d.file);
    if (!response.ok) throw new Error('逐股文件暂不可用');
    const compressed=await response.arrayBuffer();
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',compressed)),b=>b.toString(16).padStart(2,'0')).join('');
    if (compressed.byteLength!==d.bytes || digest!==d.sha256) throw new Error('逐股文件校验不匹配');
    const content=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
    if (content.schema!==1 || content.asof!==s.asof || content.run_id!==s.training.run_id ||
        content.rows.length!==s.roster || new Set(content.rows.map(r=>r.code)).size!==s.roster) throw new Error('逐股文件与批次不一致');
    return content.rows.map(r=>({r,key:clean(r.code+r.name)}));
  }
  async function filter() {
    $('stock-error').hidden=true;
    if (!directory) {
      $('load-stocks').disabled=true; $('stock-count').textContent='读取逐股明细…';
      pending ||= fetchIndex(summary);
      try {directory=await pending;}
      catch (err) {
        pending=null;$('load-stocks').disabled=false;$('load-stocks').textContent='重试逐股明细';
        $('stock-count').textContent='明细不可用';$('stock-error').textContent=err.message;$('stock-error').hidden=false;return;
      }
      $('load-stocks').hidden=true;
    }
    const q=clean($('query').value), scope=$('scope').value;
    const conditions={all:()=>true,current:r=>r.status==='current',stale:r=>r.status==='stale',unavailable:r=>r.status==='unavailable',
      blocked:r=>r.training.status!=='latest',window:isWindow,estimate:hitCost};
    matches=directory.filter(x=>(!q || x.key.includes(q))&&conditions[scope](x.r));
    $('selected-stock').hidden=true;
    if (matches.length===1) details(matches[0].r,false);
    page=0;render();
  }
  $('load-stocks').addEventListener('click',filter);
  $('query').addEventListener('input',()=>{if (summary) filter();});
  $('scope').addEventListener('change',()=>{if (summary) filter();});
  $('previous').addEventListener('click',()=>{if (page>0) {page--;render();}});
  $('next').addEventListener('click',()=>{if ((page+1)*PAGE<matches.length) {page++;render();}});
  fetch('course-close-summary.json',{cache:'no-cache'}).then(r=>{
    if (!r.ok) throw new Error('收盘档案暂不可用');return r.json();
  }).then(data=>{
    if (data.schema!==1 || data.asof!==data.training.asof || data.training.stage!=='research_only' ||
        !data.training.verified.passed || data.training.verified.differences ||
        data.workbench.current+data.workbench.stale+data.workbench.unavailable!==data.roster) throw new Error('收盘核算批次校验失败');
    summary=data;show(data);
    const code=new URLSearchParams(location.search).get('code');
    if (/^\d{6}$/.test(code||'')) {$('query').value=code;filter();}
  }).catch(err=>{$('batch').textContent='档案不可用';$('error').textContent=err.message;$('error').hidden=false;});
})();
