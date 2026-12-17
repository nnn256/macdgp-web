(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const runPattern = /^course-latest-(20\d{6})-v[1-9]\d*$/;
  const keys = ['latest', 'through_intermediate', 'prior_only', 'history_blocked'];
  const params = new URLSearchParams(location.search);
  const pin = params.get('run'), diagnostic = params.get('mode') === 'diagnostic';
  const fmt = new Intl.NumberFormat('zh-CN');
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const sameDay = (run, day) => typeof run === 'string' && typeof day === 'string' &&
    /^20\d{2}-\d{2}-\d{2}$/.test(day) && runPattern.exec(run)?.[1] === day.replaceAll('-', '');
  const compareRuns = (a,b) => a.localeCompare(b, 'en', {numeric:true});
  const clock = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai', dateStyle:'short', timeStyle:'medium', hourCycle:'h23'});
  const latePairNote = $('report-late-pair');
  let current, timer, busy = false;

  async function json(path) {
    const r = await fetch(path, {cache:'no-store', signal:AbortSignal.timeout(10000)});
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return r.json();
  }
  function validate(report, summary) {
    const r = report, c = summary.coverage;
    const generated = Date.parse(r.generated_at), checked = Date.parse(r.checked_at);
    if (r.schema !== 1 || r.run_id !== summary.run_id || r.asof !== summary.asof || r.roster !== summary.roster ||
        r.future_outcome !== 'pending_window' || !count(r.roster) || r.roster === 0 ||
        keys.some(k => !count(c?.[k] ?? 0) || (c?.[k] ?? 0) !== (r.coverage?.[k] ?? 0)) ||
        keys.reduce((n, k) => n + (c?.[k] ?? 0), 0) !== r.roster ||
        (diagnostic ? r.scope !== 'partial_verified_prefixes' || !(c.latest > 0 && c.latest < r.roster*.97) ||
          !count(r.dated_closes) || r.dated_closes < r.roster*.97 || r.dated_closes > r.roster :
          r.scope != null || !(c.latest >= r.roster*.97)) ||
        !count(r.observation_rows) || r.observation_rows > c.latest || !count(r.signal_rows) ||
        r.signal_rows > r.observation_rows || !Array.isArray(r.signals) || r.signals.length !== 6 ||
        r.signals.some(s => typeof s.name !== 'string' || typeof s.definition !== 'string' || !count(s.count) || s.count > r.signal_rows) ||
        r.signals.reduce((n, s) => n + s.count, 0) < r.signal_rows ||
        !/^[0-9a-f]{64}$/.test(r.input_sha256) || !Number.isFinite(checked) || !(generated >= checked)) {
      throw new Error('report_batch_mismatch');
    }
  }
  function render(r) {
    $('report-dates').textContent = `收盘日 ${r.asof} · 对账完成 ${clock.format(Date.parse(r.checked_at))} · 报告生成 ${clock.format(Date.parse(r.generated_at))}（北京时间）`;
    const labels = {'latest':'核验到收盘日','through_intermediate':'较早日线','prior_only':'沿用旧档','history_blocked':'历史受阻'};
    $('report-coverage').replaceChildren(...keys.map(k => {
      const item = document.createElement('span'), value = document.createElement('b');
      item.append(labels[k], value);
      value.textContent = k === 'latest' ? `${fmt.format(r.coverage.latest)} / ${fmt.format(r.roster)}` : fmt.format(r.coverage[k] ?? 0);
      return item;
    }));
    $('signal-note').textContent = `当日原主规则未命中且符合观察资格 ${fmt.format(r.observation_rows)} 只；其中 ${fmt.format(r.signal_rows)} 只出现至少一类特征。每只股票可同时出现多类。`;
    $('report-signals').replaceChildren(...r.signals.map(s => {
      const row = document.createElement('tr');
      const name = document.createElement('th'); name.scope = 'row'; name.textContent = s.name;
      const condition = document.createElement('td'); condition.className = 'condition'; condition.textContent = s.definition;
      const total = document.createElement('td'); total.className = 'num'; total.textContent = fmt.format(s.count);
      row.append(name, condition, total);
      return row;
    }));
    const run = encodeURIComponent(r.run_id);
    $('report-source').href = diagnostic ? `course-gpu-daily.html?mode=diagnostic&run=${run}` : `course-latest.html?run=${run}`;
    $('report-gpu').href = `course-gpu-daily.html?run=${run}`;
    $('report-gpu').hidden = $('report-gpu-divider').hidden = diagnostic;
    $('report-permalink').href = diagnostic ? `?mode=diagnostic&run=${run}` : `?run=${run}`;
    $('daily-report').hidden = false;
  }
  function catalogRows(catalog) {
    if (catalog?.schema !== 1 || !Array.isArray(catalog.reports) || catalog.reports.length > 20) return [];
    return catalog.reports.filter(r => r && sameDay(r.run_id,r.asof) && count(r.latest) &&
      count(r.roster) && r.latest > 0 && r.latest < r.roster*.97).sort((a,b) => compareRuns(b.run_id,a.run_id));
  }
  function supplements(reports, replay) {
    const items = reports.filter(r => r.run_id !== current.run_id).map(r => {
      const line = document.createElement('li'), a = document.createElement('a');
      a.href = `?mode=diagnostic&run=${encodeURIComponent(r.run_id)}`;
      a.textContent = `${r.asof} 补核日报`;
      line.append(a, ` · ${fmt.format(r.latest)} / ${fmt.format(r.roster)} 只核验到收盘日`);
      if (!diagnostic && r.asof === current.asof) line.append(' · 早期留档，已有同日正式日报');
      return line;
    });
    $('diagnostic-list').replaceChildren(...items);
    $('diagnostic-reports').hidden = !items.length;
    $('replay-status').hidden = true;
    if (replay?.schema === 1 && replay.coverage_scope === 'research_replay' &&
        /^20\d{2}-\d{2}-\d{2}$/.test(replay.asof)) {
      const label = {capturing:'补取中', fitting:'复训中', verifying:'对账中', complete:'对账完成', blocked:'受阻'}[replay.phase];
      if (label) {
        const details = [`${replay.asof} 闭合分钟线回放：${label}`];
        if (replay.phase === 'complete') {
          const f = key => fmt.format(replay.replay_codes[key]);
          const fields = ['1m','5m','dual'];
          if (fields.slice(0,2).every(key => count(replay.replay_codes?.[key]))) {
            details.push(`1 分钟 ${f('1m')} 股，5 分钟 ${f('5m')} 股`);
          }
          if (fields.every(key => count(replay.recorded?.[key]))) {
            details.push(`现场有效标签（1 分钟／5 分钟／双周期）：${fields.map(key => fmt.format(replay.recorded[key])).join(' / ')}`);
          }
        }
        if (replay.phase === 'blocked' && typeof replay.reason === 'string') details.push(replay.reason);
        $('replay-status').textContent = details.join(' · ');
        $('replay-status').hidden = false;
      }
    }
  }
  function progressStatus(p) {
    const label = {waiting_close:'等待当日收盘数据','checking_close':'核验收盘数据中', reconciling:'逐股对账中',
      reconciling_retry:'补核后逐股对账中', waiting_content_retry:'等待补核', checking_content:'检查待补数据',
      content_retrying:'补核数据中', pair_retrying:'补核成交字段中', retrying_transport:'重取行情响应中',
      source_paused:'数据源已暂停', retrying:'重试数据核验', fitting:'复训中',
      walking:'滚动验证及发布中', downloading:'采集日线中', downloaded:'日线采集完成，等待核验',
      blocked:'未达到发布条件', baseline_needed:'等待新的历史基线'};
    if (!pin && /^20\d{2}-\d{2}-\d{2}$/.test(p?.asof || '') && p.asof > current.asof && Object.hasOwn(label,p.phase)) {
      const details = [`${p.asof} ${label[p.phase]}`];
      const reconciling = ['reconciling', 'reconciling_retry'].includes(p.phase);
      const hasProgress = count(p.done) && count(p.total) && p.total > 0 && p.done <= p.total;
      if (hasProgress) {
        const unit = reconciling ? '只' : '份响应';
        details.push(`已处理 ${fmt.format(p.done)} / ${fmt.format(p.total)} ${unit}`);
      }
      if (count(p.latest) && count(p.roster) && p.roster > 0 && p.latest <= p.roster) {
        if (!reconciling) {
          details.push(`已核验到收盘日 ${fmt.format(p.latest)} / ${fmt.format(p.roster)} 只`);
        } else if (hasProgress && p.latest <= p.done) {
          details.push(`本轮已处理的股票中，${fmt.format(p.latest)} 只核验到收盘日`);
        }
      }
      if (p.phase === 'waiting_content_retry' && Number.isFinite(Date.parse(p.retry_after))) {
        details.push(`${clock.format(Date.parse(p.retry_after))} 后可重试`);
      }
      if (Number.isFinite(Date.parse(p.updated_at))) {
        details.push(`状态更新于 ${clock.format(Date.parse(p.updated_at))}`);
      }
      return details.join('，');
    }
    return '';
  }
  function latePairStatus(p) {
    if (pin || p?.schema !== 1 || !sameDay(p.run_id,p.asof) || p.asof < current.asof ||
        (!diagnostic && p.asof === current.asof) || compareRuns(p.run_id,current.run_id) <= 0 ||
        !count(p.done) || !count(p.total) || !p.total || p.done > p.total) return '';
    const at = Date.parse(p.updated_at);
    if (!Number.isFinite(at) || at > Date.now() + 60000) return '';
    const label = `${p.asof} 晚间补核`;
    const processed = `${fmt.format(p.done)} / ${fmt.format(p.total)}`;
    const updated = `状态更新于 ${clock.format(at)}`;
    const active = ['pair_retrying','checking_pairs','preparing'].includes(p.phase);
    if (active && Date.now() - at > 5 * 60 * 1000) return `${label}：进度暂未更新 · ${updated}`;
    let text;
    if (p.phase === 'pair_retrying') {
      text = `已处理 ${processed} 份响应（含失败响应）`;
    } else if (p.phase === 'checking_pairs' && count(p.advanced) && p.advanced <= p.done) {
      text = `已核对 ${processed} 只，${fmt.format(p.advanced)} 只历史可延长`;
    } else if (p.phase === 'preparing' && count(p.latest) && p.latest <= p.done) {
      text = `已对账 ${processed} 只，其中 ${fmt.format(p.latest)} 只核验到收盘日`;
    } else if (['rechecked','source_paused'].includes(p.phase) && count(p.advanced) && p.advanced <= p.done) {
      const step = p.phase === 'source_paused' ? '来源取数已暂停' : '响应检查完成';
      if (count(p.latest) && count(p.roster) && p.roster > 0 && p.latest <= p.roster) {
        text = `${step}，逐股对账后同日覆盖 ${fmt.format(p.latest)} / ${fmt.format(p.roster)} 只`;
      } else {
        text = `${step}，${fmt.format(p.advanced)} 只历史可延长` + (p.advanced ? '，待全市场逐股对账' : '');
      }
    }
    return text ? `${label}：${text} · ${updated}` : '';
  }
  function recoveryStatus(p) {
    if (pin || p?.schema !== 1 || !sameDay(p.run_id,p.asof) || p.asof <= current.asof ||
        !/^20\d{2}-\d{2}-\d{2}$/.test(p.donor_asof) || p.donor_asof <= p.asof ||
        !count(p.roster) || !p.roster || !Number.isFinite(Date.parse(p.updated_at))) return '';
    const title = `${p.asof} 跨日补核（回执来自 ${p.donor_asof}）`;
    if (p.phase === 'recovered' && count(p.latest_before) && count(p.latest_expected) &&
        p.latest_before <= p.latest_expected && p.latest_expected <= p.roster) {
      const extra = p.latest_expected - p.latest_before;
      return `${title}：日线对账完成，同日覆盖 ${fmt.format(p.latest_expected)} / ${fmt.format(p.roster)} 只，补回 ${fmt.format(extra)} 只`;
    }
    if (['checking_pairs','verifying_recovery'].includes(p.phase) && count(p.done) && count(p.total) &&
        p.done <= p.total && p.total <= p.roster) {
      const aged = Date.now() - Date.parse(p.updated_at) > 5 * 60 * 1000;
      const phase = aged ? '进度暂未更新' : p.phase === 'checking_pairs' ? '核对缺口' : '复算并核验';
      return `${title}：${phase}，已处理 ${fmt.format(p.done)} / ${fmt.format(p.total)} 只`;
    }
    return '';
  }
  async function load() {
    if (busy || document.hidden) return;
    clearTimeout(timer); busy = true;
    try {
      if (pin !== null && !runPattern.test(pin)) throw new Error('bad_report_link');
      const optional = path => pin ? Promise.resolve(null) : json(path).catch(() => null);
      const catalog = optional('course-missed-diagnostic-catalog.json').then(catalogRows);
      const selected = diagnostic && !pin ? catalog.then(rows => {
        if (!rows.length) throw new Error('no_diagnostic_report');
        return rows[0];
      }) : Promise.resolve(null);
      const summary = selected.then(row => json(diagnostic ? `${pin || row.run_id}-missed-diagnostic-report.json` :
        pin ? `${pin}-summary.json` : 'course-latest-summary.json'));
      const officialReplay = diagnostic ? null : optional('course-intraday-replay-status.json');
      const [s,p,reports,recovery,latePair,row,replayed] = await Promise.all([summary,
        optional('course-continuous-progress.json'), catalog, optional('course-cross-close-progress.json'),
        optional('course-late-pair-progress.json'), selected, officialReplay]);
      if (!sameDay(s.run_id,s.asof) || (pin && s.run_id !== pin) || (row &&
          (s.run_id !== row.run_id || s.asof !== row.asof || s.roster !== row.roster || s.coverage?.latest !== row.latest)) ||
          (!diagnostic && (s.audit?.passed !== true || s.audit.differences !== 0))) throw new Error('unverified_report');
      if (current?.run_id !== s.run_id) {
        const r = diagnostic ? s : await json(`${s.run_id}-missed-report.json`);
        validate(r,s);
        render(r); current = r;
      }
      const replay = diagnostic ? await json(`course-intraday-replay-${s.asof}.json`).catch(() => null) : replayed;
      supplements(reports,replay);
      $('report-state').textContent = `${current.asof} ${diagnostic ? `${pin ? '固定补核归档' : '最新补核日报'} · 同日覆盖不足 97%` : pin ? '固定归档' : '最新已核验收盘日报'}`;
      const late = latePairNote ? latePairStatus(latePair) : '';
      const progress = late && p?.asof === latePair.asof && ['blocked','source_paused'].includes(p.phase) ? '' : progressStatus(p);
      $('report-progress').textContent = progress;
      $('report-progress').hidden = !progress;
      if (latePairNote) {
        latePairNote.textContent = late;
        latePairNote.hidden = !late;
      }
      const repair = recoveryStatus(recovery);
      $('report-recovery').textContent = repair;
      $('report-recovery').hidden = !repair;
      $('report-retry').hidden = true;
    } catch {
      $('report-state').textContent = current ? `最新日报暂未能读取，继续显示 ${current.asof} 已核验日报。` :
        `${pin ? '该批次' : '最新批次'}的日报暂未生成或无法读取。`;
      $('report-progress').hidden = true;
      if (latePairNote) latePairNote.hidden = true;
      $('report-recovery').hidden = true;
      $('report-retry').hidden = false;
    } finally {
      busy = false;
      if (!pin && !document.hidden) timer = setTimeout(load, 30000);
    }
  }
  $('report-mode').textContent = pin ? diagnostic ? '固定补核归档' : '固定收盘归档' : diagnostic ? '补核日报' : '收盘日报';
  if (!pin) $(diagnostic ? 'report-latest-diagnostic' : 'report-latest-official')?.setAttribute('aria-current','page');
  $('report-retry').addEventListener('click', load);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(timer);
    else if (!pin || !current) void load();
  });
  void load();
})();
