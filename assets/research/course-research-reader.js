'use strict';
window.courseResearch = (() => {
  const validRun = v => typeof v === 'string' && /^course-missed-model-[a-z0-9-]+$/.test(v);
  const validHash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  async function status(signal) {
    const opening=window.courseModelOpening; delete window.courseModelOpening;
    const r=(opening && await opening) || await fetch('course-missed-model-status.json',{cache:'no-store',signal});
    if (!r.ok) throw Error('暂时无法读取批次状态。');
    return r.json();
  }
  async function read(s,hash,kind,signal) {
    if (s.phase!=='complete' || !s.audit_passed || !validRun(s.run_id) || !validHash(hash)) throw Error('批次或核验摘要无效。');
    const base = `missed/models/${s.run_id}`;
    let bytes;
    if (kind==='summary' && typeof s.view_inline==='string') bytes=new TextEncoder().encode(s.view_inline);
    else {
      const r = await fetch(kind==='legacy'?`${base}.json?sha256=${hash}`:`${base}/${hash}.json`,{cache:'force-cache',signal});
      if (!r.ok) throw Error('暂时无法读取此研究记录。');
      bytes = await r.arrayBuffer();
    }
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
    if (digest!==hash) throw Error('文件校验不一致，请重新读取。');
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (data.run_id!==s.run_id || data.asof!==s.asof || (kind!=='legacy' && data.kind!==kind)) throw Error('文件与当前批次不符。');
    return data;
  }
  return {status,read};
})();
