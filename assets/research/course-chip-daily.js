'use strict';

(() => {
  const format = new Intl.NumberFormat('zh-CN');
  const shanghai = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric',
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const stamp = s => typeof s === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(s) ? Date.parse(s) : NaN;
  const day = s => typeof s === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(s) ? s : null;
  const int = x => Number.isSafeInteger(x) && x >= 0;
  const n = x => int(x) ? format.format(x) : '—';
  const counts = (a, b) => `${n(a)} / ${n(b)}`;
  const when = s => Number.isFinite(stamp(s)) ? shanghai.format(new Date(s)).slice(5) : '—';
  const key = s => s?.startedAt && s?.finishedAt ? `${s.startedAt}/${s.finishedAt}` : null;
  const isRecent = (time, at, limit) => Number.isFinite(time) && time <= at + 2000 && at - time <= limit;
  const continuous = t => {
    const local = shanghai.format(t);
    const weekday = new Date(`${local.slice(0, 10)}T00:00:00Z`).getUTCDay();
    const hms = local.slice(-8);
    return weekday > 0 && weekday < 6 && (hms >= '09:30:00' && hms < '11:30:00' || hms >= '13:00:00' && hms < '15:00:00');
  };

  function project(snapshot, at) {
    const { stocks, meta } = snapshot, scan = meta?.monitor, coverage = meta?.universeCoverage;
    if (!Array.isArray(stocks) || !coverage || !int(coverage.total) || !scan) return null;
    const start = stamp(scan.startedAt), end = stamp(scan.finishedAt), built = stamp(meta.snapshotBuiltAt);
    const maxAge = (int(coverage.quoteMaxAgeSeconds) && coverage.quoteMaxAgeSeconds > 0 ? Math.min(coverage.quoteMaxAgeSeconds, 60) : 30) * 1000;
    if (scan.state !== 'connected' || scan.quoteVerificationPending === true || scan.done !== scan.total ||
        scan.total !== coverage.total || !Array.isArray(scan.referenceOnlyCodes) || !Array.isArray(scan.missingCodes) ||
        !int(scan.cycleSuccess) || scan.cycleSuccess < 1 || scan.total !== scan.cycleSuccess + scan.missingCodes.length ||
        !(start <= end && end <= built) || !isRecent(end, at, maxAge) || !isRecent(built, at, maxAge)) return null;
    const except = new Set([...scan.missingCodes, ...scan.referenceOnlyCodes]);
    const model = meta.chipModel || {}, history = day(meta.asOf);
    const readyDate = day(model.expectedHistoryAsOf);
    let quotes = 0, available = 0, current = 0, activeRows = 0;
    const seen = new Set();
    for (const r of stocks) {
      if (r.directoryActive !== true) continue;
      if (typeof r.code !== 'string' || seen.has(r.code)) return null;
      seen.add(r.code);
      activeRows++;
      if (r.quoteFresh !== true || r.quoteReferenceOnly === true || except.has(r.code)) continue;
      const q = r.quote, c = r.chipEstimate, received = stamp(q?.receivedAt);
      if (!(start <= received && received <= end) || !isRecent(received, at, maxAge) ||
          !Number.isFinite(q.price) || q.price <= 0) continue;
      quotes++;
      if (c?.available !== true || c.isEstimate !== true || c.intradayVolumeIncluded !== false ||
          stamp(c.quoteReceivedAt) !== received || !Number.isFinite(c.profitPercent) || c.profitPercent < 0 || c.profitPercent > 100) continue;
      available++;
      if (history && history === readyDate && c.historyAsOf === history && c.expectedHistoryAsOf === history &&
          c.historyStale === false && c.fullWindow === true && c.usedBars === 250) current++;
    }
    if (activeRows !== coverage.total || !quotes || quotes > scan.cycleSuccess) return null;
    return { key: key(scan), start, end, maxAge, total: coverage.total, quotes, available, current, history,
      session: meta.sessionActive === true && continuous(start) && continuous(end),
      finished: scan.finishedAt, evaluated: model.evaluatedAt, failed: scan.failedBatches };
  }

  const phases = {
    waiting_close: '等待当天闭合日线', checking_close: '独立收盘核验', downloading: '取原价与后复权日线',
    downloaded: '已收齐请求回执，等待逐股核验', source_paused: '数据源暂缓', retrying: '补取传输失败的响应',
    retrying_transport: '定向补取传输失败的回执', pair_retrying: '成对补取原价和后复权日线',
    reconciling: '核对日线、追加并结算观察', waiting_content_retry: '等待数据源补齐后再取',
    checking_content: '核对缺日线的回执', content_retrying: '定向补取缺日期日线', reconciling_retry: '逐股核验补取日线',
    fitting: '复训与独立排序对账', walking: '逐月验证与封存', complete: '本交易日已核验发布',
    blocked: '覆盖或核验受阻', baseline_needed: '新年度历史基准待建立'
  };
  const running = new Set(['checking_close', 'downloading', 'retrying', 'retrying_transport', 'reconciling',
    'checking_content', 'content_retrying', 'pair_retrying', 'reconciling_retry', 'fitting', 'walking']);
  const sameRunDay = s => !!day(s?.asof) &&
    /^course-latest-(20\d{6})-v[1-9]\d*$/.exec(s.run_id)?.[1] === s.asof.replaceAll('-', '');

  const summaryMatches = s => s?.audit?.passed === true && s.audit.differences === 0 &&
    sameRunDay(s) &&
    int(s.roster) && s.roster > 0 && int(s.coverage?.latest) && s.coverage.latest >= Math.ceil(s.roster * .97) &&
    s.coverage.latest <= s.roster && int(s.sources?.dated_closes) && s.sources.dated_closes >= Math.ceil(s.roster * .97) &&
    s.sources.dated_closes <= s.roster;

  function minuteJob(s, at) {
    if (s?.schema !== 1 || !day(s.asof) || s.research_only !== true || !Number.isFinite(stamp(s.updated_at))) return null;
    const phases = { capturing:'正取原生分钟线', fitting:'复训中', verifying:'核验回放与盘中实录', publishing:'汇总同日模型报告', blocked:'当日复训待核' };
    if (s.phase !== 'complete') {
      const phase = phases[s.phase];
      if (!phase) return null;
      const stale = s.phase !== 'blocked' && !isRecent(stamp(s.updated_at), at, 10 * 60 * 1000);
      return [s.asof, stale ? '进度待确认' : phase, s.phase === 'capturing' && ['1m','5m','30m'].includes(s.period) ? s.period : '', when(s.updated_at)].filter(Boolean).join(' · ');
    }
    if (!int(s.kernel_launches) || !s.kernel_launches || !int(s.validation_accepted) || s.validation_accepted > 3 ||
        !day(s.daily_background_asof) || s.daily_background_asof >= s.asof ||
        !['1m','5m','dual'].every(p => int(s.replay?.[p]) && int(s.recorded?.[p]))) return null;
    const recorded = `实录标签 1 分钟 ${n(s.recorded['1m'])}，5 分钟 ${n(s.recorded['5m'])}，双周期 ${n(s.recorded.dual)}`;
    if (s.coverage_scope === 'research_replay') {
      return `${s.asof} · 回放已核验 · 回放窗口 1 分钟 ${n(s.replay['1m'])}，5 分钟 ${n(s.replay['5m'])}，双周期 ${n(s.replay.dual)} · ${recorded}`;
    }
    return `${s.asof} · CUDA 复训已核验 · ${recorded} · 回放日线背景截至 ${s.daily_background_asof}`;
  }

  function gpuJob(s, at) {
    if (s?.schema !== 1 || !day(s.asof) || !['running','complete','differences','blocked'].includes(s.phase) ||
        ![s.roster,s.eligible,s.checked,s.computed,s.passed,s.differences,s.kernel_launches].every(int) ||
        !(s.passed+s.differences<=s.computed && s.computed<=s.checked && s.checked<=s.roster && s.eligible<=s.roster)) return null;
    const timely=isRecent(stamp(s.updated_at),at,120000);
    let result;
    if (s.phase==='complete') {
      if (s.checked!==s.roster || s.differences!==0 || !s.kernel_launches || s.passed!==s.eligible || s.computed!==s.passed) return null;
      if (['verified_prefixes', 'partial_verified_prefixes'].includes(s.scope)) {
        if (![s.latest,s.computed_latest,s.computed_earlier,s.source_blocked].every(int) || s.latest!==s.computed_latest ||
            s.computed_latest+s.computed_earlier!==s.passed || s.passed+s.source_blocked!==s.roster) return null;
        result=`CUDA 对账通过 · 当日 ${n(s.computed_latest)} 只 · 较早日线 ${n(s.computed_earlier)} 只 · ${n(s.source_blocked)} 只历史受阻`;
      } else {
        result=`CUDA 对账通过 · 当日 ${n(s.passed)} 只 · ${n(s.roster-s.eligible)} 只缺当日输入`;
      }
    } else if (s.phase==='running') {
      result=`${timely?'CUDA 复算中':'进度待确认'} · 已核 ${counts(s.checked,s.roster)} · 已计算 ${counts(s.computed,s.eligible)} 只`;
    } else {
      result=s.phase==='differences'?`计算完成 · ${n(s.differences)} 只对账有差异`:'复算受阻 · 保留已有结果';
    }
    return [s.asof,result,s.kernel_launches?`${n(s.kernel_launches)} 次 CUDA 内核`:'',when(s.updated_at)].filter(Boolean).join(' · ');
  }

  function gpuDiagnostic(s, at, publishedDay) {
    if (s?.schema !== 1 || s.scope !== 'partial_verified_prefixes' || !sameRunDay(s) ||
        (publishedDay && s.asof <= publishedDay) || !int(s.roster) || !int(s.latest) ||
        !(s.latest > 0 && s.latest < s.roster * .97) || !Number.isFinite(stamp(s.updated_at))) return null;
    if (s.phase === 'fitting' || (s.phase === 'blocked' && s.checked == null)) {
      const phase = s.phase === 'blocked' ? '拟合样本核验受阻' :
        isRecent(stamp(s.updated_at), at, 10 * 60 * 1000) ? '正在核对拟合样本' : '进度待确认';
      return `${s.asof} · ${phase} · 当日日线 ${counts(s.latest, s.roster)} 只 · ${when(s.updated_at)}`;
    }
    return gpuJob(s, at);
  }

  function minuteReplay(s, at, publishedDay) {
    if (s?.coverage_scope !== 'research_replay' || !sameRunDay(s) || (publishedDay && s.asof <= publishedDay)) return null;
    return minuteJob(s, at);
  }

  if (typeof module === 'object' && module.exports) module.exports = { project, summaryMatches, continuous, minuteJob, gpuJob, gpuDiagnostic, minuteReplay };
  if (typeof document === 'undefined') return;
  const $ = id => document.getElementById(id);
  const text = (id, value) => { const node = $(id); if (node.textContent !== value) node.textContent = value; };
  const fetchJSON = async (path, timeout = 6500) => {
    const reply = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(timeout) });
    if (!reply.ok || reply.headers.get('X-Workbench-Snapshot') === 'history') throw new Error(`status_${reply.status}`);
    return reply.json();
  };
  let latest, bookAt = 0, quoteProgress = null, lastVerifyAt = 0, marketError = false;
  let bankAt = 0, published = null, runningPoll = false, wake = false, timer;
  let gpuReleaseDay, minuteReleaseDay, diagnostic, replay;

  function showMarket() {
    const at = Date.now();
    const active = quoteProgress?.sessionActive === true && continuous(at);
    const usable = latest && isRecent(latest.end, at, latest.maxAge);
    const live = usable && !marketError && active && latest.session;
    const label = marketError ? '行情状态暂不可用' : live ? '交易时段 · 随核验报价重估' :
      active ? '交易时段 · 等待本轮核验' : quoteProgress ? `${quoteProgress.session || '非交易时段'} · 最近轮次回看` : '等待读取行情';
    $('chip-session').dataset.tone = live ? 'live' : marketError || active ? 'stale' : 'history';
    text('chip-session', label);
    text('chip-quotes', usable ? counts(latest.quotes, latest.total) : '—');
    text('chip-available', usable ? counts(latest.available, latest.quotes) : '—');
    text('chip-current-history', usable && latest.history ? counts(latest.current, latest.quotes) : '—');
    const prior = latest ? `上次核验轮 ${when(latest.finished)}` : '';
    text('chip-round', usable ? `${live ? '本轮' : '最近核验轮'} ${when(latest.finished)} · 计算 ${when(latest.evaluated)} · 已闭合历史 ${latest.history || '待核'} · 失败 ${n(latest.failed)} 批` :
      [prior, '等待新的同轮报价和估算'].filter(Boolean).join(' · '));
  }

  function showBook(d, c) {
    const b = c?.build || {};
    const daily = { running: '处理中', completed: '已完成', partial: '部分完成', idle: '等待更新', error: '更新受阻', interrupted: '上次中断' };
    const target = day(d?.state === 'running' ? d.workingAsOf : d?.asOf);
    text('chip-daily', d ? `${target || '日期待定'} · ${daily[d.state] || '待核'} · 已处理 ${counts(d.done, d.total)} · 失败 ${n(d.failures)} · ${when(d.updatedAt || d.startedAt)}` : '日线状态暂不可用');
    const p = b.progress || b;
    const build = b.building === true || b.state === 'running' ? `${p.phase === 'anchors' ? '对齐原价 / 复权' : '重建成本分布'} ${counts(p.completed, p.total)}` :
      b.built === true ? `建成 ${when(b.builtAt || b.finishedAt)} · 模型 ${counts(b.modelReady, b.requested || c?.requested)} · 原价校准 ${n(b.anchorReady)}` : '等待模型建成';
    text('chip-build', c ? `${build} · 目标历史日期 ${day(b.expectedHistoryAsOf ?? c.expectedHistoryAsOf) || '待核'}` : '成本模型状态暂不可用');
    bookAt = Date.now();
  }

  async function market() {
    try {
      try {
        quoteProgress = await fetchJSON('/api/quote-scan');
        if (quoteProgress.schemaVersion !== 1) throw new Error('scan_contract');
      } catch {
        quoteProgress = null;
      }
      const q = quoteProgress, scan = q?.scan, finished = q?.lastFinished;
      const need = !q || scan?.state === 'connected' && finished?.state === 'completed' && key(finished) !== latest?.key ||
        Date.now() - lastVerifyAt > (q.sessionActive === true ? 18000 : 24000);
      if (need) {
        lastVerifyAt = Date.now();
        const packet = await fetchJSON('/api/snapshot?view=dashboard', 9000);
        const meta = packet.meta;
        if (!meta?.monitor || !meta.dailyRefresh) throw new Error('snapshot_contract');
        if (!q) quoteProgress = { session: meta.session, sessionActive: meta.sessionActive };
        const next = project(packet, Date.now());
        if (next && (!latest || next.end >= latest.end)) latest = next;
        showBook(meta.dailyRefresh, meta.chipModel);
      } else if (Date.now() - bookAt > 17000) {
        const s = await fetchJSON('/api/status');
        showBook(s.dailyRefresh, s.chipModel);
      }
      marketError = scan?.state === 'error';
    } catch {
      marketError = true;
      if (Date.now() - bookAt > 40000) showBook(null, null);
    }
    showMarket();
  }

  async function research() {
    try {
      const s = await fetchJSON('course-continuous-progress.json');
      const stale = running.has(s.phase) && !isRecent(stamp(s.updated_at), Date.now(), 10 * 60 * 1000);
      const checkingStocks = ['reconciling', 'reconciling_retry'].includes(s.phase);
      const pair = int(s.done) && int(s.total) ? `${counts(s.done, s.total)} ${checkingStocks ? '只' : '份回执'}` : '';
      const coverage = int(s.latest) && int(s.roster) ? `${checkingStocks ? '本轮已核到当日' : '当日覆盖'} ${counts(s.latest, s.roster)}` : '';
      const received = s.phase === 'retrying_transport' && int(s.accepted_http) ? `收到正文 ${n(s.accepted_http)} 份` : '';
      text('chip-job', [day(s.asof), stale ? '进度超时，待确认' : phases[s.phase] || '任务状态待核', pair, received, coverage,
        s.reason, s.phase === 'waiting_content_retry' && s.retry_after ? `可补取时间 ${when(s.retry_after)}` : '', when(s.updated_at)].filter(Boolean).join(' · '));
      $('chip-job').dataset.tone = stale || s.phase === 'blocked' || s.phase === 'source_paused' ? 'stale' : 'normal';
      if (s.phase === 'complete' && published?.asof !== s.asof) bankAt = 0;
    } catch {
      text('chip-job', '任务状态暂不可用');
      $('chip-job').dataset.tone = 'stale';
    }
    if (Date.now() - bankAt < 30000) return;
    bankAt = Date.now();
    try {
      const s = await fetchJSON('course-latest-summary.json');
      if (!summaryMatches(s)) throw new Error('release_not_verified');
      published = s;
      text('chip-published', `${s.asof} · 当日覆盖 ${counts(s.coverage.latest, s.roster)} · 对账通过`);
      $('chip-release-link').href = `course-latest.html?run=${encodeURIComponent(s.run_id)}`;
      $('chip-release-link').hidden = false;
    } catch {
      text('chip-published', published ? `${published.asof} · 上次已核发布，当前索引暂不可读` : '已核验批次暂不可读');
      $('chip-release-link').hidden = true;
    }
  }

  async function gpuClose() {
    try {
      const packet = await fetchJSON('course-gpu-close-status.json');
      const status = gpuJob(packet, Date.now());
      if (!status) throw new Error('gpu_close_contract');
      if (packet.phase === 'complete' && (!gpuReleaseDay || packet.asof > gpuReleaseDay)) gpuReleaseDay = packet.asof;
      text('chip-gpu-close',status);
    } catch {
      text('chip-gpu-close','暂无可用的收盘复算回执');
    }
  }

  async function minuteResearch() {
    try {
      const packet = await fetchJSON('course-intraday-daily-status.json');
      const status = minuteJob(packet, Date.now());
      if (!status) throw new Error('minute_fit_contract');
      text('chip-minute-fit', status);
      if (packet.phase === 'complete' && packet.overview_file === `course-all-models-${packet.asof.replaceAll('-','')}.html`) {
        if (!minuteReleaseDay || packet.asof > minuteReleaseDay) minuteReleaseDay = packet.asof;
        $('chip-model-overview').href=packet.overview_file;
      }
    } catch {
      text('chip-minute-fit', '暂无可用的分时复训回执');
    }
  }

  function showSupplement(id, value) {
    $(id + '-row').hidden = !value;
    text(id, value || '');
  }

  async function loadSupplements() {
    const [gpu, minute] = await Promise.allSettled([
      fetchJSON('course-gpu-diagnostic-status.json'), fetchJSON('course-intraday-replay-status.json')
    ]);
    if (gpu.status === 'fulfilled') diagnostic = gpu.value;
    if (minute.status === 'fulfilled') replay = minute.value;
  }

  function showSupplements() {
    const at = Date.now();
    const gpuText = gpuDiagnostic(diagnostic, at, gpuReleaseDay);
    if (gpuText) $('chip-gpu-diagnostic-link').href = `course-gpu-daily.html?mode=diagnostic&run=${encodeURIComponent(diagnostic.run_id)}`;
    showSupplement('chip-gpu-diagnostic', gpuText);
    showSupplement('chip-minute-replay', minuteReplay(replay, at, minuteReleaseDay));
  }

  async function poll() {
    if (runningPoll || document.hidden) return;
    runningPoll = true;
    try {
      await Promise.allSettled([market(), research(), gpuClose(), minuteResearch(), loadSupplements()]);
      showSupplements();
    }
    finally {
      runningPoll = false;
      const checked = latest && isRecent(latest.end, Date.now(), latest.maxAge / 2);
      const observing = quoteProgress?.scan?.state === 'running' || quoteProgress?.scan?.state === 'connected';
      const delay = observing && !checked ? 1500 : quoteProgress?.sessionActive === true ? 3500 : 8000;
      if (!document.hidden) timer = setTimeout(poll, wake ? 0 : delay);
      wake = false;
    }
  }
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer);
    if (!document.hidden) { showMarket(); if (runningPoll) wake = true; else poll(); }
  });
  if (location.protocol !== 'file:') poll();
  else text('chip-session', '离线历史归档');
})();
