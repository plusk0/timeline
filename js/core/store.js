/* TL.Store — holds the document, undo/redo history, dirty flag and change notification.
 * Snapshot-based: simple and robust for documents of a few thousand items. */
(function () {
  "use strict";
  var G = typeof window !== "undefined" ? window : globalThis;
  var TL = G.TL = G.TL || {};

  var LIMIT = 200;              // undo steps for ordinary documents
  var MIN_STEPS = 30;           // ... and at least this many for very large ones
  var ITEM_BUDGET = 200000;     // items kept over all snapshots (~240 bytes each: about 50 MB)
  var clone = typeof structuredClone === "function"
    ? structuredClone
    : function (o) { return JSON.parse(JSON.stringify(o)); };

  /** Number of items in a document (rough measure of a snapshot's size). */
  function size(doc) {
    var n = 0;
    ["rows", "groups", "events", "phases", "spans", "links", "views"].forEach(function (k) { n += doc[k] ? doc[k].length : 0; });
    return n;
  }

  function Store(doc) {
    this.doc = doc;
    this._undo = [];       // [{ doc, state, label }]
    this._redo = [];
    this._listeners = {};
    this._stateSeq = 0;
    this._state = 0;       // id of the current document state
    this._savedState = 0;  // id of the state that was last saved
    this._gesture = null;  // { doc, state } while a drag is in progress
    this.dirty = false;
  }

  Store.prototype.on = function (ev, cb) {
    (this._listeners[ev] = this._listeners[ev] || []).push(cb);
    return this;
  };

  Store.prototype._emit = function (ev) {
    var self = this;
    (this._listeners[ev] || []).forEach(function (cb) { cb(self); });
  };

  Store.prototype._updateDirty = function () {
    var d = this._state !== this._savedState;
    if (d !== this.dirty) { this.dirty = d; this._emit("dirty"); }
  };

  Store.prototype._push = function (snapshot, state, label) {
    this._undo.push({ doc: snapshot, state: state, label: label || "" });
    // every step is a full copy: large documents keep fewer steps so the history stays bounded
    var max = Math.max(MIN_STEPS, Math.min(LIMIT, Math.floor(ITEM_BUDGET / Math.max(1, size(snapshot)))));
    if (this._undo.length > max) this._undo.splice(0, this._undo.length - max);
    this._redo = [];
    this._state = ++this._stateSeq;
    this._updateDirty();
    this._emit("change");
  };

  /** Apply fn(doc) as one undoable step. */
  Store.prototype.change = function (label, fn) {
    if (this._gesture) this.end();
    var before = clone(this.doc), state = this._state, result;
    try { result = fn(this.doc); }
    catch (e) { this.doc = before; this._emit("change"); throw e; }   // no half-applied changes
    this._push(before, state, label);
    return result;
  };

  /** Start a gesture (drag/resize): mutate store.doc directly, call preview(), then end(). */
  Store.prototype.begin = function () {
    if (this._gesture) this.end();
    this._gesture = { doc: clone(this.doc), state: this._state };
  };

  Store.prototype.preview = function () { this._emit("change"); };

  Store.prototype.end = function (label) {
    var g = this._gesture;
    if (!g) return false;
    this._gesture = null;
    if (JSON.stringify(g.doc) === JSON.stringify(this.doc)) { this._emit("change"); return false; }
    this._push(g.doc, g.state, label);
    return true;
  };

  Store.prototype.cancel = function () {
    var g = this._gesture;
    if (!g) return;
    this._gesture = null;
    this.doc = g.doc;
    this._emit("change");
  };

  /** Id of the current document state (changes with every edit, undo and redo). */
  Store.prototype.stateId = function () { return this._state; };
  Store.prototype.canUndo = function () { return this._undo.length > 0; };
  Store.prototype.canRedo = function () { return this._redo.length > 0; };
  Store.prototype.undoLabel = function () { var u = this._undo[this._undo.length - 1]; return u ? u.label : ""; };
  Store.prototype.redoLabel = function () { var r = this._redo[this._redo.length - 1]; return r ? r.label : ""; };

  Store.prototype.undo = function () {
    if (this._gesture) this.cancel();
    var u = this._undo.pop();
    if (!u) return false;
    this._redo.push({ doc: this.doc, state: this._state, label: u.label });
    this.doc = u.doc;
    this._state = u.state;
    this._updateDirty();
    this._emit("change");
    return true;
  };

  Store.prototype.redo = function () {
    if (this._gesture) this.cancel();
    var r = this._redo.pop();
    if (!r) return false;
    this._undo.push({ doc: this.doc, state: this._state, label: r.label });
    this.doc = r.doc;
    this._state = r.state;
    this._updateDirty();
    this._emit("change");
    return true;
  };

  /** Replace the whole document (New/Open): clears history, not dirty. */
  Store.prototype.replace = function (doc) {
    this._gesture = null;
    this.doc = doc;
    this._undo = []; this._redo = [];
    this._state = ++this._stateSeq;
    this._savedState = this._state;
    this._updateDirty();
    this._emit("change");
  };

  Store.prototype.markSaved = function () {
    this._savedState = this._state;
    this._updateDirty();
  };

  /** Mark the document as having unsaved changes without an undo step (e.g. restored autosave). */
  Store.prototype.markDirty = function () {
    this._savedState = -1;
    this._updateDirty();
  };

  Store.LIMIT = LIMIT; Store.MIN_STEPS = MIN_STEPS; Store.ITEM_BUDGET = ITEM_BUDGET;
  TL.Store = Store;
})();
