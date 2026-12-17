/* TL.minimap — slim overview strip below the rows: the whole document (events as row-coloured
 * ticks/bars, one compressed band per row; spans as faint shading; phase lines), the visible range
 * as a frame, saved views as numbered markers.
 *
 * Cheap for big documents: the document layer is drawn once into an offscreen canvas when the doc
 * (or the strip size) changes; a view change only blits it and draws the frame.
 * With many rows the bands would be thinner than a few pixels and read as random coloured lines;
 * then the strip shows how busy each moment is instead (a neutral area chart, see density()).
 * Pointer: click = centre there, drag the frame = pan, drag a frame edge = zoom; wheel = zoom
 * (horizontal / Shift+wheel = pan). Pure helpers (tested): domain, scale, hitFrame, bands, density,
 * spread.
 */
(function () {
  var TL = window.TL = window.TL || {};

  var H = 44;          // strip height (CSS px)
  var MARK_H = 15;     // marker lane on top when there are saved views
  var EDGE = 5;        // grab distance of a frame edge (px)
  var MIN_BAND = 4;    // thinner row bands switch the strip to the density chart
  var MARK_GAP = 17;   // minimum distance between view marker centres (px)
  var DENSITY = '#8da0b6';

  // ---- pure helpers -----------------------------------------------------------------------------
  /** Time range the strip shows: document extent plus saved views, padded. null for an empty doc. */
  function domain(doc) {
    var ext = TL.model.extent(doc), a = ext ? ext.start : Infinity, b = ext ? ext.end : -Infinity;
    (doc.views || []).forEach(function (v) { a = Math.min(a, v.start); b = Math.max(b, v.end); });
    if (!(b >= a)) return null;
    if (b === a) { a -= TL.time.DAY; b += TL.time.DAY; }
    var pad = (b - a) * 0.03;
    return { start: a - pad, end: b + pad };
  }
  /** Linear mapping between the domain and strip x in [0, width]. */
  function scale(dom, width) {
    var k = width / (dom.end - dom.start);
    return {
      msPerPx: 1 / k,
      xOf: function (t) { return (t - dom.start) * k; },
      tOf: function (x) { return dom.start + x / k; }
    };
  }
  /** What a press at x grabs, given the frame [x0, x1]: 'l' / 'r' edge, 'move' inside, 'out'. */
  function hitFrame(x0, x1, x, edge) {
    edge = edge == null ? EDGE : edge;
    var w = x1 - x0;
    // narrow frame: the middle stays draggable, the edges only from outside
    var e = Math.min(edge, Math.max(2, w / 4));
    if (x >= x0 - edge && x <= x0 + e && x < x1 - e) return 'l';
    if (x <= x1 + edge && x >= x1 - e && x > x0 + e) return 'r';
    if (x >= x0 && x <= x1) return 'move';
    return 'out';
  }
  /** Vertical band per row in [top, bottom]: {y, h} (fractional px, at least 1 px each). */
  function bands(n, top, bottom) {
    var out = [], h = n ? (bottom - top) / n : 0;
    for (var i = 0; i < n; i++) out.push({ y: top + i * h, h: Math.max(1, h) });
    return out;
  }

  /**
   * How many events cover each pixel column: Float64Array(width). Bars count over their length,
   * moments (and bars under 2 px) over 2 px. sc maps time to x.
   */
  function density(events, sc, width) {
    var n = Math.max(0, Math.ceil(width)), diff = new Float64Array(n + 1);
    events.forEach(function (ev) {
      var x0 = sc.xOf(ev.start), x1 = ev.end == null ? x0 : sc.xOf(ev.end);
      if (x1 - x0 < 2) { var c = (x0 + x1) / 2; x0 = c - 1; x1 = c + 1; }
      var a = Math.max(0, Math.floor(x0)), b = Math.min(n, Math.ceil(x1));
      if (b <= a) return;
      diff[a] += 1; diff[b] -= 1;
    });
    var out = new Float64Array(n), run = 0;
    for (var i = 0; i < n; i++) { run += diff[i]; out[i] = run; }
    return out;
  }
  /**
   * Marker positions that keep at least `gap` px between neighbours, as close as possible to the
   * wanted positions xs (crowded markers are spread around their mean, in the order of xs, ties by
   * index), within [lo, hi] where there is room. Returns a new array, same order as xs.
   */
  function spread(xs, gap, lo, hi) {
    var order = xs.map(function (x, i) { return i; }).sort(function (a, b) { return xs[a] - xs[b] || a - b; });
    var groups = [];   // { idx: [], sum, p } p = position of the first marker
    function place(g) {
      var n = g.idx.length;
      g.p = g.sum / n - (n - 1) * gap / 2;
      g.p = Math.max(lo, Math.min(hi - (n - 1) * gap, g.p));
    }
    order.forEach(function (i) {
      var g = { idx: [i], sum: xs[i] };
      place(g);
      groups.push(g);
      while (groups.length > 1) {
        var b = groups[groups.length - 1], a = groups[groups.length - 2];
        if (a.p + a.idx.length * gap <= b.p + 1e-9) break;
        a.idx = a.idx.concat(b.idx); a.sum += b.sum;
        groups.pop();
        place(a);
      }
    });
    var out = new Array(xs.length);
    groups.forEach(function (g) { g.idx.forEach(function (i, k) { out[i] = g.p + k * gap; }); });
    return out;
  }

  // ---- state ------------------------------------------------------------------------------------
  var app, root, strip, canvas, marks, base = null;
  var dirty = true, dom = null, frozenDom = null, lastW = 0, lastDpr = 0, lastTop = -1, markKey = '';
  var editorShown = false;   // remembered in localStorage (read in init)
  var presentShown = false;

  function shown() { return app.presenting ? presentShown : editorShown; }
  function toggle() {
    if (app.presenting) presentShown = !presentShown;
    else { editorShown = !editorShown; localStorage.setItem('timeline.minimap', editorShown ? 'shown' : 'hidden'); }
    sync();
  }
  /** Show/hide the strip for the current mode (editor or presentation). */
  function sync() {
    var s = shown();
    document.body.classList.toggle('has-minimap', s);   // toasts move up, off the strip
    if (root.hidden === !s) return;
    root.hidden = !s;
    dirty = true;
    app.invalidate();
  }
  function docChanged() { dirty = true; }

  function currentDomain() {
    if (frozenDom) return frozenDom;
    if (dirty || !dom) dom = domain(app.store.doc);
    if (dom) return dom;
    // empty document: a window around the visible range
    var v = app.view, span = v.width * v.msPerPx, c = v.start + span / 2;
    return { start: c - 2.5 * span, end: c + 2.5 * span };
  }

  // ---- drawing ----------------------------------------------------------------------------------
  function topOf(doc) { return doc.views.length ? MARK_H : 4; }

  function drawBase(W, dpr, sc, top) {
    var doc = app.store.doc, col = TL.layout.color;
    base = base || document.createElement('canvas');
    base.width = Math.round(W * dpr); base.height = Math.round(H * dpr);
    var g = base.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    var bottom = H - 4;
    // spans: faint shading over the content height
    doc.spans.forEach(function (s) {
      var x0 = Math.max(-1, sc.xOf(s.start)), x1 = Math.min(W + 1, sc.xOf(s.end));
      if (x1 < 0 || x0 > W) return;
      g.globalAlpha = Math.min(0.5, s.opacity * 0.9 + 0.05);
      g.fillStyle = s.color;
      g.fillRect(x0, top, Math.max(1, x1 - x0), bottom - top);
    });
    g.globalAlpha = 1;
    // search / tag filter: hidden events are left out, dimmed ones drawn faintly
    var f = TL.filter && TL.filter.current(), evs = doc.events, faint = null;
    if (f) {
      var hit = doc.events.filter(f.match);
      if (!f.hide) faint = doc.events.filter(function (e) { return !f.match(e); });
      evs = hit;
    }
    var dense = (bottom - top - 2) / Math.max(1, doc.rows.length) < MIN_BAND, dmax = 0;
    if (dense && f && !f.hide) { var all = density(doc.events, sc, W); for (var k = 0; k < all.length; k++) if (all[k] > dmax) dmax = all[k]; }
    if (faint) {
      g.globalAlpha = 0.25;
      if (dense) drawDensity(g, doc.events, sc, W, top + 2, bottom, dmax);
      else drawBands(g, doc, faint, sc, W, top, bottom);
      g.globalAlpha = 1;
    }
    if (dense) drawDensity(g, evs, sc, W, top + 2, bottom, dmax);
    else drawBands(g, doc, evs, sc, W, top, bottom);
    // phase lines
    doc.phases.forEach(function (p) {
      var x = Math.round(sc.xOf(p.time)) + 0.5;
      if (x < 0 || x > W) return;
      g.strokeStyle = col.deepen(p.color);
      g.lineWidth = 1;
      g.setLineDash(p.dash ? [3, 2] : []);
      g.beginPath(); g.moveTo(x, top); g.lineTo(x, bottom); g.stroke();
    });
    g.setLineDash([]);
  }

  /** Many rows: an area chart of how many events run at each moment (square-root scale). */
  function drawDensity(g, events, sc, W, top, bottom, scaleMax) {
    var d = density(events, sc, W), max = 0, i;
    for (i = 0; i < d.length; i++) if (d[i] > max) max = d[i];
    if (scaleMax) max = scaleMax;   // dimmed + matching layers share one scale
    if (!max) return;
    var h = bottom - top, sq = Math.sqrt(max);
    g.fillStyle = DENSITY;
    g.beginPath();
    g.moveTo(0, bottom);
    for (i = 0; i < d.length; i++) {
      var y = d[i] ? bottom - Math.max(1.5, h * Math.sqrt(d[i]) / sq) : bottom;
      g.lineTo(i, y); g.lineTo(i + 1, y);
    }
    g.lineTo(d.length, bottom);
    g.closePath();
    g.fill();
  }

  /** Few rows: one compressed band per row, events in their colours. */
  function drawBands(g, doc, events, sc, W, top, bottom) {
    var rb = bands(doc.rows.length, top + 1, bottom - 1), rowIdx = {}, rowCol = {};
    doc.rows.forEach(function (r, i) { rowIdx[r.id] = i; rowCol[r.id] = r.color; });
    events.forEach(function (ev) {
      var b = rb[rowIdx[ev.rowId]];
      if (!b) return;
      var x0 = sc.xOf(ev.start), x1 = ev.end == null ? x0 : sc.xOf(ev.end);
      if (x1 < -2 || x0 > W + 2) return;
      var h = Math.min(b.h > 3 ? b.h - 1.5 : b.h, 8), y = b.y + (b.h - h) / 2;
      g.fillStyle = ev.color || rowCol[ev.rowId] || TL.model.FALLBACK_COLOR;
      if (ev.end == null || x1 - x0 < 2) g.fillRect(Math.round(x0) - 1, y, 2, h);
      else g.fillRect(Math.max(-1, x0), y, Math.min(W + 1, x1) - Math.max(-1, x0), h);
    });
  }

  function update() {
    if (!root || root.hidden) return;
    var W = Math.max(50, strip.clientWidth), dpr = (window.devicePixelRatio || 1) * (app.uiScale || 1);
    var doc = app.store.doc, top = topOf(doc), d = currentDomain(), sc = scale(d, W);
    var redrawBase = dirty || W !== lastW || dpr !== lastDpr || top !== lastTop || !dom;
    if (redrawBase) {
      drawBase(W, dpr, sc, top);
      dirty = false; lastW = W; lastDpr = dpr; lastTop = top;
      if (canvas.width !== Math.round(W * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
      canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    }
    updateMarks(sc, W);

    var g = canvas.getContext('2d'), v = app.view, bottom = H - 4;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    var fx0 = sc.xOf(v.start), fx1 = sc.xOf(v.start + v.width * v.msPerPx);
    if (fx1 - fx0 < 3) { var cx = (fx0 + fx1) / 2; fx0 = cx - 1.5; fx1 = cx + 1.5; }
    var cx0 = Math.max(-2, fx0), cx1 = Math.min(W + 2, fx1);
    // visible part: a white "lens" on the grey strip
    if (cx1 > cx0) { g.fillStyle = '#ffffff'; g.fillRect(cx0, top - 2, cx1 - cx0, bottom - top + 4); }
    g.drawImage(base, 0, 0, W, H);
    if (cx1 > cx0) {
      g.strokeStyle = TL.render.ACCENT;
      g.lineWidth = 1.5;
      roundRect(g, cx0 + 0.75, top - 1.25, cx1 - cx0 - 1.5, bottom - top + 2.5, 2.5);
      g.stroke();
    } else {
      // visible range is outside the overview: an arrow at that edge
      g.fillStyle = TL.render.ACCENT;
      var right = fx0 > W, ax = right ? W - 2 : 2, my = (top + bottom) / 2, s = right ? -1 : 1;
      g.beginPath(); g.moveTo(ax, my); g.lineTo(ax + s * 6, my - 5); g.lineTo(ax + s * 6, my + 5); g.closePath(); g.fill();
    }
  }
  function roundRect(g, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    g.beginPath();
    g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
    g.closePath();
  }

  /** Saved views as small numbered buttons in the marker lane (HTML, so they get tooltips). */
  function updateMarks(sc, W) {
    var views = app.store.doc.views, act = app.activeViewId, esc = TL.render.esc;
    var key = W + '|' + sc.msPerPx + '|' + sc.xOf(0) + '|' + views.map(function (v) { return v.id + v.name + v.start + v.end; }).join(',');
    if (key !== markKey) {
      markKey = key;
      // views close together would stack their markers on top of each other: spread them out
      var pos = spread(views.map(function (v) {
        return (Math.max(0, sc.xOf(v.start)) + Math.min(W, sc.xOf(v.end))) / 2;
      }), MARK_GAP, 9, W - 9);
      marks.innerHTML = views.map(function (v, i) {
        var x0 = Math.max(0, sc.xOf(v.start)), x1 = Math.min(W, sc.xOf(v.end)), c = pos[i];
        return '<span class="mm-range" style="left:' + x0.toFixed(1) + 'px;width:' + Math.max(1, x1 - x0).toFixed(1) + 'px" data-view="' + v.id + '"></span>' +
          '<button type="button" class="mm-mark" style="left:' + c.toFixed(1) + 'px" data-i="' + i + '" data-view="' + v.id + '" data-tip="' + esc(v.name) + '"' +
          (i < 9 ? ' data-key="' + (i + 1) + '"' : '') + ' aria-label="Jump to ' + esc(v.name) + '">' + (i + 1) + '</button>';
      }).join('');
    }
    Array.prototype.forEach.call(marks.children, function (el) { el.classList.toggle('on', el.getAttribute('data-view') === act); });
  }

  // ---- interaction ------------------------------------------------------------------------------
  function localX(e) { return (e.clientX - strip.getBoundingClientRect().left) / (app.uiScale || 1); }
  function frameX(sc) {
    var v = app.view;
    return [sc.xOf(v.start), sc.xOf(v.start + v.width * v.msPerPx)];
  }
  function userMoved() { TL.views.stop(); if (TL.present) TL.present.unlock(); }

  var drag = null;
  function onDown(e) {
    if (e.button !== 0 || e.target.closest('.mm-mark')) return;
    e.preventDefault();
    userMoved();
    var W = strip.clientWidth, d = currentDomain(), sc = scale(d, W), x = localX(e), f = frameX(sc);
    var part = hitFrame(f[0], f[1], x);
    var v = app.view, span = v.width * v.msPerPx;
    if (part === 'out') {
      // centre the view there, then keep dragging it
      app.setView(sc.tOf(x) - span / 2, v.msPerPx);
      part = 'move';
    }
    frozenDom = d;
    drag = { id: e.pointerId, x0: x, part: part, start: app.view.start, end: app.view.start + span, sc: sc };
    try { strip.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    strip.classList.add('dragging');
    TL.ui.hideTip();
  }
  function onMove(e) {
    var x = localX(e);
    if (!drag) {
      if (e.target.closest('.mm-mark')) { strip.style.cursor = ''; return; }
      var sc = scale(currentDomain(), strip.clientWidth), f = frameX(sc), p = hitFrame(f[0], f[1], x);
      strip.style.cursor = p === 'l' || p === 'r' ? 'ew-resize' : p === 'move' ? 'grab' : 'pointer';
      return;
    }
    if (e.pointerId !== drag.id) return;
    var dt = (x - drag.x0) * drag.sc.msPerPx, w = app.view.width, minSpan = w * 250;
    if (drag.part === 'move') app.setView(drag.start + dt, app.view.msPerPx);
    else if (drag.part === 'l') { var s = Math.min(drag.start + dt, drag.end - minSpan); app.setView(s, (drag.end - s) / w); }
    else { var en = Math.max(drag.end + dt, drag.start + minSpan); app.setView(drag.start, (en - drag.start) / w); }
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null; frozenDom = null;
    strip.classList.remove('dragging');
    app.invalidate();
  }
  function onWheel(e) {
    e.preventDefault();
    userMoved();
    var unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    var dX = e.deltaX * unit, dY = e.deltaY * unit;
    if (e.shiftKey || Math.abs(dX) > Math.abs(dY)) {
      var sc = scale(currentDomain(), strip.clientWidth);
      app.setView(app.view.start + (e.shiftKey ? (dX || dY) : dX) * sc.msPerPx, app.view.msPerPx);
    } else app.zoomAt(Math.exp(dY * 0.0018));
  }
  function onMarkClick(e) {
    var b = e.target.closest('.mm-mark');
    if (b) TL.views.jumpTo(+b.getAttribute('data-i'));
  }

  function init(a) {
    app = a;
    editorShown = localStorage.getItem('timeline.minimap') === 'shown';
    root = document.getElementById('minimap');
    strip = document.getElementById('mmStrip');
    canvas = document.getElementById('mmCanvas');
    marks = document.getElementById('mmMarks');
    root.hidden = !shown();
    document.body.classList.toggle('has-minimap', !root.hidden);
    strip.addEventListener('pointerdown', onDown);
    strip.addEventListener('pointermove', onMove);
    strip.addEventListener('pointerup', onUp);
    strip.addEventListener('pointercancel', onUp);
    strip.addEventListener('lostpointercapture', onUp);
    strip.addEventListener('wheel', onWheel, { passive: false });
    marks.addEventListener('click', onMarkClick);
  }

  TL.minimap = {
    init: init, update: update, toggle: toggle, sync: sync, shown: function () { return !!root && !root.hidden; },
    docChanged: docChanged, domain: domain, scale: scale, hitFrame: hitFrame, bands: bands,
    density: density, spread: spread, H: H
  };
})();
