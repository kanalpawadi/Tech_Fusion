// admin.html: every project request — approve or reject, send the quotation, record payments,
// finalize, start work, mark completed — plus chat with the student, photos, reviews, history and the Team tab.
// Access is enforced by the database (supabase/schema.sql); this page only hides itself for non-admins.
(async function () {
  const app = document.getElementById('app');
  if (!TF.ready) { TF.notConfigured(app); return; }

  const user = await TF.requireUser('admin');
  TF.wireHeader(user);
  const role = await TF.myRole();
  const isSuper = role === 'superadmin';
  const roleBadge = document.getElementById('role-badge');
  if (roleBadge) roleBadge.textContent = isSuper ? 'Superadmin' : 'Admin';
  if (role !== 'admin' && !isSuper) {
    if (roleBadge) roleBadge.hidden = true;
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
  let payments = [];
  let reviews = [];
  const extras = {}; // request id -> { media, events } loaded when the request is opened
  let selectedId = new URLSearchParams(window.location.search).get('id');
  const filter = { status: 'open', q: '' };
  let view = new URLSearchParams(window.location.search).get('view') === 'team' ? 'team' : 'requests';
  let team = [];
  let unread = {}; // request id -> unread messages from the student

  const OPEN = ['submitted', 'approved', 'quoted', 'finalized', 'in_progress'];
  const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // India date

  async function load() {
    const [r, p, v] = await Promise.all([
      TF.sb.from('project_requests').select('*').order('created_at', { ascending: false }).limit(1000),
      TF.sb.from('payments').select('*').order('paid_on').order('created_at').limit(5000),
      TF.sb.from('reviews').select('*').limit(2000),
    ]);
    if (r.error) throw r.error;
    all = r.data || [];
    payments = p.data || [];
    reviews = v.data || [];
    unread = await TF.unreadCounts(true);
  }

  async function loadExtras(id) {
    const [media, ev, chat] = await Promise.all([
      TF.loadMedia(id).catch(() => []),
      TF.sb.from('request_events').select('*').eq('request_id', id).order('created_at', { ascending: false }).limit(100),
      TF.loadChat(id).catch(() => []),
    ]);
    extras[id] = { media, events: ev.data || [], chat };
  }

  const paymentsOf = (id) => payments.filter((p) => p.request_id === id);
  const reviewOf = (id) => reviews.find((x) => x.request_id === id);
  const docUrl = (r) => TF.pageUrl(`invoice.html?ref=${encodeURIComponent(r.ref)}`);
  const bookingOf = (r) => TFInvoice.fromRequest(r, paymentsOf(r.id));

  function studentWa(r, headline) {
    const n = TF.waNumber(r.phone);
    return n ? `https://wa.me/${n}?text=${encodeURIComponent(TFInvoice.studentWhatsappText(bookingOf(r), docUrl(r), headline))}` : '';
  }

  function dueTag(r) {
    if (!r.deadline || !OPEN.includes(r.status)) return '';
    const days = Math.round((new Date(`${r.deadline}T00:00:00`) - new Date(`${today()}T00:00:00`)) / 86400e3);
    if (days < 0) return '<span class="due-tag over">Overdue</span>';
    if (days <= 7) return `<span class="due-tag">Due in ${days} day${days === 1 ? '' : 's'}</span>`;
    return '';
  }

  function visible() {
    const q = filter.q.toLowerCase();
    return all.filter((r) => {
      if (filter.status === 'unread' && !unread[r.id]) return false;
      if (filter.status === 'open' && !OPEN.includes(r.status)) return false;
      if (filter.status === 'closed' && !['rejected', 'cancelled'].includes(r.status)) return false;
      if (!['open', 'all', 'closed', 'unread'].includes(filter.status) && r.status !== filter.status) return false;
      if (!q) return true;
      return [r.ref, r.student_name, r.email, r.phone, r.college, r.branch, r.project_title, r.domain]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }

  function statsHtml() {
    const n = (k) => all.filter((r) => r.status === k).length;
    const due = all.filter((r) => OPEN.includes(r.status) || r.status === 'completed')
      .reduce((s, r) => s + (TF.totals(r, paymentsOf(r.id)).balance || 0), 0);
    const tiles = [
      ['unread', Object.values(unread).filter(Boolean).length, '💬 New messages'],
      ['open', OPEN.reduce((s, k) => s + n(k), 0), 'Open'],
      ['submitted', n('submitted'), 'Waiting approval'],
      ['approved', n('approved'), 'Approved'],
      ['quoted', n('quoted'), 'Quotation sent'],
      ['finalized', n('finalized'), 'Finalized'],
      ['in_progress', n('in_progress'), 'In progress'],
      ['completed', n('completed'), 'Completed'],
      ['closed', n('rejected') + n('cancelled'), 'Rejected / cancelled'],
      ['all', all.length, 'All'],
    ];
    return tiles.map(([k, v, label]) => `
      <button type="button" class="stat" data-stat="${k}" aria-pressed="${filter.status === k}"><b>${v}</b><span>${label}</span></button>`).join('')
      + `<div class="stat" style="cursor:default"><b>${money(due)}</b><span>Balance to collect</span></div>`;
  }

  function rowHtml(r) {
    const t = TF.totals(r, paymentsOf(r.id));
    return `
      <button type="button" class="req-row" data-pick="${esc(r.id)}" aria-current="${r.id === selectedId}" aria-expanded="${r.id === selectedId}">
        <div class="t"><h3>${esc(r.project_title)}${unread[r.id] ? ` <span class="unread-dot" title="New messages">💬 ${unread[r.id]}</span>` : ''}</h3><span class="badge badge-${esc(r.status)}">${esc(TF.STATUS_LABEL[r.status])}</span></div>
        <p>${esc(r.ref)} · ${esc(r.student_name)} · ${esc(r.college)}</p>
        <p>${esc(r.project_type)}${r.deadline ? ` · due ${fmtDate(r.deadline)}` : ''} · ${fmtDate(r.created_at)}${dueTag(r)}</p>
        ${t.price !== null ? `<p>${money(t.price)} · paid ${money(t.paid)}${t.balance ? ` · <strong style="color:#fdba74">balance ${money(t.balance)}</strong>` : ' · <strong style="color:#6ee7b7">paid</strong>'}</p>` : ''}
        <span class="req-open">${r.id === selectedId ? 'Close ▴' : 'Open ▾'}</span>
      </button>`;
  }

  const num = (v) => (v === null || v === undefined ? '' : String(v));

  // The one thing to do next, in plain words, with its button.
  function nextStep(r) {
    switch (r.status) {
      case 'submitted': return ['New request — approve it, or reject it with a reason.', `
        <button type="button" class="btn btn-yellow btn-sm" data-step="approve">✓ Approve</button>
        <button type="button" class="btn btn-ghost btn-sm btn-danger" data-step="reject">✗ Reject</button>`];
      case 'approved': return ['Approved. Now fill in the <strong>Quotation</strong> below and press <strong>Send quotation</strong>.', ''];
      case 'quoted': return ['Quotation sent. When the student agrees, finalize the project.', '<button type="button" class="btn btn-yellow btn-sm" data-step="finalize">✓ Finalize</button>'];
      case 'finalized': return ['Finalized. Start work when you begin building.', '<button type="button" class="btn btn-yellow btn-sm" data-step="start">▶ Start work</button>'];
      case 'in_progress': return ['Work in progress. Record payments below; mark completed when it is delivered.', '<button type="button" class="btn btn-yellow btn-sm" data-step="complete">✓ Mark completed</button>'];
      case 'completed': return ['Completed. The student can now leave a review.', ''];
      default: return ['This request is closed.', '<button type="button" class="btn btn-ghost btn-sm" data-step="reopen">Reopen</button>'];
    }
  }

  // Foldable sections remember whether the admin opened or closed them (until another request is picked).
  const secState = {};
  const sec = (key, title, defaultOpen, body) => `
    <details class="admin-sec" data-sec="${key}" ${(key in secState ? secState[key] : defaultOpen) ? 'open' : ''}>
      <summary>${title}</summary>
      <div class="admin-sec-body">${body}</div>
    </details>`;

  function paymentsHtml(r) {
    const pays = paymentsOf(r.id);
    const t = TF.totals(r, pays);
    const canPay = !['rejected', 'cancelled'].includes(r.status);
    return `
        <div class="money-line">
          <span>Price <b>${t.price === null ? 'not set' : money(t.price)}</b></span>
          <span>Paid <b>${money(t.paid)}</b></span>
          <span>Balance <b>${t.price === null ? '—' : money(t.balance)}</b></span>
        </div>
        ${pays.length ? `<ul class="pay-list">${pays.map((p) => `
          <li><span>${fmtDate(p.paid_on)} · ${esc(p.method)}${p.reference ? ` · ${esc(p.reference)}` : ''}${p.note ? ` · ${esc(p.note)}` : ''}<br><small style="color:var(--gray)">recorded by ${esc(p.recorded_by || '—')}</small></span>
            <span><strong>${money(p.amount)}</strong> <button type="button" class="link-btn" data-del-pay="${esc(p.id)}">remove</button></span></li>`).join('')}</ul>` : '<p class="media-empty">No payments yet.</p>'}
        ${canPay ? `
        <form class="pform pay-form" id="pay-form" data-id="${esc(r.id)}" novalidate>
          <label>Amount (₹) *
            <input type="number" name="amount" min="1" step="1" required ${t.balance ? `placeholder="${t.balance}"` : ''}>
          </label>
          <label>Date *
            <input type="date" name="paid_on" required value="${today()}" max="${today()}">
          </label>
          <label>Method *
            <select name="method"><option>UPI</option><option>Cash</option><option>Bank transfer</option><option>Card</option><option>Other</option></select>
          </label>
          <label>Reference (optional)
            <input type="text" name="reference" maxlength="80" placeholder="UPI / txn id">
          </label>
          <label>Note (optional)
            <input type="text" name="note" maxlength="200" placeholder="e.g. Advance">
          </label>
          <label class="check full"><input type="checkbox" name="notify" checked> Email a payment receipt</label>
          <button type="submit" class="btn btn-yellow btn-sm full">Record payment</button>
        </form>` : ''}`;
  }

  function detailHtml(r) {
    if (!r) return '<div class="portal-card empty"><p>Select a request to see the details.</p></div>';
    const wa = studentWa(r);
    const x = extras[r.id];
    const rv = reviewOf(r.id);
    const t = TF.totals(r, paymentsOf(r.id));
    const [stepText, stepButtons] = nextStep(r);
    const closed = ['rejected', 'cancelled'].includes(r.status);
    const statusOpts = [...TF.STATUSES, { key: 'rejected', label: 'Not accepted' }, { key: 'cancelled', label: 'Cancelled' }]
      .map((st) => `<option value="${st.key}" ${st.key === r.status ? 'selected' : ''}>${st.label}</option>`).join('');
    const mediaCount = x ? x.media.length : 0;

    const quotation = `
      <div class="row">
        <label>Price (₹)
          <input type="number" name="quoted_price" min="0" step="1" value="${esc(num(r.quoted_price))}" form="edit-form">
        </label>
        <label>Final price (₹)
          <input type="number" name="final_price" min="0" step="1" value="${esc(num(r.final_price))}" form="edit-form" placeholder="Same as price">
          <span class="hint">Only if it changed after discussion.</span>
        </label>
      </div>
      <label>Delivery date
        <input type="date" name="expected_delivery" value="${esc(r.expected_delivery || '')}" form="edit-form">
      </label>
      <label>What the student gets
        <textarea name="components" rows="2" maxlength="2000" form="edit-form" placeholder="e.g. Working model, report, PPT, viva help">${esc(r.components || '')}</textarea>
      </label>
      <div class="req-actions">
        ${['submitted', 'approved', 'quoted'].includes(r.status) ? `<button type="submit" class="btn btn-yellow btn-sm" data-action="quote" form="edit-form">${r.status === 'quoted' ? 'Send updated quotation' : 'Send quotation'}</button>` : ''}
        <button type="submit" class="btn btn-ghost btn-sm" data-action="save" form="edit-form">Save</button>
      </div>`;

    const photos = x
      ? (mediaCount ? TF.mediaHtml(r.id, x.media, { canAdd: false, canRemove: () => true }) : '<p class="media-empty">The student has not added any yet.</p>')
      : '<p class="media-empty">Loading…</p>';

    const historyBody = x
      ? (x.events.length ? `<ul class="history">${x.events.map((ev) => `
          <li><time>${new Date(ev.created_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${esc(ev.actor || '')}</time>${esc(ev.action)}</li>`).join('')}</ul>` : '<p class="media-empty">No history yet.</p>')
      : '<p class="media-empty">Loading…</p>';

    const more = `
      <label>Change status by hand
        <select name="status" form="edit-form">${statusOpts}</select>
        <span class="hint">Only to fix a mistake — normally use the step buttons above.</span>
      </label>
      <div class="req-actions">
        <button type="submit" class="btn btn-ghost btn-sm" data-action="save" form="edit-form">Save status</button>
        ${isSuper ? `<button type="button" class="btn btn-ghost btn-sm btn-danger" data-delete="${esc(r.id)}">Delete request</button>` : ''}
      </div>`;

    return `
      <div class="portal-card">
        <form id="edit-form" data-id="${esc(r.id)}" novalidate hidden></form>
        <div class="contact-btns">
          <button type="button" class="btn btn-yellow btn-xs" data-goto-chat>💬 Chat</button>
          ${wa ? `<a class="btn btn-ghost btn-xs" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
          <a class="btn btn-ghost btn-xs" href="tel:${esc(r.phone)}">Call</a>
          <a class="btn btn-ghost btn-xs" href="mailto:${esc(r.email)}?subject=${encodeURIComponent(`Your Tech Fusion project ${r.ref}`)}">Email</a>
          <a class="btn btn-ghost btn-xs" href="${esc(docUrl(r))}">📄 Document</a>
        </div>

        <div class="next-step">
          <div class="next-label">Next step</div>
          <p>${stepText}</p>
          ${stepButtons ? `<div class="action-row">${stepButtons}</div>` : ''}
          <div class="msg" id="save-msg" role="status" hidden></div>
          <label class="pform next-msg">Message to the student <span class="hint">(optional · needed to reject)</span>
            <textarea name="admin_message" rows="2" maxlength="2000" form="edit-form" placeholder="Shown in My Projects and in the email">${esc(r.admin_message || '')}</textarea>
          </label>
          <label class="check"><input type="checkbox" id="notify-step" checked> Email the student</label>
        </div>

        <dl class="kv">
          <dt>Student</dt><dd>${esc(r.student_name)}<br><small>${esc(r.phone)} · ${esc(r.email)}</small></dd>
          <dt>College</dt><dd>${esc(r.college)}${r.branch ? ` · ${esc(r.branch)}` : ''}</dd>
          <dt>Project</dt><dd>${esc(r.project_type)}${r.domain ? ` · ${esc(r.domain)}` : ''}${r.budget ? ` · budget ${esc(r.budget)}` : ''}</dd>
          <dt>Deadline</dt><dd>${r.deadline ? fmtDate(r.deadline) : 'Not given'}${dueTag(r)}</dd>
          <dt>Registered</dt><dd>${fmtDate(r.created_at)}</dd>
          <dt>Description</dt><dd>${esc(r.description)}</dd>
        </dl>

        ${sec('chat', `💬 Chat with the student${unread[r.id] ? ` <span class="unread-dot">${unread[r.id]} new</span>` : (x && x.chat.length ? ` (${x.chat.length})` : '')}`, !!unread[r.id],
          x ? TF.chatHtml(r.id, x.chat, { asAdmin: true, notifyLabel: 'Also email the student' }) : '<p class="media-empty">Loading…</p>')}
        ${closed ? '' : sec('quote', `Quotation${t.price !== null ? ` · ${money(t.price)}` : ''}`, ['approved', 'quoted'].includes(r.status), `<div class="pform">${quotation}</div>`)}
        ${t.price === null && !paymentsOf(r.id).length ? '' : sec('pay', `Payments · paid ${money(t.paid)}${t.price !== null ? (t.balance ? ` · <span style="color:#fdba74">balance ${money(t.balance)}</span>` : ' · <span style="color:#6ee7b7">paid in full</span>') : ''}`, ['finalized', 'in_progress'].includes(r.status) || (r.status === 'completed' && t.balance > 0), paymentsHtml(r))}
        ${sec('media', `Photos &amp; videos from the student (${x ? mediaCount : '…'})`, mediaCount > 0, photos)}
        ${rv ? sec('review', `Review · ${'★'.repeat(rv.rating)}`, true, `
          <div class="review-box" style="margin-top:0">
            ${rv.feedback ? `<p>${esc(rv.feedback)}</p>` : '<p class="hint">No written feedback.</p>'}
            <p class="hint">${rv.show_on_site ? 'Allowed on the website' : 'Private'} · ${fmtDate(rv.created_at)}</p>
          </div>`) : ''}
        ${sec('history', `History${x ? ` (${x.events.length})` : ''}`, false, historyBody)}
        ${sec('more', 'More options', false, more)}
      </div>`;
  }

  const tabsHtml = () => `
    <div class="auth-tabs admin-tabs" role="tablist">
      <button type="button" role="tab" data-view="requests" aria-selected="${view === 'requests'}">Requests</button>
      <button type="button" role="tab" data-view="team" aria-selected="${view === 'team'}">Team</button>
    </div>`;

  // ── Team (admins & superadmins) ──
  function teamHtml() {
    const me = String(user.email || '').toLowerCase();
    const supers = team.filter((m) => m.role === 'superadmin').length;
    const rows = team.map((m) => {
      const self = m.email === me;
      const lastSuper = m.role === 'superadmin' && supers <= 1;
      const actions = isSuper && !self ? `
        <div class="req-actions" style="margin-top:10px">
          ${m.role === 'admin'
            ? `<button type="button" class="btn btn-ghost btn-xs" data-role="${esc(m.email)}" data-to="superadmin">Make superadmin</button>`
            : (lastSuper ? '' : `<button type="button" class="btn btn-ghost btn-xs" data-role="${esc(m.email)}" data-to="admin">Make admin</button>`)}
          ${lastSuper ? '' : `<button type="button" class="btn btn-ghost btn-xs btn-danger" data-remove="${esc(m.email)}">Remove</button>`}
        </div>` : '';
      return `
        <div class="req-row" style="cursor:default">
          <div class="t">
            <h3>${esc(m.email)}${self ? ' <span class="req-ref">(you)</span>' : ''}</h3>
            <span class="badge ${m.role === 'superadmin' ? 'badge-finalized' : 'badge-under_review'}">${m.role === 'superadmin' ? 'Superadmin' : 'Admin'}</span>
          </div>
          <p>Added ${fmtDate(m.created_at)}${m.added_by ? ` by ${esc(m.added_by)}` : ''}</p>
          ${actions}
        </div>`;
    }).join('');

    return `
      ${tabsHtml()}
      <div class="dash-head">
        <div><h1>Team</h1><p class="portal-sub">${isSuper
          ? 'You are the superadmin: you can add, promote, demote and remove team members.'
          : 'You can add new admins. Only a superadmin can remove people or change roles.'}</p></div>
      </div>
      <div class="admin-grid">
        <div class="req-list">${rows || '<div class="portal-card empty"><p>No team members yet.</p></div>'}</div>
        <div class="portal-card">
          <h2>Add a team member</h2>
          <p class="portal-sub" style="margin-bottom:16px">They log in with this email (Google, or email + password after confirming it) and then open the admin panel.</p>
          <div class="msg" id="team-msg" role="status" hidden></div>
          <form class="pform" id="team-form" novalidate>
            <label>Email
              <input type="email" name="email" required maxlength="120" placeholder="name@gmail.com">
            </label>
            <label>Role
              <select name="role">
                <option value="admin">Admin — manages project requests, can add admins</option>
                ${isSuper ? '<option value="superadmin">Superadmin — full access, manages the team</option>' : ''}
              </select>
            </label>
            <button type="submit" class="btn btn-yellow btn-block">Add to team</button>
          </form>
        </div>
      </div>`;
  }

  async function loadTeam() {
    const { data, error } = await TF.sb.rpc('list_admins');
    if (error) throw error;
    team = data || [];
  }

  async function showTeam(note, ok = true) {
    try {
      await loadTeam();
    } catch (err) {
      app.innerHTML = `${tabsHtml()}<div class="portal-card portal-notice"><h2>Could not load the team</h2><p>${esc(err.message || err)}</p></div>`;
      return;
    }
    app.innerHTML = teamHtml();
    if (note) {
      const m = document.getElementById('team-msg');
      m.hidden = false; m.className = `msg ${ok ? 'msg-ok' : 'msg-error'}`; m.textContent = note;
    }
  }

  function switchView(v) {
    view = v;
    history.replaceState(null, '', v === 'team' ? '?view=team' : (selectedId ? `?id=${selectedId}` : '?'));
    if (v === 'team') showTeam(); else render();
  }

  function render() {
    if (view === 'team') { app.innerHTML = teamHtml(); return; }
    if (selectedId && !all.some((r) => r.id === selectedId)) selectedId = null;
    const sel = all.find((r) => r.id === selectedId);
    // The open request stays in the list even if a step moved it out of the current filter.
    const list = visible();
    if (sel && !list.includes(sel)) list.unshift(sel);
    app.innerHTML = `
      ${tabsHtml()}
      <div class="dash-head">
        <div><h1>Project requests</h1><p class="portal-sub">Approve projects, send quotations, record payments and mark them completed.</p></div>
        <button type="button" class="btn btn-ghost btn-sm" data-reload>↻ Refresh</button>
      </div>
      <div class="stats">${statsHtml()}</div>
      <div class="toolbar">
        <input type="search" id="q" placeholder="Search name, college, project, phone, ID…" value="${esc(filter.q)}" aria-label="Search requests">
      </div>
      <p class="hint" style="margin:0 0 10px">Click a request to open it below.</p>
      <div class="req-list">${list.length ? list.map((r) => rowHtml(r) + (r === sel ? `<div class="detail" id="detail">${detailHtml(sel)}</div>` : '')).join('') : '<div class="portal-card empty"><p>No requests here.</p></div>'}</div>`;
    if (sel && !extras[sel.id]) openExtras(sel.id);
    else chatShown();
  }

  // Shows a message above the actions without re-drawing the form (keeps what the admin typed).
  function flash(text, ok = false) {
    const m = document.getElementById('save-msg');
    if (!m) { window.alert(text); return; }
    m.hidden = false; m.className = `msg ${ok ? 'msg-ok' : 'msg-error'}`; m.textContent = text;
    m.scrollIntoView({ block: 'nearest' });
  }

  // When the chat of the open request is visible: scroll to the newest message and mark the student's messages read.
  function chatShown() {
    const d = app.querySelector('[data-sec="chat"]');
    if (!d || !d.open || !selectedId || !extras[selectedId]) return;
    const log = d.querySelector('.chat-log');
    if (log) log.scrollTop = log.scrollHeight;
    if (unread[selectedId] && document.visibilityState === 'visible') {
      const id = selectedId;
      TF.markChatRead(id, true).then(() => {
        unread[id] = 0;
        updateRow(id);
      });
    }
  }

  // Redraws one card and the stats (never the open request, so nothing being typed is lost).
  function updateRow(id) {
    const r = all.find((x) => x.id === id);
    const row = r && app.querySelector(`[data-pick="${CSS.escape(id)}"]`);
    if (row) row.outerHTML = rowHtml(r);
    const st = app.querySelector('.stats');
    if (st) st.innerHTML = statsHtml();
    const sum = id === selectedId && app.querySelector('[data-sec="chat"] > summary');
    if (sum) sum.innerHTML = `💬 Chat with the student${unread[id] ? ` <span class="unread-dot">${unread[id]} new</span>` : (extras[id] ? ` (${extras[id].chat.length})` : '')}`;
  }

  function renderDetail(note, ok = true, waLink = '') {
    const detail = document.getElementById('detail');
    if (!detail) return;
    detail.innerHTML = detailHtml(all.find((r) => r.id === selectedId));
    chatShown();
    app.querySelectorAll('[data-pick]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.pick === selectedId)));
    if (note) {
      const m = document.getElementById('save-msg');
      m.hidden = false;
      m.className = `msg ${ok ? 'msg-ok' : 'msg-error'}`;
      m.innerHTML = `${esc(note)}${waLink ? ` <a class="btn btn-yellow btn-xs" style="margin-left:6px" href="${esc(waLink)}" target="_blank" rel="noopener">Send on WhatsApp</a>` : ''}`;
    }
  }

  async function openExtras(id, note, ok, waLink) {
    await loadExtras(id);
    if (selectedId === id) renderDetail(note, ok, waLink);
  }

  // Re-render the list + detail, keeping a message on the detail.
  function refreshView(note, ok = true, waLink = '') {
    render();
    renderDetail(note, ok, waLink);
  }

  async function reload() {
    try {
      await load();
      render();
    } catch (err) {
      app.innerHTML = `<div class="portal-card portal-notice"><h2>Could not load requests</h2><p>${esc(err.message || err)}</p></div>`;
    }
  }

  // ── Emails to the student (FormSubmit auto-reply; Tech Fusion gets a copy) ──
  function emailStudent(r, kind) {
    const t = TF.totals(r, paymentsOf(r.id));
    const doc = docUrl(r);
    const sign = '\n\n— Team Tech Fusion, Ichalkaranji\nWhatsApp: +91 96896 33915';
    const note = r.admin_message ? `\n\nMessage from Tech Fusion:\n${r.admin_message}` : '';
    const texts = {
      approve: [`Approved: ${r.ref}`, `Good news — your project "${r.project_title}" (${r.ref}) has been approved! Your price quotation will follow shortly.${note}\n\nTrack it in My Projects: ${TF.pageUrl('dashboard.html')}`],
      reject: [`Not accepted: ${r.ref}`, `Thank you for registering "${r.project_title}" (${r.ref}). Unfortunately we cannot take up this project.${note}\n\nMessage us on WhatsApp to discuss another idea.`],
      quote: [`Quotation: ${r.ref}`, `Your quotation for "${r.project_title}" (${r.ref}) is ready: ${money(t.price)}.${r.expected_delivery ? `\nExpected delivery: ${fmtDate(r.expected_delivery)}` : ''}${r.components ? `\n\nWhat you get:\n${r.components}` : ''}${note}\n\nView your quotation: ${doc}\nTo confirm and book your slot, reply on WhatsApp.`],
      finalize: [`Finalized: ${r.ref}`, `Your project "${r.project_title}" (${r.ref}) is finalized and booked.\n\nPrice: ${money(t.price)}\nPaid: ${money(t.paid)}\nBalance: ${money(t.balance)}\nExpected delivery: ${fmtDate(r.expected_delivery)}${note}\n\nYour document: ${doc}`],
      start: [`Work started: ${r.ref}`, `We have started building your project "${r.project_title}" (${r.ref}). Follow it in My Projects: ${TF.pageUrl('dashboard.html')}`],
      complete: [`Completed: ${r.ref}`, `Your project "${r.project_title}" (${r.ref}) is completed! 🎉\n\nPrice: ${money(t.price)} · Paid: ${money(t.paid)} · Balance: ${money(t.balance)}\n\nPlease tell us how we did — leave a review in My Projects: ${TF.pageUrl('dashboard.html')}\nYour document: ${doc}`],
      payment: [`Payment received: ${r.ref}`, `Thank you! We received your payment for "${r.project_title}" (${r.ref}).\n\nPrice: ${money(t.price)}\nPaid so far: ${money(t.paid)}\nBalance: ${money(t.balance)}\n\nYour payment receipt: ${doc}`],
    };
    const [subject, body] = texts[kind];
    return TF.sendMail({
      subject: `${subject} — ${r.project_title}`,
      toEmail: r.email,
      toName: r.student_name,
      reply: `Hi ${r.student_name},\n\n${body}${sign}`,
      fields: { 'Request ID': r.ref, Student: r.student_name, Update: subject, 'Sent by': user.email },
    });
  }

  const mailNote = (mail) => (mail === 'sent' ? ' Emailed the student.' : mail === 'backup' ? ' The student email may not have gone out — send it on WhatsApp.' : mail === 'failed' ? ' The email failed — send it on WhatsApp.' : '');

  async function saveRequest(id, patch) {
    const { data, error } = await TF.sb.from('project_requests').update(patch).eq('id', id).select().single();
    if (error) throw error;
    all = all.map((r) => (r.id === data.id ? data : r));
    return data;
  }

  // One step of the journey: patch the request, email the student, refresh history, offer WhatsApp.
  async function doStep(r, kind, patch, headline) {
    Object.keys(secState).forEach((k) => delete secState[k]);
    const notify = document.getElementById('notify-step');
    const wantMail = !notify || notify.checked;
    const data = await saveRequest(r.id, patch);
    const mail = wantMail ? await emailStudent(data, kind) : '';
    delete extras[r.id];
    refreshView(`${headline}.${mailNote(mail)}`, true, studentWa(data, `${headline} — ${data.ref} ${data.project_title}.`));
    openExtras(r.id, `${headline}.${mailNote(mail)}`, true, studentWa(data, `${headline} — ${data.ref} ${data.project_title}.`));
  }

  app.addEventListener('click', async (e) => {
    const tab = e.target.closest('[data-view]');
    if (tab) { switchView(tab.dataset.view); return; }

    const roleBtn = e.target.closest('[data-role]');
    if (roleBtn) {
      const label = roleBtn.dataset.to === 'superadmin' ? 'superadmin (full access)' : 'admin';
      if (!window.confirm(`Make ${roleBtn.dataset.role} ${label}?`)) return;
      roleBtn.disabled = true;
      const { error } = await TF.sb.rpc('set_admin_role', { target_email: roleBtn.dataset.role, new_role: roleBtn.dataset.to });
      showTeam(error ? error.message : `${roleBtn.dataset.role} is now ${label}.`, !error);
      return;
    }
    const removeBtn = e.target.closest('[data-remove]');
    if (removeBtn) {
      if (!window.confirm(`Remove ${removeBtn.dataset.remove} from the team? They will lose admin access.`)) return;
      removeBtn.disabled = true;
      const { error } = await TF.sb.rpc('remove_admin', { target_email: removeBtn.dataset.remove });
      showTeam(error ? error.message : `${removeBtn.dataset.remove} was removed.`, !error);
      return;
    }
    const del = e.target.closest('[data-delete]');
    if (del) {
      const r = all.find((x) => x.id === del.dataset.delete);
      if (!r || !window.confirm(`Delete request ${r.ref} — ${r.project_title} permanently, with its payments, photos and history? This cannot be undone.`)) return;
      del.disabled = true;
      const { data: gone, error } = await TF.sb.from('project_requests').delete().eq('id', r.id).select('id');
      if (error || !gone || !gone.length) {
        window.alert(`Could not delete: ${error ? error.message : 'only a superadmin can delete requests.'}`);
        del.disabled = false;
        return;
      }
      all = all.filter((x) => x.id !== r.id);
      selectedId = null;
      history.replaceState(null, '', '?');
      render();
      return;
    }

    const step = e.target.closest('[data-step]');
    if (step) {
      const r = all.find((x) => x.id === selectedId);
      if (!r) return;
      const f = document.getElementById('edit-form').elements;
      const msgText = f.admin_message.value.trim() || null;
      const fail = (text) => flash(text);
      step.disabled = true;
      try {
        switch (step.dataset.step) {
          case 'approve':
            await doStep(r, 'approve', { status: 'approved', admin_message: msgText }, 'Project approved');
            break;
          case 'reject':
            if (!msgText) { step.disabled = false; f.admin_message.focus(); fail('Write the reason in "Message to the student" first, then press Reject.'); return; }
            if (!window.confirm(`Reject ${r.ref}? The student will see your message as the reason.`)) { step.disabled = false; return; }
            await doStep(r, 'reject', { status: 'rejected', admin_message: msgText }, 'Project rejected');
            break;
          case 'finalize': {
            const price = f.final_price.value || f.quoted_price.value;
            const delivery = f.expected_delivery.value;
            if (!price) { step.disabled = false; openSec('quote'); f.quoted_price.focus(); fail('Enter the price in Quotation first.'); return; }
            if (!delivery) { step.disabled = false; openSec('quote'); f.expected_delivery.focus(); fail('Enter the delivery date in Quotation before finalizing.'); return; }
            if (!window.confirm(`Finalize at ${money(price)}? The student will see the project as booked.`)) { step.disabled = false; return; }
            await doStep(r, 'finalize', {
              status: 'finalized', final_price: Number(price), quoted_price: f.quoted_price.value === '' ? Number(price) : Number(f.quoted_price.value),
              expected_delivery: delivery, components: f.components.value.trim() || null, admin_message: msgText,
            }, 'Project finalized');
            break;
          }
          case 'start':
            await doStep(r, 'start', { status: 'in_progress' }, 'Work started');
            break;
          case 'complete': {
            const t = TF.totals(r, paymentsOf(r.id));
            if (t.balance && !window.confirm(`Balance of ${money(t.balance)} is still unpaid. Mark completed anyway?`)) { step.disabled = false; return; }
            await doStep(r, 'complete', { status: 'completed' }, 'Project completed');
            break;
          }
          case 'reopen':
            await saveRequest(r.id, { status: 'submitted' });
            delete extras[r.id];
            refreshView('Reopened — waiting for approval again.');
            openExtras(r.id, 'Reopened — waiting for approval again.');
            break;
          default:
        }
      } catch (err) {
        step.disabled = false;
        fail(`Could not save: ${err.message || err}`);
      }
      return;
    }

    const delPay = e.target.closest('[data-del-pay]');
    if (delPay) {
      const p = payments.find((x) => x.id === delPay.dataset.delPay);
      if (!p || !window.confirm(`Remove the payment of ${money(p.amount)} (${p.method}, ${fmtDate(p.paid_on)})? It stays in the history.`)) return;
      delPay.disabled = true;
      const { data: gone, error } = await TF.sb.from('payments').delete().eq('id', p.id).select('id');
      if (error || !gone || !gone.length) { delPay.disabled = false; flash(`Could not remove: ${error ? error.message : 'not allowed'}`); return; }
      payments = payments.filter((x) => x.id !== p.id);
      delete extras[p.request_id];
      refreshView('Payment removed.');
      openExtras(p.request_id, 'Payment removed.');
      return;
    }

    const stat = e.target.closest('[data-stat]');
    if (stat) { filter.status = stat.dataset.stat; render(); return; }
    const pick = e.target.closest('[data-pick]');
    if (pick) {
      // Click opens the request under its card; clicking it again closes it.
      selectedId = selectedId === pick.dataset.pick ? null : pick.dataset.pick;
      Object.keys(secState).forEach((k) => delete secState[k]);
      history.replaceState(null, '', selectedId ? `?id=${selectedId}` : '?');
      render();
      const row = selectedId && app.querySelector(`[data-pick="${selectedId}"]`);
      if (row) {
        const top = row.getBoundingClientRect().top;
        if (top < 70 || top > window.innerHeight * 0.6) window.scrollTo({ top: window.scrollY + top - 80, behavior: 'smooth' });
      }
      return;
    }
    if (e.target.closest('[data-reload]')) { Object.keys(extras).forEach((k) => delete extras[k]); reload(); }
  });

  const openSec = (key) => {
    const d = app.querySelector(`[data-sec="${key}"]`);
    if (d) d.open = true;
  };
  app.addEventListener('toggle', (e) => {
    const d = e.target;
    if (d.dataset && d.dataset.sec) secState[d.dataset.sec] = d.open;
    if (d.dataset && d.dataset.sec === 'chat' && d.open) chatShown();
  }, true);

  app.addEventListener('click', (e) => {
    if (!e.target.closest('[data-goto-chat]')) return;
    const d = app.querySelector('[data-sec="chat"]');
    if (!d) return;
    d.open = true;
    d.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const ta = d.querySelector('textarea');
    if (ta) setTimeout(() => ta.focus({ preventScroll: true }), 300);
  });

  TF.wireChat(app, {
    asAdmin: true,
    onSent: async (id, row, notify) => {
      const x = extras[id];
      if (x && !x.chat.some((m) => m.id === row.id)) x.chat.push(row);
      if (x) TF.updateChatLog(app, id, x.chat, true);
      updateRow(id);
      if (!notify) return;
      const r = all.find((y) => y.id === id);
      const mail = await TF.sendMail({
        subject: `💬 Reply sent — ${r.ref} ${r.project_title}`,
        toEmail: r.email,
        toName: r.student_name,
        reply: `Hi ${r.student_name},\n\nTech Fusion sent you a message about your project "${r.project_title}" (${r.ref}):\n\n${row.body}\n\nReply in My Projects: ${TF.pageUrl('dashboard.html')}\n\n— Team Tech Fusion, Ichalkaranji\nWhatsApp: +91 96896 33915`,
        fields: { 'Request ID': r.ref, To: `${r.student_name} (${r.email})`, Message: row.body },
      });
      if (mail === 'failed') {
        const m = app.querySelector(`[data-chat="${CSS.escape(id)}"] [data-chat-msg]`);
        if (m) { m.hidden = false; m.textContent = 'Message saved, but the email to the student failed. They will still see it in My Projects.'; }
      }
    },
  });

  // New messages from students, live.
  TF.watchChat((m) => {
    if (!m || m.from_admin) {
      // Another admin's message in the open chat.
      if (m && extras[m.request_id] && !extras[m.request_id].chat.some((y) => y.id === m.id)) {
        extras[m.request_id].chat.push(m);
        TF.updateChatLog(app, m.request_id, extras[m.request_id].chat, true);
      }
      return;
    }
    const x = extras[m.request_id];
    if (x && !x.chat.some((y) => y.id === m.id)) x.chat.push(m);
    unread[m.request_id] = (unread[m.request_id] || 0) + 1;
    if (x) TF.updateChatLog(app, m.request_id, x.chat, true);
    updateRow(m.request_id);
    if (m.request_id === selectedId) chatShown();
  }, async () => {
    if (view !== 'requests') return;
    const old = unread;
    unread = await TF.unreadCounts(true);
    const changed = new Set([...Object.keys(old), ...Object.keys(unread)].filter((k) => (old[k] || 0) !== (unread[k] || 0)));
    for (const id of changed) {
      if (extras[id]) {
        extras[id].chat = await TF.loadChat(id).catch(() => extras[id].chat);
        TF.updateChatLog(app, id, extras[id].chat, true);
      }
      updateRow(id);
    }
    if (selectedId && changed.has(selectedId)) chatShown();
  });

  TF.wireMedia(app, {
    getMedia: (id) => (extras[id] ? extras[id].media : []),
    onChange: (id, note) => openExtras(id, note),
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

  // Add a team member
  app.addEventListener('submit', async (e) => {
    if (e.target.id !== 'team-form') return;
    e.preventDefault();
    const f = e.target;
    const email = f.email.value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      const m = document.getElementById('team-msg');
      m.hidden = false; m.className = 'msg msg-error'; m.textContent = 'Please enter a valid email.';
      f.email.focus();
      return;
    }
    const btn = f.querySelector('[type="submit"]');
    btn.disabled = true; btn.textContent = 'Adding…';
    const { error } = await TF.sb.rpc('add_admin', { new_email: email, new_role: f.role.value });
    showTeam(error ? error.message : `${email} was added as ${f.role.value === 'superadmin' ? 'superadmin' : 'admin'}. They can now log in and open the admin panel.`, !error);
  });

  // Record a payment (admins only — the database refuses anyone else).
  app.addEventListener('submit', async (e) => {
    if (e.target.id !== 'pay-form') return;
    e.preventDefault();
    const f = e.target;
    const r = all.find((x) => x.id === f.dataset.id);
    const amount = Number(f.amount.value);
    if (!amount || amount <= 0) { f.amount.focus(); flash('Enter the amount received.'); return; }
    if (!f.paid_on.value) { f.paid_on.focus(); return; }
    const t = TF.totals(r, paymentsOf(r.id));
    if (t.balance !== null && amount > t.balance && !window.confirm(`${money(amount)} is more than the balance of ${money(t.balance)}. Record it anyway?`)) return;
    const btn = f.querySelector('[type="submit"]');
    btn.disabled = true; btn.textContent = 'Saving…';
    const { data, error } = await TF.sb.from('payments').insert({
      request_id: r.id, amount, paid_on: f.paid_on.value, method: f.method.value,
      reference: f.reference.value.trim() || null, note: f.note.value.trim() || null,
    }).select().single();
    if (error) { btn.disabled = false; btn.textContent = 'Record payment'; flash(`Could not record the payment: ${error.message}`); return; }
    payments.push(data);
    const mail = f.notify.checked ? await emailStudent(r, 'payment') : '';
    delete extras[r.id];
    const note = `Payment of ${money(amount)} recorded.${mailNote(mail)}`;
    const wa = studentWa(r, `We received your payment of ${money(amount)}. Thank you!`);
    refreshView(note, true, wa);
    openExtras(r.id, note, true, wa);
  });

  // Save quotation fields, or send the quotation.
  app.addEventListener('submit', async (e) => {
    if (e.target.id !== 'edit-form') return;
    e.preventDefault();
    const f = e.target;
    const r = all.find((x) => x.id === f.dataset.id);
    const action = (e.submitter && e.submitter.dataset.action) || 'save';
    const el = f.elements;
    const n = (k) => (el[k].value === '' ? null : Number(el[k].value));
    const patch = {
      status: el.status.value,
      quoted_price: n('quoted_price'),
      final_price: n('final_price'),
      expected_delivery: el.expected_delivery.value || null,
      components: el.components.value.trim() || null,
      admin_message: el.admin_message.value.trim() || null,
    };
    const btns = [...el].filter((x) => x.tagName === 'BUTTON');
    btns.forEach((b) => { b.disabled = true; });
    try {
      if (action === 'quote') {
        if (patch.quoted_price === null) { btns.forEach((b) => { b.disabled = false; }); openSec('quote'); el.quoted_price.focus(); flash('Enter the price first.'); return; }
        patch.status = 'quoted';
        await doStep(r, 'quote', patch, `Quotation of ${money(patch.final_price ?? patch.quoted_price)} sent`);
        return;
      }
      await saveRequest(r.id, patch);
      delete extras[r.id];
      refreshView('Saved.');
      openExtras(r.id, 'Saved.');
    } catch (err) {
      btns.forEach((b) => { b.disabled = false; });
      flash(`Could not save: ${err.message || err}`);
    }
  });

  if (view === 'team') {
    await load().catch(() => {});
    showTeam();
  } else {
    await reload();
  }
})();
