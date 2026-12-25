/**
 * Motion helpers: small effects shared by the screens. They only decorate what app.js already
 * rendered, so text, state and layout are correct even when nothing moves (Reduce Motion).
 */
(function () {
  'use strict';

  function reduced() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  /** Runs a one-off CSS animation class and takes it off again. */
  function play(el, cls, ms) {
    if (!el || reduced()) return;
    el.classList.remove(cls);
    void el.offsetWidth; // restart when it is already running
    el.classList.add(cls);
    setTimeout(function () { el.classList.remove(cls); }, ms);
  }

  function shake(el) { play(el, 'm-shake', 320); }
  function pulse(el) { play(el, 'm-pulse', 320); }

  /**
   * Changes a number so its digits roll: up when it grew, down when it shrank. The old digit is
   * only drawn (data-old), so textContent is the new number from the first frame.
   */
  function roll(el, text) {
    if (!el) return;
    text = String(text);
    var old = el.textContent;
    if (old === text) return;
    clearTimeout(el._rollTimer);
    el.textContent = text;
    var from = toNumber(old);
    var to = toNumber(text);
    if (reduced() || isNaN(from) || isNaN(to) || from === to) return;
    var up = to > from;
    el.textContent = '';
    var pad = text.length - old.length; // line the digits up on the right, where the cents are
    var step = 0;
    for (var i = text.length - 1; i >= 0; i--) {
      var was = old.charAt(i - pad);
      var ch = text.charAt(i);
      if (was === ch || !/\d/.test(ch)) { el.insertBefore(document.createTextNode(ch), el.firstChild); continue; }
      var cell = document.createElement('span');
      cell.className = 'm-roll';
      var inner = document.createElement('span');
      inner.className = up ? 'm-roll-up' : 'm-roll-down';
      inner.dataset.old = /\d/.test(was) ? was : '';
      inner.style.animationDelay = Math.min(step++ * 30, 150) + 'ms';
      inner.textContent = ch;
      cell.appendChild(inner);
      el.insertBefore(cell, el.firstChild);
    }
    el._rollTimer = setTimeout(function () { el.textContent = text; }, 450);
  }
  function toNumber(t) { return parseFloat(String(t).replace(/[−–]/g, '-').replace(/[^0-9.\-]/g, '')); }

  /** The cards of a screen come in one after another, 40ms apart. */
  function stagger(screen) {
    if (!screen || reduced()) return;
    var cards = Array.prototype.filter.call(screen.querySelectorAll('.card, .inset-group, .activity-summary-card, #entries > *'), function (el) {
      var r = el.getBoundingClientRect();
      return r.height > 0 && r.top < window.innerHeight && !el.parentNode.closest('.card, .inset-group');
    });
    cards.forEach(function (el, i) {
      el.style.setProperty('--m-i', Math.min(i, 6));
      play(el, 'm-enter', 500);
    });
  }

  // ---------- Rows leaving and coming back ----------
  function squash(h) { return { height: h, minHeight: 0, paddingTop: 0, paddingBottom: 0, marginTop: 0, marginBottom: 0, borderWidth: 0 }; }

  /** Fades the row, closes the gap, then calls `render` to draw the list without it. */
  function collapse(el, render) {
    if (!el || reduced() || !el.offsetHeight || !el.animate) { render(); return; }
    var over = false;
    var done = function () { if (!over) { over = true; render(); } };
    // Behind a sheet nobody would see it: wait until the sheet is out of the way.
    var wait = document.documentElement.classList.contains('sheet-open') ? 180 : 0;
    el.style.overflow = 'hidden';
    el.style.pointerEvents = 'none';
    el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 110, delay: wait, easing: 'ease-out', fill: 'forwards' });
    el.animate([{ height: el.offsetHeight + 'px' }, squash('0px')], { duration: 170, delay: wait + 90, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' });
    setTimeout(done, wait + 260);
  }

  /** The other way round, for Undo: the gap opens and the row fades in. */
  function reveal(el) {
    if (!el || reduced() || !el.animate) return;
    var from = squash('0px');
    from.opacity = 0;
    from.overflow = 'hidden';
    el.animate([from, { height: el.offsetHeight + 'px', overflow: 'hidden' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }

  // ---------- Sliding pill ----------
  // Switches are often drawn again when tapped, so the pill is a stand-in that glides from the old
  // choice to the new one and then leaves; the real button carries the look before and after.
  var SWITCHES = '.seg-control, .forecast-range-toggle, .activity-range-chips, .activity-account-segments';
  var ACTIVE = '.is-active, [aria-pressed="true"]';

  function sameSwitch(el) {
    if (el.isConnected) return el;
    var list = document.querySelectorAll(SWITCHES);
    for (var i = 0; i < list.length; i++) {
      if (list[i].getAttribute('aria-label') === el.getAttribute('aria-label') && list[i].dataset.idx === el.dataset.idx) return list[i];
    }
    return null;
  }

  function box(control, btn) {
    var c = control.getBoundingClientRect();
    var b = btn.getBoundingClientRect();
    return { x: b.left - c.left - control.clientLeft + control.scrollLeft, y: b.top - c.top - control.clientTop, w: b.width, h: b.height };
  }

  function glide(control, from) {
    var btn = control.querySelector(ACTIVE);
    if (!btn) return;
    var to = box(control, btn);
    if (!to.w || (Math.abs(to.x - from.x) < 1 && Math.abs(to.w - from.w) < 1)) return;
    var old = control.querySelector('.m-pill');
    if (old) old.remove();
    var look = getComputedStyle(btn);
    var pill = document.createElement('span');
    pill.className = 'm-pill';
    pill.setAttribute('aria-hidden', 'true');
    pill.style.cssText = 'left:' + to.x + 'px;top:' + to.y + 'px;width:' + to.w + 'px;height:' + to.h + 'px;background:'
      + look.backgroundColor + ';border-radius:' + look.borderRadius + ';box-shadow:' + look.boxShadow;
    control.classList.add('m-gliding');
    control.appendChild(pill);
    var done = function () { if (pill.parentNode) pill.remove(); if (!control.querySelector('.m-pill')) control.classList.remove('m-gliding'); };
    pill.animate([
      { transform: 'translateX(' + (from.x - to.x) + 'px)', width: from.w + 'px' },
      { transform: 'none', width: to.w + 'px' }
    ], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' }).onfinish = done;
    setTimeout(done, 400);
  }

  document.addEventListener('click', function (e) {
    var control = e.target.closest && e.target.closest(SWITCHES);
    if (!control || reduced() || !control.animate) return;
    // Switches that show the same choice (the two on Forecast) move together.
    var moved = Array.prototype.map.call(document.querySelectorAll(SWITCHES), function (c) {
      var btn = c.querySelector(ACTIVE);
      return btn && btn.offsetWidth ? { control: c, from: box(c, btn) } : null;
    });
    requestAnimationFrame(function () {
      moved.forEach(function (m) {
        var now = m && sameSwitch(m.control);
        if (now) glide(now, m.from);
      });
    });
  }, true);

  // ---------- One thing opens into another ----------
  /** Runs `change` so that `from` appears to grow into (or shrink back to) `to`; `cover`: over the tab bar too. */
  function expand(from, to, change, cover) {
    if (!document.startViewTransition || reduced() || !from || document.visibilityState !== 'visible') { change(); return; }
    from.style.viewTransitionName = 'm-expand';
    document.documentElement.classList.add('m-expanding');
    document.documentElement.classList.toggle('m-cover', !!cover);
    var vt = document.startViewTransition(function () {
      from.style.viewTransitionName = '';
      change();
      var target = to();
      if (target) target.style.viewTransitionName = 'm-expand';
    });
    var clean = function () {
      var target = to();
      if (target) target.style.viewTransitionName = '';
      document.documentElement.classList.remove('m-expanding');
    };
    vt.finished.then(clean, clean);
    vt.ready.catch(function () {}); // skipped transitions still made the change
  }

  /** Letters settle into the text. The real text is there from the start; the scramble is drawn over it. */
  function decode(el, text) {
    if (!el) return;
    el.textContent = text;
    if (reduced()) return;
    var start = performance.now();
    var letters = 'abcdefghijklmnopqrstuvwxyz';
    el.classList.add('m-decode');
    (function frame(now) {
      var settled = Math.floor((now - start) / 450 * text.length);
      if (settled >= text.length || el.textContent !== text) { el.classList.remove('m-decode'); delete el.dataset.scramble; return; }
      el.dataset.scramble = text.replace(/[a-z0-9]/gi, function (c, i) {
        return i < settled ? c : letters.charAt(Math.floor(Math.random() * 26));
      });
      requestAnimationFrame(frame);
    })(start);
  }

  /** Copy → Check: the icons cross over with a short blur, and go back after a moment. */
  function swapToCheck(btn) {
    if (!btn) return;
    btn.classList.add('is-done');
    clearTimeout(btn._swapTimer);
    btn._swapTimer = setTimeout(function () { btn.classList.remove('is-done'); }, 1600);
  }

  /** The button that was tapped waits, in place, until the work is over. */
  function busy(btn, promise) {
    if (!btn || !promise || !promise.then) return promise;
    btn.classList.add('is-busy');
    btn.setAttribute('aria-busy', 'true');
    var done = function () { btn.classList.remove('is-busy'); btn.removeAttribute('aria-busy'); };
    promise.then(done, done);
    return promise;
  }

  window.Motion = { busy: busy, reduced: reduced, shake: shake, pulse: pulse, roll: roll, stagger: stagger, expand: expand, collapse: collapse, reveal: reveal, decode: decode, swapToCheck: swapToCheck };
})();
