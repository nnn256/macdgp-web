'use strict';
(() => {
  const $ = x=>document.getElementById(x), qs=new URLSearchParams(location.search);
  const repairRun='course-blocked-training-20261128-v1';
  const latestRun='course-latest-20261127-v1';
  const latestOK=x=>typeof x==='string' && /^course-latest-20\d{6}-v\d+$/.test(x);
  const runOK=x=>typeof x==='string' && (x===repairRun || latestOK(x) || /^course-missed-(?:model|signals)-[a-z0-9-]{1,80}$/.test(x));
  const states={pending:'待验证',supported:'符合个人预期',refuted:'不符个人预期',unclear:'仍不明确'};
  const requested=runOK(qs.get('run'))?qs.get('run'):'';
  const code=/^\d{6}$/.test(qs.get('code')||'')?qs.get('code'):'';
  const names=new Map([[repairRun,'受阻股补训 · 截至 2026-11-25'],[latestRun,'全市场训练复盘 · 截至 2026-11-27']]), knownLinks=new Set(['course-missed.html','course-missed-model.html','course-missed-model.html#cost-review']);
  let db, notes=[], editing=null, limit=30, current='', syncing=false;
  const el=(tag,text)=>{const e=document.createElement(tag); if(text!==undefined)e.textContent=text; return e;};
  const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const dayOK=s=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
  const stampOK=s=>typeof s==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s) && Number.isFinite(Date.parse(s));
  const fmtTime=s=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}).format(new Date(s));
  const noteFields=['id','run','code','day','state','body','next','created','updated'];
  function clean(x) {
    if (!x || typeof x!=='object' || typeof x.id!=='string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(x.id) || !runOK(x.run) ||
      typeof x.code!=='string' || !/^(?:\d{6})?$/.test(x.code) || !dayOK(x.day) || typeof x.state!=='string' || !Object.hasOwn(states,x.state) ||
      typeof x.body!=='string' || !x.body.trim() || x.body.length>3000 || typeof x.next!=='string' || x.next.length>3000 ||
      !stampOK(x.created) || !stampOK(x.updated) || x.updated<x.created) throw Error('手记格式无效。');
    return Object.fromEntries(noteFields.map(k=>[k,x[k]]));
  }
  const same=(a,b)=>noteFields.every(k=>a[k]===b[k]);
  function request(req){return new Promise((ok,bad)=>{req.onsuccess=()=>ok(req.result);req.onerror=()=>bad(req.error);});}
  function complete(tx){return new Promise((ok,bad)=>{tx.oncomplete=ok;tx.onabort=tx.onerror=()=>bad(tx.error||Error('保存中断'));});}
  async function openDB(){
    const req=indexedDB.open('macdgp-research-journal',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('notes',{keyPath:'id'});
    db=await request(req); db.onversionchange=()=>db.close();
    await reload(); $('note-import').disabled=false;
  }
  function choices() {
    const ids=new Set([...names.keys(),...notes.map(v=>v.run),...(requested?[requested]:[])]);
    for(const id of ['note-run','filter-run']) {
      const control=$(id), previous=control.value;
      const opts=Array.from(ids).map(v=>new Option(names.get(v)||v,v));
      control.replaceChildren(...(id==='filter-run'?[new Option('全部批次','')]:[]),...opts);
      control.value=ids.has(previous)?previous:(id==='filter-run'?'':requested||current||[...ids][0]||'');
    }
    $('new-note').disabled=!db || !ids.size || !$('editor').hidden;
  }
  async function reload(){
    notes=await request(db.transaction('notes').objectStore('notes').getAll());
    notes.sort((a,b)=>b.updated.localeCompare(a.updated)||b.id.localeCompare(a.id));
    choices(); renderNotes();
  }
  function renderNotes(){
    const run=$('filter-run').value,q=$('filter-text').value.trim().toLowerCase();
    const list=notes.filter(v=>(!run||v.run===run)&&(!q||[v.code,v.body,v.next].join(' ').toLowerCase().includes(q)));
    $('notes-count').textContent=list.length?`匹配 ${list.length} / ${notes.length} 条手记`:(notes.length?'当前筛选没有匹配手记。':'还没有个人手记。');
    $('note-export').disabled=!notes.length;
    $('more-notes').hidden=list.length<=limit;
    $('note-list').replaceChildren(...list.slice(0,limit).map(v=>{
      const li=el('li'), top=el('div'), heading=el('strong',`${v.day} · ${v.code||'批次复盘'}`), status=el('span',states[v.state]);
      top.className='log-heading'; status.className='pill'; top.append(heading,status); li.append(top,el('p',v.body));
      if (v.next) li.append(el('p',`后续：${v.next}`));
      const meta=el('small',`${names.get(v.run)||v.run} · 更新 ${fmtTime(v.updated)}`), edit=el('button','编辑'); edit.type='button'; edit.onclick=()=>editor(v);
      const bar=el('div'); bar.className='note-actions'; bar.append(meta,edit);
      if (v.code){
        const [page,label]=latestOK(v.run)?['course-latest.html','查覆盖核验']:v.run===repairRun
          ? ['course-blocked-training.html','查补训'] : ['course-missed.html','查历史'];
        const query=new URLSearchParams({code:v.code}); if(latestOK(v.run))query.set('run',v.run);
        const a=el('a',label);a.href=`${page}?${query}`;bar.append(a);
      }
      li.append(bar); return li;
    }));
  }
  async function latestChoice(){
    try {
      const res=await fetch('course-latest-summary.json',{cache:'no-cache',signal:AbortSignal.timeout(5000)});
      if(!res.ok)return;
      const s=await res.json();
      if(latestOK(s.run_id)&&dayOK(s.asof)&&s.audit?.passed===true&&s.audit.differences===0) {
        names.set(s.run_id,`全市场训练复盘 · 截至 ${s.asof}`);choices();if(db)renderNotes();
      }
    } catch { /* Previously saved batches stay available. */ }
  }
  function editor(v=null){
    editing=v; $('note-code').value=v?.code??code; $('note-date').value=v?.day??today();
    $('note-run').value=v?.run||requested||current||$('note-run').options[0]?.value||'';
    $('note-state').value=v?.state||'pending'; $('note-body').value=v?.body||''; $('note-next').value=v?.next||'';
    $('editor').hidden=false; $('new-note').disabled=true; $('note-body').focus();
  }
  function closeEditor(){editing=null; $('editor').hidden=true; choices();}
  function error(e){$('notes-state').textContent=e?.name==='QuotaExceededError'?'浏览器存储空间不足，未保存。':String(e?.message||'本机存储暂不可用。');}
  async function saveNote(e){
    e.preventDefault(); if(syncing)return; syncing=true; $('note-save').disabled=true;
    try {
      const time=new Date().toISOString();
      const v=clean({id:editing?.id||crypto.randomUUID(),run:$('note-run').value,code:$('note-code').value.trim(),day:$('note-date').value,
        body:$('note-body').value.trim(),next:$('note-next').value.trim(),state:$('note-state').value,created:editing?.created||time,updated:time});
      const tx=db.transaction('notes','readwrite'), store=tx.objectStore('notes');
      const done=complete(tx); let conflict=false;
      const req=store.get(v.id);req.onsuccess=()=>{if(editing ? (!req.result||!same(req.result,editing)) : !!req.result){conflict=true;return;} store.put(v);};
      await done;
      if(conflict) throw Error('此条手记已在其他标签页改动。本次未覆盖，可保留草稿后重新打开。');
      closeEditor(); await reload(); $('notes-state').textContent='已保存到当前浏览器。';
    } catch(e){error(e);} finally {syncing=false;$('note-save').disabled=false;}
  }
  function exportNotes(){
    const url=URL.createObjectURL(new Blob([JSON.stringify({format:'macdgp-research-notes',version:1,exported:new Date().toISOString(),notes},null,2)],{type:'application/json'}));
    const a=el('a');a.href=url;a.download=`研究手记-${today()}.json`;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
    $('notes-state').textContent=`已导出全部 ${notes.length} 条手记。`;
  }
  async function importNotes(e){
    const file=e.target.files[0];if(!file)return;
    try {
      if(file.size>32*1024*1024) throw Error('备份超过 32 MiB，未导入。');
      const doc=JSON.parse(await file.text());
      if(doc.format!=='macdgp-research-notes'||doc.version!==1||!Array.isArray(doc.notes)||doc.notes.length>30000)throw Error('不是支持的研究手记备份。');
      const rows=doc.notes.map(clean);
      if(new Set(rows.map(x=>x.id)).size!==rows.length)throw Error('备份含重复编号，未导入。');
      let added=0,duplicates=0,conflicts=0;
      const tx=db.transaction('notes','readwrite'),store=tx.objectStore('notes'),done=complete(tx);
      for(const row of rows){const r=store.get(row.id);r.onsuccess=()=>{if(!r.result){store.add(row);added++;}else if(same(row,r.result)){duplicates++;}else{conflicts++;}};}
      await done;await reload();$('notes-state').textContent=`新增 ${added} 条，重复 ${duplicates} 条，冲突 ${conflicts} 条（保留本机版本）。`;
    } catch(e){error(e);} finally { $('note-file').value=''; }
  }
  async function facts(){
    $('facts-retry').hidden=true;
    try {
      const s=await courseResearch.status();const packet=await courseResearch.read(s,s.journal_sha256,'journal');
      current=packet.run_id;const recordNames={model:'模型排序',signals:'漏选信号'};
      const li=packet.facts.map(f=>{
        if(!runOK(f.run)||!dayOK(f.asof)||!knownLinks.has(f.link)||!Number.isFinite(Date.parse(f.verified_at))) throw Error('记录来源不完整。');
        names.set(f.run,`${recordNames[f.run.split('-')[2]]||'研究'} · 截至 ${f.asof} · ${f.run.split('-').slice(3).join('-')}`);
        const l=el('li'), a=el('a','查看来源'), time=el('small',`核验 ${fmtTime(f.verified_at)} · 数据截至 ${f.asof}`);
        a.href=f.link; const foot=el('div');foot.className='note-actions';foot.append(time,a);
        const more=el('details'),sm=el('summary','批次与来源摘要');more.append(sm,el('code',`${f.run} / SHA-256 ${f.source_sha256}`));
        l.append(el('h3',f.title),el('p',f.finding),el('small',f.limit),foot,more);return l;
      });
      $('facts').replaceChildren(...li);$('facts-state').textContent=''; $('facts-cutoff').textContent=`${li.length} 条研究记录`; choices(); if(db) renderNotes();
    } catch(e){$('facts-state').textContent=e.message;$('facts-retry').hidden=false;}
  }
  $('facts-retry').onclick=facts; $('editor').onsubmit=saveNote; $('note-cancel').onclick=closeEditor;
  $('new-note').onclick=()=>editor(); $('note-export').onclick=exportNotes; $('note-import').onclick=()=>$('note-file').click(); $('note-file').onchange=importNotes;
  $('filter-run').onchange=$('filter-text').oninput=()=>{limit=30;renderNotes();}; $('more-notes').onclick=()=>{limit+=30;renderNotes();};
  $('filter-text').value=code;
  window.addEventListener('focus',()=>{if(db && !syncing)reload().catch(error);});
  Promise.all([facts(),latestChoice(),openDB().catch(()=>{$('notes-state').textContent='当前浏览器无法打开本地手记存储，无法保存。';})]).then(()=>{
    if(requested){$('filter-run').value=requested; if(db)renderNotes();}
    if(location.hash==='#notes' && requested && db && !$('new-note').disabled) editor();
  });
})();
