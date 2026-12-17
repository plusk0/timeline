/* TL.toolbar — icon toolbar in the top bar. Tooltips carry names and shortcuts. */
(function () {
  var TL = window.TL = window.TL || {};
  var btns = {}, built = false, zoomEl = null, snapSel = null, snapWrap = null;   // snapSel: the step text on the snap button

  function button(id, icon, tip, key, onClick) {
    var b = document.createElement('button');
    b.className = 'tbtn';
    b.type = 'button';
    b.innerHTML = TL.icons.get(icon);
    b.setAttribute('data-tip', tip);
    if (key) b.setAttribute('data-key', key);
    b.setAttribute('aria-label', tip);
    b.addEventListener('click', function (e) { onClick(e, b); });
    btns[id] = b;
    return b;
  }
  function sep() { var s = document.createElement('span'); s.className = 'sep'; return s; }

  /** The File menu (left of the title): rarely used file commands, imports and exports. */
  function fileMenu(b) {
    var cmd = TL.app.cmd, filtered = TL.filter.isActive();
    TL.ui.menu(b, [
      { icon: 'newDoc', label: 'New timeline', onClick: cmd.newDoc },
      { icon: 'open', label: 'Open…', key: 'Ctrl+O', onClick: cmd.open },
      { icon: 'save', label: 'Save', key: 'Ctrl+S', onClick: function () { cmd.save(); } },
      { icon: 'saveAs', label: 'Save as…', key: 'Ctrl+Shift+S', onClick: cmd.saveAs },
      { sep: true },
      { icon: 'importFile', label: 'Import CSV or Excel…', onClick: cmd.importTable },
      { heading: filtered ? 'Export (filtered as shown)' : 'Export' },
      { icon: 'vector', label: 'SVG image', onClick: cmd.exportSVG },
      { icon: 'image', label: 'PNG image', onClick: cmd.exportPNG },
      { icon: 'print', label: 'Print or PDF…', key: 'Ctrl+P', onClick: cmd.print },
      { icon: 'csv', label: filtered ? 'CSV (Excel), matching events' : 'CSV (Excel)', onClick: cmd.exportCSV }
    ]);
  }

  /** Snap setting: a magnet with a menu of steps (the button names a fixed step; Auto shows none). */
  var SNAP_SHORT = { off: 'Off', '1min': '1 min', '15min': '15 min', '1h': '1 h', '1d': '1 d', '1mo': '1 mo', '1y': '1 y' };
  function snapMenu(b) {
    var app = TL.app;
    TL.ui.menu(b, [{ heading: 'Snap while dragging' }].concat(TL.time.SNAP_OPTIONS.map(function (o) {
      return { label: o.label, checked: app.snapSetting === o.key, onClick: function () { app.cmd.setSnap(o.key); } };
    })), { label: 'Snap while dragging' });
  }

  function build(bar) {
    var cmd = TL.app.cmd;
    // File menu: in front of the title, where documents keep their menu
    var title = document.querySelector('#topbar .doc-title');
    var file = button('file', 'menu', 'File: new, open, save as, import, export', null, function (e, b) { fileMenu(b); });
    file.setAttribute('aria-haspopup', 'menu');
    if (title) title.insertBefore(file, title.firstChild);
    var items = [
      button('save', 'save', 'Save', 'Ctrl+S', function () { cmd.save(); }),
      button('undo', 'undo', 'Undo', 'Ctrl+Z', cmd.undo),
      button('redo', 'redo', 'Redo', 'Ctrl+Y', cmd.redo),
      sep(),
      button('addRow', 'addRow', 'Add row', null, cmd.addRow),
      button('addEvent', 'event', 'Add event', 'or double-click a row', function () { cmd.addEvent(false); }),
      button('addMoment', 'moment', 'Add milestone', null, function () { cmd.addEvent(true); }),
      button('addPhase', 'phase', 'Add phase line', null, cmd.addPhase),
      button('addSpan', 'span', 'Add shaded span', null, cmd.addSpan),
      button('link', 'link', 'Link events: click source, then target', 'L', cmd.toggleLinkTool)
    ];
    var spacer = document.createElement('span'); spacer.className = 'spacer';
    items.push(spacer);
    items.push(TL.filter.build());
    items.push(button('table', 'table', 'Table view', 'T', function () { TL.app.cmd.toggleTable(); }));
    items.push(sep());

    items.push(button('zoomOut', 'zoomOut', 'Zoom out', 'Ctrl+wheel  or  −', cmd.zoomOut));
    zoomEl = document.createElement('span');
    zoomEl.className = 'zoom-readout';
    zoomEl.setAttribute('data-tip', 'Visible time span');
    items.push(zoomEl);
    items.push(button('zoomIn', 'zoomIn', 'Zoom in', 'Ctrl+wheel  or  +', cmd.zoomIn));
    items.push(button('fit', 'fit', 'Fit all', 'F', cmd.fit));
    snapWrap = button('snap', 'magnet', 'Snap while dragging', 'hold Alt to ignore', function (e, b) { snapMenu(b); });
    snapWrap.setAttribute('aria-haspopup', 'menu');
    snapSel = document.createElement('span');
    snapSel.className = 'snap-step';
    snapWrap.appendChild(snapSel);
    items.push(snapWrap);
    items.push(sep());
    items.push(button('display', 'display', 'Display settings', null, function (e, b) { TL.settings.toggle(b); }));
    btns.display.setAttribute('aria-haspopup', 'dialog');
    items.push(button('minimap', 'minimap', 'Show or hide the overview', 'M', cmd.toggleMinimap));
    items.push(button('viewAdd', 'viewAdd', 'Save the current view', 'V', cmd.captureView));
    items.push(button('views', 'views', 'Saved views', '1 – 9 to jump', cmd.toggleViews));
    items.push(button('present', 'present', 'Present', 'F5', function () { cmd.present(false); }));
    btns.viewAdd.setAttribute('data-keep-views', '');
    btns.views.setAttribute('data-keep-views', '');
    btns.views.setAttribute('aria-haspopup', 'dialog');
    items.push(sep());
    items.push(button('inspector', 'panel', 'Show or hide the inspector', 'I', cmd.toggleInspector));

    items.forEach(function (i) { bar.appendChild(i); });
    built = true;
  }

  function update() {
    var app = TL.app, s = app.store;
    if (!built) return;
    btns.undo.disabled = !s.canUndo();
    btns.redo.disabled = !s.canRedo();
    btns.undo.setAttribute('data-tip', s.canUndo() && s.undoLabel() ? 'Undo ' + s.undoLabel().toLowerCase() : 'Undo');
    btns.redo.setAttribute('data-tip', s.canRedo() && s.redoLabel() ? 'Redo ' + s.redoLabel().toLowerCase() : 'Redo');
    btns.link.classList.toggle('on', app.tool === 'link');
    btns.inspector.classList.toggle('on', app.inspectorOpen);
    btns.minimap.classList.toggle('on', TL.minimap.shown());
    btns.views.classList.toggle('on', TL.views.isOpen());
    btns.display.classList.toggle('on', TL.settings.isOpen());
    btns.display.setAttribute('aria-expanded', TL.settings.isOpen() ? 'true' : 'false');
    var nv = s.doc.views.length;
    btns.views.setAttribute('data-tip', nv ? 'Saved views (' + nv + ')' : 'Saved views');
    btns.present.setAttribute('data-tip', nv ? 'Present: step through the ' + nv + ' saved view' + (nv === 1 ? '' : 's') :
      'Present full screen. Save views (V) to step through them');
    btns.present.setAttribute('data-key', nv ? 'F5  ·  Shift+F5 from the current view' : 'F5');
    zoomEl.textContent = TL.time.formatDuration(app.view.width * app.view.msPerPx).replace(/^(\S+ \S+)( .*)?$/, '$1');
    var tight = zoomEl.parentNode && zoomEl.parentNode.classList.contains('tight');
    btns.zoomOut.setAttribute('data-tip', tight ? 'Zoom out (' + zoomEl.textContent + ' visible)' : 'Zoom out');
    btns.zoomIn.setAttribute('data-tip', tight ? 'Zoom in (' + zoomEl.textContent + ' visible)' : 'Zoom in');
    var step = SNAP_SHORT[app.snapSetting] || '';
    if (snapSel.textContent !== step) { snapSel.textContent = step; requestAnimationFrame(fit); }   // the label changes the width
    snapSel.hidden = !step;
    snapWrap.classList.toggle('has-label', !!step);
    snapWrap.classList.toggle('snap-off', app.snapSetting === 'off');
    var opt = TL.time.SNAP_OPTIONS.filter(function (o) { return o.key === app.snapSetting; })[0];
    snapWrap.setAttribute('data-tip', 'Snap while dragging: ' + (opt ? opt.label : app.snapSetting));
    snapWrap.setAttribute('aria-label', 'Snap while dragging: ' + (opt ? opt.label : app.snapSetting));
    // table view: the timeline's navigation tools do not apply
    var table = app.mode === 'table';
    btns.table.classList.toggle('on', table);
    btns.table.setAttribute('aria-pressed', table ? 'true' : 'false');
    btns.table.setAttribute('data-tip', table ? 'Back to the timeline' : 'Table view');
    ['zoomOut', 'zoomIn', 'fit', 'snap', 'minimap', 'viewAdd', 'link', 'addPhase', 'addSpan'].forEach(function (k) { btns[k].disabled = table; });
    zoomEl.classList.toggle('off', table);
  }

  /** Narrow window: when the tools do not fit (e.g. with the search open) or squeeze the title
   *  below 300 px, the zoom readout goes (the zoom buttons' tooltips carry the visible span then).
   *  If the top bar still overflows (1024 px with a filter), separators go and buttons narrow, so
   *  Present and the inspector toggle at the right end stay on screen. The toolbar does not shrink
   *  (the title gives way), so the overflow shows on the top bar. */
  function fit() {
    var bar = document.getElementById('toolbar'), top = document.getElementById('topbar'), title = document.getElementById('titleInput');
    if (!bar || !built) return;
    var over = function () { return bar.scrollWidth > bar.clientWidth + 1 || (top && top.scrollWidth > top.clientWidth + 1); };
    bar.classList.remove('tight', 'tighter');
    var squeezed = title && title.clientWidth < Math.min(title.scrollWidth, 300);
    if (over() || squeezed) {
      bar.classList.add('tight');
      if (over()) bar.classList.add('tighter');
    }
    update();
  }
  window.addEventListener('resize', function () { requestAnimationFrame(fit); });

  TL.toolbar = { build: build, update: update, fit: fit, buttons: btns };
})();
