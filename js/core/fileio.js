/* TL.fileio — open/save timeline files, autosave, generic file picking and downloads.
 * Uses the File System Access API (Edge/Chrome, also on file:// pages) so "Save" writes back
 * to the same file; falls back to <input type=file> and downloads elsewhere. */
(function () {
  "use strict";
  var G = typeof window !== "undefined" ? window : globalThis;
  var TL = G.TL = G.TL || {};

  // Autosave: { savedAt, name, doc } with the document as compact file JSON (an object, not a
  // string, so it is not escaped twice). v1 (the indented file JSON inside a string) is still read.
  var AUTOSAVE_KEY = "timeline.autosave.v2", AUTOSAVE_V1 = "timeline.autosave.v1";
  // Copies offered for recovery at start-up and not yet restored or discarded, newest first. They are
  // moved here so that new work can be autosaved without overwriting them.
  var RECOVER_KEY = "timeline.autosave.recovered", RECOVER_MAX = 3;
  var JSON_TYPES = [{ description: "Timeline", accept: { "application/json": [".json"] } }];

  var handle = null;   // FileSystemFileHandle of the current file
  var name = null;     // file name of the current file

  function hasFSA() { return typeof G.showOpenFilePicker === "function" && typeof G.showSaveFilePicker === "function"; }
  function isAbort(e) { return e && (e.name === "AbortError" || e.name === "SecurityError" && /user/i.test(e.message)); }

  /** Generic file picker via <input type=file>. Resolves null if cancelled (where detectable). */
  function inputPick(accept) {
    return new Promise(function (resolve) {
      var inp = document.createElement("input");
      inp.type = "file";
      if (accept) inp.accept = accept;
      inp.style.display = "none";
      var done = false;
      function finish(f) { if (done) return; done = true; inp.remove(); resolve(f); }
      inp.addEventListener("change", function () { finish(inp.files && inp.files[0] || null); });
      inp.addEventListener("cancel", function () { finish(null); });
      document.body.appendChild(inp);
      inp.click();
    });
  }

  function pickFile(accept) { return inputPick(accept); }

  function safeName(title) {
    var n = String(title || "timeline").replace(/[\\/:*?"<>|]+/g, "").trim().slice(0, 80);
    return (n || "timeline") + ".json";
  }

  async function open() {
    var file, h = null;
    if (hasFSA()) {
      try {
        var hs = await G.showOpenFilePicker({ types: JSON_TYPES, multiple: false });
        h = hs[0];
        file = await h.getFile();
      } catch (e) {
        if (isAbort(e)) return null;
        throw e;
      }
    } else {
      file = await inputPick(".json,application/json");
      if (!file) return null;
    }
    var doc = TL.model.fromJSON(await file.text());   // throws readable errors
    handle = h;
    name = file.name;
    return { doc: doc, name: name };
  }

  async function writeHandle(h, text) {
    var w = await h.createWritable();
    await w.write(new Blob([text], { type: "application/json" }));
    await w.close();
  }

  async function save(doc, opts) {
    opts = opts || {};
    var text = TL.model.toJSON(doc);
    if (hasFSA()) {
      var h = handle;
      if (opts.saveAs || !h) {
        try {
          h = await G.showSaveFilePicker({ suggestedName: name || safeName(doc.title), types: JSON_TYPES });
        } catch (e) {
          if (isAbort(e)) return null;
          throw e;
        }
      }
      await writeHandle(h, text);
      handle = h;
      name = h.name;
      clearAutosave();
      return name;
    }
    var fn = name && !opts.saveAs ? name : safeName(doc.title);
    download(new Blob([text], { type: "application/json" }), fn);
    name = fn;
    clearAutosave();
    return fn;
  }

  function currentName() { return name; }
  function reset() { handle = null; name = null; }

  function download(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 1000);
  }

  /** Store the document for crash recovery. Returns false if it could not be stored (e.g. too
   *  large for localStorage); then no older copy is left behind either. */
  function autosave(doc) {
    try {
      localStorage.setItem(AUTOSAVE_KEY, '{"savedAt":' + Date.now() + ',"name":' + JSON.stringify(name) + ',"doc":' + TL.model.toJSON(doc, true) + "}");
      return true;
    } catch (e) {
      try { localStorage.removeItem(AUTOSAVE_KEY); } catch (_) { /* ignore */ }
      return false;
    }
  }

  function readJSON(key) {
    try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
  }
  /** Recovery entry { savedAt, name, doc } from an autosave in either format, or null. */
  function entry(o) {
    if (!o || typeof o !== "object") return null;
    var doc = o.doc;
    if (doc == null && typeof o.json === "string") { try { doc = JSON.parse(o.json); } catch (e) { return null; } }   // v1
    return doc && typeof doc === "object" ? { savedAt: +o.savedAt || 0, name: o.name == null ? null : String(o.name), doc: doc } : null;
  }
  function readRecovered() {
    var a = readJSON(RECOVER_KEY);
    return Array.isArray(a) ? a.map(entry).filter(Boolean) : [];
  }
  /** Store the recovery list, dropping the oldest copies until it fits. */
  function writeRecovered(list) {
    list = list.slice(0, RECOVER_MAX);
    while (list.length) {
      try { localStorage.setItem(RECOVER_KEY, JSON.stringify(list)); return; } catch (e) { list.pop(); }
    }
    try { localStorage.removeItem(RECOVER_KEY); } catch (e) { /* ignore */ }
  }

  /**
   * At start-up: moves the last autosave into the recovery list and returns every copy in that list
   * (newest first) as documents, each with a non-enumerable _autosave { savedAt, name }. The copies
   * stay stored until dropRecovered(doc) (restored or discarded), so a crash before that loses nothing.
   */
  function takeAutosaves() {
    var list = readRecovered();
    [AUTOSAVE_KEY, AUTOSAVE_V1].forEach(function (k) { var e = entry(readJSON(k)); if (e) list.push(e); });
    list.sort(function (a, b) { return b.savedAt - a.savedAt; });
    try { localStorage.removeItem(AUTOSAVE_KEY); localStorage.removeItem(AUTOSAVE_V1); } catch (e) { /* ignore */ }
    writeRecovered(list);
    var out = [];
    list.forEach(function (o) {
      try {
        var doc = TL.model.fromJSON(o.doc);
        Object.defineProperty(doc, "_autosave", { value: { savedAt: o.savedAt, name: o.name }, enumerable: false });
        out.push(doc);
      } catch (e) { dropSaved(o.savedAt); }   // unreadable: nothing to offer
    });
    return out;
  }
  function dropSaved(savedAt) {
    writeRecovered(readRecovered().filter(function (o) { return o.savedAt !== savedAt; }));
  }
  /** Forget a recovered copy returned by takeAutosaves(). */
  function dropRecovered(doc) { if (doc && doc._autosave) dropSaved(doc._autosave.savedAt); }

  function clearAutosave() {
    try { localStorage.removeItem(AUTOSAVE_KEY); } catch (e) { /* ignore */ }
  }

  TL.fileio = {
    open: open, save: save, currentName: currentName, reset: reset,
    autosave: autosave, takeAutosaves: takeAutosaves, dropRecovered: dropRecovered, clearAutosave: clearAutosave,
    pickFile: pickFile, download: download, safeName: safeName
  };
})();
