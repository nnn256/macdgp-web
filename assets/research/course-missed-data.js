/* Shared, testable data path. Only verified immutable packets enter this LRU. */
((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MissedData = api;
})(globalThis, () => {
  'use strict';
  function createLoader({fetcher=globalThis.fetch, digest, decode, maxEntries=6}) {
    const cache = new Map();
    const stats = {requests:0, hits:0, verified:0};
    async function load(path, descriptor, {signal}={}) {
      if (!descriptor || !Number.isInteger(descriptor.bytes) || !/^[a-f0-9]{64}$/.test(descriptor.sha256)) throw Error('档案描述缺失或无效。');
      if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
      const key = `${path}|${descriptor.sha256}|${descriptor.bytes}`;
      if (cache.has(key)) {
        const value=cache.get(key); cache.delete(key); cache.set(key,value); stats.hits++;
        return value;
      }
      stats.requests++;
      const response=await fetcher(`${path}${path.includes('?')?'&':'?'}sha256=${descriptor.sha256}`, {cache:'force-cache', signal});
      if (!response.ok) throw Error(`研究档案暂不可读（HTTP ${response.status}）`);
      const buffer=await response.arrayBuffer();
      if (buffer.byteLength!==descriptor.bytes || await digest(buffer)!==descriptor.sha256) throw Error('档案完整性核验失败，本次数据未展示。');
      const value=await decode(buffer);
      if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
      cache.set(key,value); stats.verified++;
      while (cache.size>maxEntries) cache.delete(cache.keys().next().value);
      return value;
    }
    return {load, stats, clear:()=>cache.clear(), get size(){return cache.size;}};
  }
  function records(packet) {
    const columns=packet.daily_columns;
    if (!Array.isArray(columns) || new Set(columns).size!==columns.length || !Array.isArray(packet.daily)) throw Error('逐日字段无效。');
    return packet.daily.map(values=>{
      if (values.length!==columns.length) throw Error('逐日记录字段数量不一致。');
      return Object.fromEntries(columns.map((key,i)=>[key,values[i]]));
    }).reverse();
  }
  function latestState(packet, asof) {
    if (packet.status==='source_blocked') return 'blocked';
    if (!packet.eligible_days || typeof packet.latest_main_hit!=='boolean') return 'warmup';
    return packet.last_date===asof?'current':'stale';
  }
  function tone(value) {
    return value==null || !Number.isFinite(Number(value)) || Number(value)===0 ? '' : Number(value)>0?'positive':'negative';
  }
  return {createLoader, records, latestState, tone};
});
