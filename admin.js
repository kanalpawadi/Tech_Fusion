// admin.html: every project, one step at a time — approve, quote, finalize, start, complete —
// plus chat, payments, files, photos and history for the project that is open.
// The superadmin also gets Summary and Team. The admin never sees superadmin details.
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

  TFPush.init(user);

  const { esc, fmtDate, money } = TF;
  const me = String(user.email || '').toLowerCase();
  let all = [];
  let payments = [];
  let reviews = [];
  let ledger = [];           // money_entries: other income and expenses
  let moneyMissing = false;  // true until section 14 of supabase/schema.sql has been run
  let moneyMonth = '';       // 'YYYY-MM' shown on the Money tab
  let moneyKind = 'out';     // the add form: 'out' (expense) or 'in' (other income)
  const extras = {}; // request id -> { media, events, chat, files } loaded when the request is opened
  let selectedId = new URLSearchParams(window.location.search).get('id');
  let tab = null; // tab of the open request: details | chat | pay | files | more
  const filter = { status: 'open', q: '' };
  const askedView = new URLSearchParams(window.location.search).get('view');
  let view = ({ money: 'money', summary: 'money', notify: 'notify', team: isSuper ? 'team' : '' }[askedView]) || 'requests';
  let team = [];
  let unread = {}; // request id -> unread messages from the student

  const OPEN = ['submitted', 'approved', 'quoted', 'finalized', 'in_progress'];

  // ── 🔔 Notifications: new messages and due dates; each item opens that project at the right place ──
  const bell = TFUI.bell(document.querySelector('.portal-nav-right'));
  function updateBell() {
    const msgs = all.filter((r) => unread[r.id]);
    const due = dueList();
    bell.set([
      { title: 'New messages', items: msgs.map((r) => ({
        icon: '💬', title: r.project_title, sub: `${r.student_name} · ${unread[r.id]} new`, onClick: () => openProject(r.id, 'chat'),
      })) },
      { title: 'Due soon', items: due.map(({ r, days, kind }) => ({
        icon: days < 0 ? '🔴' : '⏰', tone: days < 0 ? 'error' : 'warn', title: r.project_title,
        sub: `${kind} ${days < 0 ? `${-days} day${days === -1 ? '' : 's'} overdue` : days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`} · ${r.student_name}`,
        onClick: () => openProject(r.id, 'step'),
      })) },
    ], msgs.reduce((n, r) => n + unread[r.id], 0) + due.length);
  }

  const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); // India date

  async function load() {
    const [r, p, v, m] = await Promise.all([
      TF.sb.from('project_requests').select('*').order('created_at', { ascending: false }).limit(1000),
      TF.sb.from('payments').select('*').order('paid_on').order('created_at').limit(5000),
      TF.sb.from('reviews').select('*').limit(2000),
      TF.sb.from('money_entries').select('*').order('entry_date', { ascending: false }).limit(5000),
    ]);
    if (r.error) throw r.error;
    all = r.data || [];
    payments = p.data || [];
    reviews = v.data || [];
    moneyMissing = !!m.error;
    ledger = m.data || [];
    unread = await TF.unreadCounts(true);
  }

  async function loadExtras(id) {
    const [media, ev, chat, files] = await Promise.all([
      TF.loadMedia(id).catch(() => []),
      TF.sb.from('request_events').select('*').eq('request_id', id).order('created_at', { ascending: false }).limit(100),
      TF.loadChat(id).catch(() => []),
      TF.loadFiles(id).catch(() => []),
    ]);
    extras[id] = { media, events: ev.data || [], chat, files };
  }

  const paymentsOf = (id) => payments.filter((p) => p.request_id === id);
  const reviewOf = (id) => reviews.find((x) => x.request_id === id);
  const docUrl = (r) => TF.pageUrl(`invoice.html?ref=${encodeURIComponent(r.ref)}`);
  const bookingOf = (r) => TFInvoice.fromRequest(r, paymentsOf(r.id));
  const num = (v) => (v === null || v === undefined ? '' : String(v));

  // Who did something. The admin sees "You", "Student" or "Tech Fusion" — never the superadmin's details.
  function who(actor, r) {
    const a = String(actor || '').toLowerCase();
    if (!a) return '';
    if (a === 'system') return 'System';
    if (isSuper) return a === 'superadmin' || a === me ? 'You' : actor;
    if (a === me) return 'You';
    if (r && a === String(r.email || '').toLowerCase()) return 'Student';
    return 'Tech Fusion';
  }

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

  // ── List ──
  function visible() {
    const q = filter.q.toLowerCase();
    return all.filter((r) => {
      if (q) {
        return [r.ref, r.student_name, r.email, r.phone, r.college, r.branch, r.project_title, r.domain, ...TF.teamOf(r).flatMap((m) => [m.name, m.phone])]
          .some((v) => String(v || '').toLowerCase().includes(q));
      }
      if (filter.status === 'open' && !OPEN.includes(r.status)) return false;
      if (filter.status === 'completed' && r.status !== 'completed') return false;
      if (filter.status === 'closed' && !['rejected', 'cancelled'].includes(r.status)) return false;
      if (!['open', 'completed', 'closed', 'all'].includes(filter.status) && r.status !== filter.status) return false;
      return true;
    });
  }

  function chipsHtml() {
    const chips = [
      ['open', 'Active', all.filter((r) => OPEN.includes(r.status)).length],
      ['completed', 'Completed', all.filter((r) => r.status === 'completed').length],
      ['all', 'All', all.length],
    ];
    const closedN = all.filter((r) => ['rejected', 'cancelled'].includes(r.status)).length;
    if (closedN || filter.status === 'closed') chips.splice(2, 0, ['closed', 'Closed', closedN]);
    if (!chips.some(([k]) => k === filter.status) && TF.STATUS_LABEL[filter.status]) {
      chips.unshift([filter.status, TF.STATUS_LABEL[filter.status], all.filter((r) => r.status === filter.status).length]);
    }
    return chips.map(([k, label, n]) => `
      <button type="button" class="chip" data-stat="${k}" aria-pressed="${filter.status === k}">${label} <b>${n}</b></button>`).join('');
  }

  // Escapes text and marks what the search matched.
  function hl(text) {
    const t = esc(text);
    const q = filter.q.trim();
    if (!q) return t;
    const qe = esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return t.replace(new RegExp(qe, 'gi'), (m) => `<mark>${m}</mark>`);
  }

  function rowHtml(r) {
    const t = TF.totals(r, paymentsOf(r.id));
    return `
      <button type="button" class="req-row" data-pick="${esc(r.id)}">
        <div class="t"><h3>${hl(r.project_title)}${unread[r.id] ? ` <span class="unread-dot" title="New messages">💬 ${unread[r.id]}</span>` : ''}</h3><span class="badge badge-${esc(r.status)}">${esc(TF.STATUS_LABEL[r.status])}</span></div>
        <p>${hl(r.student_name)} · ${hl(r.college)} · ${esc(r.project_type)}${dueTag(r)}</p>
        <p class="row-foot"><span>${hl(r.ref)}${t.price !== null ? ` · ${money(t.price)}${t.balance ? ` · <strong class="amt-due">due ${money(t.balance)}</strong>` : ' · <strong class="amt-ok">paid</strong>'}` : ''}</span><span class="req-open">Open ›</span></p>
      </button>`;
  }

  // ── The open request ──
  function stepsHtml(status) {
    if (status === 'rejected' || status === 'cancelled') return '';
    const idx = TF.STATUSES.findIndex((s) => s.key === status);
    return `<ol class="steps" aria-label="Progress: ${esc(TF.STATUS_LABEL[status])}">${TF.STATUSES.map((s, i) => `
      <li class="${i <= idx ? 'done' : ''} ${i === idx ? 'now' : ''}">${esc(s.label)}</li>`).join('')}</ol>`;
  }

  // The current step: what to do, the fields it needs and its buttons — all in one box.
  function stepBox(r) {
    const t = TF.totals(r, paymentsOf(r.id));
    const idx = TF.STATUSES.findIndex((s) => s.key === r.status);
    const message = (label) => `
      <label class="next-msg">${label}
        <textarea name="admin_message" rows="2" maxlength="2000" form="edit-form" placeholder="Shown in My Projects and in the email">${esc(r.admin_message || '')}</textarea>
      </label>`;
    const quoteFields = (withFinal) => `
      <div class="row">
        <label>Price (₹) *
          <input type="number" name="quoted_price" min="0" step="1" value="${esc(num(r.quoted_price))}" form="edit-form">
        </label>
        <label>Delivery date
          <input type="date" name="expected_delivery" value="${esc(r.expected_delivery || '')}" form="edit-form">
        </label>
      </div>
      ${withFinal ? `
      <label>Final price (₹) <span class="hint">only if it changed after talking to the student</span>
        <input type="number" name="final_price" min="0" step="1" value="${esc(num(r.final_price))}" form="edit-form" placeholder="Same as price">
      </label>` : ''}
      <label>What the student gets
        <textarea name="components" rows="2" maxlength="2000" form="edit-form" placeholder="e.g. Working model, report, PPT, viva help">${esc(r.components || '')}</textarea>
      </label>`;
    const goPay = '<button type="button" class="btn btn-ghost btn-sm" data-go="pay">₹ Record payment</button>';
    let title; let body = ''; let buttons = ''; let mail = true;
    switch (r.status) {
      case 'submitted':
        title = 'Approve this request';
        body = `<p>Check the details below, then approve it — or reject it with a reason.</p>${message('Message to the student <span class="hint">(needed to reject)</span>')}`;
        buttons = `<button type="button" class="btn btn-yellow btn-sm" data-step="approve">✓ Approve</button>
          <button type="button" class="btn btn-ghost btn-sm btn-danger" data-step="reject">✗ Reject</button>`;
        break;
      case 'approved':
        title = 'Send the quotation';
        body = `${quoteFields(false)}${message('Message to the student <span class="hint">(optional)</span>')}`;
        buttons = '<button type="submit" class="btn btn-yellow btn-sm" data-action="quote" form="edit-form">Send quotation</button>';
        break;
      case 'quoted':
        title = 'Student agreed? Finalize';
        body = `<p>Quotation sent: <b>${money(t.price)}</b>. When the student agrees, finalize it. To change the price, edit it and send again.</p>${quoteFields(true)}${message('Message to the student <span class="hint">(optional)</span>')}`;
        buttons = `<button type="button" class="btn btn-yellow btn-sm" data-step="finalize">✓ Finalize</button>
          <button type="submit" class="btn btn-ghost btn-sm" data-action="quote" form="edit-form">Send updated quotation</button>`;
        break;
      case 'finalized':
        title = 'Start work';
        body = `<p>Booked at <b>${money(t.price)}</b>${r.expected_delivery ? `, delivery <b>${fmtDate(r.expected_delivery)}</b>` : ''}. Paid <b>${money(t.paid)}</b>. Record the advance, then start building.</p>`;
        buttons = `<button type="button" class="btn btn-yellow btn-sm" data-step="start">▶ Start work</button>${goPay}`;
        break;
      case 'in_progress':
        title = 'Build &amp; deliver';
        body = `<p>Share the report / code in <b>Files</b>, collect the balance${t.balance ? ` (<b class="amt-due">${money(t.balance)}</b>)` : ''}, then mark it completed.</p>`;
        buttons = `<button type="button" class="btn btn-yellow btn-sm" data-step="complete">✓ Mark completed</button>
          <button type="button" class="btn btn-ghost btn-sm" data-go="files">📦 Share files</button>${goPay}`;
        break;
      case 'completed':
        mail = false;
        title = t.balance ? 'Collect the balance' : 'Completed 🎉';
        body = t.balance
          ? `<p>Project delivered. Balance still due: <b class="amt-due">${money(t.balance)}</b>. Files unlock for the student once it is paid.</p>`
          : `<p>Delivered and paid in full.${reviewOf(r.id) ? ' The student left a review (see Details).' : ' The student can now leave a review.'}</p>`;
        buttons = t.balance ? goPay.replace('btn-ghost', 'btn-yellow') : '';
        break;
      default:
        mail = false;
        title = r.status === 'rejected' ? 'Not accepted' : 'Cancelled';
        body = `<p>This request is closed.${r.admin_message ? ` Reason: ${esc(r.admin_message)}` : ''}</p>`;
        buttons = '<button type="button" class="btn btn-ghost btn-sm" data-step="reopen">Reopen</button>';
    }
    return `
      <div class="next-step pform">
        <div class="next-label">${idx >= 0 ? `Step ${idx + 1} of ${TF.STATUSES.length}` : 'Closed'}</div>
        <h3 class="next-title">${title}</h3>
        ${body}
        ${mail ? '<label class="check"><input type="checkbox" id="notify-step" checked> Notify the student (email + phone)</label>' : ''}
        ${buttons ? `<div class="action-row">${buttons}</div>` : ''}
        <div class="msg" id="save-msg" role="status" hidden></div>
      </div>`;
  }

  function paymentsHtml(r) {
    const pays = paymentsOf(r.id);
    const t = TF.totals(r, pays);
    const canPay = !['rejected', 'cancelled'].includes(r.status) && t.price !== null;
    return `
      <div class="money-line">
        <span>Price <b>${t.price === null ? 'not set' : money(t.price)}</b></span>
        <span>Paid <b>${money(t.paid)}</b></span>
        <span>Balance <b class="${t.balance ? 'amt-due' : 'amt-ok'}">${t.price === null ? '—' : (t.balance ? money(t.balance) : 'Paid in full ✓')}</b></span>
      </div>
      ${pays.length ? `<ul class="pay-list">${pays.map((p) => `
        <li><span>${fmtDate(p.paid_on)} · ${esc(p.method)}${p.reference ? ` · ${esc(p.reference)}` : ''}${p.note ? ` · ${esc(p.note)}` : ''}${p.recorded_by ? `<br><small class="muted">by ${esc(who(p.recorded_by, r))}</small>` : ''}</span>
          <span><strong>${money(p.amount)}</strong> <button type="button" class="link-btn" data-del-pay="${esc(p.id)}">remove</button></span></li>`).join('')}</ul>` : '<p class="media-empty">No payments yet.</p>'}
      ${t.price === null ? '<p class="hint">Send the quotation first — then you can record payments here.</p>' : ''}
      ${canPay ? `
      <form class="pform pay-form" id="pay-form" data-id="${esc(r.id)}" novalidate>
        <label>Amount (₹) *
          <input type="number" name="amount" min="1" step="1" required ${t.balance ? `placeholder="${t.balance}"` : ''}>
        </label>
        <label>Method *
          <select name="method"><option>UPI</option><option>Cash</option><option>Bank transfer</option><option>Card</option><option>Other</option></select>
        </label>
        <label>Date *
          <input type="date" name="paid_on" required value="${today()}" max="${today()}">
        </label>
        <label>Reference / note
          <input type="text" name="reference" maxlength="80" placeholder="UPI txn id, advance…">
        </label>
        <label class="check full"><input type="checkbox" name="notify" checked> Email a payment receipt</label>
        <button type="submit" class="btn btn-yellow btn-sm full">Record payment</button>
      </form>` : ''}`;
  }

  function detailHtml(r) {
    const wa = studentWa(r);
    const x = extras[r.id];
    const rv = reviewOf(r.id);
    const t = TF.totals(r, paymentsOf(r.id));
    const closed = ['rejected', 'cancelled'].includes(r.status);
    const loading = '<p class="media-empty">Loading…</p>';
    const active = tab || (unread[r.id] ? 'chat' : 'details');
    const mediaCount = x ? x.media.length : 0;

    const tabs = [
      ['details', 'Details'],
      ['chat', `💬 Chat${unread[r.id] ? ` <span class="unread-dot">${unread[r.id]}</span>` : ''}`],
      ['pay', `₹ Payments${t.balance ? ' <span class="tab-dot"></span>' : ''}`],
      closed ? null : ['files', `📦 Files${x && x.files.length ? ` (${x.files.length})` : ''}`],
      ['more', 'More'],
    ].filter(Boolean);

    const details = `
      <dl class="kv">
        <dt>Student</dt><dd>${esc(r.student_name)}<br><small>${esc(r.phone)} · ${esc(r.email)}</small></dd>
        <dt>College</dt><dd>${esc(r.college)}${r.branch ? ` · ${esc(r.branch)}` : ''}</dd>
        ${r.refund_ack_at ? `<dt>Refund note</dt><dd>Accepted ${esc(new Date(r.refund_ack_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }))}</dd>` : ''}
        ${TF.teamOf(r).length ? `<dt>${r.group_size ? `Group of ${Number(r.group_size)}` : 'Team'}</dt><dd><ul class="member-list">${TF.teamOf(r).map((m) => `<li>${esc(m.name)}${m.phone ? ` · <a href="tel:${esc(m.phone)}">${esc(m.phone)}</a>${TF.waNumber(m.phone) ? ` · <a href="https://wa.me/${TF.waNumber(m.phone)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}` : ''}</li>`).join('')}</ul></dd>` : ''}
        <dt>Project</dt><dd>${esc(r.project_type)}${r.domain ? ` · ${esc(r.domain)}` : ''}${r.budget ? ` · budget ${esc(r.budget)}` : ''}</dd>
        <dt>Deadline</dt><dd>${r.deadline ? fmtDate(r.deadline) : 'Not given'}${dueTag(r)}</dd>
        <dt>Registered</dt><dd>${fmtDate(r.created_at)}</dd>
        <dt>Idea</dt><dd>${esc(r.description)}</dd>
      </dl>
      <h4 class="sub-h">Photos, files &amp; videos from the student${x ? ` (${mediaCount})` : ''}</h4>
      ${x ? (mediaCount ? TF.mediaHtml(r.id, x.media, { canAdd: false, canRemove: () => true }) : '<p class="media-empty">None added.</p>') : loading}
      ${rv ? `
      <h4 class="sub-h">Review</h4>
      <div class="review-box" style="margin-top:0">
        <div class="stars-read">${'★'.repeat(rv.rating)}${'☆'.repeat(5 - rv.rating)}</div>
        ${rv.feedback ? `<p>${esc(rv.feedback)}</p>` : '<p class="hint">No written feedback.</p>'}
        <p class="hint">${rv.show_on_site ? 'Shown on the website' : 'Private'} · ${fmtDate(rv.created_at)}</p>
      </div>` : ''}`;

    const files = `
      <p class="hint" style="margin-bottom:10px">Report, PPT, code ZIP… The student sees the list now and can download ${t.price !== null && t.balance === 0 ? '<strong class="amt-ok">now — paid in full</strong>' : 'once the project is <strong>paid in full</strong>'}.</p>
      ${x ? (TF.filesListHtml(x.files, { canDownload: true, canRemove: true }) || '<p class="media-empty">No files shared yet.</p>') : loading}
      <form class="pform file-form" id="file-form" data-id="${esc(r.id)}" novalidate>
        <label>Add files (up to 50 MB each)
          <input type="file" name="files" multiple>
        </label>
        <label class="check"><input type="checkbox" name="notify" checked> Notify the student (email + phone) that files are ready</label>
        <button type="submit" class="btn btn-yellow btn-sm">Upload</button>
        <p class="msg" data-file-msg hidden></p>
      </form>`;

    const statusOpts = [...TF.STATUSES, { key: 'rejected', label: 'Not accepted' }, { key: 'cancelled', label: 'Cancelled' }]
      .map((st) => `<option value="${st.key}" ${st.key === r.status ? 'selected' : ''}>${st.label}</option>`).join('');
    const priceEdit = !['approved', 'quoted'].includes(r.status) && !closed && t.price !== null;
    const more = `
      ${priceEdit ? `
      <h4 class="sub-h">Change price or delivery</h4>
      <div class="pform">
        <div class="row">
          <label>Final price (₹)
            <input type="number" name="final_price" min="0" step="1" value="${esc(num(r.final_price ?? r.quoted_price))}" form="edit-form">
          </label>
          <label>Delivery date
            <input type="date" name="expected_delivery" value="${esc(r.expected_delivery || '')}" form="edit-form">
          </label>
        </div>
        <button type="submit" class="btn btn-ghost btn-sm" data-action="save" form="edit-form">Save</button>
      </div>` : ''}
      <h4 class="sub-h">History</h4>
      ${x ? (x.events.length ? `<ul class="history">${x.events.map((ev) => `
        <li><time>${new Date(ev.created_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}${ev.actor ? ` · ${esc(who(ev.actor, r))}` : ''}</time>${esc(ev.action)}</li>`).join('')}</ul>` : '<p class="media-empty">No history yet.</p>') : loading}
      <h4 class="sub-h">Fix the status</h4>
      <div class="pform">
        <label>Status <span class="hint">only to correct a mistake — normally use the step box</span>
          <select name="status" form="edit-form">${statusOpts}</select>
        </label>
        <div class="action-row">
          <button type="submit" class="btn btn-ghost btn-sm" data-action="save" form="edit-form">Save status</button>
          <button type="button" class="btn btn-ghost btn-sm btn-danger" data-delete="${esc(r.id)}">Delete project</button>
        </div>
      </div>`;

    const panels = {
      details,
      chat: x ? TF.chatHtml(r.id, x.chat, { asAdmin: true, notifyLabel: 'Also email the student' }) : loading,
      pay: paymentsHtml(r),
      files,
      more,
    };

    return `
      <div class="portal-card">
        <form id="edit-form" data-id="${esc(r.id)}" novalidate hidden></form>
        ${stepsHtml(r.status)}
        ${stepBox(r)}
        <div class="contact-btns">
          ${wa ? `<a class="btn btn-ghost btn-xs" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
          <a class="btn btn-ghost btn-xs" href="tel:${esc(r.phone)}">Call</a>
          <a class="btn btn-ghost btn-xs" href="mailto:${esc(r.email)}?subject=${encodeURIComponent(`Your Tech Fusion project ${r.ref}`)}">Email</a>
          <a class="btn btn-ghost btn-xs" href="${esc(docUrl(r))}">📄 Document</a>
        </div>
        <div class="d-tabs" role="tablist">${tabs.map(([k, label]) => `
          <button type="button" role="tab" data-tab="${k}" aria-selected="${k === active}">${label}</button>`).join('')}
        </div>
        ${tabs.map(([k]) => `<div class="d-panel" data-panel="${k}" role="tabpanel" ${k === active ? '' : 'hidden'}>${panels[k]}</div>`).join('')}
      </div>`;
  }

  function showTab(name) {
    tab = name;
    app.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
    app.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== name; });
    if (name === 'chat') chatShown();
  }

  // ── Page tabs: Projects, Money and Notify for the admin and superadmin; Team for the superadmin ──
  const tabsHtml = () => `
    <div class="auth-tabs admin-tabs" role="tablist">
      <button type="button" role="tab" data-view="requests" aria-selected="${view === 'requests'}">Projects</button>
      <button type="button" role="tab" data-view="money" aria-selected="${view === 'money'}">Money</button>
      <button type="button" role="tab" data-view="notify" aria-selected="${view === 'notify'}">Notify</button>
      ${isSuper ? `<button type="button" role="tab" data-view="team" aria-selected="${view === 'team'}">Team</button>` : ''}
    </div>`;

  // ── Notify: one message to everyone who turned on notifications (admin + superadmin) ──
  let audience = null;      // { people, devices }
  let broadcasts = [];
  let notifyError = '';
  const draft = { title: '', body: '', url: '/' };
  const IDEAS = [
    ['🎉 New Year', 'Happy New Year from Tech Fusion! 🎉', 'Wishing you a year of bright ideas, working projects and great results.', '/'],
    ['🛠️ New project', 'Final year project pending? 👀', 'Tell us your idea today. We build it with you, step by step.', '/dashboard.html?new=1'],
    ['📚 Training', 'Learn by building 🔧', 'New training and internship batches at our Ichalkaranji lab. Tap to see more.', '/'],
  ];
  const LINKS = [['/', 'Home page'], ['/dashboard.html', 'My Projects'], ['/dashboard.html?new=1', 'Register a project']];
  const peopleText = (a) => `${a.people} ${a.people === 1 ? 'person' : 'people'}`;

  function notifyHtml() {
    const a = audience || { people: 0, devices: 0 };
    return `
      ${tabsHtml()}
      <div class="dash-head"><div><h1>Send a notification</h1><p class="portal-sub">It pops up on the phone or computer of everyone who tapped “Turn on notifications” in My Projects.</p></div></div>
      ${notifyError ? `<p class="msg msg-error">${esc(notifyError)}</p>` : ''}
      <div class="money-grid">
        <form class="portal-card pform" id="notify-form" novalidate>
          <div class="chips" role="group" aria-label="Ready-made messages">${IDEAS.map(([label], i) => `<button type="button" class="chip" data-idea="${i}">${esc(label)}</button>`).join('')}</div>
          <label>Title
            <input type="text" name="title" maxlength="60" required value="${esc(draft.title)}" placeholder="Short and friendly">
          </label>
          <label>Message
            <textarea name="body" rows="3" maxlength="180" required placeholder="One or two lines">${esc(draft.body)}</textarea>
            <span class="hint"><span data-left>${draft.body.length}</span> / 180</span>
          </label>
          <label>When they tap it, open
            <select name="url">${LINKS.map(([u, label]) => `<option value="${u}" ${u === draft.url ? 'selected' : ''}>${label}</option>`).join('')}</select>
          </label>
          <p class="msg" id="notify-msg" role="status" hidden></p>
          <button type="submit" class="btn btn-yellow btn-block" ${a.devices ? '' : 'disabled'}>${a.devices ? `Send to ${peopleText(a)}` : 'Nobody has turned it on yet'}</button>
        </form>
        <div>
          <div class="portal-card">
            <h3>Preview</h3>
            <div class="push-preview"><img src="icons/icon-192.png" alt="" width="40" height="40"><div><b data-pv-title></b><span data-pv-body></span><small>Tech Fusion · now</small></div></div>
            <p class="hint" style="margin-top:12px">${audience ? `${peopleText(a)} on ${a.devices} device${a.devices === 1 ? '' : 's'} will get it.` : 'Loading…'} Send only now and then: people turn off notifications that come too often.</p>
          </div>
          <div class="push-side" data-push="settings"></div>
          <button type="button" class="btn btn-ghost btn-sm" data-push-test>Send a test to my devices</button>
        </div>
      </div>
      <h3 class="sum-h">Sent before</h3>
      <div class="portal-card">${broadcasts.length ? `<ul class="push-log">${broadcasts.map((b) => `
        <li><b>${esc(b.title)}</b><span>${esc(b.body)}</span><small>${new Date(b.sent_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · ${b.delivered === null ? 'not finished' : `reached ${Number(b.people)} ${b.people === 1 ? 'person' : 'people'}`} · by ${esc(who(b.sent_by))}</small></li>`).join('')}</ul>` : '<p class="muted">Nothing sent yet.</p>'}</div>`;
  }
  function drawPreview() {
    const t = app.querySelector('[data-pv-title]');
    if (!t) return;
    t.textContent = draft.title || 'Your title';
    app.querySelector('[data-pv-body]').textContent = draft.body || 'Your message';
    app.querySelector('[data-left]').textContent = draft.body.length;
  }
  function renderNotify() { app.innerHTML = notifyHtml(); drawPreview(); TFPush.draw(); }
  async function showNotify() {
    renderNotify();
    const [a, b] = await Promise.all([
      TF.sb.rpc('push_audience'),
      TF.sb.from('push_broadcasts').select('*').order('sent_at', { ascending: false }).limit(20),
    ]);
    notifyError = a.error || b.error ? 'Notifications are not set up yet: run section 18 of supabase/schema.sql in Supabase.' : '';
    const row = Array.isArray(a.data) ? a.data[0] : a.data;
    audience = row ? { people: Number(row.people), devices: Number(row.devices) } : { people: 0, devices: 0 };
    broadcasts = b.data || [];
    if (view === 'notify') renderNotify();
  }
  app.addEventListener('input', (e) => {
    const f = e.target.closest('#notify-form');
    if (!f) return;
    draft.title = f.elements.title.value; draft.body = f.elements.body.value; draft.url = f.elements.url.value;
    drawPreview();
  });
  app.addEventListener('click', async (e) => {
    const idea = e.target.closest('[data-idea]');
    if (idea) { [, draft.title, draft.body, draft.url] = IDEAS[Number(idea.dataset.idea)]; renderNotify(); return; }
    const test = e.target.closest('[data-push-test]');
    if (!test) return;
    test.disabled = true;
    try {
      const res = await TFPush.call({ action: 'test' });
      TFUI.toast(res.delivered ? 'Test sent. It should pop up in a few seconds.' : 'The test could not be delivered. Turn notifications off and on again.', { tone: res.delivered ? 'ok' : 'error' });
    } catch (err) { TFUI.toast(err.message, { tone: 'error', ms: 7000 }); }
    test.disabled = false;
  });
  app.addEventListener('submit', async (e) => {
    if (e.target.id !== 'notify-form') return;
    e.preventDefault();
    const f = e.target;
    const say = (text) => { const m = document.getElementById('notify-msg'); m.hidden = false; m.className = 'msg msg-error'; m.textContent = text; };
    const title = draft.title.trim();
    const body = draft.body.trim();
    if (title.length < 3) { say('Please write a title.'); f.elements.title.focus(); return; }
    if (body.length < 3) { say('Please write the message.'); f.elements.body.focus(); return; }
    const btn = f.querySelector('[type="submit"]');
    if (btn.disabled || !await TFUI.confirm(btn, { text: `Send to ${peopleText(audience)} now? It can't be taken back.`, yes: 'Yes, send' })) return;
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const res = await TFPush.call({ action: 'broadcast', title, body, url: draft.url });
      draft.title = ''; draft.body = ''; draft.url = '/';
      TFUI.toast(`Sent. It reached ${peopleText(res)}.`, { ms: 7000 });
      if (view === 'notify') showNotify();
    } catch (err) {
      if (!document.body.contains(btn)) { TFUI.toast(err.message, { tone: 'error', ms: 7000 }); return; }
      btn.disabled = false; btn.textContent = `Send to ${peopleText(audience)}`;
      say(err.message);
    }
  });

  // ── Team (superadmin only) ──
  function teamHtml() {
    const rows = team.map((m) => `
      <li class="team-row">
        <div><strong>${esc(m.email)}</strong>${m.email === me ? ' <span class="req-ref">(you)</span>' : ''}</div>
        <span class="badge ${m.role === 'superadmin' ? 'badge-finalized' : 'badge-approved'}">${m.role === 'superadmin' ? 'Superadmin' : 'Admin'}</span>
        ${m.email !== me ? `<button type="button" class="link-btn" data-remove="${esc(m.email)}">remove</button>` : ''}
      </li>`).join('');
    return `
      ${tabsHtml()}
      <div class="dash-head"><div><h1>Team</h1><p class="portal-sub">You (superadmin) see everything. The admin manages projects only and never sees your details, the Summary or this Team page.</p></div></div>
      <div class="portal-card team-card">
        <div class="msg" id="team-msg" role="status" hidden></div>
        <ul class="team-list">${rows || '<li class="media-empty">No team members yet.</li>'}</ul>
        ${team.some((m) => m.role === 'admin') ? '' : `
        <form class="pform" id="team-form" novalidate style="margin-top:18px">
          <label>Add the admin (email)
            <input type="email" name="email" required maxlength="120" placeholder="techfusionteamwork@gmail.com">
          </label>
          <button type="submit" class="btn btn-yellow btn-sm">Add admin</button>
        </form>`}
      </div>`;
  }

  async function showTeam(note, ok = true) {
    try {
      const { data, error } = await TF.sb.rpc('list_admins');
      if (error) throw error;
      team = data || [];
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
    if (v !== 'requests') selectedId = null;
    history.replaceState(null, '', v !== 'requests' ? `?view=${v}` : '?');
    if (v === 'team') showTeam(); else if (v === 'notify') showNotify(); else render();
  }

  // ── Deadlines: open projects due within 7 days or overdue (delivery date if set, else the student's deadline) ──
  function dueList() {
    const t0 = new Date(`${today()}T00:00:00`);
    return all.filter((r) => OPEN.includes(r.status) && (r.expected_delivery || r.deadline))
      .map((r) => {
        const date = r.expected_delivery || r.deadline;
        return { r, date, days: Math.round((new Date(`${date}T00:00:00`) - t0) / 86400e3), kind: r.expected_delivery ? 'Delivery' : 'Deadline' };
      })
      .filter((x) => x.days <= 7)
      .sort((a, b) => a.days - b.days);
  }

  // ── Excel export (CSV opens in Excel / Google Sheets) ──
  function downloadCsv(name, header, rows) {
    const cell = (v) => {
      const t = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(t) || /^[=+\-@]/.test(t) ? `"${(/^[=+\-@]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"` : t;
    };
    const csv = '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function exportRequests() {
    const rows = all.map((r) => {
      const t = TF.totals(r, paymentsOf(r.id));
      const rv = reviewOf(r.id);
      return [r.ref, r.created_at.slice(0, 10), r.student_name, r.email, r.phone, r.college, r.branch, r.project_title, r.project_type,
        r.domain, TF.teamOf(r).map((m) => `${m.name} (${m.phone})`).join('; '), TF.STATUS_LABEL[r.status], r.deadline, r.expected_delivery, t.price, t.paid, t.balance, rv ? rv.rating : '', rv ? rv.feedback : ''];
    });
    downloadCsv(`TechFusion-Requests-${today()}.csv`, ['Booking ID', 'Registered', 'Student', 'Email', 'Phone', 'College', 'Branch', 'Project', 'Type',
      'Domain', 'Team members', 'Status', 'Student deadline', 'Delivery date', 'Price (Rs)', 'Paid (Rs)', 'Balance (Rs)', 'Rating', 'Feedback'], rows);
  }

  function exportPayments() {
    const byId = Object.fromEntries(all.map((r) => [r.id, r]));
    const rows = payments.map((p) => {
      const r = byId[p.request_id] || {};
      return [p.paid_on, r.ref, r.student_name, r.project_title, p.amount, p.method, p.reference, p.note, p.recorded_by];
    });
    downloadCsv(`TechFusion-Payments-${today()}.csv`, ['Date', 'Booking ID', 'Student', 'Project', 'Amount (Rs)', 'Method', 'Reference', 'Note', 'Recorded by'], rows);
  }

  // ── Money tab (admin + superadmin): money in, money out and profit for each month, plus project counts ──
  const OUT_CATS = ['Components & parts', 'Rent', 'Electricity & internet', 'Salary', 'Travel', 'Printing', 'Marketing', 'Tools & equipment', 'Other'];
  const IN_CATS = ['Training / internship', 'Workshop', 'Repair / service', 'Other income'];
  const METHODS = ['Cash', 'UPI', 'Bank transfer', 'Card', 'Other'];
  const STATUS_ORDER = ['submitted', 'approved', 'quoted', 'finalized', 'in_progress', 'completed', 'rejected', 'cancelled'];
  const sum = (list) => list.reduce((t, x) => t + Number(x.amount || 0), 0);
  const inMonth = (d, m) => String(d || '').slice(0, 7) === m;
  const monthLabel = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const shortMonth = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
  function shiftMonth(m, by) {
    const d = new Date(`${m}-01T00:00:00`);
    d.setMonth(d.getMonth() + by);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  // Money spent on one project (expenses linked to it).
  const spentOn = (id) => sum(ledger.filter((e) => e.kind === 'out' && e.request_id === id));

  function monthStat(m) {
    const projectIn = sum(payments.filter((p) => inMonth(p.paid_on, m)));
    const otherIn = sum(ledger.filter((e) => e.kind === 'in' && inMonth(e.entry_date, m)));
    const out = sum(ledger.filter((e) => e.kind === 'out' && inMonth(e.entry_date, m)));
    const rv = reviews.filter((v) => inMonth(v.created_at, m));
    return {
      projectIn, otherIn, in: projectIn + otherIn, out, profit: projectIn + otherIn - out,
      fresh: all.filter((r) => inMonth(r.created_at, m)).length,
      finalized: all.filter((r) => inMonth(r.finalized_at, m)).length,
      done: all.filter((r) => r.status === 'completed' && inMonth(r.completed_at, m)).length,
      rating: rv.length ? (rv.reduce((t, v) => t + v.rating, 0) / rv.length).toFixed(1) : '',
    };
  }

  // Everything that happened to money in month m, newest first.
  function monthEntries(m) {
    const byId = Object.fromEntries(all.map((r) => [r.id, r]));
    const fromPayments = payments.filter((p) => inMonth(p.paid_on, m)).map((p) => {
      const r = byId[p.request_id] || {};
      return { kind: 'in', date: p.paid_on, amount: Number(p.amount), category: 'Project payment', method: p.method,
        note: [r.ref, r.student_name].filter(Boolean).join(' · '), project: r, auto: true, at: p.created_at };
    });
    const fromEntries = ledger.filter((e) => inMonth(e.entry_date, m)).map((e) => ({
      id: e.id, kind: e.kind, date: e.entry_date, amount: Number(e.amount), category: e.category, method: e.method,
      note: e.note || '', project: byId[e.request_id] || null, by: e.recorded_by, at: e.created_at,
    }));
    return [...fromPayments, ...fromEntries].sort((x, y) => (x.date === y.date ? String(y.at).localeCompare(String(x.at)) : y.date.localeCompare(x.date)));
  }

  function moneyHtml() {
    const now = today().slice(0, 7);
    if (!moneyMonth || moneyMonth > now) moneyMonth = now;
    const m = moneyMonth;
    const st = monthStat(m);
    const entries = monthEntries(m);
    const owed = all.filter((r) => OPEN.includes(r.status) || r.status === 'completed').reduce((t, r) => t + (TF.totals(r, paymentsOf(r.id)).balance || 0), 0);
    const counts = Object.fromEntries(STATUS_ORDER.map((k) => [k, all.filter((r) => r.status === k).length]));
    const outs = entries.filter((e) => e.kind === 'out');
    const byCat = OUT_CATS.map((c) => [c, sum(outs.filter((e) => e.category === c))]).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]);
    const maxCat = byCat.length ? byCat[0][1] : 0;
    const months = Array.from({ length: 12 }, (_, i) => shiftMonth(now, -i));
    const cats = moneyKind === 'out' ? OUT_CATS : IN_CATS;
    const defDate = m === now ? today() : `${m}-01`;
    const projOptions = all.filter((r) => !['rejected', 'cancelled'].includes(r.status))
      .map((r) => `<option value="${esc(r.id)}">${esc(r.ref)} · ${esc(r.project_title)}</option>`).join('');

    return `
      ${tabsHtml()}
      <div class="dash-head">
        <div><h1>Money</h1><p class="portal-sub">Money in, money out and profit for each month. Project payments are counted automatically.</p></div>
        <div class="req-actions" style="margin:0">
          <button type="button" class="btn btn-ghost btn-sm" data-export="month">⬇ ${esc(shortMonth(m))} (Excel)</button>
          <button type="button" class="btn btn-ghost btn-sm" data-export="requests">⬇ Projects</button>
          <button type="button" class="btn btn-ghost btn-sm" data-export="payments">⬇ Payments</button>
        </div>
      </div>
      ${moneyMissing ? '<p class="msg msg-error">Expenses can\'t be saved yet: run section 14 of supabase/schema.sql in Supabase. Project payments still show below.</p>' : ''}

      <div class="month-nav">
        <button type="button" class="btn btn-ghost btn-sm" data-month="-1" aria-label="Previous month">◀</button>
        <h2>${esc(monthLabel(m))}</h2>
        <button type="button" class="btn btn-ghost btn-sm" data-month="1" aria-label="Next month" ${m >= now ? 'disabled' : ''}>▶</button>
        ${m !== now ? '<button type="button" class="btn btn-ghost btn-sm" data-month="0">This month</button>' : ''}
      </div>
      <div class="stats money-stats">
        <div class="stat money-in"><b>${money(st.in)}</b><span>Money in</span><small>${money(st.projectIn)} projects${st.otherIn ? ` + ${money(st.otherIn)} other` : ''}</small></div>
        <div class="stat money-out"><b>${money(st.out)}</b><span>Money out</span><small>${outs.length} expense${outs.length === 1 ? '' : 's'}</small></div>
        <div class="stat ${st.profit < 0 ? 'money-loss' : 'money-profit'}"><b>${st.profit < 0 ? '−' : ''}${money(Math.abs(st.profit))}</b><span>${st.profit < 0 ? 'Loss' : 'Profit'}</span><small>in − out</small></div>
        <div class="stat"><b>${money(owed)}</b><span>Still to collect</span><small>balances students owe (all months)</small></div>
      </div>

      <h3 class="sum-h">Projects</h3>
      <div class="stats proj-counts">
        <div class="stat"><b>${st.fresh}</b><span>New in ${esc(shortMonth(m))}</span></div>
        <div class="stat"><b>${st.finalized}</b><span>Finalized in ${esc(shortMonth(m))}</span></div>
        <div class="stat"><b>${st.done}</b><span>Completed in ${esc(shortMonth(m))}</span></div>
        <div class="stat"><b>${st.rating ? `${st.rating} ★` : '—'}</b><span>Rating in ${esc(shortMonth(m))}</span></div>
      </div>
      <p class="hint" style="margin:-6px 0 8px">Right now · tap one to see those projects</p>
      <div class="status-counts">
        ${STATUS_ORDER.filter((k) => counts[k] || OPEN.includes(k) || k === 'completed').map((k) => `
          <button type="button" class="status-count" data-show-status="${k}"><span class="badge badge-${k}">${esc(TF.STATUS_LABEL[k])}</span><b>${counts[k]}</b></button>`).join('')}
        <button type="button" class="status-count" data-show-status="all"><span>All projects</span><b>${all.length}</b></button>
      </div>

      <div class="money-grid">
        <form class="portal-card pform money-form" id="money-form" novalidate>
          <h3>Add to ${esc(shortMonth(m))}</h3>
          <div class="chips" role="tablist" aria-label="Type">
            <button type="button" class="chip" role="tab" data-kind="out" aria-selected="${moneyKind === 'out'}" aria-pressed="${moneyKind === 'out'}">− Money out</button>
            <button type="button" class="chip" role="tab" data-kind="in" aria-selected="${moneyKind === 'in'}" aria-pressed="${moneyKind === 'in'}">+ Other money in</button>
          </div>
          <div class="row">
            <label>Amount (₹)<input type="number" name="amount" min="1" step="0.01" inputmode="decimal" required></label>
            <label>Date<input type="date" name="entry_date" value="${defDate}" max="${today()}" required></label>
          </div>
          <div class="row">
            <label>${moneyKind === 'out' ? 'Spent on' : 'From'}<select name="category">${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</select></label>
            <label>${moneyKind === 'out' ? 'Paid by' : 'Received by'}<select name="method">${METHODS.map((x) => `<option>${x}</option>`).join('')}</select></label>
          </div>
          ${moneyKind === 'out' ? `<label>For a project? <span class="hint" style="display:inline">(optional: shows that project's profit)</span><select name="request_id"><option value="">— Not for a project —</option>${projOptions}</select></label>` : ''}
          <label>Note <span class="hint" style="display:inline">(optional)</span><input type="text" name="note" maxlength="200" placeholder="${moneyKind === 'out' ? 'e.g. ESP32 × 5, sensors' : 'e.g. Arduino workshop, 12 students'}"></label>
          <p class="msg" id="money-msg" hidden></p>
          <button type="submit" class="btn btn-yellow btn-block" ${moneyMissing ? 'disabled' : ''}>${moneyKind === 'out' ? 'Save expense' : 'Save income'}</button>
        </form>

        <div class="portal-card money-cats">
          <h3>Where the money went</h3>
          ${byCat.length ? byCat.map(([c, v]) => `
            <div class="cat-row"><span>${esc(c)}</span><b>${money(v)}</b><i style="--w:${Math.max(4, Math.round((v / maxCat) * 100))}%"></i></div>`).join('')
            : `<p class="muted">No expenses in ${esc(shortMonth(m))} yet.</p>`}
        </div>
      </div>

      <h3 class="sum-h">${esc(monthLabel(m))} · ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}</h3>
      <div class="portal-card money-list">
        ${entries.length ? entries.map((e) => `
          <div class="money-row ${e.kind}">
            <span class="money-sign" aria-hidden="true">${e.kind === 'in' ? '+' : '−'}</span>
            <div class="money-what">
              <b>${esc(e.category)}</b>
              <small>${fmtDate(e.date)} · ${esc(e.method || '')}${e.note ? ` · ${esc(e.note)}` : ''}${!e.auto && e.project ? ` · ${esc(e.project.ref)}` : ''}${e.by ? ` · by ${esc(who(e.by))}` : ''}</small>
            </div>
            <b class="money-amt">${e.kind === 'in' ? '+' : '−'}${money(e.amount)}</b>
            ${e.auto ? (e.project && e.project.id ? `<button type="button" class="btn btn-ghost btn-sm" data-pick="${esc(e.project.id)}">Open</button>` : '<span></span>')
              : `<button type="button" class="btn btn-ghost btn-sm btn-danger" data-del-money="${esc(e.id)}" aria-label="Delete this entry">✕</button>`}
          </div>`).join('') : `<p class="muted" style="padding:16px">Nothing recorded in ${esc(monthLabel(m))}.</p>`}
      </div>

      <h3 class="sum-h">Last 12 months</h3>
      <div class="portal-card sum-table-wrap">
        <table class="sum-table">
          <thead><tr><th>Month</th><th>Money in</th><th>Money out</th><th>Profit</th><th>New</th><th>Finalized</th><th>Completed</th></tr></thead>
          <tbody>${months.map((x) => { const t = monthStat(x); return `<tr class="${x === m ? 'is-current' : ''}" data-goto-month="${x}"><td>${esc(shortMonth(x))}</td><td>${money(t.in)}</td><td>${money(t.out)}</td><td class="${t.profit < 0 ? 'neg' : ''}">${t.profit < 0 ? '−' : ''}${money(Math.abs(t.profit))}</td><td>${t.fresh}</td><td>${t.finalized}</td><td>${t.done}</td></tr>`; }).join('')}</tbody>
        </table>
      </div>`;
  }

  function exportMonth() {
    const m = moneyMonth || today().slice(0, 7);
    const rows = monthEntries(m).reverse().map((e) => [e.date, e.kind === 'in' ? 'In' : 'Out', e.category, e.kind === 'in' ? e.amount : -e.amount,
      e.method, e.project ? [e.project.ref, e.project.project_title].filter(Boolean).join(' · ') : '', e.auto ? '' : e.note, e.by || '']);
    const st = monthStat(m);
    rows.push([], ['', '', 'Money in', st.in], ['', '', 'Money out', -st.out], ['', '', 'Profit', st.profit]);
    downloadCsv(`TechFusion-Money-${m}.csv`, ['Date', 'In / Out', 'Category', 'Amount (Rs)', 'Method', 'Project', 'Note', 'Added by'], rows);
  }

  async function saveMoney(f) {
    const msg = document.getElementById('money-msg');
    const say = (text, ok = false) => { msg.hidden = false; msg.className = `msg ${ok ? 'msg-ok' : 'msg-error'}`; msg.textContent = text; };
    const amount = Number(f.amount.value);
    if (!(amount > 0)) { say('Please enter the amount.'); f.amount.focus(); return; }
    if (!f.entry_date.value) { say('Please pick the date.'); f.entry_date.focus(); return; }
    const row = { kind: moneyKind, amount, entry_date: f.entry_date.value, category: f.category.value, method: f.method.value, note: f.note.value.trim() || null };
    if (f.request_id && f.request_id.value) row.request_id = f.request_id.value;
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    const { data, error } = await TF.sb.from('money_entries').insert(row).select().single();
    btn.disabled = false;
    if (error) { say(`Could not save: ${error.message}`); return; }
    ledger.unshift(data);
    moneyMonth = data.entry_date.slice(0, 7) > today().slice(0, 7) ? moneyMonth : data.entry_date.slice(0, 7);
    render();
    TFUI.toast(`${moneyKind === 'out' ? 'Expense' : 'Income'} of ${money(amount)} saved.`);
    const again = document.querySelector('#money-form [name=amount]');
    if (again) again.focus({ preventScroll: true });
  }

  // The top of a project's page: everything important at a glance.
  function projectHead(r) {
    const t = TF.totals(r, paymentsOf(r.id));
    const fact = (label, value, cls = '') => `<div class="fact ${cls}"><span>${label}</span><b>${value}</b></div>`;
    return `
      <header class="proj-head">
        <div class="proj-top">
          <div>
            <div class="req-ref">${esc(r.ref)} · ${esc(r.project_type)}</div>
            <h1>${esc(r.project_title)}</h1>
            <p class="proj-who">${esc(r.student_name)}${TF.teamOf(r).length ? ` + ${TF.teamOf(r).length} team member${TF.teamOf(r).length > 1 ? 's' : ''}` : ''} · ${esc(r.college)}${r.branch ? ` · ${esc(r.branch)}` : ''}</p>
          </div>
          <span class="badge badge-${esc(r.status)}">${esc(TF.STATUS_LABEL[r.status])}</span>
        </div>
        <div class="proj-facts">
          ${fact('Price', t.price === null ? 'Not set' : money(t.price))}
          ${fact('Paid', money(t.paid), 'ok')}
          ${fact('Balance', t.price === null ? '—' : (t.balance ? money(t.balance) : 'Paid ✓'), t.balance ? 'due' : 'ok')}
          ${spentOn(r.id) ? fact('Spent', money(spentOn(r.id)), 'due') + fact('Profit so far', `${t.paid - spentOn(r.id) < 0 ? '−' : ''}${money(Math.abs(t.paid - spentOn(r.id)))}`, t.paid - spentOn(r.id) < 0 ? 'due' : 'ok') : ''}
          ${fact('Deadline', r.deadline ? fmtDate(r.deadline) : '—', dueTag(r) ? 'due' : '')}
          ${fact('Delivery', r.expected_delivery ? fmtDate(r.expected_delivery) : '—')}
        </div>
      </header>`;
  }

  function render() {
    updateBell();
    if (view === 'team') { app.innerHTML = teamHtml(); return; }
    if (view === 'notify') { renderNotify(); return; }
    if (view === 'money') { app.innerHTML = moneyHtml(); return; }
    if (selectedId && !all.some((r) => r.id === selectedId)) selectedId = null;
    const sel = all.find((r) => r.id === selectedId);
    if (sel) {
      app.innerHTML = `
        <div class="proj-page">
          <button type="button" class="btn btn-ghost btn-sm back-btn" data-back>← All projects</button>
          ${projectHead(sel)}
          <div class="detail" id="detail">${detailHtml(sel)}</div>
        </div>`;
      if (!extras[sel.id]) openExtras(sel.id); else chatShown();
      return;
    }
    const list = visible();
    const q = filter.q.trim();
    app.innerHTML = `
      ${tabsHtml()}
      <div class="dash-head">
        <div><h1>Projects</h1><p class="portal-sub">Tap a project to open it — the yellow box always shows the next step.</p></div>
        <button type="button" class="btn btn-ghost btn-sm" data-reload>↻ Refresh</button>
      </div>
      <div class="toolbar">
        <input type="search" id="q" placeholder="Search project, name, college, phone, ID…" value="${esc(filter.q)}" aria-label="Search projects">
      </div>
      ${q ? `<p class="search-note">${list.length} result${list.length === 1 ? '' : 's'} for “${esc(q)}” in all projects</p>` : `<div class="chips" role="group" aria-label="Show">${chipsHtml()}</div>`}
      <div class="req-list">${list.length ? list.map(rowHtml).join('') : `<div class="portal-card empty"><p>${q ? 'No project matches your search.' : 'No projects here.'}</p></div>`}</div>`;
  }

  // Opens a project's page. where: 'chat' | 'pay' | 'files' | 'step' (the next-step box) | null
  let listScroll = 0;
  function openProject(id, where = null) {
    if (!all.some((r) => r.id === id)) return;
    if (!selectedId) listScroll = window.scrollY;
    const same = selectedId === id;
    selectedId = id;
    view = 'requests';
    tab = ['chat', 'pay', 'files'].includes(where) ? where : (same ? tab : null);
    if (same) history.replaceState({ tf: 'project' }, '', `?id=${id}`);
    else history.pushState({ tf: 'project' }, '', `?id=${id}`);
    if (!same) window.scrollTo(0, 0);
    if (extras[id]) { render(); goTo(where); } else { pendingGo = where; render(); }
  }
  let pendingGo; // where to jump once the project's chat / files have loaded

  // Scrolls to a place on the open project's page and makes it glow.
  function goTo(where) {
    if (!where) { TFUI.spotlight(app.querySelector('.proj-head'), { block: 'start' }); return; }
    if (where === 'step') { TFUI.spotlight(app.querySelector('.next-step')); return; }
    const panel = app.querySelector(`[data-panel="${where}"]`);
    TFUI.spotlight(panel, { block: 'start' });
    if (where === 'chat') {
      const ta = panel && panel.querySelector('textarea');
      if (ta && window.matchMedia('(pointer: fine)').matches) setTimeout(() => ta.focus({ preventScroll: true }), 400);
    }
  }

  function backToList() {
    selectedId = null;
    tab = null;
    if (history.state && history.state.tf === 'project') { history.back(); return; }
    history.replaceState(null, '', '?');
    render();
    window.scrollTo(0, listScroll);
  }
  window.addEventListener('popstate', () => {
    const id = new URLSearchParams(window.location.search).get('id');
    if (view !== 'requests') return;
    selectedId = id && all.some((r) => r.id === id) ? id : null;
    tab = null;
    render();
    window.scrollTo(0, selectedId ? 0 : listScroll);
  });

  // Shows a message in the step box without re-drawing the form (keeps what the admin typed).
  function flash(text, ok = false) {
    const m = document.getElementById('save-msg');
    if (!m) { TFUI.toast(text, { tone: ok ? 'ok' : 'error' }); return; }
    m.hidden = false; m.className = `msg ${ok ? 'msg-ok' : 'msg-error'}`; m.textContent = text;
    m.scrollIntoView({ block: 'nearest' });
  }

  // When the chat of the open request is on screen: scroll to the newest message and mark the student's messages read.
  function chatShown() {
    const p = app.querySelector('[data-panel="chat"]');
    if (!p || p.hidden || !selectedId || !extras[selectedId]) return;
    const log = p.querySelector('.chat-log');
    if (log) log.scrollTop = log.scrollHeight;
    if (unread[selectedId] && document.visibilityState === 'visible') {
      const id = selectedId;
      TF.markChatRead(id, true).then(() => {
        unread[id] = 0;
        updateRow(id);
      });
    }
  }

  // Redraws one card and the filter chips (never the open request, so nothing being typed is lost).
  function updateRow(id) {
    const r = all.find((x) => x.id === id);
    const row = r && app.querySelector(`[data-pick="${CSS.escape(id)}"]`);
    if (row) row.outerHTML = rowHtml(r);
    const chips = app.querySelector('.chips');
    if (chips) chips.innerHTML = chipsHtml();
    updateBell();
    const chatTab = id === selectedId && app.querySelector('[data-tab="chat"]');
    if (chatTab) chatTab.innerHTML = `💬 Chat${unread[id] ? ` <span class="unread-dot">${unread[id]}</span>` : ''}`;
  }

  function renderDetail(note, ok = true, waLink = '') {
    const detail = document.getElementById('detail');
    if (!detail) return;
    detail.innerHTML = detailHtml(all.find((r) => r.id === selectedId));
    chatShown();
    if (note && ok) {
      TFUI.toast(note, { tone: 'ok', action: waLink ? { label: 'Send on WhatsApp', href: waLink } : null, ms: waLink ? 9000 : 4500 });
    } else if (note) {
      const m = document.getElementById('save-msg');
      m.hidden = false;
      m.className = 'msg msg-error';
      m.textContent = note;
    }
  }

  async function openExtras(id) {
    await loadExtras(id);
    if (selectedId !== id) return;
    renderDetail();
    if (pendingGo !== undefined) { const w = pendingGo; pendingGo = undefined; goTo(w); }
  }

  // Re-render the list + detail, keeping a message on the detail.
  function refreshView(note, ok = true, waLink = '') {
    render();
    renderDetail(note, ok, waLink);
  }

  async function reload() {
    try {
      await load();
      if (view === 'team') showTeam(); else if (view === 'notify') showNotify(); else render();
    } catch (err) {
      app.innerHTML = `<div class="portal-card portal-notice"><h2>Could not load projects</h2><p>${esc(err.message || err)}</p></div>`;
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
      fields: { 'Request ID': r.ref, Student: r.student_name, Update: subject },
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
    const notify = document.getElementById('notify-step');
    const wantMail = !notify || notify.checked;
    const data = await saveRequest(r.id, patch);
    const [mail, pushed] = wantMail ? await Promise.all([emailStudent(data, kind), TFPush.project(r.id, kind)]) : ['', ''];
    delete extras[r.id];
    tab = null;
    const wa = studentWa(data, `${headline} — ${data.ref} ${data.project_title}.`);
    refreshView(`${headline}.${mailNote(mail)}${pushed}`, true, wa);
    openExtras(r.id, `${headline}.${mailNote(mail)}${pushed}`, true, wa);
  }

  // The form fields of the open request that are on the page (the step box and More show different ones).
  function formValues() {
    const el = document.getElementById('edit-form').elements;
    const has = (k) => el[k] !== undefined && el[k] !== null;
    const v = (k) => (has(k) ? el[k].value : undefined);
    const n = (k) => (has(k) ? (el[k].value === '' ? null : Number(el[k].value)) : undefined);
    return { el, has, v, n };
  }

  app.addEventListener('click', async (e) => {
    const view_ = e.target.closest('[data-view]');
    if (view_) { switchView(view_.dataset.view); return; }

    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) { showTab(tabBtn.dataset.tab); return; }
    const go = e.target.closest('[data-go]');
    if (go) {
      showTab(go.dataset.go);
      const p = app.querySelector(`[data-panel="${go.dataset.go}"]`);
      if (p) {
        p.scrollIntoView({ behavior: 'smooth', block: 'start' });
        const first = p.querySelector('input:not([type=checkbox]), textarea');
        if (first) setTimeout(() => first.focus({ preventScroll: true }), 300);
      }
      return;
    }

    const removeBtn = e.target.closest('[data-remove]');
    if (removeBtn) {
      if (!await TFUI.confirm(removeBtn, { text: 'They lose admin access.', yes: 'Remove', danger: true })) return;
      removeBtn.disabled = true;
      const { error } = await TF.sb.rpc('remove_admin', { target_email: removeBtn.dataset.remove });
      showTeam(error ? error.message : `${removeBtn.dataset.remove} was removed.`, !error);
      return;
    }
    const del = e.target.closest('[data-delete]');
    if (del) {
      const r = all.find((x) => x.id === del.dataset.delete);
      if (!r || !await TFUI.confirm(del, { text: `Delete ${r.ref} with its payments, photos, files and history? This cannot be undone.`, yes: 'Delete forever', danger: true })) return;
      del.disabled = true;
      const { data: gone, error } = await TF.sb.from('project_requests').delete().eq('id', r.id).select('id');
      if (error || !gone || !gone.length) {
        TFUI.toast(`Could not delete: ${error ? error.message : 'the database refused it. Run section 13 of supabase/schema.sql in Supabase.'}`, { tone: 'error', ms: 8000 });
        del.disabled = false;
        return;
      }
      all = all.filter((x) => x.id !== r.id);
      payments = payments.filter((p) => p.request_id !== r.id);
      backToList();
      TFUI.toast(`${r.ref} deleted.`);
      return;
    }

    const step = e.target.closest('[data-step]');
    if (step) {
      const r = all.find((x) => x.id === selectedId);
      if (!r) return;
      const { el, v, n } = formValues();
      const msgText = (v('admin_message') || '').trim() || null;
      const fail = (text) => flash(text);
      step.disabled = true;
      try {
        switch (step.dataset.step) {
          case 'approve':
            await doStep(r, 'approve', { status: 'approved', admin_message: msgText }, 'Project approved');
            break;
          case 'reject':
            if (!msgText) { step.disabled = false; el.admin_message.focus(); fail('Write the reason in "Message to the student" first, then press Reject.'); return; }
            if (!await TFUI.confirm(step, { text: 'The student sees your message as the reason.', yes: 'Yes, reject', danger: true })) { step.disabled = false; return; }
            await doStep(r, 'reject', { status: 'rejected', admin_message: msgText }, 'Project rejected');
            break;
          case 'finalize': {
            const price = n('final_price') ?? n('quoted_price');
            const delivery = v('expected_delivery');
            if (!price) { step.disabled = false; el.quoted_price.focus(); fail('Enter the price first.'); return; }
            if (!delivery) { step.disabled = false; el.expected_delivery.focus(); fail('Enter the delivery date before finalizing.'); return; }
            if (!await TFUI.confirm(step, { text: `Book it at ${money(price)}?`, yes: 'Yes, finalize' })) { step.disabled = false; return; }
            await doStep(r, 'finalize', {
              status: 'finalized', final_price: price, quoted_price: n('quoted_price') ?? price,
              expected_delivery: delivery, components: (v('components') || '').trim() || null, admin_message: msgText,
            }, 'Project finalized');
            break;
          }
          case 'start':
            await doStep(r, 'start', { status: 'in_progress' }, 'Work started');
            break;
          case 'complete': {
            const t = TF.totals(r, paymentsOf(r.id));
            if (t.balance && !await TFUI.confirm(step, { text: `${money(t.balance)} is still unpaid.`, yes: 'Complete anyway' })) { step.disabled = false; return; }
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
      if (!p || !await TFUI.confirm(delPay, { text: `Remove ${money(p.amount)} (${p.method})?`, yes: 'Remove', danger: true })) return;
      delPay.disabled = true;
      const { data: gone, error } = await TF.sb.from('payments').delete().eq('id', p.id).select('id');
      if (error || !gone || !gone.length) { delPay.disabled = false; flash(`Could not remove: ${error ? error.message : 'not allowed'}`); return; }
      payments = payments.filter((x) => x.id !== p.id);
      delete extras[p.request_id];
      tab = 'pay';
      refreshView('Payment removed.');
      openExtras(p.request_id, 'Payment removed.');
      return;
    }

    const mv = e.target.closest('[data-month]');
    if (mv) { const d = Number(mv.dataset.month); moneyMonth = d ? shiftMonth(moneyMonth, d) : today().slice(0, 7); render(); return; }
    const gm = e.target.closest('[data-goto-month]');
    if (gm) { moneyMonth = gm.dataset.gotoMonth; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const kind = e.target.closest('[data-kind]');
    if (kind) { moneyKind = kind.dataset.kind; render(); const a = document.querySelector('#money-form [name=amount]'); if (a) a.focus({ preventScroll: true }); return; }
    const ss = e.target.closest('[data-show-status]');
    if (ss) { filter.status = ss.dataset.showStatus; filter.q = ''; switchView('requests'); window.scrollTo(0, 0); return; }
    const dm = e.target.closest('[data-del-money]');
    if (dm) {
      const entry = ledger.find((x) => x.id === dm.dataset.delMoney);
      if (!entry || !await TFUI.confirm(dm, { text: `Delete ${entry.category} ${money(entry.amount)}?`, yes: 'Delete', danger: true })) return;
      dm.disabled = true;
      const { data: gone, error } = await TF.sb.from('money_entries').delete().eq('id', entry.id).select('id');
      if (error || !gone || !gone.length) { dm.disabled = false; TFUI.toast(`Could not delete: ${error ? error.message : 'not allowed.'}`, { tone: 'error' }); return; }
      ledger = ledger.filter((x) => x.id !== entry.id);
      render();
      TFUI.toast('Entry deleted.');
      return;
    }

    const stat = e.target.closest('[data-stat]');
    if (stat) { filter.status = stat.dataset.stat; render(); return; }
    if (e.target.closest('[data-back]')) { backToList(); return; }
    const pick = e.target.closest('[data-pick]');
    if (pick) { openProject(pick.dataset.pick); return; }
    const ex = e.target.closest('[data-export]');
    if (ex) {
      if (ex.dataset.export === 'payments') exportPayments();
      else if (ex.dataset.export === 'month') exportMonth();
      else exportRequests();
      return;
    }
    if (e.target.closest('[data-reload]')) { Object.keys(extras).forEach((k) => delete extras[k]); reload(); }
  });

  TF.wireChat(app, {
    asAdmin: true,
    onSent: async (id, row, notify) => {
      const x = extras[id];
      if (x && !x.chat.some((m) => m.id === row.id)) x.chat.push(row);
      if (x) TF.updateChatLog(app, id, x.chat, true);
      updateRow(id);
      TFPush.project(id, 'message'); // phone notification (the newest one replaces the last, so no pile-up)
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
      // A message from Tech Fusion sent from another device, in the open chat.
      if (m && extras[m.request_id] && !extras[m.request_id].chat.some((y) => y.id === m.id)) {
        extras[m.request_id].chat.push(m);
        TF.updateChatLog(app, m.request_id, extras[m.request_id].chat, true);
      }
      return;
    }
    const x = extras[m.request_id];
    if (x && !x.chat.some((y) => y.id === m.id)) x.chat.push(m);
    unread[m.request_id] = (unread[m.request_id] || 0) + 1;
    const r = all.find((y) => y.id === m.request_id);
    const watching = m.request_id === selectedId && tab === 'chat' && document.visibilityState === 'visible';
    if (r && !watching) {
      TFUI.notify({ icon: '💬', title: `${r.student_name}: ${String(m.body).slice(0, 80)}`, body: r.project_title, tag: `chat-${r.id}`, onClick: () => openProject(r.id, 'chat') });
    }
    if (x) TF.updateChatLog(app, m.request_id, x.chat, true);
    updateRow(m.request_id);
    if (m.request_id === selectedId) chatShown();
  }, async () => {
    if (view !== 'requests') return;
    checkNewProjects();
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

  // Add the admin (superadmin only — the database refuses anyone else).
  app.addEventListener('submit', (e) => {
    if (e.target.id !== 'money-form') return;
    e.preventDefault();
    saveMoney(e.target);
  });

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
    const { error } = await TF.sb.rpc('add_admin', { new_email: email, new_role: 'admin' });
    showTeam(error ? error.message : `${email} is now the admin. They can log in and open the admin panel.`, !error);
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
    if (t.balance !== null && amount > t.balance && !await TFUI.confirm(f.querySelector('[type="submit"]'), { text: `More than the balance of ${money(t.balance)}.`, yes: 'Record anyway' })) return;
    const btn = f.querySelector('[type="submit"]');
    btn.disabled = true; btn.textContent = 'Saving…';
    const { data, error } = await TF.sb.from('payments').insert({
      request_id: r.id, amount, paid_on: f.paid_on.value, method: f.method.value,
      reference: f.reference.value.trim() || null,
    }).select().single();
    if (error) { btn.disabled = false; btn.textContent = 'Record payment'; flash(`Could not record the payment: ${error.message}`); return; }
    payments.push(data);
    const [mail, pushed] = f.notify.checked ? await Promise.all([emailStudent(r, 'payment'), TFPush.project(r.id, 'payment')]) : ['', ''];
    delete extras[r.id];
    tab = 'pay';
    const note = `Payment of ${money(amount)} recorded.${mailNote(mail)}${pushed}`;
    const wa = studentWa(r, `We received your payment of ${money(amount)}. Thank you!`);
    refreshView(note, true, wa);
    openExtras(r.id, note, true, wa);
  });

  // Project files: upload (admin), download, remove.
  app.addEventListener('submit', async (e) => {
    if (e.target.id !== 'file-form') return;
    e.preventDefault();
    const f = e.target;
    const r = all.find((x) => x.id === f.dataset.id);
    const msg = f.querySelector('[data-file-msg]');
    const say = (text, ok) => { msg.hidden = false; msg.className = `msg ${ok ? 'msg-ok' : 'msg-error'}`; msg.textContent = text; };
    const files = [...f.files.files];
    if (!files.length) { say('Choose one or more files first.'); return; }
    const big = files.find((x) => x.size > TF.FILE_MAX);
    if (big) { say(`${big.name} is larger than 50 MB. Share big files as a Google Drive link in the chat instead.`); return; }
    const btn = f.querySelector('[type="submit"]');
    btn.disabled = true;
    const done = [];
    try {
      for (let i = 0; i < files.length; i += 1) {
        btn.textContent = `Uploading ${i + 1} of ${files.length}…`;
        done.push(await TF.uploadFile(r.id, files[i]));
      }
    } catch (err) {
      say(`Could not upload: ${err.message || err}`);
    }
    btn.disabled = false; btn.textContent = 'Upload';
    if (!done.length) return;
    tab = 'files';
    let note = `${done.length} file${done.length > 1 ? 's' : ''} shared.`;
    if (f.notify.checked) {
      const t = TF.totals(r, paymentsOf(r.id));
      const pushing = TFPush.project(r.id, 'files');
      const mail = await TF.sendMail({
        subject: `📦 Files shared — ${r.ref} ${r.project_title}`,
        toEmail: r.email,
        toName: r.student_name,
        reply: `Hi ${r.student_name},\n\nTech Fusion has shared files for your project "${r.project_title}" (${r.ref}):\n${done.map((x) => `• ${x.name}`).join('\n')}\n\n${t.price !== null && t.balance === 0 ? 'Download them in My Projects' : `They can be downloaded in My Projects once the balance of ${money(t.balance || 0)} is paid`}: ${TF.pageUrl('dashboard.html')}\n\n— Team Tech Fusion, Ichalkaranji\nWhatsApp: +91 96896 33915`,
        fields: { 'Request ID': r.ref, Files: done.map((x) => x.name).join(', ') },
      });
      note += mailNote(mail) + await pushing;
    }
    delete extras[r.id];
    openExtras(r.id, note);
  });

  app.addEventListener('click', async (e) => {
    const dl = e.target.closest('[data-file-download]');
    const rm = e.target.closest('[data-file-remove]');
    if (!dl && !rm) return;
    const x = extras[selectedId];
    const file = x && x.files.find((f) => f.id === (dl ? dl.dataset.fileDownload : rm.dataset.fileRemove));
    if (!file) return;
    try {
      if (dl) { await TF.downloadFile(file); return; }
      if (!await TFUI.confirm(rm, { text: `Remove ${file.name}?`, yes: 'Remove', danger: true })) return;
      rm.disabled = true;
      await TF.removeFile(file);
      delete extras[selectedId];
      tab = 'files';
      openExtras(selectedId, `${file.name} removed.`);
    } catch (err) {
      if (rm) rm.disabled = false;
      flash(err.message || String(err));
    }
  });

  // Send the quotation, or save price / delivery / status.
  app.addEventListener('submit', async (e) => {
    if (e.target.id !== 'edit-form') return;
    e.preventDefault();
    const r = all.find((x) => x.id === e.target.dataset.id);
    const action = (e.submitter && e.submitter.dataset.action) || 'save';
    const { el, has, v, n } = formValues();
    const patch = {};
    if (has('status')) patch.status = v('status');
    ['quoted_price', 'final_price'].forEach((k) => { if (has(k)) patch[k] = n(k); });
    if (has('expected_delivery')) patch.expected_delivery = v('expected_delivery') || null;
    if (has('components')) patch.components = v('components').trim() || null;
    if (has('admin_message')) patch.admin_message = v('admin_message').trim() || null;
    const btns = [...el].filter((x) => x.tagName === 'BUTTON');
    btns.forEach((b) => { b.disabled = true; });
    try {
      if (action === 'quote') {
        if (!patch.quoted_price) { btns.forEach((b) => { b.disabled = false; }); el.quoted_price.focus(); flash('Enter the price first.'); return; }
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

  // New projects registered while this page is open.
  async function checkNewProjects() {
    const { data, error } = await TF.sb.from('project_requests').select('*').order('created_at', { ascending: false }).limit(20);
    if (error || !data) return;
    const known = new Set(all.map((r) => r.id));
    const fresh = data.filter((r) => !known.has(r.id)).reverse();
    if (!fresh.length) return;
    all = [...data.filter((r) => !known.has(r.id)), ...all];
    fresh.forEach((r) => TFUI.notify({
      icon: '🆕', tone: 'ok', title: `New project: ${r.project_title}`, body: `${r.student_name} · ${r.college}`, tag: `new-${r.id}`,
      onClick: () => openProject(r.id, 'step'),
    }));
    if (!selectedId && !(document.activeElement && document.activeElement.id === 'q')) render(); else updateBell();
  }

  // Once a day: a popup for projects that are due soon or overdue.
  function duePopup() {
    const due = dueList();
    const key = `tf-due-${today()}`;
    if (!due.length || localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
    const over = due.filter((d) => d.days < 0).length;
    const first = due[0];
    TFUI.notify({
      icon: over ? '🔴' : '⏰', tone: over ? 'error' : 'warn', ms: 12000, tag: 'due',
      title: due.length === 1 ? `${first.r.project_title} — ${first.days < 0 ? 'overdue' : first.days === 0 ? 'due today' : `due in ${first.days} day${first.days === 1 ? '' : 's'}`}`
        : `${due.length} projects due soon${over ? ` · ${over} overdue` : ''}`,
      body: due.length === 1 ? `${first.kind} ${fmtDate(first.date)} · ${first.r.student_name}` : 'Tap to see them',
      onClick: () => (due.length === 1 ? openProject(first.r.id, 'step') : document.querySelector('.bell').click()),
    });
  }

  if (view === 'team') {
    await load().catch(() => {});
    showTeam();
  } else {
    if (selectedId) pendingGo = null;
    await reload();
  }
  updateBell();
  duePopup();
})();
