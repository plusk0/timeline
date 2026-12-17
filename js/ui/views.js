/* TL.views — saved views ("jump points"): capture, animated jumps, active view, and the views list
 * popover (rename, reorder, re-capture, delete). Views live in doc.views; every change goes through
 * the store, so it is undoable. The active view is UI state (by id), used for prev/next and for
 * inserting new views after it.
 *
 * Pure helpers (tested in tests/ui.test.js): zoomPath, ease, rangeText.
 */
(function () {
  var TL = window.TL = window.TL || {};
  var app, M, T, esc, I;

  // ---- pure: animation path --------------------------------------------------------------------
  /** Cubic ease-in-out, t in [0,1]. */
  function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  /**
   * Smooth zoom+pan path from time range a to time range b (van Wijk & Nuij, "Smooth and efficient
   * zooming and panning", in one dimension). A pure zoom runs in log space (the span changes by the
   * same factor per step); a long pan zooms out a little on the way, so the target never streaks by.
   * Returns { at(t) -> {start, end}, S } with t in [0,1]; S is the path length (≈ "how far" in
   * screen widths, log scale), used to pick the duration.
   */
  function zoomPath(a, b) {
    var rho = Math.SQRT2, rho2 = 2, rho4 = 4;
    var w0 = a.end - a.start, w1 = b.end - b.start;
    var u0 = (a.start + a.end) / 2, u1 = (b.start + b.end) / 2;
    var dx = u1 - u0, d1 = Math.abs(dx), S, at;
    if (!(w0 > 0) || !(w1 > 0)) return { S: 0, at: function (t) { return t < 1 ? { start: a.start, end: a.end } : { start: b.start, end: b.end }; } };
    if (d1 < 1e-9 * Math.min(w0, w1)) {
      S = Math.log(w1 / w0) / rho;
      at = function (t) {
        var w = w0 * Math.exp(rho * t * S), c = u0 + t * dx;
        return { start: c - w / 2, end: c + w / 2 };
      };
    } else {
      var b0 = (w1 * w1 - w0 * w0 + rho4 * dx * dx) / (2 * w0 * rho2 * d1);
      var b1 = (w1 * w1 - w0 * w0 - rho4 * dx * dx) / (2 * w1 * rho2 * d1);
      // log(sqrt(b²+1) − b) = −asinh(b): numerically stable for the huge ratios a timeline has
      var r0 = -Math.asinh(b0), r1 = -Math.asinh(b1);
      S = (r1 - r0) / rho;
      var coshr0 = Math.cosh(r0), sinhr0 = Math.sinh(r0);
      at = function (t) {
        var s = t * S;
        var u = w0 / (rho2 * d1) * (coshr0 * Math.tanh(rho * s + r0) - sinhr0);
        var w = w0 * coshr0 / Math.cosh(rho * s + r0), c = u0 + u * dx;
        return { start: c - w / 2, end: c + w / 2 };
      };
    }
    return {
      S: Math.abs(S),
      at: function (t) { return t <= 0 ? { start: a.start, end: a.end } : t >= 1 ? { start: b.start, end: b.end } : at(t); }
    };
  }
  /** Jump duration in ms for a path length S: 500 ms for neighbours, up to 750 ms for big zooms. */
  function duration(S) { return Math.max(500, Math.min(750, 430 + 90 * S)); }

  /**
   * Compact readable range: "14 – 24 Oct 1962", "28 Sep – 2 Nov 1962", "14 Oct 1962 06:30 – 09:30".
   * The clock is dropped when the range is longer than two days.
   */
  function rangeText(start, end) {
    var long = end - start >= 2 * TL.time.DAY;
    function split(t) {
      var m = /^(\d+) (\S+) (-?\d+)(?: (.+))?$/.exec(TL.time.format(t, 'short'));
      return m ? { d: m[1], mo: m[2], y: m[3], c: m[4] || '00:00' } : null;
    }
    var a = split(start), b = split(end);
    if (!a || !b) return TL.time.format(start, 'short') + ' – ' + TL.time.format(end, 'short');
    var day = function (p) { return p.d + ' ' + p.mo + ' ' + p.y; };
    if (long) {
      if (a.y !== b.y) return day(a) + ' – ' + day(b);
      if (a.mo !== b.mo) return a.d + ' ' + a.mo + ' – ' + day(b);
      return a.d === b.d ? day(a) : a.d + ' – ' + day(b);
    }
    if (day(a) === day(b)) return day(a) + ' ' + a.c + (a.c === b.c ? '' : ' – ' + b.c);
    return day(a) + ' ' + a.c + ' – ' + day(b) + ' ' + b.c;
  }

  // ---- active view ------------------------------------------------------------------------------
  function list() { return app.store.doc.views; }
  function activeIndex() {
    var id = app.activeViewId;
    return id ? list().findIndex(function (v) { return v.id === id; }) : -1;
  }
  var gap = null;   // index the active view had when it was deleted: prev/next continue from there
  function setActive(id) {
    gap = null;
    activePos = indexOf(id);
    if (app.activeViewId === id) return;
    app.activeViewId = id;
    refresh();
    app.invalidate();   // minimap markers, toolbar
  }

  // ---- animated jumps ---------------------------------------------------------------------------
  var anim = 0, jump = null;   // jump: { from, to, e } of the running animation (e = eased progress)
  function reducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  function stop() { if (anim) { cancelAnimationFrame(anim); anim = 0; } jump = null; }
  /** Move the view to {start, end, scroll?}. instant skips the animation. */
  function animateTo(target, instant, done) {
    stop();
    app.measure();
    var sc = app.els.scroller;
    var a = { start: app.view.start, end: app.view.start + app.view.width * app.view.msPerPx };
    var sc0 = sc.scrollTop, sc1 = target.scroll == null ? sc0 : target.scroll;
    function apply(r, scroll) {
      app.showExact(r.start, r.end);
      sc.scrollTop = scroll;   // before rendering, so the rows drawn are the ones that end up visible
      app.renderNow();
      sc.scrollTop = scroll;   // again: the render may have made the body taller
    }
    if (instant || reducedMotion()) { apply(target, sc1); if (done) done(); return; }
    var path = zoomPath(a, target), dur = duration(path.S), t0 = performance.now();
    jump = { from: a, to: target, e: 0 };
    anim = requestAnimationFrame(function step(now) {
      var k = Math.min(1, (now - t0) / dur), e = ease(k);
      jump.e = k < 1 ? e : 1;
      apply(k < 1 ? path.at(e) : target, Math.round(sc0 + (sc1 - sc0) * e));
      if (k < 1) anim = requestAnimationFrame(step);
      else { anim = 0; jump = null; if (done) done(); }
    });
  }

  /** Jump to view number i (0-based). Returns false if there is no such view. */
  function jumpTo(i, instant) {
    var v = list()[i];
    if (!v) return false;
    setActive(v.id);
    if (TL.present) TL.present.onJump(v);
    animateTo(v, instant);
    return true;
  }
  function step(delta) {
    var n = list().length;
    if (!n) return false;
    var i = activeIndex(), j;
    if (i < 0 && gap != null) j = Math.max(0, Math.min(n - 1, delta > 0 ? gap : gap - 1));
    else j = i < 0 ? (delta > 0 ? 0 : n - 1) : Math.max(0, Math.min(n - 1, i + delta));
    if (j === i) { if (TL.present) TL.present.indicate(); return false; }
    return jumpTo(j);
  }

  // ---- edits ------------------------------------------------------------------------------------
  function current() {
    var r = app.visibleRange();
    return { start: r.start, end: r.end, scroll: Math.round(app.els.scroller.scrollTop) };
  }
  var lastToast = null;
  /** Save the visible range as a new view, inserted after the active one. */
  function capture() {
    var i = activeIndex(), v, c = current();
    app.store.change('Save view', function (d) {
      // named after its range: "View n" numbers would be out of order once views are inserted or moved
      v = M.addView(d, { name: rangeText(c.start, c.end), start: c.start, end: c.end, scroll: c.scroll, index: i < 0 ? null : i + 1 });
    });
    setActive(v.id);
    if (lastToast) lastToast.close();
    lastToast = null;
    if (pop) { refresh(true); startRename(v.id); }
    else {
      lastToast = TL.ui.toast('Saved “' + v.name + '”', { actions: [{ label: 'Rename', onClick: function () { open(); startRename(v.id); } }] });
    }
    return v;
  }
  function recapture(id) {
    var c = current(), f = M.find(app.store.doc, id);
    if (!f) return;
    // a name that is still the automatic range text follows the new range
    if (f.item.name === rangeText(f.item.start, f.item.end)) c.name = rangeText(c.start, c.end);
    app.store.change('Update view', function (d) { M.update(d, id, c); });
    setActive(id);
  }
  function rename(id, name) {
    var f = M.find(app.store.doc, id);
    if (f && name && name !== f.item.name) app.store.change('Rename view', function (d) { M.update(d, id, { name: name }); });
  }
  function move(id, delta) {
    if (delta) app.store.change('Move view', function (d) { M.moveView(d, id, delta); });
  }
  function remove(id) {
    app.store.change('Delete view', function (d) { M.remove(d, [id]); });
  }

  // ---- views list popover -----------------------------------------------------------------------
  var pop = null, anchor = null, listEl = null, renaming = null, shownKey = null;

  function isOpen() { return !!pop; }
  function toggle(anchorEl) { if (pop) close(); else open(anchorEl); }
  function open(anchorEl) {
    if (TL.ui.closeMenu) TL.ui.closeMenu();
    if (TL.filter) TL.filter.close();
    anchor = anchorEl || TL.toolbar.buttons.views;
    if (pop) { place(); return; }
    pop = TL.ui.el('div', 'views-pop');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Saved views');
    var head = TL.ui.el('div', 'vp-head', '<span class="vp-title">Views</span><span class="grow"></span>');
    head.appendChild(iconBtn('viewAdd', 'Save the current view', 'V', capture));
    head.appendChild(iconBtn('present', 'Present from the first view', 'F5', function () { close(); TL.present.start(false); }));
    pop.appendChild(head);
    listEl = TL.ui.el('div', 'vp-list');
    pop.appendChild(listEl);
    document.body.appendChild(pop);
    listEl.addEventListener('pointerdown', onListDown);
    listEl.addEventListener('click', onListClick);
    listEl.addEventListener('dblclick', onListDbl);
    listEl.addEventListener('keydown', onListKey);
    setTimeout(function () {
      if (!pop) return;
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', onPopKey, true);
    });
    shownKey = null;
    refresh(true);
    place();
    // focus into the list (the active view, else the first), as the other popovers do
    var f = listEl.querySelector('.vp-item.on .vp-text') || listEl.querySelector('.vp-text') || listEl.querySelector('button');
    if (f) f.focus();
    app.invalidate();
  }
  function close() {
    if (!pop) return;
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', onPopKey, true);
    pop.remove();
    pop = listEl = null; renaming = null;
    app.invalidate();
  }
  function place() {
    if (!pop || !anchor) return;
    var r = anchor.getBoundingClientRect();
    pop.style.top = (r.bottom + 6) + 'px';
    pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, r.right - pop.offsetWidth)) + 'px';
  }
  function outside(e) {
    if (pop.contains(e.target)) return;
    // the toolbar's own view buttons keep the list open (they toggle / add to it), and so does the
    // overview strip, which is for moving around before "Update to the current view"
    var t = e.target.closest && e.target.closest('[data-keep-views], #minimap');
    if (!t) close();
  }
  function onPopKey(e) {
    if (e.key === 'Escape' && !renaming) { e.stopPropagation(); e.preventDefault(); close(); if (anchor) anchor.focus(); }
  }
  function iconBtn(icon, tip, key, onClick) {
    var b = TL.ui.el('button', 'tbtn', I(icon, 16));
    b.type = 'button';
    b.setAttribute('data-tip', tip);
    b.setAttribute('aria-label', tip);
    if (key) b.setAttribute('data-key', key);
    b.addEventListener('click', onClick);
    return b;
  }

  /** Re-render the list when its content changed; otherwise only move the active marker. */
  function refresh(force) {
    if (!pop || renaming) return;
    var views = list(), act = app.activeViewId;
    var key = views.map(function (v) { return v.id + '|' + v.name + '|' + v.start + '|' + v.end; }).join('\n');
    if (force || key !== shownKey) {
      shownKey = key;
      // keep the keyboard focus on the same item (and button) across the rebuild
      var fa = document.activeElement, keep = null;
      if (fa && listEl.contains(fa) && fa.closest('.vp-item')) {
        keep = { id: fa.closest('.vp-item').getAttribute('data-view'), act: fa.getAttribute('data-act') };
      }
      if (!views.length) {
        listEl.innerHTML = '<div class="vp-empty">No saved views yet</div>';
        var b = TL.ui.el('button', 'btn', I('viewAdd', 16) + 'Save current view');
        b.type = 'button';
        b.setAttribute('data-tip', 'Save the visible time range and scroll position');
        b.setAttribute('data-key', 'V');
        b.addEventListener('click', capture);
        listEl.firstChild.appendChild(b);
      } else {
        var n = views.length;
        listEl.innerHTML = views.map(function (v, i) {
          var range = rangeText(v.start, v.end);
          return '<div class="vp-item" data-view="' + v.id + '">' +
            '<span class="vp-num"' + (i < 9 ? ' data-tip="Jump here" data-key="' + (i + 1) + '"' : '') + '>' + (i + 1) + '</span>' +
            '<div class="vp-text" tabindex="0" role="button" aria-label="' + esc((i + 1) + ': ' + v.name) + '">' +
            '<div class="vp-name" data-tip="' + esc(v.name) + '&#10;Double-click or F2 to rename, drag to reorder">' + esc(v.name) + '</div>' +
            (range === v.name ? '' : '<div class="vp-range">' + esc(range) + '</div>') + '</div>' +
            '<div class="vp-tools">' +
            '<button data-act="cap" data-tip="Update to the current view" aria-label="Update to the current view">' + I('capture', 15) + '</button>' +
            '<button data-act="up" data-tip="Move up"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move up">' + I('up', 15) + '</button>' +
            '<button data-act="down" data-tip="Move down"' + (i === n - 1 ? ' disabled' : '') + ' aria-label="Move down">' + I('down', 15) + '</button>' +
            '<button data-act="del" class="danger" data-tip="Delete view" aria-label="Delete view">' + I('trash', 15) + '</button>' +
            '</div></div>';
        }).join('');
      }
      if (keep) {
        var it = listEl.querySelector('[data-view="' + keep.id + '"]');
        // the name first: its focus shows the item's tools, which can take the focus only then
        if (it) it.querySelector('.vp-text').focus();
        var tb = it && keep.act && it.querySelector('[data-act="' + keep.act + '"]:not([disabled])');
        if (tb) tb.focus();
      }
      place();
    }
    Array.prototype.forEach.call(listEl.querySelectorAll('.vp-item'), function (el) {
      el.classList.toggle('on', el.getAttribute('data-view') === act);
    });
  }

  function itemOf(e) { var it = e.target.closest && e.target.closest('.vp-item'); return it ? it.getAttribute('data-view') : null; }
  function indexOf(id) { return list().findIndex(function (v) { return v.id === id; }); }

  function onListClick(e) {
    var id = itemOf(e);
    if (!id || e.target.closest('.vp-input')) return;
    var act = e.target.closest('button[data-act]');
    if (!act) return;
    var a = act.getAttribute('data-act');
    if (a === 'cap') recapture(id);
    if (a === 'up') move(id, -1);
    if (a === 'down') move(id, 1);
    if (a === 'del') remove(id);
  }
  /** Keyboard on an item: Enter or Space jumps to it, F2 renames it, Delete deletes it. */
  function onListKey(e) {
    var id = itemOf(e);
    if (!id || !e.target.classList.contains('vp-text')) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); jumpTo(indexOf(id)); }
    else if (e.key === 'F2') { e.preventDefault(); startRename(id); }
    else if (e.key === 'Delete') {
      e.preventDefault(); e.stopPropagation();
      // focus moves to the next item (or the previous one, or the head when none is left)
      var it = listEl.querySelector('[data-view="' + id + '"]'), sib = it && (it.nextElementSibling || it.previousElementSibling);
      var nid = sib && sib.getAttribute('data-view');
      remove(id);
      if (!pop) return;
      var to = (nid && listEl.querySelector('[data-view="' + nid + '"] .vp-text')) || listEl.querySelector('button') || pop.querySelector('button');
      if (to) to.focus();
    }
  }
  function onListDbl(e) {
    var id = itemOf(e);
    if (id && !e.target.closest('button') && !e.target.closest('.vp-input')) startRename(id);
  }

  /** Press on an item: click = jump, drag = reorder (a line shows the drop position). */
  function onListDown(e) {
    var id = itemOf(e);
    if (!id || e.button !== 0 || e.target.closest('button[data-act]') || e.target.closest('.vp-input')) return;
    var y0 = e.clientY, moved = false, from = indexOf(id), slot = from, line = null;
    var items = Array.prototype.slice.call(listEl.querySelectorAll('.vp-item'));
    function mv(ev) {
      if (!pop) { up(); return; }    // list closed (Esc) during the drag
      if (!moved && Math.abs(ev.clientY - y0) < 4) return;
      if (!moved) {
        moved = true;
        line = TL.ui.el('div', 'vp-drop');
        listEl.appendChild(line);
        listEl.classList.add('dragging');
      }
      slot = items.length;
      for (var i = 0; i < items.length; i++) {
        var r = items[i].getBoundingClientRect();
        if (ev.clientY < r.top + r.height / 2) { slot = i; break; }
      }
      var lr = listEl.getBoundingClientRect();
      var y = slot < items.length ? items[slot].getBoundingClientRect().top : items[items.length - 1].getBoundingClientRect().bottom;
      line.style.top = (y - lr.top + listEl.scrollTop - 1) + 'px';
      line.hidden = slot === from || slot === from + 1;
    }
    function up() {
      document.removeEventListener('pointermove', mv);
      document.removeEventListener('pointerup', up);
      if (line) line.remove();
      if (!pop) return;
      listEl.classList.remove('dragging');
      if (!moved) { jumpTo(from); return; }
      var to = slot > from ? slot - 1 : slot;
      move(id, to - from);
    }
    document.addEventListener('pointermove', mv);
    document.addEventListener('pointerup', up);
  }

  function startRename(id) {
    if (!pop) return;
    var item = listEl.querySelector('[data-view="' + id + '"]');
    var f = M.find(app.store.doc, id);
    if (!item || !f) return;
    renaming = id;
    var name = item.querySelector('.vp-name');
    var inp = TL.ui.el('input', 'vp-input');
    inp.type = 'text';
    inp.value = f.item.name;
    inp.spellcheck = true;
    inp.setAttribute('aria-label', 'View name');
    name.replaceWith(inp);
    inp.focus(); inp.select();
    var done = false;
    function finish(commit) {
      if (done) return; done = true;
      renaming = null;
      var v = inp.value.trim();
      if (commit && v) rename(id, v);
      refresh(true);
    }
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    inp.addEventListener('blur', function () { finish(true); });
  }

  /** Store changed (edit, undo): drop a stale active id (keeping its position for prev/next). */
  var activePos = -1;
  function docChanged() {
    if (app.activeViewId) {
      var i = indexOf(app.activeViewId);
      if (i < 0) { app.activeViewId = null; gap = activePos; } else activePos = i;
    }
    refresh();
  }
  /** Another document was opened: forget the active view and stop a running jump. */
  function reset() {
    stop();
    app.activeViewId = null; gap = null; activePos = -1;
    if (pop) refresh(true);
  }

  function init(a) {
    app = a; M = TL.model; T = TL.time; esc = TL.render.esc; I = TL.icons.get;
    window.addEventListener('resize', place);
  }

  TL.views = {
    init: init, ease: ease, zoomPath: zoomPath, duration: duration, rangeText: rangeText,
    activeIndex: activeIndex, jumpTo: jumpTo, next: function () { return step(1); }, prev: function () { return step(-1); },
    first: function () { return jumpTo(0); }, last: function () { return jumpTo(list().length - 1); },
    animateTo: animateTo, stop: stop, isAnimating: function () { return !!anim; },
    /** The running animated jump: { from, to: {start, end}, e: eased progress 0..1 }, or null. */
    jump: function () { return anim ? jump : null; },
    capture: capture, recapture: recapture, rename: rename, move: move, remove: remove,
    open: open, close: close, toggle: toggle, isOpen: isOpen, refresh: refresh, docChanged: docChanged, reset: reset
  };
})();
