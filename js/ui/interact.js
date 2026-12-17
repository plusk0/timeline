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
      var b = boxes[id], right = L.rightEdge(b);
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

    // Group band / summary row background: click selects the group, double-click toggles it
    var slot = L.slotAt(app.lay, p.y);
    if (slot && slot.kind !== 'row') {
      if (dbl) { app.toggleGroup(slot.group.id); return; }
      startPan(e, els.body, function (cancelled, moved) { if (!moved && !cancelled) app.select([slot.group.id]); });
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
    var box0 = app.lay.boxes[id];
    // events drawn small in a collapsed group are selected, not dragged
    if (box0 && box0.mini) {
      startDrag(e, els.body, { gesture: false, move: function () {}, onEnd: function (c, moved) {
        if (!moved && !additive && app.sel.size > 1) app.select([id]);
      } });
      return;
    }
    // rows that can be dropped into: the visible ones (rows of collapsed groups have no lane)
    var vis = {};
    app.lay.rows.forEach(function (r, i) { vis[r.row.id] = i; });
    // Resizing / uncertainty bounds affect only the grabbed event; moving the whole (event) selection
    var single = part === 'l' || part === 'r' || part === 'umin' || part === 'umax';
    var ix = M.index(doc), kind = function (x) { var f = ix.get(x); return f ? f.kind : null; };
    var ids = single ? [id] : Array.from(app.sel).filter(function (x) { return kind(x) === 'event'; });
    if (ids.indexOf(id) < 0) ids.push(id);
    var orig = {}, lo = Infinity, hi = -Infinity;
    ids.forEach(function (x) {
      var ev = ix.get(x).item;
      orig[x] = { start: ev.start, end: ev.end, startMin: ev.startMin, endMax: ev.endMax, rowId: ev.rowId, vis: vis[ev.rowId] };
      lo = Math.min(lo, ev.startMin != null ? ev.startMin : ev.start);
      hi = Math.max(hi, ev.endMax != null ? ev.endMax : ev.end != null ? ev.end : ev.start);
    });
    ix = null;
    var prim = orig[id];
    // the dragged events (the gesture snapshot is a copy, so store.doc keeps these objects); looked up
    // once per document instead of on every pointer move
    var liveDoc = null, live = null;
    var minRow = Infinity, maxRow = -Infinity;
    ids.forEach(function (x) { if (orig[x].vis != null) { minRow = Math.min(minRow, orig[x].vis); maxRow = Math.max(maxRow, orig[x].vis); } });
    var isMoment = prim.end == null;
    if (isMoment && (part === 'l' || part === 'r')) part = 'move';
    var labels = { move: ids.length > 1 ? 'Move events' : 'Move event', l: 'Resize event', r: 'Resize event', umin: 'Earliest start', umax: 'Latest end' };

    startDrag(e, els.body, {
      gesture: true, autoScroll: part === 'move' ? 'xy' : 'x',
      label: labels[part] || 'Move event',
      onBegin: function () {
        // freeze the rows: dragged events float, no row changes height under the pointer
        var lay = app.lay, fl = {}, lanes = {}, rowH = {};
        ids.forEach(function (x) { fl[x] = true; lanes[x] = lay.boxes[x] ? lay.boxes[x].lane : 0; });
        lay.rows.forEach(function (r) { rowH[r.row.id] = r.h; });
        app.dragLayout = { float: fl, lanes: lanes, rowH: rowH };
      },
      move: function (dx, dy, p, alt, dtRaw) {
        var d = app.store.doc;
        if (liveDoc !== d) {
          var di = M.index(d);
          liveDoc = d; live = {};
          ids.forEach(function (x) { var f = di.get(x); live[x] = f ? f.item : null; });
        }
        var find = function (x) { return live[x]; };
        var reset = function (ev, o) { ev.start = o.start; ev.end = o.end; ev.startMin = o.startMin; ev.endMax = o.endMax; };
        if (part === 'move') {
          // moved as a whole: stop at the ends of the representable time range
          var ns = app.snap(prim.start + dtRaw, alt), dt = M.clampShift(lo, hi, ns - prim.start);
          var target = L.rowAt(app.lay, p.y), rows = app.lay.rows;
          var dRow = target && prim.vis != null ? vis[target.row.id] - prim.vis : 0;
          if (minRow <= maxRow) dRow = Math.max(-minRow, Math.min(rows.length - 1 - maxRow, dRow || 0));
          ids.forEach(function (x) {
            var ev = find(x), o = orig[x];
            if (!ev) return;
            reset(ev, o);
            M.moveEvent(ev, dt);   // keeps the uncertainty bounds with the event
            ev.rowId = o.vis != null ? rows[o.vis + dRow].row.id : o.rowId;
          });
        } else {
          var ev = find(id);
          if (!ev) return;
          reset(ev, prim);
          var last = prim.end == null ? prim.start : prim.end;
          if (part === 'l') {
            // the earliest start moves along, so the uncertainty keeps its width
            ev.start = Math.min(app.snap(prim.start + dtRaw, alt), prim.end);
            if (prim.startMin != null) ev.startMin = TL.time.clamp(prim.startMin + (ev.start - prim.start));
          } else if (part === 'r') {
            ev.end = Math.max(app.snap(prim.end + dtRaw, alt), prim.start);
            if (prim.endMax != null) ev.endMax = TL.time.clamp(prim.endMax + (ev.end - prim.end));
          } else if (part === 'umin') {
            var t0 = app.snap(prim.startMin + dtRaw, alt);
            ev.startMin = t0 < prim.start ? t0 : null;    // dragged onto the start: no uncertainty
          } else if (part === 'umax') {
            var t1 = app.snap(prim.endMax + dtRaw, alt);
            ev.endMax = t1 > last ? t1 : null;
          }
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
        if (part === 'move') { var dt = M.clampShift(a0, b0, app.snap(a0 + dtRaw, alt) - a0); sp.start = a0 + dt; sp.end = b0 + dt; }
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
        var x1 = TL.render.handleX(b);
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
    if (e.button !== 0) return;
    var gh = e.target.closest('.gh');
    if (gh) { onGroupHeaderDown(e, gh.getAttribute('data-group')); return; }
    var rh = e.target.closest('.rh');
    if (!rh) return;
    var id = rh.getAttribute('data-row');
    var act = e.target.closest('button[data-act]');
    if (act || e.target.closest('.rh-chip') || e.target.closest('.rh-input')) return;
    var dbl = isDouble(e, { id: 'row:' + id });
    if (dbl) { e.preventDefault(); app.startRename(id); return; }
    // Ctrl+click toggles a row in the selection, Shift+click selects the range from the last row
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); app.select([id], true); app.rowAnchor = id; return; }
    if (e.shiftKey && app.rowAnchor && app.kindOf(app.rowAnchor) === 'row') {
      e.preventDefault();
      var vis = app.lay.rows.map(function (r) { return r.row.id; });
      var i = vis.indexOf(app.rowAnchor), j = vis.indexOf(id);
      if (i >= 0 && j >= 0) { app.select(vis.slice(Math.min(i, j), Math.max(i, j) + 1)); return; }
    }
    app.rowAnchor = id;
    if (!app.sel.has(id) || app.sel.size !== 1) app.select([id]);
    startRowDrag(e, id);
  }

  function onGroupHeaderDown(e, gid) {
    if (e.target.closest('.rh-input')) return;
    if (e.target.closest('button[data-act="toggle"]')) {
      e.preventDefault();
      app.toggleGroup(gid, e.altKey);   // Alt+click: all groups follow
      return;
    }
    var dbl = isDouble(e, { id: 'group:' + gid });
    if (dbl) { e.preventDefault(); app.startRename(gid); return; }
    if (!app.sel.has(gid) || app.sel.size !== 1) app.select([gid]);
    startGroupDrag(e, gid);
  }

  /** Drop line shown while dragging a row or group header. indent: the row would join a group. */
  var dropLine = null;
  function showDrop(y, hide, indent) {
    if (!dropLine) {
      dropLine = document.createElement('div');
      dropLine.className = 'row-drop';
      els.timeline.appendChild(dropLine);
      els.headers.classList.add('dragging');
    }
    var top = els.headers.getBoundingClientRect().top - els.timeline.getBoundingClientRect().top + y;
    var sr = els.scroller.getBoundingClientRect(), tr = els.timeline.getBoundingClientRect();
    top = Math.max(sr.top - tr.top, Math.min(sr.bottom - tr.top - 2, top - 1));
    dropLine.style.top = top + 'px';
    dropLine.style.left = indent ? (L.GROUP_INDENT + 8) + 'px' : '0';
    dropLine.hidden = hide;
  }
  function endDrop() {
    if (dropLine) { dropLine.remove(); dropLine = null; }
    els.headers.classList.remove('dragging');
  }

  /**
   * Where a row dropped at body y goes (pure apart from the layout): { y (line), before (row id it
   * is inserted before, null = at the end), groupId (null = ungrouped) }. Over an expanded group
   * (its band's lower half, its rows) the row joins the group; between blocks it is ungrouped.
   */
  function rowDropTarget(lay, y, dragId) {
    var slots = lay.slots, firstRow = function (s) { return s.kind === 'row' ? s.row.id : s.rows[0].id; };
    for (var i = 0; i < slots.length; i++) {
      var s = slots[i];
      if (y >= s.y + s.h) continue;
      var upper = y < s.y + s.h / 2;
      if (s.kind === 'band') {
        if (upper) return { y: s.y, before: firstRow(s), groupId: null };
        return { y: s.y + s.h, before: s.rows[0].id, groupId: s.group.id };
      }
      if (s.kind === 'summary') {
        if (upper) return { y: s.y, before: firstRow(s), groupId: null };
        var nx = slots[i + 1];
        return { y: s.y + s.h, before: nx ? firstRow(nx) : null, groupId: null };
      }
      if (upper) return { y: s.y, before: s.row.id, groupId: s.group ? s.group.id : null };
      var next = slots[i + 1];
      // lower half of a group's last row: stays at the end of the group
      if (s.group && (!next || next.kind !== 'row' || next.group !== s.group)) {
        return { y: s.y + s.h, before: next ? firstRow(next) : null, groupId: s.group.id };
      }
      return { y: s.y + s.h, before: next ? firstRow(next) : null, groupId: next && next.kind === 'row' && next.group ? next.group.id : (s.group ? s.group.id : null) };
    }
    return { y: lay.height, before: null, groupId: null };
  }

  /** Apply a row drop to the document (inside store.change). Returns false when nothing changes. */
  function applyRowDrop(d, id, t) {
    var rows = d.rows.slice(), i = rows.findIndex(function (r) { return r.id === id; });
    if (i < 0) return false;
    var row = rows.splice(i, 1)[0];
    var before = t.before === id ? (d.rows[i + 1] ? d.rows[i + 1].id : null) : t.before;
    var j = before == null ? rows.length : rows.findIndex(function (r) { return r.id === before; });
    if (j < 0) j = rows.length;
    rows.splice(j, 0, row);
    row.groupId = t.groupId || null;
    d.rows = rows;
    TL.model.normalizeOrder(d);
    return true;
  }

  /** Drag a row header up/down to reorder rows, also into and out of groups. */
  function startRowDrag(e, id) {
    var t = null;
    var row0 = M.find(app.store.doc, id).item, order0 = app.store.doc.rows.map(function (r) { return r.id; }).join(),
      group0 = row0.groupId || null;
    startDrag(e, els.headers, {
      gesture: false, autoScroll: 'y',
      move: function (dx, dy, p) {
        t = rowDropTarget(app.lay, p.y, id);
        // no-op drops (right above or below itself, same group) show no line
        var self = app.lay.rowById[id];
        var same = self && (t.groupId || null) === group0 && (t.before === id || (self.slot + 1 < app.lay.slots.length &&
          app.lay.slots[self.slot + 1].kind === 'row' && t.before === app.lay.slots[self.slot + 1].row.id) ||
          (t.before == null && app.store.doc.rows[app.store.doc.rows.length - 1].id === id));
        showDrop(t.y, same, !!t.groupId);
      },
      onEnd: function (cancelled, moved) {
        endDrop();
        if (cancelled || !moved || !t) return;
        var trial = JSON.parse(JSON.stringify({ rows: app.store.doc.rows, groups: app.store.doc.groups }));
        if (!applyRowDrop(trial, id, t)) return;   // the row is gone (deleted or undone meanwhile)
        var r1 = trial.rows.filter(function (r) { return r.id === id; })[0];
        if (trial.rows.map(function (r) { return r.id; }).join() === order0 && (r1.groupId || null) === group0) return;
        var label = (r1.groupId || null) !== group0 ? (r1.groupId ? 'Move into group' : 'Move out of group') : 'Move row';
        app.store.change(label, function (d) { applyRowDrop(d, id, t); });
      }
    });
  }

  /** Drag a group header to move the whole group between the other blocks. */
  function startGroupDrag(e, gid) {
    var to = null, from = -1;
    startDrag(e, els.headers, {
      gesture: false, autoScroll: 'y',
      move: function (dx, dy, p) {
        // display blocks with their vertical extent
        var blocks = [], cur = null;
        app.lay.slots.forEach(function (s) {
          var g = s.group;
          if (g && cur && cur.g === g) { cur.h = s.y + s.h - cur.y; return; }
          cur = { g: g || null, y: s.y, h: s.h };
          blocks.push(cur);
        });
        from = blocks.findIndex(function (b) { return b.g && b.g.id === gid; });
        var slot = blocks.length;
        for (var i = 0; i < blocks.length; i++) { if (p.y < blocks[i].y + blocks[i].h / 2) { slot = i; break; } }
        to = slot > from ? slot - 1 : slot;
        showDrop(slot < blocks.length ? blocks[slot].y : app.lay.height, to === from, false);
      },
      onEnd: function (cancelled, moved) {
        endDrop();
        if (cancelled || !moved || to == null || to === from || from < 0) return;
        app.store.change('Move group', function (d) { M.moveGroup(d, gid, to - from); });
      }
    });
  }
  function onHeaderClick(e) {
    if (app.presenting) return;
    var act = e.target.closest('button[data-act]');
    if (!act || act.getAttribute('data-act') === 'toggle') return;
    var id = act.closest('.rh').getAttribute('data-row');
    var a = act.getAttribute('data-act');
    if (a === 'up' || a === 'down') app.store.change('Move row', function (d) { M.moveRow(d, id, a === 'up' ? -1 : 1); });
    if (a === 'del') { app.sel = new Set([id]); app.cmd.deleteSel(); }
  }
  /** Keyboard on a row or group name: Enter/Space selects (Ctrl: adds), F2 renames, Delete deletes
   *  (a group is dissolved, as with the Delete key elsewhere). Tab reaches the row's tools. */
  function onHeaderKey(e) {
    if (app.presenting || !e.target.matches || !e.target.matches('.rh-name, .gh-name')) return;
    var hd = e.target.closest('[data-row], [data-group]');
    var id = hd.getAttribute('data-row') || hd.getAttribute('data-group'), isRow = hd.hasAttribute('data-row');
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) app.select([id], true); else app.select([id]);
      if (isRow) app.rowAnchor = id;
    } else if (e.key === 'F2') {
      e.preventDefault();
      app.startRename(id);
    } else if (e.key === 'Delete') {
      e.preventDefault(); e.stopPropagation();
      var names = Array.prototype.slice.call(els.headers.querySelectorAll('.rh-name, .gh-name')), i = names.indexOf(e.target);
      var nb = names[i + 1] || names[i - 1], nk = nb && nb.closest('[data-row], [data-group]');
      nk = nk && (nk.hasAttribute('data-row') ? '[data-row="' + nk.getAttribute('data-row') + '"]' : '[data-group="' + nk.getAttribute('data-group') + '"]');
      app.sel = new Set([id]);
      app.cmd.deleteSel();
      app.renderNow();
      var to = nk && els.headers.querySelector(nk + ' [tabindex="0"]');
      if (to) to.focus();
    }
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
    // while a pointer gesture runs, no key changes the document under it (undo, delete, …): Esc cancels it
    if (drag) { if (e.key === 'Escape') finish(true); if (e.key !== 'Shift') e.preventDefault(); return; }
    if (ctrl && k === 's') { e.preventDefault(); if (document.activeElement && isField(document.activeElement)) document.activeElement.blur(); e.shiftKey ? cmd.saveAs() : cmd.save(); return; }
    if (ctrl && k === 'o') { e.preventDefault(); cmd.open(); return; }
    if (ctrl && k === 'p') { e.preventDefault(); cmd.print(); return; }
    // Ctrl+F: the app's search instead of the browser's find bar (also from text fields)
    if (ctrl && k === 'f' && !e.shiftKey && !e.altKey) { e.preventDefault(); cmd.find(); return; }
    if (ctrl && k === 'd' && isField(e.target)) { e.preventDefault(); return; }  // not Edge's "add favourite"
    if (isField(e.target)) return;
    if (ctrl && k === 'z') { e.preventDefault(); e.shiftKey ? cmd.redo() : cmd.undo(); return; }
    if (ctrl && k === 'y') { e.preventDefault(); cmd.redo(); return; }
    if (ctrl && k === 'd') { e.preventDefault(); cmd.duplicateSel(); return; }
    if (ctrl && k === 'a') {
      e.preventDefault();
      // all events that are shown (hidden ones stay out when the filter hides them)
      var fl = TL.filter.current();
      app.select(app.store.doc.events.filter(function (x) { return !fl || !fl.hide || fl.match(x); }).map(function (x) { return x.id; }));
      return;
    }
    if (ctrl || e.altKey) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); cmd.deleteSel(); return; }
    if (e.key === 'Escape') {
      if (app.tool || app.linkFrom) app.cancelTool(); else if (app.sel.size) app.select([]);
      return;
    }
    if (k === 't') { cmd.toggleTable(); return; }
    if (app.mode === 'table') {
      if (k === 'i') cmd.toggleInspector();
      return;   // the timeline's navigation keys do not apply to the table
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
    els.headers.addEventListener('keydown', onHeaderKey);
    document.addEventListener('keydown', onKey);
    document.addEventListener('keyup', onKeyUp);
    // middle-click autoscroll would fight with panning
    els.body.addEventListener('mousedown', function (e) { if (e.button === 1) e.preventDefault(); });
  }

  TL.interact = { init: init, isDragging: function () { return !!drag; }, rowDropTarget: rowDropTarget, applyRowDrop: applyRowDrop };
})();
