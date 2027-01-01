// Phone / computer notifications (Web Push): turn on, turn off, and ask the server to send.
// Used by My Projects and the admin panel. Sending is done by the Supabase function "push" (supabase/functions/push).
(function () {
  const UA = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const supported = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (err) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (err) { /* storage blocked */ } },
  };
  let uid = '';
  let on = false;
  const onKey = () => `tf-push-${uid}`;
  const LATER = 'tf-push-later';

  // 'on' | 'off' | 'blocked' | 'install' (iPhone: add to Home Screen first) | 'unsupported'
  function state() {
    if (!supported()) return isIOS && !installed() ? 'install' : 'unsupported';
    if (Notification.permission === 'denied') return 'blocked';
    return on && Notification.permission === 'granted' ? 'on' : 'off';
  }

  async function call(body) {
    const { data, error } = await TF.sb.functions.invoke('push', { body });
    if (!error) return data;
    let text = '';
    try { text = (await error.context.json()).message; } catch (err) { /* no details */ }
    throw new Error(text || 'Notifications are not available right now. Please try again later.');
  }

  const bytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const sameKey = (sub, key) => {
    const k = sub.options && sub.options.applicationServerKey;
    if (!k) return true;
    const a = new Uint8Array(k);
    return a.length === key.length && a.every((v, i) => v === key[i]);
  };
  const device = () => (isIOS ? 'iPhone / iPad' : /Android/.test(UA) ? 'Android' : /Windows/.test(UA) ? 'Windows' : /Mac/.test(UA) ? 'Mac' : 'Other');

  // Signs this browser up with its push service and saves the address for the logged-in user.
  async function subscribe() {
    const { publicKey } = await call({ action: 'key' });
    const key = bytes(publicKey);
    await navigator.serviceWorker.register('/sw.js');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameKey(sub, key)) { await sub.unsubscribe(); sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const j = sub.toJSON();
    const { error } = await TF.sb.rpc('save_push_subscription', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_device: device() });
    if (error) throw new Error(error.message);
    on = true;
    store.set(onKey(), 'on');
  }

  async function enable() {
    if (!supported()) throw new Error(isIOS && !installed() ? 'On iPhone, add the app to your Home Screen first.' : 'This browser can\'t show notifications. Please open the website in Chrome.');
    // Ask right away: phones only allow the question directly after a tap.
    const p = await Notification.requestPermission();
    if (p === 'denied') throw new Error('Notifications are blocked. Allow them for this website in your browser settings.');
    if (p !== 'granted') throw new Error('Tap Allow when your phone asks, to get notifications.');
    await subscribe();
    drawAll();
  }

  async function removeHere() {
    if (!supported()) return;
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = reg && await reg.pushManager.getSubscription();
    if (!sub) return;
    await TF.sb.rpc('remove_push_subscription', { p_endpoint: sub.endpoint });
    await sub.unsubscribe();
  }

  async function disable() {
    await removeHere();
    on = false;
    store.set(onKey(), 'off');
    drawAll();
  }

  // Logging out: this phone must not keep showing that person's updates. Logging in again turns them back on.
  const forget = () => Promise.race([removeHere().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);

  // ── What the person sees: [data-push="prompt"] (a banner) and [data-push="settings"] (a small card) ──
  function html(kind) {
    const s = state();
    const act = s === 'install'
      ? '<a class="btn btn-yellow btn-sm" href="install.html">Add the app first</a>'
      : '<button type="button" class="btn btn-yellow btn-sm" data-push-on>Turn on notifications</button>';
    if (kind === 'prompt') {
      if (!['off', 'install'].includes(s) || Number(store.get(LATER) || 0) > Date.now()) return '';
      return `
        <div class="push-prompt">
          <span class="push-ic" aria-hidden="true">🔔</span>
          <div><strong>Never miss an update</strong><p>${s === 'install' ? 'On iPhone, add the app to your Home Screen, open it from there, then turn on notifications.' : 'Get a notification when your project is approved, your quotation is ready or we message you, plus greetings and offers from Tech Fusion.'}</p></div>
          <div class="push-acts">${act}<button type="button" class="link-btn" data-push-later>Not now</button></div>
        </div>`;
    }
    const text = {
      on: 'On for this device ✓',
      off: 'Project updates, greetings and offers, even when the website is closed.',
      install: 'On iPhone, add the app to your Home Screen, open it from there, then turn on notifications.',
      blocked: 'Blocked. Allow notifications for this website in your browser settings, then reload this page.',
      unsupported: 'This browser can\'t show notifications. Open the website in Chrome.',
    }[s];
    return `<div class="portal-card side-card"><h3>🔔 Notifications</h3><p class="push-text">${text}</p>
      ${s === 'on' ? '<button type="button" class="btn btn-ghost btn-sm" data-push-off>Turn off</button>' : ['off', 'install'].includes(s) ? act : ''}</div>`;
  }
  function drawAll() {
    document.querySelectorAll('[data-push]').forEach((el) => {
      const h = html(el.dataset.push);
      if (el.__push !== h) { el.__push = h; el.innerHTML = h; }
    });
    document.dispatchEvent(new CustomEvent('tf-push', { detail: state() }));
  }
  document.addEventListener('click', async (e) => {
    const b = e.target.closest && e.target.closest('[data-push-on], [data-push-off], [data-push-later]');
    if (!b) return;
    if ('pushLater' in b.dataset) { store.set(LATER, String(Date.now() + 7 * 864e5)); drawAll(); return; }
    b.disabled = true;
    try {
      if ('pushOn' in b.dataset) { await enable(); TFUI.toast('Notifications are on ✓'); } else { await disable(); TFUI.toast('Notifications are off on this device.'); }
    } catch (err) {
      TFUI.toast(err.message || String(err), { tone: 'error', ms: 7000 });
      drawAll();
    }
    b.disabled = false;
  });

  // Called once per page after login. If this person turned notifications on here before, keep the sign-up fresh.
  async function init(user) {
    uid = user.id;
    drawAll();
    if (!supported() || Notification.permission !== 'granted' || store.get(onKey()) !== 'on') return;
    try { await subscribe(); } catch (err) { /* try again on the next visit */ }
    drawAll();
  }

  // Tells the student's phone about one step of their project (admins only; the function checks). Never blocks the page for long.
  async function project(requestId, kind) {
    const res = await Promise.race([
      call({ action: 'project', request_id: requestId, kind }).catch(() => null),
      new Promise((r) => setTimeout(() => r(null), 6000)),
    ]);
    return res && res.delivered ? ' Phone notification sent.' : '';
  }

  window.TFPush = { state, enable, disable, forget, init, draw: drawAll, project, call };
})();
