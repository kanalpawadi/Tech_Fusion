// install.html: shows the install steps for the visitor's device, and a one-tap Install button where the browser offers it.
(function () {
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/.test(ua);
  const inApp = /Instagram|FBAN|FBAV|FB_IAB|Line\/|WhatsApp|Snapchat|Twitter/i.test(ua);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  const host = document.getElementById('site-url');
  if (host && /^https?:/.test(location.protocol)) host.textContent = location.host;

  // Tabs: start on the visitor's own device.
  const tabs = [...document.querySelectorAll('.install-tabs [role="tab"]')];
  function show(id) {
    tabs.forEach((t) => {
      const on = t.id === id;
      t.setAttribute('aria-selected', String(on));
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
  }
  tabs.forEach((t) => t.addEventListener('click', () => show(t.id)));
  tabs.forEach((t, i) => t.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    show(next.id);
    next.focus();
  }));
  show(isIOS ? 'tab-iphone' : isAndroid ? 'tab-android' : 'tab-computer');

  if (standalone) document.getElementById('installed-note').hidden = false;
  if (isIOS && inApp) document.getElementById('inapp-note').hidden = false;

  // Chrome / Edge / Samsung Internet: a real Install button.
  let deferred = null;
  const box = document.getElementById('install-now');
  const btn = document.getElementById('install-btn');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    if (!standalone) box.hidden = false;
  });
  btn.addEventListener('click', async () => {
    if (!deferred) return;
    deferred.prompt();
    const { outcome } = await deferred.userChoice;
    deferred = null;
    box.hidden = true;
    if (window.TFUI) window.TFUI.toast(outcome === 'accepted' ? 'Installing… look for the TF icon.' : 'No problem — you can install it any time from this page.', { tone: outcome === 'accepted' ? 'ok' : 'info' });
  });
  window.addEventListener('appinstalled', () => {
    box.hidden = true;
    if (window.TFUI) window.TFUI.toast('Tech Fusion app installed ✓', { tone: 'ok' });
  });
})();
