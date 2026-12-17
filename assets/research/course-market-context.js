(() => {
  'use strict';
  const base = new URL('.', document.currentScript.src), id = x => document.getElementById(x);
  const rows = id('stockRows'), band = id('market-breadth'), dialog = id('mc-dialog'), body = id('mc-body');
  if (!rows || !band || !dialog || !body) return;
  const livePanel = id('live-sector-panel'), monitorView = id('view-monitor'), scanView = id('view-scan');
  const live = Boolean(livePanel && document.body.dataset.sectorLive === 'on');
  const liveURL = '/api/sector-resonance', panelLink = '/?tab=monitor#live-sector-panel';
  const n = new Intl.NumberFormat('zh-CN'), num = x => Number.isFinite(x) ? n.format(x) : '待核';
  const pct = x => Number.isFinite(x) ? `${x > 0 ? '+' : ''}${x.toFixed(2)}%` : '待核';
  const points = x => Number.isFinite(x) ? `${x > 0 ? '+' : ''}${x.toFixed(2)} 个百分点` : '待核';
  const stamp = x => String(x || '').slice(0,16).replace('T',' ');
  const second = x => String(x || '').slice(0,19).replace('T',' ');
  const groupLabels = {up:'偏强',down:'偏弱',mixed:'分化',neutral:'方向不明显',pending:'待核'};
  const rotationLabels = {sustained:'持续偏强',watch:'等待持续',fading:'走弱撤下',idle:'未达门槛',pending:'证据待核'};
  const labels = {market_industry_up:'三方同强',market_industry_down:'三方同弱',industry_up:'行业同强',industry_down:'行业同弱',concept_up:'仅概念同强',concept_down:'仅概念同弱',opposed:'方向相反',mixed:'未形成共振',neutral:'未达共振门槛',pending:'证据待核'};
  const explain = {market_industry_up:'个股上涨，同行与全市场同时偏强。',market_industry_down:'个股下跌，同行与全市场同时偏弱。',industry_up:'个股和同行同向走强，全市场未同时满足偏强条件。',industry_down:'个股和同行同向走弱，全市场未同时满足偏弱条件。',concept_up:'有实际所属概念与个股同强，未见行业与市场三方同强。',concept_down:'有实际所属概念与个股同弱，未见行业与市场三方同弱。',opposed:'个股与一项或多项有明确方向的证据相反。',mixed:'现有行情未形成一致方向。',neutral:'个股涨跌未达到判断方向的门槛。',pending:'缺少同一观察时点的有效行情或足够同行。'};
  const tone = s => s === 'up' || /_up$/.test(s) ? 'mc-up' : s === 'down' || /_down$/.test(s) ? 'mc-down' : ['pending','opposed'].includes(s) ? 'mc-wait' : 'mc-dim';
  const el = (tag, str, cls) => { const x = document.createElement(tag); if (str != null) x.textContent = str; if (cls) x.className = cls; return x; };
  const note = str => el('p',str,'mc-note');
  const section = title => { const x = el('section'); x.append(el('h3',title)); return x; };
  let packet, grid, lastKey = '', busy = false, timer, selected = '', ticket = 0, trigger, deep = new URL(location.href).searchParams.get('context');
  let unreachable = false, restoreCode = '', readFailures = 0;
  let liveGridRevision, liveBoards, liveNotice, boardPage = 0;
  let rotation, selectedBoard, membersTicket = 0, membersRevision;
  const payloads = new Map();
  const stale = () => !packet || unreachable || !packet.available || !(packet.observation.current || packet.observation.lunch_snapshot) || !(Date.now() < Date.parse(packet.valid_until));
  const mode = () => packet?.observation?.lunch_snapshot ? '午间休市 · 上午接收快照' : ({close:'收盘快照',receipt_estimate:'盘中接收估算',after_close_receipt:'盘后接收快照'}[packet?.observation?.mode] || '来源待核');
  async function getLive(params = {}) {
    const r = await fetch(`${liveURL}?${new URLSearchParams(params)}`, {cache:'no-store', signal:AbortSignal.timeout(5000)});
    if (!r.ok) throw Error(r.status === 409 ? '报价轮次切换中' : '未取得板块轮次');
    const p = await r.json();
    if (p.schema !== 1 || (p.revision && (!/^[0-9a-f]{24}$/.test(p.revision) || !p.market || !p.observation)) ||
        (params.revision && p.revision !== params.revision)) throw Error('板块轮次未对齐');
    return p;
  }
  function paintBoards() {
    if (!live || monitorView.hidden) return;
    const summary = id('live-sector-summary'), clock = id('live-sector-clock'), status = id('live-sector-status');
    const table = id('live-sector-rows'), pages = id('live-sector-pages');
    const previous = id('live-sector-prev'), next = id('live-sector-next');
    const past = stale();
    const rotationCurrent = !past && rotation?.current === true && Date.now() < Date.parse(rotation.validUntil);
    const rotationFilter = id('live-sector-persistence');
    rotationFilter.hidden = !rotation;
    rotationFilter.disabled = !rotationCurrent;
    status.textContent = !packet ? '待核' : past ? packet.observation.mode === 'after_close_receipt' ? '盘后接收快照' : '上轮快照 · 当前待核' : '盘中自动识别';
    status.className = `badge ${past ? 'pending' : 'watch'}`;
    if (!packet) {
      clock.textContent = liveNotice || '等待完整报价轮次';
      summary.replaceChildren(...(rotation ? [el('span','持续性待首批盘中轮次')] : []));
    } else {
      const o = packet.observation, m = packet.market, s = packet.summary?.states || {};
      clock.textContent = `报价收齐 ${second(o.asof)} · 识别完成 ${second(o.known_at)}（北京时间）`;
      const bits = [`有效报价 ${num(m.valid)} / ${num(m.total)}`, `行业 ${num(packet.boardCounts.industry)} · 概念 ${num(packet.boardCounts.concept)}`,
        `三方同强 ${num(s.market_industry_up ?? 0)} · 同弱 ${num(s.market_industry_down ?? 0)}`,
        '按成分等权计算 · 成交时点未核'];
      const compute = packet.compute;
      if (compute?.backend === 'cuda' && compute.kernelLaunches > 0) bits.push(`CUDA 汇总 ${num(compute.poolMs)} ms · 整轮 ${num(packet.computeMs)} ms`);
      else if (compute?.backend === 'cpu_fallback') bits.push('板块汇总：CPU 回退');
      if (past) bits.push(unreachable ? '行情暂不可读' : packet.notice || '本轮已过期');
      if (rotation) {
        if (!rotationCurrent) bits.push('持续性待有效盘中轮次');
        else bits.push(`持续偏强：行业 ${num(rotation.sustained?.industry)} · 概念 ${num(rotation.sustained?.concept)}`);
        if (rotation.archive === 'write_error') bits.push('轮次留档失败');
      }
      summary.replaceChildren(...bits.map((x,i) => el('span',x,i===bits.length-1 && past ? 'mc-wait' : '')));
    }
    const kind = id('live-sector-kind').value, direction = id('live-sector-direction').value;
    const query = id('live-sector-query').value.trim().toLowerCase();
    const rotationState = rotationCurrent ? rotationFilter.value : 'all';
    const focusedBoard = table.contains(document.activeElement) ? document.activeElement.dataset.rotationBoard : null;
    const entries = liveBoards?.revision === packet?.revision ? liveBoards?.boards?.[kind] : null;
    const matches = (entries || []).filter(g => (direction === 'all' || g.eligible !== false && g.state === direction) &&
        (rotationState === 'all' || g.eligible !== false && g.persistence?.state === rotationState) &&
        (!query || g.name.toLowerCase().includes(query) || g.id.toLowerCase().includes(query)))
      .sort((a,b) => Number(a.state==='pending')-Number(b.state==='pending') ||
        (rotationState==='sustained' ? (b.persistence.relativeMedianPctPoints ?? 0)-(a.persistence.relativeMedianPctPoints ?? 0) : 0) ||
        (direction==='down' ? (a.mean ?? 0)-(b.mean ?? 0) : (b.mean ?? 0)-(a.mean ?? 0)) || a.id.localeCompare(b.id));
    const size = 12, pageCount = Math.max(1, Math.ceil(matches.length/size));
    boardPage = Math.min(boardPage,pageCount-1);
    previous.disabled = boardPage === 0; next.disabled = boardPage >= pageCount-1;
    pages.textContent = `${num(matches.length)} 个 · ${boardPage+1} / ${pageCount} 页`;
    if (!matches.length) {
      const tr = el('tr'), td = el('td',entries ? '没有符合条件的板块' : '等待可核验的板块轮次…','loading-cell');
      td.colSpan = 6; tr.append(td); table.replaceChildren(tr); return;
    }
    table.replaceChildren(...matches.slice(boardPage*size, (boardPage+1)*size).map(g => {
      const tr=el('tr'), name=el('td'), css=past || g.eligible===false ? 'mc-dim' : tone(g.state);
      const groupButton = rotation ? el('button',g.name,'rotation-board-link') : el('b',g.name);
      if (rotation) {
        groupButton.type='button'; groupButton.dataset.rotationBoard=g.id;
        groupButton.setAttribute('aria-label',`查看${g.name}成分股`);
        groupButton.onclick=()=>showMembers(kind,g.id,g.name,true);
      }
      name.append(groupButton,el('small',g.id,'mc-code'));
      const state = el('td',g.eligible===false ? '仅名册标签' : groupLabels[g.state] || '待核',css);
      if (rotation && g.eligible!==false) {
        const item=g.persistence || {};
        const label=!rotationCurrent ? '当前持续性待核' : rotationLabels[item.state] || '待核';
        state.append(el('small',item.rounds>0 && rotationCurrent ? `${label} · ${num(item.rounds)} 轮 / ${num(item.spanSeconds)} 秒` : label,'rotation-board-state'));
      }
      tr.append(name,state,
        el('td',`${num(g.up)} / ${num(g.flat)} / ${num(g.down)}`),el('td',`${num(g.valid)} / ${num(g.total)}`),
        el('td',pct(g.mean),past?'mc-dim':tone(g.mean>0?'up':g.mean<0?'down':'')),el('td',pct(g.median)));
      return tr;
    }));
    if (focusedBoard) [...table.querySelectorAll('[data-rotation-board]')].find(x=>x.dataset.rotationBoard===focusedBoard)?.focus({preventScroll:true});
  }
  function closeMembers() {
    selectedBoard=null; membersRevision=null; ++membersTicket;
    id('live-sector-members').hidden=true;
  }
  async function showMembers(kind, group, name, focus=false) {
    const rev=packet?.revision, key=`${rev}/${kind}/${group}/${Number(stale())}`;
    if (!rotation || !rev) return;
    const heading=id('rotation-member-title');
    if (membersRevision===key) { if (focus) heading.focus(); return; }
    const own=++membersTicket, table=id('rotation-member-rows'), clock=id('rotation-member-clock');
    selectedBoard={kind,group,name}; membersRevision=key;
    id('live-sector-members').hidden=false;
    heading.textContent=`${name} · 成分股相对强度`;
    clock.textContent='正在核对本轮成分股'; table.replaceChildren();
    if (focus) heading.focus();
    try {
      const p=await getLive({view:'members',kind,group,revision:rev});
      if (own!==membersTicket || packet?.revision!==rev) return;
      const board=p.members;
      if (!board || board.id!==group || !Array.isArray(board.rows)) throw Error('成分股身份待核');
      const relative = board.persistence?.relativeMedianPctPoints;
      clock.textContent=`${stale() || !p.available ? '上次快照' : '同轮报价'} ${second(p.observation.asof)} · 有效 ${num(board.valid)}/${num(board.total)} 只${board.valid>board.rows.length ? ` · 涨跌前 ${num(board.rows.length)} 只` : ''}${Number.isFinite(relative) ? ` · 板块中位数较市场 ${points(relative)}` : ''}`;
      table.replaceChildren(...board.rows.map(row=>{
        const tr=el('tr'), td=el('td'), button=el('button',`${row.name} ${row.code}`,'rotation-board-link');
        button.type='button'; button.dataset.rotationCode=row.code;
        td.append(button); tr.append(td,el('td',pct(row.pct)),el('td',points(row.vsPeersPctPoints)));
        return tr;
      }));
      if (!board.rows.length) clock.textContent += ' · 无有效成分报价';
    } catch {
      if (own!==membersTicket) return;
      membersRevision=null;
      clock.textContent='成分报价待核，等待可用轮次';
    }
  }
  async function shardBytes(path) {
    for (let attempt=0;;attempt++) {
      try { const r=await fetch(path); if(!r.ok) throw Error(`共振证据暂不可读（${r.status}）`); return await r.arrayBuffer(); }
      catch(err) { if(attempt || !(err instanceof TypeError) || document.hidden) throw err;
        await new Promise(resolve=>setTimeout(resolve,650)); }
    }
  }
  async function part(p, key) {
    const sha = key === 'list' ? p.list_sha : p.parts[+key];
    if (!/^[0-9a-f]{64}$/.test(sha)) throw Error('分包身份无效');
    const path = new URL(`market-context/${p.slot}/${key}.json.gz?s=${sha}`, base);
    if (!payloads.has(sha)) {
      const request = shardBytes(path).then(async raw => {
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)), b=>b.toString(16).padStart(2,'0')).join('');
        if (digest !== sha) throw Error('数据版本正在切换，请稍后重试');
        const decoded = await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
        if (decoded.revision !== p.revision || !decoded.rows) throw Error('行情批次不一致');
        return decoded.rows;
      }).catch(err => {payloads.delete(sha); throw err;});
      payloads.set(sha,request);
    }
    return payloads.get(sha);
  }
  function paintBand() {
    if (!packet) {
      const retry=el('button','重新读取'); retry.type='button'; retry.onclick=refresh;
      band.replaceChildren(el('span',live && liveNotice ? `市场共振待核 · ${liveNotice}。 ` : '市场共振待核 · 暂未取得可验证的全市场快照。 '),retry);
      return;
    }
    const m = packet.market, main = el('div',null,'mc-band-main'), meta = el('div',null,'mc-band-meta');
    const status = stale() ? `当前待核 · 上次${groupLabels[m.state]}` : `市场${groupLabels[m.state] || '待核'}`;
    main.append(el('b','市场情绪'),el('strong',status,stale() ? 'mc-wait' : tone(m.state)), el('time',`${stamp(packet.observation.asof)} 北京时间 · ${mode()}`));
    const track = el('span',null,'mc-track'); track.setAttribute('aria-hidden','true');
    for (const [key,cls] of [['up','rise'],['flat','flat'],['down','fall']]) {const i=el('i',null,'mc-'+cls); i.style.width = `${m.total ? 100*m[key]/m.total : 0}%`; track.append(i);}
    meta.append(track, el('span',`上涨 ${num(m.up)} · 平 ${num(m.flat)} · 下跌 ${num(m.down)}`), el('span',`有效 ${num(m.valid)} / ${num(m.total)} 只`), el('span',`中位涨跌 ${pct(m.median)}`));
    if (packet.observation.mode === 'receipt_estimate') meta.append(el('span','成交时点未核'));
    if (stale()) meta.append(el('span',unreachable ? '数据读取失败，保留上次记录' : packet.notice || '等待更新的有效行情','mc-wait'));
    band.replaceChildren(main,meta);
  }
  function paintRows() {
    if (!grid || !packet) return;
    const marker = `${packet.revision}/${Number(stale())}`;
    for (const tr of rows.rows) {
      const code = tr.querySelector('.stock-link[data-code]')?.dataset.code, cell = tr.cells[2];
      if (!/^\d{6}$/.test(code || '') || !cell || (cell.dataset.mcId === marker && cell.dataset.mcCode === code)) continue;
      const board = cell.dataset.mcBoard || cell.textContent.trim(), item = Object.hasOwn(grid,code) ? grid[code] : null;
      cell.classList.add('mc-cell'); cell.dataset.mcBoard=board; cell.dataset.mcId=marker; cell.dataset.mcCode=code;
      if (!item) { cell.replaceChildren(el('span', board),el('small',' · 不在当前名册')); continue; }
      const [leaf,state,topic,kind,otherIndustry] = item, btn = el('button',null,'mc-rowbtn'), line = el('small');
      const observed=`${stamp(packet.observation.asof)} 北京时间 · ${mode()}`;
      btn.type='button'; btn.dataset.mcOpen=code; btn.title=observed;
      btn.setAttribute('aria-label',`${code} ${leaf || ''} ${stale() ? '上次' : ''}${labels[state] || '待核'}，${observed}，查看共振与关联依据`);
      line.append(el('span',board),document.createTextNode(' · '),el('span',(stale() ? '上次' : '') + (labels[state] || '待核'),`mc-class ${stale() ? 'mc-dim' : tone(state)}`));
      btn.append(el('strong',leaf || '行业未映射'),line);
      const clues = [otherIndustry,kind==='inferred' ? topic : null].filter(Boolean);
      if (clues.length || topic) { const text=clues.length ? `关联线索：${clues.join(' / ')}` : `所属概念：${topic}`;
        const hint=el('small',text); hint.title=text; btn.append(hint); }
      cell.replaceChildren(btn);
    }
    restoreRowFocus();
  }
  function restoreRowFocus() {
    if (!restoreCode || document.hidden || dialog.open || (document.activeElement && document.activeElement !== document.body)) return;
    rows.querySelector(`[data-mc-open="${restoreCode}"]`)?.focus({preventScroll:true});
  }
  function evidence(g, title) {
    const node=el('div',null,'mc-entry'); node.append(el('b',title+' · '+(groupLabels[g.state]||'待核'),tone(g.state)));
    node.append(el('small',`上涨 ${num(g.up)} / 平 ${num(g.flat)} / 下跌 ${num(g.down)}；有效 ${num(g.valid)} / ${num(g.total)} 只`),el('small',`等权均值 ${pct(g.mean)} · 中位数 ${pct(g.median)}${g.eligible===false ? ' · 仅名册标签，不判共振' : ''}`)); return node;
  }
  function paintDetail(d, p) {
    const openConcepts = body.querySelector('[data-mc-direct]')?.open;
    const openMethod = body.querySelector('.mc-method')?.open;
    id('mc-title').textContent = `${d.name}  ${d.code}`;
    const verdict = section('共振判断'), line=el('div',null,'mc-verdict');
    line.append(el('b',(stale()?'上次：':'')+(labels[d.state]||'待核'), tone(d.state)),el('span',`个股涨跌 ${pct(d.pct)}`));
    line.append(el('small',`${stamp(p.observation.asof)} · ${mode()}`)); verdict.append(line,el('p',d.state==='neutral' && d.direction!=='neutral' ? '个股有方向，现有同行证据尚未达到共振门槛。' : explain[d.state] || '证据待核。'));
    if (live) verdict.append(note(`报价收齐 ${second(p.observation.asof)} · 识别完成 ${second(p.observation.known_at)}`));
    if (stale()) verdict.append(note('当前时点待核，下列数字属于上次快照。'));
    const readings = section('同期市场与同行'), gridBox=el('div',null,'mc-evidence-grid');
    gridBox.append(evidence(p.market,'沪深北市场'),d.industry ? evidence(d.industry, d.industry.name+'（不含本股）') : note('无可核验的行业归属。'));
    readings.append(gridBox,note('行业路径：'+(d.path.join(' › ') || '未映射')));
    const direct = section(`实际所属概念 · ${num(d.concepts.length)} 个`);
    if (d.concepts.length) {
      const concepts = el('div',null,'mc-labels'); d.concepts.slice(0,5).forEach(x=>concepts.append(el('span',`${x.name} · ${groupLabels[x.state] || '待核'}`,tone(x.state)))); direct.append(concepts);
      const more=el('details'); more.dataset.mcDirect=''; more.open=Boolean(openConcepts); more.append(el('summary','查看全部概念和剔除本股后的成分表现')); d.concepts.forEach(x=>more.append(evidence(x,x.name))); direct.append(more);
    } else direct.append(note('当前概念名册未列出该股。'));
    const related = section('可能关联的板块与话题');
    if (!d.related.length) related.append(note('没有满足成分交集门槛的关联线索。'));
    for (const r of d.related) {
      const item=el('div',null,'mc-entry'); item.append(el('b',`${r.kind === 'industry' ? '行业' : '话题'} · ${r.to}`));
      item.append(el('small',`${r.from}有 ${num(r.shared)} / ${num(r.anchor_total)} 只同时属于${r.to}（${r.overlap_pct.toFixed(1)}%）；全市场占比 ${r.baseline_pct.toFixed(1)}%，为基准的 ${r.lift.toFixed(2)} 倍。`)); related.append(item);
    }
    related.append(note('线索来自名册成分重叠。它不能确认这只股票属于推测板块、发生了相关新闻或由该话题推动了涨跌。'));
    const method = el('details',null,'mc-method'); method.open=Boolean(openMethod); method.append(el('summary','数据来源与判断门槛'),el('p',p.method),note(`${p.observation.source} · ${p.observation.mode === 'receipt_estimate' ? '本机接收轮次，交易所成交时间未核。' : '按行情原文日期配对。'} 行业名册 ${p.directory_dates['tdxhy.cfg'] || '待核'}，概念名册 ${p.directory_dates['infoharbor_block.dat'] || '待核'}。`));
    if (p.observation.mode === 'close') method.append(note(`收盘归档收齐于 ${stamp(p.observation.known_at)}（北京时间）。`));
    if (p.observation.mode === 'receipt_estimate' && p.observation.received_from && p.observation.received_to) method.append(note(`本轮接收 ${p.observation.received_from} 至 ${p.observation.received_to}。`));
    const nodes=live ? [verdict,readings,direct,method] : [verdict,readings,direct,related,method];
    if (d.pcb) { const link=el('a','查看 PCB、电子元件指数和美股同业的专项证据'); link.href = new URL(`course-sector.html?code=${d.code}`,base).href; nodes.push(link); }
    body.replaceChildren(...nodes);
  }
  async function show(code, from) {
    selected=code; const rev = packet, own = ++ticket;
    if (!dialog.open) {trigger=from || null; id('mc-title').textContent=`${code} · 共振证据`; body.textContent='正在读取该股证据…'; dialog.showModal();}
    if (!rev) {body.textContent='尚未取得市场快照。'; return;}
    if (!live && (!grid || !Object.hasOwn(grid,code))) {body.textContent='这只股票不在本次名册内。'; return;}
    try { const result=live ? {[code]:(await getLive({code,revision:rev.revision})).stock} : await part(rev,String(Number(code.slice(-2)) % rev.parts.length));
      if (own!==ticket || !dialog.open || packet.revision!==rev.revision) return;
      if (!Object.hasOwn(result,code) || result[code]?.code!==code) throw Error('证券身份未通过核对');
      paintDetail(result[code],rev);
    } catch(err) {if (own===ticket) {const retry=el('button','重新读取'); retry.type='button'; retry.onclick=async()=>{await refresh(); if (selected===code) show(code,from);}; body.replaceChildren(note(`共振详情待核：${err.message}`),retry);}}
  }
  async function refresh() {
    if (busy || document.hidden) return;
    busy=true; clearTimeout(timer);
    try {
      if (live) {
        const p = await getLive();
        liveNotice = p.notice;
        rotation = p.persistence;
        if (p.revision) {
          if (!monitorView.hidden && liveBoards?.revision !== p.revision) liveBoards = await getLive({view:'boards',revision:p.revision});
          if (!scanView.hidden && liveGridRevision !== p.revision) {
            const part = await getLive({view:'rows',revision:p.revision});
            grid = part.rows; liveGridRevision = part.revision;
          } else if (liveGridRevision !== p.revision) grid = null;
        } else if (!packet) {grid=null; liveGridRevision=null;}
        packet = p.revision ? p : packet && {...packet, available:false, notice:p.notice};
        unreachable=false; readFailures=0;
      } else {
      const r=await fetch(new URL('market-context.json',base),{cache:'no-store'}); if(!r.ok) throw Error('市场情绪待核');
      const p=await r.json();
      if(p.schema!==1 || !/^[0-9a-f]{24}$/.test(p.revision) || !Number.isInteger(p.slot) || p.slot<0 || p.slot>2 || p.parts?.length!==32 || !p.market || !p.observation) throw Error('行情批次身份待核');
      const next=packet?.revision===p.revision && grid ? grid : await part(p,'list');
      if(next!==grid) { const keep=new Set([p.list_sha,...p.parts]); for(const k of payloads.keys()) if(!keep.has(k)) payloads.delete(k); }
      packet=p; grid=next; unreachable=false; readFailures=0;
      }
    } catch {unreachable=true; readFailures=Math.min(readFailures+1,4);}
    finally { busy=false; paintBand(); paintRows(); paintBoards(); const key=`${packet?.revision}/${Number(stale())}`;
      if (selectedBoard && !monitorView.hidden) showMembers(selectedBoard.kind,selectedBoard.group,selectedBoard.name);
      document.dispatchEvent(new CustomEvent('course-market-context', {detail: packet ? {
        available: !stale(), asOf: packet.observation.asof, mode: packet.observation.mode,
        validUntil: packet.valid_until, total: packet.market.total, valid: packet.market.valid
      } : null}));
      if(deep && /^\d{6}$/.test(deep) && (live ? packet : grid)) {const first=deep;deep=null;show(first);}
      else if(selected && dialog.open && key!==lastKey) show(selected);
      lastKey=key; if(!document.hidden) timer=setTimeout(refresh,[live ? 5000 : 30000,1000,4000,12000,30000][readFailures]);
    }
  }
  rows.addEventListener('click',e=>{const b=e.target.closest('[data-mc-open]'); if(b)show(b.dataset.mcOpen,b);});
  document.addEventListener('focusin',e=>{
    if (!dialog.open && e.target!==document.body) restoreCode=e.target.closest?.('[data-mc-open]')?.dataset.mcOpen || '';
  });
  document.addEventListener('pointerdown',e=>{if(!dialog.open && !e.target.closest?.('[data-mc-open]')) restoreCode='';});
  id('mc-close').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('click',e=>{if(e.target===dialog){const b=dialog.getBoundingClientRect(); if(e.clientX<b.left || e.clientX>b.right || e.clientY<b.top || e.clientY>b.bottom) dialog.close();}});
  dialog.addEventListener('close',()=>{
    // Native close events can arrive after the same dialog has already been reopened.
    if (dialog.open || !selected) return;
    const prev=selected; selected=''; ++ticket; restoreCode=trigger ? prev : '';
    const link=trigger?.isConnected ? trigger : restoreCode && rows.querySelector(`[data-mc-open="${prev}"]`);
    if (link) link.focus({preventScroll:true}); trigger=null; requestAnimationFrame(restoreRowFocus);});
  new MutationObserver(paintRows).observe(rows,{childList:true});
  if (live) {
    livePanel.hidden=false;
    const link=id('marketSectorLink'); link.href=panelLink; link.removeAttribute('target');
    for (const key of ['kind','direction','persistence','query']) id('live-sector-'+key).addEventListener(key==='query'?'input':'change',()=>{boardPage=0;if(key==='kind')closeMembers();paintBoards();});
    id('rotation-member-close').addEventListener('click',()=>{
      const group=selectedBoard?.group; closeMembers();
      ([...id('live-sector-rows').querySelectorAll('[data-rotation-board]')].find(x=>x.dataset.rotationBoard===group) || id('live-sector-query')).focus();
    });
    id('live-sector-prev').addEventListener('click',()=>{boardPage=Math.max(0,boardPage-1);paintBoards();});
    id('live-sector-next').addEventListener('click',()=>{++boardPage;paintBoards();});
    const tab = new MutationObserver(()=>refresh());
    tab.observe(monitorView,{attributes:true,attributeFilter:['hidden']});
    tab.observe(scanView,{attributes:true,attributeFilter:['hidden']});
  }
  document.addEventListener('visibilitychange',()=>{clearTimeout(timer);if(!document.hidden)refresh();});
  refresh();
})();
