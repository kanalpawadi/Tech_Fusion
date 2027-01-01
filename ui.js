// Tech Fusion UI components, used on every page of the website. Plain JS, no libraries.
//   TFUI.toast(text, opts)        dynamic message: a pill at the top that grows to show the text
//   TFUI.confirm(button, opts)    split confirm: the button splits into "Cancel | Yes" (resolves true/false)
//   Liquid tabs                   automatic for [role=tablist], .chips, .filters and the site menu: a blob that flows to the chosen item
//   Magnetic buttons              automatic for .btn-yellow / .btn-outline / .magnetic on mouse devices: they lean towards the pointer
//   WhatsApp message              on public pages, tapping a WhatsApp link shows "Opening WhatsApp…" with a fallback button
(() => {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ── Dynamic message ──
  let island = null;
  let hideTimer = 0;
  function getIsland() {
    if (island && document.body.contains(island)) return island;
    island = document.createElement('div');
    island.className = 'island';
    island.setAttribute('role', 'status');
    island.setAttribute('aria-live', 'polite');
    island.hidden = true;
    document.body.appendChild(island);
    island.addEventListener('click', (e) => {
      if (e.target.closest('[data-island-close]')) hide();
    });
    return island;
  }
  function hide() {
    if (!island) return;
    island.classList.remove('open');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { island.hidden = true; }, reduce ? 0 : 350);
  }
  /**
   * text: the message. opts: { tone: 'ok' | 'error' | 'warn' | 'info', icon, action: { label, href, onClick }, sticky, ms }
   */
  function toast(text, { tone = 'ok', icon, action, sticky = false, ms = 4500 } = {}) {
    const el = getIsland();
    clearTimeout(hideTimer);
    const ic = icon || { ok: '✓', error: '!', warn: '⏰', info: '💬' }[tone] || '•';
    el.className = `island tone-${tone}`;
    el.innerHTML = `<span class="island-ic" aria-hidden="true">${esc(ic)}</span><span class="island-text">${esc(text)}</span>${
      action ? (action.href
        ? `<a class="island-act" href="${esc(action.href)}" target="_blank" rel="noopener">${esc(action.label)}</a>`
        : `<button type="button" class="island-act">${esc(action.label)}</button>`) : ''
    }<button type="button" class="island-x" data-island-close aria-label="Close">×</button>`;
    if (action && action.onClick) {
      el.querySelector('.island-act').addEventListener('click', () => { hide(); action.onClick(); });
    }
    el.hidden = false;
    // Next frame: grow from a dot to the full message.
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('open')));
    if (!sticky) hideTimer = setTimeout(hide, ms);
  }

  // ── Split confirm ──
  /**
   * The clicked button splits into two: "Cancel" and "Yes". Resolves true on yes, false on cancel,
   * Escape, a click elsewhere or after 10 seconds.
   * opts: { text: question shown above, yes: 'Yes', no: 'Cancel', danger: bool }
   */
  function confirmSplit(btn, { text = '', yes = 'Yes', no = 'Cancel', danger = false } = {}) {
    return new Promise((resolve) => {
      if (!btn || !btn.parentNode) { resolve(false); return; }
      const wrap = document.createElement('span');
      wrap.className = `split ${danger ? 'split-danger' : ''}`;
      wrap.setAttribute('role', 'group');
      wrap.innerHTML = `${text ? `<span class="split-q">${esc(text)}</span>` : ''}<span class="split-btns">
        <button type="button" class="split-no">${esc(no)}</button><button type="button" class="split-yes">${esc(yes)}</button></span>`;
      btn.after(wrap);
      btn.hidden = true;
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', key, true);
        wrap.remove();
        btn.hidden = false;
        if (!ok) btn.focus({ preventScroll: true });
        resolve(ok);
      };
      const outside = (e) => { if (!wrap.contains(e.target)) finish(false); };
      const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(false); } };
      const timer = setTimeout(() => finish(false), 10000);
      wrap.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target.closest('.split-yes')) finish(true);
        else if (e.target.closest('.split-no')) finish(false);
      });
      setTimeout(() => {
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', key, true);
      }, 0);
      (danger ? wrap.querySelector('.split-no') : wrap.querySelector('.split-yes')).focus({ preventScroll: true });
    });
  }

  // ── Liquid tabs ──
  const LISTS = '[role="tablist"], .chips, .filters, .nav-links';
  const lastBox = new Map(); // remembers where each kind of tab bar's blob was, so it can flow after a redraw
  const keyOf = (list) => list.id || [...list.classList].filter((c) => c !== 'has-liquid').join('.');
  function boxOf(el) { return { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight }; }
  function place(blob, b) {
    blob.style.left = `${b.x}px`; blob.style.top = `${b.y}px`;
    blob.style.width = `${b.w}px`; blob.style.height = `${b.h}px`;
  }
  function syncList(list, animate = true) {
    const cur = list.querySelector(':scope > [aria-selected="true"], :scope > [aria-pressed="true"], :scope > [aria-current="true"]');
    let blob = list.querySelector(':scope > .liquid');
    if (!cur || !cur.offsetWidth) { if (blob) blob.style.opacity = '0'; return; }
    const to = boxOf(cur);
    const key = keyOf(list);
    const fresh = !blob;
    if (fresh) {
      blob = document.createElement('span');
      blob.className = 'liquid';
      blob.setAttribute('aria-hidden', 'true');
      list.prepend(blob);
      list.classList.add('has-liquid');
    }
    blob.style.opacity = '1';
    const prev = fresh ? lastBox.get(key) : blob.__box;
    lastBox.set(key, to);
    blob.__box = to;
    if (prev && prev.x === to.x && prev.y === to.y && prev.w === to.w && prev.h === to.h) { if (fresh) place(blob, to); return; }
    if (!prev || !animate || reduce || !blob.animate) { place(blob, to); return; }
    // Stretch over both tabs first, then let go of the old one — like a drop of liquid.
    const left = Math.min(prev.x, to.x);
    const right = Math.max(prev.x + prev.w, to.x + to.w);
    const mid = prev.y === to.y
      ? { left: `${left}px`, width: `${right - left}px`, top: `${to.y}px`, height: `${to.h}px` }
      : { left: `${to.x}px`, width: `${to.w}px`, top: `${(prev.y + to.y) / 2}px`, height: `${to.h}px` };
    place(blob, to);
    blob.animate([
      { left: `${prev.x}px`, width: `${prev.w}px`, top: `${prev.y}px`, height: `${prev.h}px` },
      { ...mid, offset: 0.45 },
      { left: `${to.x}px`, width: `${to.w}px`, top: `${to.y}px`, height: `${to.h}px` },
    ], { duration: 520, easing: 'cubic-bezier(.3, .9, .3, 1.15)' });
  }
  // Liquid stars (.lstars): fill when they scroll into view.
  const starIO = 'IntersectionObserver' in window
    ? new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); starIO.unobserve(e.target); } }), { threshold: 0.4 })
    : null;
  function watchStars() {
    document.querySelectorAll('.lstars:not([data-watched])').forEach((el) => {
      el.dataset.watched = '1';
      if (starIO && !reduce) starIO.observe(el); else el.classList.add('in');
    });
  }

  let queued = false;
  function syncAll(animate = true) {
    queued = false;
    document.querySelectorAll(LISTS).forEach((l) => syncList(l, animate));
    watchStars();
  }
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(() => syncAll(true)); } };
  new MutationObserver((muts) => {
    if (muts.every((m) => m.type === 'childList' && [...m.addedNodes, ...m.removedNodes].every((n) => n.classList && n.classList.contains('liquid')))) return;
    queue();
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected', 'aria-pressed', 'aria-current', 'hidden'] });
  window.addEventListener('resize', () => syncAll(false));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => syncAll(false)); else syncAll(false);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => syncAll(false));

  // ── Magnetic buttons (mouse only) ──
  if (!reduce && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    let cur = null;
    const release = () => { if (cur) { cur.style.transform = ''; cur.classList.remove('is-magnet'); cur = null; } };
    document.addEventListener('pointermove', (e) => {
      const b = e.target.closest && e.target.closest('.btn-yellow, .btn-outline, .magnetic');
      if (b !== cur) release();
      if (!b || b.disabled) return;
      cur = b;
      b.classList.add('is-magnet');
      const r = b.getBoundingClientRect();
      const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      const dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
      b.style.transform = `translate(${(dx * 6).toFixed(1)}px, ${(dy * 4).toFixed(1)}px)`;
    }, { passive: true });
    document.addEventListener('pointerleave', release);
    window.addEventListener('blur', release);
  }

  // Inside the installed app, "Get the app" links have nothing left to offer.
  const inApp = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (inApp) {
    const hideAppLinks = () => document.querySelectorAll('[data-app-link], a[href="install.html"]').forEach((a) => { a.hidden = true; });
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hideAppLinks); else hideAppLinks();
    new MutationObserver(hideAppLinks).observe(document.documentElement, { childList: true, subtree: true });
  }

  // ── Public pages: "Opening WhatsApp…" when a WhatsApp link is tapped (with a button in case the phone blocked it) ──
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href^="https://wa.me/"]');
    if (!a || a.hasAttribute('data-no-toast') || document.querySelector('.portal-nav .portal-nav-right [data-signout]:not([hidden])')) return;
    toast('Opening WhatsApp… just press Send there.', { tone: 'ok', icon: '💬', ms: 5000, action: { label: 'Open WhatsApp', href: a.href } });
  });

  // ── Update popups (bottom corner cards, like a delivery app) + Chrome notifications ──
  let stack = null;
  const canChrome = () => 'Notification' in window && window.isSecureContext;
  function notify({ title, body = '', icon = '🔔', tone = 'info', onClick, tag, ms = 8000 } = {}) {
    if (!stack || !document.body.contains(stack)) {
      stack = document.createElement('div');
      stack.className = 'notify-stack';
      stack.setAttribute('aria-live', 'polite');
      document.body.appendChild(stack);
    }
    const card = document.createElement('div');
    card.className = `notify tone-${tone}`;
    card.style.setProperty('--life', `${ms}ms`);
    card.innerHTML = `<button type="button" class="notify-main"><span class="notify-ic" aria-hidden="true">${esc(icon)}</span>
      <span class="notify-txt"><b>${esc(title)}</b>${body ? `<small>${esc(body)}</small>` : ''}</span>${onClick ? '<span class="notify-go" aria-hidden="true">›</span>' : ''}</button>
      <button type="button" class="notify-x" aria-label="Dismiss">×</button><span class="notify-bar" aria-hidden="true"></span>`;
    let timer = 0;
    const dismiss = () => {
      clearTimeout(timer);
      card.classList.add('out');
      setTimeout(() => card.remove(), reduce ? 0 : 300);
    };
    card.querySelector('.notify-main').addEventListener('click', () => { dismiss(); if (onClick) onClick(); });
    card.querySelector('.notify-x').addEventListener('click', dismiss);
    card.addEventListener('pointerenter', () => { clearTimeout(timer); card.classList.add('hold'); });
    card.addEventListener('pointerleave', () => { card.classList.remove('hold'); timer = setTimeout(dismiss, 3000); });
    stack.prepend(card);
    [...stack.children].slice(3).forEach((c) => c.remove());
    timer = setTimeout(dismiss, ms);
    // Chrome / phone notification when this page is in the background.
    // (Not when the server already sends this to the device: see push.js.)
    const pushed = window.TFUI.pushed && window.TFUI.pushed();
    if (!pushed && canChrome() && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
      try {
        const n = new Notification(title, { body, tag, icon: 'apple-touch-icon.png', badge: 'favicon.ico' });
        n.onclick = () => { window.focus(); n.close(); dismiss(); if (onClick) onClick(); };
      } catch (err) { /* some phones only allow notifications from a service worker */ }
    }
  }
  const chromeState = () => (canChrome() ? Notification.permission : 'unsupported');
  const askChrome = () => (canChrome() && Notification.permission === 'default' ? Notification.requestPermission() : Promise.resolve(chromeState()));

  // ── Jump to a place on the page and make it glow for a moment ──
  function spotlight(el, { block = 'center' } = {}) {
    if (!el) return;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block });
    el.classList.remove('spot');
    void el.offsetWidth; // restart the glow
    el.classList.add('spot');
    setTimeout(() => el.classList.remove('spot'), 2200);
  }

  // ── 🔔 Notification bell: a button with a count and a list; every item jumps to its place ──
  function bell(mount, { label = 'Notifications' } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'bell-wrap';
    wrap.innerHTML = `
      <button type="button" class="bell" aria-haspopup="true" aria-expanded="false" aria-label="${esc(label)}">🔔<span class="bell-n" hidden></span></button>
      <div class="bell-menu" role="menu" hidden></div>`;
    if (mount) mount.prepend(wrap);
    const btn = wrap.querySelector('.bell');
    const menu = wrap.querySelector('.bell-menu');
    let handlers = [];
    let onOpen = null;
    let last = { sections: [], count: 0 };
    const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
    function draw() {
      const { sections, count } = last;
      const badge = btn.querySelector('.bell-n');
      badge.hidden = !count;
      badge.textContent = count > 99 ? '99+' : String(count);
      btn.setAttribute('aria-label', count ? `${label}: ${count} new` : `${label}: nothing new`);
      btn.classList.toggle('ring', !!count);
      handlers = [];
      const body = sections.filter((s) => s.items.length).map((s) => `
        <div class="bell-h">${esc(s.title)}</div>${s.items.map((it) => {
          handlers.push(it.onClick);
          return `<button type="button" class="bell-item ${it.seen ? 'seen' : ''} ${it.tone ? `tone-${it.tone}` : ''}" role="menuitem" data-bi="${handlers.length - 1}">
            <span class="bell-ic" aria-hidden="true">${esc(it.icon || '•')}</span>
            <span class="bell-txt"><strong>${esc(it.title)}</strong>${it.sub ? `<span>${esc(it.sub)}</span>` : ''}</span><span class="bell-go" aria-hidden="true">›</span>
          </button>`;
        }).join('')}`).join('');
      const st = chromeState();
      const chrome = st === 'default' ? '<button type="button" class="bell-chrome" data-chrome>🔔 Turn on notifications</button>'
        : st === 'denied' ? '<p class="bell-note">Notifications are blocked — allow them in the site settings (🔒 in the address bar).</p>' : '';
      menu.innerHTML = `${body || '<p class="bell-empty">You are all caught up ✓</p>'}${chrome}`;
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = menu.hidden;
      menu.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      if (open && onOpen) onOpen();
    });
    document.addEventListener('click', (e) => { if (!wrap.contains(e.target)) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    menu.addEventListener('click', async (e) => {
      if (e.target.closest('[data-chrome]')) { e.stopPropagation(); await (window.TFPush ? window.TFPush.enable().then(() => toast('Notifications are on ✓')).catch((err) => toast(err.message, { tone: 'error', ms: 7000 })) : askChrome()); draw(); return; }
      const item = e.target.closest('[data-bi]');
      if (!item) return;
      close();
      const fn = handlers[Number(item.dataset.bi)];
      if (fn) fn();
    });
    return {
      set(sections, count) { last = { sections, count }; draw(); },
      onOpen(fn) { onOpen = fn; },
      close,
    };
  }

  // ── New version check: a page left open in a tab keeps running old code. Every few minutes (and when the
  //    tab comes back) compare this page's script versions with the live page; if they differ, offer Reload. ──
  const versions = (doc) => [...doc.querySelectorAll('script[src*="?v="], link[href*="?v="]')]
    .map((el) => el.getAttribute('src') || el.getAttribute('href')).filter((u) => !/^https?:/.test(u)).sort().join(' ');
  // Read once the whole page is parsed (this script loads before the page's other scripts).
  let mine = '';
  const readMine = () => { mine = versions(document); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', readMine); else readMine();
  let lastCheck = 0;
  let told = false;
  async function checkVersion() {
    if (told || !mine || Date.now() - lastCheck < 60000) return;
    lastCheck = Date.now();
    try {
      const res = await fetch(window.location.pathname, { cache: 'no-store' });
      if (!res.ok) return;
      const live = versions(new DOMParser().parseFromString(await res.text(), 'text/html'));
      if (live && live !== mine) {
        told = true;
        toast('A new version of this page is ready.', { tone: 'info', icon: '↻', sticky: true, action: { label: 'Reload', onClick: () => window.location.reload() } });
      }
    } catch (err) { /* offline — try later */ }
  }
  if (/^https?:$/.test(window.location.protocol)) {
    setInterval(() => { if (document.visibilityState === 'visible') checkVersion(); }, 5 * 60000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });
  }

  // Stars as liquid-fill spans: TFUI.starsHtml(4) → 4 filled, 1 empty.
  const starsHtml = (n, label = true) => `<span class="lstars"${label ? ` role="img" aria-label="${Number(n)} out of 5 stars"` : ''}>${[1, 2, 3, 4, 5].map((i) => `<span class="lstar ${i <= n ? 'on' : ''}" aria-hidden="true">★</span>`).join('')}</span>`;

  window.TFUI = {
    starsHtml, toast, hideToast: hide, confirm: confirmSplit, syncTabs: () => syncAll(false), notify, askChrome, chromeState, spotlight, bell };
})();
