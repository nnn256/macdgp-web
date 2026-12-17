(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const count = value => Number(value || 0).toLocaleString('zh-CN');
  const text = (id, value) => { if ($(id)) $(id).textContent = value; };
  let loading = false;
  async function update() {
    if (loading) return;
    loading = true;
    try {
      const response = await fetch('course-chip-gpu.json', { cache: 'no-store' });
      if (!response.ok) throw new Error(`进度暂不可读（HTTP ${response.status}）`);
      const s = await response.json();
      const complete = s.phase === 'complete';
      const stopped = s.phase === 'interrupted' || s.phase === 'complete_with_differences';
      const percent = s.market_total ? Math.min(100, 100 * s.market_done / s.market_total) : 0;
      const auditing = s.audit_progress?.phase === 'running';
      text('asof', s.asof); text('phase', stopped ? '请查看差异' : auditing ? '最终对账中' : complete ? '计算结束' : '运行中');
      text('done', count(s.market_done)); text('total', `共 ${count(s.market_total)} 只${s.subset ? ' · 子集预检' : ' · 全市场'}`);
      text('gpu-count', count(s.gpu_calculated)); text('passed', count(s.reference_passed));
      text('days', `${count(s.stock_days)} 股票日`); text('issues', `${count(s.mismatched)} / ${count(s.source_blocked)}`);
      $('bar').style.width = `${percent}%`; $('progress').setAttribute('aria-valuenow', percent.toFixed(1));
      text('message', s.message || s.phase_label); $('message').classList.toggle('error', stopped || s.mismatched > 0);
      const age = (Date.now() - Date.parse(s.updated_at)) / 1000;
      text('freshness', `最后进度 ${s.updated_at || '—'} · 已用 ${(Number(s.elapsed_seconds || 0) / 60).toFixed(1)} 分钟${!complete && age > 30 ? ' · 进度超过30秒未更新，正在检查任务状态' : ''}`);
      const d = s.device || {};
      text('device', d.name ? `${d.name} · 采样利用率 ${d.utilization_pct}% · 整卡显存 ${count(d.memory_used_mib)} / ${count(d.memory_total_mib)} MiB · ${d.temperature_c}℃ · 采样 ${d.sampled_at}` : '显卡遥测暂不可读；计算使用情况以实际核函数记录为准。');
      text('kernels', `GPU 核函数 ${count(s.kernel_launches)} 次 · 批次累计 ${(Number(s.gpu_seconds || 0)).toFixed(1)} 秒（含传输和同步） · 本任务峰值分配 ${(Number(s.peak_device_bytes || 0) / 1048576).toFixed(1)} MiB`);
      text('counts', `已比较 ${count(s.feature_cells)} 个筹码特征值、${count(s.rule_mask_cells)} 个规则标志、${count(s.statistics_groups_compared)} 组统计和 ${count(s.all_horizon_events_compared)} 条各持有期假设记录；其中7日已闭合 ${count(s.closed_primary_events)} 条（跨四组规则）。`);
      text('activity', s.active_codes?.length ? `正在核验：${s.active_codes.join('、')}` : complete ? '计算队列已结束。' : '正在准备下一批或写入核验结果。');
      text('audit', s.final_audit?.passed ? `最终独立对账通过 · ${s.final_audit.checked_at}` : auditing ? `最终独立对账 ${count(s.audit_progress.done)} / ${count(s.audit_progress.total)} · 差异 ${count(s.audit_progress.errors)}` : '最终独立对账尚未完成。');
      $('full-report').hidden = !s.final_audit?.passed;
      text('evidence', complete ? `本轮 ${count(s.current_candidates?.length)} 只当期观察项；${count(s.historical_positive?.length)} 只通过冻结历史证据门。历史分段检验不能证明未来盈利。` : '历史收益证据等待本轮结束；前瞻盈利尚未验证。');
      text('candidates-count', `${count(s.current_candidates?.length)} 只${complete ? '' : ' · 尚在计算'}`);
      const body = $('candidates'); body.replaceChildren();
      for (const r of s.current_candidates || []) {
        const tr = document.createElement('tr');
        for (const value of [r.code, r.name, r.board, `${Number(r.winner_pct).toFixed(2)}%`, r.vintage === 'followup' ? '补核固定原文' : '首轮固定原文', r.historical_positive ? '通过历史门' : '未通过']) {
          const td = document.createElement('td'); td.textContent = value; tr.append(td);
        }
        body.append(tr);
      }
      if (!body.children.length) { const tr = document.createElement('tr'), td = document.createElement('td'); td.colSpan = 6; td.textContent = complete ? '本轮无满足固定观察规则的股票。' : '等待本轮结果。'; tr.append(td); body.append(tr); }
    } catch (error) { text('freshness', `${error.message}；保留上次显示，每3秒重试。`); }
    finally { loading = false; }
  }
  $('reload').addEventListener('click', update);
  update(); window.setInterval(update, 3000);
})();
