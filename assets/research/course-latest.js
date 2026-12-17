'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const labels = {target:'达标率模型', cost_aware:'成本兼顾', loss_guard:'大亏损惩罚', trend_baseline:'趋势基线'};
  const states = {latest:'已核对截止日', through_intermediate:'只更新到上一交易日', prior_only:'沿用已核验旧档', history_blocked:'正式历史受阻'};
  const sources = {matched_tencent:'腾讯收盘价一致', matched_tdx_and_tencent:'腾讯收盘价及通达信原价一致', matched_tdx:'通达信原价一致'};
  const nf = new Intl.NumberFormat('zh-CN');
  const integer = (n) => nf.format(n);
  const percent = (n) => Number.isFinite(n) ? `${n.toFixed(2)}%` : '—';
  const seconds = (n, digits=2) => `${n.toFixed(digits)} 秒`;
  const normalize = (text) => text.toLowerCase().replace(/\s/g,'');
  const el = (tag, text) => { const element = document.createElement(tag); if (text !== undefined) element.textContent=text; return element; };
  const cell = (tr,main,sub,tag='td') => {
    const td=el(tag);td.append(el('strong',main));if(sub)td.append(el('small',sub));tr.append(td);return td;
  };
  function def(parent, name, text) {
    const group=el('div');group.append(el('dt',name),el('dd',text));$(parent).append(group);
  }
  function annotateRow(row) { return {row, query:normalize(row[0]+row[1])}; }
  async function getIndex(summary) {
    const d=summary.deep_index;
    if (!/^course-latest-\d{8}-v\d+-stocks\.json\.gz$/.test(d.file)) throw new Error('分包名称不匹配');
    const res=await fetch(d.file,{cache:'default'});
    if (!res.ok) throw new Error(`行情核验索引暂不可用 (${res.status})`);
    const bytes=await res.arrayBuffer();
    if (bytes.byteLength!==d.bytes) throw new Error('分包长度不匹配');
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    if (digest!==d.sha256) throw new Error('分包校验不一致');
    const data=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
    if (data.run_id!==summary.run_id || data.asof!==summary.asof || data.stocks.length!==summary.roster ||
        data.fields.join(',')!=='code,name,board,last,status,reason,updated_days,independent_close') throw new Error('分包批次不匹配');
    return data.stocks.map(annotateRow);
  }
  function stocks(summary) {
    const errors=summary.exception_rows.map(annotateRow);
    let pending, ticket=0, page=0, filtered=[];
    const size=25;
    const field=$('query'), scope=$('scope');
    function render() {
      const body=$('stocks-body'), fragment=document.createDocumentFragment();
      for (const {row:r} of filtered.slice(page*size,(page+1)*size)) {
        const tr=el('tr');tr.dataset.code=r[0];
        const name=el('td');name.append(el('code',r[0]),el('small',r[1]));tr.append(name,el('td',r[3]||'—'));
        const status=el('td',states[r[4]]), note=r[5]||sources[r[7]];
        if (note) status.append(el('small',note));
        tr.append(status);fragment.append(tr);
      }
      body.replaceChildren(fragment);
      const pages=Math.max(1,Math.ceil(filtered.length/size));
      $('stock-state').textContent=`${integer(filtered.length)} 只`;
      $('stock-empty').hidden=filtered.length>0;
      $('pager').hidden=pages===1;
      $('prev').disabled=page===0;$('next').disabled=page>=pages-1;
      $('position').textContent=`${page+1} / ${pages}`;
    }
    async function filter() {
      const current=++ticket;const query=normalize(field.value);const mode=scope.value;
      $('stock-error').hidden=true;
      let db=errors;
      if (mode!=='exceptions' || query) {
        $('stock-state').textContent='核验分包…';
        if (!pending) pending=getIndex(summary).catch((error)=>{pending=null;throw error;});
        try { db=await pending; }
        catch(error) {
          if (current!==ticket) return;
          $('stock-state').textContent='明细读取失败';$('stock-error').textContent=error.message;
          $('stock-error').hidden=false;
          $('stocks-body').replaceChildren();$('pager').hidden=true;$('stock-empty').hidden=true;
          return;
        }
      }
      if (current!==ticket) return;
      filtered=db.filter(x=>(mode==='all'||(mode==='latest')===(x.row[4]==='latest')) && x.query.includes(query));
      page=0;render();
    }
    let debounce;
    field.addEventListener('input',()=>{
      if (normalize(field.value) && scope.value==='exceptions') scope.value='all';
      clearTimeout(debounce);debounce=setTimeout(filter,120);
    });
    scope.addEventListener('change',()=>{clearTimeout(debounce);filter();});
    $('prev').addEventListener('click',()=>{if(page>0){page--;render();}});
    $('next').addEventListener('click',()=>{if((page+1)*size<filtered.length){page++;render();}});
    const requested=new URLSearchParams(location.search).get('code');
    if (/^\d{6}$/.test(requested||'')) { field.value=requested;scope.value='all'; }
    filter();
  }
  function show(s) {
    const c=s.coverage, f=s.fits.latest, audit=s.audit, speed=s.speed;
    const mature=Object.values(s.settled).reduce((a,b)=>a+b,0);
    const main=s.metrics.target, newer=s.metrics.loss_guard;
    $('state').textContent='独立对账通过';
    def('dates','行情截止',s.asof);
    def('dates','最后拟合信号',f.through_signal);
    def('dates','最后已兑现退出',f.through_exit);
    $('coverage').textContent=`核验 ${integer(s.roster)} 只 · ${integer(c.latest)} 只到 ${s.asof.slice(5)} · ${c.through_intermediate+c.prior_only+c.history_blocked} 只未更新至截止日`;
    $('maturity').textContent=`最新拟合 ${integer(f.days)} 个股票日。新增行情结算了 ${integer(mature)} 条普通成本观察结果。截止日 ${integer(s.latest_pool)} 个未命中观察尚无 7 日结果。`;
    $('finding').textContent=`大亏损惩罚后的双倍成本均值为 ${percent(newer.nonoverlap_double_mean_pct)}，达标率 ${percent(newer.target_rate_pct)}，原达标率模型为 ${percent(main.target_rate_pct)}。本轮保留原策略。`;
    for (const [key,name] of Object.entries(labels)) {
      const row=s.metrics[key], tr=el('tr');tr.dataset.model=key;
      cell(tr,name,key==='loss_guard'?'本轮试验':'');
      cell(tr,percent(row.target_rate_pct),`${integer(row.target)} / ${integer(row.closed)}`);
      cell(tr,percent(row.control_target_pct));
      const td=cell(tr,percent(row.nonoverlap_double_mean_pct),`${integer(row.nonoverlap_double_n)} 条`);
      if (row.nonoverlap_double_mean_pct<0) td.querySelector('strong').className='negative';
      $('metrics').append(tr);
    }
    def('proof','有日期的独立收盘报价',integer(s.sources.dated_closes)+' 只');
    def('proof','独立执行复算',integer(s.append_audit.replayed)+' 次');
    def('proof','独立排序复核',integer(audit.rankings)+' 组');
    def('proof','核验差异',integer(audit.differences));
    $('speed').textContent=`筹码排序所需计算：${speed.sample_stocks} 只同数据，${seconds(speed.full_seconds,3)} → ${seconds(speed.ranking_seconds,3)}，三个输入逐值一致。两套拟合耗时 ${seconds(s.seconds.fit)}，独立 SQL 对账 ${seconds(s.seconds.audit)}。`;
    $('journal').href='course-research-journal.html?run='+encodeURIComponent(s.run_id)+'#notes';
    $('report').hidden=false;
    stocks(s);
  }
  const requested = new URLSearchParams(location.search).get('run');
  const name = /^course-latest-20\d{6}-v\d+$/.test(requested||'') ? requested+'-summary.json' : 'course-latest-summary.json';
  fetch(name,{cache:'no-cache'}).then(async res=>{
    if(!res.ok) throw new Error(`摘要读取失败 (${res.status})`);
    const s=await res.json();
    const count=Object.values(s.coverage).reduce((a,b)=>a+b,0);
    if(!s.audit.passed||s.audit.differences||s.roster!==count||s.fits.latest.through_exit!==s.asof ||
        (name!=='course-latest-summary.json' && s.run_id!==requested)) throw new Error('摘要未通过批次核对');
    show(s);
  }).catch(error=>{
    $('state').textContent='结果不可用';$('error').textContent=error.message;$('error').hidden=false;
  });
})();
