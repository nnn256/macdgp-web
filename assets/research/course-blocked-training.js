'use strict';
(() => {
  const nav = document.querySelector('main nav');
  const current = nav?.querySelector('[aria-current]');
  if (current) {
    const link = document.createElement('a');
    link.href = 'course-latest.html'; link.textContent = '最新训练复盘';
    nav.insertBefore(link,current);
  }
  const query = document.getElementById('find-stock'), scope = document.getElementById('scope');
  const rows = Array.from(document.querySelectorAll('#roster tr'));
  function filter() {
    const text = query.value.trim().replace(/\s+/g, '').toLowerCase(); let count = 0;
    for (const row of rows) {
      const key = (row.dataset.code + row.dataset.name).replace(/\s+/g, '').toLowerCase();
      row.hidden = !key.includes(text) || Boolean(scope.value && scope.value !== row.dataset.kind);
      if (!row.hidden) count++;
    }
    document.getElementById('match-count').textContent = `显示 ${count} / ${rows.length} 只`;
    document.getElementById('empty').hidden = count !== 0;
  }
  const code = new URLSearchParams(location.search).get('code');
  if (/^\d{6}$/.test(code || '')) {
    query.value = code;
    const row = rows.find(r => r.dataset.code === code);
    if (row) row.querySelector('details').open = true;
  }
  query.addEventListener('input', filter); scope.addEventListener('change', filter); filter();
})();
