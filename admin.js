// admin.html: every project request, with quote / finalize / status tools for Tech Fusion staff.
// Access is enforced by the database (supabase/schema.sql); this page only hides itself for non-admins.
(async function () {
  const app = document.getElementById('app');
  if (!TF.ready) { TF.notConfigured(app); return; }

  const user = await TF.requireUser('admin');
  TF.wireHeader(user);
  if (!(await TF.isAdmin())) {
    app.innerHTML = `
      <div class="portal-card portal-notice">
        <h2>Admins only</h2>
        <p>You are logged in as <strong>${TF.esc(user.email)}</strong>, which is not an admin account.</p>
        <p style="margin-top:16px"><a class="btn btn-yellow" href="dashboard.html">Go to my projects</a></p>
      </div>`;
    return;
  }

  const { esc, fmtDate, money } = TF;
  let all = [];
  let selectedId = new URLSearchParams(window.location.search).get('id');
  const filter = { status: 'open', q: '' };

  const OPEN = ['submitted', 'under_review', 'quoted', 'finalized', 'in_progress'];

  async function load() {
    const { data, error } = await TF.sb.from('project_requests').select('*').order('created_at', { ascending: false }).limit(1000);
    if (error) throw error;
    all = data || [];
  }

  function visible() {
    const q = filter.q.toLowerCase();
    return all.filter((r) => {
      if (filter.status === 'open' && !OPEN.includes(r.status)) return false;
      if (filter.status !== 'open' && filter.status !== 'all' && r.status !== filter.status) return false;
      if (!q) return true;
      return [r.ref, r.student_name, r.email, r.phone, r.college, r.branch, r.project_title, r.domain]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }

  function statsHtml() {
    const n = (k) => all.filter((r) => r.status === k).length;
    const tiles = [
      ['open', OPEN.reduce((s, k) => s + n(k), 0), 'Open'],
      ['submitted', n('submitted'), 'New'],
      ['quoted', n('quoted'), 'Quote sent'],
      ['finalized', n('finalized'), 'Finalized'],
      ['in_progress', n('in_progress'), 'In progress'],
      ['delivered', n('delivered'), 'Delivered'],
      ['all', all.length, 'All'],
    ];
    return tiles.map(([k, v, label]) => `
      <button type="button" class="stat" data-stat="${k}" aria-pressed="${filter.status === k}"><b>${v}</b><span>${label}</span></button>`).join('');
  }

  function rowHtml(r) {
    return `
      <button type="button" class="req-row" data-pick="${esc(r.id)}" aria-current="${r.id === selectedId}">
        <div class="t"><h3>${esc(r.project_title)}</h3><span class="badge badge-${esc(r.status)}">${esc(TF.STATUS_LABEL[r.status])}</span></div>
        <p>${esc(r.ref)} · ${esc(r.student_name)} · ${esc(r.college)}</p>
        <p>${esc(r.project_type)}${r.deadline ? ` · due ${fmtDate(r.deadline)}` : ''} · ${fmtDate(r.created_at)}</p>
      </button>`;
  }

  const num = (v) => (v === null || v === undefined ? '' : String(v));

  function detailHtml(r) {
    if (!r) return '<div class="portal-card empty"><p>Select a request to see the details.</p></div>';
    const wa = TF.waNumber(r.phone);
    const statusOpts = [...TF.STATUSES, { key: 'cancelled', label: 'Cancelled' }]
      .map((s) => `<option value="${s.key}" ${s.key === r.status ? 'selected' : ''}>${s.label}</option>`).join('');
    return `
      <div class="portal-card">
        <div class="req-top">
          <div><div class="req-ref">${esc(r.ref)}</div><h2 style="margin:0">${esc(r.project_title)}</h2></div>
          <span class="badge badge-${esc(r.status)}">${esc(TF.STATUS_LABEL[r.status])}</span>
        </div>
        <div class="contact-btns" style="margin-top:14px">
          ${wa ? `<a class="btn btn-yellow btn-xs" href="https://wa.me/${wa}?text=${encodeURIComponent(`Hi ${r.student_name}, this is Tech Fusion about your project ${r.ref} — ${r.project_title}.`)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
          <a class="btn btn-ghost btn-xs" href="tel:${esc(r.phone)}">Call ${esc(r.phone)}</a>
          <a class="btn btn-ghost btn-xs" href="mailto:${esc(r.email)}?subject=${encodeURIComponent(`Your Tech Fusion project ${r.ref}`)}">Email</a>
        </div>
        <dl class="kv">
          <dt>Student</dt><dd>${esc(r.student_name)} · ${esc(r.email)}</dd>
          <dt>College</dt><dd>${esc(r.college)}${r.branch ? ` · ${esc(r.branch)}` : ''}</dd>
          <dt>Type</dt><dd>${esc(r.project_type)}${r.domain ? ` · ${esc(r.domain)}` : ''}</dd>
          <dt>Budget</dt><dd>${esc(r.budget || 'Not sure')}</dd>
          <dt>Deadline</dt><dd>${fmtDate(r.deadline)}</dd>
          <dt>Requested</dt><dd>${fmtDate(r.created_at)}</dd>
          ${r.finalized_at ? `<dt>Finalized</dt><dd>${fmtDate(r.finalized_at)}</dd>` : ''}
          <dt>Description</dt><dd>${esc(r.description)}</dd>
        </dl>
        <hr>
        <div class="msg" id="save-msg" role="status" hidden></div>
        <form class="pform" id="edit-form" data-id="${esc(r.id)}" novalidate>
          <div class="row">
            <label>Status
              <select name="status">${statusOpts}</select>
            </label>
            <label>Quoted price (₹)
              <input type="number" name="quoted_price" min="0" step="1" value="${esc(num(r.quoted_price))}">
            </label>
          </div>
          <div class="row">
            <label>Final price (₹)
              <input type="number" name="final_price" min="0" step="1" value="${esc(num(r.final_price))}">
            </label>
            <label>Advance (₹)
              <input type="number" name="advance_amount" min="0" step="1" value="${esc(num(r.advance_amount))}">
            </label>
          </div>
          <label>Expected delivery
            <input type="date" name="expected_delivery" value="${esc(r.expected_delivery || '')}">
          </label>
          <label>What the student gets
            <textarea name="components" rows="3" maxlength="2000" placeholder="e.g. ESP32 kit, sensors, working model, report, PPT, viva help">${esc(r.components || '')}</textarea>
          </label>
          <label>Message to the student
            <textarea name="admin_message" rows="3" maxlength="2000" placeholder="Shown on the student's dashboard">${esc(r.admin_message || '')}</textarea>
            <span class="hint">The student can read this. Don't put private notes here.</span>
          </label>
          <label class="check"><input type="checkbox" name="notify" checked> Email the student when I send a quote or finalize</label>
          <div class="req-actions">
            <button type="submit" class="btn btn-ghost btn-sm" data-action="save">Save changes</button>
            ${r.status === 'submitted' || r.status === 'under_review' ? '<button type="submit" class="btn btn-ghost btn-sm" data-action="quote">Send quote</button>' : ''}
            ${['submitted', 'under_review', 'quoted'].includes(r.status) ? '<button type="submit" class="btn btn-yellow btn-sm" data-action="finalize">✓ Finalize project</button>' : ''}
            ${r.status === 'finalized' ? '<button type="submit" class="btn btn-yellow btn-sm" data-action="in_progress">Start work</button>' : ''}
            ${r.status === 'in_progress' ? '<button type="submit" class="btn btn-yellow btn-sm" data-action="delivered">Mark delivered</button>' : ''}
          </div>
        </form>
      </div>`;
  }

  function render() {
    const list = visible();
    if (selectedId && !all.some((r) => r.id === selectedId)) selectedId = null;
    const sel = all.find((r) => r.id === selectedId);
    app.innerHTML = `
      <div class="dash-head">
        <div><h1>Project requests</h1><p class="portal-sub">Review requests, send quotes and finalize projects.</p></div>
        <button type="button" class="btn btn-ghost btn-sm" data-reload>↻ Refresh</button>
      </div>
      <div class="stats">${statsHtml()}</div>
      <div class="toolbar">
        <input type="search" id="q" placeholder="Search name, college, project, phone, ID…" value="${esc(filter.q)}" aria-label="Search requests">
      </div>
      <div class="admin-grid">
        <div class="req-list">${list.length ? list.map(rowHtml).join('') : '<div class="portal-card empty"><p>No requests here.</p></div>'}</div>
        <div class="detail" id="detail">${detailHtml(sel)}</div>
      </div>`;
  }

  function renderDetail() {
    document.getElementById('detail').innerHTML = detailHtml(all.find((r) => r.id === selectedId));
    app.querySelectorAll('[data-pick]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.pick === selectedId)));
  }

  async function reload() {
    try {
      await load();
      render();
    } catch (err) {
      app.innerHTML = `<div class="portal-card portal-notice"><h2>Could not load requests</h2><p>${esc(err.message || err)}</p></div>`;
    }
  }

  app.addEventListener('click', (e) => {
    const stat = e.target.closest('[data-stat]');
    if (stat) { filter.status = stat.dataset.stat; render(); return; }
    const pick = e.target.closest('[data-pick]');
    if (pick) {
      selectedId = pick.dataset.pick;
      history.replaceState(null, '', `?id=${selectedId}`);
      renderDetail();
      if (window.matchMedia('(max-width: 900px)').matches) document.getElementById('detail').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (e.target.closest('[data-reload]')) reload();
  });

  app.addEventListener('input', (e) => {
    if (e.target.id !== 'q') return;
    filter.q = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const q = document.getElementById('q');
    q.focus();
    q.setSelectionRange(pos, pos);
  });

  function emailStudent(r, kind) {
    const link = TF.pageUrl('dashboard.html');
    const text = kind === 'finalize'
      ? `Hi ${r.student_name},\n\nGreat news — your project "${r.project_title}" (${r.ref}) is finalized!\n\nFinal price: ${money(r.final_price)}\n${r.advance_amount !== null ? `Advance: ${money(r.advance_amount)}\n` : ''}Expected delivery: ${fmtDate(r.expected_delivery)}\n${r.components ? `\nWhat you get:\n${r.components}\n` : ''}${r.admin_message ? `\n${r.admin_message}\n` : ''}\nSee the details any time: ${link}\n\n— Team Tech Fusion, Ichalkaranji\nWhatsApp: +91 96896 33915`
      : `Hi ${r.student_name},\n\nYour quote for "${r.project_title}" (${r.ref}) is ready: ${money(r.quoted_price)}.\n${r.admin_message ? `\n${r.admin_message}\n` : ''}\nTo confirm and lock your slot, reply on WhatsApp (+91 96896 33915) or open: ${link}\n\n— Team Tech Fusion, Ichalkaranji`;
    return TF.sendMail({
      subject: `${kind === 'finalize' ? 'Finalized' : 'Quote sent'}: ${r.ref} — ${r.project_title}`,
      toEmail: r.email,
      toName: r.student_name,
      reply: text,
      fields: { 'Request ID': r.ref, Student: r.student_name, Status: kind === 'finalize' ? 'Finalized' : 'Quote sent' },
    });
  }

  app.addEventListener('submit', async (e) => {
    if (e.target.id !== 'edit-form') return;
    e.preventDefault();
    const f = e.target;
    const action = (e.submitter && e.submitter.dataset.action) || 'save';
    const msg = document.getElementById('save-msg');
    const say = (text, ok) => { msg.hidden = false; msg.className = `msg ${ok ? 'msg-ok' : 'msg-error'}`; msg.textContent = text; };
    const n = (k) => (f[k].value === '' ? null : Number(f[k].value));

    const patch = {
      status: f.status.value,
      quoted_price: n('quoted_price'),
      final_price: n('final_price'),
      advance_amount: n('advance_amount'),
      expected_delivery: f.expected_delivery.value || null,
      components: f.components.value.trim() || null,
      admin_message: f.admin_message.value.trim() || null,
    };
    if (action === 'quote') {
      if (patch.quoted_price === null) { say('Enter the quoted price first.'); f.quoted_price.focus(); return; }
      patch.status = 'quoted';
    }
    if (action === 'finalize') {
      if (patch.final_price === null) patch.final_price = patch.quoted_price;
      if (patch.final_price === null) { say('Enter the final price before finalizing.'); f.final_price.focus(); return; }
      if (!patch.expected_delivery) { say('Enter the expected delivery date before finalizing.'); f.expected_delivery.focus(); return; }
      if (!window.confirm(`Finalize this project at ${money(patch.final_price)}? The student will see it as booked.`)) return;
      patch.status = 'finalized';
    }
    if (action === 'in_progress' || action === 'delivered') patch.status = action;
    if (patch.advance_amount !== null && patch.final_price !== null && patch.advance_amount > patch.final_price) {
      say('Advance cannot be more than the final price.'); f.advance_amount.focus(); return;
    }

    const btns = f.querySelectorAll('button');
    btns.forEach((b) => { b.disabled = true; });
    const { data, error } = await TF.sb.from('project_requests').update(patch).eq('id', f.dataset.id).select().single();
    btns.forEach((b) => { b.disabled = false; });
    if (error) { say(`Could not save: ${error.message}`); return; }

    all = all.map((r) => (r.id === data.id ? data : r));
    let note = 'Saved.';
    if (f.notify.checked && (action === 'finalize' || action === 'quote')) {
      const mail = await emailStudent(data, action);
      note = mail === 'sent' ? 'Saved and emailed the student.'
        : mail === 'backup' ? 'Saved. The student email could not be sent (backup only reached our inbox) — message them on WhatsApp.'
          : 'Saved, but the email failed — message the student on WhatsApp.';
    }
    render();
    const m = document.getElementById('save-msg');
    m.hidden = false; m.className = 'msg msg-ok'; m.textContent = note;
  });

  await reload();
})();
