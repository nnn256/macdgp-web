(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const text = (id, value) => { $(id).textContent = value; };
  const count = value => Number(value || 0).toLocaleString('zh-CN');
  const state = value => ({running:'运行中',prepare:'刷新输入／CPU 基准',preflight:'GPU 数值预检',gpu:'GPU 全市场重算',audit:'最终独立对账',wait_original:'等待原项目扫描',complete:'计算完成',interrupted:'已中断，请查看原因',completed:'完成',partial:'部分完成',queued:'排队中',error:'失败'}[value] || value || '等待开始');
  const progress = (id, done, total) => {
    const value = total ? Math.min(100, 100 * done / total) : 0;
    $(id + '-bar').style.width = `${value}%`;
    $(id + '-progress').setAttribute('aria-valuenow', value.toFixed(1));
  };
  const optionalJSON = async file => {
    try {
      const r = await fetch(file, {cache:'no-store'});
      return r.ok ? await r.json() : null;
    } catch { return null; }
  };
  let busy = false;
  async function update() {
    if (busy) return;
    busy = true;
    try {
      const [r, mainReplay, publishedBranch] = await Promise.all([
        fetch('course-pair-rerun.json', {cache:'no-store'}),
        optionalJSON('course-main-rerun.json'), optionalJSON('course-chip-gpu.json')
      ]);
      if (!r.ok) throw new Error(`本轮状态暂不可读（HTTP ${r.status}）`);
      const s = await r.json();
      const mainMatches = mainReplay?.run_id === s.run_id && mainReplay?.asof === s.asof;
      const m = mainMatches && mainReplay.frozen_original ? mainReplay.frozen_original : s.original || {};
      const daily = m.daily || {}, chip = m.chip || {};
      const p = s.prepare || {}, a = m.archive || {};
      let b = s.branch || {};
      if (s.phase === 'audit' && b.started_at && publishedBranch?.started_at === b.started_at && publishedBranch?.asof === s.asof) {
        b = {...b, audit_progress:publishedBranch.audit_progress, final_audit:publishedBranch.final_audit};
      }
      text('asof', `闭合日线截至 ${s.asof}`);
      text('updated', `本次运行 ${s.run_id} · 最后更新 ${s.updated_at} · 已用 ${(Number(s.elapsed_seconds || 0) / 60).toFixed(1)} 分钟 · 每 3 秒读取`);
      text('main-state', state(daily.state));
      text('main-version', `已安装 ${m.version || '—'} · main 提交 ${(s.main_commit || '').slice(0, 7)} · 有效名册 ${count(s.universe_count)} 只；原项目另保留缺席缓存成员`);
      text('main-done', count(daily.done)); text('main-total', `共 ${count(daily.total)} 只，含保留缓存成员`);
      text('main-failed', count(daily.failures)); text('main-chip', count(chip.available));
      text('main-basis', `价基不一致 ${count(chip.basisMismatch)} 只`);
      progress('main', daily.done, daily.total);
      text('main-message', m.error || daily.error || `${mainMatches && mainReplay.frozen_run ? '本轮已冻结' : '日线刷新'} · 日线日期 ${m.daily_asof || '—'} · 截止 ${daily.workingAsOf || daily.asOf || '—'}`);
      text('archive', `历史背离扫描：${state(a.state)} ${count(a.done)} / ${count(a.total)}${a.error ? ' · ' + a.error : ''} · 更新 ${a.updatedAt || '—'}`);
      if (mainReplay && (!mainReplay.run_id || mainMatches)) {
        const c = mainReplay.counts || {};
        text('main-replay', `原项目逐股复算／汇总对账：${count(mainReplay.done)} / ${count(mainReplay.total)} · 可重算 ${count(c.passed)} · 缺少缓存 ${count(c.source_blocked)} · 差异 ${count(mainReplay.differences)} · MACD 条件命中 ${count(mainReplay.candidates)} · 回测汇总 ${count(mainReplay.native_backtests_reconciled)} / 6 项核对完成`);
      }
      text('branch-state', state(s.phase)); text('branch-version', `研究提交 ${(s.branch_commit || '').slice(0, 7)} · 每只股票重新进入队列`);
      text('input-done', `${count(p.market_done)} / ${count(p.market_total || s.universe_count)}`);
      text('input-valid', `可计算 ${count(p.valid)} · 来源受阻 ${count(p.source_blocked)}${p.retry_pass ? ` · 第 ${p.retry_pass} 轮补取 ${count(p.retry_done)} / ${count(p.retry_total)}` : ''}`);
      text('gpu-done', count(b.gpu_calculated)); text('gpu-kernels', `核函数 ${count(b.kernel_launches)} 次 · GPU 批次 ${Number(b.gpu_seconds || 0).toFixed(1)} 秒`);
      text('reference', count(b.reference_passed)); text('issues', `计算差异 ${count(b.mismatched)} · 数据受阻 ${count(b.source_blocked)}`);
      progress('branch', b.market_total ? b.market_done : p.market_done, b.market_total || p.market_total);
      text('branch-message', s.error || b.message || p.phase_label || '正在准备输入。');
      $('branch-message').classList.toggle('error', !!s.error || b.mismatched > 0);
      text('active', `当前活动：${(b.active_codes?.length ? b.active_codes : p.active_codes || []).join('、') || '当前阶段无活动代码'} · 新输入阶段网络请求 ${count(p.network?.requests)}`);
      text('audit', b.final_audit?.passed ? `最终独立对账通过 · ${b.final_audit.checked_at}` : b.audit_progress ? `最终对账 ${count(b.audit_progress.done)} / ${count(b.audit_progress.total)} · 差异 ${count(b.audit_progress.errors)}` : '最终独立对账尚未完成。');
      if (s.phase === 'complete' && b.final_audit?.passed) text('conclusion', `研究分支当期观察项 ${count(b.current_candidates?.length)} 只；通过固定历史证据门 ${count(b.historical_positive?.length)} 只。重复历史与新增闭合日都不能证明未来盈利。`);
      $('report').hidden = !s.report_ready;
    } catch (error) { text('updated', `读取失败：${error.message}`); }
    finally { busy = false; }
  }
  $('reload').addEventListener('click', update); update(); setInterval(update, 3000);
})();
