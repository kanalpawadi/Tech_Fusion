// login.html: log in, create account, forgot password, continue with Google.
(async function () {
  const app = document.getElementById('app');
  if (!TF.ready) { TF.notConfigured(app); return; }

  const params = new URLSearchParams(window.location.search);
  // After logging in: admin panel, the project register form, or My Projects.
  // Also accepts a page of this site such as "invoice.html?ref=TF-…" (never another website).
  const nextRaw = params.get('next') || '';
  const nextPage = { admin: 'admin.html', register: 'dashboard.html?new=1' }[nextRaw]
    || (/^[a-z-]+\.html(\?[\w=&.%-]*)?$/.test(nextRaw) ? nextRaw : 'dashboard.html');

  // Already logged in (or just back from Google): go straight on.
  if (await TF.getUser()) { TF.go(nextPage); return; }
  TF.sb.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_IN' && session) TF.go(nextPage);
  });

  const msg = document.getElementById('msg');
  const forms = {
    login: document.getElementById('login-form'),
    signup: document.getElementById('signup-form'),
    forgot: document.getElementById('forgot-form'),
  };
  const titles = {
    login: ['Welcome back', 'Log in to request a project and track it until delivery.'],
    signup: ['Create your account', 'Free for students. Takes less than a minute.'],
    forgot: ['Reset your password', 'Enter the email you signed up with.'],
  };
  const tabs = document.getElementById('tabs');
  const googleBlock = document.getElementById('google-block');
  // Show "Continue with Google" only while Google sign-in is switched on in Supabase
  // (otherwise the button would lead to a "provider is not enabled" error page).
  let googleOn = false;
  googleBlock.hidden = true;
  fetch(`${window.TF_SUPABASE.url}/auth/v1/settings`, { headers: { apikey: window.TF_SUPABASE.anonKey } })
    .then((r) => (r.ok ? r.json() : null))
    .then((cfg) => {
      googleOn = !!(cfg && cfg.external && cfg.external.google);
      googleBlock.hidden = !googleOn || !forms.forgot.hidden;
    })
    .catch(() => {});

  function say(text, ok = false) {
    msg.hidden = !text;
    msg.className = `msg ${ok ? 'msg-ok' : 'msg-error'}`;
    msg.innerHTML = text;
  }

  function show(name) {
    Object.entries(forms).forEach(([k, f]) => { f.hidden = k !== name; });
    tabs.hidden = name === 'forgot';
    googleBlock.hidden = !googleOn || name === 'forgot';
    tabs.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
    document.getElementById('auth-title').textContent = titles[name][0];
    document.getElementById('auth-sub').textContent = titles[name][1];
    say('');
    const first = forms[name].querySelector('input');
    // Carry the typed email across forms.
    const typed = Object.values(forms).map((f) => f.email && f.email.value).find(Boolean);
    if (typed && forms[name].email && !forms[name].email.value) forms[name].email.value = typed;
    if (first && window.matchMedia('(min-width: 700px)').matches) first.focus();
  }

  tabs.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
  document.querySelectorAll('[data-show]').forEach((b) => b.addEventListener('click', () => show(b.dataset.show)));
  if (params.get('next') === 'register') {
    titles.login = ['Log in to register', 'Log in first, then register your project and get your booking confirmation.'];
    titles.signup = ['Create your account', 'Create a free account first, then register your project and get your booking confirmation.'];
  }
  show(params.get('mode') === 'signup' ? 'signup' : 'login');

  function busy(form, on, label) {
    const btn = form.querySelector('[type="submit"]');
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = label; } else { btn.textContent = btn.dataset.label || btn.textContent; }
    btn.disabled = on;
  }

  const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

  // Log in
  forms.login.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const email = f.email.value.trim().toLowerCase();
    if (!validEmail(email)) { say('Please enter a valid email.'); f.email.focus(); return; }
    if (!f.password.value) { say('Please enter your password.'); f.password.focus(); return; }
    busy(f, true, 'Logging in…');
    const { error } = await TF.sb.auth.signInWithPassword({ email, password: f.password.value });
    busy(f, false);
    if (error) {
      if (/email not confirmed/i.test(error.message)) {
        say(`${TF.authMessage(error)} <button type="button" class="link-btn" id="resend">Send it again</button>`);
        document.getElementById('resend').addEventListener('click', async () => {
          const r = await TF.sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: TF.pageUrl(nextPage) } });
          say(r.error ? TF.authMessage(r.error) : 'Confirmation email sent again. Check your inbox (and spam).', !r.error);
        });
      } else {
        say(TF.authMessage(error));
      }
      return;
    }
    TF.go(nextPage);
  });

  // Create account
  forms.signup.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const fullName = f.fullName.value.trim();
    const phone = f.phone.value.replace(/[^\d+]/g, '');
    const email = f.email.value.trim().toLowerCase();
    if (fullName.length < 2) { say('Please enter your full name.'); f.fullName.focus(); return; }
    if (phone.replace(/\D/g, '').length < 10) { say('Please enter a 10-digit mobile number.'); f.phone.focus(); return; }
    if (!validEmail(email)) { say('Please enter a valid email.'); f.email.focus(); return; }
    if (f.password.value.length < 8) { say('Password must be at least 8 characters.'); f.password.focus(); return; }
    if (f.password.value !== f.confirm.value) { say('The two passwords do not match.'); f.confirm.focus(); return; }

    busy(f, true, 'Creating account…');
    const { data, error } = await TF.sb.auth.signUp({
      email,
      password: f.password.value,
      options: { data: { full_name: fullName, phone }, emailRedirectTo: TF.pageUrl(nextPage) },
    });
    busy(f, false);
    if (error) { say(TF.authMessage(error)); return; }
    if (data.session) { TF.go(nextPage); return; }
    // Supabase hides whether an email already exists: an existing account comes back with no identities.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      say('An account with this email already exists. Log in instead, or use "Forgot password".');
      return;
    }
    f.reset();
    say(`Almost done! We sent a confirmation link to <strong>${TF.esc(email)}</strong>. Open it to activate your account, then log in.`, true);
  });

  // Forgot password
  forms.forgot.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const email = f.email.value.trim().toLowerCase();
    if (!validEmail(email)) { say('Please enter a valid email.'); f.email.focus(); return; }
    busy(f, true, 'Sending…');
    const { error } = await TF.sb.auth.resetPasswordForEmail(email, { redirectTo: TF.pageUrl('reset-password.html') });
    busy(f, false);
    if (error) { say(TF.authMessage(error)); return; }
    say(`If an account exists for <strong>${TF.esc(email)}</strong>, a reset link is on its way. Check your inbox (and spam).`, true);
  });

  // Google
  document.getElementById('google-btn').addEventListener('click', async () => {
    const { error } = await TF.sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: TF.pageUrl(nextPage), queryParams: { prompt: 'select_account' } },
    });
    if (error) say(TF.authMessage(error));
  });
})();
