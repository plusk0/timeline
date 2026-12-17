/* main.js — application state, rendering loop and commands. Wires the UI modules together.
 *
 * UI state (not in the store): view {start, msPerPx, width}, selection, active tool, snap setting.
 * Everything that changes the document goes through TL.Store (change / begin-preview-end).
 */
(function () {
  var TL = window.TL;
  var L = TL.layout, C = L.C, T = TL.time, M = TL.model, ui = TL.ui;

  var MIN_MS_PER_PX = 250;                       // ~4 px per second: minutes are comfortable
  var MAX_MS_PER_PX = 100000 * 365.25 * 86400000 / 1000; // ~100 000 years over 1000 px

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    scroller: $('scroller'), body: $('body'), axis: $('axis'), axisWrap: $('axisWrap'),
    headers: $('rowHeaders'), inspector: $('inspector'), title: $('titleInput'), dirty: $('dirtyDot'),
    corner: $('corner'), timeline: $('timeline'), table: $('tableView')
  };

  var app = TL.app = {
    els: els,
    store: new TL.Store(M.createDocument()),
    view: { start: 0, msPerPx: 3600000 / 40, width: 800 },
    sel: new Set(),
    tool: null,         // null | 'link'
    linkFrom: null,     // source event id while the link tool is active
    ghost: null,        // temporary link line while dragging from a handle
    snapSetting: localStorage.getItem('timeline.snap') || 'auto',
    renaming: null,     // row id being renamed inline
    lay: null,
    dragLayout: null,   // set by interact.js during an event drag (see TL.layout.compute opts.drag)
    inspectorOpen: localStorage.getItem('timeline.inspector') !== 'closed',
    activeViewId: null, // saved view last jumped to / saved (see views.js)
    presenting: false,  // presentation mode (see present.js): read-only, no chrome
    uiScale: 1,         // CSS zoom of the timeline while presenting; pointer px / uiScale = layout px
    mode: localStorage.getItem('timeline.mode') === 'table' ? 'table' : 'timeline',   // timeline | table
    filter: { q: '', tags: [], hide: false },   // search / tag filter (see filter.js); not saved
    rowAnchor: null     // last plainly clicked row header (Shift+click selects the range from it)
  };

  // ---- view ------------------------------------------------------------------------------------
  function clampScale(s) { return Math.max(MIN_MS_PER_PX, Math.min(MAX_MS_PER_PX, s)); }

  app.setView = function (start, msPerPx) {
    app.view.msPerPx = clampScale(msPerPx);
    app.view.start = start;
    clampView();
    app.invalidate();
  };
  /** Keep the visible range inside the representable time range (JS Date: about ±275 000 years). */
  function clampView() {
    var v = app.view, span = v.width * v.msPerPx;
    if (!isFinite(v.start)) v.start = 0;
    // a little inside the hard limits, so axis ticks (floored to 10 000 years) stay representable
    v.start = Math.max(T.MIN_T * 0.985, Math.min(T.MAX_T * 0.985 - span, v.start));
  }
  /** Zoom by `factor` (>1 = zoom out) keeping the time under body-x `x` fixed. */
  app.zoomAt = function (factor, x) {
    if (x == null) x = app.view.width / 2;
    var t = L.tOf(app.view, x);
    var s = clampScale(app.view.msPerPx * factor);
    app.setView(t - x * s, s);
  };
  app.showRange = function (a, b) {
    if (!(b > a)) { a -= T.DAY; b += T.DAY; }
    var pad = (b - a) * 0.06;
    var w = Math.max(app.view.width, 200);
    // leave room for labels drawn to the right of the last items
    var usable = Math.max(w - 140, 100);
    var s = clampScale((b - a + 2 * pad) / usable);
    // range wider than the furthest zoom-out: centre it instead of showing only its start
    if ((b - a + 2 * pad) / usable > s) app.setView((a + b) / 2 - w * s / 2, s);
    else app.setView(a - pad, s);
  };
  app.fit = function () {
    var ext = M.extent(app.store.doc);
    if (!ext) { defaultView(); return; }
    app.showRange(ext.start, ext.end);
  };
  function defaultView() {
    var now = new Date();
    var today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    app.showRange(today - 2 * T.DAY, today + 12 * T.DAY);
  }
  /** Show exactly the time range [start, end] across the current body width. */
  app.showExact = function (start, end) {
    app.measure();
    app.setView(start, (end - start) / app.view.width);
  };
  app.measure = function () { app.view.width = bodyWidth(); };
  app.visibleRange = function () {
    return { start: Math.round(app.view.start), end: Math.round(app.view.start + app.view.width * app.view.msPerPx) };
  };
  app.visibleCenter = function () { return app.view.start + app.view.width * app.view.msPerPx / 2; };

  /** Snap a time according to the setting. Unsnapped (Alt, or snap off) it is still rounded to a
   *  whole unit of at most one screen pixel (1 s, 1 min, …), so free placement gives no odd seconds.
   *  The result stays inside the representable time range. */
  var FREE_STEPS = [1000, 5000, 15000, T.MIN, 5 * T.MIN, 15 * T.MIN, T.HOUR, T.DAY];
  app.snap = function (ms, noSnap) {
    var t;
    if (noSnap || app.snapSetting === 'off') {
      var step = FREE_STEPS[0];
      FREE_STEPS.forEach(function (s) { if (s <= app.view.msPerPx) step = s; });
      t = Math.round(ms / step) * step;
    } else t = T.snap(ms, app.snapSetting, app.view.msPerPx);
    return T.clamp(isFinite(t) ? t : Math.round(ms));
  };

  // ---- selection --------------------------------------------------------------------------------
  app.kindOf = function (id) { var f = M.find(app.store.doc, id); return f ? f.kind : null; };
  /** Select ids. additive: toggle/add (events only mix with events). */
  app.select = function (ids, additive) {
    ids = ids || [];
    if (!additive) app.sel = new Set(ids);
    else {
      var kind = ids.length ? app.kindOf(ids[0]) : null;
      var cur = app.sel.size ? app.kindOf(app.sel.values().next().value) : null;
      // events mix with events, rows with rows (to group them); anything else replaces
      if ((kind !== 'event' && kind !== 'row') || (cur && cur !== kind)) app.sel = new Set();
      ids.forEach(function (id) { if (app.sel.has(id)) app.sel.delete(id); else app.sel.add(id); });
    }
    app.invalidate(true);
  };
  /** find(id) for the current document; with many ids to look up, one pass builds an index first. */
  function finder(n) {
    var doc = app.store.doc;
    if (n < 16) return function (id) { return M.find(doc, id); };
    var ix = M.index(doc);
    return function (id) { return ix.get(id) || null; };
  }
  app.selected = function () {
    var find = finder(app.sel.size), out = [];
    app.sel.forEach(function (id) { var f = find(id); if (f) out.push(f); });
    return out;
  };
  function pruneSelection() {
    var doc = app.store.doc, changed = false, find = finder(app.sel.size);
    app.sel.forEach(function (id) { if (!find(id)) { app.sel.delete(id); changed = true; } });
    if (app.linkFrom && !M.find(doc, app.linkFrom)) app.linkFrom = null;
    return changed;
  }

  // ---- rendering --------------------------------------------------------------------------------
  var frame = 0, inspectorDirty = false, topH = 0, clipY = null, headerKey = '';
  var headersHTML = '';   // last row header markup: unchanged (pan, zoom) = not parsed again
  var FILL_MAX = 3;   // presentation: rows grow to at most this many times their natural height
  /** Schedule a render on the next animation frame. inspector=true forces an inspector rebuild. */
  app.invalidate = function (inspector) {
    if (inspector) inspectorDirty = true;
    if (!frame) frame = requestAnimationFrame(render);
  };
  app.renderNow = function () { if (frame) cancelAnimationFrame(frame); render(); };

  function bodyWidth() {
    syncHeader();
    // table view: the timeline is hidden (no size); the table takes its place, so its width minus
    // the row header column is what the timeline will get (keeps views, saving and new items right)
    if (els.timeline.hidden) return els.table.clientWidth ? Math.max(100, els.table.clientWidth - headerW) : app.view.width;
    return Math.max(100, els.scroller.clientWidth - els.headers.offsetWidth);
  }
  /** Row header column: fits the longest row name at the current text size (TL.layout.headerWidth),
   *  at least the stylesheet's --header-w (196 px, 140 px on narrow windows), at most 25 % of the
   *  window. Set before the body width is measured, so views are shown exactly. */
  var headerW = 0;
  function syncHeader() {
    var min = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-w')) || C.HEADER_W;
    var w = L.headerWidth(app.store.doc, min, Math.round(0.25 * window.innerWidth / (app.uiScale || 1)));
    if (w !== headerW) { headerW = w; els.timeline.style.setProperty('--header-w', w + 'px'); }
  }

  function render() {
    frame = 0;
    var doc = app.store.doc, view = app.view;
    view.width = bodyWidth();
    clampView();
    if (app.mode === 'table') {
      // the hidden timeline is not drawn (it is rebuilt when it is shown again)
      TL.table.update();
      TL.toolbar.update();
      TL.inspector.update(inspectorDirty);
      inspectorDirty = false;
      return;
    }
    var lay = app.lay = L.compute(doc, view, { drag: app.dragLayout, filter: TL.filter.current() });
    // the axis height sets the scroller's height: update it before measuring the scroller
    if (lay.topH !== topH) { topH = lay.topH; els.timeline.style.setProperty('--top-h', topH + 'px'); }
    // row header (HTML) sizes follow the display settings (compute applied them to C)
    var hk = C.HEADER_SIZE + '|' + C.ROW_PAD + '|' + C.LANE_H;
    if (hk !== headerKey) {
      headerKey = hk;
      var ts = els.timeline.style;
      ts.setProperty('--rh-size', C.HEADER_SIZE + 'px');
      ts.setProperty('--rh-mid', (C.ROW_PAD + C.LANE_H / 2) + 'px');
      ts.setProperty('--rh-chip', (C.ROW_PAD + 4) + 'px');
    }
    var vh = els.scroller.clientHeight, st = els.scroller.scrollTop;
    // presenting: few rows grow (up to FILL_MAX x) to fill the screen below the axis instead of leaving it empty
    if (app.presenting) L.stretch(lay, vh, FILL_MAX, fillBasis(doc, view));
    var bodyH = Math.max(lay.height, vh);
    // draw only the rows in (and one screen around) the visible part; see the scroll listener
    clipY = { top: st - vh, bottom: st + 2 * vh };
    var single = app.sel.size === 1 ? app.sel.values().next().value : null;
    var pres = app.presenting;
    var ctx = {
      doc: doc, lay: lay, view: view, height: bodyH, sel: pres ? new Set() : app.sel, live: true, clipY: clipY,
      emptyTip: doc.events.length || pres ? null : (doc.rows.length ? 'Double-click a row to add an event' : 'Double-click to add a row and an event'),
      linkFrom: pres ? null : app.linkFrom, ghost: pres ? null : app.ghost,
      handleFor: single && lay.boxes[single] && !app.tool && !pres ? single : null
    };
    els.body.setAttribute('width', view.width);
    els.body.setAttribute('height', bodyH);
    els.body.innerHTML = TL.render.body(ctx);
    els.axis.setAttribute('width', view.width);
    els.axis.setAttribute('height', lay.topH);
    els.axis.innerHTML = TL.render.axis(ctx);
    els.body.classList.toggle('tool-link', app.tool === 'link');
    renderHeaders(lay);
    TL.minimap.update();
    if (app.mode === 'table') TL.table.update();
    TL.toolbar.update();
    TL.inspector.update(inspectorDirty);
    inspectorDirty = false;
  }

  /** Row heights the fill caps are measured against during an animated jump: blended from the
   *  start's to the target's natural heights along the jump (both cached per jump), so the caps change
   *  smoothly and a lane that comes or goes on the way moves things by one lane height, as in the
   *  editor, not by FILL_MAX lane heights. null otherwise (the natural heights are used). */
  var basisCache = null;
  function fillBasis(doc, view) {
    var j = TL.views.jump();
    if (!j) { basisCache = null; return null; }
    var c = basisCache, w = view.width;
    var natural = function (r) {
      return L.compute(doc, { start: r.start, msPerPx: (r.end - r.start) / w, width: w }).rows.map(function (x) { return x.h; });
    };
    if (!c || c.j !== j || c.doc !== doc || c.w !== w) c = basisCache = { j: j, doc: doc, w: w, a: natural(j.from), b: natural(j.to) };
    return c.a.map(function (h, i) { return h + (c.b[i] - h) * j.e; });
  }

  function renderHeaders(lay) {
    if (app.renaming) {
      headersHTML = '';   // the DOM has the inline editor: rebuild once the rename ends
      // keep the inline editor alive; only resize rows
      Array.prototype.forEach.call(els.headers.children, function (div) {
        var r = lay.rowById[div.getAttribute('data-row')] || groupSlot(lay, div.getAttribute('data-group'));
        if (r) div.style.height = r.h + 'px';
      });
      return;
    }
    var esc = TL.render.esc, I = TL.icons.get, pres = app.presenting;
    var blocks = M.blocks(app.store.doc), nb = blocks.length, parity = 0;
    var blockOf = {};
    blocks.forEach(function (b, i) { if (b.group) blockOf[b.group.id] = i; else blockOf[b.rows[0].id] = i; });
    var html = lay.slots.map(function (r) {
      var odd = r.kind !== 'band' && (parity++ % 2 === 1);
      if (r.kind === 'band' || r.kind === 'summary') {
        var g = r.group, gsel = app.sel.has(g.id) && !pres, open = r.kind === 'band';
        var cnt = r.rows.length;
        return '<div class="gh' + (open ? '' : ' collapsed') + (gsel ? ' sel' : '') + '" data-group="' + g.id + '" style="height:' + r.h + 'px;--g:' + g.color + '">' +
          '<div class="gh-line"' + (r.pad ? ' style="margin-top:' + r.pad + 'px"' : '') + '>' +
          '<button class="gh-chev" data-act="toggle" data-tip="' + (open ? 'Collapse group' : 'Expand group') + '" data-key="Alt+click: all groups" aria-expanded="' + open + '" aria-label="' + (open ? 'Collapse group' : 'Expand group') + '">' + I(open ? 'down' : 'next', 14) + '</button>' +
          '<span class="gh-chip"></span>' +
          '<div class="gh-name" tabindex="0" role="button" aria-pressed="' + gsel + '" data-tip="' + esc(g.name) + '&#10;Drag to move the group, double-click or F2 to rename">' + esc(g.name) + '</div>' +
          (open ? '' : '<span class="gh-count" data-tip="' + cnt + (cnt === 1 ? ' row' : ' rows') + ' in this group">' + cnt + '</span>') +
          '</div></div>';
      }
      var row = r.row, sel = app.sel.has(row.id) && !pres;
      var bi = blockOf[row.groupId || row.id], first, last;
      if (r.group) {
        var mem = blocks[bi].rows, k = mem.indexOf(row);
        first = k === 0; last = k === mem.length - 1;
      } else { first = bi === 0; last = bi === nb - 1; }
      return '<div class="rh' + (odd ? ' alt' : '') + (sel ? ' sel' : '') + (r.group ? ' in-group' : '') + '" data-row="' + row.id + '" style="height:' + r.h + 'px' + (r.group ? ';--g:' + r.group.color : '') + '">' +
        '<label class="rh-chip" style="background:' + row.color + '" data-tip="Row colour">' +
        '<input type="color" value="' + row.color + '" tabindex="-1" style="opacity:0;width:0;height:0;border:0;padding:0;position:absolute"></label>' +
        '<div class="rh-name" tabindex="0" role="button" aria-pressed="' + sel + '"' + (r.pad ? ' style="margin-top:' + r.pad + 'px"' : '') + ' data-tip="' + esc(row.name) + '&#10;Drag to reorder (also into or out of a group), double-click or F2 to rename, Ctrl+click to select several">' + esc(row.name) + '</div>' +
        '<div class="rh-tools">' +
        '<button data-act="up" data-tip="Move row up"' + (first ? ' disabled' : '') + ' aria-label="Move row up">' + I('up', 15) + '</button>' +
        '<button data-act="down" data-tip="Move row down"' + (last ? ' disabled' : '') + ' aria-label="Move row down">' + I('down', 15) + '</button>' +
        '<button data-act="del" class="danger" data-tip="Delete row and its events" aria-label="Delete row">' + I('trash', 15) + '</button>' +
        '</div></div>';
    }).join('');
    if (html !== headersHTML) {
      // the rebuild must not drop the keyboard focus (a row name or one of its tools)
      var fa = document.activeElement, keep = null;
      if (fa && fa !== els.headers && els.headers.contains(fa)) {
        var hd = fa.closest('[data-row], [data-group]');
        if (hd) keep = { hd: hd.hasAttribute('data-row') ? '[data-row="' + hd.getAttribute('data-row') + '"]' : '[data-group="' + hd.getAttribute('data-group') + '"]', act: fa.getAttribute('data-act') };
      }
      headersHTML = html; els.headers.innerHTML = html;
      if (keep) {
        // the name first: its focus shows the row's tools, which can take the focus only then
        var nm = els.headers.querySelector(keep.hd + ' [tabindex="0"]'), tb = keep.act && els.headers.querySelector(keep.hd + ' [data-act="' + keep.act + '"]');
        if (nm) nm.focus({ preventScroll: true });
        if (tb && !tb.disabled) tb.focus({ preventScroll: true });
      }
    }
    // the body svg must be at least as tall as the scroller; headers follow lay.height
    els.headers.style.minHeight = lay.height + 'px';
  }
  function groupSlot(lay, id) {
    if (!id) return null;
    for (var i = 0; i < lay.groups.length; i++) if (lay.groups[i].group.id === id) return lay.groups[i];
    return null;
  }

  // ---- table view / reveal ----------------------------------------------------------------------
  /** Switch between the timeline and the table (UI state, remembered on this computer). */
  app.setMode = function (mode) {
    if (mode !== 'table') mode = 'timeline';
    if (app.presenting && mode === 'table') return;
    var was = app.mode;
    app.mode = mode;
    localStorage.setItem('timeline.mode', mode);
    els.timeline.hidden = mode === 'table';
    els.table.hidden = mode !== 'table';
    if (mode === 'table') { cancelTool(); TL.views.close(); }
    if (was !== mode && mode === 'timeline') { app.measure(); }
    app.invalidate(true);
    app.renderNow();
  };
  /**
   * Select an event and bring it into sight: in the table its line scrolls into view; on the
   * timeline (or with opts.timeline, which switches there) the view centres on it, keeping the zoom
   * unless the event (with its uncertainty) is wider than most of the screen.
   */
  app.reveal = function (id, opts) {
    var f = M.find(app.store.doc, id);
    if (!f || f.kind !== 'event') return;
    app.select([id]);
    if (opts && opts.timeline && app.mode !== 'timeline') app.setMode('timeline');
    if (app.mode === 'table') { app.renderNow(); TL.table.scrollTo(id); return; }
    var ev = f.item, a = ev.startMin != null ? ev.startMin : ev.start;
    var b = ev.endMax != null ? ev.endMax : (ev.end != null ? ev.end : ev.start);
    var span = app.view.width * app.view.msPerPx;
    TL.views.stop(); TL.present.unlock();
    if (b - a > span * 0.8) app.showRange(a, b);
    else app.setView((a + b) / 2 - span / 2, app.view.msPerPx);
    app.renderNow();
    var box = app.lay.boxes[id];
    if (box) {
      var sc = els.scroller;
      if (box.y < sc.scrollTop + 10 || box.y + box.h > sc.scrollTop + sc.clientHeight - 10) {
        sc.scrollTop = Math.max(0, box.cy - sc.clientHeight / 2);
        app.renderNow();
      }
    }
  };

  // ---- document lifecycle -----------------------------------------------------------------------
  var autosaveTimer = 0, autosaveWarned = false;
  function scheduleAutosave() {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(function () {
      if (app.store.dirty) autosaveNow();
    }, 1500);
  }
  function autosaveNow() {
    writeView();
    if (TL.fileio.autosave(app.store.doc) || autosaveWarned) return;
    autosaveWarned = true;   // once per session
    ui.toast('Too large for automatic recovery: save to a file', { timeout: 8000 });
  }
  /** Quietly store the visible range in the doc (no history entry). */
  function writeView() { app.store.doc.view = app.visibleRange(); }

  function updateTitle() {
    var doc = app.store.doc;
    if (document.activeElement !== els.title && els.title.value !== (doc.title || '')) {
      els.title.value = doc.title || '';
      TL.toolbar.fit();   // a longer title may need the room of the zoom readout
    }
    var name = TL.fileio.currentName();
    els.title.setAttribute('data-tip', name ? 'Title  (file: ' + name + ')' : 'Title');
    document.title = (app.store.dirty ? '• ' : '') + (doc.title || 'Timeline');
    els.dirty.classList.toggle('on', app.store.dirty);
  }

  function loadDoc(doc, opts) {
    TL.present.stop(true);  // a running presentation or jump belongs to the old document
    TL.views.reset();
    app.store.replace(doc);
    app.sel = new Set(); app.linkFrom = null; app.tool = null; app.rowAnchor = null;
    TL.filter.reset();
    TL.minimap.docChanged();
    TL.views.docChanged();
    app.view.width = bodyWidth();
    if (doc.view && doc.view.end > doc.view.start) {
      app.setView(doc.view.start, (doc.view.end - doc.view.start) / app.view.width);
    } else app.fit();
    if (opts && opts.dirty) app.store.markDirty();
    updateTitle();
    app.invalidate(true);
  }

  /** Commit the text field being edited (fields commit on 'change', which fires on blur). Commands
   *  that hide the field or replace the document call this first, so the typed text is not lost. */
  function commitField() {
    var a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) a.blur();
  }

  function confirmDiscard() {
    if (!app.store.dirty) return Promise.resolve(true);
    return ui.confirm('Discard unsaved changes?', 'The current timeline has changes that are not saved.', 'Discard', true);
  }

  function report(err) {
    console.error(err);
    ui.toast(err && err.message ? err.message : String(err), { timeout: 6000 });
  }

  // ---- commands ---------------------------------------------------------------------------------
  var cmd = app.cmd = {};

  cmd.newDoc = function () {
    commitField();
    confirmDiscard().then(function (ok) {
      if (!ok) return;
      TL.fileio.reset();
      TL.fileio.clearAutosave();
      loadDoc(M.createDocument());
    });
  };
  cmd.open = function () {
    commitField();
    confirmDiscard().then(function (ok) {
      if (!ok) return null;
      return TL.fileio.open().then(function (r) {
        if (!r) return;
        loadDoc(r.doc);
        ui.toast('Opened ' + r.name);
      });
    }).catch(report);
  };
  cmd.save = function (saveAs) {
    commitField();
    writeView();
    return TL.fileio.save(app.store.doc, { saveAs: !!saveAs }).then(function (name) {
      if (!name) return;
      app.store.markSaved();
      updateTitle();
      ui.toast('Saved ' + name);
    }).catch(report);
  };
  cmd.saveAs = function () { return cmd.save(true); };
  cmd.undo = function () { cancelTool(); app.store.undo(); };
  cmd.redo = function () { cancelTool(); app.store.redo(); };

  function targetRowId() {
    var doc = app.store.doc, rid = null;
    app.selected().forEach(function (f) {
      if (rid) return;
      if (f.kind === 'row') rid = f.item.id;
      if (f.kind === 'event') rid = f.item.rowId;
    });
    return rid || (doc.rows[0] && doc.rows[0].id);
  }
  /** Default duration for new events: the longest round duration (1 min … 10 000 years) that is at
   *  most ~90 px at the current zoom (at least 1 min). */
  var NICE = [[1, 'minute'], [5, 'minute'], [15, 'minute'], [30, 'minute'], [1, 'hour'], [2, 'hour'], [6, 'hour'], [12, 'hour'],
    [1, 'day'], [2, 'day'], [7, 'day'], [1, 'month'], [3, 'month'], [1, 'year'], [10, 'year'], [100, 'year'], [1000, 'year'], [10000, 'year']];
  function defaultDuration(start) {
    var want = 90 * app.view.msPerPx, d = T.MIN;
    NICE.forEach(function (n) { var x = T.add(start, n[1], n[0]) - start; if (x <= want) d = x; });
    return isFinite(d) && d > 0 ? d : want;
  }
  app.defaultDuration = defaultDuration;

  cmd.addRow = function () {
    var row;
    app.store.change('Add row', function (d) { row = M.addRow(d); });
    app.select([row.id]);
    // the table shows no row headers: name the row in the inspector there
    if (app.mode === 'table') { app.focusLabel(); return; }
    app.renderNow();
    app.startRename(row.id);
  };
  cmd.addEvent = function (moment) {
    var doc = app.store.doc, ev;
    if (!doc.rows.length) app.store.change('Add row', function (d) { M.addRow(d); });
    var rowId = targetRowId();
    var start = app.snap(app.visibleCenter() - (moment ? 0 : 45 * app.view.msPerPx));
    app.store.change(moment ? 'Add milestone' : 'Add event', function (d) {
      ev = M.addEvent(d, { rowId: rowId, start: start, end: moment ? null : start + defaultDuration(start), label: moment ? 'Milestone' : 'New event' });
    });
    app.select([ev.id]);
    app.focusLabel();
  };
  /** Create event at time t in row (used by double-click). */
  app.createEventAt = function (rowId, t, noSnap) {
    var ev, start = app.snap(t, noSnap);
    app.store.change('Add event', function (d) {
      ev = M.addEvent(d, { rowId: rowId, start: start, end: start + defaultDuration(start), label: 'New event' });
    });
    app.select([ev.id]);
    app.focusLabel();
  };
  cmd.addPhase = function () {
    var p;
    app.store.change('Add phase line', function (d) { p = M.addPhase(d, { time: app.snap(app.visibleCenter()), label: 'Phase' }); });
    app.select([p.id]);
    app.focusLabel();
  };
  cmd.addSpan = function () {
    var s, w = app.view.width * app.view.msPerPx;
    var a = app.snap(app.visibleCenter() - w * 0.12), b = app.snap(app.visibleCenter() + w * 0.12);
    app.store.change('Add span', function (d) { s = M.addSpan(d, { start: a, end: b, label: 'Span' }); });
    app.select([s.id]);
    app.focusLabel();
  };
  cmd.toggleLinkTool = function () {
    if (app.tool === 'link') { cancelTool(); return; }
    app.tool = 'link';
    // a single selected event becomes the source right away
    var only = app.selected();
    app.linkFrom = only.length === 1 && only[0].kind === 'event' ? only[0].item.id : null;
    app.invalidate();
  };
  function cancelTool() {
    if (app.tool || app.linkFrom || app.ghost) { app.tool = null; app.linkFrom = null; app.ghost = null; app.invalidate(); }
  }
  app.cancelTool = cancelTool;
  app.addLink = function (from, to) {
    var ln = null;
    if (!from || !to || from === to) return null;
    var dup = app.store.doc.links.some(function (l) { return l.from === from && l.to === to; });
    if (dup) { ui.toast('These events are already linked'); return null; }
    app.store.change('Add link', function (d) { ln = M.addLink(d, from, to); });
    if (ln) app.select([ln.id]);
    return ln;
  };

  cmd.deleteSel = function () {
    var ids = Array.from(app.sel);
    if (!ids.length) return;
    var rows = app.selected().filter(function (f) { return f.kind === 'row'; }).length;
    var groups = app.selected().filter(function (f) { return f.kind === 'group'; }).length;
    // a selected group is dissolved (its rows stay); deleting it with its rows is in the inspector
    app.store.change(groups && ids.length === groups ? 'Ungroup' : 'Delete', function (d) { M.remove(d, ids); });
    app.sel = new Set();
    app.invalidate(true);
    if (groups && !rows) ui.toast('Group dissolved, its rows stay', { actions: [{ label: 'Undo', onClick: cmd.undo }], timeout: 5000 });
    else if (rows) ui.toast(rows === 1 ? 'Row deleted' : rows + ' rows deleted', { actions: [{ label: 'Undo', onClick: cmd.undo }], timeout: 5000 });
  };
  cmd.duplicateSel = function () {
    var ids = app.selected().filter(function (f) { return f.kind === 'event' || f.kind === 'phase' || f.kind === 'span'; })
      .map(function (f) { return f.item.id; });
    if (!ids.length) return;
    var nids;
    app.store.change('Duplicate', function (d) { nids = M.duplicate(d, ids); });
    app.select(nids || []);
  };
  cmd.zoomIn = function () { app.zoomAt(1 / 1.6); };
  cmd.zoomOut = function () { app.zoomAt(1.6); };
  cmd.fit = function () { app.fit(); };
  cmd.toggleInspector = function () {
    app.inspectorOpen = !app.inspectorOpen;
    localStorage.setItem('timeline.inspector', app.inspectorOpen ? 'open' : 'closed');
    els.inspector.hidden = !app.inspectorOpen;
    app.invalidate(true);
  };
  cmd.captureView = function () { cancelTool(); TL.views.capture(); };
  cmd.toggleViews = function (e, anchor) { TL.views.toggle(anchor); };
  cmd.jumpView = function (i) { return TL.views.jumpTo(i); };
  /** Presentation from the first saved view; fromCurrent: from the active view / what is shown. */
  cmd.present = function (fromCurrent) {
    commitField();   // before setMode hides a table cell being edited
    cancelTool();
    if (app.mode === 'table') app.setMode('timeline');
    TL.present.start(!!fromCurrent);
  };
  cmd.toggleTable = function () { app.setMode(app.mode === 'table' ? 'timeline' : 'table'); };
  cmd.find = function () { TL.filter.focus(); };
  cmd.toggleMinimap = function () { TL.minimap.toggle(); };
  cmd.setSnap = function (v) {
    app.snapSetting = v;
    localStorage.setItem('timeline.snap', v);
    app.invalidate();
  };

  cmd.importTable = function () {
    var file;
    TL.fileio.pickFile('.csv,.tsv,.txt,.xlsx').then(function (f) {
      if (!f) return null;
      file = f;
      return TL.importer.readTable(f);
    }).then(function (table) {
      if (!table) return null;
      if (!table.length) { ui.toast('The file contains no rows'); return null; }
      return ui.importDialog(table, file.name).then(function (r) {
        if (!r) return;
        var res;
        app.store.change('Import', function (d) { res = TL.importer.apply(d, table, r.mapping, { hasHeader: r.hasHeader }); });
        app.sel = new Set();
        app.fit();
        var msg = 'Imported ' + res.added + ' event' + (res.added === 1 ? '' : 's') + (res.skipped ? ', skipped ' + res.skipped : '');
        var errs = res.errors || [], after = app.store.stateId();
        // Undo only takes back the import itself, not edits made since
        var undo = function () {
          if (app.store.stateId() === after) cmd.undo();
          else ui.toast('Changed since the import: undo step by step (Ctrl+Z)');
        };
        var acts = [{ label: 'Undo', onClick: undo }];
        // problems stay on screen until dismissed; Details lists them (and still offers Undo)
        if (errs.length) acts.unshift({ label: 'Details', onClick: function () { importDetails(msg, errs, undo); } });
        if (errs.length) acts.push({ label: 'OK', quiet: true });
        ui.toast(msg, { timeout: errs.length ? 0 : 8000, actions: acts });
      });
    }).catch(report);
  };

  /** The import's problems (line by line) in a dialog, with Undo. */
  function importDetails(msg, errs, undo) {
    var list = TL.ui.el('ul', 'import-errors', errs.map(function (e) { return '<li>' + TL.render.esc(e) + '</li>'; }).join('') +
      (errs.length >= 20 ? '<li>…</li>' : ''));
    ui.modal({ title: msg, body: list, buttons: [{ label: 'Undo import', value: 'undo' }, { label: 'OK', primary: true, value: 'ok' }] })
      .then(function (v) { if (v === 'undo') undo(); });
  }

  function exportView() {
    return { start: app.view.start, msPerPx: app.view.msPerPx, width: app.view.width };
  }
  // the image exports show what the timeline shows: hidden events stay hidden, dimmed stay dimmed
  function exportOpts() { return { filter: TL.filter.current() }; }
  cmd.exportSVG = function () { try { TL.exporter.exportSVG(app.store.doc, exportView(), exportOpts()); } catch (e) { report(e); } };
  cmd.exportPNG = function () { TL.exporter.exportPNG(app.store.doc, exportView(), 2, exportOpts()).catch(report); };
  cmd.print = function () { commitField(); TL.exporter.print(app.store.doc, exportView(), exportOpts()); };
  /** CSV for Excel (semicolons, BOM). With an active filter only the matching events. */
  cmd.exportCSV = function () {
    try {
      var doc = app.store.doc, f = TL.filter.current();
      var evs = f ? doc.events.filter(f.match) : null;
      var text = TL.exporter.toCSV(doc, { events: evs || undefined });
      TL.fileio.download(new Blob([text], { type: 'text/csv;charset=utf-8' }), TL.exporter.baseName(doc) + '.csv');
      if (evs) ui.toast('Exported ' + evs.length + ' of ' + doc.events.length + ' events (filtered)');
    } catch (e) { report(e); }
  };

  // ---- row groups -------------------------------------------------------------------------------
  /** Collapse / expand a group (a document change: undoable, saved). all: every group follows. */
  app.toggleGroup = function (groupId, all) {
    var f = M.find(app.store.doc, groupId);
    if (!f || f.kind !== 'group' || app.presenting) return;
    var to = !f.item.collapsed;
    var ids = all ? app.store.doc.groups.map(function (g) { return g.id; }) : [groupId];
    app.store.change(to ? (all ? 'Collapse all groups' : 'Collapse group') : (all ? 'Expand all groups' : 'Expand group'), function (d) {
      ids.forEach(function (id) { M.update(d, id, { collapsed: to }); });
    });
  };
  /** Put rows into a new group, select it and start naming it. */
  cmd.groupRows = function (rowIds) {
    rowIds = (rowIds || []).filter(function (id) { return app.kindOf(id) === 'row'; });
    if (!rowIds.length) return null;
    var g;
    app.store.change('Group rows', function (d) {
      // a palette colour no other group uses yet (cycling when all are taken)
      var used = {}; d.groups.forEach(function (x) { used[x.color] = true; });
      var free = M.PALETTE.filter(function (c) { return !used[c]; });
      var color = free.length ? free[0] : M.PALETTE[d.groups.length % M.PALETTE.length];
      g = M.addGroup(d, { name: 'Group ' + (d.groups.length + 1), color: color }, rowIds);
    });
    app.select([g.id]);
    app.focusLabel();
    return g;
  };

  // ---- inline row rename ------------------------------------------------------------------------
  app.startRename = function (rowId) {
    var row = M.find(app.store.doc, rowId);
    var isGroup = row && row.kind === 'group';
    var div = els.headers.querySelector(isGroup ? '[data-group="' + rowId + '"]' : '[data-row="' + rowId + '"]');
    if (!div || !row) return;
    app.renaming = rowId;
    headersHTML = '';
    var name = div.querySelector(isGroup ? '.gh-name' : '.rh-name');
    var inp = document.createElement('input');
    inp.className = 'rh-input';
    inp.value = row.item.name;
    inp.setAttribute('aria-label', isGroup ? 'Group name' : 'Row name');
    name.replaceWith(inp);
    inp.focus(); inp.select();
    var done = false;
    function finish(commit) {
      if (done) return; done = true;
      app.renaming = null;
      var v = inp.value.trim();
      if (commit && v && v !== row.item.name) app.store.change(isGroup ? 'Rename group' : 'Rename row', function (d) { M.update(d, rowId, { name: v }); });
      else app.invalidate(true);
    }
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    inp.addEventListener('blur', function () { finish(true); });
  };

  app.focusLabel = function () {
    if (!app.inspectorOpen) cmd.toggleInspector();
    app.renderNow();
    // after the pointer's default mousedown handling, which would move focus to <body>
    setTimeout(TL.inspector.focusFirst, 0);
  };

  // ---- wiring -----------------------------------------------------------------------------------
  app.store.on('change', function () {
    if (pruneSelection()) inspectorDirty = true;
    TL.minimap.docChanged();
    TL.views.docChanged();
    updateTitle();
    scheduleAutosave();
    app.invalidate();
  });
  app.store.on('dirty', updateTitle);

  els.title.addEventListener('change', function () {
    var v = els.title.value.trim() || 'Untitled timeline';
    if (v !== app.store.doc.title) app.store.change('Rename timeline', function (d) { d.title = v; });
    else els.title.value = v;
  });
  els.title.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); els.title.blur(); }
    if (e.key === 'Escape') { els.title.value = app.store.doc.title; els.title.blur(); }
  });

  window.addEventListener('beforeunload', function (e) {
    if (app.store.dirty) { autosaveNow(); e.preventDefault(); e.returnValue = ''; }
  });
  window.addEventListener('resize', function () { app.invalidate(); });
  els.scroller.addEventListener('scroll', function () {
    // re-render when scrolling gets close to the edge of the drawn band
    if (!clipY) return;
    var st = els.scroller.scrollTop, vh = els.scroller.clientHeight, m = vh / 3;
    if ((clipY.top > 0 && st < clipY.top + m) || st + vh > clipY.bottom - m) app.invalidate();
  }, { passive: true });

  // ---- start ------------------------------------------------------------------------------------
  els.inspector.hidden = !app.inspectorOpen;
  TL.filter.init(app);
  TL.table.init(app);
  els.timeline.hidden = app.mode === 'table';
  els.table.hidden = app.mode !== 'table';
  TL.toolbar.build(document.getElementById('toolbar'), els.corner);
  TL.interact.init(app);
  TL.views.init(app);
  TL.settings.init(app);
  TL.minimap.init(app);
  TL.present.init(app);
  app.view.width = bodyWidth();
  defaultView();
  updateTitle();
  TL.toolbar.fit();
  app.invalidate(true);

  // Crash recovery: the copies are kept (fileio's recovery list) until restored or discarded, while
  // new work is autosaved as usual, so neither is lost by another crash or by closing the window.
  function offerRecovery(rec) {
    var when = rec._autosave && rec._autosave.savedAt ? new Date(rec._autosave.savedAt) : null;
    var label = 'Unsaved timeline “' + (rec.title || 'Untitled') + '”' +
      (when ? ' from ' + when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
    ui.toast(label, {
      timeout: 0,
      actions: [
        { label: 'Restore', onClick: function () {
          confirmDiscard().then(function (ok) {
            if (!ok) { offerRecovery(rec); return; }
            TL.fileio.reset();   // not the file opened meanwhile: Save asks where to save it
            loadDoc(rec, { dirty: true });
            autosaveNow();       // stored as the current work before the recovered copy is dropped
            TL.fileio.dropRecovered(rec);
          });
        } },
        { label: 'Discard', quiet: true, onClick: function () { TL.fileio.dropRecovered(rec); } }
      ]
    });
  }
  TL.fileio.takeAutosaves().forEach(function (rec) {
    if (rec.events.length || rec.phases.length || rec.spans.length || rec.rows.length > 1) offerRecovery(rec);
    else TL.fileio.dropRecovered(rec);
  });
})();
