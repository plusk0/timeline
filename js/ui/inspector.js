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
    refresh(function () { if (document.activeElement !== inp) { inp.value = get(); inp.classList.remove('invalid'); } });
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
      if (t == null) { inp.classList.add('invalid'); return; }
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
      b.title = c;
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
      custom.style.boxShadow = v && M.PALETTE.indexOf(v) < 0 ? '0 0 0 2px #fff, 0 0 0 4px #1e2b38' : '';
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
    var h = el('div', 'insp-head', '<span class="insp-kind">' + I(icon, 16) + esc(text) + '</span><span class="grow"></span>');
    return h;
  }
  function actions(list) {
    var a = el('div', 'insp-actions');
    list.forEach(function (x) {
      if (x === 'grow') { a.appendChild(el('span', 'grow')).style.flex = '1'; return; }
      var b = el('button', 'btn' + (x.danger ? ' danger' : '') + (x.label ? '' : ' icon-only'), (x.icon ? I(x.icon, 16) : '') + (x.label ? esc(x.label) : ''));
      b.type = 'button';
      if (x.tip) { b.setAttribute('data-tip', x.tip); b.setAttribute('aria-label', x.tip); }
      if (x.key) b.setAttribute('data-key', x.key);
      b.onclick = x.onClick;
      if (x.disabled) b.disabled = true;
      a.appendChild(b);
    });
    return a;
  }
  function deleteBtn() { return { icon: 'trash', label: 'Delete', danger: true, key: 'Del', tip: 'Delete', onClick: TL.app.cmd.deleteSel }; }
  /* Typing a start after the end (or an end before the start) moves the item and keeps its
   * duration, instead of silently swapping start and end. Otherwise only that edge changes. */
  function editStart(it, t) {
    if (it.end != null && t > it.end) return { start: t, end: t + (it.end - it.start) };
    return { start: t };
  }
  function editEnd(it, t) {
    if (t == null || t >= it.start) return { end: t };
    if (it.end == null) return { start: t, end: it.start };   // milestone: range from t to the moment
    return { start: t - (it.end - it.start), end: t };
  }
  function live(id) { var f = M.find(app().store.doc, id); return f ? f.item : null; }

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
      commit('Make duration', id, { end: s + TL.app.defaultDuration(s) });
    };
    bMom.onclick = function () { if (!isMoment()) commit('Make milestone', id, { end: null }); };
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

    frag.appendChild(field('Row', rowSelect(function () { return ev().rowId; }, function (v) { commit('Move to row', id, { rowId: v }); })));
    var fb = function () { var r = live(ev().rowId); return r ? r.color : '#888888'; };
    frag.appendChild(field('Colour', colourField(function () { return ev().color; }, function (c) { commit('Colour', id, { color: c }); }, { fallback: fb })));
    frag.appendChild(field('Notes', textInput(function () { return ev().notes || ''; }, function (v) { commit('Edit notes', id, { notes: v }); }, { multiline: true, spell: true })));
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
      var vals = ids.map(function (id) { var e = live(id); return e ? e[k] : undefined; });
      return vals.every(function (v) { return v === vals[0]; }) ? vals[0] : undefined;
    };
    frag.appendChild(field('Row', rowSelect(function () { var v = common('rowId'); return v === undefined ? null : v; },
      function (v) { commitMany('Move to row', ids, { rowId: v }); })));
    frag.appendChild(field('Colour', colourField(function () { var v = common('color'); return v === undefined ? '' : v; },
      function (c) { commitMany('Colour', ids, { color: c }); }, { fallback: function () { return '#888888'; } })));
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
    var cnt = el('div', 'readout');
    refresh(function () {
      var n = app().store.doc.events.filter(function (e) { return e.rowId === id; }).length;
      cnt.textContent = n + (n === 1 ? ' event' : ' events');
    });
    frag.appendChild(field('Contents', cnt));
    var doc = app().store.doc, idx = doc.rows.findIndex(function (r) { return r.id === id; });
    frag.appendChild(actions([
      { icon: 'up', tip: 'Move row up', disabled: idx <= 0, onClick: function () { app().store.change('Move row', function (d) { M.moveRow(d, id, -1); }); } },
      { icon: 'down', tip: 'Move row down', disabled: idx >= doc.rows.length - 1, onClick: function () { app().store.change('Move row', function (d) { M.moveRow(d, id, 1); }); } },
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
    var dash = el('label', 'check', '<input type="checkbox"> Dashed line');
    dash.style.marginTop = '0';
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
    var ends = el('div', 'readout');
    ends.style.cssText = 'height:auto;line-height:1.45;color:#1e2b38';
    refresh(function () {
      var a = live(l().from), b = live(l().to);
      ends.innerHTML = esc(a ? a.label : '?') + ' <span style="color:#8a96a2">→</span> ' + esc(b ? b.label : '?');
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
    else {
      var f = sel[0];
      content = ({ event: buildEvent, row: buildRow, phase: buildPhase, span: buildSpan, link: buildLink })[f.kind](f.item.id);
    }
    root.appendChild(content);
  }

  function focusFirst() {
    root = root || document.getElementById('inspector');
    var inp = root.querySelector('input[type=text], textarea');
    if (inp) { inp.focus(); inp.select(); }
  }

  TL.inspector = { update: update, focusFirst: focusFirst };
})();
