// Mobile menu
const toggle = document.querySelector('.nav-toggle');
const links = document.querySelector('.nav-links');

toggle.addEventListener('click', () => {
  const open = links.classList.toggle('open');
  toggle.setAttribute('aria-expanded', open);
});

links.querySelectorAll('a').forEach((a) =>
  a.addEventListener('click', () => {
    links.classList.remove('open');
    toggle.setAttribute('aria-expanded', false);
  })
);

// Gallery lightbox
const lightbox = document.getElementById('lightbox');
const lbImg = lightbox.querySelector('img');

document.querySelectorAll('.gallery figure').forEach((fig) =>
  fig.addEventListener('click', () => {
    const img = fig.querySelector('img');
    lbImg.src = img.src;
    lbImg.alt = img.alt;
    lightbox.hidden = false;
  })
);

const closeLightbox = () => { lightbox.hidden = true; };
lightbox.addEventListener('click', (e) => { if (e.target !== lbImg) closeLightbox(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLightbox(); });

// Enquiry form -> WhatsApp
document.getElementById('enquiry').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  if (!f.name.value.trim()) {
    f.name.value = '';
    f.name.reportValidity();
    return;
  }
  const text =
    `Hi Tech Fusion,\n` +
    `Name: ${f.name.value.trim()}\n` +
    `Looking for: ${f.type.value}\n` +
    (f.msg.value.trim() ? `Details: ${f.msg.value.trim()}` : '');
  const url = `https://wa.me/919689633915?text=${encodeURIComponent(text)}`;
  window.open(url, '_blank', 'noopener');
  if (window.TFUI) {
    window.TFUI.toast(`Thanks ${f.name.value.trim().split(/\s+/)[0]}! WhatsApp is opening with your message — just press Send.`, {
      tone: 'ok', icon: '✓', ms: 7000, action: { label: 'Open WhatsApp', href: url },
    });
  }
});

// Quick picks on the enquiry form: one tap chooses what the visitor is looking for.
const enquiryForm = document.getElementById('enquiry');
const quickBtns = enquiryForm.querySelectorAll('[data-quick]');
const syncQuick = () => quickBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.quick === enquiryForm.type.value)));
quickBtns.forEach((b) => b.addEventListener('click', () => {
  enquiryForm.type.value = b.dataset.quick;
  syncQuick();
  (enquiryForm.name.value.trim() ? enquiryForm.msg : enquiryForm.name).focus();
}));
enquiryForm.type.addEventListener('change', syncQuick);
syncQuick();

// Student account: "My Projects" in the menu and the register buttons when logged in.
// Supabase keeps the session in localStorage under sb-<project>-auth-token, so this check
// needs no extra library on the home page. (Pages behind login check the session for real.)
(function accountLink() {
  let loggedIn = false;
  try {
    loggedIn = Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k));
  } catch (err) { /* storage blocked: treat as logged out */ }
  document.querySelectorAll('[data-guest]').forEach((el) => { el.hidden = loggedIn; });
  document.querySelectorAll('[data-member]').forEach((el) => { el.hidden = !loggedIn; });
  if (!loggedIn) return;
  const nav = document.getElementById('nav-account');
  let role = '';
  try { role = localStorage.getItem('tf-role') || ''; } catch (err) { /* storage blocked */ }
  const staff = role === 'admin' || role === 'superadmin';
  if (nav) { nav.textContent = staff ? 'Admin panel' : 'My Projects'; nav.href = staff ? 'admin.html' : 'dashboard.html'; }
})();

// Project filters
const projects = document.querySelectorAll('.project');
const projectsEmpty = document.querySelector('.projects-empty');

document.querySelectorAll('.filter').forEach((btn) =>
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter').forEach((b) => {
      b.classList.toggle('active', b === btn);
      b.setAttribute('aria-pressed', b === btn);
    });
    const cat = btn.dataset.filter;
    let shown = 0;
    projects.forEach((p) => {
      const match = cat === 'all' || p.dataset.cat.split(' ').includes(cat);
      p.hidden = !match;
      if (match) shown++;
    });
    projectsEmpty.hidden = shown > 0;
  })
);

// "Explore Tech" on a service card jumps to Projects with the matching filter on
document.querySelectorAll('.card-action[data-filter]').forEach((link) =>
  link.addEventListener('click', () => {
    const btn = document.querySelector(`.filter[data-filter="${link.dataset.filter}"]`);
    if (btn) btn.click();
    if (btn && window.TFUI) {
      const n = [...projects].filter((p) => !p.hidden).length;
      window.TFUI.toast(`Showing ${n} ${btn.dataset.filter === 'all' ? '' : `${btn.textContent.trim()} `}project${n === 1 ? '' : 's'}`, { tone: 'info', icon: '🔎', ms: 3500 });
    }
  })
);

// Menu: the section on screen gets a liquid highlight that flows along the menu as you scroll (ui.js draws it).
(function scrollSpy() {
  const links = [...document.querySelectorAll('.nav-links a[href^="#"]:not(.btn)')];
  const sections = links.map((a) => document.querySelector(a.getAttribute('href'))).filter(Boolean);
  if (!sections.length) return;
  let queued = false;
  const update = () => {
    queued = false;
    const line = window.innerHeight * 0.4;
    const passed = sections.filter((s) => s.getBoundingClientRect().top <= line);
    const current = passed.length && passed[passed.length - 1].getBoundingClientRect().bottom > 0 ? passed[passed.length - 1] : null;
    links.forEach((a) => {
      const on = current && a.getAttribute('href') === `#${current.id}`;
      if (on && a.getAttribute('aria-current') !== 'true') a.setAttribute('aria-current', 'true');
      if (!on && a.hasAttribute('aria-current')) a.removeAttribute('aria-current');
    });
  };
  window.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(update); } }, { passive: true });
  window.addEventListener('resize', update);
  update();
})();

// Floating WhatsApp button opens a quick dock of topics; each one starts a chat with the right first message.
(function whatsappDock() {
  const fab = document.querySelector('.wa-float');
  if (!fab) return;
  const topics = [
    ['🎓', 'Final-year project', 'Hi Tech Fusion, I want to discuss a final-year project.'],
    ['🔌', 'IoT / electronics', 'Hi Tech Fusion, I need an IoT / electronics project.'],
    ['💻', 'Web / app', 'Hi Tech Fusion, I need a web / app project.'],
    ['🤖', 'AI / ML', 'Hi Tech Fusion, I need an AI / ML project.'],
    ['📚', 'Training / internship', 'Hi Tech Fusion, I want details about training / internship.'],
    ['💬', 'Something else', 'Hi Tech Fusion, I have a question.'],
  ];
  const dock = document.createElement('div');
  dock.className = 'wa-dock';
  dock.id = 'wa-dock';
  dock.hidden = true;
  dock.setAttribute('role', 'menu');
  dock.setAttribute('aria-label', 'Chat on WhatsApp about');
  dock.innerHTML = topics.map(([icon, label, text], i) => `
    <a role="menuitem" style="--i:${i}" href="https://wa.me/919689633915?text=${encodeURIComponent(text)}" target="_blank" rel="noopener"><span aria-hidden="true">${icon}</span>${label}</a>`).join('');
  fab.after(dock);
  fab.setAttribute('aria-haspopup', 'menu');
  fab.setAttribute('aria-controls', 'wa-dock');
  fab.setAttribute('aria-expanded', 'false');
  const setOpen = (open) => {
    dock.hidden = !open;
    fab.setAttribute('aria-expanded', String(open));
    fab.classList.toggle('open', open);
  };
  fab.addEventListener('click', (e) => {
    e.preventDefault();
    setOpen(dock.hidden);
    if (!dock.hidden) dock.querySelector('a').focus({ preventScroll: true });
  });
  dock.addEventListener('click', (e) => { if (e.target.closest('a')) setTimeout(() => setOpen(false), 50); });
  document.addEventListener('click', (e) => { if (!dock.hidden && !dock.contains(e.target) && !fab.contains(e.target)) setOpen(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !dock.hidden) { setOpen(false); fab.focus(); } });
  window.addEventListener('scroll', () => { if (!dock.hidden && fab.classList.contains('wa-away')) setOpen(false); }, { passive: true });
})();

// Hide the floating WhatsApp button while a form's submit area is on screen
const waFloat = document.querySelector('.wa-float');
// (the whole enquiry form counts, so the button never covers its quick picks or Send button on small phones)
const submitButtons = document.querySelectorAll('#enquiry');
function updateWaFloat() {
  const onScreen = [...submitButtons].some((btn) => {
    const r = btn.getBoundingClientRect();
    return r.bottom > 0 && r.top < window.innerHeight;
  });
  waFloat.classList.toggle('wa-away', onScreen);
}
window.addEventListener('scroll', updateWaFloat, { passive: true });
window.addEventListener('resize', updateWaFloat);
updateWaFloat();

// Reveal on scroll (simple CSS fallback; motion-effects.js takes over when Motion is loaded)
const revealEls = window.TF_MOTION ? [] : document.querySelectorAll('.card, .stack-group, .steps li, .gallery figure, .section-head, .project');
revealEls.forEach((el) => el.classList.add('reveal'));

const io = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (entry.isIntersecting) {
      entry.target.classList.add('in');
      io.unobserve(entry.target);
    }
  });
}, { threshold: 0.12 });

revealEls.forEach((el) => io.observe(el));

document.getElementById('year').textContent = new Date().getFullYear();


// 3D Card Tilt on Hover
function init3DTilt() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!window.matchMedia('(pointer: fine)').matches) return;

  const tiltEls = document.querySelectorAll('[data-tilt]');
  tiltEls.forEach((el) => {
    let ticking = false;
    let rect = null;

    const onMouseEnter = () => {
      rect = el.getBoundingClientRect();
      el.style.transition = 'transform .1s ease-out';
    };

    const onMouseMove = (e) => {
      if (!rect) rect = el.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width - 0.5;
      const y = (e.clientY - rect.top) / rect.height - 0.5;
      if (!ticking) {
        requestAnimationFrame(() => {
          const rx = -y * 8;
          const ry = x * 8;
          el.style.transform = `perspective(900px) rotateX(${rx}deg) rotateY(${ry}deg) translateZ(6px)`;
          ticking = false;
        });
        ticking = true;
      }
    };

    const onMouseLeave = () => {
      rect = null;
      el.style.transition = 'transform .35s ease';
      el.style.transform = 'perspective(900px) rotateX(0deg) rotateY(0deg) translateZ(0px)';
    };

    el.addEventListener('mouseenter', onMouseEnter);
    el.addEventListener('mousemove', onMouseMove);
    el.addEventListener('mouseleave', onMouseLeave);
  });
}
init3DTilt();

// Interactive 3D Electronic Nodes Canvas in Hero
function initHero3DCanvas() {
  const canvas = document.getElementById('hero-3d-canvas');
  if (!canvas || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  let width = 0, height = 0;
  let isVisible = true;
  let mouse = { x: 0, y: 0, targetX: 0, targetY: 0 };

  const resize = () => {
    width = canvas.width = canvas.parentElement.offsetWidth;
    height = canvas.height = canvas.parentElement.offsetHeight;
  };
  window.addEventListener('resize', resize);
  resize();

  const nodeCount = 36;
  const nodes = [];
  for (let i = 0; i < nodeCount; i++) {
    nodes.push({
      x: (Math.random() - 0.5) * 550,
      y: (Math.random() - 0.5) * 450,
      z: (Math.random() - 0.5) * 450,
      vx: (Math.random() - 0.5) * 0.35,
      vy: (Math.random() - 0.5) * 0.35,
      vz: (Math.random() - 0.5) * 0.35,
      color: Math.random() > 0.45 ? '#ffd21f' : '#00e5ff',
      isChip: Math.random() > 0.65
    });
  }

  const heroSection = document.querySelector('.hero');
  if (heroSection) {
    heroSection.addEventListener('mousemove', (e) => {
      const r = heroSection.getBoundingClientRect();
      mouse.targetX = ((e.clientX - r.left) / r.width - 0.5) * 0.6;
      mouse.targetY = ((e.clientY - r.top) / r.height - 0.5) * 0.6;
    });
  }

  const obs = new IntersectionObserver(([entry]) => {
    isVisible = entry.isIntersecting;
  }, { threshold: 0.05 });
  obs.observe(heroSection);

  let rotX = 0, rotY = 0;

  function loop() {
    if (!isVisible) {
      requestAnimationFrame(loop);
      return;
    }

    ctx.clearRect(0, 0, width, height);

    mouse.x += (mouse.targetX - mouse.x) * 0.05;
    mouse.y += (mouse.targetY - mouse.y) * 0.05;

    rotY += 0.002 + mouse.x * 0.008;
    rotX += 0.001 - mouse.y * 0.008;

    const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
    const cosX = Math.cos(rotX), sinX = Math.sin(rotX);
    const fov = 420;
    const cx = width * 0.65;
    const cy = height * 0.48;

    const projected = [];

    for (let i = 0; i < nodeCount; i++) {
      const n = nodes[i];
      n.x += n.vx;
      n.y += n.vy;
      n.z += n.vz;

      if (n.x < -280 || n.x > 280) n.vx *= -1;
      if (n.y < -230 || n.y > 230) n.vy *= -1;
      if (n.z < -230 || n.z > 230) n.vz *= -1;

      const x1 = n.x * cosY - n.z * sinY;
      const z1 = n.z * cosY + n.x * sinY;
      const y1 = n.y * cosX - z1 * sinX;
      const z2 = z1 * cosX + n.y * sinX;

      const scale = fov / (fov + z2 + 300);
      const px = cx + x1 * scale;
      const py = cy + y1 * scale;
      const alpha = Math.max(0.08, Math.min(0.85, (z2 + 250) / 500));

      projected.push({ px, py, scale, alpha, color: n.color, isChip: n.isChip, z: z2 });
    }

    for (let i = 0; i < projected.length; i++) {
      for (let j = i + 1; j < projected.length; j++) {
        const p1 = projected[i];
        const p2 = projected[j];
        const dx = p1.px - p2.px;
        const dy = p1.py - p2.py;
        const dist = Math.sqrt(dx * dx + dy * dy);

        if (dist < 110) {
          const lineAlpha = (1 - dist / 110) * 0.22 * Math.min(p1.alpha, p2.alpha);
          ctx.beginPath();
          ctx.strokeStyle = p1.color === '#00e5ff'
            ? `rgba(0, 229, 255, ${lineAlpha})`
            : `rgba(255, 210, 31, ${lineAlpha})`;
          ctx.lineWidth = p1.isChip || p2.isChip ? 1.4 : 0.8;
          ctx.moveTo(p1.px, p1.py);
          ctx.lineTo(p2.px, p2.py);
          ctx.stroke();
        }
      }
    }

    for (let i = 0; i < projected.length; i++) {
      const p = projected[i];
      if (p.px < -20 || p.px > width + 20 || p.py < -20 || p.py > height + 20) continue;

      if (p.isChip) {
        const size = Math.max(3, 7 * p.scale);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = p.alpha;
        ctx.fillRect(p.px - size / 2, p.py - size / 2, size, size);
      } else {
        const r = Math.max(1.5, 3.5 * p.scale);
        ctx.beginPath();
        ctx.arc(p.px, p.py, r, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = p.alpha;
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    requestAnimationFrame(loop);
  }

  requestAnimationFrame(loop);
}
initHero3DCanvas();

// Festival greeting under the menu (Diwali, New Year): fireworks in the banner and over the page, until it is closed
function initGreeting(banner, inSeason, closedKey) {
  if (!banner || !inSeason) return;
  let dismissed = false;
  try { dismissed = sessionStorage.getItem(closedKey) === '1'; } catch (err) { /* storage blocked */ }
  if (dismissed) return;
  banner.hidden = false;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let stopPageFireworks = () => {};

  // Fireworks inside the banner
  const bannerFw = createFireworks(banner.querySelector('.diwali-canvas'), {
    sideBias: true,
    interval: [450, 1000],
    rays: [36, 56],
    radius: (w, h) => h * (Math.random() * 0.15 + 0.28),
    maxSparks: 700,
  });

  if (reduceMotion) {
    bannerFw.still([[0.15, 0.4], [0.85, 0.35]]);
  } else {
    stopPageFireworks = startPageFireworks();
    if ('IntersectionObserver' in window) {
      // banner fireworks only while the banner is on screen (saves phone battery)
      new IntersectionObserver(([entry]) => (entry.isIntersecting ? bannerFw.start() : bannerFw.stop())).observe(banner);
    } else {
      bannerFw.start();
    }
  }

  // Closing the greeting stops all fireworks for this visit
  banner.querySelector('.diwali-close').addEventListener('click', () => {
    bannerFw.stop();
    stopPageFireworks();
    banner.hidden = true;
    try { sessionStorage.setItem(closedKey, '1'); } catch (err) { /* storage blocked */ }
  });
}
initGreeting(document.getElementById('diwali'), isDiwaliSeason(), 'tf-diwali-closed');

// New Year: the digits of the year drop in one by one and confetti falls behind the greeting
function initNewYear(year = newYearToGreet()) {
  const banner = document.getElementById('newyear');
  if (!banner || !year) return;
  const yearBox = banner.querySelector('[data-ny-year]');
  yearBox.setAttribute('role', 'img');
  yearBox.setAttribute('aria-label', String(year));
  yearBox.replaceChildren(...[...String(year)].map((digit, i) => {
    const b = document.createElement('b');
    b.textContent = digit;
    b.style.animationDelay = `${0.25 + i * 0.16}s, ${1.4 + i * 0.16}s`;
    return b;
  }));
  const colours = ['#ffd21f', '#ffffff', '#ff6b9a', '#5eead4', '#ff8c42', '#a78bfa'];
  const pieces = window.innerWidth < 600 ? 18 : 40;
  banner.querySelector('.ny-confetti').replaceChildren(...Array.from({ length: pieces }, (_, i) => {
    const p = document.createElement('i');
    p.style.left = `calc((100% - 44px) * ${(i + Math.random()) / pieces})`;
    p.style.background = colours[i % colours.length];
    p.style.animationDuration = `${4 + Math.random() * 4}s`;
    p.style.animationDelay = `${-Math.random() * 8}s`;
    return p;
  }));
  initGreeting(banner, true, 'tf-newyear-closed');
}
initNewYear();
