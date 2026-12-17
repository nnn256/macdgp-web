'use strict';

(async () => {
  const fallback = document.querySelector('[data-overview-asof]')?.dataset.overviewAsof;
  if (!fallback) return;
  try {
    const result = await fetch('course-all-models-latest.json', { cache: 'no-store' });
    if (!result.ok) return;
    const latest = await result.json();
    if (latest?.schema !== 1 || typeof latest.asof !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(latest.asof) ||
        latest.asof <= fallback || latest.file !== `course-all-models-${latest.asof.replaceAll('-', '')}.html` ||
        typeof latest.page_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(latest.page_sha256)) return;
    location.replace(latest.file + location.search + location.hash);
  } catch {
    // Keep the dated bundled report if the local index is unavailable.
  }
})();
