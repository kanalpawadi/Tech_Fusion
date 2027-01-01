// dashboard.html ("My Projects"): register a project, follow it from approval to completion,
// see the quotation and payments, add photos / video links, chat with Tech Fusion, and leave a review at the end.
(async function () {
  const app = document.getElementById('app');
  if (!TF.ready) { TF.notConfigured(app); return; }

  const user = await TF.requireUser();
  TF.wireHeader(user);
  TF.isAdmin().then((yes) => { document.getElementById('admin-link').hidden = !yes; });

  TFPush.init(user);
  TFUI.pushed = () => TFPush.state() === 'on'; // project updates then come from the server, so this page doesn't repeat them

  const { esc, fmtDate, money } = TF;
  let profile = {};
  let requests = [];
  let payments = [];
  let reviews = [];
  const media = {}; // request id -> loaded photos / videos
  const openDetails = new Set(); // request ids whose "Photos & videos" section is open
  const editingReview = new Set();
  const chats = {}; // request id -> loaded chat messages
  const openChats = new Set(); // request ids whose chat is open
  const expanded = new Set(); // request ids whose card is open (the rest show just a summary)
  let expandedSet = false;
  let unread = {}; // request id -> unread messages from Tech Fusion
  let files = []; // files Tech Fusion shared (report, PPT, code…)

  // ── 🔔 Updates: what changed on your projects (approved, quotation, payment, files, messages) ──
  const bell = TFUI.bell(document.querySelector('.portal-nav-right'), { label: 'Updates' });
  const SNAP_KEY = `tf-snap-${user.id}`;
  const FEED_KEY = `tf-feed-${user.id}`;
  let feed = [];
  try { feed = JSON.parse(localStorage.getItem(FEED_KEY) || '[]'); } catch (err) { feed = []; }
  const saveFeed = () => { try { localStorage.setItem(FEED_KEY, JSON.stringify(feed.slice(0, 12))); } catch (err) { /* private mode */ } };
  const STATUS_NEWS = {
    approved: ['✅', 'Your project is approved'],
    quoted: ['💰', 'Your quotation is ready'],
    finalized: ['📌', 'Booked! Your project is finalized'],
    in_progress: ['🛠️', 'Work has started on your project'],
    completed: ['🎉', 'Your project is completed'],
    rejected: ['✗', 'Your project was not accepted'],
    cancelled: ['✗', 'Your request was cancelled'],
    submitted: ['🕒', 'Your project is waiting for approval'],
  };

  function snapshot() {
    return Object.fromEntries(requests.map((r) => {
      const t = TF.totals(r, paymentsOf(r.id));
      return [r.id, { s: r.status, paid: t.paid, files: files.filter((f) => f.request_id === r.id).length }];
    }));
  }
  // Compares with what this browser saw last time and pops up every change.
  function checkNews() {
    let prev = null;
    try { prev = JSON.parse(localStorage.getItem(SNAP_KEY) || 'null'); } catch (err) { prev = null; }
    const now = snapshot();
    try { localStorage.setItem(SNAP_KEY, JSON.stringify(now)); } catch (err) { /* private mode */ }
    if (!prev) return;
    const news = [];
    requests.forEach((r) => {
      const a = prev[r.id];
      const b = now[r.id];
      if (!a) return;
      if (a.s !== b.s && STATUS_NEWS[b.s]) {
        const [icon, title] = STATUS_NEWS[b.s];
        const price = TF.totals(r, paymentsOf(r.id)).price;
        news.push({ id: r.id, where: b.s === 'quoted' ? 'money' : 'card', icon, title: b.s === 'quoted' && price !== null ? `${title} — ${money(price)}` : title, sub: r.project_title });
      }
      if (b.paid > a.paid) news.push({ id: r.id, where: 'money', icon: '₹', title: `Payment of ${money(b.paid - a.paid)} received`, sub: r.project_title });
      if (b.files > a.files) news.push({ id: r.id, where: 'files', icon: '📦', title: `${b.files - a.files} file${b.files - a.files > 1 ? 's' : ''} shared with you`, sub: r.project_title });
    });
    news.forEach((n) => {
      feed.unshift({ ...n, at: Date.now(), seen: false });
      TFUI.notify({ icon: n.icon, tone: n.icon === '✗' ? 'error' : 'ok', title: n.title, body: n.sub, tag: `${n.id}-${n.where}`, onClick: () => { markSeen(n); goTo(n.id, n.where); } });
    });
    if (news.length) saveFeed();
  }
  function markSeen(n) {
    feed.forEach((f) => { if (f.id === n.id && f.where === n.where) f.seen = true; });
    saveFeed();
    updateBell();
  }

  function updateBell() {
    const msgs = requests.filter((r) => unread[r.id]);
    const live = feed.filter((f) => requests.some((r) => r.id === f.id));
    bell.set([
      { title: 'New messages', items: msgs.map((r) => ({ icon: '💬', title: `${unread[r.id]} new from Tech Fusion`, sub: r.project_title, onClick: () => goTo(r.id, 'chat') })) },
      { title: 'Updates', items: live.slice(0, 8).map((f) => ({ icon: f.icon, title: f.title, sub: f.sub, seen: f.seen, onClick: () => { markSeen(f); goTo(f.id, f.where); } })) },
    ], msgs.reduce((n, r) => n + unread[r.id], 0) + live.filter((f) => !f.seen).length);
  }
  // Opening the list counts the updates as seen (they stay listed).
  bell.onOpen(() => { if (feed.some((f) => !f.seen)) { feed.forEach((f) => { f.seen = true; }); saveFeed(); setTimeout(updateBell, 1200); } });

  let spotChat = null;
  // Opens a project's card and jumps to: 'chat' | 'money' | 'files' | 'card'.
  function goTo(id, where) {
    if (!expanded.has(id)) { expanded.add(id); rerenderCard(id); }
    const card = app.querySelector(`.req[data-id="${CSS.escape(id)}"]`);
    if (!card) return;
    if (where === 'chat') {
      const d = card.querySelector('[data-chat-details]');
      if (!d) return;
      if (d.open && chats[id]) { TFUI.spotlight(d); return; }
      spotChat = id; // highlighted once the messages have loaded
      d.open = true;
      d.scrollIntoView({ block: 'center' });
      return;
    }
    const target = where === 'money' ? card.querySelector('.quote-box, .final-box') : where === 'files' ? card.querySelector('.files-box') : null;
    TFUI.spotlight(target || card, { block: target ? 'center' : 'start' });
  }

  async function loadProfile() {
    const { data } = await TF.sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
    const meta = user.user_metadata || {};
    profile = { full_name: meta.full_name || meta.name || '', phone: meta.phone || '', ...(data || {}) };
  }

  async function loadAll() {
    const [r, p, v] = await Promise.all([
      TF.sb.from('project_requests').select('*').order('created_at', { ascending: false }),
      TF.sb.from('payments').select('*').order('paid_on').order('created_at'),
      TF.sb.from('reviews').select('*'),
    ]);
    if (r.error) throw r.error;
    requests = r.data || [];
    payments = p.data || [];
    reviews = v.data || [];
    unread = await TF.unreadCounts(false);
    files = await TF.loadFiles().catch(() => []);
  }

  const paymentsOf = (id) => payments.filter((p) => p.request_id === id);
  const reviewOf = (id) => reviews.find((x) => x.request_id === id);
  const docUrl = (r) => TF.pageUrl(`invoice.html?ref=${encodeURIComponent(r.ref)}`);
  const docName = (r) => {
    const t = TFInvoice.summary(TFInvoice.fromRequest(r, paymentsOf(r.id))).title;
    return t[0] + t.slice(1).toLowerCase();
  };
  const firstName = () => String(profile.full_name || '').trim().split(/\s+/)[0] || 'there';
  const closed = (r) => r.status === 'rejected' || r.status === 'cancelled';

  function stepsHtml(status) {
    if (status === 'rejected' || status === 'cancelled') return '';
    const idx = TF.STATUSES.findIndex((s) => s.key === status);
    return `<ol class="steps" aria-label="Progress: ${esc(TF.STATUS_LABEL[status])}">${TF.STATUSES.map((s, i) => `
      <li class="${i <= idx ? 'done' : ''} ${i === idx ? 'now' : ''}">${esc(s.label)}</li>`).join('')}</ol>`;
  }

  function nextHint(r) {
    switch (r.status) {
      case 'submitted': return 'Waiting for approval. Our team reviews new projects within 24 hours.';
      case 'approved': return 'Approved! Your price quotation is coming soon.';
      case 'quoted': return 'Your quotation is ready. Confirm with us on WhatsApp or at the lab to book your slot.';
      case 'finalized': return 'Finalized and booked. We will start building soon.';
      case 'in_progress': return 'Your project is being built in our lab. Add photos, files or video links below any time.';
      case 'completed': return 'Completed! Thank you — please leave a review below.';
      case 'rejected': return 'This project was not accepted. Message us to discuss another idea.';
      default: return 'This request was cancelled. You can always register a new one.';
    }
  }

  function moneyHtml(r) {
    const t = TF.totals(r, paymentsOf(r.id));
    if (t.price === null) return '';
    const pays = paymentsOf(r.id);
    return `
      <div class="${['submitted', 'approved', 'quoted'].includes(r.status) ? 'quote-box' : 'final-box'}">
        <h4>${r.status === 'quoted' ? 'Your quotation' : 'Price & payments'}</h4>
        <dl class="kv">
          <dt>Project price</dt><dd>${money(t.price)}</dd>
          <dt>Paid</dt><dd>${money(t.paid)}</dd>
          <dt>Balance</dt><dd><strong>${t.balance === 0 && t.paid > 0 ? 'Paid in full ✓' : money(t.balance)}</strong></dd>
          ${r.expected_delivery ? `<dt>Delivery by</dt><dd>${fmtDate(r.expected_delivery)}</dd>` : ''}
          ${r.components ? `<dt>What you get</dt><dd>${esc(r.components)}</dd>` : ''}
        </dl>
        ${pays.length ? `<ul class="pay-list">${pays.map((p) => `
          <li><span>${fmtDate(p.paid_on)} · ${esc(p.method)}${p.reference ? ` · ${esc(p.reference)}` : ''}</span><strong>${money(p.amount)}</strong></li>`).join('')}</ul>` : ''}
        ${t.price !== null && t.balance > 0 ? `<p class="refund-line">⚠️ ${esc(TF.REFUND_NOTE)}</p>` : ''}
        ${r.status === 'quoted' ? `<div class="req-actions"><a class="btn btn-yellow btn-sm" href="${TF.whatsappLink(`Hi Tech Fusion, I want to confirm my project ${r.ref} — ${r.project_title} at ${money(t.price)}.`)}" target="_blank" rel="noopener">Confirm on WhatsApp</a></div>` : ''}
        ${upiHtml(r, t)}
      </div>`;
  }

  // ── Pay by UPI (shown only when a UPI ID is set in supabase-config.js) ──
  const PAY = window.TF_PAYMENT || {};
  const upiLink = (r, amount) => `upi://pay?${new URLSearchParams({ pa: PAY.upiId, pn: PAY.payeeName || 'Tech Fusion', am: String(amount), cu: 'INR', tn: `${r.ref} ${r.project_title}`.slice(0, 60) })}`;
  function upiHtml(r, t) {
    if (!PAY.upiId || !t.balance || !['quoted', 'finalized', 'in_progress', 'completed'].includes(r.status)) return '';
    return `
      <details class="upi-box" data-upi="${esc(r.id)}">
        <summary>Pay ${money(t.balance)} by UPI</summary>
        <div class="upi-body">
          <div class="upi-qr" data-upi-qr="${esc(r.id)}" aria-label="UPI QR code">Loading QR…</div>
          <div class="upi-info">
            <p>Scan with GPay, PhonePe, Paytm or any UPI app${window.matchMedia('(pointer: coarse)').matches ? ', or tap the button' : ''}.</p>
            <p>UPI ID: <strong>${esc(PAY.upiId)}</strong> <button type="button" class="link-btn" data-copy-upi>Copy</button></p>
            <p>Amount: <strong>${money(t.balance)}</strong> · Note: <strong>${esc(r.ref)}</strong></p>
            <a class="btn btn-yellow btn-sm" href="${esc(upiLink(r, t.balance))}">Open UPI app</a>
            <p class="hint">After paying, send the screenshot in <strong>💬 Message us</strong>. Tech Fusion confirms it and the payment appears here.</p>
          </div>
        </div>
      </details>`;
  }

  let qrLib = null;
  const loadQrLib = () => qrLib || (qrLib = new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    sc.src = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js';
    sc.integrity = 'sha384-lQXOAyZwHXE55JFyrOMB7nY2Wv+m5ZWNtJcHrd1rceRQXAYNLak8ukN5TjBTcIwz';
    sc.crossOrigin = 'anonymous';
    sc.onload = () => resolve(window.qrcode);
    sc.onerror = () => { qrLib = null; reject(new Error('QR code could not load')); };
    document.head.appendChild(sc);
  }));

  app.addEventListener('toggle', async (e) => {
    const d = e.target.closest && e.target.closest('[data-upi]');
    if (!d || !d.open) return;
    const r = requests.find((x) => x.id === d.dataset.upi);
    const box = d.querySelector('[data-upi-qr]');
    try {
      const qrcode = await loadQrLib();
      const qr = qrcode(0, 'M');
      qr.addData(upiLink(r, TF.totals(r, paymentsOf(r.id)).balance));
      qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
    } catch (err) {
      box.textContent = 'QR not available — use the UPI ID instead.';
    }
  }, true);

  app.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy-upi]');
    if (!b) return;
    try { await navigator.clipboard.writeText(PAY.upiId); b.textContent = 'Copied ✓'; } catch (err) { b.textContent = PAY.upiId; }
  });

  function filesHtml(r) {
    const mine = files.filter((f) => f.request_id === r.id);
    if (!mine.length) return '';
    const t = TF.totals(r, paymentsOf(r.id));
    const open = t.price !== null && t.balance === 0;
    return `
      <div class="files-box">
        <h4>📦 Your project files</h4>
        ${TF.filesListHtml(mine, { canDownload: open, canRemove: false })}
        ${open ? '' : `<p class="hint">🔒 Files unlock as soon as the balance${t.balance ? ` of <strong>${money(t.balance)}</strong>` : ''} is paid.</p>`}
        <p class="msg msg-error" data-files-msg hidden></p>
      </div>`;
  }

  function reviewHtml(r) {
    if (r.status !== 'completed') return '';
    const rv = reviewOf(r.id);
    if (rv && !editingReview.has(r.id)) {
      return `
        <div class="review-box">
          <h4>Your review</h4>
          <div class="stars-read" aria-label="${rv.rating} out of 5 stars">${'★'.repeat(rv.rating)}${'☆'.repeat(5 - rv.rating)}</div>
          ${rv.feedback ? `<p>${esc(rv.feedback)}</p>` : ''}
          <p class="hint">${rv.show_on_site ? 'You allowed us to show this on our website.' : 'Private — only Tech Fusion sees it.'}</p>
          <button type="button" class="link-btn" data-edit-review="${esc(r.id)}">Edit review</button>
        </div>`;
    }
    return `
      <form class="review-box pform" data-review="${esc(r.id)}" novalidate>
        <h4>How was your experience?</h4>
        <fieldset class="stars-pick liquid-stars" aria-label="Rating">
          ${[5, 4, 3, 2, 1].map((n) => `<input type="radio" id="st-${esc(r.id)}-${n}" name="rating" value="${n}" ${rv && rv.rating === n ? 'checked' : ''}><label for="st-${esc(r.id)}-${n}" title="${n} star${n > 1 ? 's' : ''}">★</label>`).join('')}
        </fieldset>
        <label>Feedback
          <textarea name="feedback" rows="3" maxlength="1000" placeholder="What did you like? What could we do better?">${esc(rv ? rv.feedback || '' : '')}</textarea>
        </label>
        <label class="check"><input type="checkbox" name="show_on_site" ${!rv || rv.show_on_site ? 'checked' : ''}> Tech Fusion may show my review (name, college, rating) on its website</label>
        <p class="msg msg-error" data-review-msg hidden></p>
        <button type="submit" class="btn btn-yellow btn-sm">${rv ? 'Save review' : 'Submit review'}</button>
      </form>`;
  }

  function mediaSection(r) {
    const isOpen = openDetails.has(r.id);
    const m = media[r.id];
    const count = m ? ` (${m.length})` : '';
    return `
      <details class="req-media" data-details="${esc(r.id)}" ${isOpen ? 'open' : ''}>
        <summary>📎 Project photos, files &amp; video links${count}</summary>
        ${isOpen ? (m ? TF.mediaHtml(r.id, m, { canAdd: !closed(r), canRemove: (x) => x.added_by === user.id }) : '<p class="media-empty">Loading…</p>') : ''}
      </details>`;
  }

  function chatSection(r) {
    const isOpen = openChats.has(r.id);
    const n = unread[r.id] || 0;
    return `
      <details class="req-media req-chat" data-chat-details="${esc(r.id)}" ${isOpen ? 'open' : ''}>
        <summary>💬 Chat with Tech Fusion${n ? ` <span class="unread-dot">${n} new</span>` : ''}</summary>
        ${isOpen ? (chats[r.id] ? TF.chatHtml(r.id, chats[r.id], { asAdmin: false }) : '<p class="media-empty">Loading…</p>') : ''}
      </details>`;
  }

  function summaryLine(r) {
    const t = TF.totals(r, paymentsOf(r.id));
    if (t.price === null) return '';
    return `<p class="req-sum">${money(t.price)}${t.balance ? ` · paid ${money(t.paid)} · <strong class="amt-due">due ${money(t.balance)}</strong>` : (t.paid ? ' · <strong class="amt-ok">paid in full ✓</strong>' : '')}</p>`;
  }

  function requestHtml(r) {
    const wa = TF.whatsappLink(TFInvoice.whatsappText(TFInvoice.fromRequest(r, paymentsOf(r.id)), docUrl(r)));
    const open = expanded.has(r.id);
    return `
      <article class="req ${open ? '' : 'req-folded'}" data-id="${esc(r.id)}">
        <button type="button" class="req-head" data-toggle="${esc(r.id)}" aria-expanded="${open}">
          <div class="req-top">
            <div>
              <div class="req-ref">${esc(r.ref)} · ${esc(r.project_type)}</div>
              <h3>${esc(r.project_title)}${unread[r.id] ? ` <span class="unread-dot">💬 ${unread[r.id]}</span>` : ''}</h3>
            </div>
            <span class="badge badge-${esc(r.status)}">${esc(TF.STATUS_LABEL[r.status] || r.status)}</span>
          </div>
          ${stepsHtml(r.status)}
          <p class="req-hint">${esc(nextHint(r))}</p>
          ${open ? '' : summaryLine(r)}
          <span class="req-more">${open ? 'Hide details ▴' : 'Show details ▾'}</span>
        </button>
        ${open ? `
        <div class="req-meta">
          ${r.domain ? `<span>${esc(r.domain)}</span>` : ''}
          <span>Registered ${fmtDate(r.created_at)}</span>
          ${r.deadline ? `<span>Deadline ${fmtDate(r.deadline)}</span>` : ''}
          ${TF.teamOf(r).length ? `<span>👥 ${r.group_size ? `Group of ${Number(r.group_size)}` : 'Team'}: ${TF.teamOf(r).map((m) => esc(m.name)).join(', ')}</span>` : ''}
        </div>
        ${moneyHtml(r)}
        ${filesHtml(r)}
        ${r.admin_message ? `<div class="note"><strong>Message from Tech Fusion:</strong>\n${esc(r.admin_message)}</div>` : ''}
        ${reviewHtml(r)}
        <div class="req-actions">
          ${r.status !== 'cancelled' ? `<a class="btn btn-ghost btn-sm" href="${esc(docUrl(r))}">📄 ${esc(docName(r))}</a>` : ''}
          <button type="button" class="btn btn-ghost btn-sm" data-open-chat="${esc(r.id)}">💬 Message us${unread[r.id] ? ` <span class="unread-dot">${unread[r.id]}</span>` : ''}</button>
          <a class="btn btn-ghost btn-sm" href="${wa}" target="_blank" rel="noopener">WhatsApp us</a>
          ${r.status === 'submitted' ? '<button type="button" class="btn btn-ghost btn-sm" data-cancel>Cancel request</button>' : ''}
          ${r.status === 'completed' ? '<a class="btn btn-ghost btn-sm" href="https://www.google.com/maps/place/Tech_Fusion/@16.6847592,74.4734028,17z/data=!4m6!3m5!1s0x3bc0e3c2a33d3b65:0x60e9f92bb39fa436" target="_blank" rel="noopener">Google review</a>' : ''}
        </div>
        ${chatSection(r)}
        ${r.status !== 'cancelled' ? mediaSection(r) : ''}` : ''}
      </article>`;
  }

  const totalUnread = () => Object.values(unread).reduce((a, b) => a + b, 0);

  function render(flash) {
    const active = requests.filter((r) => !closed(r));
    if (!expandedSet && requests.length) {
      expandedSet = true;
      if (active[0]) expanded.add(active[0].id);
      requests.filter((r) => unread[r.id]).forEach((r) => expanded.add(r.id));
      if (requests.length === 1) expanded.add(requests[0].id);
    }
    app.innerHTML = `
      <div class="dash-head">
        <div>
          <h1>Hi ${esc(firstName())} 👋</h1>
          <p class="portal-sub">${active.length ? `You have ${active.length} project${active.length > 1 ? 's' : ''} with us.` : 'Ready to start your project?'}</p>
          ${totalUnread() ? `<p class="portal-sub" style="color:var(--yellow)">💬 You have ${totalUnread()} new message${totalUnread() > 1 ? 's' : ''} from Tech Fusion.</p>` : ''}
        </div>
        <button type="button" class="btn btn-yellow" data-new>+ Register a project</button>
      </div>
      <div data-push="prompt"></div>
      <div class="dash-grid">
        <section aria-label="My projects">
          ${requests.length ? requests.map(requestHtml).join('') : `
            <div class="portal-card empty">
              <div class="big">🛠️</div>
              <h2>No projects yet</h2>
              <p>Send us your idea — mini or mega, hardware or software. We'll approve it and send you a quotation.</p>
              <p style="margin-top:16px"><button type="button" class="btn btn-yellow" data-new>Register my first project</button></p>
            </div>`}
        </section>
        <aside>
          <div class="push-side" data-push="settings"></div>
          <div class="portal-card side-card">
            <h3>How it works</h3>
            <ul>
              <li><strong>1. Register</strong> — tell us your idea and deadline.</li>
              <li><strong>2. Approval</strong> — our team reviews and approves it.</li>
              <li><strong>3. Quotation</strong> — you get the price here and on WhatsApp.</li>
              <li><strong>4. Pay &amp; build</strong> — every payment shows up here with your balance.</li>
              <li><strong>5. Complete</strong> — working project, then tell us how we did.</li>
            </ul>
          </div>
          <div class="portal-card side-card">
            <h3>Need help choosing?</h3>
            <p style="font-size:.88rem;color:#cfcfcf;margin-bottom:12px">Not sure what to build? Tell us your branch and budget — we'll suggest ideas.</p>
            <a class="btn btn-ghost btn-sm btn-block" href="${TF.whatsappLink('Hi Tech Fusion, can you suggest a project idea for me?')}" target="_blank" rel="noopener">Ask on WhatsApp</a>
          </div>
        </aside>
      </div>`;
    TFPush.draw();
  }

  async function refresh(flash) {
    try {
      await loadAll();
      render();
      // After the student's own action, remember the new state (no popup for it); otherwise pop up what changed.
      if (flash) {
        try { localStorage.setItem(SNAP_KEY, JSON.stringify(snapshot())); } catch (err) { /* private mode */ }
        TFUI.toast(flash.replace(/<[^>]+>/g, ''));
      } else checkNews();
      updateBell();
    } catch (err) {
      app.innerHTML = `<div class="portal-card portal-notice"><h2>Could not load your projects</h2><p>${esc(err.message || err)}</p><p><button type="button" class="btn btn-yellow" data-reload-page>Try again</button></p></div>`;
      app.querySelector('[data-reload-page]').addEventListener('click', () => window.location.reload());
    }
  }

  function rerenderCard(id) {
    const card = app.querySelector(`.req[data-id="${CSS.escape(id)}"]`);
    const r = requests.find((x) => x.id === id);
    if (card && r) card.outerHTML = requestHtml(r);
    updateBell();
  }

  async function loadMediaFor(id, note) {
    try {
      media[id] = await TF.loadMedia(id);
    } catch (err) {
      media[id] = [];
    }
    rerenderCard(id);
    if (note) {
      const m = app.querySelector(`[data-media="${CSS.escape(id)}"] [data-media-msg]`);
      if (m) { m.hidden = false; m.className = 'msg msg-ok'; m.textContent = note; }
    }
  }

  // Photos & videos: load when the section is opened.
  app.addEventListener('toggle', (e) => {
    const d = e.target.closest && e.target.closest('[data-details]');
    if (!d) return;
    const id = d.dataset.details;
    if (d.open) {
      if (openDetails.has(id)) return;
      openDetails.add(id);
      rerenderCard(id);
      if (!media[id]) loadMediaFor(id);
    } else {
      openDetails.delete(id);
    }
  }, true);

  // ── Chat ──
  async function openChat(id) {
    try {
      chats[id] = await TF.loadChat(id);
    } catch (err) {
      chats[id] = [];
    }
    if (unread[id]) { await TF.markChatRead(id, false); unread[id] = 0; }
    rerenderCard(id);
    const box = app.querySelector(`[data-chat="${CSS.escape(id)}"]`);
    if (box) {
      const log = box.querySelector('.chat-log');
      log.scrollTop = log.scrollHeight;
    }
    if (spotChat === id) { spotChat = null; TFUI.spotlight(app.querySelector(`[data-chat-details="${CSS.escape(id)}"]`)); }
    const head = app.querySelector('.dash-head');
    if (head && !totalUnread()) head.querySelectorAll('.portal-sub[style]').forEach((el) => el.remove());
  }

  app.addEventListener('toggle', (e) => {
    const d = e.target.closest && e.target.closest('[data-chat-details]');
    if (!d) return;
    const id = d.dataset.chatDetails;
    if (d.open) {
      if (openChats.has(id)) return;
      openChats.add(id);
      rerenderCard(id);
      openChat(id).then(() => {
        const ta = app.querySelector(`[data-chat="${CSS.escape(id)}"] textarea`);
        if (ta && window.matchMedia('(pointer: fine)').matches) ta.focus();
      });
    } else {
      openChats.delete(id);
    }
  }, true);

  app.addEventListener('click', async (e) => {
    const dl = e.target.closest('[data-file-download]');
    if (!dl) return;
    const f = files.find((x) => x.id === dl.dataset.fileDownload);
    if (!f) return;
    dl.disabled = true;
    try {
      await TF.downloadFile(f);
    } catch (err) {
      const m = dl.closest('.files-box').querySelector('[data-files-msg]');
      m.hidden = false; m.textContent = err.message || String(err);
    }
    dl.disabled = false;
  });

  // Open / fold a project card.
  app.addEventListener('click', (e) => {
    const t = e.target.closest('[data-toggle]');
    if (!t) return;
    const id = t.dataset.toggle;
    if (expanded.has(id)) { expanded.delete(id); openChats.delete(id); openDetails.delete(id); } else expanded.add(id);
    rerenderCard(id);
  });

  app.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open-chat]');
    if (!b) return;
    const d = app.querySelector(`[data-chat-details="${CSS.escape(b.dataset.openChat)}"]`);
    if (!d) return;
    d.open = true;
    d.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  TF.wireChat(app, {
    asAdmin: false,
    onSent: async (id, row) => {
      const list = chats[id] || (chats[id] = []);
      // Email Tech Fusion only for the first message they have not read yet (no flood of emails).
      const waiting = list.some((m) => !m.from_admin && !m.read_at);
      if (!list.some((m) => m.id === row.id)) list.push(row);
      TF.updateChatLog(app, id, list, false);
      if (!waiting) {
        const r = requests.find((x) => x.id === id);
        TF.sendMail({
          subject: `💬 New message — ${r.ref} ${r.project_title}`,
          toEmail: user.email,
          toName: r.student_name,
          fields: { 'Request ID': r.ref, From: `${r.student_name} (${user.email})`, Message: row.body, 'Reply in admin panel': TF.pageUrl(`admin.html?id=${r.id}`) },
        });
      }
    },
  });

  // New messages from Tech Fusion, live.
  function gotMessage(m) {
    if (!m || !requests.some((r) => r.id === m.request_id)) return;
    const id = m.request_id;
    if (chats[id] && !chats[id].some((x) => x.id === m.id)) chats[id].push(m);
    if (!m.from_admin) { if (openChats.has(id)) TF.updateChatLog(app, id, chats[id], false); return; }
    if (openChats.has(id) && document.visibilityState === 'visible') {
      TF.updateChatLog(app, id, chats[id], false);
      TF.markChatRead(id, false);
    } else {
      unread[id] = (unread[id] || 0) + 1;
      if (!openChats.has(id)) rerenderCard(id);
      const r = requests.find((x) => x.id === id);
      TFUI.notify({ icon: '💬', title: `Tech Fusion: ${String(m.body).slice(0, 80)}`, body: r.project_title, tag: `chat-${id}`, onClick: () => goTo(id, 'chat') });
    }
  }
  async function pollChats() {
    const old = unread;
    unread = await TF.unreadCounts(false);
    for (const id of openChats) {
      const before = (chats[id] || []).length;
      chats[id] = await TF.loadChat(id).catch(() => chats[id] || []);
      if (chats[id].length !== before) { TF.updateChatLog(app, id, chats[id], false); TF.markChatRead(id, false); unread[id] = 0; }
    }
    requests.forEach((r) => { if (!openChats.has(r.id) && (old[r.id] || 0) !== (unread[r.id] || 0)) rerenderCard(r.id); });
    updateBell();
    await pollProjects();
  }

  // Every 20 s while the page is open: redraw only the cards that changed, and pop up what changed.
  async function pollProjects() {
    const before = JSON.stringify([requests, payments, files]);
    const keep = { requests, payments, reviews, files, unread };
    try {
      await loadAll();
    } catch (err) {
      ({ requests, payments, reviews, files, unread } = keep);
      return;
    }
    if (JSON.stringify([requests, payments, files]) === before) return;
    const busy = (id) => {
      const card = app.querySelector(`.req[data-id="${CSS.escape(id)}"]`);
      return card && [...card.querySelectorAll('textarea')].some((t) => t.value);
    };
    requests.forEach((r) => {
      const old = keep.requests.find((x) => x.id === r.id);
      const changed = !old || JSON.stringify(old) !== JSON.stringify(r)
        || JSON.stringify(keep.payments.filter((p) => p.request_id === r.id)) !== JSON.stringify(paymentsOf(r.id))
        || keep.files.filter((f) => f.request_id === r.id).length !== files.filter((f) => f.request_id === r.id).length;
      if (changed && !busy(r.id)) rerenderCard(r.id);
    });
    checkNews();
  }
  TF.watchChat(gotMessage, pollChats);

  TF.wireMedia(app, { getMedia: (id) => media[id] || [], onChange: (id, note) => loadMediaFor(id, note) });

  // ── Register modal ──
  const modal = document.getElementById('new-modal');
  const form = document.getElementById('new-form');
  const newMsg = document.getElementById('new-msg');
  const count = form.querySelector('[data-count]');
  const submitLabel = 'Register & get booking confirmation';
  form.description.addEventListener('input', () => { count.textContent = form.description.value.length; });
  form.deadline.min = new Date().toISOString().slice(0, 10);
  const photoCount = form.querySelector('[data-photo-count]');
  const showPhotoCount = () => {
    const n = form.photos.files.length;
    photoCount.textContent = n ? `${n} photo${n > 1 ? 's' : ''} chosen` : 'No photos chosen';
  };
  form.photos.addEventListener('change', showPhotoCount);
  const docCount = form.querySelector('[data-doc-count]');
  const showDocCount = () => {
    const list = [...form.docs.files];
    docCount.textContent = list.length ? list.map((f) => `${f.name} (${TF.fileSize(f.size)})`).join(', ') : 'No files chosen';
  };
  form.docs.addEventListener('change', showDocCount);

  // Group: the student picks the group size (2–5, including themselves), then gives the name and
  // WhatsApp number of every other member. All rows are required; the database checks the same rules.
  const memberBox = form.querySelector('[data-members]');
  const groupBtns = [...form.querySelectorAll('[data-group]')];
  const groupHint = form.querySelector('[data-group-hint]');
  let groupSize = 0;
  function memberRow(i) {
    const row = document.createElement('div');
    row.className = 'member-row';
    row.innerHTML = `
      <label>Member ${i + 2} name *
        <input type="text" data-m="name" maxlength="80" autocomplete="off" required>
      </label>
      <label>Member ${i + 2} WhatsApp *
        <input type="tel" data-m="phone" inputmode="tel" maxlength="15" placeholder="10-digit mobile" autocomplete="off" required>
      </label>`;
    return row;
  }
  function setGroup(n, focus = false) {
    // Keep whatever was already typed when the number changes.
    const typed = [...memberBox.children].map((r) => [r.querySelector('[data-m="name"]').value, r.querySelector('[data-m="phone"]').value]);
    groupSize = n;
    groupBtns.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.group) === n)));
    memberBox.innerHTML = '';
    for (let i = 0; i < Math.max(0, n - 1); i += 1) {
      const row = memberRow(i);
      if (typed[i]) { row.querySelector('[data-m="name"]').value = typed[i][0]; row.querySelector('[data-m="phone"]').value = typed[i][1]; }
      memberBox.appendChild(row);
    }
    groupHint.textContent = n
      ? `You are member 1. Add the other ${n - 1} member${n > 2 ? 's' : ''} below — all are required.`
      : 'Choose the number first. Then add the name and WhatsApp number of every other member.';
    if (focus) { const empty = [...memberBox.querySelectorAll('input')].find((x) => !x.value); if (empty) empty.focus(); }
  }
  groupBtns.forEach((b) => b.addEventListener('click', () => setGroup(Number(b.dataset.group), true)));
  const last10 = (p) => String(p || '').replace(/\D/g, '').slice(-10);
  function readMembers(ownPhone) {
    if (!groupSize) return { error: 'Please choose how many members are in your group (including you).', field: groupBtns[0] };
    const list = [];
    const seen = new Set();
    for (const [i, row] of [...memberBox.children].entries()) {
      const name = row.querySelector('[data-m="name"]');
      const phone = row.querySelector('[data-m="phone"]');
      const nm = name.value.trim();
      const ph = phone.value.replace(/[^\d+]/g, '');
      if (nm.length < 2) return { error: `Please enter member ${i + 2}'s name.`, field: name };
      if (ph.replace(/\D/g, '').length < 10) return { error: `Please enter a 10-digit WhatsApp number for ${nm}.`, field: phone };
      if (last10(ph) === last10(ownPhone)) return { error: `${nm} can't use your own WhatsApp number — please enter their number.`, field: phone };
      if (seen.has(last10(ph))) return { error: `Each member needs a different WhatsApp number (${nm}'s is repeated).`, field: phone };
      seen.add(last10(ph));
      list.push({ name: nm, phone: ph });
    }
    return { list };
  }

  function openNew() {
    newMsg.hidden = true;
    ['student_name', 'phone', 'college', 'branch'].forEach((k) => {
      const key = k === 'student_name' ? 'full_name' : k;
      if (!form[k].value) form[k].value = profile[key] || '';
    });
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    form.project_title.focus();
  }
  function closeNew() { modal.hidden = true; document.body.style.overflow = ''; }

  // ── "Registered!" dialog: confirmation by email (automatic) and WhatsApp (one tap) ──
  const done = document.getElementById('done-modal');
  const closeDone = () => { done.hidden = true; document.body.style.overflow = ''; };
  function showDone(r, mail, mediaNote) {
    const b = TFInvoice.fromRequest(r, []);
    document.getElementById('done-ref').textContent = r.ref;
    document.getElementById('done-title').textContent = r.project_title;
    document.getElementById('done-doc').href = docUrl(r);
    document.getElementById('done-wa').href = TF.whatsappLink(TFInvoice.whatsappText(b, docUrl(r)));
    const st = document.getElementById('done-mail');
    st.className = `msg ${mail === 'failed' ? 'msg-error' : 'msg-ok'}`;
    st.textContent = mail === 'sent'
      ? `✉ Booking confirmation emailed to ${r.email}.`
      : mail === 'backup'
        ? '✓ Tech Fusion received your booking. Your confirmation email may be delayed — send it on WhatsApp too.'
        : 'We could not send the email right now. Please send your booking on WhatsApp so we receive it.';
    const md = document.getElementById('done-media');
    md.textContent = mediaNote || '';
    md.hidden = !mediaNote;
    done.hidden = false;
    document.body.style.overflow = 'hidden';
    document.getElementById('done-wa').focus();
  }
  done.addEventListener('click', (e) => {
    if (e.target === done || e.target.closest('[data-close-done]')) closeDone();
  });

  app.addEventListener('click', async (e) => {
    if (e.target.closest('[data-new]')) { openNew(); return; }
    const edit = e.target.closest('[data-edit-review]');
    if (edit) { editingReview.add(edit.dataset.editReview); rerenderCard(edit.dataset.editReview); return; }
    const cancel = e.target.closest('[data-cancel]');
    if (cancel) {
      const id = cancel.closest('[data-id]').dataset.id;
      if (!await TFUI.confirm(cancel, { yes: 'Yes, cancel it', no: 'Keep it', danger: true })) return;
      cancel.disabled = true;
      const { error } = await TF.sb.from('project_requests').update({ status: 'cancelled' }).eq('id', id);
      if (error) { TFUI.toast(`Could not cancel: ${error.message}`, { tone: 'error' }); cancel.disabled = false; return; }
      refresh('Request cancelled.');
    }
  });

  // Review
  app.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-review]');
    if (!f) return;
    e.preventDefault();
    const id = f.dataset.review;
    const rating = f.querySelector('[name="rating"]:checked');
    const msg = f.querySelector('[data-review-msg]');
    if (!rating) { msg.hidden = false; msg.textContent = 'Please choose 1 to 5 stars.'; return; }
    const row = { request_id: id, rating: Number(rating.value), feedback: f.feedback.value.trim() || null, show_on_site: f.show_on_site.checked };
    const btn = f.querySelector('[type="submit"]');
    btn.disabled = true;
    const existing = reviewOf(id);
    const { error } = existing
      ? await TF.sb.from('reviews').update({ rating: row.rating, feedback: row.feedback, show_on_site: row.show_on_site }).eq('request_id', id)
      : await TF.sb.from('reviews').insert(row);
    btn.disabled = false;
    if (error) { msg.hidden = false; msg.textContent = `Could not save your review: ${error.message}`; return; }
    editingReview.delete(id);
    if (!existing) {
      const r = requests.find((x) => x.id === id);
      TF.sendMail({
        subject: `Review ${row.rating}★ — ${r.ref} ${r.project_title}`,
        toEmail: user.email,
        toName: r.student_name,
        fields: { 'Request ID': r.ref, Rating: `${row.rating} / 5`, Feedback: row.feedback || '-', 'Show on website': row.show_on_site ? 'Yes' : 'No' },
      });
    }
    refresh('Thank you for your review! 🙏');
  });

  modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) closeNew(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!modal.hidden) closeNew();
    if (!done.hidden) closeDone();
  });

  function fail(field, text) {
    newMsg.textContent = text;
    newMsg.hidden = false;
    if (field) field.focus();
    return false;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = (k) => form[k].value.trim();
    const type = form.querySelector('[name="project_type"]:checked');
    if (v('project_title').length < 3) return fail(form.project_title, 'Please enter a project title.');
    if (!type) return fail(form.querySelector('[name="project_type"]'), 'Please choose Mini or Mega project.');
    if (v('description').length < 20) return fail(form.description, 'Please describe the project in at least 20 characters.');
    if (v('student_name').length < 2) return fail(form.student_name, 'Please enter your full name.');
    const phone = v('phone').replace(/[^\d+]/g, '');
    if (phone.replace(/\D/g, '').length < 10) return fail(form.phone, 'Please enter a 10-digit mobile number.');
    if (!v('college')) return fail(form.college, 'Please enter your college name.');
    // Optional photos and video link.
    const videoUrl = v('video_url');
    if (videoUrl && !TF.validVideoUrl(videoUrl)) return fail(form.video_url, 'Please paste a full video link starting with https:// (YouTube, Google Drive, …), or leave it empty.');
    const photos = [...form.photos.files];
    if (photos.length > 10) return fail(form.photos, 'Please choose up to 10 photos.');
    if (photos.some((f) => !/^image\//.test(f.type))) return fail(form.photos, 'Photos must be JPG, PNG or WebP images.');
    const docs = [...form.docs.files];
    if (docs.length > TF.DOC_LIMIT) return fail(form.docs, `Please choose up to ${TF.DOC_LIMIT} PPT / PDF files.`);
    const team = readMembers(phone);
    if (team.error) return fail(team.field, team.error);
    if (!form.refund_ack.checked) return fail(form.refund_ack, 'Please read the payment note and tick “I have read this and agree”.');

    const btn = form.querySelector('[type="submit"]');
    if (btn.disabled) return false; // already being sent
    btn.disabled = true; btn.textContent = 'Registering…';
    for (const f of docs) {
      const problem = await TF.docProblem(f);
      if (problem) { btn.disabled = false; btn.textContent = submitLabel; return fail(form.docs, problem); }
    }

    const row = {
      student_name: v('student_name'),
      email: user.email,
      phone,
      college: v('college'),
      branch: v('branch') || null,
      project_title: v('project_title'),
      project_type: type.value,
      domain: v('domain') || null,
      description: v('description'),
      deadline: v('deadline') || null,
      budget: v('budget') || null,
    };
    row.group_size = groupSize;
    row.team_members = team.list;
    row.refund_ack_at = new Date().toISOString(); // the database replaces this with its own time

    let { data, error } = await TF.sb.from('project_requests').insert(row).select().single();
    if (error && /group_size|refund_ack_at|team_members/.test(error.message || '')) {
      // The database doesn't have the group columns yet (SQL not run): keep the details in the description instead.
      const extra = `\n\nGroup of ${groupSize}: ${row.student_name} (${row.phone}), ${team.list.map((m) => `${m.name} (${m.phone})`).join(', ')}`
        + `\nAccepted: ${TF.REFUND_NOTE}`;
      delete row.group_size; delete row.refund_ack_at;
      if (/team_members/.test(error.message || '')) delete row.team_members;
      row.description = (row.description + extra).slice(0, 2000);
      ({ data, error } = await TF.sb.from('project_requests').insert(row).select().single());
      if (error && row.team_members && /team_members/.test(error.message || '')) {
        delete row.team_members;
        ({ data, error } = await TF.sb.from('project_requests').insert(row).select().single());
      }
    }
    if (error) {
      const loggedOut = /jwt|"exp" claim/i.test(error.message || '') || !(await TF.getUser());
      btn.disabled = false; btn.textContent = submitLabel;
      if (!loggedOut) return fail(null, `Could not register your project: ${error.message}`);
      // The login could not be renewed: log in again in another tab, so nothing typed here is lost.
      fail(null, 'Your login has expired. Everything you typed is still here: ');
      const a = document.createElement('a');
      a.href = 'login.html'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'log in again in a new tab';
      newMsg.append(a, ', then come back to this page and press Register again.');
      newMsg.scrollIntoView({ block: 'center' });
      return false;
    }

    // Remember the student's details for next time (best effort).
    TF.sb.from('profiles').update({
      full_name: row.student_name, phone: row.phone, college: row.college, branch: row.branch,
    }).eq('id', user.id).then(() => {});
    profile = { ...profile, full_name: row.student_name, phone: row.phone, college: row.college, branch: row.branch };

    // Save the optional photos, PPT / PDF files and video link (the project is already registered if one of these fails).
    let photosAdded = 0;
    let videoAdded = false;
    const failed = [];
    if (videoUrl) {
      btn.textContent = 'Adding video link…';
      try { await TF.addVideo(data.id, videoUrl, v('video_caption')); videoAdded = true; } catch (err) { failed.push('the video link'); }
    }
    for (let i = 0; i < photos.length; i += 1) {
      btn.textContent = `Uploading photo ${i + 1} of ${photos.length}…`;
      try { await TF.addPhoto(data.id, photos[i], ''); photosAdded += 1; } catch (err) { failed.push(photos[i].name); }
    }
    const docsAdded = [];
    for (let i = 0; i < docs.length; i += 1) {
      btn.textContent = `Uploading file ${i + 1} of ${docs.length}…`;
      try { await TF.addDocument(data.id, docs[i]); docsAdded.push(docs[i].name); } catch (err) { failed.push(docs[i].name); }
    }
    const added = [
      photosAdded ? `${photosAdded} photo${photosAdded > 1 ? 's' : ''}` : '',
      docsAdded.length ? `${docsAdded.length} PPT / PDF file${docsAdded.length > 1 ? 's' : ''}` : '',
      videoAdded ? 'a video link' : '',
    ].filter(Boolean);
    const mediaNote = [
      added.length ? `📎 ${added.length > 1 ? `${added.slice(0, -1).join(', ')} and ${added[added.length - 1]}` : added[0]} added to your project.` : '',
      failed.length ? `Could not add ${failed.join(', ')} — you can add ${failed.length > 1 ? 'them' : 'it'} again in My Projects → Project photos, files & video links.` : '',
    ].filter(Boolean).join(' ');

    // Keep a copy of the booking confirmation.
    try { TFInvoice.download(TFInvoice.fromRequest(data, [])); } catch (err) { /* the link still works */ }

    // Email: Tech Fusion gets the booking, the student gets the confirmation (auto-reply).
    btn.textContent = 'Sending confirmation…';
    const link = docUrl(data);
    const mail = await TF.sendMail({
      subject: `New project ${data.ref} — ${data.project_title} (waiting for approval)`,
      toEmail: user.email,
      toName: row.student_name,
      reply: `Hi ${row.student_name},\n\nThank you for registering your project "${data.project_title}" with Tech Fusion.\n\nBooking ID: ${data.ref}\nStatus: Waiting for approval\n\nYour booking confirmation: ${link}\n(Log in with this email to open it.)\n\nOur team will review and approve your project, usually within 24 hours. You will then get your price quotation in My Projects.\n\nPlease note: ${TF.REFUND_NOTE}\n\n— Team Tech Fusion, Ichalkaranji\nWhatsApp: +91 96896 33915`,
      fields: {
        'Request ID': data.ref,
        Phone: row.phone,
        College: row.college,
        Branch: row.branch || '-',
        'Group size': `${groupSize} (including ${row.student_name})`,
        'Other members': team.list.map((m) => `${m.name} (${m.phone})`).join(', '),
        'Payment note': 'Accepted at registration: ' + TF.REFUND_NOTE,
        Project: row.project_title,
        Type: row.project_type,
        Domain: row.domain || '-',
        Budget: row.budget || '-',
        Deadline: row.deadline || '-',
        Description: row.description,
        'Photos / video links': `${photosAdded} photo(s)${videoAdded ? ` + video: ${videoUrl}` : ''}`,
        'PPT / PDF files': docsAdded.length ? `${docsAdded.join(', ')} (download in the admin panel)` : '-',
        'Booking document': link,
        'Approve in admin panel': TF.pageUrl(`admin.html?id=${data.id}`),
      },
    });
    btn.disabled = false; btn.textContent = submitLabel;

    form.reset();
    memberBox.innerHTML = '';
    setGroup(0);
    count.textContent = '0';
    showPhotoCount();
    showDocCount();
    closeNew();
    expanded.add(data.id);
    await refresh(`Project registered! Booking ID <strong>${esc(data.ref)}</strong> — waiting for approval.`);
    showDone(data, mail, mediaNote);
  });

  await loadProfile();
  await refresh();
  const asked = new URLSearchParams(window.location.search);
  if (asked.get('new') === '1') openNew();
  // Opened from a phone notification: go straight to that project's price, chat or files.
  if (requests.some((r) => r.id === asked.get('project'))) {
    goTo(asked.get('project'), asked.get('to'));
    window.history.replaceState(null, '', window.location.pathname);
  }

  // Pick up changes made by Tech Fusion when the student comes back to the tab
  // (not while they are typing a review or working with photos).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && modal.hidden && done.hidden && !editingReview.size
        && !openDetails.size && !openChats.size && ![...app.querySelectorAll('[data-review] textarea')].some((t) => t.value)) refresh();
  });
})();
