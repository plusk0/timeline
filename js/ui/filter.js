/* TL.filter — search and tag filter (UI state, not saved in the file).
 *
 * app.filter = { q: '', tags: [], hide: false }. An event matches when every word of the query
 * occurs in its label, notes, source, tags, row name or group name (case and accent insensitive) and, if
 * tags are chosen, it carries any of them. Non-matching events are dimmed (default) or hidden in
 * the timeline, the table, the minimap, the presentation and the SVG/PNG/print exports; the CSV
 * export writes the matching events only.
 *
 * UI: a magnifier in the toolbar opens a search field (Ctrl+F) with a match count, a clear button
 * and a filter button whose popover lists all tags with counts (toggle chips, "any of") and the
 * dim/hide switch. Esc clears the query, then the tags, then closes the field.
 *
 * Pure helpers (tested in tests/ui.test.js): fold, words, active, matcher, tagCounts.
 */
(function () {
  var TL = window.TL = window.TL || {};

  // ---- pure ----------------------------------------------------------------------------------
  /** Lower case without accents ("Ärger" -> "arger"), for matching. */
  function fold(s) {
    s = String(s == null ? '' : s).toLowerCase();
    return s.normalize ? s.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : s;
  }
  function words(q) { return fold(q).split(/\s+/).filter(Boolean); }
  function active(f) { return !!f && (words(f.q).length > 0 || (f.tags || []).length > 0); }

  /**
   * Match function for filter f on doc, or null when the filter is not active.
   * Text: every word must occur somewhere (label, notes, source, tags, row name, group name).
   * Tags: the event has at least one of f.tags (case-insensitive).
   */
  function matcher(doc, f) {
    if (!active(f)) return null;
    var ws = words(f.q), tags = {}, nt = 0;
    (f.tags || []).forEach(function (t) { tags[fold(t)] = true; nt++; });
    var rows = {}, groups = {};
    (doc.groups || []).forEach(function (g) { groups[g.id] = g; });
    doc.rows.forEach(function (r) {
      var g = r.groupId && groups[r.groupId];
      rows[r.id] = fold(r.name) + '\n' + (g ? fold(g.name) : '');
    });
    var cache = {};
    return function (ev) {
      var hit = cache[ev.id];
      if (hit !== undefined && hit.ev === ev) return hit.v;
      var v = true;
      if (nt) v = (ev.tags || []).some(function (t) { return tags[fold(t)]; });
      if (v && ws.length) {
        var text = fold(ev.label) + '\n' + fold(ev.notes) + '\n' + fold(ev.source) + '\n' + fold((ev.tags || []).join('\n')) + '\n' + (rows[ev.rowId] || '');
        v = ws.every(function (w) { return text.indexOf(w) >= 0; });
      }
      cache[ev.id] = { ev: ev, v: v };
      return v;
    };
  }

  /** [{ tag, n }] for all tags of the document (sorted like TL.model.allTags). */
  function tagCounts(doc) {
    var n = {};
    doc.events.forEach(function (e) { (e.tags || []).forEach(function (t) { n[t.toLowerCase()] = (n[t.toLowerCase()] || 0) + 1; }); });
    return TL.model.allTags(doc).map(function (t) { return { tag: t, n: n[t.toLowerCase()] || 0 }; });
  }

  // ---- state ---------------------------------------------------------------------------------
  var app, I, esc;
  var cached = null;   // { doc, version, fn }
  var version = 0;

  function state() { return app.filter; }
  /** { match, hide } for layout/render/export, or null when no filter is active. */
  function current() {
    var doc = app.store.doc;
    if (cached && cached.doc === doc && cached.version === version) return cached.fn;
    var m = matcher(doc, state());
    cached = { doc: doc, version: version, fn: m ? { match: m, hide: !!state().hide } : null };
    return cached.fn;
  }
  /** Events that pass the filter (all when it is inactive). */
  function visibleEvents() {
    var f = current(), evs = app.store.doc.events;
    return f ? evs.filter(f.match) : evs.slice();
  }
  /** Enter in the search field: the match after `cur` (the selected event, or null for the first)
   *  in time order, or before it with dir -1, wrapping around. From an event that does not match,
   *  the nearest match in that direction. */
  function stepMatch(events, cur, dir) {
    var by = function (a, b) { return (a.start - b.start) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); };
    var m = events.slice().sort(by), n = m.length, k;
    if (!n) return null;
    if (!cur) return dir < 0 ? m[n - 1] : m[0];
    for (k = 0; k < n; k++) if (m[k].id === cur.id) return m[(k + (dir < 0 ? -1 : 1) + n) % n];
    if (dir < 0) { for (k = n - 1; k >= 0; k--) if (by(m[k], cur) < 0) return m[k]; return m[n - 1]; }
    for (k = 0; k < n; k++) if (by(m[k], cur) > 0) return m[k];
    return m[0];
  }
  var stepKey = null;   // the filter of the last Enter: a new query starts again at the first match

  function changed() {
    version++;
    cached = null;
    TL.minimap.docChanged();
    // hidden events leave the selection (Delete must not remove events nobody sees)
    var f = current();
    if (f && f.hide) {
      var drop = false;
      app.sel.forEach(function (id) {
        var it = TL.model.find(app.store.doc, id);
        if (it && it.kind === 'event' && !f.match(it.item)) { app.sel.delete(id); drop = true; }
      });
      if (drop) app.invalidate(true);
    }
    syncUI();
    refreshPop();
    app.invalidate();
  }
  function set(patch) {
    var f = state();
    Object.keys(patch).forEach(function (k) { f[k] = patch[k]; });
    changed();
  }
  function clear() { set({ q: '', tags: [] }); if (input) input.value = ''; }
  function toggleTag(tag) {
    var t = state().tags.slice(), i = t.map(function (x) { return x.toLowerCase(); }).indexOf(tag.toLowerCase());
    if (i >= 0) t.splice(i, 1); else t.push(tag);
    set({ tags: t });
  }

  // ---- search control ------------------------------------------------------------------------
  var wrap, btn, input, count, xBtn, fBtn, open = false;

  function tbtn(cls, icon, tip, key) {
    var b = TL.ui.el('button', 'tbtn ' + cls, I(icon));
    b.type = 'button';
    b.setAttribute('data-tip', tip);
    b.setAttribute('aria-label', tip);
    if (key) b.setAttribute('data-key', key);
    return b;
  }

  /** The toolbar control (built by TL.toolbar). */
  function build() {
    wrap = TL.ui.el('div', 'find');
    btn = tbtn('find-btn', 'search', 'Search and filter events', 'Ctrl+F');
    input = TL.ui.el('input', 'find-input');
    input.type = 'text';
    input.spellcheck = false;
    input.placeholder = 'Search';
    input.setAttribute('aria-label', 'Search events');
    input.setAttribute('data-tip', 'Search events');
    input.setAttribute('data-key', 'Enter: next match  ·  Shift+Enter: previous');
    count = TL.ui.el('span', 'find-count');
    xBtn = TL.ui.el('button', 'find-x', I('close', 14));
    xBtn.type = 'button';
    xBtn.setAttribute('data-tip', 'Clear filter');
    xBtn.setAttribute('data-key', 'Esc');
    xBtn.setAttribute('aria-label', 'Clear filter');
    fBtn = tbtn('find-tags', 'filter', 'Filter by tag, dim or hide others');
    fBtn.setAttribute('aria-haspopup', 'dialog');
    [btn, input, count, xBtn, fBtn].forEach(function (e) { wrap.appendChild(e); });

    btn.addEventListener('click', function () {
      if (!open) { show(true); return; }
      if (active(state())) input.focus(); else hide();
    });
    input.addEventListener('input', function () { set({ q: input.value }); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        escape();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        // Enter: go to the next match (table: select it; timeline: select and show it)
        var f = state(), key = f.q + '\u0000' + f.tags.join('\u0001') + '\u0000' + f.hide, sel = app.selected();
        var cur = key === stepKey && sel.length === 1 && sel[0].kind === 'event' ? sel[0].item : null;
        stepKey = key;
        var next = stepMatch(visibleEvents(), cur, e.shiftKey ? -1 : 1);
        if (next) app.reveal(next.id);
      }
    });
    input.addEventListener('blur', function () {
      // an empty, inactive field folds back into the magnifier
      setTimeout(function () { if (open && !active(state()) && document.activeElement !== input && !pop) hide(); }, 120);
    });
    xBtn.addEventListener('click', function () { clear(); input.focus(); });
    fBtn.addEventListener('click', function () { if (pop) closePop(); else openPop(); });
    syncUI();
    return wrap;
  }
  function escape() {
    var f = state();
    if (f.q) { input.value = ''; set({ q: '' }); return; }
    if (f.tags.length) { set({ tags: [] }); return; }
    hide();
    input.blur();
  }
  function show(focus) {
    open = true;
    syncUI();
    if (focus) { input.focus(); input.select(); }
  }
  function hide() {
    open = false;
    closePop();
    syncUI();
  }
  /** Ctrl+F: open the field and put the cursor in it. */
  function focus() { show(true); }

  function syncUI() {
    if (!wrap) return;
    var f = state(), on = active(f);
    if (on) open = true;
    wrap.classList.toggle('open', open);
    wrap.classList.toggle('active', on);
    btn.classList.toggle('on', on && !open);
    if (document.activeElement !== input && input.value !== f.q) input.value = f.q;
    var total = app.store.doc.events.length;
    if (on) {
      var m = current(), k = 0;
      app.store.doc.events.forEach(function (e) { if (m.match(e)) k++; });
      count.textContent = k + '/' + total;
      count.setAttribute('data-tip', k + ' of ' + total + ' events match' + (f.hide ? ', the others are hidden' : ', the others are dimmed'));
      count.hidden = false;
    } else { count.hidden = true; count.textContent = ''; }
    xBtn.hidden = !on;
    fBtn.classList.toggle('on', f.tags.length > 0 || !!f.hide || !!pop);
    fBtn.setAttribute('data-tip', f.tags.length ? 'Tags: ' + f.tags.join(', ') : 'Filter by tag, dim or hide others');
    fBtn.setAttribute('aria-expanded', pop ? 'true' : 'false');
    // the field, the count and the clear button change the toolbar's width
    var shape = open + '|' + on;
    if (shape !== wasShape) { wasShape = shape; if (TL.toolbar.fit) TL.toolbar.fit(); }
  }
  var wasShape = '';

  // ---- filter popover: tags (any of) + dim/hide ----------------------------------------------
  var pop = null;
  function openPop() {
    TL.ui.closeMenu();
    if (TL.settings) TL.settings.close();
    TL.views.close();
    pop = TL.ui.el('div', 'filter-pop');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Filter');
    document.body.appendChild(pop);
    refreshPop();
    setTimeout(function () {
      if (!pop) return;
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', onPopKey, true);
      // a tag or the Dim/Hide choice, never Clear (Enter right away would drop the filter)
      var first = pop.querySelector('.chip') || pop.querySelector('.seg button.on');
      if (first) first.focus();
    });
    syncUI();
  }
  function closePop() {
    if (!pop) return;
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', onPopKey, true);
    var had = pop.contains(document.activeElement);
    pop.remove();
    pop = null;
    if (had && fBtn) fBtn.focus();
    syncUI();
  }
  function outside(e) {
    if (pop.contains(e.target) || fBtn.contains(e.target)) return;
    closePop();
  }
  function onPopKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(); } }

  function refreshPop() {
    if (!pop) return;
    var f = state(), on = {}, focusTag = document.activeElement && pop.contains(document.activeElement) ? document.activeElement.getAttribute('data-tag') : null;
    f.tags.forEach(function (t) { on[t.toLowerCase()] = true; });
    var tags = tagCounts(app.store.doc);
    // chosen tags that no event carries any more stay visible, so they can be switched off
    f.tags.forEach(function (t) {
      if (!tags.some(function (x) { return x.tag.toLowerCase() === t.toLowerCase(); })) tags.push({ tag: t, n: 0 });
    });
    var h = '<div class="sp-head"><span class="sp-title">Tags</span><span class="grow"></span>' +
      '<button type="button" class="tbtn" data-act="clear" data-tip="Clear filter" aria-label="Clear filter"' + (active(f) ? '' : ' disabled') + '>' + I('reset', 16) + '</button></div>';
    if (tags.length) {
      h += '<div class="fp-tags" role="group" aria-label="Show events with any of these tags">' + tags.map(function (t) {
        var sel = !!on[t.tag.toLowerCase()];
        return '<button type="button" class="chip' + (sel ? ' on' : '') + '" data-tag="' + esc(t.tag) + '" aria-pressed="' + sel + '" data-tip="' +
          (sel ? 'Stop filtering by this tag' : 'Show events tagged “' + esc(t.tag) + '”' + (f.tags.length ? ' too' : '')) + '">' +
          esc(t.tag) + '<span class="chip-n">' + t.n + '</span></button>';
      }).join('') + '</div>';
    } else h += '<div class="fp-empty">No tags yet</div>';
    h += '<div class="sp-row"><span class="sp-label" data-tip="What happens to events that do not match">Others</span>' +
      '<div class="seg" role="radiogroup" aria-label="Events that do not match">' +
      '<button type="button" role="radio" data-mode="dim" class="' + (f.hide ? '' : 'on') + '" aria-checked="' + !f.hide + '" data-tip="Dim events that do not match (default)">Dim</button>' +
      '<button type="button" role="radio" data-mode="hide" class="' + (f.hide ? 'on' : '') + '" aria-checked="' + !!f.hide + '" data-tip="Hide events that do not match">Hide</button>' +
      '</div></div>';
    pop.innerHTML = h;
    pop.onclick = function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-tag')) toggleTag(b.getAttribute('data-tag'));
      else if (b.getAttribute('data-mode')) set({ hide: b.getAttribute('data-mode') === 'hide' });
      else if (b.getAttribute('data-act') === 'clear') clear();
    };
    if (focusTag != null) {
      var again = pop.querySelector('[data-tag="' + focusTag.replace(/["\\]/g, '\\$&') + '"]');
      if (again) again.focus();
    }
    place();
  }
  function place() {
    if (!pop || !fBtn) return;
    var r = fBtn.getBoundingClientRect();
    pop.style.top = (r.bottom + 6) + 'px';
    pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, r.right - pop.offsetWidth)) + 'px';
  }

  function init(a) {
    app = a; I = TL.icons.get; esc = TL.render.esc;
    app.filter = app.filter || { q: '', tags: [], hide: false };
    app.store.on('change', function () { cached = null; syncUI(); refreshPop(); });
    window.addEventListener('resize', place);
  }
  /** Another document was opened: tags of the old one make no sense there. */
  function reset() { app.filter.q = ''; app.filter.tags = []; if (input) input.value = ''; open = false; closePop(); changed(); }

  TL.filter = {
    fold: fold, words: words, active: active, matcher: matcher, tagCounts: tagCounts, stepMatch: stepMatch,
    init: init, build: build, current: current, visibleEvents: visibleEvents, set: set, clear: clear,
    toggleTag: toggleTag, focus: focus, reset: reset, sync: syncUI, isActive: function () { return active(app.filter); },
    isOpen: function () { return !!pop; }, close: closePop
  };
})();
