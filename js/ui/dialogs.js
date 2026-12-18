/* TL.ui — small UI primitives: tooltips, toasts, popup menus, modal dialogs, import dialog. */
(function () {
  var TL = window.TL = window.TL || {};
  var ui = TL.ui = TL.ui || {};
  var esc = function (s) { return TL.render.esc(s); };

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  ui.el = el;

  // ---- tooltips: any element with data-tip="Text" (and optional data-key="Ctrl+S") --------------
  var tipEl, tipTimer, tipTarget;
  function showTip(target) {
    tipEl = tipEl || document.getElementById('tooltip');
    var key = target.getAttribute('data-key');
    tipEl.innerHTML = esc(target.getAttribute('data-tip')) + (key ? '<kbd>' + esc(key) + '</kbd>' : '');
    tipEl.hidden = false;
    var r = target.getBoundingClientRect(), tr = tipEl.getBoundingClientRect();
    var x = r.left + r.width / 2 - tr.width / 2;
    x = Math.max(6, Math.min(window.innerWidth - tr.width - 6, x));
    var y = r.bottom + 6;
    if (y + tr.height > window.innerHeight - 6) y = r.top - tr.height - 6;
    tipEl.style.left = x + 'px';
    tipEl.style.top = y + 'px';
  }
  function hideTip() {
    clearTimeout(tipTimer); tipTarget = null;
    if (tipEl) tipEl.hidden = true;
  }
  document.addEventListener('pointerover', function (e) {
    var t = e.target.closest && e.target.closest('[data-tip]');
    if (t === tipTarget) return;
    hideTip();
    if (!t || e.buttons) return;   // not while dragging (rows, views)
    tipTarget = t;
    tipTimer = setTimeout(function () { if (tipTarget === t && document.contains(t)) showTip(t); }, 450);
  });
  document.addEventListener('pointerdown', hideTip, true);
  document.addEventListener('keydown', hideTip, true);
  ui.hideTip = hideTip;

  // ---- toasts --------------------------------------------------------------------------------
  /** toast(text, {actions: [{label, onClick, quiet}], timeout, tip}) → {close} */
  ui.toast = function (text, opts) {
    opts = opts || {};
    var box = document.getElementById('toasts');
    var t = el('div', 'toast');
    t.appendChild(el('span', null, esc(text)));
    if (opts.tip) t.setAttribute('data-tip', opts.tip);
    var closed = false;
    function close() { if (!closed) { closed = true; t.remove(); } }
    (opts.actions || []).forEach(function (a) {
      var b = el('button', a.quiet ? 'quiet' : '', esc(a.label));
      b.onclick = function () { close(); a.onClick && a.onClick(); };
      t.appendChild(b);
    });
    box.appendChild(t);
    var timeout = opts.timeout === undefined ? 3200 : opts.timeout;
    if (timeout) setTimeout(close, timeout);
    return { close: close };
  };

  // ---- popup menu ----------------------------------------------------------------------------
  /**
   * menu(anchorEl, items, opts?) with items {icon, label, key, onClick, checked, disabled},
   * { sep: true } (divider) or { heading: 'text' } (small section title). A second click on the
   * anchor closes the menu. opts.label = accessible name of the menu.
   */
  var lastClose = { anchor: null, t: 0 };
  ui.menu = function (anchor, items, opts) {
    var again = lastClose.anchor === anchor && Date.now() - lastClose.t < 400;
    closeMenu();
    if (again) return;   // the pointerdown on the anchor just closed it: the click must not reopen it
    var m = el('div', 'menu');
    m.setAttribute('role', 'menu');
    if (opts && opts.label) m.setAttribute('aria-label', opts.label);
    var checks = items.some(function (it) { return it.checked != null; });
    items.forEach(function (it) {
      if (it.sep) { var hr = el('div', 'menu-sep'); hr.setAttribute('role', 'separator'); m.appendChild(hr); return; }
      if (it.heading) { m.appendChild(el('div', 'menu-head', esc(it.heading))); return; }
      var icon = checks ? (it.checked ? TL.icons.get('check', 16) : '<span class="icon-gap"></span>') : (it.icon ? TL.icons.get(it.icon, 16) : '');
      var b = el('button', it.checked ? 'checked' : null, icon + '<span>' + esc(it.label) + '</span>' + (it.key ? '<kbd>' + esc(it.key) + '</kbd>' : ''));
      b.type = 'button';
      b.setAttribute('role', checks ? 'menuitemradio' : 'menuitem');
      if (checks) b.setAttribute('aria-checked', it.checked ? 'true' : 'false');
      if (it.disabled) b.disabled = true;
      b.onclick = function () { closeMenu(); anchor.focus(); it.onClick(); };
      m.appendChild(b);
    });
    document.body.appendChild(m);
    var r = anchor.getBoundingClientRect();
    var x = Math.max(8, Math.min(r.left, window.innerWidth - m.offsetWidth - 8));
    m.style.left = x + 'px';
    m.style.top = (r.bottom + 4) + 'px';
    openMenu = m;
    anchor.setAttribute('aria-expanded', 'true');
    var first = m.querySelector('button.checked') || m.querySelector('button:not([disabled])');
    if (first) first.focus();
    setTimeout(function () {
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', onKey, true);
    });
    function outside(e) {
      if (m.contains(e.target)) return;
      if (anchor.contains(e.target)) lastClose = { anchor: anchor, t: Date.now() };
      closeMenu();
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); closeMenu(); anchor.focus(); }
      if (e.key === 'Tab') closeMenu();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        var bs = Array.prototype.slice.call(m.querySelectorAll('button:not([disabled])'));
        var i = bs.indexOf(document.activeElement);
        var j = e.key === 'Home' ? 0 : e.key === 'End' ? bs.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length;
        if (bs[j]) bs[j].focus();
        e.preventDefault();
      }
    }
    m._cleanup = function () {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', onKey, true);
      anchor.setAttribute('aria-expanded', 'false');
    };
  };
  var openMenu = null;
  function closeMenu() {
    if (openMenu) { openMenu._cleanup && openMenu._cleanup(); openMenu.remove(); openMenu = null; }
  }
  ui.closeMenu = closeMenu;

  // ---- modal ---------------------------------------------------------------------------------
  /** modal({title, sub: text or Element, body: Element, buttons: [{label, primary, danger, value}]}) → Promise<value|null> */
  ui.modal = function (o) {
    return new Promise(function (resolve) {
      ui.modalOpen = true;
      var bd = el('div', 'backdrop');
      var d = el('div', 'dialog');
      d.setAttribute('role', 'dialog');
      d.setAttribute('aria-modal', 'true');
      var head = el('div', 'dialog-head', '<h2>' + esc(o.title) + '</h2>' + (o.sub && typeof o.sub === 'string' ? '<span class="sub">' + esc(o.sub) + '</span>' : ''));
      if (o.sub && typeof o.sub !== 'string') { o.sub.classList.add('sub'); head.appendChild(o.sub); }   // an element the caller updates
      var x = el('button', 'tbtn', TL.icons.get('close', 16));
      x.setAttribute('data-tip', 'Close'); x.setAttribute('data-key', 'Esc');
      x.setAttribute('aria-label', 'Close');
      head.appendChild(x);
      d.appendChild(head);
      if (o.body) { var b = el('div', 'dialog-body'); b.appendChild(o.body); d.appendChild(b); }
      var foot = el('div', 'dialog-foot');
      if (o.footLeft) { o.footLeft.classList.add('grow'); foot.appendChild(o.footLeft); } else foot.appendChild(el('span', 'grow'));
      var primary = null;
      (o.buttons || []).forEach(function (bt) {
        var btn = el('button', 'btn' + (bt.primary ? ' primary' : '') + (bt.danger ? ' danger' : ''), esc(bt.label));
        btn.onclick = function () { done(bt.value); };
        if (bt.primary) primary = btn;
        foot.appendChild(btn);
      });
      d.appendChild(foot);
      bd.appendChild(d);
      document.body.appendChild(bd);
      x.onclick = function () { done(null); };
      bd.addEventListener('pointerdown', function (e) { if (e.target === bd) done(null); });
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
        else if (e.key === 'Enter' && primary && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') { e.preventDefault(); e.stopPropagation(); done(primary === null ? null : (o.buttons.filter(function (b) { return b.primary; })[0].value)); }
        else e.stopPropagation(); // keep app shortcuts out while a dialog is open
      }
      document.addEventListener('keydown', onKey, true);
      var prevFocus = document.activeElement;
      setTimeout(function () { (o.focus || primary || x).focus(); });
      function done(v) {
        document.removeEventListener('keydown', onKey, true);
        bd.remove();
        ui.modalOpen = false;
        if (prevFocus && prevFocus.focus) prevFocus.focus();
        resolve(v == null ? null : v);
      }
    });
  };

  /** Yes/No confirm in the app's style. Resolves true/false. */
  ui.confirm = function (title, text, okLabel, danger) {
    var body = text ? el('p', 'confirm-text', esc(text)) : null;
    return ui.modal({ title: title, body: body, buttons: [{ label: 'Cancel', value: false }, { label: okLabel || 'OK', primary: true, danger: !!danger, value: true }] })
      .then(function (v) { return v === true; });
  };

  // ---- import dialog -------------------------------------------------------------------------
  // every field TL.importer knows (TL.importer.FIELDS), in reading order: where, what, when, more
  var FIELDS = [['group', 'Group'], ['row', 'Row'], ['label', 'Label'], ['start', 'Start'], ['end', 'End'],
    ['startMin', 'Earliest start'], ['endMax', 'Latest end'], ['tags', 'Tags'], ['color', 'Colour'], ['notes', 'Notes'], ['source', 'Source']];

  function colName(i) {
    var s = ''; i++;
    while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }

  /** Shows mapping + preview for `table` (string[][]). Resolves {mapping, hasHeader} or null. */
  ui.importDialog = function (table, fileName) {
    var cols = table.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
    var header = table[0] || [];
    var mapping = TL.importer.guessMapping(header);
    var hasHeader = Object.keys(mapping).some(function (k) { return mapping[k] >= 0; });
    var root = el('div');
    var grid = el('div', 'map-grid');
    var selects = {};
    FIELDS.forEach(function (f) {
      var fd = el('div', 'field');
      var id = 'imp_' + f[0];
      fd.appendChild(el('label', null, esc(f[1]))).setAttribute('for', id);
      var s = el('select');
      s.id = id;
      selects[f[0]] = s;
      fd.appendChild(s);
      grid.appendChild(fd);
      s.onchange = function () { mapping[f[0]] = +s.value; drawPreview(); };
    });
    function fillSelects() {
      FIELDS.forEach(function (f) {
        var s = selects[f[0]], h = '<option value="-1">—</option>';
        for (var i = 0; i < cols; i++) {
          var name = hasHeader && header[i] ? header[i] : 'Column ' + colName(i);
          h += '<option value="' + i + '">' + esc(name) + '</option>';
        }
        s.innerHTML = h;
        s.value = String(mapping[f[0]] == null ? -1 : mapping[f[0]]);
      });
    }
    var chk = el('label', 'check flush', '<input type="checkbox"> First row is header');
    var cb = chk.querySelector('input');
    cb.checked = hasHeader;
    cb.onchange = function () { hasHeader = cb.checked; fillSelects(); drawPreview(); };

    var wrap = el('div', 'preview-wrap');
    var sub = el('span');
    // time cells that will not parse: the start skips the line, the others are left empty
    var TIMES = { start: 'Not a date: this line is skipped', end: 'Not a date: ignored', startMin: 'Not a date: ignored', endMax: 'Not a date: ignored' };
    function badTime(v) { return v != null && String(v).trim() !== '' && TL.importer.cellTime(v) == null; }
    function noStart(r) { return mapping.start >= 0 && TL.importer.cellTime(r[mapping.start]) == null; }
    function drawPreview() {
      var mapped = {}, timeTip = {};
      FIELDS.forEach(function (f) {
        if (mapping[f[0]] >= 0) { mapped[mapping[f[0]]] = f[1]; if (TIMES[f[0]] && !timeTip[mapping[f[0]]]) timeTip[mapping[f[0]]] = TIMES[f[0]]; }
      });
      var h = '<table class="preview"><thead><tr>';
      for (var i = 0; i < cols; i++) h += '<th>' + esc(mapped[i] ? mapped[i] : (hasHeader && header[i] ? header[i] : colName(i))) + '</th>';
      h += '</tr></thead><tbody>';
      var first = hasHeader ? 1 : 0, si = mapping.start;
      // lines the import skips (no valid start) are shown even past the first 8
      var shown = [];
      table.forEach(function (r, ri) { if (ri < 8 || (ri >= first && noStart(r) && shown.length < 20)) shown.push(ri); });
      shown.forEach(function (ri, k) {
        var r = table[ri], head = ri === 0 && hasHeader, skip = !head && noStart(r);
        if (k > 0 && ri !== shown[k - 1] + 1) h += '<tr class="gap"><td colspan="' + cols + '">…</td></tr>';
        h += '<tr' + (head ? ' class="is-header"' : skip ? ' class="skip"' : '') + '>';
        for (var i = 0; i < cols; i++) {
          var bad = !head && timeTip[i] && (badTime(r[i]) || (skip && i === si));
          var tip = bad && !badTime(r[i]) ? 'No start: this line is skipped' : timeTip[i];
          h += '<td' + (mapped[i] ? ' class="mapped' + (bad ? ' invalid' : '') + '"' : '') + (bad ? ' data-tip="' + esc(tip) + '"' : '') + '>' + esc(r[i] == null ? '' : r[i]) + '</td>';
        }
        h += '</tr>';
      });
      wrap.innerHTML = h + '</tbody></table>';
      drawSub();
    }
    /** "file.csv, 6 rows, 1 skipped": the count follows the header checkbox and the start column. */
    function drawSub() {
      var first = hasHeader ? 1 : 0, n = table.length - first, si = mapping.start, skipped = [];
      for (var i = first; i < table.length; i++) if (noStart(table[i])) skipped.push(i + 1);
      var h = (fileName ? esc(fileName) + ', ' : '') + n + (n === 1 ? ' row' : ' rows');
      if (!(si >= 0)) h += ', <span class="sub-warn" data-tip="Choose the column with the start dates">no Start column</span>';
      else if (skipped.length) {
        h += ', <span class="sub-warn" data-tip="No valid start, not imported: line ' + skipped.slice(0, 12).join(', ') + (skipped.length > 12 ? ', …' : '') + '">' +
          skipped.length + ' skipped</span>';
      }
      sub.innerHTML = h;
    }
    fillSelects(); drawPreview();
    root.appendChild(grid);
    root.appendChild(wrap);
    return ui.modal({
      title: 'Import events', sub: sub,
      body: root, footLeft: chk,
      buttons: [{ label: 'Cancel', value: null }, { label: 'Import', primary: true, value: 'ok' }]
    }).then(function (v) {
      if (!v) return null;
      return { mapping: mapping, hasHeader: hasHeader };
    });
  };
})();
