// Core unit tests. Run: node --test tests/*.test.js   (or: npm test)
// Loads the classic browser scripts into a shared global (no DOM needed except for xlsx/fileio).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
for (const f of ["time", "model", "store", "importer"]) {
  vm.runInThisContext(fs.readFileSync(path.join(root, "js/core", f + ".js"), "utf8"), { filename: f + ".js" });
}
const { time, model, Store, importer } = globalThis.TL;
const U = (y, mo, d, h = 0, mi = 0) => time.mk(y, mo - 1, d, h, mi);

test("parse: ISO, partial, German, negative years", () => {
  assert.equal(time.parse("2026-03-01 14:30"), Date.UTC(2026, 2, 1, 14, 30));
  assert.equal(time.parse("2026-03-01T14:30:15"), Date.UTC(2026, 2, 1, 14, 30, 15));
  assert.equal(time.parse("2026-03-01T14:30:00.000Z"), Date.UTC(2026, 2, 1, 14, 30));
  assert.equal(time.parse("2026"), Date.UTC(2026, 0, 1));
  assert.equal(time.parse("2026-03"), Date.UTC(2026, 2, 1));
  assert.equal(time.parse("01.03.2026"), Date.UTC(2026, 2, 1));
  assert.equal(time.parse("1.3.2026 9:05"), Date.UTC(2026, 2, 1, 9, 5));
  assert.equal(time.parse("1.3.2026, 9:05 Uhr"), Date.UTC(2026, 2, 1, 9, 5));
  assert.equal(new Date(time.parse("-500")).getUTCFullYear(), -500);
  assert.equal(new Date(time.parse("0050-06-01")).getUTCFullYear(), 50); // not 1950
  assert.equal(time.parse("2026-02-30"), null);
  assert.equal(time.parse("2026-13-01"), null);
  assert.equal(time.parse("25:00"), null);
  assert.equal(time.parse("hello"), null);
  assert.equal(time.parse(""), null);
});

test("format round-trips", () => {
  const t = U(2026, 3, 1, 14, 30);
  assert.equal(time.format(t), "2026-03-01 14:30");
  assert.equal(time.format(U(2026, 3, 1)), "2026-03-01");
  assert.equal(time.format(U(2026, 3, 1), "full"), "2026-03-01 00:00");
  assert.equal(time.format(t, "short"), "1 Mar 2026 14:30");
  for (const s of ["1914-07-28 11:00", "-0500-03-15 00:00", "0050-06-01 12:00", "1969-12-31 23:59"]) {
    assert.equal(time.format(time.parse(s), "full"), s);
  }
});

test("formatDuration", () => {
  assert.equal(time.formatDuration(2 * time.HOUR + 15 * time.MIN), "2 h 15 min");
  assert.equal(time.formatDuration(3 * time.DAY + 4 * time.HOUR), "3 d 4 h");
  assert.equal(time.formatDuration(45 * time.MIN), "45 min");
  assert.equal(time.formatDuration(400 * time.DAY), "1 y 35 d");
});

test("floor/add are calendar-aware", () => {
  assert.equal(time.floor(U(2026, 3, 18, 14, 37), "minute", 15), U(2026, 3, 18, 14, 30));
  assert.equal(time.floor(U(2026, 3, 18, 14, 37), "month", 3), U(2026, 1, 1));
  assert.equal(time.floor(U(2026, 3, 18), "week", 1), U(2026, 3, 16)); // Monday
  assert.equal(time.floor(U(1969, 12, 31), "week", 1), U(1969, 12, 29));
  assert.equal(time.floor(U(1987, 5, 5), "year", 10), U(1980, 1, 1));
  assert.equal(new Date(time.floor(time.parse("-0123-05-05"), "year", 10)).getUTCFullYear(), -130);
  assert.equal(time.add(U(2026, 1, 31), "month", 1), U(2026, 2, 28));
  assert.equal(time.add(U(2024, 2, 29), "year", 1), U(2025, 2, 28));
  assert.equal(time.add(U(2026, 11, 15), "month", 3), U(2027, 2, 15));
});

test("ticks adapt to zoom level", () => {
  const cases = [
    [U(2026, 3, 1, 10), U(2026, 3, 1, 12), "minute", "day"],
    [U(2026, 3, 1), U(2026, 3, 3), "hour", "day"],
    [U(2026, 3, 1), U(2026, 4, 1), "day", "month"],
    [U(2020, 1, 1), U(2026, 1, 1), "month", "year"],
    [U(1900, 1, 1), U(2026, 1, 1), "year", "year"],
  ];
  for (const [a, b, minor, major] of cases) {
    const tk = time.ticks(a, b, 1000, 60);
    assert.equal(tk.minorUnit.unit, minor, `minor for ${time.format(a)}..${time.format(b)}`);
    assert.equal(tk.majorUnit.unit, major);
    assert.ok(tk.minor.length >= 3 && tk.minor.length <= 1000 / 60 + 2, `count ${tk.minor.length}`);
    for (let i = 1; i < tk.minor.length; i++) {
      const px = (tk.minor[i].t - tk.minor[i - 1].t) / ((b - a) / 1000);
      assert.ok(px >= 59, "minor spacing " + px);
    }
    assert.ok(tk.major.length >= 1 && tk.major[0].t <= a);
  }
  // month ticks land on the 1st
  const m = time.ticks(U(2020, 1, 1), U(2026, 1, 1), 1000, 60);
  assert.ok(m.minor.every(t => new Date(t.t).getUTCDate() === 1));
  assert.deepEqual(time.ticks(5, 5, 100).minor, []);
});

test("snap", () => {
  const t = U(2026, 3, 1, 14, 37);
  assert.equal(time.snap(t, "15min", 1000), U(2026, 3, 1, 14, 30));
  assert.equal(time.snap(U(2026, 3, 1, 14, 38), "15min", 1000), U(2026, 3, 1, 14, 45));
  assert.equal(time.snap(t, "1d", 1000), U(2026, 3, 2));
  assert.equal(time.snap(U(2026, 3, 20), "1mo", 1000), U(2026, 4, 1));
  assert.equal(time.snap(t + 123, "off", 1000), t + 123);
  // auto at 1 px = 1 minute snaps to >= 8 min -> 15 min
  assert.deepEqual(time.snapStep("auto", time.MIN), { unit: "minute", step: 15 });
  assert.deepEqual(time.snapStep("auto", time.DAY), { unit: "month", step: 1 });
});

test("model: add/update/remove cascade/duplicate/extent", () => {
  const doc = model.createDocument();
  assert.equal(doc.rows.length, 1);
  const r2 = model.addRow(doc, { name: "B" });
  assert.notEqual(r2.color, doc.rows[0].color);
  const a = model.addEvent(doc, { rowId: doc.rows[0].id, start: 200, end: 100 });
  assert.equal(a.start, 100); assert.equal(a.end, 200);
  const b = model.addEvent(doc, { rowId: r2.id, start: 300, end: null, label: "M" });
  assert.ok(model.addLink(doc, a.id, b.id));
  assert.equal(model.addLink(doc, a.id, b.id), null);
  assert.equal(model.addLink(doc, a.id, a.id), null);
  model.update(doc, a.id, { color: "#ABC" });
  assert.equal(a.color, "#aabbcc");
  model.update(doc, a.id, { color: "nope" });
  assert.equal(a.color, null);
  const ph = model.addPhase(doc, { time: 50 });
  model.update(doc, ph.id, { color: "bad" });
  assert.equal(ph.color, "#555555");
  const sp = model.addSpan(doc, { start: 500, end: 400 });
  assert.equal(sp.start, 400);
  assert.deepEqual(model.extent(doc), { start: 50, end: 500 });
  const [c] = model.duplicate(doc, [a.id]);
  assert.equal(model.find(doc, c).item.start, 100);
  model.remove(doc, [r2.id]);
  assert.equal(doc.events.some(e => e.id === b.id), false);
  assert.equal(doc.links.length, 0);
  model.moveRow(doc, doc.rows[0].id, 5);
});

test("model: JSON round-trip and repair", () => {
  const doc = model.createDocument();
  doc.title = "Krise 2026";
  const r = doc.rows[0];
  const a = model.addEvent(doc, { rowId: r.id, start: U(2026, 3, 1, 8), end: U(2026, 3, 1, 9, 30), label: "Lage", notes: "n" });
  const b = model.addEvent(doc, { rowId: r.id, start: time.parse("-0044-03-15") });
  model.addLink(doc, a.id, b.id);
  model.addPhase(doc, { time: U(2026, 3, 1), label: "P1", dash: false });
  model.addSpan(doc, { start: U(2026, 1, 1), end: U(2026, 2, 1), opacity: 0.3 });
  doc.view = { start: U(2026, 1, 1), end: U(2026, 12, 1) };
  const json = model.toJSON(doc);
  assert.match(json, /"start": "2026-03-01 08:00"/);
  const back = model.fromJSON(json);
  assert.deepEqual(back, doc);

  const repaired = model.fromJSON({ rows: [{ id: "x" }, { id: "x" }], events: [
    { rowId: "missing", start: "2026-01-01" }, { rowId: "x", start: "garbage" }], links: [{ from: "a", to: "b" }] });
  assert.equal(repaired.rows.length, 2);
  assert.notEqual(repaired.rows[0].id, repaired.rows[1].id);
  assert.equal(repaired.events.length, 1);
  assert.equal(repaired.events[0].rowId, repaired.rows[0].id);
  assert.equal(repaired.links.length, 0);
  assert.throws(() => model.fromJSON("{"), /not valid JSON/);
  assert.throws(() => model.fromJSON("{}"), /not a timeline/);
});

test("store: undo/redo, gestures, dirty", () => {
  const s = new Store(model.createDocument());
  let changes = 0;
  s.on("change", () => changes++);
  assert.equal(s.dirty, false);
  const ev = s.change("add", d => model.addEvent(d, { rowId: d.rows[0].id, start: 0 }));
  assert.equal(s.dirty, true);
  s.markSaved();
  assert.equal(s.dirty, false);
  s.begin();
  model.find(s.doc, ev.id).item.start = 1000;
  s.preview();
  assert.equal(s.end("move"), true);
  assert.equal(s.dirty, true);
  assert.equal(s.undo(), true);
  assert.equal(s.doc.events[0].start, 0);
  assert.equal(s.dirty, false, "back at saved state");
  assert.equal(s.redo(), true);
  assert.equal(s.doc.events[0].start, 1000);
  s.begin(); assert.equal(s.end(), false, "no-op gesture adds no history");
  s.begin(); s.doc.events[0].start = 5; s.cancel();
  assert.equal(s.doc.events[0].start, 1000);
  s.undo(); s.undo();
  assert.equal(s.doc.events.length, 0);
  assert.equal(s.canUndo(), false);
  s.replace(model.createDocument());
  assert.equal(s.canRedo(), false);
  assert.ok(changes > 5);
});

test("importer: CSV dialects and mapping", () => {
  const de = "﻿Prozess;Ereignis;Beginn;Ende;Farbe\r\nLage;\"Treffen; intern\";01.03.2026 08:00;01.03.2026 09:30;#f00\r\nDiplomatie;Erklärung;02.03.2026;;\r\n;Ohne Zeile;2026-03-03;;\r\nX;Kaputt;irgendwann;;\r\n";
  const table = importer.parseCSV(de);
  assert.equal(table.length, 5);
  assert.equal(table[1][1], "Treffen; intern");
  const map = importer.guessMapping(table[0]);
  assert.deepEqual(map, { start: 2, end: 3, label: 1, row: 0, color: 4, notes: -1 });
  const doc = model.createDocument();
  const res = importer.apply(doc, table, map, { hasHeader: true });
  assert.equal(res.added, 3); assert.equal(res.skipped, 1);
  assert.deepEqual(doc.rows.map(r => r.name), ["Row 1", "Lage", "Diplomatie"]);
  const e = doc.events[0];
  assert.equal(e.color, "#ff0000");
  assert.equal(time.format(e.end), "2026-03-01 09:30");
  assert.equal(doc.events[1].end, null);
  assert.equal(doc.events[2].rowId, doc.rows[0].id, "empty row name -> first (empty) row");

  const deNoBlank = "Prozess;Ereignis;Beginn\nA;a;2026\nB;b;2027\n";
  const d2 = model.createDocument();
  importer.apply(d2, importer.parseCSV(deNoBlank), null, {});
  assert.deepEqual(d2.rows.map(r => r.name), ["A", "B"], "unused placeholder row removed");

  const en = importer.parseCSV('Label,Start,End,Notes\n"Say ""hi""",2026-01-01 10:00,2026-01-01 11:00,"multi\nline"\n');
  assert.equal(en[1][0], 'Say "hi"');
  assert.equal(en[1][3], "multi\nline");
  assert.deepEqual(importer.guessMapping(en[0]), { start: 1, end: 2, label: 0, row: -1, color: -1, notes: 3 });
  assert.equal(importer.detectDelimiter("a\tb\tc\n1\t2\t3"), "\t");
  assert.equal(importer.cellTime("46082.5"), Date.UTC(2026, 2, 1, 12)); // Excel serial
  assert.equal(importer.cellTime("2026"), Date.UTC(2026, 0, 1));        // a year, not a serial
});

test("parse: years outside the JS Date range are rejected, not NaN", () => {
  assert.equal(time.parse("-300000"), null);
  assert.equal(time.parse("300000-01-01"), null);
  assert.equal(time.parse(Infinity), null);
  assert.equal(time.parse(9e15), null);
  assert.equal(new Date(time.parse("-200000")).getUTCFullYear(), -200000);
});

test("importer: a row named like the placeholder row keeps its events", () => {
  const doc = model.createDocument();
  const res = importer.apply(doc, importer.parseCSV("Row;Label;Start\nRow 1;a;2026\nB;b;2027\n"), null, {});
  assert.equal(res.added, 2);
  assert.equal(doc.events.length, 2);
  assert.deepEqual(doc.rows.map(r => r.name), ["Row 1", "B"]);
});

test("store: a throwing change leaves the document untouched", () => {
  const s = new Store(model.createDocument());
  assert.throws(() => s.change("bad", d => { d.title = "half"; throw new Error("boom"); }), /boom/);
  assert.equal(s.doc.title, "Untitled timeline");
  assert.equal(s.canUndo(), false);
  assert.equal(s.dirty, false);
});

test("model: saved views (presentation jump points)", () => {
  const doc = model.createDocument();
  assert.deepEqual(doc.views, []);
  const a = model.addView(doc, { name: "Overview", start: U(1962, 10, 1), end: U(1962, 11, 1), scroll: 12.4 });
  const b = model.addView(doc, { start: U(1962, 10, 22), end: U(1962, 10, 23) });
  const c = model.addView(doc, { name: "First", start: U(1962, 10, 14), end: U(1962, 10, 15), index: 0 });
  assert.equal(b.name, "View 2");
  assert.equal(a.scroll, 12);
  assert.deepEqual(doc.views.map(v => v.id), [c.id, a.id, b.id]);
  model.moveView(doc, c.id, 5);
  assert.deepEqual(doc.views.map(v => v.id), [a.id, b.id, c.id]);
  assert.throws(() => model.addView(doc, { start: 5, end: 5 }));
  model.update(doc, a.id, { start: U(1962, 12, 1), scroll: -3 });   // inverted -> swapped
  assert.ok(a.end > a.start); assert.equal(a.scroll, 0);
  assert.equal(model.find(doc, b.id).kind, "view");
  const back = model.fromJSON(model.toJSON(doc));
  assert.deepEqual(back.views, doc.views);
  assert.equal(model.extent(doc), null, "views don't count toward the data extent");
  model.remove(doc, [b.id]);
  assert.equal(doc.views.length, 2);
  // older files without views still load
  assert.deepEqual(model.fromJSON({ rows: [], events: [] }).views, []);
});

test("model: display settings", () => {
  const doc = model.createDocument();
  assert.deepEqual(doc.settings, { textSize: "m", density: "normal", presentText: 1, labelTimes: "off" });
  model.setSettings(doc, { textSize: "xl", labelTimes: "range", bogus: 1 });
  assert.deepEqual(doc.settings, { textSize: "xl", density: "normal", presentText: 1, labelTimes: "range" });
  model.setSettings(doc, { density: "huge", presentText: "1.25" });     // invalid density ignored, string number ok
  assert.equal(doc.settings.density, "normal");
  assert.equal(doc.settings.presentText, 1.25);
  const back = model.fromJSON(model.toJSON(doc));
  assert.deepEqual(back.settings, doc.settings);
  assert.deepEqual(model.fromJSON({ rows: [], events: [] }).settings, model.defaultSettings(), "old files get defaults");
  assert.deepEqual(model.fromJSON({ rows: [], events: [], settings: { textSize: 7 } }).settings.textSize, "m");
});
