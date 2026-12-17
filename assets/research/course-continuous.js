'use strict';
(() => {
  const $ = id => document.getElementById(id), n = new Intl.NumberFormat('zh-CN');
  const time = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const isoDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});
  const count = x => Number.isSafeInteger(x)&&x>=0?n.format(x):'—';
  const fraction = (a,b) => `${count(a)} / ${count(b)}`;
  const when = s => Number.isFinite(Date.parse(s)) ? time.format(new Date(s)) : '—';
  const pct = x => Number.isFinite(x) ? `${x.toFixed(2)}%` : '—';
  const age = s => (Date.now()-Date.parse(s))/1000;
  const fresh = (s, max) => age(s)>=-3&&age(s)<=max;
  const node = (tag, value) => {const item=document.createElement(tag);if(value!==undefined)item.textContent=value;return item;};
  const defs = (id, pairs) => $(id).replaceChildren(...pairs.map(([label,value,detail])=>{
    const group=node('div'), dd=node('dd',value);if(detail) dd.append(node('small',detail));group.append(node('dt',label),dd);return group;
  }));
  const line = (values) => {const r=node('tr');for(const item of values){const [text,sub]=Array.isArray(item)?item:[item];const td=node('td',text);if(sub)td.append(node('small',sub));r.append(td);}return r;};
  const fetchJSON = async path => {
    const response=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(6500)});
    if(!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  };
  const boardLabels={MAIN:'沪深主板',CHINEXT:'创业板',STAR:'科创板',BJ:'北交所'};
  const phases={waiting_close:'等待当日收盘日线确认',checking_close:'独立收盘核验',downloading:'同花顺原价与后复权取数',downloaded:'已收齐取数回执，等待核验',source_paused:'数据源暂缓，保留上次结果',retrying:'限速补核暂时失败的响应',retrying_transport:'定向补取传输失败的回执',reconciling:'逐股核对、追加并结算观察',waiting_content_retry:'等待数据源补齐后再取',checking_content:'核对缺日线的回执',content_retrying:'定向补取缺日期日线',pair_retrying:'成对补取原价和后复权日线',reconciling_retry:'逐股核验补取日线',fitting:'复训与独立排序对账',walking:'逐月验证与盘前名单封存',complete:'已完成本交易日复训',blocked:'本批次受阻，保留已核验结果',baseline_needed:'新年度历史基准待建立'};
  const policies={fixed_target:'固定达标率',rolling_target:'逐月达标率',rolling_cost:'逐月兼顾成本',rolling_loss:'逐月惩罚大亏损'};
  const models={pool:'全观察池',target:'达标率模型',cost_aware:'兼顾成本',loss_guard:'大亏损惩罚'};
  let bank=null, active=false, streamRows=[], timer, pending=false, condensedAt=0, missed=false;
  let verifiedMarket=null, lastMarketReview=0;

  function usableReceipt(receipt, total, at) {
    const end=Date.parse(receipt?.finishedAt), start=Date.parse(receipt?.startedAt);
    return receipt?.coverageVerified===true&&receipt.state==='completed'&&receipt.total===total&&
      Number.isSafeInteger(receipt.valid)&&receipt.valid>0&&Number.isSafeInteger(receipt.missing)&&
      receipt.missing>=0&&receipt.valid+receipt.missing===total&&start<=end&&
      end<=at+2000&&at-end<=300000&&isoDay.format(end)===isoDay.format(at);
  }

  function reviewedMarket(scan, coverage, quoteCounts, chip) {
    if(scan?.state!=='connected'||scan.quoteVerificationPending===true||!Array.isArray(scan.referenceOnlyCodes)||
        scan.done!==scan.total||scan.total!==coverage?.total||!Array.isArray(scan.missingCodes))return null;
    const codes=new Set(scan.missingCodes);
    if(codes.size!==scan.missingCodes.length||[...codes].some(code=>!/^\d{6}$/.test(code)))return null;
    const receipt={state:'completed',coverageVerified:true,startedAt:scan.startedAt,finishedAt:scan.finishedAt,
      valid:scan.cycleSuccess,total:scan.total,missing:codes.size,failedBatches:scan.failedBatches,codes:scan.missingCodes};
    const boards=Object.values(coverage.boards||{});
    if(quoteCounts?.quotes===receipt.valid&&Array.isArray(coverage.missingCodes)&&coverage.missingCodes.length===codes.size&&
        new Set(coverage.missingCodes).size===codes.size&&coverage.missingCodes.every(code=>codes.has(code))&&
        boards.every(row=>Number.isSafeInteger(row.total)&&Number.isSafeInteger(row.freshQuotes)&&
          row.freshQuotes>=0&&row.freshQuotes<=row.total)&&
        boards.reduce((sum,row)=>sum+row.total,0)===receipt.total&&
        boards.reduce((sum,row)=>sum+row.freshQuotes,0)===receipt.valid){
      receipt.boards=coverage.boards;
      receipt.chip=chip;
    }
    return receipt;
  }

  function market(s, progress, reviewed) {
    if(s.appId!=='macdgp' || !s.scan || !s.universeCoverage)throw new Error('unexpected_status');
    const c=s.universeCoverage, q=s.scan, d=s.dailyRefresh, at=Date.now();
    const valid=s.connected===true&&['connected','running'].includes(q.state);
    const label = !valid ? '行情连接受阻' : s.sessionActive ? '交易时段 · 接收监控' : `${s.session || '非交易时段'} · 行情连接正常`;
    if($('session').textContent!==label) $('session').textContent=label;
    active = Boolean(s.sessionActive);
    const choices=[reviewed, reviewedMarket(q,c,s.quoteCounts,s.chipModel), verifiedMarket, progress?.lastVerified];
    verifiedMarket=choices.filter(row=>usableReceipt(row,c.total,at))
      .sort((a,b)=>Date.parse(b.finishedAt)-Date.parse(a.finishedAt)||Number(!!b.boards)-Number(!!a.boards))[0]||null;
    const last=valid?verifiedMarket:null, chip=last?.chip;
    $('market-checked').textContent=`北京时间 ${when(new Date(at).toISOString())}`;
    $('market-count').textContent=fraction(last?.valid,c.total);
    const detail=q.state==='running'?`当前扫描 ${fraction(q.done,q.total)}`:
      !valid?'行情连接暂不可用':!last||Date.parse(q.finishedAt)>Date.parse(last.finishedAt)?'当前轮报价待核':null;
    $('market-note').textContent=[last&&`最近已核轮 ${when(last.finishedAt)} · 有效报价 ${count(last.valid)} 只 · 失败 ${count(last.failedBatches)} 批`,detail].filter(Boolean).join('。');
    defs('boards',last?.boards?Object.entries(boardLabels).map(([key,label])=>
      [label,fraction(last.boards[key]?.freshQuotes,last.boards[key]?.total)]):[]);
    const gaps=last?.quoteGaps;
    const gapCodes=gaps?.finishedAt===last?.finishedAt&&gaps?.missingCount===last?.missing?
      [...(gaps?.unknownCodes||[]),...(gaps?.verified||[]).map(row=>row.code)]:[];
    const codes=last?.codes||gapCodes;
    $('market-gaps').hidden=!(last?.missing>0);
    $('market-gaps').textContent=last?.missing>0?`该轮报价缺口 ${count(last.missing)} 只${codes.length?`：${codes.slice(0,10).join('、')}${codes.length>10||codes.length<last.missing?' 等':''}`:''}。`:'';
    $('workbench-daily').textContent=`工作台日线日期 ${s.dailyAsOf || '—'} · 档案刷新失败 ${fraction(d?.failures,d?.total)}`+
      (chip?` · 筹码估算可用 ${fraction(chip.available,chip.requested)}（未含盘中成交量）`:'');
  }

  async function loadMarket() {
    const [status,progress]=await Promise.all([fetchJSON('/api/status'),fetchJSON('/api/quote-scan').catch(()=>null)]);
    market(status,progress);
    const q=status.scan, at=Date.now();
    // The installed scanner can finish a new round without validating the rows.
    // Request a compact snapshot periodically when the already reviewed round ages out.
    if(status.connected!==true||q.state!=='connected'||q.quoteVerificationPending!==true||
        (verifiedMarket&&at-Date.parse(verifiedMarket.finishedAt)<30000)||at-lastMarketReview<15000)return;
    lastMarketReview=at;
    const meta=await fetchJSON('/api/snapshot?view=dashboard').then(value=>value.meta,()=>null);
    if(meta)market(status,progress,reviewedMarket(meta.monitor,meta.universeCoverage,meta.breadth,meta.chipModel));
  }

  function visibleMinutes() {
    const q=$('minute-search').value.trim().toLowerCase(),p=$('minute-period').value;
    const rows=streamRows.filter(s=>(!p||s.period===p)&&`${s.code} ${s.name}`.toLowerCase().includes(q));
    $('minutes').replaceChildren(...rows.map(s=>line([[s.code,s.name],s.period,s.closed_at?when(s.closed_at):'—',
      s.current?(s.rules_current?'闭合且规则已核':'闭合待核规则'):(s.closed_at?'上次闭合 / 非当前':'待数据')])));
    $('minute-empty').hidden=rows.length>0;
  }

  function minute(s) {
    if(s.schema!==1)throw new Error('unexpected_minute_status');
    const freshStatus=fresh(s.heartbeat_at,55)&&fresh(s.checked_at,35);
    const online=['waiting_session','session'].includes(s.state)&&freshStatus;
    $('minute-state').textContent=online?(s.state==='session'?'闭合采集中':'采集在线 · 等待连续交易'):
      s.state==='disk_paused'&&freshStatus?'磁盘空间不足 · 暂停采集':'采集状态不可用或已过期';
    streamRows=Array.isArray(s.streams)?s.streams.map(x=>({...x,current:online&&x.current&&isoDay.format(new Date())===x.closed_at?.slice(0,10)&&fresh(x.closed_at,Number(x.period[0])*60+5)})):[];
    defs('minute-values',['1m','5m'].map(p=>[p==='1m'?'1 分钟当前闭合':'5 分钟当前闭合',fraction(online?streamRows.filter(x=>x.period===p&&x.current).length:null,s.coverage?.[p]?.requested)]).concat([
      ['新闭合归档',count(s.forward_bars),'采集启用以来'],['历史基线',count(s.baseline_bars),'不计实时样本']
    ]));
    $('minute-note').textContent=`采集心跳 ${when(s.heartbeat_at)} · 独立抽样范围，不统计为全市场分钟覆盖。`;
    $('minute-details').hidden=!streamRows.length;
    if($('minute-details').open) visibleMinutes();
  }

  function liveTraining(s) {
    const labels={starting:'恢复模型中',waiting_session:'在线 · 等待交易',checking_archives:'核对收盘归档',
      checking_closed_windows:'核对已到期窗口',waiting_maturity:'盘中在线 · 等待标签到期',stopped:'已停止',complete_research_only:'已完成归档复训'};
    const supported=s?.version==='course-live-training-v1'&&s.model_scope==='shadow_research'&&
      s.publishedProbability===null&&s.executionAllowed===false&&Number.isSafeInteger(s.observed)&&
      Number.isSafeInteger(s.fitted)&&s.observed>=s.fitted&&s.fitted>=0;
    const online=supported&&fresh(s.heartbeat_at,150)&&Object.hasOwn(labels,s.phase);
    const current=online&&s.asof===isoDay.format(new Date());
    $('live-training-state').textContent=online?labels[s.phase]:supported?'心跳未更新':'训练状态暂不可用';
    defs('live-training-values',[
      ['累计已核窗口',count(supported?s.observed:null),supported?`1 分钟 ${count(s.by_period?.['1m'])} · 5 分钟 ${count(s.by_period?.['5m'])}`:''],
      ['累计入训',count(supported?s.fitted:null),supported?'按个股、周期和时长去除重叠':'' ],
      ['今日入训',count(current?s.today_fitted:null)],['等待结算',count(current?s.pending:null)]
    ]);
    $('live-training-note').textContent=supported?[
      `训练心跳 ${when(s.heartbeat_at)}`,`最新拟合 ${when(s.last_fit_at)}`,
      s.compute==='cuda'?'CUDA 与 CPU 已对账':s.compute==='cpu'?'CPU 拟合':null,
      `前瞻评估 ${count(s.forward_checks)} 条`, '研究模型'
    ].filter(Boolean).join(' · '):'';
  }

  function batch(s) {
    if(!s.audit?.passed||s.audit.differences!==0||!/^course-latest-20\d{6}-v\d+$/.test(s.run_id) ||
       s.run_id.slice(14,22)!==s.asof?.replaceAll('-','')) throw new Error('unaudited_batch');
    if(bank?.run_id!==s.run_id) {
      $('walk-details').hidden=true;
      $('forward-table').hidden=true;
      $('forward-updated').textContent='';
      $('forward-note').textContent='正在读取同批次结算记录。';
    }
    bank=s;
    defs('training-values',[['核验行情截止',s.asof],['截止日逐股覆盖',fraction(s.coverage.latest,s.roster)],
      ['最新拟合股票日',count(s.fits.latest.days)],['最近已知结果',s.fits.latest.through_exit,`最后拟合信号 ${s.fits.latest.through_signal}`]]);
    $('training-link').href='course-latest.html?run='+encodeURIComponent(s.run_id);
  }

  function stage(s) {
    const checkingStocks=['reconciling','reconciling_retry'].includes(s.phase);
    const unit=checkingStocks?'只':'份回执';
    const detail=Number.isSafeInteger(s.done)&&Number.isSafeInteger(s.total)?`${fraction(s.done,s.total)} ${unit}`:'';
    const covered=Number.isSafeInteger(s.latest)&&Number.isSafeInteger(s.roster)?`${checkingStocks?'本轮已核到当日':'当日覆盖'} ${fraction(s.latest,s.roster)}`:'';
    const received=s.phase==='retrying_transport'&&Number.isSafeInteger(s.accepted_http)?`收到正文 ${count(s.accepted_http)} 份`:'';
    const resume=s.phase==='waiting_content_retry'&&s.retry_after?`可补取时间 ${when(s.retry_after)}`:'';
    const dead=s.updated_at&&age(s.updated_at)>600&&['checking_close','downloading','retrying','retrying_transport','reconciling','checking_content','content_retrying','pair_retrying','reconciling_retry','fitting','walking'].includes(s.phase);
    $('stage').textContent=[`${s.asof||''} ${dead?'状态未更新，待核实':phases[s.phase]||'状态待核验'}`.trim(),detail,received,covered,resume,s.reason,when(s.updated_at)].filter(Boolean).join(' · ');
  }

  function compare(s) {
    if(s.run_id!==bank?.run_id || s.asof!==bank.asof || !s.independent?.passed) throw new Error('walk_not_current');
    $('walk-note').textContent=`${s.start} 至 ${s.asof}；${s.independent.monthly_refits} 个月的权重仅使用当时已结算数据。双倍成本均值按股去除重叠持仓。`;
    $('walk').replaceChildren(...Object.entries(policies).map(([k,label])=>{
      const row=s.metrics[k]; return line([label,[pct(row.target_rate_pct),fraction(row.target,row.closed)],pct(row.control_target_pct),pct(row.nonoverlap_double_mean_pct)]);
    }));
    $('walk-details').hidden=false;
  }

  function forward(s) {
    if(s.run_id!==bank?.run_id || s.asof!==bank.asof || s.research_only!==true)throw new Error('forward_not_current');
    $('forward-updated').textContent=`用 ${s.asof} 日线核验`;
    $('forward-note').textContent=`封存 ${count(s.total_batches)} 批。次交易日开盘观察入场，持有 7 个交易日；未到可核验退出日不计入收益。`;
    $('forward').replaceChildren(...s.batches.flatMap(b=>Object.entries(models).map(([key,label],i)=>{
      const r=b.outcome[key];
      const cost = r.double_n ? `双倍成本 ${pct(r.double_mean_pct)} · ${count(r.double_n)} 条` : null;
      const row=line([[i?'':b.signal_date,i?null:`封存 ${when(b.sealed_at)}${b.earliest_exit?` · 最早退出 ${b.earliest_exit}`:''}`],
        [label,cost],[fraction(r.closed,r.total),r.closed?`达 5%：${fraction(r.target,r.closed)}`:null],
        [r.pending_window?`未到窗口 ${count(r.pending_window)}`:`待退出 ${count(r.exit_pending)} · 缺口 ${count(r.missing)}`,
          r.not_entered?`未入场 ${count(r.not_entered)}`:null]]);
      if(!i)row.className='batch-start';
      return row;
    })));
    $('forward-table').hidden=!s.batches.length;
  }

  async function loadResearch() {
    try {
      await fetchJSON('course-latest-summary.json').then(batch);
      await Promise.allSettled([
        fetchJSON(`${bank.run_id}-walk.json`).then(compare).catch(()=>{$('walk-details').hidden=true;}),
        fetchJSON(`${bank.run_id}-forward.json`).then(forward).catch(()=>{$('forward-table').hidden=true;$('forward-updated').textContent='';$('forward-note').textContent='尚无同批次结算记录。';})
      ]);
    } catch { throw new Error('research_archive_unavailable'); }
  }

  $('minute-search').addEventListener('input',visibleMinutes);
  $('minute-period').addEventListener('change',visibleMinutes);
  $('minute-details').addEventListener('toggle',()=>{if($('minute-details').open)visibleMinutes();});
  async function poll() {
    if(pending||document.hidden)return;
    pending=true;
    try {
      const current=loadMarket().catch(()=>{
        active=false;$('session').textContent='工作台状态不可用';$('market-count').textContent='—';
        $('market-checked').textContent='';$('market-note').textContent='等待状态接口恢复';$('market-gaps').hidden=true;
        $('boards').replaceChildren();$('workbench-daily').textContent='';
      });
      const sample=fetchJSON('course-continuous-minute.json').then(minute).catch(()=>minute({schema:1,state:'unavailable'}));
      const learning=fetchJSON('course-live-training-status.json').then(liveTraining).catch(()=>liveTraining(null));
      const job=fetchJSON('course-continuous-progress.json').then(s=>{
        stage(s);
        if(s.phase==='complete'&&s.asof!==bank?.asof)condensedAt=0;
      }).catch(()=>{$('stage').textContent='复训任务状态暂不可用';});
      const research=async()=>{
        let loadedRun=null;
        if(!condensedAt||Date.now()-condensedAt>=60000) {
          loadedRun=loadResearch().then(()=>true,()=>false);
          condensedAt=Date.now();
        }
        await job;
        if(!loadedRun&&!condensedAt){
          loadedRun=loadResearch().then(()=>true,()=>false);
          condensedAt=Date.now();
        }
        if(loadedRun&&!(await loadedRun)) $('stage').textContent+=' · 核验存档暂不可用';
      };
      await Promise.allSettled([current,sample,learning,research()]);
    } finally {
      pending=false;
      if(!document.hidden){clearTimeout(timer);timer=setTimeout(poll,missed?0:active?10000:15000);}
      missed=false;
    }
  }
  document.addEventListener('visibilitychange',()=>{
    clearTimeout(timer);
    if(!document.hidden){if(pending)missed=true;else poll();}
  });
  poll();
})();
