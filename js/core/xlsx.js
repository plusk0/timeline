/* TL.xlsx — minimal, dependency-free .xlsx reader (first worksheet → string[][]).
 * Unzips with DecompressionStream("deflate-raw") and reads the sheet XML with DOMParser.
 * Date-formatted cells are converted to "YYYY-MM-DD HH:MM" strings. */
(function () {
  "use strict";
  var G = typeof window !== "undefined" ? window : globalThis;
  var TL = G.TL = G.TL || {};

  // ---- zip ------------------------------------------------------------------------------

  function readZipDirectory(buf) {
    var dv = new DataView(buf), u8 = new Uint8Array(buf);
    var eocd = -1;
    for (var i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("Not an .xlsx file (zip directory not found).");
    var count = dv.getUint16(eocd + 10, true);
    var p = dv.getUint32(eocd + 16, true);
    var dec = new TextDecoder();
    var entries = {};
    for (var n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("Corrupt .xlsx file.");
      var method = dv.getUint16(p + 10, true);
      var csize = dv.getUint32(p + 20, true);
      var nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      var off = dv.getUint32(p + 42, true);
      var fname = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      entries[fname] = { method: method, csize: csize, off: off };
      p += 46 + nlen + elen + clen;
    }
    return entries;
  }

  var MAX_INFLATED = 200 * 1024 * 1024;   // guard against zip bombs: no real sheet part gets near this

  async function inflate(bytes) {
    var reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    var chunks = [], total = 0;
    for (;;) {
      var r = await reader.read();
      if (r.done) break;
      total += r.value.length;
      if (total > MAX_INFLATED) { reader.cancel(); throw new Error("This Excel file is too large to import."); }
      chunks.push(r.value);
    }
    var out = new Uint8Array(total), pos = 0;
    chunks.forEach(function (c) { out.set(c, pos); pos += c.length; });
    return out;
  }

  async function readEntry(buf, entries, path) {
    var e = entries[path];
    if (!e) return null;
    var dv = new DataView(buf);
    var nlen = dv.getUint16(e.off + 26, true), elen = dv.getUint16(e.off + 28, true);
    var start = e.off + 30 + nlen + elen;
    var data = new Uint8Array(buf, start, e.csize);
    var out;
    if (e.method === 0) out = data;
    else if (e.method === 8) out = await inflate(data);
    else throw new Error("Unsupported compression in .xlsx file.");
    return new TextDecoder().decode(out);
  }

  // ---- xml helpers ----------------------------------------------------------------------

  function xml(text) {
    var d = new DOMParser().parseFromString(text, "application/xml");
    if (d.getElementsByTagName("parsererror").length) throw new Error("Corrupt .xlsx file (XML).");
    return d;
  }
  function all(node, tag) { return Array.prototype.slice.call(node.getElementsByTagNameNS("*", tag)); }
  function first(node, tag) { return node.getElementsByTagNameNS("*", tag)[0] || null; }
  function attr(node, name) {
    // namespaced attributes like r:id
    if (node.hasAttribute(name)) return node.getAttribute(name);
    for (var i = 0; i < node.attributes.length; i++) {
      if (node.attributes[i].localName === name.split(":").pop()) return node.attributes[i].value;
    }
    return null;
  }

  /** Text of <si>/<is>: all <t> runs except phonetic (<rPh>) ones. */
  function richText(node) {
    return all(node, "t").filter(function (t) {
      return !(t.parentNode && t.parentNode.localName === "rPh");
    }).map(function (t) { return t.textContent; }).join("");
  }

  // ---- dates ----------------------------------------------------------------------------

  var DATE_FMT_IDS = {};
  [14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57].forEach(function (i) { DATE_FMT_IDS[i] = true; });

  function isDateFormat(code) {
    if (!code) return false;
    var s = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "");
    return /[dmyhs]/i.test(s) && !/^general$/i.test(s);
  }

  function serialToString(v, date1904) {
    var n = +v;
    if (!isFinite(n)) return String(v);
    var ms = Math.round(((date1904 ? n + 1462 : n) - 25569) * 86400000 / 60000) * 60000;
    if (n < 1 && n >= 0) { // pure time of day
      var p = TL.time.parts(ms);
      return String(p.h).padStart(2, "0") + ":" + String(p.mi).padStart(2, "0");
    }
    return TL.time.format(ms, "input");
  }

  function colIndex(ref) {
    var m = /^([A-Z]+)/.exec(ref || "");
    if (!m) return -1;
    var n = 0;
    for (var i = 0; i < m[1].length; i++) n = n * 26 + (m[1].charCodeAt(i) - 64);
    return n - 1;
  }

  // ---- main -----------------------------------------------------------------------------

  async function read(buf) {
    var entries = readZipDirectory(buf);

    // locate first sheet through workbook relations
    var sheetPath = "xl/worksheets/sheet1.xml", date1904 = false;
    var wbText = await readEntry(buf, entries, "xl/workbook.xml");
    if (wbText) {
      var wb = xml(wbText);
      var pr = first(wb, "workbookPr");
      date1904 = !!(pr && /^(1|true)$/.test(pr.getAttribute("date1904") || ""));
      var sheet = first(wb, "sheet");
      var relsText = await readEntry(buf, entries, "xl/_rels/workbook.xml.rels");
      if (sheet && relsText) {
        var rid = attr(sheet, "r:id");
        all(xml(relsText), "Relationship").forEach(function (r) {
          if (r.getAttribute("Id") === rid) {
            var t = r.getAttribute("Target").replace(/^\//, "");
            sheetPath = t.indexOf("xl/") === 0 ? t : "xl/" + t;
          }
        });
      }
    }

    var shared = [];
    var ssText = await readEntry(buf, entries, "xl/sharedStrings.xml");
    if (ssText) shared = all(xml(ssText), "si").map(richText);

    // style index -> is date?
    var dateStyle = [];
    var stText = await readEntry(buf, entries, "xl/styles.xml");
    if (stText) {
      var st = xml(stText), custom = {};
      all(st, "numFmt").forEach(function (f) { custom[f.getAttribute("numFmtId")] = f.getAttribute("formatCode"); });
      var xfs = first(st, "cellXfs");
      if (xfs) {
        Array.prototype.forEach.call(xfs.children, function (xf) {
          var id = +xf.getAttribute("numFmtId");
          dateStyle.push(!!DATE_FMT_IDS[id] || isDateFormat(custom[id]));
        });
      }
    }

    var shText = await readEntry(buf, entries, sheetPath);
    if (!shText) throw new Error("No worksheet found in .xlsx file.");
    var rows = [];
    all(xml(shText), "row").forEach(function (rowEl, ri) {
      var rIdx = rowEl.getAttribute("r") ? +rowEl.getAttribute("r") - 1 : ri;
      var row = [];
      all(rowEl, "c").forEach(function (c, ci) {
        var col = c.getAttribute("r") ? colIndex(c.getAttribute("r")) : ci;
        var t = c.getAttribute("t"), vEl = first(c, "v"), val = "";
        if (t === "s") val = vEl ? (shared[+vEl.textContent] || "") : "";
        else if (t === "inlineStr") { var is = first(c, "is"); val = is ? richText(is) : ""; }
        else if (t === "b") val = vEl && vEl.textContent === "1" ? "TRUE" : "FALSE";
        else if (vEl) {
          val = vEl.textContent;
          var s = +(c.getAttribute("s") || 0);
          if ((t == null || t === "n") && dateStyle[s]) val = serialToString(val, date1904);
          else if (t === "d") { var ms = TL.time.parse(val); if (ms != null) val = TL.time.format(ms, "input"); }
        }
        if (col >= 0) row[col] = val;
      });
      rows[rIdx] = row;
    });
    var width = rows.reduce(function (w, r) { return Math.max(w, r ? r.length : 0); }, 0);
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i] || [], line = [];
      for (var j = 0; j < width; j++) line.push(r[j] == null ? "" : String(r[j]));
      out.push(line);
    }
    // drop trailing empty rows
    while (out.length && out[out.length - 1].every(function (v) { return v === ""; })) out.pop();
    return out;
  }

  TL.xlsx = { read: read, _isDateFormat: isDateFormat, _serialToString: serialToString };
})();
