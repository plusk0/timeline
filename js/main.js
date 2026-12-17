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
    corner: $('corner'), timeline: $('timeline')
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
    uiScale: 1          // CSS zoom of the timeline while presenting; pointer px / uiScale = layout px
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

  /** Snap a time according to the setting (Alt disables). */
  app.snap = function (ms, noSnap) {
    return noSnap ? Math.round(ms) : T.snap(ms, app.snapSetting, app.view.msPerPx);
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
      if (kind !== 'event' || (cur && cur !== 'event')) app.sel = new Set();
      ids.forEach(function (id) { if (app.sel.has(id)) app.sel.delete(id); else app.sel.add(id); });
    }
    app.invalidate(true);
  };
  app.selected = function () {
    var doc = app.store.doc, out = [];
    app.sel.forEach(function (id) { var f = M.find(doc, id); if (f) out.push(f); });
    return out;
  };
  function pruneSelection() {
    var doc = app.store.doc, changed = false;
    app.sel.forEach(function (id) { if (!M.find(doc, id)) { app.sel.delete(id); changed = true; } });
    if (app.linkFrom && !M.find(doc, app.linkFrom)) app.linkFrom = null;
    return changed;
  }

  // ---- rendering --------------------------------------------------------------------------------
  var frame = 0, inspectorDirty = false, topH = 0, clipY = null, headerKey = '';
  var FILL_MAX = 3;   // presentation: rows grow to at most this many times their natural height
  /** Schedule a render on the next animation frame. inspector=true forces an inspector rebuild. */
  app.invalidate = function (inspector) {
    if (inspector) inspectorDirty = true;
    if (!frame) frame = requestAnimationFrame(render);
  };
  app.renderNow = function () { if (frame) cancelAnimationFrame(frame); render(); };

  function bodyWidth() {
    syncHeader();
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
    var lay = app.lay = L.compute(doc, view, app.dragLayout ? { drag: app.dragLayout } : null);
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
      // keep the inline editor alive; only resize rows
      Array.prototype.forEach.call(els.headers.children, function (div) {
        var r = lay.rowById[div.getAttribute('data-row')];
        if (r) div.style.height = r.h + 'px';
      });
      return;
    }
    var esc = TL.render.esc, I = TL.icons.get, n = lay.rows.length;
    els.headers.innerHTML = lay.rows.map(function (r, i) {
      var row = r.row, sel = app.sel.has(row.id) && !app.presenting;
      return '<div class="rh' + (i % 2 ? ' alt' : '') + (sel ? ' sel' : '') + '" data-row="' + row.id + '" style="height:' + r.h + 'px">' +
        '<label class="rh-chip" style="background:' + row.color + '" data-tip="Row colour">' +
        '<input type="color" value="' + row.color + '" tabindex="-1" style="opacity:0;width:0;height:0;border:0;padding:0;position:absolute"></label>' +
        '<div class="rh-name"' + (r.pad ? ' style="margin-top:' + r.pad + 'px"' : '') + ' title="' + esc(row.name) + '&#10;Drag to reorder, double-click to rename">' + esc(row.name) + '</div>' +
        '<div class="rh-tools">' +
        '<button data-act="up" data-tip="Move row up"' + (i === 0 ? ' disabled' : '') + ' aria-label="Move row up">' + I('up', 15) + '</button>' +
        '<button data-act="down" data-tip="Move row down"' + (i === n - 1 ? ' disabled' : '') + ' aria-label="Move row down">' + I('down', 15) + '</button>' +
        '<button data-act="del" class="danger" data-tip="Delete row and its events" aria-label="Delete row">' + I('trash', 15) + '</button>' +
        '</div></div>';
    }).join('');
    // the body svg must be at least as tall as the scroller; headers follow lay.height
    els.headers.style.minHeight = lay.height + 'px';
  }

  // ---- document lifecycle -----------------------------------------------------------------------
  var autosaveTimer = 0, autosaveHold = false;
  function scheduleAutosave() {
    clearTimeout(autosaveTimer);
    if (autosaveHold) return;
    autosaveTimer = setTimeout(function () {
      if (!app.store.dirty) return;
      writeView();
      TL.fileio.autosave(app.store.doc);
    }, 1500);
  }
  /** Quietly store the visible range in the doc (no history entry). */
  function writeView() { app.store.doc.view = app.visibleRange(); }

  function updateTitle() {
    var doc = app.store.doc;
    if (document.activeElement !== els.title) els.title.value = doc.title || '';
    var name = TL.fileio.currentName();
    els.title.title = name ? 'Title  (file: ' + name + ')' : 'Title';
    document.title = (app.store.dirty ? '• ' : '') + (doc.title || 'Timeline');
    els.dirty.classList.toggle('on', app.store.dirty);
  }

  function loadDoc(doc, opts) {
    TL.present.stop(true);  // a running presentation or jump belongs to the old document
    TL.views.reset();
    app.store.replace(doc);
    app.sel = new Set(); app.linkFrom = null; app.tool = null;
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
    confirmDiscard().then(function (ok) {
      if (!ok) return;
      TL.fileio.reset();
      TL.fileio.clearAutosave();
      loadDoc(M.createDocument());
    });
  };
  cmd.open = function () {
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
  /** Default duration for new events: ~90 px at the current zoom, snapped to a sensible unit. */
  function defaultDuration(start) {
    var end = app.snap(start + 90 * app.view.msPerPx);
    return end > start ? end - start : 90 * app.view.msPerPx;
  }
  app.defaultDuration = defaultDuration;

  cmd.addRow = function () {
    var row;
    app.store.change('Add row', function (d) { row = M.addRow(d); });
    app.select([row.id]);
    app.renderNow();
    app.startRename(row.id);
  };
  cmd.addEvent = function (moment) {
    var doc = app.store.doc, ev;
    if (!doc.rows.length) app.store.change('Add row', function (d) { M.addRow(d); });
    var rowId = targetRowId();
    var start = app.snap(app.visibleCenter() - (moment ? 0 : 45 * app.view.msPerPx));
    app.store.change(moment ? 'Add moment' : 'Add event', function (d) {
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
    app.store.change('Delete', function (d) { M.remove(d, ids); });
    app.sel = new Set();
    app.invalidate(true);
    if (rows) ui.toast(rows === 1 ? 'Row deleted' : rows + ' rows deleted', { actions: [{ label: 'Undo', onClick: cmd.undo }], timeout: 5000 });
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
  cmd.present = function (fromCurrent) { cancelTool(); TL.present.start(!!fromCurrent); };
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
        ui.toast(msg, { timeout: 6000, title: (res.errors || []).slice(0, 12).join('\n') });
      });
    }).catch(report);
  };

  function exportView() {
    return { start: app.view.start, msPerPx: app.view.msPerPx, width: app.view.width };
  }
  cmd.exportSVG = function () { try { TL.exporter.exportSVG(app.store.doc, exportView()); } catch (e) { report(e); } };
  cmd.exportPNG = function () { TL.exporter.exportPNG(app.store.doc, exportView(), 2).catch(report); };
  cmd.print = function () { TL.exporter.print(app.store.doc, exportView()); };

  // ---- inline row rename ------------------------------------------------------------------------
  app.startRename = function (rowId) {
    var div = els.headers.querySelector('[data-row="' + rowId + '"]');
    var row = M.find(app.store.doc, rowId);
    if (!div || !row) return;
    app.renaming = rowId;
    var name = div.querySelector('.rh-name');
    var inp = document.createElement('input');
    inp.className = 'rh-input';
    inp.value = row.item.name;
    inp.setAttribute('aria-label', 'Row name');
    name.replaceWith(inp);
    inp.focus(); inp.select();
    var done = false;
    function finish(commit) {
      if (done) return; done = true;
      app.renaming = null;
      var v = inp.value.trim();
      if (commit && v && v !== row.item.name) app.store.change('Rename row', function (d) { M.update(d, rowId, { name: v }); });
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
    if (app.store.dirty) { writeView(); TL.fileio.autosave(app.store.doc); e.preventDefault(); e.returnValue = ''; }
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
  TL.toolbar.build(document.getElementById('toolbar'), els.corner);
  TL.interact.init(app);
  TL.views.init(app);
  TL.settings.init(app);
  TL.minimap.init(app);
  TL.present.init(app);
  app.view.width = bodyWidth();
  defaultView();
  updateTitle();
  app.invalidate(true);

  var rec = TL.fileio.restoreAutosave();
  if (rec && (rec.events.length || rec.phases.length || rec.spans.length || rec.rows.length > 1)) {
    // Hold autosave writes until the user decides, so the recovered copy is not overwritten.
    autosaveHold = true;
    var when = rec._autosave && rec._autosave.savedAt ? new Date(rec._autosave.savedAt) : null;
    var label = 'Unsaved timeline “' + (rec.title || 'Untitled') + '”' +
      (when ? ' from ' + when.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
    ui.toast(label, {
      timeout: 0,
      actions: [
        { label: 'Restore', onClick: function () { autosaveHold = false; loadDoc(rec, { dirty: true }); } },
        { label: 'Discard', quiet: true, onClick: function () { autosaveHold = false; TL.fileio.clearAutosave(); scheduleAutosave(); } }
      ]
    });
  }
})();
