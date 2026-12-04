// Shared helpers for the student portal (login.html, reset-password.html, dashboard.html, admin.html).
// Needs supabase-config.js and the Supabase library loaded first.
(function () {
  const cfg = window.TF_SUPABASE || {};
  const ready = Boolean(cfg.url && cfg.anonKey && window.supabase);
  const sb = ready
    ? window.supabase.createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
    : null;

  const BUSINESS_EMAIL = 'techfusionteamwork@gmail.com';
  const WHATSAPP = '919689633915';
  const WEB3FORMS_KEY = '52d1851d-042a-42e7-a43d-a26cedfd09fe';

  const STATUSES = [
    { key: 'submitted', label: 'Submitted' },
    { key: 'under_review', label: 'Under review' },
    { key: 'quoted', label: 'Quote sent' },
    { key: 'finalized', label: 'Finalized' },
    { key: 'in_progress', label: 'In progress' },
    { key: 'delivered', label: 'Delivered' },
  ];
  const STATUS_LABEL = Object.fromEntries(STATUSES.map((s) => [s.key, s.label]));
  STATUS_LABEL.cancelled = 'Cancelled';

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const fmtDate = (v) => {
    if (!v) return '—';
    const d = new Date(String(v).length === 10 ? `${v}T00:00:00` : v);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  };

  const money = (v) => (v === null || v === undefined || v === '' ? '—'
    : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);

  // Absolute URL of another page in the same folder, e.g. pageUrl('dashboard.html').
  const pageUrl = (name) => new URL(name, window.location.href).href.split('#')[0].split('?')[0];

  const go = (name) => { window.location.href = name; };

  function whatsappLink(text, number = WHATSAPP) {
    return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
  }

  // Turns a 10-digit Indian mobile into a wa.me number; returns '' when it does not look like one.
  function waNumber(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.length === 10) return `91${digits}`;
    if (digits.length === 12 && digits.startsWith('91')) return digits;
    return '';
  }

  // Friendly wording for Supabase auth errors.
  function authMessage(err) {
    const m = String((err && err.message) || err || '');
    if (/invalid login credentials/i.test(m)) return 'Wrong email or password.';
    if (/email not confirmed/i.test(m)) return 'Please confirm your email first — check your inbox for the link we sent.';
    if (/already registered|already been registered/i.test(m)) return 'An account with this email already exists. Log in instead, or use "Forgot password".';
    if (/password should be at least/i.test(m)) return 'Password must be at least 8 characters.';
    if (/rate limit|too many/i.test(m)) return 'Too many attempts. Please wait a minute and try again.';
    if (/failed to fetch|network/i.test(m)) return 'Could not reach the server. Check your internet connection.';
    return m || 'Something went wrong. Please try again.';
  }

  async function getUser() {
    if (!sb) return null;
    const { data } = await sb.auth.getSession();
    return data.session ? data.session.user : null;
  }

  // Sends to login.html when nobody is logged in. Resolves the user otherwise.
  async function requireUser(next) {
    const user = await getUser();
    if (!user) {
      go(`login.html${next ? `?next=${encodeURIComponent(next)}` : ''}`);
      return new Promise(() => {}); // page is leaving
    }
    return user;
  }

  async function isAdmin() {
    if (!sb) return false;
    const { data, error } = await sb.rpc('is_admin');
    return !error && data === true;
  }

  async function signOut() {
    if (sb) await sb.auth.signOut();
    go('login.html');
  }

  // Shown on portal pages until supabase-config.js is filled in.
  function notConfigured(el) {
    el.innerHTML = `
      <div class="portal-card portal-notice">
        <h2>Student login is almost ready</h2>
        <p>The accounts system has not been connected yet. Until then, register your project on the
          <a href="index.html#register">home page</a> or message us on
          <a href="${whatsappLink('Hi Tech Fusion, I want to register a project.')}" target="_blank" rel="noopener">WhatsApp</a>.</p>
      </div>`;
  }

  async function postJSON(url, payload, timeoutMs = 8000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      const data = await res.json().catch(() => ({}));
      return res.ok && String(data.success) === 'true';
    } catch (err) {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  // Emails Tech Fusion (FormSubmit, Web3Forms as backup). When `reply` is given, FormSubmit also
  // sends it to `toEmail` as an auto-reply, which is how students get their confirmation / finalize email.
  async function sendMail({ subject, toEmail, toName, reply, fields }) {
    const ok = await postJSON(`https://formsubmit.co/ajax/${BUSINESS_EMAIL}`, {
      _subject: subject,
      _template: 'table',
      _captcha: 'false',
      ...(reply ? { _autoresponse: reply } : {}),
      email: toEmail,
      name: toName,
      ...fields,
    });
    if (ok) return 'sent';
    const backup = await postJSON('https://api.web3forms.com/submit', {
      access_key: WEB3FORMS_KEY,
      subject: `${subject} (backup)`,
      from_name: 'Tech Fusion website',
      replyto: toEmail,
      name: toName,
      email: toEmail,
      ...fields,
    });
    return backup ? 'backup' : 'failed';
  }

  // Header user menu: fills [data-user-email] and wires [data-signout] buttons.
  function wireHeader(user) {
    document.querySelectorAll('[data-user-email]').forEach((el) => { el.textContent = user ? user.email : ''; });
    document.querySelectorAll('[data-signout]').forEach((b) => {
      b.hidden = !user;
      b.addEventListener('click', signOut);
    });
  }

  window.TF = {
    sb, ready, STATUSES, STATUS_LABEL, BUSINESS_EMAIL, WHATSAPP,
    esc, fmtDate, money, pageUrl, go, whatsappLink, waNumber, authMessage,
    getUser, requireUser, isAdmin, signOut, notConfigured, sendMail, wireHeader,
  };
})();
