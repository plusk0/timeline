/* TL.interact — pointer, wheel and keyboard interaction.
 *
 * Drags use the store's gesture API: begin() once the pointer has moved a few px, mutate
 * store.doc directly + preview() on every move, end(label) on release (one undo step),
 * cancel() on Esc. All positions are recomputed from the values at gesture start, so
 * snapping never accumulates error.
 */
(function () {
  var TL = window.TL = window.TL || {};
  var L, C, M, app, els;
  var drag = null;          // active gesture state
  var lastDown = null;      // for double-click detection that survives re-renders
  var DRAG_THRESHOLD = 3;

  function isField(t) {
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  }
  function local(e, svg) {
    var r = svg.getBoundingClientRect(), k = app.uiScale || 1;   // CSS zoom while presenting
    return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k };
  }
  function hitInfo(e) {
    var g = e.target.closest ? e.target.closest('[data-id]') : null;
    var p = e.target.closest ? e.target.closest('[data-part]') : null;
    return g ? { id: g.getAttribute('data-id'), kind: g.getAttribute('data-kind'), part: p ? p.getAttribute('data-part') : 'move' } : null;
  }
  /** Event box under a body point (geometry based; includes outside labels). */
  function eventAt(x, y) {
    var boxes = app.lay.boxes, best = null;
    for (var id in boxes) {
      var b = boxes[id], right = b.inside || !b.text ? b.x1 : b.labelX + b.labelW;
      if (x >= b.x0 - 3 && x <= right + 3 && y >= b.y - 3 && y <= b.y + b.h + 3) { best = b; }
    }
    return best;
  }
  function isDouble(e, info) {
    var now = performance.now();
    var key = info ? info.id : 'bg';
    var dbl = lastDown && now - lastDown.t < 450 && Math.abs(e.clientX - lastDown.x) < 5 && Math.abs(e.clientY - lastDown.y) < 5 && lastDown.key === key;
    lastDown = dbl ? null : { t: now, x: e.clientX, y: e.clientY, key: key };
    return dbl;
  }

  // ---- gesture helpers --------------------------------------------------------------------------
  /* drag = { svg, p0, t0, started, pointerId, gesture, label, move(dx, dy, p, alt, dt), onBegin, onEnd,
   *          autoScroll: 'xy' | 'x' | 'y' | falsy }
   * dt is the time under the pointer now minus at the start, so it stays right while the view
   * scrolls (auto-scroll at the edges, wheel) during the drag. */
  function startDrag(e, svg, o) {
    drag = o;
    drag.svg = svg;
    drag.p0 = local(e, svg);
    drag.t0 = L.tOf(app.view, drag.p0.x);
    drag.started = false;
    drag.pointerId = e.pointerId;
    drag.last = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
    try { svg.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
  }
  function begin() {
    if (drag.started) return;
    drag.started = true;
    if (drag.gesture) app.store.begin();
    if (drag.onBegin) drag.onBegin();
    TL.ui.hideTip();
  }
  function finish(cancelled) {
    if (!drag) return;
    var d = drag;
    drag = null;
    stopAutoScroll();
    try { d.svg.releasePointerCapture(d.pointerId); } catch (_) { /* ignore */ }
    els.body.classList.remove('panning');
    app.dragLayout = null;
    if (d.started && d.gesture) {
      if (cancelled) app.store.cancel(); else app.store.end(d.label);
    }
    if (d.onEnd) d.onEnd(cancelled, d.started);
    app.invalidate();
  }

  /** Applies the drag for pointer state `e` ({clientX, clientY, altKey}). */
  function step(e) {
    var p = local(e, drag.svg);
    var dx = p.x - drag.p0.x, dy = p.y - drag.p0.y;
    if (!drag.started) {
      if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return;
      begin();
    }
    drag.move(dx, dy, p, e.altKey, L.tOf(app.view, p.x) - drag.t0);
    if (drag.gesture) app.store.preview(); else app.invalidate();
  }

  function onMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.last = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
    step(drag.last);
    if (drag && drag.started && drag.autoScroll) autoScroll();
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    finish(false);
  }

  // ---- auto-scroll while dragging near (or past) the edges of the timeline ----------------------
  var scrollFrame = 0;
  var EDGE = 32, MAX_SPEED = 22;
  function edgeSpeed(pos, lo, hi) {
    if (pos < lo + EDGE) return -Math.min(MAX_SPEED, Math.ceil((lo + EDGE - pos) / EDGE * MAX_SPEED / 2));
    if (pos > hi - EDGE) return Math.min(MAX_SPEED, Math.ceil((pos - (hi - EDGE)) / EDGE * MAX_SPEED / 2));
    return 0;
  }
  function autoScroll() {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(function tick() {
      scrollFrame = 0;
      if (!drag || !drag.started || !drag.autoScroll) return;
      var e = drag.last, vx = 0, vy = 0;
      if (drag.autoScroll !== 'y') {
        var br = els.body.getBoundingClientRect();
        vx = edgeSpeed(e.clientX, br.left, br.left + app.view.width);
      }
      if (drag.autoScroll !== 'x') {
        var sr = els.scroller.getBoundingClientRect(), sc = els.scroller;
        vy = edgeSpeed(e.clientY, sr.top, sr.bottom);
        if (vy < 0 && sc.scrollTop <= 0) vy = 0;
        if (vy > 0 && sc.scrollTop >= sc.scrollHeight - sc.clientHeight) vy = 0;
      }
      if (!vx && !vy) return;
      if (vx) app.view.start += vx * app.view.msPerPx;
      if (vy) els.scroller.scrollTop += vy;
      step(e);
      scrollFrame = requestAnimationFrame(tick);
    });
  }
  function stopAutoScroll() { if (scrollFrame) { cancelAnimationFrame(scrollFrame); scrollFrame = 0; } }

  // ---- body -------------------------------------------------------------------------------------
  /** Manual navigation: stop a running jump animation, release the presentation's locked view. */
  function userNav() { TL.views.stop(); TL.present.unlock(); }

  /** Presenting: read-only. Drag pans, a plain click goes to the next saved view. */
  function presentDown(e, svg) {
    if (e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    startPan(e, svg, function (cancelled, moved) { if (!moved && !cancelled && e.button === 0) TL.views.next(); });
  }

  function onBodyDown(e) {
    if (app.presenting) { presentDown(e, els.body); return; }
    if (e.button === 1) { e.preventDefault(); startPan(e, els.body); return; }
    if (e.button !== 0) return;
    var p = local(e, els.body);
    var info = hitInfo(e);
    var dbl = isDouble(e, info);

    // Link tool: click source, then target
    if (app.tool === 'link') {
      var b = info && info.kind === 'event' ? info : null;
      if (!b) { var eb = eventAt(p.x, p.y); if (eb) b = { id: eb.ev.id }; }
      if (!b) { app.cancelTool(); return; }
      if (!app.linkFrom) { app.linkFrom = b.id; app.invalidate(); }
      else if (b.id !== app.linkFrom) { var from = app.linkFrom; app.cancelTool(); app.addLink(from, b.id); }
      return;
    }

    if (info && info.part === 'handle') { startLinkDrag(e, info.id); return; }

    if (info && info.kind === 'event') {
      if (dbl) { app.select([info.id]); app.focusLabel(); return; }
      startEventDrag(e, info.id, info.part);
      return;
    }
    if (info && info.kind === 'phase') { startPhaseDrag(e, els.body, info.id); return; }
    if (info && info.kind === 'link') {
      app.select([info.id]);
      return;
    }

    // Empty background
    if (dbl) {
      var doc = app.store.doc;
      if (!doc.rows.length) app.store.change('Add row', function (d) { M.addRow(d); });
      app.renderNow();
      var r = L.rowAt(app.lay, p.y);
      if (r) app.createEventAt(r.row.id, L.tOf(app.view, p.x), e.altKey);
      return;
    }
    startPan(e, els.body, function (cancelled, moved) {
      if (!moved && !(e.shiftKey || e.ctrlKey || e.metaKey)) app.select([]);
    });
  }

  function startPan(e, svg, onEnd) {
    var v0 = app.view.start, s0 = els.scroller.scrollTop, cx0 = e.clientX, cy0 = e.clientY;
    startDrag(e, svg, {
      gesture: false,
      onBegin: userNav,
      move: function () {
        // screen deltas: body-local y would shift with the scrolling it causes
        var c = drag.last, k = app.uiScale || 1;
        els.body.classList.add('panning');
        app.view.start = v0 - (c.clientX - cx0) / k * app.view.msPerPx;
        if (svg === els.body) els.scroller.scrollTop = s0 - (c.clientY - cy0) / k;
      },
      onEnd: onEnd
    });
  }

  function startEventDrag(e, id, part) {
    var additive = e.shiftKey || e.ctrlKey || e.metaKey;
    var wasSelected = app.sel.has(id);
    if (!wasSelected) app.select([id], additive);
    var doc = app.store.doc;
    var rowIndex = {};
    doc.rows.forEach(function (r, i) { rowIndex[r.id] = i; });
    // Resizing affects only the grabbed event; moving affects the whole (event) selection
    var ids = part === 'l' || part === 'r' ? [id] : Array.from(app.sel).filter(function (x) { return app.kindOf(x) === 'event'; });
    if (ids.indexOf(id) < 0) ids.push(id);
    var orig = {};
    ids.forEach(function (x) { var ev = M.find(doc, x).item; orig[x] = { start: ev.start, end: ev.end, row: rowIndex[ev.rowId] }; });
    var prim = orig[id];
    var minRow = Infinity, maxRow = -Infinity;
    ids.forEach(function (x) { minRow = Math.min(minRow, orig[x].row); maxRow = Math.max(maxRow, orig[x].row); });
    var isMoment = prim.end == null;
    if (isMoment) part = 'move';

    startDrag(e, els.body, {
      gesture: true, autoScroll: part === 'move' ? 'xy' : 'x',
      label: part === 'move' ? (ids.length > 1 ? 'Move events' : 'Move event') : 'Resize event',
      onBegin: function () {
        // freeze the rows: dragged events float, no row changes height under the pointer
        var lay = app.lay, fl = {}, lanes = {}, rowH = {};
        ids.forEach(function (x) { fl[x] = true; lanes[x] = lay.boxes[x] ? lay.boxes[x].lane : 0; });
        lay.rows.forEach(function (r) { rowH[r.row.id] = r.h; });
        app.dragLayout = { float: fl, lanes: lanes, rowH: rowH };
      },
      move: function (dx, dy, p, alt, dtRaw) {
        var d = app.store.doc;
        var find = function (x) { var f = M.find(d, x); return f && f.item; };
        if (part === 'move') {
          var ns = app.snap(prim.start + dtRaw, alt), dt = ns - prim.start;
          var target = L.rowAt(app.lay, p.y);
          var dRow = target ? target.index - prim.row : 0;
          dRow = Math.max(-minRow, Math.min(d.rows.length - 1 - maxRow, dRow));
          ids.forEach(function (x) {
            var ev = find(x), o = orig[x];
            if (!ev) return;
            ev.start = o.start + dt;
            ev.end = o.end == null ? null : o.end + dt;
            ev.rowId = d.rows[o.row + dRow].id;
          });
        } else {
          var ev = find(id);
          if (part === 'l') ev.start = Math.min(app.snap(prim.start + dtRaw, alt), prim.end);
          else ev.end = Math.max(app.snap(prim.end + dtRaw, alt), prim.start);
        }
      },
      onEnd: function (cancelled, moved) {
        if (moved || cancelled) return;
        // plain click: toggle with modifier, otherwise select only this one
        if (additive && wasSelected) app.select([id], true);
        else if (!additive && app.sel.size > 1) app.select([id]);
      }
    });
  }

  function startPhaseDrag(e, svg, id) {
    app.select([id]);
    var ph = M.find(app.store.doc, id).item, t0 = ph.time;
    startDrag(e, svg, {
      gesture: true, label: 'Move phase line', autoScroll: 'x',
      move: function (dx, dy, p, alt, dt) {
        var f = M.find(app.store.doc, id);
        if (f) f.item.time = app.snap(t0 + dt, alt);
      }
    });
  }

  function startSpanDrag(e, id, part) {
    app.select([id]);
    var s = M.find(app.store.doc, id).item, a0 = s.start, b0 = s.end;
    startDrag(e, els.axis, {
      gesture: true, label: part === 'move' ? 'Move span' : 'Resize span', autoScroll: 'x',
      move: function (dx, dy, p, alt, dtRaw) {
        var f = M.find(app.store.doc, id);
        if (!f) return;
        var sp = f.item;
        if (part === 'move') { var ns = app.snap(a0 + dtRaw, alt); sp.start = ns; sp.end = b0 + (ns - a0); }
        else if (part === 'l') sp.start = Math.min(app.snap(a0 + dtRaw, alt), b0);
        else sp.end = Math.max(app.snap(b0 + dtRaw, alt), a0);
      }
    });
  }

  function startLinkDrag(e, fromId) {
    startDrag(e, els.body, {
      gesture: false, autoScroll: 'xy',
      move: function (dx, dy, p) {
        var b = app.lay.boxes[fromId];
        if (!b) return;
        var x1 = (b.inside || !b.text ? b.x1 : b.labelX + b.labelW) + 11;
        app.ghost = { x1: x1, y1: b.cy, x2: p.x, y2: p.y };
        app.linkFrom = fromId;
      },
      onEnd: function (cancelled, moved) {
        var g = app.ghost;
        app.ghost = null; app.linkFrom = null;
        app.invalidate();
        if (cancelled || !moved || !g) return;
        var t = eventAt(g.x2, g.y2);
        if (t && t.ev.id !== fromId) app.addLink(fromId, t.ev.id);
      }
    });
  }

  // ---- axis (marker band) -----------------------------------------------------------------------
  function onAxisDown(e) {
    if (app.presenting) { presentDown(e, els.axis); return; }
    if (e.button === 1) { e.preventDefault(); startPan(e, els.axis); return; }
    if (e.button !== 0) return;
    var info = hitInfo(e);
    if (info && info.kind === 'phase') { startPhaseDrag(e, els.axis, info.id); return; }
    if (info && info.kind === 'span') { startSpanDrag(e, info.id, info.part); return; }
    startPan(e, els.axis);
  }

  // ---- wheel ------------------------------------------------------------------------------------
  function onWheel(e) {
    var unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    var dX = e.deltaX * unit, dY = e.deltaY * unit;
    var overAxis = els.axisWrap.contains(e.target);
    if (e.ctrlKey || e.metaKey || e.shiftKey || Math.abs(dX) > Math.abs(dY) || overAxis) userNav();
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      var x = local(e, els.body).x;
      app.zoomAt(Math.exp(dY * 0.0018), x);
      return;
    }
    if (e.shiftKey || Math.abs(dX) > Math.abs(dY) || overAxis) {
      e.preventDefault();
      var d = e.shiftKey ? (dX || dY) : (Math.abs(dX) > Math.abs(dY) ? dX : dY);
      app.view.start += d / (app.uiScale || 1) * app.view.msPerPx;
      app.invalidate();
    }
    // otherwise: native vertical scrolling of the rows
  }

  // ---- row headers ------------------------------------------------------------------------------
  function onHeaderDown(e) {
    if (app.presenting) return;
    var rh = e.target.closest('.rh');
    if (!rh || e.button !== 0) return;
    var id = rh.getAttribute('data-row');
    var act = e.target.closest('button[data-act]');
    if (act || e.target.closest('.rh-chip') || e.target.closest('.rh-input')) return;
    var dbl = isDouble(e, { id: 'row:' + id });
    if (dbl) { e.preventDefault(); app.startRename(id); return; }
    if (!app.sel.has(id) || app.sel.size !== 1) app.select([id]);
    startRowDrag(e, id);
  }

  /** Drag a row header up/down to reorder rows; a line shows where it will be inserted. */
  var dropLine = null;
  function startRowDrag(e, id) {
    var from = app.store.doc.rows.findIndex(function (r) { return r.id === id; });
    var to = from;
    startDrag(e, els.headers, {
      gesture: false, autoScroll: 'y',
      move: function (dx, dy, p) {
        var rows = app.lay.rows, slot = rows.length;
        for (var i = 0; i < rows.length; i++) { if (p.y < rows[i].y + rows[i].h / 2) { slot = i; break; } }
        to = slot > from ? slot - 1 : slot;   // index after removal
        if (!dropLine) {
          dropLine = document.createElement('div');
          dropLine.className = 'row-drop';
          els.timeline.appendChild(dropLine);
          els.headers.classList.add('dragging');
        }
        var y = slot < rows.length ? rows[slot].y : app.lay.height;
        var top = els.headers.getBoundingClientRect().top - els.timeline.getBoundingClientRect().top + y;
        var sr = els.scroller.getBoundingClientRect(), tr = els.timeline.getBoundingClientRect();
        top = Math.max(sr.top - tr.top, Math.min(sr.bottom - tr.top - 2, top - 1));
        dropLine.style.top = top + 'px';
        dropLine.hidden = to === from;
      },
      onEnd: function (cancelled, moved) {
        if (dropLine) { dropLine.remove(); dropLine = null; }
        els.headers.classList.remove('dragging');
        if (cancelled || !moved || to === from) return;
        app.store.change('Move row', function (d) { M.moveRow(d, id, to - from); });
      }
    });
  }
  function onHeaderClick(e) {
    if (app.presenting) return;
    var act = e.target.closest('button[data-act]');
    if (!act) return;
    var id = act.closest('.rh').getAttribute('data-row');
    var a = act.getAttribute('data-act');
    if (a === 'up' || a === 'down') app.store.change('Move row', function (d) { M.moveRow(d, id, a === 'up' ? -1 : 1); });
    if (a === 'del') { app.sel = new Set([id]); app.cmd.deleteSel(); }
  }
  function onHeaderColour(e) {
    if (e.target.type !== 'color') return;
    var id = e.target.closest('.rh').getAttribute('data-row');
    var c = e.target.value.toLowerCase();
    app.store.change('Row colour', function (d) { M.update(d, id, { color: c }); });
  }

  // ---- keyboard ---------------------------------------------------------------------------------
  function onKey(e) {
    var ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), cmd = app.cmd;
    // F5 never reloads the page (a clicker's "start" button sends it); it presents (Shift+F5: from
    // the current view) unless a dialog is open or a drag is running. Ctrl+F5 still reloads.
    if (e.key === 'F5' && !ctrl && !app.presenting) {
      e.preventDefault();
      if (!TL.ui.modalOpen && !drag) cmd.present(e.shiftKey);
      return;
    }
    if (TL.ui.modalOpen) return;
    if (app.presenting) { TL.present.onKey(e); return; }
    if (drag && e.key === 'Escape') { e.preventDefault(); finish(true); return; }
    if (e.key === 'Alt' && drag) { e.preventDefault(); return; }
    if (ctrl && k === 's') { e.preventDefault(); if (document.activeElement && isField(document.activeElement)) document.activeElement.blur(); e.shiftKey ? cmd.saveAs() : cmd.save(); return; }
    if (ctrl && k === 'o') { e.preventDefault(); cmd.open(); return; }
    if (ctrl && k === 'p') { e.preventDefault(); cmd.print(); return; }
    if (ctrl && k === 'd' && isField(e.target)) { e.preventDefault(); return; }  // not Edge's "add favourite"
    if (isField(e.target)) return;
    if (ctrl && k === 'z') { e.preventDefault(); e.shiftKey ? cmd.redo() : cmd.undo(); return; }
    if (ctrl && k === 'y') { e.preventDefault(); cmd.redo(); return; }
    if (ctrl && k === 'd') { e.preventDefault(); cmd.duplicateSel(); return; }
    if (ctrl && k === 'a') {
      e.preventDefault();
      app.select(app.store.doc.events.map(function (x) { return x.id; }));
      return;
    }
    if (ctrl || e.altKey) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); cmd.deleteSel(); return; }
    if (e.key === 'Escape') {
      if (app.tool || app.linkFrom) app.cancelTool(); else if (app.sel.size) app.select([]);
      return;
    }
    if (k === 'l') { cmd.toggleLinkTool(); return; }
    if (k === 'f') { cmd.fit(); return; }
    if (k === 'i') { cmd.toggleInspector(); return; }
    if (k === 'v') { cmd.captureView(); return; }
    if (k === 'm') { cmd.toggleMinimap(); return; }
    if (/^[1-9]$/.test(e.key) && !e.shiftKey) { if (!drag) cmd.jumpView(+e.key - 1); return; }
    if (e.key === '+' || e.key === '=') { cmd.zoomIn(); return; }
    if (e.key === '-' || e.key === '_') { cmd.zoomOut(); return; }
  }
  function onKeyUp(e) { if (e.key === 'Alt' && drag) e.preventDefault(); }

  function init(a) {
    app = a; els = a.els; L = TL.layout; C = L.C; M = TL.model;
    els.body.addEventListener('pointerdown', onBodyDown);
    els.axis.addEventListener('pointerdown', onAxisDown);
    [els.body, els.axis, els.headers].forEach(function (svg) {
      svg.addEventListener('pointermove', onMove);
      svg.addEventListener('pointerup', onUp);
      svg.addEventListener('pointercancel', function (e) { if (drag && e.pointerId === drag.pointerId) finish(true); });
      svg.addEventListener('lostpointercapture', function (e) { if (drag && e.pointerId === drag.pointerId) finish(false); });
    });
    els.scroller.addEventListener('wheel', onWheel, { passive: false });
    els.axisWrap.addEventListener('wheel', onWheel, { passive: false });
    els.headers.addEventListener('pointerdown', onHeaderDown);
    els.headers.addEventListener('click', onHeaderClick);
    els.headers.addEventListener('change', onHeaderColour);
    document.addEventListener('keydown', onKey);
    document.addEventListener('keyup', onKeyUp);
    // middle-click autoscroll would fight with panning
    els.body.addEventListener('mousedown', function (e) { if (e.button === 1) e.preventDefault(); });
  }

  TL.interact = { init: init, isDragging: function () { return !!drag; } };
})();
