/* TL.importer — CSV/TSV/XLSX → table → events. Handles German Excel exports (";" delimiter,
 * "01.03.2026 14:30" dates, BOM) as well as English ones. */
(function () {
  "use strict";
  var G = typeof window !== "undefined" ? window : globalThis;
  var TL = G.TL = G.TL || {};

  /** Count delimiter occurrences outside quotes in the first lines. */
  function detectDelimiter(text) {
    var lines = text.split(/\r?\n/).slice(0, 20).filter(function (l) { return l.trim(); });
    var best = ",", bestScore = -1;
    [";", ",", "\t", "|"].forEach(function (d) {
      var counts = lines.map(function (l) {
        var n = 0, q = false;
        for (var i = 0; i < l.length; i++) {
          if (l[i] === '"') q = !q;
          else if (!q && l[i] === d) n++;
        }
        return n;
      });
      if (!counts.length || counts[0] === 0) return;
      // consistent counts across lines score higher
      var consistent = counts.filter(function (c) { return c === counts[0]; }).length;
      var score = consistent * 100 + counts[0];
      if (score > bestScore) { bestScore = score; best = d; }
    });
    return best;
  }

  /** RFC 4180-style CSV parser (quotes, escaped quotes, newlines inside quotes). */
  function parseCSV(text, delim) {
    text = text.replace(/^﻿/, "");
    delim = delim || detectDelimiter(text);
    var rows = [], row = [], field = "", q = false, i = 0, c;
    while (i < text.length) {
      c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          q = false; i++; continue;
        }
        field += c; i++; continue;
      }
      if (c === '"' && field === "") { q = true; i++; continue; }
      if (c === delim) { row.push(field); field = ""; i++; continue; }
      if (c === "\r") { i++; continue; }
      if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; i++; continue; }
      field += c; i++;
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }
    rows = rows.filter(function (r) { return r.some(function (v) { return v.trim() !== ""; }); });
    var width = rows.reduce(function (w, r) { return Math.max(w, r.length); }, 0);
    return rows.map(function (r) {
      var out = r.map(function (v) { return v.trim(); });
      while (out.length < width) out.push("");
      return out;
    });
  }

  async function readTable(file) {
    var n = (file.name || "").toLowerCase();
    if (/\.xlsx$/.test(n)) return TL.xlsx.read(await file.arrayBuffer());
    if (/\.xls$/.test(n)) throw new Error("Old .xls files are not supported. Save as .xlsx or .csv in Excel.");
    var buf = await file.arrayBuffer();
    var text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); }
    catch (e) { text = new TextDecoder("windows-1252").decode(buf); } // older Excel CSV exports
    return parseCSV(text, /\.tsv$/.test(n) ? "\t" : null);
  }

  var ALIASES = {
    row: ["row", "group", "lane", "process", "track", "category", "zeile", "gruppe", "prozess", "spur", "kategorie", "bereich", "akteur", "actor"],
    label: ["label", "title", "name", "event", "text", "titel", "bezeichnung", "ereignis", "beschriftung"],
    start: ["start", "begin", "from", "date", "start date", "start time", "beginn", "von", "datum", "anfang", "zeitpunkt", "startdatum"],
    end: ["end", "finish", "to", "until", "end date", "end time", "ende", "bis", "enddatum"],
    color: ["color", "colour", "farbe"],
    notes: ["notes", "note", "comment", "details", "notiz", "notizen", "kommentar", "anmerkung", "beschreibung", "bemerkung"]
  };

  function norm(s) { return String(s || "").toLowerCase().replace(/[_\-.:]+/g, " ").replace(/\s+/g, " ").trim(); }

  function guessMapping(header) {
    var h = (header || []).map(norm);
    var used = {}, map = {};
    // exact matches first, then "starts with" matches, in field priority order
    ["start", "end", "label", "row", "color", "notes"].forEach(function (field) {
      var idx = -1;
      for (var pass = 0; pass < 2 && idx < 0; pass++) {
        for (var i = 0; i < h.length; i++) {
          if (used[i]) continue;
          var hit = ALIASES[field].some(function (a) { return pass === 0 ? h[i] === a : h[i].indexOf(a) === 0; });
          if (hit) { idx = i; break; }
        }
      }
      if (idx >= 0) used[idx] = true;
      map[field] = idx;
    });
    return map;
  }

  /** Parse a cell to ms: dates, or Excel serial numbers (only clearly-not-a-year numbers). */
  function cellTime(v) {
    if (v == null) return null;
    var s = String(v).trim();
    if (!s) return null;
    var t = TL.time.parse(s);
    if (t != null) return t;
    var n = Number(s.replace(",", "."));
    if (isFinite(n) && n > 9999 && n < 2958466) {
      return Math.round((n - 25569) * 86400000 / 60000) * 60000;
    }
    return null;
  }

  function apply(doc, table, mapping, opts) {
    opts = opts || {};
    var res = { added: 0, skipped: 0, rowsCreated: 0, errors: [] };
    if (!table || !table.length) return res;
    var m = mapping || guessMapping(table[0]);
    if (m.start == null || m.start < 0) { res.errors.push("No start column selected."); return res; }
    var start = opts.hasHeader === false ? 0 : 1;
    var rowsByName = {};
    doc.rows.forEach(function (r) { rowsByName[r.name.trim().toLowerCase()] = r; });
    var defaultRow = null;
    // a brand-new document has one empty placeholder row: reuse it, or drop it if unused
    var placeholder = doc.rows.length === 1 && !doc.events.length ? doc.rows[0] : null;
    var placeholderUsed = false;

    function cell(line, idx) { return idx != null && idx >= 0 && idx < line.length ? line[idx] : ""; }

    for (var i = start; i < table.length; i++) {
      var line = table[i];
      var lineNo = i + 1;
      var s = cellTime(cell(line, m.start));
      if (s == null) {
        res.skipped++;
        if (res.errors.length < 20) res.errors.push("Line " + lineNo + ": start \"" + cell(line, m.start) + "\" is not a date.");
        continue;
      }
      var endRaw = cell(line, m.end), e = null;
      if (endRaw) {
        e = cellTime(endRaw);
        if (e == null && res.errors.length < 20) res.errors.push("Line " + lineNo + ": end \"" + endRaw + "\" ignored (not a date).");
      }
      var rowName = cell(line, m.row).trim(), row;
      if (rowName) {
        row = rowsByName[rowName.toLowerCase()];
        if (!row) { row = TL.model.addRow(doc, { name: rowName }); rowsByName[rowName.toLowerCase()] = row; res.rowsCreated++; }
        if (row === placeholder) placeholderUsed = true;   // a row named like the placeholder ("Row 1")
      } else {
        if (!defaultRow) {
          if (placeholder) { defaultRow = placeholder; placeholderUsed = true; }
          else { defaultRow = TL.model.addRow(doc, { name: "Imported" }); res.rowsCreated++; }
        }
        row = defaultRow;
      }
      TL.model.addEvent(doc, {
        rowId: row.id,
        label: cell(line, m.label) || "Event",
        start: s, end: e,
        color: TL.model.normalizeColor(cell(line, m.color)),
        notes: cell(line, m.notes)
      });
      res.added++;
    }
    if (placeholder && !placeholderUsed && res.rowsCreated > 0) TL.model.remove(doc, [placeholder.id]);
    return res;
  }

  TL.importer = {
    readTable: readTable, parseCSV: parseCSV, detectDelimiter: detectDelimiter,
    guessMapping: guessMapping, apply: apply, cellTime: cellTime
  };
})();
