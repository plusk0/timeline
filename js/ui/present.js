/* TL.present — presentation mode: full screen (or, if refused, just without the app chrome),
 * read-only, larger type, keyboard / clicker / mouse navigation through the saved views, and a
 * small fading indicator pill. While presenting, app.presenting is true: main.js renders without
 * selection and editing affordances, interact.js turns clicks into "next" and blocks edits.
 *
 * Geometry: the timeline is scaled with CSS zoom (app.uiScale) for readability, so that every
 * 16:9 screen shows the same layout as 1280×720 (larger type on bigger screens); the saved time
 * range is always what is shown, whatever the screen size. The shown view is "locked": when the
 * screen size changes (entering full screen, projector switch) the locked range is shown again.
 * A manual pan/zoom releases the lock.
 */
(function () {
  var TL = window.TL = window.TL || {};
  var app, pill, I, esc;
  var on = false, lock = null, hideTimer = 0, idleTimer = 0, pillKey = '', hovered = false, black = null;
  var BASE_W = 1280, BASE_H = 720, MAX_SCALE = 3;

  /**
   * Scale for a screen of w×h CSS px: the screen is treated as (at least) 1280×720 and everything is
   * enlarged to fill it, e.g. 1.5 at 1920×1080, 3 at 3840×2160. Never below 1 (1024×768 stays 1).
   * `text` (doc.settings.presentText, default 1) multiplies that automatic scale; the result stays
   * within 0.75–4 so the timeline neither shrinks to nothing nor shows only a sliver of time.
   */
  function scaleFor(w, h, text) {
    var k = Math.min(w / BASE_W, (h == null ? Infinity : h / BASE_H));
    var s = Math.max(1, Math.min(MAX_SCALE, k)) * (text > 0 ? text : 1);
    return Math.round(Math.max(0.75, Math.min(4, s)) * 20) / 20;
  }

  function applyScale() {
    var st = app.store.doc.settings;
    var s = scaleFor(window.innerWidth, window.innerHeight, st && st.presentText);
    app.uiScale = s;
    app.els.timeline.style.zoom = s === 1 ? '' : String(s);
    // the indicator grows a little less than the timeline (it is for the presenter) and ignores
    // the presentation text setting
    var ps = Math.max(1, Math.round(scaleFor(window.innerWidth, window.innerHeight) * 0.8 * 20) / 20);
    pill.style.zoom = ps === 1 ? '' : String(ps);
  }

  function start(fromCurrent) {
    if (on) return;
    var views = app.store.doc.views, cur = TL.views.activeIndex();
    var r = app.visibleRange(), scroll = app.els.scroller.scrollTop;
    TL.views.stop();
    TL.views.close();
    if (TL.settings) TL.settings.close();
    if (TL.filter) TL.filter.close();
    TL.ui.closeMenu();
    TL.ui.hideTip();
    app.cancelTool();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    on = true;
    app.presenting = true;
    document.body.classList.add('presenting');
    applyScale();
    TL.minimap.sync();
    app.renderNow();
    var idx = !views.length ? -1 : fromCurrent ? cur : 0;
    if (idx >= 0) TL.views.jumpTo(idx, true);
    else { lock = { start: r.start, end: r.end, scroll: scroll }; TL.views.animateTo(lock, true); }
    indicate();
    idleSoon();
    var el = document.documentElement;
    if (el.requestFullscreen && !document.fullscreenElement) {
      try {
        var p = el.requestFullscreen({ navigationUI: 'hide' });
        if (p && p.catch) p.catch(function () { /* refused: stay in the chrome-less fallback */ });
      } catch (_) { /* ignore */ }
    }
  }

  var restore = null;   // range shown when the presentation ended; kept while the window resizes back
  /** End the presentation. discard: another document is being opened, keep nothing of the view. */
  function stop(discard) {
    if (!on) return;
    var r = app.visibleRange();
    restore = discard === true ? null : { start: r.start, end: r.end, until: Date.now() + 1500 };
    on = false;
    lock = null;
    app.presenting = false;
    document.body.classList.remove('presenting', 'idle');
    app.uiScale = 1;
    app.els.timeline.style.zoom = '';
    clearTimeout(hideTimer); clearTimeout(idleTimer);
    pill.classList.remove('show');
    pill.hidden = true;
    pill.style.zoom = '';
    blackout(false);
    TL.ui.hideTip();
    if (document.fullscreenElement && document.exitFullscreen) {
      try { var p = document.exitFullscreen(); if (p && p.catch) p.catch(function () {}); } catch (_) { /* ignore */ }
    }
    TL.minimap.sync();
    app.showExact(r.start, r.end);
    app.invalidate(true);
  }

  /** Called by TL.views.jumpTo: remember what is shown, show the indicator. */
  function onJump(v) {
    if (!on) return;
    lock = { start: v.start, end: v.end, scroll: v.scroll };
    indicate();
  }
  function unlock() { lock = null; }

  function onResize() {
    if (!on) {
      // leaving full screen resizes the window after stop(): keep showing the same range
      if (restore && Date.now() < restore.until) app.showExact(restore.start, restore.end);
      return;
    }
    applyScale();
    if (lock && !TL.views.isAnimating()) TL.views.animateTo(lock, true);
  }

  // ---- indicator pill ---------------------------------------------------------------------------
  function buildPill() {
    var views = app.store.doc.views, i = TL.views.activeIndex(), n = views.length;
    var key = n + '|' + i + '|' + (i >= 0 ? views[i].name : app.store.doc.title);
    if (key === pillKey) return;
    pillKey = key;
    var btn = function (act, icon, tip, k, dis) {
      return '<button type="button" data-act="' + act + '" data-tip="' + tip + '" data-key="' + k + '" aria-label="' + tip + '"' + (dis ? ' disabled' : '') + '>' + I(icon, 16) + '</button>';
    };
    var html = '';
    if (n) {
      html += btn('prev', 'prev', 'Previous view', 'PgUp', i === 0);
      html += '<span class="pp-count">' + (i < 0 ? '–' : i + 1) + ' / ' + n + '</span>' +
        '<span class="pp-name">' + esc(i >= 0 ? views[i].name : '') + '</span>';
      html += btn('next', 'next', 'Next view', 'PgDn', i === n - 1);
    } else {
      html += '<span class="pp-name solo">' + esc(app.store.doc.title || 'Timeline') + '</span>';
    }
    html += '<span class="pp-sep"></span>' + btn('exit', 'close', 'End presentation', 'Esc');
    pill.innerHTML = html;
  }
  /** Show the indicator; it fades out after a moment unless the pointer rests on it. */
  function indicate() {
    if (!on) return;
    buildPill();
    pill.hidden = false;
    // stay clear of the overview strip
    var pz = +pill.style.zoom || 1;   // bottom is in the pill's own (zoomed) px
    pill.style.bottom = Math.round((TL.minimap.shown() ? 45 * app.uiScale + 14 : 18) / pz) + 'px';
    pill.style.right = Math.round(20 / pz) + 'px';
    // next frame, so the fade-in transition runs when it was hidden
    requestAnimationFrame(function () { if (on) pill.classList.add('show'); });
    clearTimeout(hideTimer);
    hideTimer = setTimeout(function () { if (!hovered) pill.classList.remove('show'); }, 2200);
  }

  /** Hide the mouse pointer after a moment without movement (clicker / keyboard presenting). */
  function idleSoon() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () { if (on && !hovered) document.body.classList.add('idle'); }, 2600);
  }
  function onPointerMove() {
    if (!on) return;
    document.body.classList.remove('idle');
    indicate();
    idleSoon();
  }

  /** Black screen (B or "." like in slide shows; the blank-screen button of many clickers). */
  function blackout(state) {
    if (state === !!black) return;
    if (state) {
      black = document.createElement('div');
      black.className = 'pres-black';
      black.addEventListener('pointerdown', function (e) { e.preventDefault(); blackout(false); });
      document.body.appendChild(black);
    } else { black.remove(); black = null; }
  }

  // ---- keyboard ---------------------------------------------------------------------------------
  var NEXT = { PageDown: 1, ArrowRight: 1, ArrowDown: 1, ' ': 1, Spacebar: 1, Enter: 1, N: 1, n: 1 };
  var PREV = { PageUp: 1, ArrowLeft: 1, ArrowUp: 1, Backspace: 1, P: 1, p: 1 };
  /** Keyboard while presenting. Everything that would edit is swallowed. */
  function onKey(e) {
    var k = e.key, V = TL.views;
    if (e.ctrlKey || e.metaKey) {
      // browser zoom (Ctrl +/−/0) stays available; editing shortcuts do nothing
      if (/^[a-z]$/i.test(k) && k.toLowerCase() !== 'c') e.preventDefault();
      return;
    }
    if (e.altKey) return;
    if (black) {
      // any key ends the black screen; navigation keys do nothing else, so the audience sees the same view
      if (k !== 'Shift' && k !== 'Control' && k !== 'Escape') { e.preventDefault(); blackout(false); return; }
    }
    var handled = true;
    if (k === 'b' || k === 'B' || k === '.') blackout(true);
    else if (NEXT[k]) V.next();
    else if (PREV[k]) V.prev();
    else if (k === 'Home') V.first();
    else if (k === 'End') V.last();
    else if (k === 'Escape') stop();
    else if (k === 'F5') { if (!e.shiftKey && app.store.doc.views.length) V.first(); }
    else if (/^[1-9]$/.test(k)) V.jumpTo(+k - 1);
    else if (k === 'm' || k === 'M') { TL.minimap.toggle(); indicate(); }
    else if (k === 'f' || k === 'F') { unlock(); V.stop(); app.fit(); }
    else if (k === '+' || k === '=') { unlock(); V.stop(); app.zoomAt(1 / 1.6); }
    else if (k === '-' || k === '_') { unlock(); V.stop(); app.zoomAt(1.6); }
    else handled = false;
    if (handled || k === 'Tab' || k === 'Delete') e.preventDefault();
  }

  function init(a) {
    app = a; I = TL.icons.get; esc = TL.render.esc;
    pill = document.getElementById('presPill');
    pill.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]');
      if (!b) return;
      var act = b.getAttribute('data-act');
      if (act === 'prev') TL.views.prev();
      if (act === 'next') TL.views.next();
      if (act === 'exit') stop();
    });
    pill.addEventListener('pointerenter', function () { hovered = true; clearTimeout(hideTimer); });
    pill.addEventListener('pointerleave', function () { hovered = false; indicate(); });
    document.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', function () {
      if (!document.fullscreenElement && on) stop();    // Esc / F11 in full screen ends the presentation
      else onResize();
    });
  }

  TL.present = {
    init: init, start: start, stop: stop, isOn: function () { return on; }, onKey: onKey,
    onJump: onJump, unlock: unlock, indicate: indicate, scaleFor: scaleFor, blackout: blackout
  };
})();
