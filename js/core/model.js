/* TL.model — the timeline document: creation, mutation helpers, (de)serialisation.
 * Times are ms in memory and "YYYY-MM-DD HH:MM" strings on disk (readable, diff-friendly). */
(function () {
  "use strict";
  var G = typeof window !== "undefined" ? window : globalThis;
  var TL = G.TL = G.TL || {};
  var time = TL.time;

  var FORMAT_ID = "timeline-app";
  var VERSION = 1;

  // Okabe–Ito-inspired, colour-blind-friendly, readable with white or dark text.
  var PALETTE = ["#4477aa", "#ee6677", "#228833", "#ccbb44", "#66ccee",
    "#aa3377", "#ee8866", "#44aa99", "#999933", "#bbbbbb"];

  var counter = 0;
  function newId(prefix) {
    counter = (counter + 1) % 1679616;
    return (prefix || "x") + "_" + Date.now().toString(36) + counter.toString(36) +
      Math.floor(Math.random() * 1296).toString(36);
  }

  var SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
  var HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
  function color(c, fallback) {
    if (typeof c !== "string") return fallback === undefined ? null : fallback;
    c = c.trim();
    if (!HEX.test(c)) return fallback === undefined ? null : fallback;
    if (c.length === 4) c = "#" + c[1] + c[1] + c[2] + c[2] + c[3] + c[3];
    return c.toLowerCase();
  }

  function str(v, fallback) { return v == null ? (fallback || "") : String(v); }

  function createDocument() {
    var doc = { version: VERSION, title: "Untitled timeline", rows: [], groups: [], events: [], phases: [], spans: [], links: [], views: [], view: null, settings: defaultSettings() };
    addRow(doc, { name: "Row 1" });
    return doc;
  }

  // ---- display settings (stored in the file so exports/presentations look the same everywhere)
  var SETTINGS = {
    textSize: ["s", "m", "l", "xl"],          // label/header text size
    density: ["compact", "normal", "roomy"],  // row/lane spacing
    presentText: [0.8, 1, 1.25, 1.5],         // multiplier on the automatic presentation scale
    labelTimes: ["off", "start", "range"]     // show times in event labels
  };
  var SETTING_DEFAULTS = { textSize: "m", density: "normal", presentText: 1, labelTimes: "off" };

  function defaultSettings() { return Object.assign({}, SETTING_DEFAULTS); }

  /** Validated copy of settings: unknown keys dropped, invalid values -> default. */
  function normalizeSettings(raw) {
    var out = defaultSettings();
    if (raw && typeof raw === "object") {
      Object.keys(SETTINGS).forEach(function (k) {
        var v = raw[k];
        if (k === "presentText") v = +v;
        if (SETTINGS[k].indexOf(v) >= 0) out[k] = v;
      });
    }
    return out;
  }

  /** Apply a settings patch (validated). Returns the settings object. */
  function setSettings(doc, patch) {
    doc.settings = normalizeSettings(Object.assign({}, doc.settings || {}, patch || {}));
    return doc.settings;
  }

  function nextColor(list) {
    return PALETTE[list.length % PALETTE.length];
  }

  function addRow(doc, props) {
    props = props || {};
    var row = {
      id: props.id || newId("r"),
      name: str(props.name, "Row " + (doc.rows.length + 1)),
      color: color(props.color) || nextColor(doc.rows),
      groupId: props.groupId == null ? null : String(props.groupId)
    };
    doc.rows.push(row);
    return row;
  }

  function normalizeRange(o) {
    o.start = time.clamp(o.start);
    if (o.end != null) o.end = time.clamp(o.end);
    if (o.end != null && o.end < o.start) { var t = o.start; o.start = o.end; o.end = t; }
  }

  /** The part of `delta` that keeps every time in [lo, hi] inside the representable range. */
  function clampShift(lo, hi, delta) {
    return Math.max(time.MIN_T - lo, Math.min(time.MAX_T - hi, delta));
  }

  /** Tags: array or "a, b; c" string -> trimmed, de-duplicated (case-insensitive) array. */
  function normalizeTags(v) {
    var list = Array.isArray(v) ? v : (v == null ? [] : String(v).split(/[,;|]/));
    var seen = Object.create(null), out = [];
    list.forEach(function (t) {
      t = String(t == null ? "" : t).replace(/\s+/g, " ").trim().slice(0, 40);
      if (!t || seen[t.toLowerCase()]) return;
      seen[t.toLowerCase()] = true;
      out.push(t);
    });
    return out;
  }

  var SOURCE_MAX = 2000;
  /** Source (URL or short citation): one line of text; anything but a string is dropped. */
  function normalizeSource(v) {
    if (typeof v !== "string") return "";
    return v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim().slice(0, SOURCE_MAX)
      .replace(/[\ud800-\udbff]$/, "").trim();   // no half of a surrogate pair at the cut
  }
  /** The source as a link target if it is an http(s) URL, else null. */
  function sourceUrl(v) {
    v = normalizeSource(v);
    if (!/^https?:\/\/\S+$/i.test(v)) return null;
    try { var u = new URL(v); } catch (e) { return null; }
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  }

  /** Range order plus uncertainty bounds: startMin must lie before start, endMax after the end
   *  (after start for milestones); otherwise the bound is dropped. */
  function normalizeEvent(ev) {
    if (ev.end != null && ev.end !== ev.end) ev.end = null;    // NaN: no usable end
    normalizeRange(ev);
    if (ev.startMin != null) ev.startMin = time.clamp(ev.startMin);
    if (ev.endMax != null) ev.endMax = time.clamp(ev.endMax);
    if (ev.startMin != null && !(isFinite(ev.startMin) && ev.startMin < ev.start)) ev.startMin = null;
    var last = ev.end == null ? ev.start : ev.end;
    if (ev.endMax != null && !(isFinite(ev.endMax) && ev.endMax > last)) ev.endMax = null;
    ev.tags = normalizeTags(ev.tags);
    ev.source = normalizeSource(ev.source);
  }

  /** Shift an event in time including its uncertainty bounds. */
  function moveEvent(ev, delta) {
    ev.start += delta;
    if (ev.end != null) ev.end += delta;
    if (ev.startMin != null) ev.startMin += delta;
    if (ev.endMax != null) ev.endMax += delta;
  }

  /** All tags used in the document, sorted case-insensitively. */
  function allTags(doc) {
    var seen = Object.create(null), out = [];
    doc.events.forEach(function (e) {
      (e.tags || []).forEach(function (t) { if (!seen[t.toLowerCase()]) { seen[t.toLowerCase()] = true; out.push(t); } });
    });
    return out.sort(function (a, b) { return a.toLowerCase().localeCompare(b.toLowerCase()); });
  }

  // ---- row groups (collapsible). Rows of a group are kept contiguous in doc.rows. ---------

  /** New group containing rowIds (a group without rows is dropped by normalizeOrder). */
  function addGroup(doc, props, rowIds) {
    props = props || {};
    var g = {
      id: props.id || newId("g"),
      name: str(props.name, "Group " + (doc.groups.length + 1)),
      color: color(props.color) || "#5b6b7c",
      collapsed: !!props.collapsed
    };
    doc.groups.push(g);
    (rowIds || []).forEach(function (rid) {
      var r = doc.rows.find(function (x) { return x.id === rid; });
      if (r) r.groupId = g.id;
    });
    normalizeOrder(doc, g.id);
    return g;
  }

  /** Put a row into a group (or null = no group). */
  function setRowGroup(doc, rowId, groupId) {
    var r = doc.rows.find(function (x) { return x.id === rowId; });
    if (!r) return;
    r.groupId = groupId || null;
    normalizeOrder(doc, groupId);
  }

  /** Dissolve a group; its rows stay (ungrouped) where they are. */
  function ungroup(doc, groupId) {
    doc.rows.forEach(function (r) { if (r.groupId === groupId) r.groupId = null; });
    doc.groups = doc.groups.filter(function (g) { return g.id !== groupId; });
  }

  /** Make every group's rows contiguous (at the position of the group's first row), drop
   *  references to missing groups, and drop groups without rows. */
  function normalizeOrder(doc) {
    var gids = {};
    doc.groups.forEach(function (g) { gids[g.id] = g; });
    doc.rows.forEach(function (r) { if (r.groupId != null && !gids[r.groupId]) r.groupId = null; });
    var out = [], emitted = {};
    doc.rows.forEach(function (r) {
      if (!r.groupId) { out.push(r); return; }
      if (emitted[r.groupId]) return;
      emitted[r.groupId] = true;
      doc.rows.forEach(function (x) { if (x.groupId === r.groupId) out.push(x); });
    });
    doc.rows = out;
    doc.groups = doc.groups.filter(function (g) { return emitted[g.id]; });
  }

  /** Display blocks in order: [{ group, rows }]; group is null for an ungrouped row (one row per block). */
  function blocks(doc) {
    var gmap = {}, out = [], cur = null;
    doc.groups.forEach(function (g) { gmap[g.id] = g; });
    doc.rows.forEach(function (r) {
      var g = r.groupId ? gmap[r.groupId] : null;
      if (g && cur && cur.group === g) { cur.rows.push(r); return; }
      cur = { group: g || null, rows: [r] };
      out.push(cur);
    });
    return out;
  }

  function moveGroup(doc, groupId, delta) {
    var bl = blocks(doc);
    var i = bl.findIndex(function (b) { return b.group && b.group.id === groupId; });
    if (i < 0) return;
    moveIn(bl, bl[i], delta, true);
    doc.rows = [].concat.apply([], bl.map(function (b) { return b.rows; }));
  }

  function addEvent(doc, props) {
    if (!props || props.rowId == null || props.start == null) throw new Error("addEvent needs rowId and start");
    var ev = {
      id: props.id || newId("e"),
      rowId: props.rowId,
      label: str(props.label, "New event"),
      start: props.start,
      end: props.end == null ? null : props.end,
      color: color(props.color),
      notes: str(props.notes),
      source: normalizeSource(props.source),
      tags: normalizeTags(props.tags),
      startMin: props.startMin == null || props.startMin === "" ? null : +props.startMin,
      endMax: props.endMax == null || props.endMax === "" ? null : +props.endMax
    };
    normalizeEvent(ev);
    doc.events.push(ev);
    return ev;
  }

  function addPhase(doc, props) {
    props = props || {};
    var ph = {
      id: props.id || newId("p"),
      label: str(props.label, "Phase"),
      time: time.clamp(props.time),
      color: color(props.color) || "#555555",
      dash: props.dash == null ? true : !!props.dash
    };
    doc.phases.push(ph);
    return ph;
  }

  function addSpan(doc, props) {
    props = props || {};
    var sp = {
      id: props.id || newId("s"),
      label: str(props.label, "Span"),
      start: props.start,
      end: props.end,
      color: color(props.color) || "#ccbb44",
      opacity: opacity(props.opacity)
    };
    normalizeRange(sp);
    doc.spans.push(sp);
    return sp;
  }

  /** Span opacity 0..1; missing or not a number (e.g. from a hand-edited file) = the default 0.18. */
  function opacity(v) {
    var o = +v;
    return v == null || !isFinite(o) ? 0.18 : Math.max(0, Math.min(1, o));
  }

  function addLink(doc, from, to, props) {
    props = props || {};
    if (!from || !to || from === to) return null;
    var evs = Object.create(null);
    doc.events.forEach(function (e) { evs[e.id] = true; });
    if (!evs[from] || !evs[to]) return null;
    if (doc.links.some(function (l) { return l.from === from && l.to === to; })) return null;
    var ln = { id: props.id || newId("l"), from: from, to: to, label: str(props.label), color: color(props.color) || "#555555" };
    doc.links.push(ln);
    return ln;
  }

  var LISTS = { row: "rows", group: "groups", event: "events", phase: "phases", span: "spans", link: "links", view: "views" };

  function find(doc, id) {
    for (var kind in LISTS) {
      var list = doc[LISTS[kind]];
      for (var i = 0; i < list.length; i++) if (list[i].id === id) return { kind: kind, item: list[i] };
    }
    return null;
  }

  /** Map id -> { kind, item } over the whole document (the item find() would return). Build it once
   *  per pass for many lookups; it is not kept up to date when the document changes. */
  function index(doc) {
    var m = new Map();
    for (var kind in LISTS) {
      var list = doc[LISTS[kind]];
      for (var i = 0; i < list.length; i++) if (!m.has(list[i].id)) m.set(list[i].id, { kind: kind, item: list[i] });
    }
    return m;
  }

  function update(doc, id, patch) {
    var f = find(doc, id);
    if (!f) return null;
    var it = f.item, oldColor = it.color;
    Object.keys(patch).forEach(function (k) { if (k !== "id") it[k] = patch[k]; });
    // events may have color null (= inherit row colour); everything else keeps its old colour on bad input
    if ("color" in patch) it.color = color(patch.color, f.kind === "event" ? null : oldColor);
    if (f.kind === "event") normalizeEvent(it);
    if (f.kind === "span") normalizeRange(it);
    if (f.kind === "row" && "groupId" in patch) normalizeOrder(doc);
    if (f.kind === "group") it.collapsed = !!it.collapsed;
    if (f.kind === "span" && it.end == null) it.end = it.start;
    if (f.kind === "phase") it.time = time.clamp(it.time);
    if (f.kind === "span") it.opacity = Math.max(0, Math.min(1, +it.opacity || 0));
    if (f.kind === "view") {
      normalizeRange(it);
      if (!(it.end > it.start)) it.end = it.start + 60000;
      it.scroll = Math.max(0, Math.round(+it.scroll || 0));
    }
    return it;
  }

  function remove(doc, ids) {
    var del = {};
    (Array.isArray(ids) ? ids : [ids]).forEach(function (id) { del[id] = true; });
    doc.rows.forEach(function (r) {
      if (del[r.id]) doc.events.forEach(function (e) { if (e.rowId === r.id) del[e.id] = true; });
    });
    doc.links.forEach(function (l) { if (del[l.from] || del[l.to]) del[l.id] = true; });
    Object.keys(LISTS).forEach(function (k) {
      doc[LISTS[k]] = doc[LISTS[k]].filter(function (it) { return !del[it.id]; });
    });
    normalizeOrder(doc);   // removing a group ungroups its rows; empty groups disappear
  }

  /** Saved view ("jump point" / presentation slide): a time range plus vertical scroll offset. */
  function addView(doc, props) {
    props = props || {};
    if (!(props.end > props.start)) throw new Error("addView needs start < end");
    var v = {
      id: props.id || newId("v"),
      name: str(props.name, "View " + (doc.views.length + 1)),
      start: props.start,
      end: props.end,
      scroll: Math.max(0, Math.round(+props.scroll || 0))
    };
    if (props.index != null && props.index >= 0 && props.index < doc.views.length) doc.views.splice(props.index, 0, v);
    else doc.views.push(v);
    return v;
  }

  function moveView(doc, viewId, delta) { moveIn(doc.views, viewId, delta); }

  function moveIn(list, id, delta, byRef) {
    var i = list.findIndex(function (r) { return byRef ? r === id : r.id === id; });
    if (i < 0) return;
    var j = Math.max(0, Math.min(list.length - 1, i + delta));
    if (i === j) return;
    list.splice(j, 0, list.splice(i, 1)[0]);
  }

  /** Reorder a row: within its group if it has one, otherwise among the display blocks. */
  function moveRow(doc, rowId, delta) {
    var r = doc.rows.find(function (x) { return x.id === rowId; });
    if (!r) return;
    if (r.groupId) {
      var members = doc.rows.filter(function (x) { return x.groupId === r.groupId; });
      moveIn(members, rowId, delta);
      var k = 0;
      doc.rows = doc.rows.map(function (x) { return x.groupId === r.groupId ? members[k++] : x; });
      return;
    }
    var bl = blocks(doc);
    var i = bl.findIndex(function (b) { return !b.group && b.rows[0] === r; });
    moveIn(bl, bl[i], delta, true);
    doc.rows = [].concat.apply([], bl.map(function (b) { return b.rows; }));
  }


  function duplicate(doc, ids) {
    var out = [], map = {};
    (Array.isArray(ids) ? ids : [ids]).forEach(function (id) {
      var f = find(doc, id);
      if (!f) return;
      var copy = JSON.parse(JSON.stringify(f.item));
      delete copy.id;
      var n = null;
      if (f.kind === "event") n = addEvent(doc, copy);
      else if (f.kind === "phase") n = addPhase(doc, copy);
      else if (f.kind === "span") n = addSpan(doc, copy);
      if (n) { out.push(n.id); map[id] = n.id; }
    });
    // links between duplicated events are duplicated too
    doc.links.slice().forEach(function (l) {
      if (map[l.from] && map[l.to]) addLink(doc, map[l.from], map[l.to], { label: l.label, color: l.color });
    });
    return out;
  }

  function extent(doc) {
    var lo = Infinity, hi = -Infinity;
    function take(t) { if (t != null && isFinite(t)) { if (t < lo) lo = t; if (t > hi) hi = t; } }
    doc.events.forEach(function (e) { take(e.start); take(e.end); take(e.startMin); take(e.endMax); });
    doc.phases.forEach(function (p) { take(p.time); });
    doc.spans.forEach(function (s) { take(s.start); take(s.end); });
    return lo === Infinity ? null : { start: lo, end: hi };
  }

  // ---- serialisation --------------------------------------------------------------------

  function t2s(t) { return t == null || !isFinite(t) ? null : time.format(t, "full"); }
  function s2t(v) { return v == null || v === "" ? null : time.parse(v); }

  /** File JSON (indented); compact = no whitespace (autosave). */
  function toJSON(doc, compact) {
    var out = {
      format: FORMAT_ID, version: VERSION, title: doc.title,
      rows: doc.rows.map(function (r) { return { id: r.id, name: r.name, color: r.color, groupId: r.groupId || null }; }),
      groups: (doc.groups || []).map(function (g) { return { id: g.id, name: g.name, color: g.color, collapsed: !!g.collapsed }; }),
      events: doc.events.map(function (e) {
        return { id: e.id, rowId: e.rowId, label: e.label, start: t2s(e.start), end: t2s(e.end),
          startMin: t2s(e.startMin), endMax: t2s(e.endMax), tags: (e.tags || []).slice(),
          color: e.color, notes: e.notes, source: e.source || "" };
      }),
      phases: doc.phases.map(function (p) { return { id: p.id, label: p.label, time: t2s(p.time), color: p.color, dash: p.dash }; }),
      spans: doc.spans.map(function (s) {
        return { id: s.id, label: s.label, start: t2s(s.start), end: t2s(s.end), color: s.color, opacity: s.opacity };
      }),
      links: doc.links.map(function (l) { return { id: l.id, from: l.from, to: l.to, label: l.label, color: l.color }; }),
      settings: normalizeSettings(doc.settings),
      views: (doc.views || []).map(function (v) { return { id: v.id, name: v.name, start: t2s(v.start), end: t2s(v.end), scroll: v.scroll }; }),
      view: doc.view && isFinite(doc.view.start) && isFinite(doc.view.end) ? { start: t2s(doc.view.start), end: t2s(doc.view.end) } : null
    };
    return compact ? JSON.stringify(out) : JSON.stringify(out, null, 2);
  }

  function fromJSON(text) {
    var raw;
    try { raw = typeof text === "string" ? JSON.parse(text) : text; }
    catch (e) { throw new Error("This file is not valid JSON."); }
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.rows) || !Array.isArray(raw.events)) {
      throw new Error("This file is not a timeline (rows/events missing).");
    }
    if (raw.version && raw.version > VERSION) {
      throw new Error("This timeline was saved by a newer version of the app.");
    }
    var doc = { version: VERSION, title: str(raw.title, "Untitled timeline"), rows: [], groups: [], events: [], phases: [], spans: [], links: [], views: [], view: null, settings: defaultSettings() };
    // IDs end up in HTML attributes and CSS selectors: only plain tokens are kept, anything else gets a
    // fresh id and the references to it (row.groupId, event.rowId, link.from/to) are remapped.
    var seen = Object.create(null), remap = { g: Object.create(null), r: Object.create(null), e: Object.create(null) };
    function id(v, prefix) {
      var raw = v == null ? "" : String(v);
      v = raw;
      if (!SAFE_ID.test(v) || v in Object.prototype || seen[v]) v = newId(prefix);
      seen[v] = true;
      if (remap[prefix] && raw && !(raw in remap[prefix])) remap[prefix][raw] = v;
      return v;
    }
    function arr(v) { return Array.isArray(v) ? v : []; }   // optional lists of the wrong type are ignored
    function ref(kind, v) { v = v == null ? "" : String(v); return v in remap[kind] ? remap[kind][v] : null; }
    arr(raw.groups).forEach(function (g) {
      if (g) doc.groups.push({ id: id(g.id, "g"), name: str(g.name, "Group"), color: color(g.color) || "#5b6b7c", collapsed: !!g.collapsed });
    });
    raw.rows.forEach(function (r) { if (r) addRow(doc, { id: id(r.id, "r"), name: r.name, color: r.color, groupId: ref("g", r.groupId) }); });
    normalizeOrder(doc);
    if (!doc.rows.length) addRow(doc, { name: "Row 1" });
    var rowIds = Object.create(null);
    doc.rows.forEach(function (r) { rowIds[r.id] = true; });
    raw.events.forEach(function (e) {
      if (!e) return;
      var start = s2t(e.start);
      if (start == null) return;                                 // unusable event
      var rowId = ref("r", e.rowId);
      if (!rowId || !rowIds[rowId]) rowId = doc.rows[0].id;      // repair dangling row refs
      addEvent(doc, { id: id(e.id, "e"), rowId: rowId, label: e.label, start: start, end: s2t(e.end), color: e.color, notes: e.notes,
        source: e.source, tags: e.tags, startMin: s2t(e.startMin), endMax: s2t(e.endMax) });
    });
    arr(raw.phases).forEach(function (p) {
      var t = p && s2t(p.time);
      if (t != null) addPhase(doc, { id: id(p.id, "p"), label: p.label, time: t, color: p.color, dash: p.dash });
    });
    arr(raw.spans).forEach(function (s) {
      var a = s && s2t(s.start), b = s && s2t(s.end);
      if (a != null) addSpan(doc, { id: id(s.id, "s"), label: s.label, start: a, end: b == null ? a : b, color: s.color, opacity: s.opacity });
    });
    arr(raw.links).forEach(function (l) {
      if (l) addLink(doc, ref("e", l.from), ref("e", l.to), { id: id(l.id, "l"), label: l.label, color: l.color });
    });
    doc.settings = normalizeSettings(raw.settings);
    arr(raw.views).forEach(function (v) {
      var a = v && s2t(v.start), b = v && s2t(v.end);
      if (a != null && b != null && b > a) addView(doc, { id: id(v.id, "v"), name: v.name, start: a, end: b, scroll: v.scroll });
    });
    if (raw.view) {
      var vs = s2t(raw.view.start), ve = s2t(raw.view.end);
      if (vs != null && ve != null && ve > vs) doc.view = { start: vs, end: ve };
    }
    return doc;
  }

  TL.model = {
    PALETTE: PALETTE, FALLBACK_COLOR: '#888888', newId: newId, normalizeColor: color,
    createDocument: createDocument, addRow: addRow, addEvent: addEvent, addPhase: addPhase,
    addSpan: addSpan, addLink: addLink, find: find, index: index, update: update, remove: remove,
    SETTINGS: SETTINGS, SETTING_DEFAULTS: SETTING_DEFAULTS, defaultSettings: defaultSettings,
    normalizeSettings: normalizeSettings, setSettings: setSettings,
    normalizeTags: normalizeTags, normalizeSource: normalizeSource, sourceUrl: sourceUrl, SOURCE_MAX: SOURCE_MAX, moveEvent: moveEvent, clampShift: clampShift, allTags: allTags,
    addGroup: addGroup, setRowGroup: setRowGroup, ungroup: ungroup, normalizeOrder: normalizeOrder,
    blocks: blocks, moveGroup: moveGroup,
    moveRow: moveRow, addView: addView, moveView: moveView, duplicate: duplicate, extent: extent, toJSON: toJSON, fromJSON: fromJSON
  };
})();
