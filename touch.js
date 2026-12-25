/**
 * Touch: sheets that follow the finger and rows that swipe to delete. Both do something the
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
    var handle = e.touches.length === 1 && e.target.closest && e.target.closest('.sheet-grabber, .sheet-header, .balance-sheet-header');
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

  window.Gestures = {
    /** `onDelete(id)` deletes one expense and returns false if it could not. */
    rows: function (onDelete) { remove = onDelete; }
  };
})();
