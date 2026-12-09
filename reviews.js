// Home page: "What our students say" — reviews students wrote in My Projects and allowed on the website.
// Reads them through the public_reviews() database function (no names beyond the first name, no emails or phones).
(function () {
  const cfg = window.TF_SUPABASE || {};
  const section = document.getElementById('student-reviews');
  const list = document.getElementById('student-reviews-list');
  if (!cfg.url || !cfg.anonKey || !section || !list || !window.fetch) return;

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (v) => new Date(v).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });

  function show(rows) {
    if (!Array.isArray(rows) || !rows.length) return;
    list.innerHTML = rows.slice(0, 6).map((r) => `
      <figure class="sreview">
        <div class="sreview-stars">${window.TFUI ? window.TFUI.starsHtml(Number(r.rating)) : `<span aria-label="${Number(r.rating)} out of 5 stars">${'★'.repeat(r.rating)}</span>`}</div>
        ${r.feedback ? `<blockquote>“${esc(r.feedback)}”</blockquote>` : ''}
        <figcaption><strong>${esc(r.first_name || 'Student')}</strong>${r.college ? ` · ${esc(r.college)}` : ''}<br><span>${esc(r.project_type || 'Project')} · ${when(r.created_at)}</span></figcaption>
      </figure>`).join('');
    const avg = rows.reduce((s, r) => s + Number(r.rating), 0) / rows.length;
    const sub = document.getElementById('student-reviews-sub');
    if (sub) sub.textContent = `${avg.toFixed(1)} ★ average from ${rows.length} student${rows.length > 1 ? 's' : ''} who completed a project with us.`;
    section.hidden = false;
  }

  const load = () => fetch(`${cfg.url}/rest/v1/rpc/public_reviews`, {
    method: 'POST',
    headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ max_rows: 12 }),
  }).then((r) => (r.ok ? r.json() : [])).then(show).catch(() => {});

  // Load when the visitor scrolls near the section (keeps the first page load light).
  if ('IntersectionObserver' in window) {
    const anchor = document.getElementById('contact') || section;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { io.disconnect(); load(); }
    }, { rootMargin: '1200px 0px' });
    io.observe(anchor);
  } else {
    load();
  }
})();
