/* TL.exporter — events → CSV (Excel-friendly). The columns match what TL.importer recognises,
 * so an exported file can be edited in Excel and imported again. */
(function () {
  "use strict";
  var G = typeof window !== "undefined" ? window : globalThis;
  var TL = G.TL = G.TL || {};

  var COLUMNS = ["Group", "Row", "Label", "Start", "End", "Earliest start", "Latest end", "Tags", "Color", "Notes", "Source"];

  function cell(v, delim) {
    v = v == null ? "" : String(v);
    // Excel treats cells starting with = + - @ as formulas (also BC dates like -0500-03-01):
    // a leading apostrophe makes them text in Excel; TL.importer strips it again.
    if (/^[=+\-@]/.test(v)) v = "'" + v;
    if (v.indexOf(delim) >= 0 || /["\r\n]/.test(v) || /^\s|\s$/.test(v)) v = '"' + v.replace(/"/g, '""') + '"';
    return v;
  }

  /** Rows of strings (header first) for the given events (default: all), in display order:
   *  by row order, then start time. */
  function table(doc, events) {
    var f = TL.time.format;
    var rowIndex = {}, rows = {}, groups = {};
    doc.rows.forEach(function (r, i) { rowIndex[r.id] = i; rows[r.id] = r; });
    (doc.groups || []).forEach(function (g) { groups[g.id] = g; });
    var list = (events || doc.events).slice().sort(function (a, b) {
      return (rowIndex[a.rowId] - rowIndex[b.rowId]) || (a.start - b.start);
    });
    var out = [COLUMNS.slice()];
    list.forEach(function (e) {
      var r = rows[e.rowId] || {}, g = r.groupId ? groups[r.groupId] : null;
      out.push([g ? g.name : "", r.name || "", e.label, f(e.start), f(e.end), f(e.startMin), f(e.endMax),
        (e.tags || []).join(", "), e.color || "", e.notes || "", e.source || ""]);
    });
    return out;
  }

  /** CSV text. opts.delimiter (default ";", what German Excel expects), opts.bom (default true,
   *  so Excel reads umlauts correctly), opts.events (subset, e.g. the filtered list). */
  function toCSV(doc, opts) {
    opts = opts || {};
    var d = opts.delimiter || ";";
    var text = table(doc, opts.events).map(function (row) {
      return row.map(function (v) { return cell(v, d); }).join(d);
    }).join("\r\n") + "\r\n";
    return (opts.bom === false ? "" : "﻿") + text;
  }

  TL.exporter = { COLUMNS: COLUMNS, table: table, toCSV: toCSV };
})();
