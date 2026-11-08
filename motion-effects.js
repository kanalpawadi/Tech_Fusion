// Page animations with Motion (motion.dev — the plain-JavaScript version of Framer Motion).
// If the library didn't load, or the visitor prefers reduced motion, nothing here runs and
// script.js falls back to its simple CSS reveal.
(function () {
  const M = window.Motion;
  if (!M || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const { animate, inView, scroll, stagger, spring } = M;
  window.TF_MOTION = true; // tells script.js to skip its CSS reveal

  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const hide = (els) => els.forEach((el) => { el.style.opacity = '0'; });
  const springy = { type: spring, stiffness: 140, damping: 18 };

  // Safety net: if an animation stalls (slow phone, battery saver, background tab),
  // show the content anyway so nothing can stay invisible.
  const play = (els, keyframes, options) => {
    const list = Array.isArray(els) ? els : [els];
    try { animate(list, keyframes, options); } catch (err) { /* fall through to the safety net */ }
    setTimeout(() => list.forEach((el) => {
      if (parseFloat(getComputedStyle(el).opacity) < 0.99) {
        el.style.opacity = '1';
        el.style.transform = 'none';
      }
    }), 2500);
  };

  // 1. Hero entrance on page load
  const heroParts = $$('.hero-main > *');
  hide(heroParts);
  play(heroParts, { opacity: [0, 1], y: [36, 0] }, { delay: stagger(0.09, { startDelay: 0.1 }), duration: 0.7, ease: [0.22, 1, 0.36, 1] });
  const heroCard = document.querySelector('.hero-visual');
  if (heroCard) {
    heroCard.style.opacity = '0';
    play(heroCard, { opacity: [0, 1], scale: [0.88, 1], rotate: [-4, 0] }, { delay: 0.35, ...springy });
  }

  // 2. Section headings rise in as they scroll into view
  $$('.section-head').forEach((head) => {
    const parts = [...head.children];
    hide(parts);
    inView(head, () => {
      play(parts, { opacity: [0, 1], y: [28, 0] }, { delay: stagger(0.08), duration: 0.6, ease: [0.22, 1, 0.36, 1] });
    }, { margin: '0px 0px -10% 0px' });
  });

  // 3. Grids: items arrive one after another with a spring
  const groups = [
    ['.cards', '.card'],
    ['.stack-grid', '.stack-group'],
    ['.projects', '.project'],
    ['.steps', 'li'],
    ['.gallery', 'figure'],
    ['.ticks', 'li'],
    ['.contact-list', 'li'],
    ['.filters', '.filter'],
  ];
  groups.forEach(([containerSel, itemSel]) => {
    $$(containerSel).forEach((container) => {
      const items = $$(`:scope > ${itemSel}`, container);
      if (!items.length) return;
      hide(items);
      inView(container, () => {
        play(items, { opacity: [0, 1], y: [40, 0], scale: [0.96, 1] }, { delay: stagger(0.06), ...springy });
      }, { margin: '0px 0px -8% 0px' });
    });
  });

  // 4. Single blocks that fade up: training photos, review, enquiry and registration forms, map
  $$('.split-media img, .review, .enquiry, .register, .map, .prototype-card').forEach((el) => {
    el.style.opacity = '0';
    inView(el, () => {
      play(el, { opacity: [0, 1], y: [50, 0] }, { duration: 0.75, ease: [0.22, 1, 0.36, 1] });
    }, { margin: '0px 0px -8% 0px' });
  });

  // 5. Scroll progress bar along the top of the page
  const bar = document.createElement('div');
  bar.className = 'scroll-progress';
  bar.setAttribute('aria-hidden', 'true');
  document.body.appendChild(bar);
  scroll(animate(bar, { scaleX: [0, 1] }, { ease: 'linear' }));

  // 6. Buttons: springy press feedback
  $$('.btn, .filter, .card-action').forEach((btn) => {
    btn.addEventListener('pointerdown', () => animate(btn, { scale: 0.94 }, { duration: 0.12 }));
    const release = () => animate(btn, { scale: 1 }, { type: spring, stiffness: 500, damping: 15 });
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointerleave', release);
  });
})();
