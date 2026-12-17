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
    var doc = { version: VERSION, title: "Untitled timeline", rows: [], events: [], phases: [], spans: [], links: [], views: [], view: null, settings: defaultSettings() };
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
      color: color(props.color) || nextColor(doc.rows)
    };
    doc.rows.push(row);
    return row;
  }

  function normalizeRange(o) {
    if (o.end != null && o.end < o.start) { var t = o.start; o.start = o.end; o.end = t; }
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
      notes: str(props.notes)
    };
    normalizeRange(ev);
    doc.events.push(ev);
    return ev;
  }

  function addPhase(doc, props) {
    props = props || {};
    var ph = {
      id: props.id || newId("p"),
      label: str(props.label, "Phase"),
      time: props.time,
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
      opacity: props.opacity == null ? 0.18 : Math.max(0, Math.min(1, +props.opacity))
    };
    normalizeRange(sp);
    doc.spans.push(sp);
    return sp;
  }

  function addLink(doc, from, to, props) {
    props = props || {};
    if (!from || !to || from === to) return null;
    var evs = {};
    doc.events.forEach(function (e) { evs[e.id] = true; });
    if (!evs[from] || !evs[to]) return null;
    if (doc.links.some(function (l) { return l.from === from && l.to === to; })) return null;
    var ln = { id: props.id || newId("l"), from: from, to: to, label: str(props.label), color: color(props.color) || "#555555" };
    doc.links.push(ln);
    return ln;
  }

  var LISTS = { row: "rows", event: "events", phase: "phases", span: "spans", link: "links", view: "views" };

  function find(doc, id) {
    for (var kind in LISTS) {
      var list = doc[LISTS[kind]];
      for (var i = 0; i < list.length; i++) if (list[i].id === id) return { kind: kind, item: list[i] };
    }
    return null;
  }

  function update(doc, id, patch) {
    var f = find(doc, id);
    if (!f) return null;
    var it = f.item, oldColor = it.color;
    Object.keys(patch).forEach(function (k) { if (k !== "id") it[k] = patch[k]; });
    // events may have color null (= inherit row colour); everything else keeps its old colour on bad input
    if ("color" in patch) it.color = color(patch.color, f.kind === "event" ? null : oldColor);
    if (f.kind === "event" || f.kind === "span") normalizeRange(it);
    if (f.kind === "span" && it.end == null) it.end = it.start;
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

  function moveIn(list, id, delta) {
    var i = list.findIndex(function (r) { return r.id === id; });
    if (i < 0) return;
    var j = Math.max(0, Math.min(list.length - 1, i + delta));
    if (i === j) return;
    list.splice(j, 0, list.splice(i, 1)[0]);
  }

  function moveRow(doc, rowId, delta) {
    var i = doc.rows.findIndex(function (r) { return r.id === rowId; });
    if (i < 0) return;
    var j = Math.max(0, Math.min(doc.rows.length - 1, i + delta));
    if (i === j) return;
    var r = doc.rows.splice(i, 1)[0];
    doc.rows.splice(j, 0, r);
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
    doc.events.forEach(function (e) { take(e.start); take(e.end); });
    doc.phases.forEach(function (p) { take(p.time); });
    doc.spans.forEach(function (s) { take(s.start); take(s.end); });
    return lo === Infinity ? null : { start: lo, end: hi };
  }

  // ---- serialisation --------------------------------------------------------------------

  function t2s(t) { return t == null ? null : time.format(t, "full"); }
  function s2t(v) { return v == null || v === "" ? null : time.parse(v); }

  function toJSON(doc) {
    var out = {
      format: FORMAT_ID, version: VERSION, title: doc.title,
      rows: doc.rows.map(function (r) { return { id: r.id, name: r.name, color: r.color }; }),
      events: doc.events.map(function (e) {
        return { id: e.id, rowId: e.rowId, label: e.label, start: t2s(e.start), end: t2s(e.end), color: e.color, notes: e.notes };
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
    return JSON.stringify(out, null, 2);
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
    var doc = { version: VERSION, title: str(raw.title, "Untitled timeline"), rows: [], events: [], phases: [], spans: [], links: [], views: [], view: null, settings: defaultSettings() };
    var seen = {};
    function id(v, prefix) {
      v = v == null ? "" : String(v);
      if (!v || seen[v]) v = newId(prefix);
      seen[v] = true;
      return v;
    }
    raw.rows.forEach(function (r) { if (r) addRow(doc, { id: id(r.id, "r"), name: r.name, color: r.color }); });
    if (!doc.rows.length) addRow(doc, { name: "Row 1" });
    var rowIds = {};
    doc.rows.forEach(function (r) { rowIds[r.id] = true; });
    raw.events.forEach(function (e) {
      if (!e) return;
      var start = s2t(e.start);
      if (start == null) return;                                 // unusable event
      var rowId = rowIds[e.rowId] ? e.rowId : doc.rows[0].id;     // repair dangling row refs
      addEvent(doc, { id: id(e.id, "e"), rowId: rowId, label: e.label, start: start, end: s2t(e.end), color: e.color, notes: e.notes });
    });
    (raw.phases || []).forEach(function (p) {
      var t = p && s2t(p.time);
      if (t != null) addPhase(doc, { id: id(p.id, "p"), label: p.label, time: t, color: p.color, dash: p.dash });
    });
    (raw.spans || []).forEach(function (s) {
      var a = s && s2t(s.start), b = s && s2t(s.end);
      if (a != null) addSpan(doc, { id: id(s.id, "s"), label: s.label, start: a, end: b == null ? a : b, color: s.color, opacity: s.opacity });
    });
    (raw.links || []).forEach(function (l) {
      if (l) addLink(doc, l.from, l.to, { id: id(l.id, "l"), label: l.label, color: l.color });
    });
    doc.settings = normalizeSettings(raw.settings);
    (raw.views || []).forEach(function (v) {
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
    PALETTE: PALETTE, newId: newId, normalizeColor: color,
    createDocument: createDocument, addRow: addRow, addEvent: addEvent, addPhase: addPhase,
    addSpan: addSpan, addLink: addLink, find: find, update: update, remove: remove,
    SETTINGS: SETTINGS, SETTING_DEFAULTS: SETTING_DEFAULTS, defaultSettings: defaultSettings,
    normalizeSettings: normalizeSettings, setSettings: setSettings,
    moveRow: moveRow, addView: addView, moveView: moveView, duplicate: duplicate, extent: extent, toJSON: toJSON, fromJSON: fromJSON
  };
})();
