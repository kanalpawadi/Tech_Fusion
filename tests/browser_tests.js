// In-browser component tests for the Tech Fusion site.
// Usage: serve the project, open the page, then run:
//   await import('/tests/browser_tests.js').then(m => m.run())
// Yields to the event loop without setTimeout, which is throttled in hidden tabs.
const wait = () => new Promise((r) => {
  const c = new MessageChannel();
  c.port1.onmessage = () => r();
  c.port2.postMessage(0);
});
// Waits for an image to finish loading (decode() can hang in hidden tabs).
const loaded = (img) => (img.complete ? Promise.resolve() : new Promise((r) => { img.onload = img.onerror = r; }));
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

export async function run() {
  const results = [];
  const check = (group, name, ok, detail = '') => results.push({ group, name, ok: !!ok, detail: ok ? '' : String(detail) });
  const isVisible = (el) => {
    if (!el) return false;
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
  };
  const errors = [];
  const onErr = (e) => errors.push(e.message);
  window.addEventListener('error', onErr);

  // Capture window.open calls instead of opening tabs
  const opened = [];
  const realOpen = window.open;
  window.open = (url) => { opened.push(url); return null; };

  const w = innerWidth;
  const mobile = w <= 760;

  // ---------- Header ----------
  const nav = $('.nav');
  check('Header', 'header is sticky', getComputedStyle(nav).position === 'sticky');
  check('Header', 'logo visible and links to #top', isVisible($('.nav .logo')) && $('.nav .logo').getAttribute('href') === '#top');
  const navLinks = $$('.nav-links a');
  check('Header', '7 nav links present', navLinks.length === 7, navLinks.length);
  check('Header', 'Student Login link -> login.html or dashboard.html', /^(login|dashboard)\.html/.test($('#nav-account').getAttribute('href')));
  for (const a of navLinks.filter((a) => a.hash)) {
    check('Header', `nav link ${a.hash} has target section`, document.querySelector(a.hash));
  }
  check('Header', 'Register Project button -> #register', $('.nav-links .btn').hash === '#register');

  const toggle = $('.nav-toggle');
  if (mobile) {
    check('Mobile menu', 'hamburger visible on phone', isVisible(toggle));
    check('Mobile menu', 'menu hidden initially', !isVisible($('.nav-links')));
    toggle.click(); await wait(100);
    check('Mobile menu', 'menu opens on tap', isVisible($('.nav-links')));
    check('Mobile menu', 'aria-expanded=true when open', toggle.getAttribute('aria-expanded') === 'true');
    navLinks[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await wait(100);
    check('Mobile menu', 'menu closes after choosing a link', !isVisible($('.nav-links')));
    check('Mobile menu', 'aria-expanded=false when closed', toggle.getAttribute('aria-expanded') === 'false');
    toggle.click(); await wait(50); toggle.click(); await wait(50);
    check('Mobile menu', 'toggle closes menu on second tap', !isVisible($('.nav-links')));
  } else {
    check('Header', 'hamburger hidden on desktop', !isVisible(toggle));
    check('Header', 'nav links visible on desktop', navLinks.every(isVisible));
  }

  // ---------- New Year banner ----------
  const ny = $('#newyear');
  if (ny) {
    check('New Year', 'season: 31 Dec greets the next year', newYearToGreet(new Date('2026-12-31T00:00:00')) === 2027);
    check('New Year', 'season: on until the end of 7 Jan', newYearToGreet(new Date('2027-01-07T23:59:00')) === 2027);
    check('New Year', 'season: off on 30 Dec and 8 Jan', !newYearToGreet(new Date('2026-12-30T23:59:00')) && !newYearToGreet(new Date('2027-01-08T00:00:01')));
    check('New Year', 'season: works again next year', newYearToGreet(new Date('2028-01-01T10:00:00')) === 2028);
    let nyClosed = false; try { nyClosed = sessionStorage.getItem('tf-newyear-closed') === '1'; } catch {}
    const nyShow = newYearToGreet() > 0 && !nyClosed;
    check('New Year', `banner ${nyShow ? 'shown' : 'hidden'} today as expected`, isVisible(ny) === nyShow);
    if (nyShow) {
      check('New Year', 'greets the right year', ny.querySelector('.diwali-title').textContent.trim() === `Happy New Year ${newYearToGreet()}`);
      check('New Year', 'whole-page fireworks never block taps', $('.site-fireworks') && getComputedStyle($('.site-fireworks')).pointerEvents === 'none');
      const x = ny.querySelector('.diwali-close');
      check('New Year', 'close button labelled and tappable', x.getAttribute('aria-label') && x.offsetWidth >= 44 && x.offsetHeight >= 44);
      x.click(); await wait();
      check('New Year', 'closing hides the banner and the page fireworks', !isVisible(ny) && !$('.site-fireworks'));
      try { sessionStorage.removeItem('tf-newyear-closed'); } catch {}
      ny.hidden = false;
    }
  }

  // ---------- Diwali banner ----------
  const dw = $('#diwali');
  if (dw) {
    check('Diwali', 'season check: on during festival', isDiwaliSeason(new Date('2026-11-08T20:00:00')) === true);
    check('Diwali', 'season check: on until end of 15 Nov', isDiwaliSeason(new Date('2026-11-15T23:59:00')) === true);
    check('Diwali', 'season check: off from 16 Nov', isDiwaliSeason(new Date('2026-11-16T00:00:01')) === false);
    const shouldShow = isDiwaliSeason() && (() => { try { return sessionStorage.getItem('tf-diwali-closed') !== '1'; } catch { return true; } })();
    check('Diwali', `banner ${shouldShow ? 'shown' : 'hidden'} today as expected`, isVisible(dw) === shouldShow);
    if (shouldShow) {
      check('Diwali', 'greeting text', dw.textContent.includes('Happy') && dw.textContent.includes('Diwali') && dw.textContent.includes('शुभ दीपावली') && dw.textContent.includes('Team Tech Fusion'));
      const cv = dw.querySelector('canvas');
      check('Diwali', 'fireworks canvas covers the banner, not stretched', cv && Math.abs(cv.getBoundingClientRect().height - dw.clientHeight) < 1 && Math.abs(cv.height / cv.getBoundingClientRect().height - cv.width / cv.getBoundingClientRect().width) < 0.05 && cv.width > 0);
      check('Diwali', 'canvas hidden from screen readers', cv.getAttribute('aria-hidden') === 'true');
      check('Diwali', 'banner sits right under the menu', dw.previousElementSibling === $('.nav'));
      check('Diwali', 'title is large and white/gold', parseFloat(getComputedStyle($('.diwali-title')).fontSize) >= 30);
      const layer = $('.site-fireworks');
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      check('Diwali', 'whole-page fireworks layer present', !!layer);
      if (layer) {
        const ls = getComputedStyle(layer);
        check('Diwali', 'page fireworks never block taps or clicks', ls.pointerEvents === 'none');
        check('Diwali', 'page fireworks cover the screen, not stretched', ls.position === 'fixed' && Math.abs(layer.getBoundingClientRect().width - document.documentElement.clientWidth) < 2 && Math.abs(layer.width / layer.getBoundingClientRect().width - layer.height / layer.getBoundingClientRect().height) < 0.05);
        check('Diwali', 'page fireworks sit under menu, WhatsApp button and photo viewer', +ls.zIndex < +getComputedStyle($('.nav')).zIndex && +ls.zIndex < +getComputedStyle($('.wa-float')).zIndex && +ls.zIndex < +getComputedStyle($('#lightbox')).zIndex);
        check('Diwali', 'page fireworks hidden from screen readers', layer.getAttribute('aria-hidden') === 'true');
        const mid = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
        check('Diwali', 'taps reach the page through the fireworks', mid && mid !== layer);
      }
      void reduce;
      const close = dw.querySelector('.diwali-close');
      check('Diwali', 'close button labelled and tappable', close.getAttribute('aria-label') && close.offsetWidth >= 44 && close.offsetHeight >= 44);
      close.click(); await wait();
      let stored = null; try { stored = sessionStorage.getItem('tf-diwali-closed'); } catch {}
      check('Diwali', 'close button hides the banner', !isVisible(dw));
      check('Diwali', 'stays closed while browsing (session)', stored === '1');
      check('Diwali', 'closing also removes the page fireworks', !$('.site-fireworks'));
      // put it back for the rest of the tests / the visitor
      try { sessionStorage.removeItem('tf-diwali-closed'); } catch {}
      dw.hidden = false;
    }
  }

  // ---------- Hero ----------
  const hero = $('.hero');
  check('Hero', 'heading text', $('.hero h1').textContent.includes('Turning ideas into'));
  const bg = getComputedStyle($('.hero-bg')).backgroundImage;
  check('Hero', 'background photo set', bg.includes('photo-01.jpg'), bg);
  const bgImg = new Image(); bgImg.src = 'assets/photos/photo-01.jpg'; await loaded(bgImg);
  check('Hero', 'background photo loads', bgImg.naturalWidth > 0);
  const [waBtn, exploreBtn] = $$('.hero-cta a');
  check('Hero', 'WhatsApp button -> wa.me with message', /^https:\/\/wa\.me\/919689633915\?text=/.test(waBtn.href), waBtn.href);
  check('Hero', 'WhatsApp opens new tab safely', waBtn.target === '_blank' && waBtn.rel.includes('noopener'));
  check('Hero', 'Explore button -> #services', exploreBtn.hash === '#services');
  check('Hero', '3 badges (rating, stacks, hours)', $$('.hero-badges li').length === 3);
  check('Hero', 'text readable over photo (white on dark)', getComputedStyle($('.hero h1')).color === 'rgb(255, 255, 255)');
  check('Hero', 'yellow highlight on "reality."', getComputedStyle($('.hero h1 .hl')).color === 'rgb(255, 210, 31)');

  // ---------- Marquee strip ----------
  const track = $('.strip-track');
  check('Strip', 'marquee animates', getComputedStyle(track).animationName === 'scroll' || matchMedia('(prefers-reduced-motion: reduce)').matches);
  check('Strip', 'covers ML / DL / Gen AI', ['Machine Learning', 'Deep Learning', 'Generative AI'].every((t) => track.textContent.includes(t)));
  check('Strip', 'does not cause page to scroll sideways', document.documentElement.scrollWidth <= innerWidth);

  // ---------- Services ----------
  const cards = $$('#services .card');
  check('Services', '9 service cards', cards.length === 9, cards.length);
  const titles = cards.map((c) => c.querySelector('h3').textContent);
  for (const t of ['Electronics', 'IoT', 'Software', 'Machine Learning', 'Generative AI', 'Industry', 'B.Tech', 'Training', 'School']) {
    check('Services', `card for "${t}"`, titles.some((x) => x.includes(t)));
  }
  check('Services', 'every card has icon, title, text', cards.every((c) => c.querySelector('svg') && c.querySelector('h3') && c.querySelector('p').textContent.length > 20));
  const featured = $('.card-featured');
  check('Services', 'Gen AI card is black with "New" tag', getComputedStyle(featured).backgroundColor === 'rgb(11, 11, 11)' && featured.querySelector('.tag'));

  // Service card links ("Explore Tech" / "See Training" / "See Workshops")
  const cardLinks = cards.map((c) => c.querySelector('a.card-action'));
  check('Service links', 'every service card has a link', cardLinks.every(Boolean), cardLinks.filter((l) => !l).length + ' missing');
  check('Service links', 'every link goes to a real section', cardLinks.every((l) => l && document.querySelector(l.hash)));
  check('Service links', 'every link has a descriptive label', cardLinks.every((l) => l && /: .{4,}/.test(l.getAttribute('aria-label') || '')));
  const expectFilter = { 'Electronics': 'iot', 'IoT': 'iot', 'Software': 'web', 'Machine Learning': 'ai', 'Generative AI': 'genai', 'Industry': 'all', 'B.Tech': 'all' };
  for (const [title, flt] of Object.entries(expectFilter)) {
    const card = cards.find((c) => c.querySelector('h3').textContent.includes(title));
    const link = card && card.querySelector('a.card-action');
    if (!link) { check('Service links', `${title} link exists`, false); continue; }
    if (flt !== 'all') document.querySelector('.filter[data-filter="all"]').click();
    else document.querySelector('.filter[data-filter="genai"]').click();
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const active = document.querySelector('.filter.active');
    const shown = [...document.querySelectorAll('.project')].filter((p) => !p.hidden);
    check('Service links', `"${title}" opens Projects filtered to ${flt}`, link.hash === '#projects' && active && active.dataset.filter === flt && shown.length > 0 && shown.every((p) => flt === 'all' || p.dataset.cat.split(' ').includes(flt)), `active: ${active && active.dataset.filter}, shown: ${shown.length}`);
  }
  check('Service links', 'Training card -> #training', cards.find((c) => c.querySelector('h3').textContent.includes('Training')).querySelector('a.card-action').hash === '#training');
  check('Service links', 'STEM card -> #gallery', cards.find((c) => c.querySelector('h3').textContent.includes('STEM')).querySelector('a.card-action').hash === '#gallery');
  document.querySelector('.filter[data-filter="all"]').click();
  history.replaceState(null, '', location.pathname + location.search);

  // ---------- Tech stack ----------
  const groups = $$('.stack-group');
  check('Tech stack', '6 stack groups', groups.length === 6, groups.length);
  check('Tech stack', 'every group has chips', groups.every((g) => g.querySelectorAll('.chips li').length >= 5));
  const chipText = $$('.chips li').map((c) => c.textContent);
  for (const t of ['React', 'Node.js', 'Django', 'TensorFlow', 'PyTorch', 'LangChain', 'RAG', 'Arduino', 'Flutter']) {
    check('Tech stack', `lists ${t}`, chipText.some((c) => c.includes(t)));
  }
  check('Tech stack', 'no duplicate chips in a group', groups.every((g) => {
    const items = [...g.querySelectorAll('li')].map((l) => l.textContent);
    return new Set(items).size === items.length;
  }));

  // ---------- Projects ----------
  const projectCards = $$('.project');
  check('Projects', '16 project cards', projectCards.length === 16, projectCards.length);
  for (const t of ['RV Fitness', 'Rising Sun', 'Sunbeam']) {
    check('Projects', `removed: ${t}`, !projectCards.some((p) => p.textContent.includes(t)));
  }
  check('Projects', 'all shown by default', projectCards.every((p) => !p.hidden));
  for (const t of ['AgroIntel', 'AI Personal Mentor', 'Amazon Review', 'Chicks', 'Demand IQ', 'Fruit Classification', 'Gas', 'Health', 'MediLing', 'Mess Tracker', 'Paraphrasing', 'Pothole', 'School Bus', 'Streetlight', 'Water', 'Portfolio']) {
    check('Projects', `card: ${t}`, projectCards.some((p) => p.querySelector('h3').textContent.includes(t)));
  }
  check('Projects', 'every card has category, title, text, tech', projectCards.every((p) =>
    p.querySelector('.project-cat') && p.querySelector('h3') && p.querySelector('p').textContent.length > 30 && p.querySelectorAll('.project-tech li').length >= 3));
  const filterBtns = $$('.filter');
  for (const btn of filterBtns) {
    btn.click(); await wait();
    const cat = btn.dataset.filter;
    const shown = projectCards.filter((p) => !p.hidden);
    const expected = projectCards.filter((p) => cat === 'all' || p.dataset.cat.split(' ').includes(cat));
    check('Projects', `filter "${btn.textContent}" shows ${expected.length}`, shown.length === expected.length && shown.length > 0 && shown.every((p) => expected.includes(p)), `${shown.length} shown`);
    check('Projects', `filter "${btn.textContent}" marked active`, btn.classList.contains('active') && btn.getAttribute('aria-pressed') === 'true' && filterBtns.filter((b) => b.classList.contains('active')).length === 1);
    check('Projects', `hidden cards really hidden (${btn.dataset.filter})`, projectCards.filter((p) => p.hidden).every((p) => !isVisible(p)));
  }
  check('Projects', 'Gen AI filter shows Gen AI projects only', (() => {
    filterBtns.find((b) => b.dataset.filter === 'genai').click();
    return projectCards.filter((p) => !p.hidden).every((p) => p.dataset.cat.includes('genai'));
  })());
  check('Projects', '"no projects" message stays hidden', $('.projects-empty').hidden);
  filterBtns[0].click(); await wait();
  check('Projects', '"All" restores every card', projectCards.every((p) => !p.hidden));
  check('Projects', 'CTA links to registration', $('#projects .center a').hash === '#register');

  // ---------- Register (log in first) ----------
  const gate = $('#reg-gate');
  const loggedIn = Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k));
  check('Register', 'no project form on the home page (login comes first)', !$('#register-form'));
  check('Register', 'login step box visible', isVisible(gate));
  check('Register', '3 steps shown', $$('#reg-gate .reg-gate-steps li').length === 3);
  const guest = $('#reg-gate [data-guest]');
  const member = $('#reg-gate [data-member]');
  if (!loggedIn) {
    check('Register', 'logged out: login buttons shown', isVisible(guest) && !isVisible(member));
    const [loginBtn, signupBtn] = guest.querySelectorAll('a');
    check('Register', 'login button -> login.html?next=register', loginBtn.getAttribute('href') === 'login.html?next=register');
    check('Register', 'sign-up button -> sign-up then register', signupBtn.getAttribute('href') === 'login.html?mode=signup&next=register');
  } else {
    check('Register', 'logged in: register buttons shown', isVisible(member) && !isVisible(guest));
    check('Register', 'register button -> dashboard.html?new=1', member.querySelector('a').getAttribute('href') === 'dashboard.html?new=1');
  }

  // ---------- Process ----------
  const steps = $$('.steps li');
  check('Process', '5 steps numbered 01–05', steps.length === 5 && steps.every((s, i) => s.querySelector('.step-num').textContent === `0${i + 1}`));

  // ---------- Training ----------
  const tImgs = $$('#training img');
  for (const img of tImgs) { img.loading = 'eager'; await loaded(img); }
  check('Training', '2 training photos load', tImgs.length === 2 && tImgs.every((i) => i.naturalWidth > 0));
  check('Training', '5 bullet points', $$('.ticks li').length === 5);
  check('Training', 'mentions ML/DL/Gen AI track', $('.ticks').textContent.includes('Gen AI'));
  check('Training', 'enquiry button -> WhatsApp', /wa\.me\/919689633915/.test($('#training .btn').href));

  // ---------- Gallery ----------
  const figs = $$('.gallery figure');
  check('Gallery', '15 photos', figs.length === 15, figs.length);
  check('Gallery', 'new college photos included', ['photo-11.jpg', 'photo-12.jpg'].every((n) => figs.some((f) => f.querySelector('img').src.endsWith(n))));
  const gImgs = figs.map((f) => f.querySelector('img'));
  for (const img of gImgs) { img.loading = 'eager'; }
  await Promise.all(gImgs.map(loaded));
  const broken = gImgs.filter((i) => !i.naturalWidth).map((i) => i.getAttribute('src'));
  check('Gallery', 'all gallery photos load', !broken.length, broken.join(', '));
  check('Gallery', 'photos fill their tiles (object-fit: cover)', gImgs.every((i) => getComputedStyle(i).objectFit === 'cover'));

  const lb = $('#lightbox');
  check('Lightbox', 'hidden by default', lb.hidden && !isVisible(lb));
  figs[2].click(); await wait(100);
  check('Lightbox', 'opens when a photo is clicked', !lb.hidden && isVisible(lb));
  check('Lightbox', 'shows the clicked photo', lb.querySelector('img').src === gImgs[2].src);
  check('Lightbox', 'copies alt text', lb.querySelector('img').alt === gImgs[2].alt);
  lb.querySelector('img').click(); await wait(50);
  check('Lightbox', 'stays open when clicking the photo itself', !lb.hidden);
  lb.querySelector('.lb-close').click(); await wait(50);
  check('Lightbox', 'closes with × button', lb.hidden);
  figs[0].click(); await wait(50);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await wait(50);
  check('Lightbox', 'closes with Escape key', lb.hidden);
  figs[5].click(); await wait(50);
  lb.dispatchEvent(new MouseEvent('click', { bubbles: true })); await wait(50);
  check('Lightbox', 'closes when clicking dark background', lb.hidden);
  check('Gallery', 'Instagram button link', $('#gallery .btn').href.startsWith('https://www.instagram.com/tech_fusion_pvt'));

  // ---------- Review ----------
  check('Review', '5 stars shown', $('.stars').textContent.trim() === '★★★★★');
  check('Review', 'quote and reviewer name', $('.review blockquote').textContent.includes('Arduino/ESP32') && $('.review-by').textContent.includes('Onkar Patil'));

  // ---------- Contact ----------
  const contactText = $('.contact-list').textContent;
  check('Contact', 'office phone number only', contactText.includes('96896 33915') && !contactText.includes('75071'));
  check('Contact', 'address with PIN 416115', contactText.includes('Ichalkaranji') && contactText.includes('416115'));
  check('Contact', 'hours 9 am – 9 pm', contactText.includes('9:00 am – 9:00 pm'));
  check('Contact', 'Get Directions -> Google Maps place', $('#contact .btn-outline').href.includes('google.com/maps/place/Tech_Fusion'));
  const map = $('.map iframe');
  check('Map', 'map iframe points at shop coordinates', map.src.includes('16.6847592,74.4734028'));
  check('Map', 'map has a title for screen readers', !!map.title);
  check('Map', 'map is visible with height', map.getBoundingClientRect().height >= 300);

  // ---------- Enquiry form ----------
  const form = $('#enquiry');
  const nameInput = form.elements.name;
  form.reset();
  check('Form', 'empty name is invalid', !form.checkValidity());
  check('Form', '8 project types in dropdown', form.elements.type.options.length === 8);
  opened.length = 0;
  nameInput.value = 'Test Student';
  form.elements.type.value = 'Generative AI project';
  form.elements.msg.value = 'Chatbot using RAG & PDFs, due 15/12';
  form.requestSubmit(); await wait(50);
  const sent = opened[0] || '';
  const text = decodeURIComponent((sent.split('text=')[1] || ''));
  check('Form', 'submit opens WhatsApp to 919689633915', sent.startsWith('https://wa.me/919689633915?text='), sent);
  check('Form', 'message includes name', text.includes('Name: Test Student'), text);
  check('Form', 'message includes chosen project type', text.includes('Looking for: Generative AI project'), text);
  check('Form', 'special characters (& /) survive encoding', text.includes('RAG & PDFs, due 15/12'), text);
  opened.length = 0;
  form.elements.msg.value = '';
  form.requestSubmit(); await wait(50);
  check('Form', 'details are optional', opened.length === 1 && !decodeURIComponent(opened[0]).includes('Details:'));
  opened.length = 0;
  nameInput.value = '   ';
  form.requestSubmit(); await wait(50);
  check('Form', 'name of only spaces is rejected', opened.length === 0, 'form was sent with a blank name');
  form.reset();

  // ---------- Footer & floating button ----------
  check('Footer', 'year is current', $('#year').textContent === String(new Date().getFullYear()));
  check('Footer', 'logo links to top', $('.footer .logo').getAttribute('href') === '#top');
  const fab = $('.wa-float');
  check('WhatsApp button', 'fixed in bottom-right corner', getComputedStyle(fab).position === 'fixed' && fab.getBoundingClientRect().right <= innerWidth);
  check('WhatsApp button', 'links to WhatsApp', fab.href === 'https://wa.me/919689633915');
  check('WhatsApp button', 'has accessible label', !!fab.getAttribute('aria-label'));
  check('WhatsApp button', 'tap target at least 44px', fab.offsetWidth >= 44);

  // ---------- Scroll reveal ----------
  const reveals = $$('.reveal');
  if (window.TF_MOTION) {
    check('Animation', 'Motion library loaded', typeof (window.Motion && window.Motion.animate) === 'function');
    check('Animation', 'scroll progress bar present and click-through', $('.scroll-progress') && getComputedStyle($('.scroll-progress')).pointerEvents === 'none');
    check('Animation', 'old CSS reveal not used with Motion', reveals.length === 0, reveals.length);
  } else {
    check('Animation', 'CSS reveal applied to sections (Motion unavailable)', reveals.length > 30, reveals.length);
  }

  // ---------- Layout ----------
  check('Layout', `no sideways scroll at ${w}px`, document.documentElement.scrollWidth <= innerWidth, document.documentElement.scrollWidth);
  // .filters is an intentional sideways-scrolling row on phones
  const offenders = $$('body *').filter((e) => !e.closest('.strip, .lightbox, .filters') && isVisible(e) && e.getBoundingClientRect().right > innerWidth + 1);
  check('Layout', 'no element overflows the screen', !offenders.length, offenders.slice(0, 5).map((e) => e.className || e.tagName).join(', '));
  const smallTaps = $$('a, button').filter((e) => isVisible(e) && !e.closest('.contact-list') && e.getBoundingClientRect().height < 32);
  check('Layout', 'buttons/links are big enough to tap', !smallTaps.length, smallTaps.map((e) => e.textContent.trim().slice(0, 20) || e.className).join(' | '));
  const fontSmall = $$('p, li, a, label').filter((e) => isVisible(e) && parseFloat(getComputedStyle(e).fontSize) < 12);
  check('Layout', 'no text smaller than 12px', !fontSmall.length, fontSmall.slice(0, 5).map((e) => e.textContent.trim().slice(0, 20)).join(' | '));
  check('Fonts', 'Space Grotesk loaded', document.fonts.check('700 16px "Space Grotesk"'));
  check('Fonts', 'Inter loaded', document.fonts.check('400 16px Inter'));

  check('Console', 'no JavaScript errors', !errors.length, errors.join('; '));

  window.open = realOpen;
  window.removeEventListener('error', onErr);
  const failed = results.filter((r) => !r.ok);
  return { width: w, passed: results.length - failed.length, total: results.length, failed };
}

// Tests for invoice.html. Open invoice.html (with or without a booking in the hash), then:
//   await import('/tests/browser_tests.js?v=' + Date.now()).then(m => m.runInvoicePage())
export async function runInvoicePage() {
  const results = [];
  const check = (group, name, ok, detail = '') => results.push({ group, name, ok: !!ok, detail: ok ? '' : String(detail) });
  const T = window.TFInvoice;
  const live = new URLSearchParams(location.search).get('ref');
  const hasBooking = location.hash.length > 1 || !!(live && $('.tfi'));

  if (!hasBooking) {
    check('Invoice page', 'shows "not found" without a booking', !$('#missing').hidden);
    check('Invoice page', 'hides toolbar without a booking', $('#bar').hidden);
    check('Invoice page', 'offers link to My Projects', $('#missing a').getAttribute('href') === 'dashboard.html');
  } else {
    const b = live ? { id: live, projectName: $('.tfi') ? ($('.tfi').dataset.project || '') : '' } : T.decode(location.hash.slice(1));
    const title = ($('.tfi-title') || {}).textContent || '';
    check('Invoice page', 'renders the document', !!$('.tfi') && $('.tfi').textContent.includes(b.id));
    check('Invoice page', 'page title has booking ID', document.title.includes(b.id));
    check('Invoice page', 'success banner with booking ID', !$('#success').hidden && $('#success-msg').textContent.includes(b.id));
    check('Invoice page', 'toolbar visible', !$('#bar').hidden);
    check('Invoice page', 'has Tech Fusion logo and seal', !!$('.tfi svg') && $('.tfi').textContent.includes('OFFICIAL'));
    check('Invoice page', 'document type is shown', ['BOOKING CONFIRMATION', 'QUOTATION', 'PAYMENT RECEIPT', 'FINAL BILL'].some((t) => $('.tfi').textContent.includes(t)), title);
    check('Invoice page', 'footer shows business email', $('.tfi-foot').textContent.includes('techfusionteamwork@gmail.com'));
    check('Invoice page', 'Back link goes to site, My Projects or admin', /^(index\.html|dashboard\.html|admin\.html\?id=.+)$/.test($('#back').getAttribute('href')), $('#back').getAttribute('href'));
    const wa = $('#whatsapp').href;
    check('Invoice page', 'WhatsApp button -> 919689633915 with booking ID', wa.startsWith('https://wa.me/919689633915?text=') && decodeURIComponent(wa).includes(b.id));
    check('Invoice page', 'WhatsApp opens new tab safely', $('#whatsapp').target === '_blank' && $('#whatsapp').rel.includes('noopener'));

    // Download button builds a self-contained HTML file named after the booking
    const realClick = HTMLAnchorElement.prototype.click;
    let got = null;
    HTMLAnchorElement.prototype.click = function () { got = { name: this.download, href: this.href }; };
    $('#download').click();
    HTMLAnchorElement.prototype.click = realClick;
    check('Invoice page', 'Download creates TechFusion-<Document>-<ID>.html', got && /^TechFusion-(Booking-Confirmation|Quotation|Payment-Receipt|Final-Bill)-/.test(got.name) && got.name.endsWith(`-${b.id}.html`), got && got.name);
    if (got) {
      const text = await (await fetch(got.href)).text().catch(() => '');
      check('Invoice page', 'downloaded file is a full document', text.startsWith('<!DOCTYPE html>') && text.includes(b.id) && text.includes('OFFICIAL'));
    }

    const realPrint = window.print;
    let printed = false;
    window.print = () => { printed = true; };
    $('#print').click();
    window.print = realPrint;
    check('Invoice page', 'Print / Save PDF opens print dialog', printed);
    check('Invoice page', 'toolbar hidden when printing', [...document.styleSheets].some((s) => { try { return [...s.cssRules].some((r) => r.media && r.media.mediaText === 'print' && r.cssText.includes('.bar')); } catch { return false; } }));
    check('Invoice page', 'no sideways scroll', document.documentElement.scrollWidth <= innerWidth, document.documentElement.scrollWidth);
  }

  const failed = results.filter((r) => !r.ok);
  return { width: innerWidth, passed: results.length - failed.length, total: results.length, failed };
}
