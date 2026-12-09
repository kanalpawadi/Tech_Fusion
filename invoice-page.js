// invoice.html: shows a booking document (live from the database with ?ref=, or from a shared #link).
(async function () {
  const T = window.TFInvoice;
  const ref = new URLSearchParams(location.search).get('ref');
  const missing = (title, msg, link, label) => {
    document.getElementById('missing-title').textContent = title;
    document.getElementById('missing-msg').textContent = msg;
    const a = document.getElementById('missing-link');
    a.href = link; a.textContent = label;
    document.getElementById('missing').hidden = false;
  };

  let booking = null;
  let isAdmin = false;
  if (ref) {
    // Live document from the database: only the project's student or an admin can open it.
    if (!window.TF || !TF.ready) { missing('Document not available', 'Student accounts are not connected yet.', 'index.html', 'Back to site'); return; }
    const user = await TF.getUser();
    if (!user) { location.href = `login.html?next=${encodeURIComponent(`invoice.html?ref=${ref}`)}`; return; }
    const { data: r } = await TF.sb.from('project_requests').select('*').eq('ref', ref).maybeSingle();
    if (!r) { missing('Document not found', `No project ${ref} on this account.`, 'dashboard.html', 'Go to My Projects'); return; }
    const { data: pays } = await TF.sb.from('payments').select('*').eq('request_id', r.id).order('paid_on').order('created_at');
    booking = T.fromRequest(r, pays || []);
    isAdmin = await TF.isAdmin();
    const back = document.getElementById('back');
    back.href = isAdmin ? `admin.html?id=${r.id}` : 'dashboard.html';
    back.textContent = isAdmin ? '← Admin panel' : '← My Projects';
  } else {
    try { booking = T.decode(location.hash.slice(1)); } catch (e) { booking = null; }
  }

  if (!booking || !booking.id || !booking.projectName) {
    document.getElementById('missing').hidden = false;
    return;
  }

  const s = T.summary(booking);
  const link = ref ? location.href.split('#')[0] : location.href;
  document.title = `${s.title[0] + s.title.slice(1).toLowerCase()} ${booking.id} | Tech Fusion`;
  document.getElementById('invoice-css').textContent = T.CSS;
  document.getElementById('invoice').innerHTML = T.renderBody(booking);
  document.getElementById('success-title').textContent = `Your ${s.title.toLowerCase()}`;
  document.querySelector('.tick').textContent = s.paidInFull ? '✓' : '✉';
  document.getElementById('success-msg').textContent = `Booking ID ${booking.id} · Download or print it any time.`;
  document.getElementById('success').hidden = false;
  document.getElementById('bar').hidden = false;

  document.getElementById('download').addEventListener('click', () => T.download(booking));
  document.getElementById('print').addEventListener('click', () => window.print());
  document.getElementById('whatsapp').href =
    `https://wa.me/${T.BUSINESS.whatsapp}?text=${encodeURIComponent(T.whatsappText(booking, link))}`;
  if (isAdmin && window.TF) {
    const n = TF.waNumber(booking.phone);
    const btn = document.getElementById('wa-student');
    if (n) {
      btn.href = `https://wa.me/${n}?text=${encodeURIComponent(T.studentWhatsappText(booking, link))}`;
      btn.hidden = false;
      document.getElementById('whatsapp').hidden = true;
    }
  }
})();
if (window.pageFireworksWanted && pageFireworksWanted()) startPageFireworks();
