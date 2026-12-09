// reset-password.html: set a new password after following the email link.
(async function () {
  const app = document.getElementById('app');
  if (!TF.ready) { TF.notConfigured(app); return; }
  const form = document.getElementById('reset-form');
  const msg = document.getElementById('msg');
  const say = (text, ok) => { msg.hidden = !text; msg.className = `msg ${ok ? 'msg-ok' : 'msg-error'}`; msg.textContent = text; };

  // The email link signs the user in for this one purpose. Wait for that session to arrive.
  let shown = false;
  const showForm = () => {
    if (shown) return;
    shown = true;
    document.getElementById('checking').hidden = true;
    form.hidden = false;
    form.password.focus();
  };
  TF.sb.auth.onAuthStateChange((event, session) => {
    if ((event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') && session) showForm();
  });
  const hashError = new URLSearchParams(window.location.hash.slice(1)).get('error_description');
  setTimeout(async () => {
    if (shown) return;
    if (!hashError && await TF.getUser()) { showForm(); return; }
    document.getElementById('checking').hidden = true;
    document.getElementById('expired').hidden = false;
  }, 1500);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (form.password.value.length < 8) { say('Password must be at least 8 characters.'); return; }
    if (form.password.value !== form.confirm.value) { say('The two passwords do not match.'); return; }
    const btn = form.querySelector('button');
    btn.disabled = true; btn.textContent = 'Saving…';
    const { error } = await TF.sb.auth.updateUser({ password: form.password.value });
    btn.disabled = false; btn.textContent = 'Save password';
    if (error) { say(TF.authMessage(error)); return; }
    form.hidden = true;
    say('Password updated. Taking you to your projects…', true);
    setTimeout(() => TF.go('dashboard.html'), 1200);
  });
})();
