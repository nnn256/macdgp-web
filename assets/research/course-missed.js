(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const formatters=new Map();
  const fmt = (v,d=0) => {
    if(v==null || !Number.isFinite(Number(v)))return '—';
    if(!formatters.has(d))formatters.set(d,new Intl.NumberFormat('zh-CN',{minimumFractionDigits:d,maximumFractionDigits:d}));
    return formatters.get(d).format(Number(v));
  };
  const pct = v => v == null ? '—' : `${fmt(v,2)}%`;
  const pp = v => v == null ? '—' : `${v>0?'+':''}${fmt(v,2)} pp`;
  const states = {closed:'已闭合',waiting_entry:'等待入场',waiting_horizon:'未满持有期',entry_no_bar:'入场日无 K 线',entry_raw_missing:'缺少入场原价',entry_open_risk_rejected:'开盘执行风险门受阻',entry_lot_insufficient:'预算不足最小手数',exit_raw_missing:'缺少退出原价',exit_blocked:'退出受阻'};
  const foldNames = {train:'发现段',validation:'筛选段',test:'后段历史',purged:'跨段隔离'};
  let catalog, summary, stocks=[], selected=null, stockPage=0, recordPage=0, requestId=0, ready=false, loading=false;
  let filtered=[], exportRows=[], selectedRecords=[];
  let dailyClose=null,dailyCloseBusy=false,dailyCloseTimer=null;
  let stockController=null,progressTimer=null,progressBusy=false,progressTerminal=false,searchTimer=null;
  const stockByCode=new Map(),recordsCache=new WeakMap();
  const loader=MissedData.createLoader({maxEntries:8,
    digest:async buffer=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',buffer))].map(v=>v.toString(16).padStart(2,'0')).join(''),
    decode:async buffer=>JSON.parse(await new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))).text())});
  const pageSize=10, recordSize=25;
  const params=new URLSearchParams(location.search);
  let desiredCode=/^\d{6}$/.test(params.get('code')||'')?params.get('code'):'002579';
  async function json(path) {
    const r=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(20000)});
    if(!r.ok) throw new Error(`读取研究结果失败（HTTP ${r.status}）`);
    return r.json();
  }
  async function packed(path,descriptor,options) {
    if(!crypto.subtle || !window.DecompressionStream) throw new Error('请使用新版 Edge 或 Chrome 读取研究档案。');
    return loader.load(path,descriptor,options||{signal:AbortSignal.timeout(30000)});
  }
  const signalLabels = bits => bits==null?'尚无可判定观察日':summary.signals.filter((s,i)=>bits&(1<<i)).map(s=>s.name).join(' / ') || '六类均未出现';
  const reasonLabels = bits => bits==null?'尚无可判定观察日':summary.reasons.filter((s,i)=>bits&(1<<i)).map(s=>s.name).join(' / ') || '原主规则命中';
  function metrics(id,items) { $(id).innerHTML=items.map(([k,v])=>`<div class="summary-item">${esc(k)}<b>${esc(v)}</b></div>`).join(''); }
  function table(headers,rows) { return rows.length?`<table><thead><tr>${headers.map(h=>`<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr>${row.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`:'<p class="empty">此条件下没有可展示记录；数据缺失未填为零。</p>'; }
  function renderDailyStock() {
    const line=$('daily-close-stock');line.hidden=!dailyClose;
    if(!dailyClose)return;
    const code=desiredCode,row=dailyClose.rows[code],gap=dailyClose.exceptions[code];
    const name=stockByCode.get(code)?.name;
    const ident=name?`${code} ${name}`:code;
    if(gap) line.textContent=`${ident} · 未核验至 ${dailyClose.asof}${gap[0]?` · 最近可核到 ${gap[0]}`:''}`;
    else if(!row) line.textContent=`${ident} · 无当日漏选样本记录。`;
    else {
      const [bits,ready,winner,age,ratio]=row;
      const labels=dailyClose.signals.filter((_,i)=>bits&(1<<i));
      const features=[`金叉年龄 ${age<0?'—':fmt(age)+' 日'}`,`量比 ${ratio==null?'—':fmt(ratio,2)}`,
        ready?`估算获利 ${pct(winner)}`:'筹码质量待核'];
      line.textContent=`${ident} · 原主规则未命中 · ${labels.join(' / ')||'六类特征均未出现'} · ${features.join(' · ')} · 7 日结果待结算`;
    }
  }
  async function loadDailyClose() {
    if(dailyCloseBusy||document.hidden)return;
    clearTimeout(dailyCloseTimer);dailyCloseBusy=true;
    try {
      const s=await json('course-latest-summary.json');
      const match=/^course-latest-(\d{8})-v[1-9]\d*$/.exec(s.run_id);
      if(!match||s.asof.replaceAll('-','')!==match[1]||s.audit?.passed!==true||s.audit.differences!==0)throw new Error();
      if(dailyClose?.run_id!==s.run_id){
        const d=await json(`${s.run_id}-missed-close.json`);
        if(d.schema!==1||d.run_id!==s.run_id||d.asof!==s.asof||d.coverage!==s.coverage.latest||d.roster!==s.roster||
           d.future_outcome!=='pending_window'||d.signals?.length!==6||Object.keys(d.rows).length!==d.observation_rows)throw new Error();
        dailyClose=d;
        $('daily-close-date').textContent=d.asof;
        $('daily-close-metrics').hidden=false;
        metrics('daily-close-metrics',[['核验到收盘日',`${fmt(d.coverage)} / ${fmt(d.roster)} 只`],
          ['当日原规则未命中样本',`${fmt(d.observation_rows)} 只`],['出现至少一类研究特征',`${fmt(d.signal_rows)} 只`]]);
      }
      $('daily-close-status').textContent=`收盘核验批次 · ${dailyClose.checked_at.slice(0,19).replace('T',' ')} 对账完成 · 当日样本仍待结算`;
      renderDailyStock();
    } catch {
      $('daily-close-status').textContent=dailyClose?`保留 ${dailyClose.asof} 已核验收盘；最新记录暂不可用。`:'尚无可用的收盘漏选观察。';
      if(!dailyClose)$('daily-close-date').textContent='待核';
    } finally {dailyCloseBusy=false;if(!document.hidden)dailyCloseTimer=setTimeout(loadDailyClose,30000);}
  }
  async function progress() {
    if(progressBusy || document.hidden)return;
    progressBusy=true;clearTimeout(progressTimer);
    try {
      const p=await json('course-missed-progress.json');
      const phases={running:'全市场计算中',summarizing:'分段汇总中',awaiting_audit:'等待独立对账',auditing:'逐股独立对账中',complete:'计算与对账完成',failed:'计算出现错误'};
      $('phase').textContent=phases[p.phase]||'正在处理';
      $('progress-message').textContent=p.message;
      const auditing=p.phase==='auditing', done=auditing?p.audit_done:p.done, total=auditing?p.audit_total:p.total;
      const percent=total?Math.min(100,done/total*100):0;
      $('progress-bar').style.width=`${percent}%`; $('progress').setAttribute('aria-valuenow',String(Math.round(percent)));
      $('progress-note').textContent=`${auditing?'独立对账':'逐股处理'} ${fmt(done)} / ${fmt(total)} · 有源 ${fmt(p.passed)} · 来源受阻 ${fmt(p.source_blocked)} · 新计算错误 ${fmt(p.failed)}${auditing?` · 对账差异 ${fmt(p.audit_errors)}`:''} · 数据截至 ${p.asof} · 更新 ${p.updated_at}`;
      progressTerminal=p.phase==='complete'||p.phase==='failed';
      if(p.phase==='complete' && p.audit_passed && !ready && !loading) void loadResults();
    } catch(error) { $('phase').textContent='暂未连接'; $('progress-message').textContent=error.message; }
    finally{progressBusy=false;if(!progressTerminal&&!document.hidden)progressTimer=setTimeout(progress,3000);}
  }
  function hypothesisTable() {
    const folds=summary.folds;
    const rows=summary.signals.map((spec,i)=>{
      const a=folds[0].hypotheses[i],b=folds[1].hypotheses[i],c=folds[2].hypotheses[i];
      const screened=summary.selection.screened[i].screen_passed, chosen=summary.selection.selected===spec.id;
      const stage=chosen?(summary.selected_survived_test?'后段条件仍为正；待前瞻':'后段未通过'):screened?'筛选段通过；未选为主项':'筛选段未通过';
      return [`<span class="signal-name"><strong>${esc(spec.name)}</strong><small>${esc(stage)}</small></span>`,
        `${pct(a.target_rate_pct)}<small>${fmt(a.n)} 股票日</small>`,`${pct(b.target_rate_pct)}<small>${fmt(b.n)} 股票日</small>`,
        `${pct(c.target_rate_pct)}<small>${fmt(c.n)} 股票日</small>`,
        `<span class="${MissedData.tone(c.target_lift_pp)} signal-value">${pp(c.target_lift_pp)}</span><small>对照 ${pct(c.matched_control_target_pct)} · 匹配 ${fmt(c.matched_n)} 股票日</small>`,
        `${pct(c.nonoverlap.double_mean_pct)}<small>${fmt(c.nonoverlap.n)} 笔 / 有双成本 ${fmt(c.nonoverlap.double_n)}</small>`,
        `${pct(c.false_target_pct)}<small>净亏 / 持平 ${pct(c.loss_rate_pct)}</small>`];
    });
    $('hypotheses').innerHTML=table(['固定研究假设','发现段 ≥5%','筛选段 ≥5%','后段 ≥5%','后段目标率对照提升','后段非重叠双成本均值','后段未达目标率'],rows);
    $('signal-definitions').innerHTML=summary.signals.map(s=>`<p><b>${esc(s.name)}</b>：${esc(s.definition)}</p>`).join('');
  }
  function reasonTable() {
    const fold=summary.folds.find(f=>f.fold===$('reason-fold').value);
    const n=fold.reasons.reduce((s,r)=>s+r.target,0);
    $('reasons').innerHTML=table(['固定主因','闭合未命中股票日','其中净收益 >0','其中净收益 ≥5%','占该段漏选目标比例'],fold.reasons.map(r=>{
      const share=n?r.target/n*100:0;
      const name=summary.reasons.find(x=>x.id===r.reason)?.name||r.reason;
      return [esc(name),fmt(r.n),fmt(r.positive),fmt(r.target),`<span class="reason-bar" style="width:${Math.max(0,Math.min(130,share*1.3))}px"></span>${pct(share)}`];
    }));
  }
  async function loadResults() {
    if(loading)return;
    loading=true; $('error').hidden=true;
    try {
      const r=await fetch('missed/browser-catalog.json',{cache:'no-store',signal:AbortSignal.timeout(20000)});
      let nextCatalog;
      if(r.status===404)nextCatalog=await json('missed/catalog.json');
      else if(!r.ok)throw Error(`读取研究目录失败（HTTP ${r.status}）`);
      else nextCatalog=await r.json();
      if(!nextCatalog.verification?.passed) throw new Error('最终独立对账尚未通过。');
      const descriptor=nextCatalog.browser_index||nextCatalog.index;
      const [s,index]=await Promise.all([packed(`missed/${nextCatalog.summary.file}`,nextCatalog.summary),packed(`missed/${descriptor.file}`,descriptor)]);
      if(s.run_id!==nextCatalog.run_id || index.run_id!==nextCatalog.run_id || s.asof!==nextCatalog.asof || index.asof!==nextCatalog.asof || index.stocks.length!==nextCatalog.total) throw new Error('批次身份不一致，未展示结果。');
      catalog=nextCatalog;
      summary=s; stocks=index.stocks; ready=true;stockByCode.clear();
      for(const stock of stocks){stock.searchText=`${stock.code} ${stock.name}`.toLocaleLowerCase();stockByCode.set(stock.code,stock);}
      metrics('overview',[['全市场有源股票',`${fmt(s.passed)} / ${fmt(s.total)} 只`],['未命中但净收益 >0',`${fmt(s.missed_positive)} 股票日`],['未命中且净收益 ≥5%',`${fmt(s.missed_target)} 股票日`],['生产规则自动更改','0 项']]);
      const chosen=s.signals.find(x=>x.id===s.selection.selected);
      $('verdict').textContent=chosen?`前两段选中的研究假设：${chosen.name}。${s.selected_survived_test?'后段关联和非重叠双成本结果仍为正，须新增未来数据验证。':'在后段未同时通过对照提升和非重叠双成本检查，暂不加入生产规则。'}`:'六类假设都未同时通过发现段与筛选段的固定证据要求，暂不加入生产规则。未命中但上涨的反例已完整保留，可逐股检索。';
      hypothesisTable(); reasonTable();
      const boards=[...new Set(stocks.map(r=>r.board))];
      $('board').innerHTML='<option value="all">全部板块</option>'+boards.map(b=>`<option value="${esc(b)}">${esc(b)}</option>`).join('');
      for(const id of ['signal','latest-signal']){
        for(const option of [...$(id).options])if(/^\d+$/.test(option.value))option.remove();
        $(id).insertAdjacentHTML('beforeend',s.signals.map((v,i)=>`<option value="${i}">${esc(v.name)}</option>`).join(''));
      }
      $('index-note').textContent=`固定历史批次 · 日线截至 ${catalog.asof} · ${fmt(s.source_blocked)} 只来源受阻单列。数量均为全期统计；截止日特征未通过盈利证据要求，不是实时买入提示。实时报价在主工作台更新。`;
      $('audit-note').textContent=`最终独立对账：${catalog.verified_at}；重算 ${fmt(catalog.verification.labels_recomputed)} 个逐日执行标签，核对 ${fmt(catalog.verification.packets_checked)} 只查询分包、${fmt(catalog.verification.source_receipts_checked)} 份年度原文回执。`;
      $('from').max=catalog.asof; $('to').max=catalog.asof;
      $('results').hidden=false; renderStocks();
      $('full-report').hidden=false;
      // A manual directory refresh must also re-check the selected packet identity.
      stockController?.abort();requestId++;selected=null;$('detail').setAttribute('aria-busy','false');
      await selectStock(stocks.some(r=>r.code===desiredCode)?desiredCode:stocks[0].code);
    } catch(error) { ready=false; $('error').textContent=error.message; $('error').hidden=false; }
    finally { loading=false; }
  }
  function renderStocks() {
    const q=$('query').value.trim().toLocaleLowerCase(),board=$('board').value,scope=$('stock-scope').value,signal=$('latest-signal').value;
    filtered=stocks.filter(s=>(!q||s.searchText.includes(q))&&(board==='all'||s.board===board)&&
      (scope==='all'||scope==='blocked'&&s.status==='source_blocked'||scope==='missed'&&s.missed_positive>0||scope==='latest'&&s.last_date===catalog.asof&&s.latest_bits>0)&&
      (signal==='all'||s.last_date===catalog.asof&&!!(s.latest_bits&(1<<Number(signal)))));
    const pages=Math.max(1,Math.ceil(filtered.length/pageSize));stockPage=Math.min(stockPage,pages-1);
    $('stock-count').textContent=`${fmt(filtered.length)} 只`;
    $('stock-list').innerHTML=filtered.slice(stockPage*pageSize,(stockPage+1)*pageSize).map(s=>`<button type="button" class="stock-row" data-code="${s.code}" aria-pressed="${selected?.code===s.code}"><span class="stock-line"><span><span class="stock-code">${s.code}</span><strong>${esc(s.name)}</strong></span><span class="stock-state ${s.status==='source_blocked'?'blocked':''}">${s.status==='source_blocked'?'来源受阻':!s.eligible_days?'预热不足':`漏选 ≥5% ${fmt(s.missed_target)} 股票日`}</span></span><small>${esc(s.board)} · ${s.status==='source_blocked'?'不能判断信号':!s.eligible_days?`历史 ${fmt(s.rows)} 根 / 需 120 根`:`全期可研究 ${fmt(s.eligible_days)} 股票日`}</small></button>`).join('')||'<p class="empty">没有匹配股票，请调整检索条件。</p>';
    $('stock-page').textContent=`${stockPage+1} / ${pages}`;$('stock-prev').disabled=stockPage<=0;$('stock-next').disabled=stockPage>=pages-1;
  }
  async function selectStock(code) {
    if(!/^\d{6}$/.test(code)) return;
    const meta=stockByCode.get(code);if(!meta)return;
    if(selected?.code===code)return;
    if(desiredCode===code&&$('detail').getAttribute('aria-busy')==='true')return;
    stockController?.abort();stockController=new AbortController();
    const ticket=++requestId;selected=null;desiredCode=code;selectedRecords=[];exportRows=[];
    renderDailyStock();
    $('detail').setAttribute('aria-busy','true');$('detail-tools').hidden=true;$('latest-note').hidden=true;
    $('stock-title').textContent=`${code} ${meta.name}`;$('stock-badge').textContent='校验分包中';$('stock-metrics').innerHTML='';
    $('stock-note').textContent='正在按代码读取实际研究样本…';
    $('history-link').href=`course-history.html?run=branch-20261126&code=${code}`;
    if ($('stock-journal')) $('stock-journal').href=`course-research-journal.html?run=${encodeURIComponent(catalog.run_id)}&code=${code}#notes`;
    try {
      const value=await packed(`missed/${catalog.run_id}/stocks/${code}.json.gz`,meta.packet,{signal:AbortSignal.any([stockController.signal,AbortSignal.timeout(30000)])});
      if(ticket!==requestId)return;
      if(value.code!==code||value.run_id!==catalog.run_id||value.asof!==catalog.asof)throw new Error('个股身份不一致。');
      selected=value;recordPage=0;
      const blocked=value.status==='source_blocked';
      const latest=MissedData.latestState(value,catalog.asof);
      $('stock-badge').textContent=blocked?'数据受阻':latest==='warmup'?'预热不足':'数据与计算已核验';
      $('stock-note').textContent=blocked?`${value.error_label}；尚不能归为没有信号或零收益。`:`${value.board} · 固定截止 ${value.asof} · 实际末根 ${value.last_date} · 核验指数据和计算一致，盈利证据另看上表。`;
      metrics('stock-metrics',blocked?[]:[['全期可研究股票日',fmt(value.eligible_days)],['全期闭合执行标签',fmt(value.closed_days)],['全期未命中但净收益 >0',fmt(value.missed_positive)],['全期未命中且净收益 ≥5%',fmt(value.missed_target)]]);
      $('latest-note').hidden=blocked;
      if(!blocked)$('latest-note').textContent=latest==='warmup'?`历史仅 ${fmt(value.rows)} 根，尚未达到 120 根预热要求，不能判定主规则或六类研究特征。`:`末根 ${value.last_date}：${value.latest_main_hit?'原主规则命中':`原主规则未命中（${reasonLabels(value.latest_reason_bits)}）`}。研究特征：${signalLabels(value.latest_bits)}。${latest==='current'?'该时点尚无完整后续 7 日标签，等待结果。':'末根滞后，不当作截止日的新信号。'}`;
      $('detail-tools').hidden=blocked;
      if(!blocked){
        if(!recordsCache.has(value))recordsCache.set(value,MissedData.records(value));
        selectedRecords=recordsCache.get(value);renderRecords();
      }
      renderStocks();
      const url=new URL(location.href);url.search=new URLSearchParams({code}).toString();history.replaceState(null,'',url);
      performance.mark('missed-stock-ready',{detail:{code}});
    }catch(error){if(ticket===requestId&&error.name!=='AbortError'){$('stock-badge').textContent='读取失败';$('stock-note').textContent=error.message;}}
    finally{if(ticket===requestId)$('detail').setAttribute('aria-busy','false');}
  }
  function renderRecords() {
    if(!selected)return;
    const from=$('from').value,to=$('to').value,outcome=$('outcome').value,signal=$('signal').value,fold=$('fold').value;
    const invalid=!!(from&&to&&from>to)||!!(from&&from>catalog.asof)||!!(to&&to>catalog.asof);
    $('date-error').hidden=!invalid;$('date-error').textContent=from&&to&&from>to?'起始日期不能晚于结束日期。':`本批数据截至 ${catalog.asof}。`;
    const rows=selectedRecords.filter(r=>!invalid&&(!from||r.date>=from)&&(!to||r.date<=to)&&(fold==='all'||r.fold===fold)&&
      (signal==='all'||signal==='none'&&r.candidate_bits===0||signal!=='none'&&!!(r.candidate_bits&(1<<Number(signal))))&&
      (outcome==='all'||outcome==='target'&&!r.main_hit&&r.target===true||outcome==='positive'&&!r.main_hit&&r.net_pct>0||outcome==='control'&&!r.main_hit&&r.status==='closed'&&r.target===false||outcome==='original'&&r.main_hit||outcome==='unclosed'&&r.status!=='closed'));
    exportRows=rows;
    const pages=Math.max(1,Math.ceil(rows.length/recordSize));recordPage=Math.min(recordPage,pages-1);
    $('record-note').textContent=`筛选 ${fmt(rows.length)} / 全期 ${fmt(selected.eligible_days)} 股票日 · 当前按观察日筛选；收益是后续执行结果，未闭合显示“—”。`;
    $('records').innerHTML=table(['观察日','历史分段','原主规则','上涨前的研究特征','全部未通过条件','估算获利 / 金叉年龄','进入 → 退出','7 日净收益','双成本净收益','执行状态'],rows.slice(recordPage*recordSize,(recordPage+1)*recordSize).map(r=>[
      esc(r.date),esc(foldNames[r.fold]),r.main_hit?'命中':'未命中',`<span class="wrap">${esc(signalLabels(r.candidate_bits))}</span>`,
      `<span class="wrap">${esc(reasonLabels(r.reason_bits))}</span>`,`${pct(r.winner_pct)} / ${r.cross_age>=0?fmt(r.cross_age):'未记录'}`,
      `${esc(r.entry_date||'—')} → ${esc(r.exit_date||'—')}`,`<span class="${MissedData.tone(r.net_pct)}">${pct(r.net_pct)}</span>`,pct(r.double_net_pct),esc(states[r.status]||r.status)
    ]));
    $('record-page').textContent=`${recordPage+1} / ${pages}`;$('record-prev').disabled=recordPage<=0;$('record-next').disabled=recordPage>=pages-1;$('export').disabled=!rows.length;
  }
  function exportCSV() {
    const headers=['股票代码','股票名称','信号观察日','分段','原主规则命中','研究特征','未通过条件','估算获利%','金叉年龄','进入日期','退出日期','净收益%','双成本净收益%','执行状态'];
    const cell=v=>`"${String(v??'').replace(/^[=+@\t\r]/,"'$&").replace(/"/g,'""')}"`;
    const rows=exportRows.map(r=>[selected.code,selected.name,r.date,foldNames[r.fold],r.main_hit?'是':'否',signalLabels(r.candidate_bits),reasonLabels(r.reason_bits),r.winner_pct,r.cross_age,r.entry_date,r.exit_date,r.net_pct,r.double_net_pct,states[r.status]||r.status]);
    const text='\uFEFF'+[headers,...rows].map(row=>row.map(cell).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=`漏选研究-${selected.code}-${catalog.asof}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  $('reason-fold').addEventListener('change',()=>summary&&reasonTable());
  for(const id of ['query','board','stock-scope','latest-signal'])$(id).addEventListener(id==='query'?'input':'change',()=>{
    clearTimeout(searchTimer);stockPage=0;
    if(id==='query'&&!/^\d{6}$/.test($('query').value.trim()))searchTimer=setTimeout(()=>ready&&renderStocks(),100);
    else if(ready)renderStocks();
  });
  $('stock-list').addEventListener('click',e=>{const button=e.target.closest('[data-code]');if(button)selectStock(button.dataset.code);});
  $('stock-prev').addEventListener('click',()=>{stockPage--;renderStocks();});$('stock-next').addEventListener('click',()=>{stockPage++;renderStocks();});
  for(const id of ['outcome','signal','fold','from','to'])$(id).addEventListener('change',()=>{recordPage=0;renderRecords();});
  $('record-prev').addEventListener('click',()=>{recordPage--;renderRecords();});$('record-next').addEventListener('click',()=>{recordPage++;renderRecords();});
  $('reset-detail').addEventListener('click',()=>{$('outcome').value='target';$('signal').value='all';$('fold').value='all';$('from').value='';$('to').value='';recordPage=0;renderRecords();});
  $('export').addEventListener('click',exportCSV);
  $('refresh-results').addEventListener('click',()=>{progressTerminal=false;void progress();void loadResults();void loadDailyClose();});
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){clearTimeout(progressTimer);clearTimeout(dailyCloseTimer);}
    else {if(!progressTerminal)void progress();void loadDailyClose();}
  });
  void progress();void loadResults();void loadDailyClose();
})();
