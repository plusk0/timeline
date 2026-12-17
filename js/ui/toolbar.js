/* TL.toolbar — icon toolbar in the top bar. Tooltips carry names and shortcuts. */
(function () {
  var TL = window.TL = window.TL || {};
  var btns = {}, zoomEl = null, snapSel = null;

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

  function build(bar) {
    var cmd = TL.app.cmd;
    var items = [
      button('new', 'newDoc', 'New timeline', null, cmd.newDoc),
      button('open', 'open', 'Open…', 'Ctrl+O', cmd.open),
      button('save', 'save', 'Save', 'Ctrl+S', function () { cmd.save(); }),
      button('saveAs', 'saveAs', 'Save as…', 'Ctrl+Shift+S', cmd.saveAs),
      sep(),
      button('undo', 'undo', 'Undo', 'Ctrl+Z', cmd.undo),
      button('redo', 'redo', 'Redo', 'Ctrl+Y', cmd.redo),
      sep(),
      button('addRow', 'addRow', 'Add row', null, cmd.addRow),
      button('addEvent', 'event', 'Add event', 'or double-click a row', function () { cmd.addEvent(false); }),
      button('addMoment', 'moment', 'Add milestone', null, function () { cmd.addEvent(true); }),
      button('addPhase', 'phase', 'Add phase line', null, cmd.addPhase),
      button('addSpan', 'span', 'Add shaded span', null, cmd.addSpan),
      button('link', 'link', 'Link events: click source, then target', 'L', cmd.toggleLinkTool),
      sep(),
      button('import', 'importFile', 'Import CSV or Excel…', null, cmd.importTable),
      button('export', 'exportFile', 'Export', null, function (e, b) {
        TL.ui.menu(b, [
          { icon: 'vector', label: 'SVG image', onClick: cmd.exportSVG },
          { icon: 'image', label: 'PNG image', onClick: cmd.exportPNG },
          { icon: 'print', label: 'Print or PDF…', key: 'Ctrl+P', onClick: cmd.print }
        ]);
      })
    ];
    var spacer = document.createElement('span'); spacer.className = 'spacer';
    items.push(spacer);

    items.push(button('zoomOut', 'zoomOut', 'Zoom out', 'Ctrl+wheel  or  −', cmd.zoomOut));
    zoomEl = document.createElement('span');
    zoomEl.className = 'zoom-readout';
    zoomEl.setAttribute('data-tip', 'Visible time span');
    items.push(zoomEl);
    items.push(button('zoomIn', 'zoomIn', 'Zoom in', 'Ctrl+wheel  or  +', cmd.zoomIn));
    items.push(button('fit', 'fit', 'Fit all', 'F', cmd.fit));
    items.push(sep());

    // Snap: magnet + compact select
    var snapWrap = document.createElement('label');
    snapWrap.className = 'tbtn has-label';
    snapWrap.setAttribute('data-tip', 'Snap while dragging');
    snapWrap.setAttribute('data-key', 'hold Alt to ignore');
    snapWrap.innerHTML = TL.icons.get('magnet');
    snapSel = document.createElement('select');
    snapSel.className = 'tsel';
    snapSel.setAttribute('aria-label', 'Snap');
    TL.time.SNAP_OPTIONS.forEach(function (o) {
      var op = document.createElement('option'); op.value = o.key; op.textContent = o.label; snapSel.appendChild(op);
    });
    snapSel.value = TL.app.snapSetting;
    snapSel.addEventListener('change', function () { cmd.setSnap(snapSel.value); snapSel.blur(); });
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
  }

  function update() {
    var app = TL.app, s = app.store;
    if (!btns.undo) return;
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
    if (snapSel.value !== app.snapSetting) snapSel.value = app.snapSetting;
  }

  TL.toolbar = { build: build, update: update, buttons: btns };
})();
