/* TL.settings — the display settings popover (toolbar "Aa"): text size, row spacing, presentation
 * text and times on labels. The values live in doc.settings (saved with the file, used by the
 * editor, the presentation and the exports alike); every change goes through the store as
 * "Display settings", so it is undoable and marks the document dirty.
 *
 * Each setting is a small segmented control (ARIA radio group: one tab stop, arrow keys change the
 * value). Hints are tooltips only.
 */
(function () {
  var TL = window.TL = window.TL || {};
  var app, M, I, esc;

  /** The controls. `text` or `icon` is what the segment shows; `tip` its tooltip. */
  var GROUPS = [
    { key: 'textSize', label: 'Text', tip: 'Text size in the timeline, the presentation and exports', options: [
      { v: 's', text: 'S', tip: 'Small text' },
      { v: 'm', text: 'M', tip: 'Medium text (default)' },
      { v: 'l', text: 'L', tip: 'Large text' },
      { v: 'xl', text: 'XL', tip: 'Extra large text' }] },
    { key: 'density', label: 'Spacing', tip: 'Space between rows and lanes', options: [
      { v: 'compact', icon: 'densityCompact', tip: 'Compact rows' },
      { v: 'normal', icon: 'densityNormal', tip: 'Normal rows (default)' },
      { v: 'roomy', icon: 'densityRoomy', tip: 'Roomy rows' }] },
    { key: 'presentText', label: 'Presenting', tip: 'Size of everything while presenting, relative to the screen-filling size', options: [
      { v: 0.8, text: '80%', tip: 'Presentation: 80% of the automatic size' },
      { v: 1, text: 'Auto', tip: 'Presentation: sized to the screen (default)' },
      { v: 1.25, text: '125%', tip: 'Presentation: 125% of the automatic size' },
      { v: 1.5, text: '150%', tip: 'Presentation: 150% of the automatic size' }] },
    { key: 'labelTimes', label: 'Times', tip: 'Times in front of event labels', options: [
      { v: 'off', text: 'Off', tip: 'No times on labels (default)' },
      { v: 'start', text: 'Start', tip: 'Start time on labels, e.g. “08:00 Briefing”' },
      { v: 'range', text: 'Range', tip: 'Start and end on labels, e.g. “08:00–09:30 Briefing”' }] }
  ];

  function current() { return M.normalizeSettings(app.store.doc.settings); }
  function isDefault(st) {
    return Object.keys(M.SETTING_DEFAULTS).every(function (k) { return st[k] === M.SETTING_DEFAULTS[k]; });
  }

  /** Apply a settings patch as one undoable step (no step when nothing changes). */
  function set(patch) {
    var st = current(), changed = Object.keys(patch).some(function (k) { return st[k] !== patch[k]; });
    if (!changed) return false;
    app.store.change('Display settings', function (d) { M.setSettings(d, patch); });
    return true;
  }

  // ---- popover ----------------------------------------------------------------------------------
  var pop = null, anchor = null, resetBtn = null;

  function isOpen() { return !!pop; }
  function toggle(anchorEl) { if (pop) close(); else open(anchorEl); }

  function open(anchorEl) {
    TL.ui.closeMenu();
    TL.views.close();
    if (TL.filter) TL.filter.close();
    anchor = anchorEl || TL.toolbar.buttons.display;
    if (pop) { place(); return; }
    pop = TL.ui.el('div', 'settings-pop');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Display settings');
    var head = TL.ui.el('div', 'sp-head', '<span class="sp-title">Display</span><span class="grow"></span>');
    resetBtn = TL.ui.el('button', 'tbtn', I('reset', 16));
    resetBtn.type = 'button';
    resetBtn.setAttribute('data-tip', 'Reset to defaults');
    resetBtn.setAttribute('aria-label', 'Reset to defaults');
    resetBtn.addEventListener('click', function () {
      set(M.defaultSettings());
      var f = pop && pop.querySelector('.seg button[aria-checked="true"]');   // the reset button is now disabled
      if (f) f.focus();
    });
    head.appendChild(resetBtn);
    pop.appendChild(head);
    GROUPS.forEach(function (g, gi) {
      var row = TL.ui.el('div', 'sp-row');
      var lid = 'spLabel' + gi;
      row.innerHTML = '<span class="sp-label" id="' + lid + '" data-tip="' + esc(g.tip) + '">' + esc(g.label) + '</span>';
      var seg = TL.ui.el('div', 'seg');
      seg.setAttribute('role', 'radiogroup');
      seg.setAttribute('aria-labelledby', lid);
      seg.setAttribute('data-key-name', g.key);
      g.options.forEach(function (o, oi) {
        var b = TL.ui.el('button', o.icon ? 'has-icon' : '', o.icon ? I(o.icon, 16) : esc(o.text));
        b.type = 'button';
        b.setAttribute('role', 'radio');
        b.setAttribute('data-i', oi);
        b.setAttribute('data-tip', o.tip);
        b.setAttribute('aria-label', o.tip);
        if (g.key === 'textSize') b.style.fontSize = [11, 12, 13.5, 13.5][oi] + 'px';
        seg.appendChild(b);
      });
      seg.addEventListener('click', function (e) {
        var b = e.target.closest('button[role="radio"]');
        if (!b) return;
        var p = {}; p[g.key] = g.options[+b.getAttribute('data-i')].v;
        set(p);
        b.focus();
      });
      seg.addEventListener('keydown', function (e) { onSegKey(e, g, seg); });
      row.appendChild(seg);
      pop.appendChild(row);
    });
    document.body.appendChild(pop);
    refresh();
    place();
    setTimeout(function () {
      if (!pop) return;
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', onDocKey, true);
      var first = pop.querySelector('.seg button[aria-checked="true"]');
      if (first) first.focus();
    });
    if (TL.toolbar.update) TL.toolbar.update();
  }

  function close() {
    if (!pop) return;
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', onDocKey, true);
    var hadFocus = pop.contains(document.activeElement);
    pop.remove();
    pop = resetBtn = null;
    if (hadFocus && anchor) anchor.focus();
    if (TL.toolbar.update) TL.toolbar.update();
  }

  function place() {
    if (!pop || !anchor) return;
    var r = anchor.getBoundingClientRect();
    pop.style.top = (r.bottom + 6) + 'px';
    // centred under its button, kept on screen
    var x = r.left + r.width / 2 - pop.offsetWidth / 2;
    pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, x)) + 'px';
  }

  function outside(e) {
    if (pop.contains(e.target) || (anchor && anchor.contains(e.target))) return;   // the button toggles
    close();
  }
  function onDocKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    // Tab cycles through the popover's stops (reset button, one per group) while focus is inside
    if (e.key === 'Tab' && pop.contains(document.activeElement)) {
      var stops = Array.prototype.filter.call(pop.querySelectorAll('button'), function (b) { return !b.disabled && b.tabIndex >= 0; });
      var i = stops.indexOf(document.activeElement), n = stops.length;
      if (!n) return;
      e.preventDefault();
      stops[((i < 0 ? 0 : i + (e.shiftKey ? -1 : 1)) + n) % n].focus();
    }
  }
  /** Radio group keys: arrows / Home / End select the neighbouring value right away. */
  function onSegKey(e, g, seg) {
    var n = g.options.length, cur = seg.querySelector('[aria-checked="true"]');
    var i = cur ? +cur.getAttribute('data-i') : 0, j = i;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = Math.min(n - 1, i + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = Math.max(0, i - 1);
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = n - 1;
    else return;
    e.preventDefault();
    e.stopPropagation();
    var p = {}; p[g.key] = g.options[j].v;
    set(p);
    var b = seg.querySelector('[data-i="' + j + '"]');
    if (b) b.focus();
  }

  /** Mark the current values (also after undo/redo or opening another file). */
  function refresh() {
    if (!pop) return;
    var st = current();
    Array.prototype.forEach.call(pop.querySelectorAll('.seg'), function (seg) {
      var key = seg.getAttribute('data-key-name');
      var g = GROUPS.filter(function (x) { return x.key === key; })[0];
      Array.prototype.forEach.call(seg.children, function (b) {
        var on = g.options[+b.getAttribute('data-i')].v === st[key];
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.tabIndex = on ? 0 : -1;
        b.classList.toggle('on', on);
      });
    });
    resetBtn.disabled = isDefault(st);
  }

  function init(a) {
    app = a; M = TL.model; I = TL.icons.get; esc = TL.render.esc;
    app.store.on('change', refresh);
    window.addEventListener('resize', place);
  }

  TL.settings = { init: init, open: open, close: close, toggle: toggle, isOpen: isOpen, refresh: refresh, set: set, GROUPS: GROUPS };
})();
