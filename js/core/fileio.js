/* TL.fileio — open/save timeline files, autosave, generic file picking and downloads.
 * Uses the File System Access API (Edge/Chrome, also on file:// pages) so "Save" writes back
 * to the same file; falls back to <input type=file> and downloads elsewhere. */
(function () {
  "use strict";
  var G = typeof window !== "undefined" ? window : globalThis;
  var TL = G.TL = G.TL || {};

  var AUTOSAVE_KEY = "timeline.autosave.v1";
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

  function autosave(doc) {
    try {
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ savedAt: Date.now(), name: name, json: TL.model.toJSON(doc) }));
    } catch (e) { /* storage full or disabled: ignore */ }
  }

  /** Returns the autosaved doc (with non-enumerable info savedAt/name) or null. */
  function restoreAutosave() {
    try {
      var raw = localStorage.getItem(AUTOSAVE_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      var doc = TL.model.fromJSON(o.json);
      Object.defineProperty(doc, "_autosave", { value: { savedAt: o.savedAt, name: o.name }, enumerable: false });
      return doc;
    } catch (e) {
      return null;
    }
  }

  function clearAutosave() {
    try { localStorage.removeItem(AUTOSAVE_KEY); } catch (e) { /* ignore */ }
  }

  TL.fileio = {
    open: open, save: save, currentName: currentName, reset: reset,
    autosave: autosave, restoreAutosave: restoreAutosave, clearAutosave: clearAutosave,
    pickFile: pickFile, download: download, safeName: safeName
  };
})();
