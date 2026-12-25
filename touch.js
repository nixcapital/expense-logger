/**
 * Touch and keyboard: sheets that follow the finger, rows that swipe to delete, pages that swipe back. All do something the
 * screen can already do another way (tap outside, Delete in the editor), so nothing depends on them.
 */
(function () {
  'use strict';

  var EASE = 'cubic-bezier(.2,.8,.2,1)';
  var REST = 88; // width of the Delete button when a row is left open

  /** Pulling past the end moves less and less: 100px of finger is about 30px of movement. */
  function rubber(d) { return Math.sign(d) * 60 * (1 - 1 / (Math.abs(d) / 120 + 1)); }

  function velocity(track) {
    var now = track[track.length - 1];
    var from = track[0];
    for (var i = 0; i < track.length; i++) if (now.t - track[i].t < 90) { from = track[i]; break; }
    return now.t > from.t ? (now.v - from.v) / (now.t - from.t) : 0;
  }

  // ---------- Sheets ----------
  var sheet = null;

  document.addEventListener('touchstart', function (e) {
    var handle = e.touches.length === 1 && e.target.closest && e.target.closest('.sheet-grabber, .sheet-header');
    var overlay = handle && handle.closest('.modal-overlay.show');
    sheet = overlay ? { overlay: overlay, modal: overlay.querySelector('.modal'), y: e.touches[0].clientY, dy: 0, on: false, track: [] } : null;
  }, { passive: true });

  document.addEventListener('touchmove', function (e) {
    if (!sheet) return;
    var y = e.touches[0].clientY;
    if (!sheet.on) {
      if (Math.abs(y - sheet.y) < 6) return; // still a tap on Cancel or Save
      sheet.on = true;
      sheet.y = y;
      sheet.modal.style.transition = 'none';
      sheet.overlay.classList.add('is-dragging');
    }
    if (e.cancelable) e.preventDefault();
    sheet.dy = y - sheet.y;
    sheet.track.push({ t: e.timeStamp, v: y });
    sheet.modal.style.transform = 'translateY(' + (sheet.dy > 0 ? sheet.dy : rubber(sheet.dy)) + 'px)';
    sheet.overlay.style.setProperty('--dim', String(Math.max(0, 1 - Math.max(0, sheet.dy) / sheet.modal.offsetHeight)));
  }, { passive: false });

  function endSheet(e) {
    var s = sheet;
    sheet = null;
    if (!s || !s.on) return;
    var v = velocity(s.track);
    var out = e.type === 'touchend' && (s.dy > Math.max(72, Math.min(160, s.modal.offsetHeight * 0.35)) || (v > 0.5 && s.dy > 24)) && v > -0.2;
    s.overlay.classList.remove('is-dragging');
    s.modal.style.transition = '';
    // The same as a tap outside, so a sheet with unsaved changes still asks and stays.
    if (out) s.overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    s.modal.style.transform = '';
    s.overlay.style.removeProperty('--dim');
  }
  document.addEventListener('touchend', endSheet);
  document.addEventListener('touchcancel', endSheet);

  // ---------- Sheets, with a keyboard or a screen reader ----------
  var FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
  var stack = []; // open sheets, newest last: { overlay, from }
  var outside = null; // what had focus before a sheet took it

  function reachable(root) {
    return Array.prototype.filter.call(root.querySelectorAll(FOCUSABLE), function (el) { return !el.disabled && el.getClientRects().length > 0; });
  }

  function opened(overlay) {
    var modal = overlay.querySelector('.modal') || overlay;
    stack.push({ overlay: overlay, from: overlay.contains(document.activeElement) ? outside : document.activeElement });
    if (!modal.contains(document.activeElement)) modal.focus({ preventScroll: true });
  }

  function closed(overlay) {
    var at = stack.map(function (s) { return s.overlay; }).indexOf(overlay);
    if (at === -1) return;
    var from = stack.splice(at, 1)[0].from;
    var now = document.activeElement;
    if (now && now !== document.body && !overlay.contains(now)) return; // something else already took it
    if (overlay.contains(now)) now.blur();
    if (from && from.isConnected && from !== document.body) from.focus({ preventScroll: true });
  }

  Array.prototype.forEach.call(document.querySelectorAll('.modal-overlay'), function (overlay) {
    var modal = overlay.querySelector('.modal') || overlay;
    var title = modal.querySelector('h2, h3');
    modal.tabIndex = -1;
    if (!overlay.hasAttribute('role')) {
      if (title && !title.id) title.id = overlay.id + 'Title';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      if (title) overlay.setAttribute('aria-labelledby', title.id);
    }
    var was = overlay.classList.contains('show');
    new MutationObserver(function () {
      var is = overlay.classList.contains('show');
      if (is === was) return;
      was = is;
      (is ? opened : closed)(overlay);
    }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
  });

  document.addEventListener('focusin', function (e) { if (!e.target.closest('.modal-overlay')) outside = e.target; });

  document.addEventListener('keydown', function (e) {
    var top = stack.length && stack[stack.length - 1].overlay;
    if (!top) return;
    if (e.key === 'Escape' && top.classList.contains('sheet')) {
      e.preventDefault();
      // The same as a tap outside, so a sheet with unsaved changes still asks.
      top.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }
    if (e.key !== 'Tab') return;
    var all = reachable(top);
    if (!all.length) { e.preventDefault(); return; }
    var at = all.indexOf(document.activeElement);
    if (at === -1 || (e.shiftKey ? at === 0 : at === all.length - 1)) {
      e.preventDefault();
      all[e.shiftKey ? all.length - 1 : 0].focus();
    }
  });

  // ---------- Rows ----------
  var row = null;  // being swiped
  var open = null; // left open, showing Delete
  var remove = null;

  function button(el) {
    var btn = el.querySelector('.swipe-delete');
    if (btn) return btn;
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swipe-delete';
    btn.innerHTML = '<span>Delete</span>';
    btn.addEventListener('click', function (e) { e.stopPropagation(); finish(el); });
    el.appendChild(btn);
    return btn;
  }

  function place(el, x) {
    el.style.transform = x ? 'translateX(' + x + 'px)' : '';
    button(el).style.width = Math.max(0, -x) + 'px';
  }

  function settle(el, x, then) {
    el.classList.remove('is-swiping');
    el.classList.add('is-settling');
    place(el, x);
    setTimeout(function () {
      el.classList.remove('is-settling');
      if (then) then();
    }, 210);
  }

  function close() {
    var el = open;
    open = null;
    if (!el || !el.isConnected) return;
    settle(el, 0, function () {
      var btn = el.querySelector('.swipe-delete');
      if (btn && !el.style.transform) btn.remove();
    });
  }

  function finish(el) {
    open = null;
    settle(el, -el.offsetWidth, function () {
      // Saving can fail (storage full); then the row is still here and slides back.
      if (remove(el.dataset.id) === false) { open = el; close(); }
    });
  }

  document.addEventListener('touchstart', function (e) {
    var el = remove && e.touches.length === 1 && e.target.closest && e.target.closest('.activity-row[data-id]');
    if (open && open !== el) close();
    row = el ? { el: el, x: e.touches[0].clientX, y: e.touches[0].clientY, from: open === el ? -REST : 0, dx: 0, on: false, track: [] } : null;
  }, { passive: true });

  document.addEventListener('touchmove', function (e) {
    if (!row) return;
    var x = e.touches[0].clientX;
    if (!row.on) {
      var mx = x - row.x;
      var my = e.touches[0].clientY - row.y;
      if (Math.abs(my) > 8 && Math.abs(my) >= Math.abs(mx)) { row = null; return; } // scrolling
      if (Math.abs(mx) < 8) return;
      row.on = true;
      row.x = x;
      row.el.classList.remove('is-settling');
      row.el.classList.add('is-swiping');
    }
    if (e.cancelable) e.preventDefault();
    row.track.push({ t: e.timeStamp, v: x });
    var at = row.from + x - row.x;
    row.dx = at > 0 ? rubber(at) : Math.max(at, -row.el.offsetWidth);
    place(row.el, row.dx);
    var armed = row.dx < -row.el.offsetWidth * 0.55;
    if (armed !== row.el.classList.contains('is-armed')) {
      row.el.classList.toggle('is-armed', armed);
      window.Motion.pulse(row.el.querySelector('.swipe-delete span'));
    }
  }, { passive: false });

  function endRow(e) {
    var r = row;
    row = null;
    if (!r || !r.on) return;
    var armed = r.el.classList.contains('is-armed');
    r.el.classList.remove('is-armed');
    if (armed && e.type === 'touchend') { finish(r.el); return; }
    var v = velocity(r.track);
    open = r.el;
    if (r.dx < -REST / 2 && v < 0.3 || (r.dx < -16 && v < -0.3)) settle(r.el, -REST);
    else close();
  }
  document.addEventListener('touchend', endRow);
  document.addEventListener('touchcancel', endRow);

  // A tap on a row that is showing Delete puts it back instead of opening the expense.
  document.addEventListener('click', function (e) {
    if (!open || !e.target.closest || e.target.closest('.swipe-delete')) return;
    if (open.contains(e.target)) { e.stopPropagation(); e.preventDefault(); }
    close();
  }, true);

  // ---------- Back, from the left edge ----------
  var EDGE = 28;
  var back = null;
  var findBack = null;

  function startBack() {
    var b = back.to;
    var page = b.page;
    var at = page.getBoundingClientRect();
    b.wasY = window.scrollY;
    b.css = page.style.cssText;
    // A page in the normal flow is lifted out, still where it was, so the screen below can show.
    if (getComputedStyle(page).position !== 'fixed') {
      page.style.position = 'fixed';
      page.style.top = at.top + 'px';
      page.style.left = at.left + 'px';
      page.style.width = at.width + 'px';
      page.style.minHeight = window.innerHeight - at.top + 'px';
      b.nav = page.querySelector('.forecast-nav');
      if (b.nav && at.top < 0) b.nav.style.transform = 'translateY(' + -at.top + 'px)';
    }
    page.classList.add('is-going-back');
    b.shown = b.under.filter(function (el) { return el && el.hidden; });
    b.shown.forEach(function (el) { el.hidden = false; });
    window.scrollTo(0, b.y);
  }

  function endBack(e) {
    var k = back;
    back = null;
    if (!k || !k.on) return;
    var b = k.to;
    var v = velocity(k.track);
    var out = e.type === 'touchend' && v > -0.2 && (k.dx > window.innerWidth * 0.35 || (v > 0.4 && k.dx > 24));
    var ms = window.Motion.reduced() ? 0 : 200;
    b.page.style.transition = 'transform ' + ms + 'ms ' + EASE;
    b.page.style.transform = out ? 'translateX(100vw)' : 'none';
    busy = true;
    setTimeout(function () {
      busy = false;
      if (out) b.go();
      b.page.style.cssText = b.css;
      b.page.classList.remove('is-going-back');
      if (b.nav) b.nav.style.transform = '';
      if (out) return;
      b.shown.forEach(function (el) { el.hidden = true; });
      window.scrollTo(0, b.wasY);
    }, ms);
  }
  var busy = false; // still sliding: a second swipe waits

  document.addEventListener('touchstart', function (e) {
    back = null;
    if (busy || !findBack || e.touches.length !== 1 || e.touches[0].clientX > EDGE || document.querySelector('.modal-overlay.show')) return;
    var to = findBack();
    if (to) back = { to: to, x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, on: false, track: [] };
  }, { passive: true });

  document.addEventListener('touchmove', function (e) {
    if (!back) return;
    var x = e.touches[0].clientX;
    if (!back.on) {
      var my = Math.abs(e.touches[0].clientY - back.y);
      if (my > 8 && my >= x - back.x) { back = null; return; } // scrolling
      if (x - back.x < 8) return;
      back.on = true;
      back.x = x;
      startBack();
    }
    if (e.cancelable) e.preventDefault();
    back.dx = Math.max(0, x - back.x);
    back.track.push({ t: e.timeStamp, v: x });
    back.to.page.style.transition = 'none';
    back.to.page.style.transform = 'translateX(' + back.dx + 'px)';
  }, { passive: false });
  document.addEventListener('touchend', endBack);
  document.addEventListener('touchcancel', endBack);

  // A sheet's title bar gets its line once something has scrolled under it.
  document.addEventListener('scroll', function (e) {
    if (e.target.classList && e.target.classList.contains('modal')) e.target.classList.toggle('is-scrolled', e.target.scrollTop > 4);
  }, true);

  window.Gestures = {
    /** `find()` gives the open page and what it covers: { page, under, y, go }, or null. */
    back: function (find) { findBack = find; },
    /** `onDelete(id)` deletes one expense and returns false if it could not. */
    rows: function (onDelete) { remove = onDelete; }
  };
})();
