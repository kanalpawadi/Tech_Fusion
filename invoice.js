// Tech Fusion booking document: Booking Confirmation → Quotation → Payment Receipt, with logo and seal.
// Shared by invoice.html (view / print / download), dashboard.js and admin.js (links, downloads, WhatsApp text).
// A "booking" is a plain object; build one from a database request with TFInvoice.fromRequest(request, payments).
(function () {
  const BUSINESS = {
    name: 'Tech Fusion',
    phone: '+91 96896 33915',
    whatsapp: '919689633915',
    address: 'Sangli Road, near Badbade Hospital, Rajwada, Ichalkaranji, Maharashtra 416115',
    instagram: '@tech_fusion_pvt',
    email: 'techfusionteamwork@gmail.com',
  };

  const STATUS_LABEL = {
    submitted: 'Waiting for approval',
    approved: 'Approved',
    quoted: 'Quotation sent',
    finalized: 'Finalized',
    in_progress: 'In progress',
    completed: 'Completed',
    rejected: 'Not accepted',
    cancelled: 'Cancelled',
  };

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Unicode-safe base64url, so bookings survive in the URL hash.
  function encode(data) {
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    let bin = '';
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decode(str) {
    const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  }

  const fmtDate = (iso) => {
    if (!iso) return '—';
    const s = String(iso);
    return new Date(s.length === 10 ? `${s}T00:00:00` : s)
      .toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  const rupees = (v) => `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

  function formatPhone(p) {
    const d = String(p || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : String(p || '');
  }

  // Database request (+ its payments) → booking object for the document.
  function fromRequest(r, payments = []) {
    return {
      id: r.ref,
      createdAt: r.created_at,
      clientType: 'Student',
      fullName: r.student_name,
      organisation: r.college,
      department: r.branch || '',
      email: r.email,
      phone: formatPhone(r.phone),
      city: '',
      projectName: r.project_title,
      projectType: r.project_type,
      description: r.description,
      status: r.status,
      quotedPrice: num(r.quoted_price),
      finalPrice: num(r.final_price),
      components: r.components || '',
      expectedDelivery: r.expected_delivery || '',
      payments: [...(payments || [])].sort((a, b) => String(a.paid_on + a.created_at).localeCompare(String(b.paid_on + b.created_at))).map((p) => ({ amount: Number(p.amount), paidOn: p.paid_on, method: p.method, reference: p.reference || '' })),
    };
  }

  // Price, paid, balance and which document this is.
  function summary(b) {
    const price = num(b.finalPrice) ?? num(b.quotedPrice);
    const payments = Array.isArray(b.payments) ? b.payments : [];
    const paid = payments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
    const balance = price === null ? null : Math.max(0, price - paid);
    const status = b.status || 'submitted';
    let title = 'BOOKING CONFIRMATION';
    let subtitle = 'Project registration';
    if (paid > 0) { title = 'PAYMENT RECEIPT'; subtitle = 'Payments received for your project'; } else if (price !== null) { title = 'QUOTATION'; subtitle = 'Price for your project'; }
    if (status === 'completed' && price !== null && balance === 0 && paid > 0) { title = 'FINAL BILL'; subtitle = 'Project completed · paid in full'; }
    return { price, paid, balance, status, title, subtitle, paidInFull: price !== null && paid > 0 && balance === 0 };
  }

  const fileName = (b) => `TechFusion-${summary(b).title.split(' ').map((w) => w[0] + w.slice(1).toLowerCase()).join('-')}-${b.id}.html`;

  function whatsappText(b, link) {
    const s = summary(b);
    return [
      `Hi Tech Fusion, here is my ${s.title.toLowerCase()}.`,
      `Booking ID: ${b.id}`,
      `Name: ${b.fullName}`,
      `College: ${b.organisation}`,
      `Project: ${b.projectName} (${b.projectType})`,
      s.price !== null ? `Price: ${rupees(s.price)} · Paid: ${rupees(s.paid)} · Balance: ${rupees(s.balance)}` : 'Status: waiting for approval',
      link ? `Document: ${link}` : '',
    ].filter(Boolean).join('\n');
  }

  // Message from Tech Fusion to the student (admin panel "Send on WhatsApp").
  function studentWhatsappText(b, link, headline) {
    const s = summary(b);
    return [
      `Hi ${b.fullName}, this is Tech Fusion.`,
      headline || `Update on your project ${b.id} — ${b.projectName}.`,
      `Status: ${STATUS_LABEL[s.status] || s.status}`,
      s.price !== null ? `Price: ${rupees(s.price)} · Paid: ${rupees(s.paid)} · Balance: ${rupees(s.balance)}` : '',
      link ? `Your ${s.title.toLowerCase()}: ${link}` : '',
      'Questions? Reply here. — Team Tech Fusion, Ichalkaranji',
    ].filter(Boolean).join('\n');
  }

  // Round company seal (SVG). Navy ink, slightly rotated like a real stamp.
  function sealSvg(id) {
    const ink = '#1f3a93';
    return `<svg class="tfi-seal" viewBox="0 0 160 160" role="img" aria-label="Tech Fusion seal">
      <defs>
        <path id="${id}-top" d="M 24,80 a 56,56 0 1,1 112,0"/>
        <path id="${id}-bot" d="M 16,80 a 64,64 0 0,0 128,0"/>
      </defs>
      <g fill="none" stroke="${ink}">
        <circle cx="80" cy="80" r="76" stroke-width="4"/>
        <circle cx="80" cy="80" r="69" stroke-width="1.4"/>
        <circle cx="80" cy="80" r="43" stroke-width="1.4"/>
      </g>
      <g fill="${ink}" font-family="'Space Grotesk','Segoe UI',Arial,sans-serif" font-weight="700">
        <text font-size="15" letter-spacing="3"><textPath href="#${id}-top" startOffset="50%" text-anchor="middle">TECH FUSION</textPath></text>
        <text font-size="10.5" letter-spacing="2"><textPath href="#${id}-bot" startOffset="50%" text-anchor="middle">ICHALKARANJI · MAHARASHTRA</textPath></text>
        <text x="22" y="84" font-size="11" text-anchor="middle">★</text>
        <text x="138" y="84" font-size="11" text-anchor="middle">★</text>
        <text x="80" y="88" font-size="28" text-anchor="middle" letter-spacing="1">TF</text>
        <text x="80" y="104" font-size="7.5" text-anchor="middle" letter-spacing="1.5">OFFICIAL</text>
      </g>
    </svg>`;
  }

  const CSS = `
  .tfi{--y:#ffd21f;--k:#0b0b0b;--g:#6b6b6b;--l:#ececec;font-family:Inter,"Segoe UI",system-ui,sans-serif;color:var(--k);max-width:860px;margin:0 auto;background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.25);line-height:1.5;position:relative}
  .tfi *{box-sizing:border-box;margin:0;padding:0}
  .tfi h1,.tfi h2,.tfi h3{font-family:"Space Grotesk","Segoe UI",system-ui,sans-serif;line-height:1.2}
  .tfi-head{background:var(--k);color:#fff;padding:30px 40px 34px;display:flex;justify-content:space-between;align-items:flex-start;gap:20px;flex-wrap:wrap;position:relative}
  .tfi-head::after{content:"";position:absolute;left:0;right:0;bottom:0;height:6px;background:repeating-linear-gradient(45deg,var(--y) 0 18px,var(--k) 18px 36px)}
  .tfi-brand{display:flex;gap:14px;align-items:center}
  .tfi-mark{width:58px;height:58px;border-radius:14px;background:var(--y);color:var(--k);display:grid;place-items:center;font:700 26px "Space Grotesk",sans-serif;letter-spacing:.02em;flex-shrink:0}
  .tfi-logo small{display:block;color:var(--y);font-weight:600;font-size:13px;letter-spacing:.05em}
  .tfi-logo b{font-family:"Space Grotesk",sans-serif;font-size:28px;letter-spacing:.04em;line-height:1}
  .tfi-logo b i{font-style:normal;display:inline-block;background:var(--y);color:var(--k);border-radius:50%;width:1.05em;height:1.05em;line-height:1.05em;text-align:center;font-size:.9em}
  .tfi-addr{color:#bdbdbd;font-size:12.5px;margin-top:12px;max-width:340px}
  .tfi-title{text-align:right}
  .tfi-title h1{font-size:28px;color:var(--y);letter-spacing:.03em}
  .tfi-title p{color:#d0d0d0;font-size:14px;margin-top:4px}
  .tfi-status{display:inline-block;margin-top:12px;background:var(--y);color:var(--k);font-weight:700;font-size:12px;text-transform:uppercase;letter-spacing:.08em;padding:6px 12px;border-radius:999px}
  .tfi-status.bad{background:#ff6b6b;color:#fff}
  .tfi-body{padding:32px 40px}
  .tfi-hello{font-size:16.5px;margin-bottom:24px}
  .tfi-hello b{background:linear-gradient(transparent 60%,var(--y) 60%)}
  .tfi-meta{display:grid;grid-template-columns:repeat(4,1fr);border:2px solid var(--k);border-radius:12px;overflow:hidden;margin-bottom:26px}
  .tfi-meta div{padding:14px 16px;border-right:1px solid var(--l)}
  .tfi-meta div:last-child{border-right:0;background:var(--y)}
  .tfi-meta span{display:block;font-size:12px;text-transform:uppercase;letter-spacing:.1em;color:var(--g);font-weight:600}
  .tfi-meta div:last-child span{color:var(--k)}
  .tfi-meta strong{font-family:"Space Grotesk",sans-serif;font-size:16px;word-break:break-word}
  .tfi-cols{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:22px}
  .tfi-box{background:#f6f6f3;border-radius:12px;padding:18px 22px}
  .tfi-box h3,.tfi-sec{font-size:12px;text-transform:uppercase;letter-spacing:.12em;color:var(--g);margin-bottom:10px;font-family:"Space Grotesk",sans-serif}
  .tfi-box p{font-size:14.5px;word-break:break-word}
  .tfi-box .big{font-family:"Space Grotesk",sans-serif;font-size:19px;font-weight:700;margin-bottom:4px}
  .tfi-desc{border-left:4px solid var(--y);background:#fffbea;padding:16px 22px;border-radius:0 12px 12px 0;margin-bottom:26px}
  .tfi-desc p{white-space:pre-wrap;word-break:break-word;font-size:14.5px}
  .tfi table{width:100%;border-collapse:collapse;margin-bottom:8px;font-size:14.5px}
  .tfi th{background:var(--k);color:var(--y);text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:.08em;padding:11px 14px}
  .tfi th:last-child,.tfi td:last-child{text-align:right;white-space:nowrap}
  .tfi td{padding:12px 14px;border-bottom:1px solid var(--l);vertical-align:top}
  .tfi td small{display:block;color:var(--g);font-size:12.5px;white-space:pre-wrap}
  .tfi-totals{margin:6px 0 26px auto;width:min(100%,340px);font-size:15px}
  .tfi-totals div{display:flex;justify-content:space-between;gap:16px;padding:8px 14px}
  .tfi-totals .due{background:var(--y);border-radius:10px;font:700 18px "Space Grotesk",sans-serif;margin-top:4px}
  .tfi-totals .ok{background:#e7f8ef;color:#0f7a46;border-radius:10px;font:700 18px "Space Grotesk",sans-serif;margin-top:4px}
  .tfi-note{font-size:12.5px;color:var(--g);margin-bottom:26px}
  .tfi-steps{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-bottom:28px;counter-reset:s}
  .tfi-steps div{border:2px solid var(--k);border-radius:12px;padding:16px;position:relative}
  .tfi-steps div::before{counter-increment:s;content:counter(s);position:absolute;top:-14px;left:14px;background:var(--y);border:2px solid var(--k);width:26px;height:26px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:13px}
  .tfi-steps b{display:block;margin:6px 0 4px;font-family:"Space Grotesk",sans-serif}
  .tfi-steps p{font-size:13px;color:#444}
  .tfi-sign{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;flex-wrap:wrap;margin-top:10px}
  .tfi-terms{font-size:12px;color:var(--g);flex:1 1 320px}
  .tfi-terms li{margin:0 0 4px 18px}
  .tfi-stamp{text-align:center;flex:0 0 auto}
  .tfi-stamp p{font-size:12px;color:var(--g)}
  .tfi-stamp b{display:block;font-family:"Space Grotesk",sans-serif;font-size:13px;color:var(--k);margin-top:2px}
  .tfi-seal{width:128px;height:128px;transform:rotate(-12deg);opacity:.88;display:block;margin:0 auto 4px}
  .tfi-paid{position:absolute;top:150px;right:44px;transform:rotate(14deg);border:4px solid #0f7a46;color:#0f7a46;font:700 30px "Space Grotesk",sans-serif;letter-spacing:.12em;padding:4px 16px;border-radius:10px;opacity:.85;pointer-events:none}
  .tfi-foot{background:var(--k);color:#cfcfcf;padding:20px 40px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;font-size:13px}
  .tfi-foot b{color:var(--y)}
  @media (max-width:640px){
    .tfi-head,.tfi-body{padding:24px 20px}.tfi-foot{padding:20px}
    .tfi-title{text-align:left}
    .tfi-meta{grid-template-columns:1fr 1fr}.tfi-meta div{padding:12px}.tfi-meta strong{font-size:15px}.tfi-meta div:nth-child(2){border-right:0}.tfi-meta div:nth-child(-n+2){border-bottom:1px solid var(--l)}
    .tfi-cols,.tfi-steps{grid-template-columns:1fr}.tfi-steps{gap:22px}
    .tfi th,.tfi td{padding:10px 8px}
    .tfi-paid{top:auto;bottom:120px;right:20px;font-size:24px}
    .tfi-sign{justify-content:center}
  }
  @media (max-width:380px){
    .tfi-meta{grid-template-columns:1fr}.tfi-meta div{border-right:0!important;border-bottom:1px solid var(--l)}.tfi-meta div:last-child{border-bottom:0}
    .tfi-head,.tfi-body{padding:20px 16px}.tfi-foot{padding:18px 16px}.tfi-title h1{font-size:22px}
  }
  @media print{.tfi{box-shadow:none;border-radius:0;max-width:none}.tfi-head,.tfi-meta div:last-child,.tfi th,.tfi-totals .due,.tfi-totals .ok,.tfi-status,.tfi-foot,.tfi-mark{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  `;

  function renderBody(b) {
    const s = summary(b);
    const closed = s.status === 'rejected' || s.status === 'cancelled';
    const payments = Array.isArray(b.payments) ? b.payments : [];
    const priceCell = s.price === null ? 'To be quoted' : esc(rupees(s.price));
    const itemRow = `<tr><td>1</td><td><b>${esc(b.projectName)}</b><small>${esc(b.projectType)}${b.components ? `\nIncludes: ${esc(b.components)}` : ''}</small></td><td>${priceCell}</td></tr>`;
    const paymentRows = payments.map((p, i) => `
      <tr><td>${i + 1}</td><td>${esc(fmtDate(p.paidOn))}<small>${esc(p.method)}${p.reference ? ` · Ref ${esc(p.reference)}` : ''}</small></td><td>${esc(rupees(p.amount))}</td></tr>`).join('');

    let hello = `Hi <b>${esc(b.fullName)}</b>, thank you for choosing Tech Fusion! Your project is registered and is waiting for approval from our team. Keep this document — your booking ID is your reference for every update.`;
    if (s.status === 'approved') hello = `Hi <b>${esc(b.fullName)}</b>, good news — your project has been approved. Your price quotation will follow shortly.`;
    if (s.title === 'QUOTATION') hello = `Hi <b>${esc(b.fullName)}</b>, here is the price for your project. Confirm with us on WhatsApp or at the lab to book your slot.`;
    if (s.title === 'PAYMENT RECEIPT') hello = `Hi <b>${esc(b.fullName)}</b>, thank you — we have received the payments listed below.`;
    if (s.title === 'FINAL BILL') hello = `Hi <b>${esc(b.fullName)}</b>, your project is complete and fully paid. Thank you for building with Tech Fusion!`;
    if (closed) hello = `Hi <b>${esc(b.fullName)}</b>, this booking is ${s.status === 'rejected' ? 'not accepted' : 'cancelled'}. Contact us any time to discuss a new project.`;

    const steps = s.price === null && !closed ? `
        <div class="tfi-steps">
          <div><b>We review</b><p>Our team checks your requirements and approves the project, usually within 24 hours.</p></div>
          <div><b>You get a quotation</b><p>The price appears in My Projects and we message you on ${esc(b.phone)}.</p></div>
          <div><b>We build it</b><p>After you confirm, work begins. Track every step in My Projects.</p></div>
        </div>` : '';

    const totals = s.price === null ? '' : `
        <div class="tfi-totals">
          <div><span>Project price</span><strong>${esc(rupees(s.price))}</strong></div>
          <div><span>Paid</span><strong>${esc(rupees(s.paid))}</strong></div>
          ${s.paidInFull ? '<div class="ok"><span>Balance</span><span>Paid in full</span></div>' : `<div class="due"><span>Balance due</span><span>${esc(rupees(s.balance))}</span></div>`}
        </div>`;

    return `
    <div class="tfi">
      <header class="tfi-head">
        <div>
          <div class="tfi-brand">
            <div class="tfi-mark" aria-hidden="true">TF</div>
            <div class="tfi-logo"><small>Tech</small><b>FUSI<i>O</i>N</b></div>
          </div>
          <p class="tfi-addr">${esc(BUSINESS.address)}<br>${esc(BUSINESS.phone)} · ${esc(BUSINESS.email)}</p>
        </div>
        <div class="tfi-title">
          <h1>${esc(s.title)}</h1>
          <p>${esc(s.subtitle)} · ${esc(fmtDate(new Date().toISOString()))}</p>
          <span class="tfi-status${closed ? ' bad' : ''}">${esc(STATUS_LABEL[s.status] || s.status)}</span>
        </div>
      </header>
      ${s.paidInFull ? '<div class="tfi-paid" aria-hidden="true">PAID</div>' : ''}

      <div class="tfi-body">
        <p class="tfi-hello">${hello}</p>

        <div class="tfi-meta">
          <div><span>Booking ID</span><strong>${esc(b.id)}</strong></div>
          <div><span>Registered</span><strong>${esc(fmtDate(b.createdAt))}</strong></div>
          <div><span>${b.expectedDelivery ? 'Delivery by' : 'Project type'}</span><strong>${b.expectedDelivery ? esc(fmtDate(b.expectedDelivery)) : esc(b.projectType)}</strong></div>
          <div><span>${s.price === null ? 'Status' : 'Balance'}</span><strong>${s.price === null ? esc(STATUS_LABEL[s.status] || s.status) : (s.paidInFull ? 'Paid' : esc(rupees(s.balance)))}</strong></div>
        </div>

        <div class="tfi-cols">
          <div class="tfi-box">
            <h3>Billed to</h3>
            <p class="big">${esc(b.fullName)}</p>
            <p>${esc(b.clientType)}${b.department ? ' · ' + esc(b.department) : ''}</p>
            <p>${b.clientType === 'Industry' ? 'Company' : 'College'}: ${esc(b.organisation)}</p>
            ${b.city ? `<p>${esc(b.city)}</p>` : ''}
            <p>${esc(b.email)}</p>
            <p>${esc(b.phone)}</p>
          </div>
          <div class="tfi-box">
            <h3>Project</h3>
            <p class="big">${esc(b.projectName)}</p>
            <p>Type: ${esc(b.projectType)}</p>
          </div>
        </div>

        <div class="tfi-desc">
          <h3 class="tfi-sec">Project description</h3>
          <p>${esc(b.description)}</p>
        </div>

        <h3 class="tfi-sec">${s.price === null ? 'Booking' : 'Quotation'}</h3>
        <table>
          <thead><tr><th>#</th><th>Item</th><th>Amount</th></tr></thead>
          <tbody>${itemRow}</tbody>
        </table>
        ${s.price === null ? '<p class="tfi-note">The price will be shared after our team reviews and approves your project.</p>' : ''}

        ${payments.length ? `
        <h3 class="tfi-sec" style="margin-top:18px">Payments received</h3>
        <table>
          <thead><tr><th>#</th><th>Date &amp; method</th><th>Amount</th></tr></thead>
          <tbody>${paymentRows}</tbody>
        </table>` : ''}
        ${totals}
        ${steps}

        <div class="tfi-sign">
          <ul class="tfi-terms">
            <li>Please quote booking ID <b>${esc(b.id)}</b> in every message and payment.</li>
            <li>Prices and payments are confirmed only by Tech Fusion and shown in My Projects.</li>
            <li>Office hours: Monday – Sunday, 9:00 am – 9:00 pm.</li>
            <li>This is a computer-generated document; no signature is required.</li>
          </ul>
          <div class="tfi-stamp">
            ${sealSvg(`seal-${String(b.id).replace(/[^\w-]/g, '')}`)}
            <p>For</p><b>Tech Fusion, Ichalkaranji</b>
          </div>
        </div>
      </div>

      <footer class="tfi-foot">
        <span><b>Tech Fusion</b> · Ichalkaranji</span>
        <span>WhatsApp ${esc(BUSINESS.phone)} · ${esc(BUSINESS.email)} · Instagram ${esc(BUSINESS.instagram)}</span>
      </footer>
    </div>`;
  }

  // Standalone, self-contained HTML file the student can keep or forward.
  function renderDocument(b) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Tech Fusion ${esc(summary(b).title)} ${esc(b.id)}</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=Space+Grotesk:wght@600;700&display=swap" rel="stylesheet">
<style>body{margin:0;padding:32px 14px;background:#151515}${CSS}@media print{body{background:#fff;padding:0}}</style>
</head>
<body>${renderBody(b)}</body>
</html>`;
  }

  function download(b) {
    const blob = new Blob([renderDocument(b)], { type: 'text/html' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName(b);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  window.TFInvoice = {
    BUSINESS, STATUS_LABEL, CSS, esc, encode, decode, fmtDate, rupees, formatPhone, fromRequest, summary,
    fileName, whatsappText, studentWhatsappText, renderBody, renderDocument, download,
  };
})();
