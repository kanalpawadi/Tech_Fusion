// dashboard.html: a student's own project requests, their status, quote and finalized details.
(async function () {
  const app = document.getElementById('app');
  if (!TF.ready) { TF.notConfigured(app); return; }

  const user = await TF.requireUser();
  TF.wireHeader(user);
  TF.isAdmin().then((yes) => { document.getElementById('admin-link').hidden = !yes; });

  const { esc, fmtDate, money } = TF;
  let profile = {};
  let requests = [];

  async function loadProfile() {
    const { data } = await TF.sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
    const meta = user.user_metadata || {};
    profile = { full_name: meta.full_name || meta.name || '', phone: meta.phone || '', ...(data || {}) };
  }

  async function loadRequests() {
    const { data, error } = await TF.sb.from('project_requests').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    requests = data || [];
  }

  const firstName = () => String(profile.full_name || '').trim().split(/\s+/)[0] || 'there';

  function stepsHtml(status) {
    if (status === 'cancelled') return '';
    const idx = TF.STATUSES.findIndex((s) => s.key === status);
    return `<ol class="steps" aria-label="Progress: ${esc(TF.STATUS_LABEL[status])}">${TF.STATUSES.map((s, i) => `
      <li class="${i <= idx ? 'done' : ''} ${i === idx ? 'now' : ''}">${esc(s.label)}</li>`).join('')}</ol>`;
  }

  function nextHint(r) {
    switch (r.status) {
      case 'submitted': return 'We got your request. Our team will review it and send you a quote, usually within 24 hours.';
      case 'under_review': return 'Our engineers are checking what your project needs. A quote is coming soon.';
      case 'quoted': return 'Your quote is ready. Message us on WhatsApp to confirm and lock your slot.';
      case 'finalized': return 'Your project is finalized and booked. We will start building it now.';
      case 'in_progress': return 'Your project is being built in our lab.';
      case 'delivered': return 'Delivered! We hope your presentation goes great. A Google review would really help us.';
      default: return 'This request was cancelled. You can always send a new one.';
    }
  }

  function requestHtml(r) {
    const finalized = ['finalized', 'in_progress', 'delivered'].includes(r.status);
    const wa = TF.whatsappLink(`Hi Tech Fusion, about my project ${r.ref} — ${r.project_title}.`);
    const quote = r.status === 'quoted' && r.quoted_price !== null ? `
      <div class="quote-box">
        <h4>Your quote: ${money(r.quoted_price)}</h4>
        ${r.admin_message ? `<div class="note">${esc(r.admin_message)}</div>` : ''}
        <div class="req-actions"><a class="btn btn-yellow btn-sm" href="${TF.whatsappLink(`Hi Tech Fusion, I want to confirm my project ${r.ref} — ${r.project_title} at ${money(r.quoted_price)}.`)}" target="_blank" rel="noopener">Confirm on WhatsApp</a></div>
      </div>` : '';
    const final = finalized ? `
      <div class="final-box">
        <h4>🎉 Project finalized${r.finalized_at ? ` on ${fmtDate(r.finalized_at)}` : ''}</h4>
        <dl class="kv">
          <dt>Final price</dt><dd>${money(r.final_price)}</dd>
          ${r.advance_amount !== null ? `<dt>Advance</dt><dd>${money(r.advance_amount)}</dd>` : ''}
          ${r.final_price !== null && r.advance_amount !== null ? `<dt>Balance</dt><dd>${money(Math.max(0, r.final_price - r.advance_amount))}</dd>` : ''}
          <dt>Expected delivery</dt><dd>${fmtDate(r.expected_delivery)}</dd>
          ${r.components ? `<dt>What you get</dt><dd>${esc(r.components)}</dd>` : ''}
        </dl>
        ${r.admin_message ? `<div class="note">${esc(r.admin_message)}</div>` : ''}
      </div>` : (r.status !== 'quoted' && r.admin_message ? `<div class="note">${esc(r.admin_message)}</div>` : '');

    return `
      <article class="req" data-id="${esc(r.id)}">
        <div class="req-top">
          <div>
            <div class="req-ref">${esc(r.ref)}</div>
            <h3>${esc(r.project_title)}</h3>
          </div>
          <span class="badge badge-${esc(r.status)}">${esc(TF.STATUS_LABEL[r.status] || r.status)}</span>
        </div>
        <div class="req-meta">
          <span>${esc(r.project_type)}</span>
          ${r.domain ? `<span>${esc(r.domain)}</span>` : ''}
          <span>Requested ${fmtDate(r.created_at)}</span>
          ${r.deadline ? `<span>Deadline ${fmtDate(r.deadline)}</span>` : ''}
        </div>
        ${stepsHtml(r.status)}
        <p class="req-meta" style="color:#cfcfcf">${esc(nextHint(r))}</p>
        ${quote}${final}
        <div class="req-actions">
          <a class="btn btn-ghost btn-sm" href="${wa}" target="_blank" rel="noopener">WhatsApp us about this</a>
          ${['submitted', 'under_review'].includes(r.status) ? '<button type="button" class="btn btn-ghost btn-sm" data-cancel>Cancel request</button>' : ''}
          ${r.status === 'delivered' ? '<a class="btn btn-yellow btn-sm" href="https://www.google.com/maps/place/Tech_Fusion/@16.6847592,74.4734028,17z/data=!4m6!3m5!1s0x3bc0e3c2a33d3b65:0x60e9f92bb39fa436" target="_blank" rel="noopener">Leave a Google review</a>' : ''}
        </div>
      </article>`;
  }

  function render(flash) {
    const active = requests.filter((r) => r.status !== 'cancelled');
    app.innerHTML = `
      <div class="dash-head">
        <div>
          <h1>Hi ${esc(firstName())} 👋</h1>
          <p class="portal-sub">${active.length ? `You have ${active.length} project${active.length > 1 ? 's' : ''} with us.` : 'Ready to start your project?'}</p>
        </div>
        <button type="button" class="btn btn-yellow" data-new>+ Request a project</button>
      </div>
      ${flash ? `<div class="msg msg-ok" role="status">${flash}</div>` : ''}
      <div class="dash-grid">
        <section aria-label="My project requests">
          ${requests.length ? requests.map(requestHtml).join('') : `
            <div class="portal-card empty">
              <div class="big">🛠️</div>
              <h2>No projects yet</h2>
              <p>Send us your idea — mini or mega, hardware or software. We'll reply with a quote.</p>
              <p style="margin-top:16px"><button type="button" class="btn btn-yellow" data-new>Request my first project</button></p>
            </div>`}
        </section>
        <aside>
          <div class="portal-card side-card">
            <h3>How it works</h3>
            <ul>
              <li><strong>1. Request</strong> — tell us your idea and deadline.</li>
              <li><strong>2. Quote</strong> — we review it and send a price.</li>
              <li><strong>3. Finalize</strong> — confirm and pay the advance.</li>
              <li><strong>4. Build</strong> — we build and test it in our lab.</li>
              <li><strong>5. Deliver</strong> — working project + report, PPT and viva help.</li>
            </ul>
          </div>
          <div class="portal-card side-card">
            <h3>Need help choosing?</h3>
            <p style="font-size:.88rem;color:#cfcfcf;margin-bottom:12px">Not sure what to build? Tell us your branch and budget — we'll suggest ideas.</p>
            <a class="btn btn-ghost btn-sm btn-block" href="${TF.whatsappLink('Hi Tech Fusion, can you suggest a project idea for me?')}" target="_blank" rel="noopener">Ask on WhatsApp</a>
          </div>
        </aside>
      </div>`;
  }

  async function refresh(flash) {
    try {
      await loadRequests();
      render(flash);
    } catch (err) {
      app.innerHTML = `<div class="portal-card portal-notice"><h2>Could not load your projects</h2><p>${esc(err.message || err)}</p><p><button type="button" class="btn btn-yellow" onclick="location.reload()">Try again</button></p></div>`;
    }
  }

  // ── New request modal ──
  const modal = document.getElementById('new-modal');
  const form = document.getElementById('new-form');
  const newMsg = document.getElementById('new-msg');
  const count = form.querySelector('[data-count]');
  form.description.addEventListener('input', () => { count.textContent = form.description.value.length; });
  form.deadline.min = new Date().toISOString().slice(0, 10);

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

  app.addEventListener('click', async (e) => {
    if (e.target.closest('[data-new]')) { openNew(); return; }
    const cancel = e.target.closest('[data-cancel]');
    if (cancel) {
      const id = cancel.closest('[data-id]').dataset.id;
      if (!window.confirm('Cancel this project request?')) return;
      cancel.disabled = true;
      const { error } = await TF.sb.from('project_requests').update({ status: 'cancelled' }).eq('id', id);
      if (error) { window.alert(`Could not cancel: ${error.message}`); cancel.disabled = false; return; }
      refresh('Request cancelled.');
    }
  });
  modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) closeNew(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeNew(); });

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

    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true; btn.textContent = 'Sending…';
    const { data, error } = await TF.sb.from('project_requests').insert(row).select().single();
    btn.disabled = false; btn.textContent = 'Send request';
    if (error) return fail(null, `Could not send your request: ${error.message}`);

    // Remember the student's details for next time (best effort).
    TF.sb.from('profiles').update({
      full_name: row.student_name, phone: row.phone, college: row.college, branch: row.branch,
    }).eq('id', user.id).then(() => {});
    profile = { ...profile, full_name: row.student_name, phone: row.phone, college: row.college, branch: row.branch };

    // Email Tech Fusion, and a confirmation to the student.
    TF.sendMail({
      subject: `New project request ${data.ref} — ${data.project_title}`,
      toEmail: user.email,
      toName: row.student_name,
      reply: `Hi ${row.student_name},\n\nThanks for your project request "${data.project_title}" (${data.ref}). Our team will review it and send you a quote, usually within 24 hours.\n\nTrack it any time: ${TF.pageUrl('dashboard.html')}\n\n— Team Tech Fusion, Ichalkaranji\nWhatsApp: +91 96896 33915`,
      fields: {
        'Request ID': data.ref,
        Phone: row.phone,
        College: row.college,
        Branch: row.branch || '-',
        Project: row.project_title,
        Type: row.project_type,
        Domain: row.domain || '-',
        Budget: row.budget || '-',
        Deadline: row.deadline || '-',
        Description: row.description,
        'Admin panel': TF.pageUrl('admin.html'),
      },
    });

    form.reset();
    count.textContent = '0';
    closeNew();
    refresh(`Request <strong>${esc(data.ref)}</strong> sent! We'll review it and send your quote soon.`);
  });

  await loadProfile();
  await refresh();
  if (new URLSearchParams(window.location.search).get('new') === '1') openNew();

  // Pick up changes made by the admin when the student comes back to the tab.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && modal.hidden) refresh();
  });
})();
