/* TL.inspector — right-hand panel that edits the selected item(s).
 * Rebuilt when the selection changes; otherwise only field values are refreshed (focused
 * fields are left alone so typing is never interrupted by a re-render). */
(function () {
  var TL = window.TL = window.TL || {};
  var M, T, esc, I;
  var root = null, key = null, refreshers = [];

  function el(tag, cls, html) { return TL.ui.el(tag, cls, html); }
  function app() { return TL.app; }
  function commit(label, id, patch) {
    app().store.change(label, function (d) { M.update(d, id, patch); });
  }
  function commitMany(label, ids, patch) {
    app().store.change(label, function (d) { ids.forEach(function (id) { M.update(d, id, patch); }); });
  }

  var uid = 0;
  function field(labelText, control, cls) {
    var f = el('div', 'field' + (cls ? ' ' + cls : ''));
    var id = 'insp_' + (++uid);
    if (labelText) {
      var l = el('label', null, esc(labelText));
      l.setAttribute('for', id);
      f.appendChild(l);
    }
    control.id = control.id || id;
    f.appendChild(control);
    return f;
  }
  function refresh(fn) { refreshers.push(fn); fn(); }

  /** Text input; commits on change, Esc reverts. */
  function textInput(get, set, opts) {
    opts = opts || {};
    var inp = el(opts.multiline ? 'textarea' : 'input');
    if (!opts.multiline) inp.type = 'text';
    inp.spellcheck = !!opts.spell;
    if (opts.tip) inp.setAttribute('data-tip', opts.tip);
    var shown = null;
    refresh(function () {
      if (document.activeElement === inp) return;
      var v = get();
      // rejected text stays, marked, until it is fixed, reverted (Esc) or the value changes elsewhere
      if (inp.classList.contains('invalid') && v === shown) return;
      shown = v; inp.value = v; inp.classList.remove('invalid');
    });
    inp.addEventListener('change', function () { set(inp.value); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { inp.value = get(); inp.classList.remove('invalid'); inp.blur(); e.stopPropagation(); }
      if (e.key === 'Enter' && !opts.multiline) { inp.blur(); }
    });
    return inp;
  }

  /** Time input accepting TL.time.parse formats. allowEmpty → empty commits null. */
  function timeInput(get, set, allowEmpty) {
    var inp;
    inp = textInput(function () { var v = get(); return v == null ? '' : T.format(v, 'input'); }, function (v) {
      v = v.trim();
      if (!v && allowEmpty) { inp.classList.remove('invalid'); set(null); return; }
      var t = T.parse(v);
      if (t == null) { inp.classList.add('invalid'); TL.ui.toast('Not a date. Use YYYY-MM-DD HH:MM, DD.MM.YYYY, YYYY-MM or YYYY'); return; }
      inp.classList.remove('invalid');
      set(t);
    }, { tip: 'YYYY-MM-DD HH:MM, DD.MM.YYYY, YYYY-MM or YYYY' });
    inp.addEventListener('input', function () {
      var v = inp.value.trim();
      inp.classList.toggle('invalid', !!v && T.parse(v) == null);
    });
    inp.setAttribute('inputmode', 'numeric');
    return inp;
  }

  /** Colour swatches + custom picker (+ optional "inherit row colour"). get() returns hex or null. */
  function colourField(get, set, inheritOpts) {
    var wrap = el('div');
    var sw = el('div', 'swatches');
    M.PALETTE.forEach(function (c) {
      var b = el('button', 'sw');
      b.type = 'button';
      b.style.background = c;
      b.setAttribute('aria-label', 'Colour ' + c);
      b.setAttribute('data-tip', 'Colour');
      b.setAttribute('data-key', c);
      b.dataset.c = c;
      b.onclick = function () { set(c); };
      sw.appendChild(b);
    });
    var custom = el('label', 'sw-custom');
    custom.setAttribute('data-tip', 'Custom colour');
    var ci = el('input');
    ci.type = 'color';
    ci.setAttribute('aria-label', 'Custom colour');
    ci.addEventListener('change', function () { set(ci.value.toLowerCase()); });
    custom.appendChild(ci);
    sw.appendChild(custom);
    wrap.appendChild(sw);
    var inh = null;
    if (inheritOpts) {
      inh = el('label', 'check', '<input type="checkbox"> Use row colour');
      inh.querySelector('input').addEventListener('change', function (e) {
        set(e.target.checked ? null : inheritOpts.fallback());
      });
      wrap.appendChild(inh);
    }
    refresh(function () {
      var v = get();
      var shown = v || (inheritOpts ? inheritOpts.fallback() : null);
      Array.prototype.forEach.call(sw.querySelectorAll('.sw'), function (b) {
        b.classList.toggle('on', !!v && b.dataset.c === v);
      });
      if (shown && /^#[0-9a-f]{6}$/i.test(shown)) ci.value = shown;
      custom.classList.toggle('on', !!v && M.PALETTE.indexOf(v) < 0);
      if (inh) inh.querySelector('input').checked = v == null;
    });
    return wrap;
  }

  function rowSelect(get, set) {
    var s = el('select');
    refresh(function () {
      var doc = app().store.doc;
      s.innerHTML = doc.rows.map(function (r) { return '<option value="' + r.id + '">' + esc(r.name) + '</option>'; }).join('') +
        (get() == null ? '<option value="" selected>—</option>' : '');
      s.value = get() == null ? '' : get();
    });
    s.addEventListener('change', function () { if (s.value) set(s.value); });
    return s;
  }

  function head(icon, text) {
    var h = el('div', 'insp-head', '<span class="insp-kind">' + I(icon, 16) + esc(text) + '</span>');
    return h;
  }
  function actions(list) {
    var a = el('div', 'insp-actions');
    list.forEach(function (x) {
      if (x === 'grow') { a.appendChild(el('span', 'grow')); return; }
      var b = el('button', 'btn' + (x.danger ? ' danger' : '') + (x.label ? '' : ' icon-only'), (x.icon ? I(x.icon, 16) : '') + (x.label ? esc(x.label) : ''));
      b.type = 'button';
      if (x.tip) { b.setAttribute('data-tip', x.tip); b.setAttribute('aria-label', x.tip); }
      if (x.key) b.setAttribute('data-key', x.key);
      b.onclick = x.onClick;
      // disabled / hidden may be functions: re-checked on every refresh (e.g. after a move)
      if (typeof x.disabled === 'function') refresh(function () { b.disabled = !!x.disabled(); });
      else if (x.disabled) b.disabled = true;
      if (typeof x.hidden === 'function') refresh(function () { b.hidden = !!x.hidden(); });
      a.appendChild(b);
    });
    return a;
  }
  function deleteBtn() { return { icon: 'trash', label: 'Delete', danger: true, key: 'Del', tip: 'Delete', onClick: TL.app.cmd.deleteSel }; }
  /* Typing a start after the end (or an end before the start) moves the item and keeps its
   * duration, instead of silently swapping start and end. Otherwise only that edge changes. */
  function editStart(it, t) {
    if (it.end != null && t > it.end) return keepBounds(it, { start: t, end: t + (it.end - it.start) });
    return keepBounds(it, { start: t });
  }
  function editEnd(it, t) {
    if (t == null || t >= it.start) return keepBounds(it, { end: t });
    if (it.end == null) return keepBounds(it, { start: t, end: it.start });   // milestone: range from t to the moment
    return keepBounds(it, { start: t - (it.end - it.start), end: t });
  }
  /* Uncertainty bounds keep their distance from the edge they belong to (earliest start from the
   * start, latest end from the end, or from the moment), as when an edge is dragged; otherwise a
   * typed time past a bound would silently drop it. Spans have no bounds. */
  function keepBounds(it, patch) {
    var s = 'start' in patch ? patch.start : it.start, e = 'end' in patch ? patch.end : it.end;
    if (it.startMin != null) patch.startMin = it.startMin + (s - it.start);
    if (it.endMax != null) patch.endMax = it.endMax + ((e == null ? s : e) - (it.end == null ? it.start : it.end));
    if ('start' in patch && 'end' in patch) {
      // moved as a whole: stop at the ends of the representable time range, keeping the duration
      var lo = patch.startMin != null ? patch.startMin : patch.start;
      var hi = patch.endMax != null ? patch.endMax : patch.end != null ? patch.end : patch.start;
      var d = TL.model.clampShift(lo, hi, 0);
      if (d) ['start', 'end', 'startMin', 'endMax'].forEach(function (k) { if (patch[k] != null) patch[k] += d; });
    }
    return patch;
  }
  function live(id) { var f = M.find(app().store.doc, id); return f ? f.item : null; }
  /** live() for many ids at once (one pass over the document instead of one per id). */
  function liveAll(ids) {
    if (ids.length < 16) return ids.map(live);
    var ix = M.index(app().store.doc);
    return ids.map(function (id) { var f = ix.get(id); return f ? f.item : null; });
  }

  // ---- tags ----------------------------------------------------------------------------------
  /**
   * Tag chips with an input: Enter or comma adds (autocomplete from the document's tags, ↑/↓ to
   * pick a suggestion), Backspace in the empty input removes the last chip, × removes a chip.
   * ids: the events edited (several = multi-selection: a chip on only some of them is shown
   * lighter; adding or removing applies to all of them).
   */
  function tagEditor(ids) {
    var box = el('div', 'tag-edit');
    var chips = el('span', 'tag-chips');
    var inp = el('input', 'tag-input');
    inp.type = 'text';
    inp.spellcheck = false;
    inp.setAttribute('aria-label', 'Add tag');
    inp.setAttribute('autocomplete', 'off');
    var list = el('div', 'tag-sugg');
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    box.appendChild(chips); box.appendChild(inp); box.appendChild(list);
    var evs = function () { return liveAll(ids).filter(Boolean); };
    var lower = function (t) { return t.toLowerCase(); };
    function tagsNow() {
      var n = {}, order = [];
      evs().forEach(function (e) { (e.tags || []).forEach(function (t) { if (!n[lower(t)]) { n[lower(t)] = { tag: t, k: 0 }; order.push(lower(t)); } n[lower(t)].k++; }); });
      return order.map(function (k) { return n[k]; });
    }
    function setTags(label, fn) {
      app().store.change(label, function (d) {
        ids.forEach(function (id) { var e = M.find(d, id); if (e) M.update(d, id, { tags: fn(e.item.tags || []) }); });
      });
    }
    function add(t) {
      t = M.normalizeTags([t])[0];
      if (!t) return;
      // reuse the spelling of an existing tag ("cuba" -> "Cuba")
      var known = M.allTags(app().store.doc).filter(function (x) { return lower(x) === lower(t); })[0];
      if (known) t = known;
      var all = evs().every(function (e) { return (e.tags || []).some(function (x) { return lower(x) === lower(t); }); });
      if (!all) setTags(ids.length > 1 ? 'Add tag' : 'Add tag', function (tags) { return tags.concat([t]); });
    }
    function removeTag(t) {
      setTags('Remove tag', function (tags) { return tags.filter(function (x) { return lower(x) !== lower(t); }); });
    }
    var n = ids.length;
    refresh(function () {
      chips.innerHTML = tagsNow().map(function (x) {
        var part = x.k < n;
        return '<span class="tag' + (part ? ' part' : '') + '"' + (part ? ' data-tip="On ' + x.k + ' of ' + n + ' events"' : '') + '>' + esc(x.tag) +
          '<button type="button" data-tag="' + esc(x.tag) + '" data-tip="Remove tag" aria-label="Remove tag ' + esc(x.tag) + '">' + I('close', 11) + '</button></span>';
      }).join('');
      inp.placeholder = chips.children.length ? '' : (n > 1 ? 'Add a tag to all' : 'Add tag');
    });
    chips.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tag]');
      if (b) { removeTag(b.getAttribute('data-tag')); inp.focus(); }
    });
    box.addEventListener('pointerdown', function (e) { if (e.target === box || e.target === chips) { e.preventDefault(); inp.focus(); } });
    var sugg = [], hi = -1;
    function suggest() {
      var q = lower(inp.value.trim()), have = {};
      tagsNow().forEach(function (x) { if (x.k === n) have[lower(x.tag)] = true; });
      sugg = M.allTags(app().store.doc).filter(function (t) { return !have[lower(t)] && (!q || lower(t).indexOf(q) >= 0); })
        .sort(function (a, b) { return (lower(b).indexOf(q) === 0) - (lower(a).indexOf(q) === 0); }).slice(0, 8);
      if (hi >= sugg.length) hi = sugg.length - 1;
      list.innerHTML = sugg.map(function (t, i) { return '<div role="option" class="' + (i === hi ? 'on' : '') + '" data-i="' + i + '">' + esc(t) + '</div>'; }).join('');
      list.hidden = !sugg.length || document.activeElement !== inp;
    }
    list.addEventListener('pointerdown', function (e) {
      var o = e.target.closest('[data-i]');
      if (!o) return;
      e.preventDefault();
      add(sugg[+o.getAttribute('data-i')]); inp.value = ''; hi = -1; suggest();
    });
    inp.addEventListener('focus', function () { hi = -1; suggest(); });
    inp.addEventListener('blur', function () {
      list.hidden = true;
      if (inp.value.trim()) { add(inp.value); inp.value = ''; }
    });
    inp.addEventListener('input', function () {
      if (/[,;]/.test(inp.value)) {
        inp.value.split(/[,;]/).slice(0, -1).forEach(add);
        inp.value = inp.value.split(/[,;]/).pop();
      }
      hi = -1; suggest();
    });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var t = hi >= 0 ? sugg[hi] : inp.value;
        if (t && t.trim()) { add(t); inp.value = ''; hi = -1; suggest(); }
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!sugg.length) return;
        e.preventDefault();
        hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + sugg.length + 1) % (sugg.length + 1);
        if (hi === sugg.length) hi = -1;
        suggest();
      } else if (e.key === 'Backspace' && !inp.value) {
        var cur = tagsNow();
        if (cur.length) { e.preventDefault(); removeTag(cur[cur.length - 1].tag); }
      } else if (e.key === 'Escape') {
        if (inp.value || !list.hidden) { e.preventDefault(); e.stopPropagation(); inp.value = ''; list.hidden = true; }
        else { inp.blur(); e.stopPropagation(); }
      }
    });
    return box;
  }

  // ---- uncertainty ---------------------------------------------------------------------------
  var uncOpen = false;   // the section stays open for the session once opened
  /** Collapsible "earliest start / latest end" section of an event. */
  function uncertaintyFields(id, ev) {
    var wrap = el('div', 'unc');
    var tog = el('button', 'unc-toggle', '<span class="unc-pm">±</span><span>Uncertainty</span><span class="unc-sum"></span>' + I('down', 13));
    tog.type = 'button';
    tog.setAttribute('data-tip', 'Earliest possible start and latest possible end');
    var body = el('div', 'field-pair unc-body');
    var has = function () { var e = ev(); return e.startMin != null || e.endMax != null; };
    var isM = function () { return ev().end == null; };
    var minF = field('Earliest start', timeInput(function () { return ev().startMin; }, function (t) {
      var e = ev();
      if (t != null && !(t < e.start)) { minI.classList.add('invalid'); TL.ui.toast('The earliest start must lie before the start'); return; }
      commit(t == null ? 'Clear earliest start' : 'Earliest start', id, { startMin: t });
    }, true));
    var minI = minF.querySelector('input');
    minI.placeholder = '—';
    var maxF = field('Latest end', timeInput(function () { return ev().endMax; }, function (t) {
      var e = ev(), last = e.end == null ? e.start : e.end;
      if (t != null && !(t > last)) { maxI.classList.add('invalid'); TL.ui.toast(isM() ? 'The latest time must lie after the milestone' : 'The latest end must lie after the end'); return; }
      commit(t == null ? 'Clear latest end' : 'Latest end', id, { endMax: t });
    }, true));
    var maxI = maxF.querySelector('input');
    maxI.placeholder = '—';
    body.appendChild(minF); body.appendChild(maxF);
    wrap.appendChild(tog); wrap.appendChild(body);
    var open = uncOpen || has();
    function sync() {
      wrap.classList.toggle('open', open);
      body.hidden = !open;
      tog.setAttribute('aria-expanded', open ? 'true' : 'false');
      minF.querySelector('label').textContent = isM() ? 'Earliest' : 'Earliest start';
      maxF.querySelector('label').textContent = isM() ? 'Latest' : 'Latest end';
      tog.querySelector('.unc-sum').textContent = !open && has() ? TL.table.uncText(ev()) : '';
    }
    refresh(sync);
    tog.onclick = function () { open = !open; uncOpen = open; sync(); if (open) minI.focus(); };
    return wrap;
  }

  /** Source text; an http(s) URL gets a button that opens it in a new tab (nothing else is linked). */
  function sourceField(id, ev) {
    var inp = textInput(function () { return ev().source || ''; }, function (v) { commit('Edit source', id, { source: v }); },
      { tip: 'Where this comes from: a URL or a short citation' });
    inp.placeholder = 'URL or citation';
    inp.maxLength = M.SOURCE_MAX;
    var a = el('a', 'btn icon-only src-open', I('external', 15));
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.setAttribute('data-tip', 'Open source');
    a.setAttribute('aria-label', 'Open source');
    refresh(function () {
      var url = M.sourceUrl(ev().source);
      if (url) a.href = url; else a.removeAttribute('href');
      a.hidden = !url;
    });
    var f = field('Source', inp);
    var line = el('div', 'src-line');
    f.insertBefore(line, inp);
    line.appendChild(inp);
    line.appendChild(a);
    return f;
  }

  // ---- per kind ------------------------------------------------------------------------------
  function buildEvent(id) {
    var ev = function () { return live(id) || {}; };
    var isMoment = function () { return ev().end == null; };
    var frag = document.createDocumentFragment();
    var h = head(isMoment() ? 'moment' : 'event', isMoment() ? 'Milestone' : 'Event');
    frag.appendChild(h);
    refresh(function () {
      h.querySelector('.insp-kind').innerHTML = I(isMoment() ? 'moment' : 'event', 16) + (isMoment() ? 'Milestone' : 'Event');
    });

    frag.appendChild(field('Label', textInput(function () { return ev().label || ''; }, function (v) { commit('Edit label', id, { label: v }); }, { spell: true })));

    var seg = el('div', 'seg');
    var bDur = el('button', null, I('event', 15) + 'Duration'), bMom = el('button', null, I('moment', 15) + 'Milestone');
    bDur.type = bMom.type = 'button';
    bDur.onclick = function () {
      if (!isMoment()) return;
      var s = ev().start;
      commit('Make duration', id, keepBounds(ev(), { end: s + TL.app.defaultDuration(s) }));
    };
    bMom.onclick = function () { if (!isMoment()) commit('Make milestone', id, keepBounds(ev(), { end: null })); };
    seg.appendChild(bDur); seg.appendChild(bMom);
    refresh(function () { bDur.classList.toggle('on', !isMoment()); bMom.classList.toggle('on', isMoment()); });
    frag.appendChild(field(null, seg));

    var pair = el('div', 'field-pair');
    pair.appendChild(field('Start', timeInput(function () { return ev().start; }, function (t) { commit('Edit start', id, editStart(ev(), t)); })));
    var endInp = timeInput(function () { return ev().end; }, function (t) { commit('Edit end', id, editEnd(ev(), t)); }, true);
    endInp.placeholder = '—';
    pair.appendChild(field('End', endInp));
    frag.appendChild(pair);

    var dur = el('div', 'readout');
    refresh(function () { var e = ev(); dur.textContent = e.end == null ? '—' : (e.end === e.start ? '0' : T.formatDuration(e.end - e.start)); });
    var durF = field('Duration', dur);
    frag.appendChild(durF);
    frag.appendChild(uncertaintyFields(id, ev));

    frag.appendChild(field('Row', rowSelect(function () { return ev().rowId; }, function (v) { commit('Move to row', id, { rowId: v }); })));
    var fb = function () { var r = live(ev().rowId); return r ? r.color : M.FALLBACK_COLOR; };
    frag.appendChild(field('Colour', colourField(function () { return ev().color; }, function (c) { commit('Colour', id, { color: c }); }, { fallback: fb })));
    frag.appendChild(tagField([id]));
    frag.appendChild(field('Notes', textInput(function () { return ev().notes || ''; }, function (v) { commit('Edit notes', id, { notes: v }); }, { multiline: true, spell: true })));
    frag.appendChild(sourceField(id, ev));
    frag.appendChild(actions([
      { icon: 'duplicate', label: 'Duplicate', tip: 'Duplicate', key: 'Ctrl+D', onClick: TL.app.cmd.duplicateSel },
      { icon: 'link', tip: 'Link to another event', key: 'L', onClick: TL.app.cmd.toggleLinkTool },
      'grow', deleteBtn()
    ]));
    return frag;
  }

  function buildMulti(ids) {
    var frag = document.createDocumentFragment();
    frag.appendChild(el('div', 'insp-count', ids.length + ' events selected'));
    var common = function (k) {
      var vals = liveAll(ids).map(function (e) { return e ? e[k] : undefined; });
      return vals.every(function (v) { return v === vals[0]; }) ? vals[0] : undefined;
    };
    frag.appendChild(field('Row', rowSelect(function () { var v = common('rowId'); return v === undefined ? null : v; },
      function (v) { commitMany('Move to row', ids, { rowId: v }); })));
    frag.appendChild(field('Colour', colourField(function () { var v = common('color'); return v === undefined ? '' : v; },
      function (c) { commitMany('Colour', ids, { color: c }); }, { fallback: function () { return M.FALLBACK_COLOR; } })));
    frag.appendChild(tagField(ids));
    frag.appendChild(actions([
      { icon: 'duplicate', label: 'Duplicate', tip: 'Duplicate', key: 'Ctrl+D', onClick: TL.app.cmd.duplicateSel },
      'grow', deleteBtn()
    ]));
    return frag;
  }

  function buildRow(id) {
    var row = function () { return live(id) || {}; };
    var frag = document.createDocumentFragment();
    frag.appendChild(head('addRow', 'Row'));
    frag.appendChild(field('Name', textInput(function () { return row().name || ''; }, function (v) { if (v.trim()) commit('Rename row', id, { name: v.trim() }); }, { spell: true })));
    frag.appendChild(field('Colour', colourField(function () { return row().color; }, function (c) { if (c) commit('Row colour', id, { color: c }); })));
    frag.appendChild(field('Group', groupSelect([id])));
    var cnt = el('div', 'readout');
    refresh(function () {
      var n = app().store.doc.events.filter(function (e) { return e.rowId === id; }).length;
      cnt.textContent = n + (n === 1 ? ' event' : ' events');
    });
    frag.appendChild(field('Contents', cnt));
    var move = function (delta) {
      var mv = rowMoves(id);
      if (delta < 0 ? mv.up : mv.down) app().store.change('Move row', function (d) { M.moveRow(d, id, delta); });
    };
    frag.appendChild(actions([
      { icon: 'up', tip: 'Move row up', disabled: function () { return !rowMoves(id).up; }, onClick: function () { move(-1); } },
      { icon: 'down', tip: 'Move row down', disabled: function () { return !rowMoves(id).down; }, onClick: function () { move(1); } },
      'grow', deleteBtn()
    ]));
    return frag;
  }

  function buildPhase(id) {
    var p = function () { return live(id) || {}; };
    var frag = document.createDocumentFragment();
    frag.appendChild(head('phase', 'Phase line'));
    frag.appendChild(field('Label', textInput(function () { return p().label || ''; }, function (v) { commit('Edit label', id, { label: v }); }, { spell: true })));
    frag.appendChild(field('Time', timeInput(function () { return p().time; }, function (t) { commit('Edit time', id, { time: t }); })));
    frag.appendChild(field('Colour', colourField(function () { return p().color; }, function (c) { if (c) commit('Colour', id, { color: c }); })));
    var dash = el('label', 'check flush', '<input type="checkbox"> Dashed line');
    var cb = dash.querySelector('input');
    refresh(function () { cb.checked = !!p().dash; });
    cb.onchange = function () { commit('Line style', id, { dash: cb.checked }); };
    frag.appendChild(field(null, dash));
    frag.appendChild(actions(['grow', deleteBtn()]));
    return frag;
  }

  function buildSpan(id) {
    var s = function () { return live(id) || {}; };
    var frag = document.createDocumentFragment();
    frag.appendChild(head('span', 'Shaded span'));
    frag.appendChild(field('Label', textInput(function () { return s().label || ''; }, function (v) { commit('Edit label', id, { label: v }); }, { spell: true })));
    var pair = el('div', 'field-pair');
    pair.appendChild(field('Start', timeInput(function () { return s().start; }, function (t) { commit('Edit start', id, editStart(s(), t)); })));
    pair.appendChild(field('End', timeInput(function () { return s().end; }, function (t) { commit('Edit end', id, editEnd(s(), t)); })));
    frag.appendChild(pair);
    var dur = el('div', 'readout');
    refresh(function () { dur.textContent = T.formatDuration(s().end - s().start); });
    frag.appendChild(field('Duration', dur));
    frag.appendChild(field('Colour', colourField(function () { return s().color; }, function (c) { if (c) commit('Colour', id, { color: c }); })));
    var rng = el('input', 'range');
    rng.type = 'range'; rng.min = '0.04'; rng.max = '0.6'; rng.step = '0.02';
    refresh(function () { if (document.activeElement !== rng) rng.value = s().opacity; });
    // live preview while sliding, one undo step on release
    var sliding = false;
    rng.addEventListener('input', function () {
      if (!sliding) { app().store.begin(); sliding = true; }
      M.update(app().store.doc, id, { opacity: +rng.value }); app().store.preview();
    });
    rng.addEventListener('change', function () { if (sliding) { sliding = false; app().store.end('Opacity'); } });
    frag.appendChild(field('Shade', rng));
    frag.appendChild(actions(['grow', deleteBtn()]));
    return frag;
  }

  function buildLink(id) {
    var l = function () { return live(id) || {}; };
    var frag = document.createDocumentFragment();
    frag.appendChild(head('link', 'Link'));
    var ends = el('div', 'readout link-ends');
    refresh(function () {
      var a = live(l().from), b = live(l().to);
      ends.innerHTML = esc(a ? a.label : '?') + ' <span class="link-arrow">→</span> ' + esc(b ? b.label : '?');
    });
    frag.appendChild(field('From → To', ends));
    frag.appendChild(field('Label', textInput(function () { return l().label || ''; }, function (v) { commit('Edit label', id, { label: v }); }, { spell: true })));
    frag.appendChild(field('Colour', colourField(function () { return l().color; }, function (c) { if (c) commit('Colour', id, { color: c }); })));
    frag.appendChild(actions([
      { icon: 'swap', label: 'Reverse', tip: 'Reverse direction', onClick: function () {
        var x = l();
        var dup = app().store.doc.links.some(function (k) { return k.from === x.to && k.to === x.from; });
        if (dup) { TL.ui.toast('The reverse link already exists'); return; }
        commit('Reverse link', id, { from: x.to, to: x.from });
      } },
      'grow', deleteBtn()
    ]));
    return frag;
  }

  function tagField(ids) {
    var f = el('div', 'field');
    f.appendChild(el('div', 'flabel', 'Tags'));
    f.appendChild(tagEditor(ids));
    return f;
  }

  /** Whether a row can move up / down (within its group, or among the display blocks). */
  function rowMoves(id) {
    var doc = app().store.doc, bl = M.blocks(doc), r = live(id);
    if (!r) return { up: false, down: false };
    if (r.groupId) {
      var mem = doc.rows.filter(function (x) { return x.groupId === r.groupId; }), k = mem.indexOf(r);
      return { up: k > 0, down: k < mem.length - 1 };
    }
    var i = bl.findIndex(function (b) { return !b.group && b.rows[0] === r; });
    return { up: i > 0, down: i < bl.length - 1 };
  }

  /** Group membership of rows: None / existing groups / New group… */
  function groupSelect(rowIds) {
    var s = el('select');
    refresh(function () {
      var doc = app().store.doc;
      var gs = rowIds.map(function (id) { var r = live(id); return r ? r.groupId || '' : ''; });
      var same = gs.every(function (g) { return g === gs[0]; });
      s.innerHTML = (same ? '' : '<option value="__mixed" selected>—</option>') + '<option value="">None</option>' +
        doc.groups.map(function (g) { return '<option value="' + g.id + '">' + esc(g.name) + '</option>'; }).join('') +
        '<option value="__new">New group…</option>';
      s.value = same ? gs[0] : '__mixed';
    });
    s.addEventListener('change', function () {
      var v = s.value;
      if (v === '__mixed') return;
      if (v === '__new') { TL.app.cmd.groupRows(rowIds); return; }
      app().store.change(v ? 'Move to group' : 'Remove from group', function (d) {
        rowIds.forEach(function (id) { M.setRowGroup(d, id, v || null); });
      });
    });
    return s;
  }

  function buildGroup(id) {
    var g = function () { return live(id) || {}; };
    var members = function () { return app().store.doc.rows.filter(function (r) { return r.groupId === id; }); };
    var frag = document.createDocumentFragment();
    frag.appendChild(head('group', 'Row group'));
    frag.appendChild(field('Name', textInput(function () { return g().name || ''; }, function (v) { if (v.trim()) commit('Rename group', id, { name: v.trim() }); }, { spell: true })));
    frag.appendChild(field('Colour', colourField(function () { return g().color; }, function (c) { if (c) commit('Group colour', id, { color: c }); })));
    var seg = el('div', 'seg');
    var bOpen = el('button', null, I('down', 15) + 'Expanded'), bShut = el('button', null, I('next', 15) + 'Collapsed');
    bOpen.type = bShut.type = 'button';
    bOpen.setAttribute('data-tip', 'Show every row of the group');
    bShut.setAttribute('data-tip', 'Show the group as one compact row');
    bShut.setAttribute('data-key', 'or click the chevron');
    bOpen.onclick = function () { if (g().collapsed) TL.app.toggleGroup(id); };
    bShut.onclick = function () { if (!g().collapsed) TL.app.toggleGroup(id); };
    seg.appendChild(bOpen); seg.appendChild(bShut);
    refresh(function () { bOpen.classList.toggle('on', !g().collapsed); bShut.classList.toggle('on', !!g().collapsed); });
    frag.appendChild(field('Display', seg));
    var cnt = el('div', 'readout');
    refresh(function () {
      var rows = members(), ids = {};
      rows.forEach(function (r) { ids[r.id] = true; });
      var n = app().store.doc.events.filter(function (e) { return ids[e.rowId]; }).length;
      cnt.textContent = rows.length + (rows.length === 1 ? ' row, ' : ' rows, ') + n + (n === 1 ? ' event' : ' events');
    });
    frag.appendChild(field('Contents', cnt));
    /** Whether the group can move up (delta -1) or down (1) among the display blocks. */
    var canMove = function (delta) {
      var bl = M.blocks(app().store.doc), bi = bl.findIndex(function (b) { return b.group && b.group.id === id; });
      return bi >= 0 && (delta < 0 ? bi > 0 : bi < bl.length - 1);
    };
    var move = function (delta) { if (canMove(delta)) app().store.change('Move group', function (d) { M.moveGroup(d, id, delta); }); };
    frag.appendChild(actions([
      { icon: 'up', tip: 'Move group up', disabled: function () { return !canMove(-1); }, onClick: function () { move(-1); } },
      { icon: 'down', tip: 'Move group down', disabled: function () { return !canMove(1); }, onClick: function () { move(1); } },
      { icon: 'ungroup', label: 'Ungroup', tip: 'Dissolve the group, keep its rows', onClick: function () {
        app().store.change('Ungroup', function (d) { M.ungroup(d, id); });
      } },
      'grow',
      { icon: 'trash', danger: true, tip: 'Delete the group and its rows', onClick: function () {
        var rows = members(), ids = rows.map(function (r) { return r.id; }), set = {};
        ids.forEach(function (x) { set[x] = true; });
        var n = app().store.doc.events.filter(function (e) { return set[e.rowId]; }).length;
        TL.ui.confirm('Delete “' + g().name + '” and its rows?', rows.length + (rows.length === 1 ? ' row' : ' rows') + ' and ' + n + (n === 1 ? ' event' : ' events') + ' will be deleted. Ungroup keeps the rows.', 'Delete', true)
          .then(function (ok) {
            if (!ok) return;
            app().store.change('Delete group', function (d) { M.remove(d, ids.concat([id])); });
            app().select([]);
            TL.ui.toast('Group deleted', { actions: [{ label: 'Undo', onClick: TL.app.cmd.undo }], timeout: 5000 });
          });
      } }
    ]));
    return frag;
  }

  function buildMultiRows(ids) {
    var frag = document.createDocumentFragment();
    frag.appendChild(el('div', 'insp-count', ids.length + ' rows selected'));
    frag.appendChild(field('Group', groupSelect(ids)));
    var inOne = function () {
      var gids = ids.map(function (id) { var r = live(id); return r && r.groupId; });
      return !!gids[0] && gids.every(function (g) { return g === gids[0]; });
    };
    frag.appendChild(actions([
      { icon: 'group', label: 'Group rows', tip: 'Put the selected rows into a new group', onClick: function () { TL.app.cmd.groupRows(ids); } },
      { icon: 'ungroup', tip: 'Remove from the group', hidden: function () { return !inOne(); }, onClick: function () {
        if (inOne()) app().store.change('Remove from group', function (d) { ids.forEach(function (id) { M.setRowGroup(d, id, null); }); });
      } },
      'grow', deleteBtn()
    ]));
    return frag;
  }

  // ---- update ------------------------------------------------------------------------------
  function update(force) {
    M = TL.model; T = TL.time; esc = TL.render.esc; I = TL.icons.get;
    root = root || document.getElementById('inspector');
    var a = app();
    if (!a.inspectorOpen) { key = null; return; }
    var sel = a.selected();
    var k = sel.map(function (f) { return f.kind + ':' + f.item.id; }).sort().join(',');
    if (!force && k === key) { refreshers.forEach(function (fn) { fn(); }); return; }
    // keep an input's focus if the same selection is rebuilt (e.g. after undo)
    key = k;
    refreshers = [];
    root.innerHTML = '';
    if (!sel.length) { root.appendChild(el('div', 'insp-empty', 'Nothing selected')); return; }
    var kinds = sel.map(function (f) { return f.kind; });
    var content;
    if (sel.length > 1 && kinds.every(function (x) { return x === 'event'; })) content = buildMulti(sel.map(function (f) { return f.item.id; }));
    else if (sel.length > 1 && kinds.every(function (x) { return x === 'row'; })) content = buildMultiRows(sel.map(function (f) { return f.item.id; }));
    else {
      var f = sel[0];
      content = ({ event: buildEvent, row: buildRow, group: buildGroup, phase: buildPhase, span: buildSpan, link: buildLink })[f.kind](f.item.id);
    }
    root.appendChild(content);
  }

  function focusFirst() {
    root = root || document.getElementById('inspector');
    var inp = root.querySelector('input[type=text], textarea');
    if (inp) { inp.focus(); inp.select(); }
  }

  TL.inspector = { update: update, focusFirst: focusFirst, editStart: editStart, editEnd: editEnd };
})();
