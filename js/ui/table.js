/* TL.table — the table view: the same document as a sortable, spreadsheet-like list of events.
 *
 * Label, start, end, tags and notes are edited in place (same parsing and rules as the inspector,
 * one undo step per edit); the row, colour and uncertainty are shown and edited in the inspector.
 * Selection is shared with the timeline and the inspector. A click on a line selects it (Ctrl:
 * toggle, Shift: range); a double-click outside the text fields, or the locate button, shows the
 * event on the timeline. ↑/↓ in a field move to the same field one line up/down; Enter commits and
 * moves down; Esc reverts. The search/tag filter applies (dimmed or hidden lines).
 *
 * Sorting is UI state: header click = ascending, again = descending, a third time = display order
 * (rows in order, then by start).
 */
(function () {
  var TL = window.TL = window.TL || {};
  var app, M, T, esc, I;
  var root, tbody = null, thead = null, shownKey = null, changes = 0;
  var sort = { key: null, dir: 1 };
  var anchor = null;   // last plainly clicked event (Shift+click selects the range from it)

  var COLS = [
    { key: 'sw', cls: 'c-sw', label: '', w: 30 },
    { key: 'row', cls: 'c-row', label: 'Row', w: 190, tip: 'Sort by row (display order)' },
    { key: 'label', cls: 'c-label', label: 'Label', w: 210, tip: 'Sort by label' },
    { key: 'start', cls: 'c-time', label: 'Start', w: 124, tip: 'Sort by start' },
    { key: 'end', cls: 'c-time', label: 'End', w: 124, tip: 'Sort by end' },
    { key: 'dur', cls: 'c-num', label: 'Duration', w: 84, tip: 'Sort by duration' },
    { key: 'unc', cls: 'c-unc', label: 'Uncertainty', w: 104, tip: 'Sort by uncertainty (earlier start + later end)' },
    { key: 'tags', cls: 'c-tags', label: 'Tags', w: 150, tip: 'Sort by tags' },
    { key: 'notes', cls: 'c-notes', label: 'Notes', w: null, tip: 'Sort by notes' },
    { key: 'act', cls: 'c-act', label: '', w: 40 }
  ];

  // ---- pure helpers -----------------------------------------------------------------------------
  /** "−2 d / +1 d": how much earlier the start and how much later the end may be ('' if certain). */
  function uncText(ev) {
    var out = [], T = TL.time;
    if (ev.startMin != null) out.push('−' + T.formatDuration(ev.start - ev.startMin));
    if (ev.endMax != null) out.push('+' + T.formatDuration(ev.endMax - (ev.end == null ? ev.start : ev.end)));
    return out.join(' / ');
  }
  function uncSpan(ev) {
    return (ev.startMin != null ? ev.start - ev.startMin : 0) + (ev.endMax != null ? ev.endMax - (ev.end == null ? ev.start : ev.end) : 0);
  }
  /** Events in table order. sortKey null = display order (row order, then start). */
  function ordered(doc, events, sortKey, dir) {
    var ri = {};
    doc.rows.forEach(function (r, i) { ri[r.id] = i; });
    var base = function (a, b) { return (ri[a.rowId] - ri[b.rowId]) || (a.start - b.start) || (a.id < b.id ? -1 : 1); };
    var txt = function (v) { return String(v || '').toLowerCase(); };
    var val = {
      row: function (e) { return ri[e.rowId]; },
      label: function (e) { return txt(e.label); },
      start: function (e) { return e.start; },
      end: function (e) { return e.end == null ? e.start : e.end; },
      dur: function (e) { return e.end == null ? -1 : e.end - e.start; },
      unc: uncSpan,
      tags: function (e) { return txt((e.tags || []).join(', ')); },
      notes: function (e) { return txt(e.notes); }
    }[sortKey];
    var list = events.slice();
    if (!val) return list.sort(base);
    return list.sort(function (a, b) {
      var x = val(a), y = val(b);
      // empty text sorts last in both directions
      if (typeof x === 'string' && (x === '') !== (y === '')) return x === '' ? 1 : -1;
      var c = x < y ? -1 : x > y ? 1 : 0;
      return c * dir || base(a, b);
    });
  }

  // ---- rendering --------------------------------------------------------------------------------
  function build() {
    root.innerHTML = '';
    var wrap = TL.ui.el('div', 'tv-scroll');
    var table = TL.ui.el('table', 'tv-table');
    table.innerHTML = '<colgroup>' + COLS.map(function (c) { return '<col' + (c.w ? ' style="width:' + c.w + 'px"' : '') + '>'; }).join('') + '</colgroup>';
    thead = TL.ui.el('thead');
    tbody = TL.ui.el('tbody');
    table.appendChild(thead);
    table.appendChild(tbody);
    wrap.appendChild(table);
    root.appendChild(wrap);
    thead.addEventListener('click', onHeadClick);
    tbody.addEventListener('pointerdown', onDown);
    tbody.addEventListener('dblclick', onDbl);
    tbody.addEventListener('click', onClick);
    tbody.addEventListener('change', onFieldChange);
    tbody.addEventListener('input', onFieldInput);
    tbody.addEventListener('keydown', onFieldKey);
    tbody.addEventListener('focusin', onFocusIn);
  }

  function headHTML() {
    return '<tr>' + COLS.map(function (c) {
      if (!c.tip) return '<th class="' + c.cls + '"></th>';
      var on = sort.key === c.key;
      return '<th class="' + c.cls + (on ? ' sorted' : '') + '" aria-sort="' + (on ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none') + '">' +
        '<button type="button" data-sort="' + c.key + '" data-tip="' + esc(on ? (sort.dir > 0 ? 'Sort descending' : 'Back to display order') : c.tip) + '">' +
        esc(c.label) + '<span class="tv-arrow">' + (on ? I(sort.dir > 0 ? 'up' : 'down', 12) : '') + '</span></button></th>';
    }).join('') + '</tr>';
  }

  function lineHTML(ev, rows, groups, f) {
    var r = rows[ev.rowId] || {}, g = r.groupId ? groups[r.groupId] : null;
    var c = ev.color || r.color || '#888888';
    var dim = f && !f.hide && !f.match(ev);
    var moment = ev.end == null;
    var multi = /\n/.test(ev.notes || '');
    var unc = uncText(ev);
    var tags = (ev.tags || []).join(', ');
    var input = function (field, value, extra) {
      return '<input type="text" class="tv-in" data-f="' + field + '" value="' + esc(value) + '" spellcheck="' + (field === 'label' || field === 'notes') + '"' + (extra || '') + '>';
    };
    return '<tr data-id="' + ev.id + '" class="' + (app.sel.has(ev.id) ? 'sel' : '') + (dim ? ' dim' : '') + '">' +
      '<td class="c-sw"><span class="tv-sw' + (moment ? ' moment' : '') + '" style="background:' + c + '"></span></td>' +
      '<td class="c-row"><div class="tv-row" title="' + esc((g ? g.name + ' › ' : '') + (r.name || '')) + '">' +
        (g ? '<span class="tv-grp">' + esc(g.name) + '</span>' : '') + '<span class="tv-rn">' + esc(r.name || '') + '</span></div></td>' +
      '<td class="c-label">' + input('label', ev.label || '') + '</td>' +
      '<td class="c-time">' + input('start', T.format(ev.start, 'input'), ' inputmode="numeric" data-tip="YYYY-MM-DD HH:MM, DD.MM.YYYY, YYYY-MM or YYYY"') + '</td>' +
      '<td class="c-time">' + input('end', moment ? '' : T.format(ev.end, 'input'), ' inputmode="numeric" placeholder="—" data-tip="Empty = milestone"') + '</td>' +
      '<td class="c-num">' + (moment ? '<span class="tv-faint">—</span>' : esc(ev.end === ev.start ? '0' : T.formatDuration(ev.end - ev.start))) + '</td>' +
      '<td class="c-unc"' + (unc ? ' data-tip="' + esc(TL.render.uncertaintyText(ev)) + '"' : '') + '>' + (unc ? esc(unc) : '') + '</td>' +
      '<td class="c-tags">' + input('tags', tags, ' placeholder="" data-tip="Comma-separated"') + '</td>' +
      '<td class="c-notes">' + (multi
        ? '<div class="tv-ro" data-tip="Several lines: edit in the inspector">' + esc(ev.notes.split('\n')[0]) + ' …</div>'
        : input('notes', ev.notes || '')) + '</td>' +
      '<td class="c-act"><button type="button" data-act="locate" data-tip="Show on the timeline" data-key="double-click" aria-label="Show on the timeline">' + I('locate', 15) + '</button></td>' +
      '</tr>';
  }

  function filterKey() { var f = app.filter; return f.q + '\u0000' + f.tags.join('\u0001') + '\u0000' + f.hide; }

  /** Re-render the lines when the document, filter or sort changed; otherwise only mark the selection. */
  function update() {
    if (!root || root.hidden) return;
    if (!tbody) build();
    var key = changes + '|' + filterKey() + '|' + sort.key + sort.dir;
    if (key !== shownKey) {
      shownKey = key;
      // keep the focused field (and caret) across the rebuild
      var a = document.activeElement, keep = null;
      if (a && tbody.contains(a) && a.getAttribute('data-f')) {
        keep = { id: a.closest('tr').getAttribute('data-id'), f: a.getAttribute('data-f'), s: a.selectionStart, e: a.selectionEnd, v: a.value, dirty: a.value !== a.defaultValue };
      }
      thead.innerHTML = headHTML();
      var doc = app.store.doc, rows = {}, groups = {};
      doc.rows.forEach(function (r) { rows[r.id] = r; });
      (doc.groups || []).forEach(function (g) { groups[g.id] = g; });
      var f = TL.filter.current();
      var evs = f && f.hide ? doc.events.filter(f.match) : doc.events;
      var list = ordered(doc, evs, sort.key, sort.dir);
      if (!list.length) {
        var msg = doc.events.length ? 'No events match the filter' : 'No events yet';
        tbody.innerHTML = '<tr class="tv-empty"><td colspan="' + COLS.length + '">' + msg + '</td></tr>';
        if (doc.events.length) {
          var b = TL.ui.el('button', 'btn', I('reset', 15) + 'Clear filter');
          b.type = 'button';
          b.onclick = function () { TL.filter.clear(); };
          tbody.querySelector('td').appendChild(b);
        }
      } else tbody.innerHTML = list.map(function (ev) { return lineHTML(ev, rows, groups, f); }).join('');
      if (keep) {
        var inp = tbody.querySelector('tr[data-id="' + keep.id + '"] [data-f="' + keep.f + '"]');
        if (inp) {
          if (keep.dirty) inp.value = keep.v;
          inp.focus();
          try { inp.setSelectionRange(keep.s, keep.e); } catch (_) { /* ignore */ }
        }
      }
      return;
    }
    Array.prototype.forEach.call(tbody.children, function (tr) {
      var id = tr.getAttribute('data-id');
      if (id) tr.classList.toggle('sel', app.sel.has(id));
    });
  }

  function scrollTo(id) {
    update();
    var tr = tbody && tbody.querySelector('tr[data-id="' + id + '"]');
    if (tr) tr.scrollIntoView({ block: 'nearest' });
  }

  // ---- interaction ------------------------------------------------------------------------------
  function idOf(e) { var tr = e.target.closest && e.target.closest('tr[data-id]'); return tr ? tr.getAttribute('data-id') : null; }
  function visibleIds() { return Array.prototype.map.call(tbody.querySelectorAll('tr[data-id]'), function (tr) { return tr.getAttribute('data-id'); }); }

  function onHeadClick(e) {
    var b = e.target.closest('button[data-sort]');
    if (!b) return;
    var k = b.getAttribute('data-sort');
    if (sort.key !== k) sort = { key: k, dir: 1 };
    else if (sort.dir > 0) sort.dir = -1;
    else sort = { key: null, dir: 1 };
    update();
    var again = thead.querySelector('[data-sort="' + k + '"]');
    if (again) again.focus();
  }

  function onDown(e) {
    var id = idOf(e);
    if (!id || e.button !== 0 || e.target.closest('input, button')) return;
    if (e.shiftKey && anchor) {
      e.preventDefault();
      var ids = visibleIds(), i = ids.indexOf(anchor), j = ids.indexOf(id);
      if (i >= 0 && j >= 0) { app.select(ids.slice(Math.min(i, j), Math.max(i, j) + 1)); return; }
    }
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); app.select([id], true); anchor = id; return; }
    anchor = id;
    if (!app.sel.has(id) || app.sel.size !== 1) app.select([id]);
  }
  function onClick(e) {
    var b = e.target.closest('button[data-act="locate"]');
    if (b) app.reveal(idOf(e), { timeline: true });
  }
  function onDbl(e) {
    var id = idOf(e);
    if (id && !e.target.closest('input, button')) app.reveal(id, { timeline: true });
  }
  function onFocusIn(e) {
    var id = idOf(e);
    if (!id || !e.target.getAttribute('data-f')) return;
    anchor = id;
    if (!app.sel.has(id) || app.sel.size !== 1) app.select([id]);
  }

  function live(id) { var f = M.find(app.store.doc, id); return f ? f.item : null; }
  function timeOk(v, allowEmpty) { v = v.trim(); return (!v && allowEmpty) || T.parse(v) != null; }

  function onFieldInput(e) {
    var inp = e.target, f = inp.getAttribute('data-f');
    if (f === 'start' || f === 'end') inp.classList.toggle('invalid', !timeOk(inp.value, f === 'end') && !!inp.value.trim());
  }

  /** Commit an edited field. Returns false when the value is invalid (the field stays marked). */
  function commit(inp) {
    var id = inp.closest('tr').getAttribute('data-id'), f = inp.getAttribute('data-f'), ev = live(id);
    if (!ev) return true;
    var v = inp.value, patch = null, label = 'Edit ' + f;
    if (f === 'label' || f === 'notes') { if (v !== (ev[f] || '')) patch = {}; if (patch) patch[f] = v; }
    else if (f === 'tags') {
      var tags = M.normalizeTags(v);
      if (tags.join('\u0001') !== (ev.tags || []).join('\u0001')) patch = { tags: tags };
      else inp.value = tags.join(', ');
    } else if (f === 'start' || f === 'end') {
      v = v.trim();
      if (!timeOk(v, f === 'end')) { inp.classList.add('invalid'); return false; }
      inp.classList.remove('invalid');
      var t = v ? T.parse(v) : null;
      if (f === 'start' && t !== ev.start) patch = TL.inspector.editStart(ev, t);
      if (f === 'end' && t !== ev.end) patch = TL.inspector.editEnd(ev, t);
    }
    if (patch) app.store.change(label, function (d) { M.update(d, id, patch); });
    return true;
  }
  function onFieldChange(e) { if (e.target.getAttribute('data-f')) commit(e.target); }

  function moveFocus(inp, delta) {
    var tr = inp.closest('tr'), f = inp.getAttribute('data-f');
    var to = delta > 0 ? tr.nextElementSibling : tr.previousElementSibling;
    while (to && !to.querySelector('[data-f="' + f + '"]')) to = delta > 0 ? to.nextElementSibling : to.previousElementSibling;
    var next = to && to.querySelector('[data-f="' + f + '"]');
    if (next) { next.focus(); next.select(); }
    return !!next;
  }
  function onFieldKey(e) {
    var inp = e.target, f = inp.getAttribute && inp.getAttribute('data-f');
    if (!f) return;
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      inp.value = inp.defaultValue; inp.classList.remove('invalid'); inp.blur();
    } else if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      var id = inp.closest('tr').getAttribute('data-id');
      var ok = inp.value === inp.defaultValue || commit(inp);
      if (!ok) return;
      // after a commit the lines are rebuilt: find the field again by event id
      var again = tbody.querySelector('tr[data-id="' + id + '"] [data-f="' + f + '"]') || inp;
      if (!moveFocus(again, e.key === 'ArrowUp' ? -1 : 1) && e.key === 'Enter') again.blur();
    }
  }

  /** ↑/↓ outside the fields (table focused, nothing typed): move the selection. */
  function onKey(e) {
    if (!root || root.hidden || TL.ui.modalOpen) return;
    if (e.target.closest && (e.target.closest('input, textarea, select') || !root.contains(e.target) && e.target !== document.body)) return;
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    var ids = visibleIds();
    if (!ids.length) return;
    e.preventDefault();
    var cur = app.sel.size === 1 ? ids.indexOf(app.sel.values().next().value) : -1;
    var j = cur < 0 ? 0 : Math.max(0, Math.min(ids.length - 1, cur + (e.key === 'ArrowDown' ? 1 : -1)));
    anchor = ids[j];
    app.select([ids[j]]);
    scrollTo(ids[j]);
  }

  function init(a) {
    app = a; M = TL.model; T = TL.time; esc = TL.render.esc; I = TL.icons.get;
    root = document.getElementById('tableView');
    app.store.on('change', function () { changes++; });
    document.addEventListener('keydown', onKey);
  }

  TL.table = {
    init: init, update: update, scrollTo: scrollTo, ordered: ordered, uncText: uncText,
    /** Event ids in the order shown (filter + sort applied). */
    shownIds: function () { return tbody ? visibleIds() : []; }
  };
})();
