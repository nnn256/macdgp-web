(() => {
  'use strict';
  const base = new URL('.', document.currentScript.src);
  const byId = id => document.getElementById(id);
  const standalone = Boolean(byId('sector-legs'));
  const dialog = byId('stockDialog');
  const related = byId(standalone ? 'sector-related' : 'stock-sector-related');
  if (!related) return;
  const labels = {strong:'向上共振', weak:'向下共振', mixed:'方向分化', neutral:'未形成共振', pending:'待核'};
  const stamps = text => String(text || '').slice(0, 16).replace('T', ' ');
  const pct = value => Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toFixed(2)}%` : '待核';
  const tone = value => !Number.isFinite(value) ? 'unknown' : value > 0 ? 'rise' : value < 0 ? 'fall' : '';
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const external = code => {
    const link = el('a', '查看板块证据');
    link.href = new URL(`course-sector.html?code=${encodeURIComponent(code)}`, base).href;
    link.target = '_blank'; link.rel = 'noopener'; return link;
  };
  async function file(name, type = 'json') {
    const response = await fetch(new URL(name, base), {cache: type === 'shard' ? 'default' : 'no-store'});
    if (!response.ok) throw Error('未取得数据');
    return type === 'shard' ? response.arrayBuffer() : response.json();
  }
  let dir, dirTime = 0, dirPromise, market, health, healthUnavailable = false, busy = false;
  let renderId = 0, selected = '', timer;
  const shards = new Map();
  async function directory() {
    if (dir && Date.now() - dirTime < 300000) return dir;
    if (!dirPromise) dirPromise = file('sector-directory.json').then(value => {
      if (value.schema !== 1 || !/^[a-f0-9]{20}$/.test(value.revision) || !value.names || value.shards?.length !== 10) throw Error('名册无效');
      if (value.revision !== dir?.revision) shards.clear();
      dirTime = Date.now(); dir = value; return value;
    }).finally(() => { dirPromise = null; });
    return dirPromise;
  }
  async function lookup(index, code) {
    const bucket = Number(code.slice(-1)), sha = index.shards[bucket];
    if (!shards.has(sha)) {
      const reading = file(`sector-directory/${index.revision}/${bucket}.json`, 'shard').then(async raw => {
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', raw)), x => x.toString(16).padStart(2,'0')).join('');
        if (digest !== sha) throw Error('板块分包校验失败');
        return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(raw));
      }).catch(error => {shards.delete(sha); throw error;});
      shards.set(sha, reading);
    }
    return (await shards.get(sha))[code];
  }
  function checkedState() {
    if (!market?.current || !Number.isFinite(Date.parse(market.next_target)) || Date.now() >= Date.parse(market.next_target) || healthUnavailable || health?.issues?.market) return 'pending';
    return market.current.state;
  }
  function row(label, content) {
    const line = el('div', null, 'sector-related-row'); line.append(el('b', label), content); return line;
  }
  async function showStock(code) {
    selected = code;
    const ticket = ++renderId;
    if (!code) { related.textContent = '选择一只股票，查看行业与概念成分。'; return; }
    try {
      const index = await directory();
      if (ticket !== renderId) return;
      if (standalone) byId('sector-coverage').textContent = `有效名册 ${index.counts.total.toLocaleString('zh-CN')} 只 · 已映射行业 ${index.counts.industry.toLocaleString('zh-CN')} 只`;
      if (!Object.hasOwn(index.names, code)) { related.textContent = `${code} 不在本次有效名册。`; return; }
      const entry = await lookup(index, code);
      if (ticket !== renderId) return;
      if (!entry) throw Error('个股分包缺失');
      const [path, concepts] = entry;
      const isPcb = path.includes('X400401') || concepts.includes('880550');
      const sectionOpen = code === related.dataset.code && related.querySelector('details')?.open;
      const content = document.createDocumentFragment();
      const title = el('div', standalone ? `${index.names[code]}  ${code}` : '关联板块', 'sector-related-heading');
      if (standalone) {
        const allMarket = el('a','本股市场与行业共振','mc-related-link');
        allMarket.href = `/?context=${encodeURIComponent(code)}#market-breadth`;
        title.append(' · ', allMarket);
      }
      if (!standalone) title.append(external(code));
      content.append(title, row('所属行业', el('span', path.map(key => index.industries[key]).join(' › ') || '暂无行业证据')));
      if (concepts.length) {
        const evidence = el('details'), tags = el('div', null, 'sector-tags'); evidence.open = Boolean(sectionOpen);
        const ordered = [...concepts].sort((left,right) => Number(right === '880550') - Number(left === '880550'));
        evidence.append(el('summary', `${concepts.length} 个 · ${ordered.slice(0, 3).map(key => index.concepts[key]).join('、')}${concepts.length > 3 ? ' 等' : ''}`));
        for (const key of ordered) tags.append(el('span', index.concepts[key]));
        evidence.append(tags); content.append(row('所属概念', evidence));
      } else content.append(row('所属概念', el('span','当前归档未列出概念成分')));
      const state = checkedState();
      let relation = '当前名册未列为 PCB 行业或 PCB 概念成分';
      if (isPcb) relation = `${path.includes('X400401') ? 'PCB 行业成员' : 'PCB 概念成分'} · ${labels[state] || '待核'}${market?.current ? '（' + stamps(market.current.at) + '）' : ''}`;
      else if (path.includes('X4004')) relation = '同属元器件行业；当前名册未列为 PCB 成分';
      content.append(row('与本主题关系', el('span',relation)));
      content.append(el('small', `通达信归档 · 行业文件 ${index.file_dates['tdxhy.cfg']} · 概念文件 ${index.file_dates['infoharbor_block.dat']}${health?.issues?.membership ? ' · 本轮名册更新失败，显示上次归档' : ''}`));
      related.dataset.code = code; related.replaceChildren(content);
    } catch {
      if (ticket === renderId) related.textContent = `${code} 板块资料暂不可核验。`;
    }
  }
  function paint() {
    if (!standalone) return;
    const state = checkedState(), badge = byId('sector-state');
    badge.dataset.state = state; badge.textContent = labels[state] || '待核';
    if (!market?.current) { byId('sector-clock').textContent = '三路行情暂不可读，等待下一次更新。'; return; }
    const data = market.current, stale = Date.now() >= Date.parse(market.next_target);
    const lunch = data.mode !== 'close' && data.at.slice(11,16) === '11:30';
    byId('sector-time').textContent = `A 股观察时点 · ${stamps(data.at)}`;
    byId('sector-mode').textContent = data.mode === 'close' ? '收盘快照' : lunch ? '午间休市快照' : '已结束的五分钟时点';
    byId('sector-clock').textContent = stale ? '新观察时点已到，当前待核。下列为上次记录。' : healthUnavailable || health?.issues?.market ? '本轮行情待核，以下按各自时间显示。' : `下个观察时点 ${stamps(market.next_target)}（北京时间）`;
    byId('sector-legs').replaceChildren(...data.legs.map(leg => {
      const box = el('article', null, 'sector-leg');
      box.append(el('h3',leg.label), el('strong',pct(leg.pct),tone(leg.pct)), el('span',`${leg.name} · ${leg.symbol}`), el('small',leg.source), el('small', leg.reason || `${leg.key === 'peer' ? '美股交易日 ' + leg.session + ' · ' : ''}北京 ${stamps(leg.time)}`));
      return box;
    }));
    byId('sector-feed').textContent = `采集 ${stamps(market.checked_at)} · ${health?.checked_at ? '任务上次检查 ' + stamps(health.checked_at) : '任务心跳待核'} · 观察结果不改变个股原条件`;
    byId('sector-history').replaceChildren(...market.history.map(day => {
      const tr = el('tr'); tr.append(el('td',day.at.slice(0,10)));
      for (const leg of day.legs) tr.append(el('td',pct(leg.pct),tone(leg.pct)));
      tr.append(el('td',(labels[day.state] || '待核') + (day.cached ? '（归档）' : ''))); return tr;
    }));
  }
  async function refresh() {
    clearTimeout(timer);
    if (busy || document.hidden || (!standalone && !dialog?.open)) return;
    busy = true;
    const [data, pulse] = await Promise.allSettled([file('sector-resonance.json'),file('sector-health.json')]);
    if (data.status === 'fulfilled' && data.value?.schema === 1 && data.value.current?.legs?.length === 3 && Array.isArray(data.value.history)) market = data.value;
    healthUnavailable = data.status !== 'fulfilled' || pulse.status !== 'fulfilled';
    health = pulse.status === 'fulfilled' ? pulse.value : null;
    busy = false; paint();
    if (selected && (standalone || dialog.open)) await showStock(selected);
    if (!document.hidden && (standalone || dialog.open)) timer = setTimeout(refresh, 30000);
  }
  if (standalone) {
    const query = byId('sector-query'), matches = byId('sector-matches');
    function choose(code) {
      query.value = code; matches.replaceChildren();
      const url = new URL(location.href); url.searchParams.set('code',code); history.replaceState(null,'',url);
      showStock(code);
    }
    byId('sector-search').addEventListener('submit', async event => {
      event.preventDefault();
      const text = query.value.trim().toLowerCase(); ++renderId; selected = ''; matches.replaceChildren(); related.textContent = '';
      if (!text) return;
      let index;
      try { index = await directory(); } catch { related.textContent = '板块名册读取失败，请稍后查询。'; return; }
      if (query.value.trim().toLowerCase() !== text) return;
      if (/^\d{6}$/.test(text)) return choose(text);
      const found = Object.entries(index.names).filter(([code,name]) => code.includes(text) || name.toLowerCase().includes(text));
      if (found.length === 1) return choose(found[0][0]);
      related.textContent = found.length ? `匹配 ${found.length} 只${found.length > 16 ? '，显示前 16 只' : ''}` : '未找到匹配的股票。';
      for (const [code,name] of found.slice(0,16)) {
        const button = el('button',`${name} ${code}`); button.type = 'button'; button.addEventListener('click',() => choose(code)); matches.append(button);
      }
    });
    const initial = new URLSearchParams(location.search).get('code');
    choose(initial && /^\d{6}$/.test(initial) ? initial : '002579'); refresh();
  } else if (dialog) {
    const title = byId('dialogTitle');
    const onStock = () => {
      if (!dialog.open) { clearTimeout(timer); selected=''; ++renderId; return; }
      const code = title.textContent.match(/(?:^|\s)(\d{6})\s*$/)?.[1];
      if (!code || code === selected) return;
      related.textContent='正在读取关联板块…'; showStock(code); refresh();
    };
    new MutationObserver(onStock).observe(dialog,{attributes:true,attributeFilter:['open']});
    new MutationObserver(onStock).observe(title,{childList:true,subtree:true,characterData:true});
    onStock();
  }
  document.addEventListener('visibilitychange',() => { if (document.hidden) clearTimeout(timer); else refresh(); });
})();
