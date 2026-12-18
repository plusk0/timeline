// Core unit tests. Run: node --test tests/*.test.js   (or: npm test)
// Loads the classic browser scripts into a shared global (no DOM needed except for xlsx/fileio).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
for (const f of ["time", "model", "store", "importer", "exporter"]) {
  vm.runInThisContext(fs.readFileSync(path.join(root, "js/core", f + ".js"), "utf8"), { filename: f + ".js" });
}
const { time, model, Store, importer, exporter } = globalThis.TL;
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
  assert.deepEqual(map, { start: 2, end: 3, label: 1, row: 0, color: 4, notes: -1, group: -1, tags: -1, startMin: -1, endMax: -1, source: -1 });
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
  assert.deepEqual(importer.guessMapping(en[0]), { start: 1, end: 2, label: 0, row: -1, color: -1, notes: 3, group: -1, tags: -1, startMin: -1, endMax: -1, source: -1 });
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


test("model: tags and uncertain dates", () => {
  const doc = model.createDocument();
  const r = doc.rows[0].id;
  const e = model.addEvent(doc, { rowId: r, start: U(1962, 10, 16), end: U(1962, 10, 22),
    tags: " Diplomacy, diplomacy; USA |  ", startMin: U(1962, 10, 15), endMax: U(1962, 10, 21) });
  assert.deepEqual(e.tags, ["Diplomacy", "USA"]);
  assert.equal(e.startMin, U(1962, 10, 15));
  assert.equal(e.endMax, null, "endMax before end is dropped");
  model.update(doc, e.id, { endMax: U(1962, 10, 25), tags: ["b", "A", "a"] });
  assert.equal(e.endMax, U(1962, 10, 25));
  assert.deepEqual(e.tags, ["b", "A"]);
  model.update(doc, e.id, { startMin: U(1962, 10, 17) });            // after start -> dropped
  assert.equal(e.startMin, null);
  const m = model.addEvent(doc, { rowId: r, start: U(1962, 3, 1), startMin: U(1962, 1, 1), endMax: U(1962, 5, 1), tags: ["a"] });
  assert.deepEqual(model.extent(doc), { start: U(1962, 1, 1), end: U(1962, 10, 25) });
  model.moveEvent(m, time.DAY);
  assert.equal(m.startMin, U(1962, 1, 2)); assert.equal(m.endMax, U(1962, 5, 2)); assert.equal(m.end, null);
  assert.deepEqual(model.allTags(doc), ["A", "b"]);
  const back = model.fromJSON(model.toJSON(doc));
  assert.deepEqual(back.events, doc.events);
  const old = model.fromJSON({ rows: [{ id: "r" }], events: [{ rowId: "r", start: "2026" }] });
  assert.deepEqual(old.events[0].tags, []); assert.equal(old.events[0].startMin, null);
});

test("model: row groups", () => {
  const doc = model.createDocument();
  const [a] = doc.rows;
  const b = model.addRow(doc, { name: "B" }), c = model.addRow(doc, { name: "C" }), d = model.addRow(doc, { name: "D" });
  const g = model.addGroup(doc, { name: "NATO" }, [b.id, d.id]);   // non-adjacent rows become contiguous
  assert.deepEqual(doc.rows.map(r => r.name), ["Row 1", "B", "D", "C"]);
  assert.deepEqual(model.blocks(doc).map(bl => [bl.group && bl.group.name, bl.rows.map(r => r.name)]),
    [[null, ["Row 1"]], ["NATO", ["B", "D"]], [null, ["C"]]]);
  model.moveRow(doc, d.id, -1);                                       // within group
  assert.deepEqual(doc.rows.map(r => r.name), ["Row 1", "D", "B", "C"]);
  model.moveRow(doc, a.id, 1);                                        // ungrouped row hops over the whole group
  assert.deepEqual(doc.rows.map(r => r.name), ["D", "B", "Row 1", "C"]);
  model.moveGroup(doc, g.id, 5);
  assert.deepEqual(doc.rows.map(r => r.name), ["Row 1", "C", "D", "B"]);
  model.update(doc, g.id, { collapsed: 1 });
  assert.equal(g.collapsed, true);
  const back = model.fromJSON(model.toJSON(doc));
  assert.deepEqual(back.groups, doc.groups); assert.deepEqual(back.rows, doc.rows);
  model.setRowGroup(doc, c.id, g.id);
  assert.deepEqual(doc.rows.map(r => r.name), ["Row 1", "C", "D", "B"]);
  model.remove(doc, [g.id]);                                          // removing a group keeps its rows
  assert.equal(doc.rows.length, 4); assert.ok(doc.rows.every(r => r.groupId === null)); assert.equal(doc.groups.length, 0);
  const g2 = model.addGroup(doc, {}, [b.id]);
  model.remove(doc, [b.id]);                                          // last row gone -> group gone
  assert.equal(model.find(doc, g2.id), null);
  const bad = model.fromJSON({ rows: [{ id: "x", groupId: "nope" }], events: [] });
  assert.equal(bad.rows[0].groupId, null);
});

test("exporter: CSV round trip through the importer", () => {
  const doc = model.createDocument();
  doc.rows[0].name = "Lage; intern";
  const r2 = model.addRow(doc, { name: "Krisenstab" });
  model.addGroup(doc, { name: "Behörden" }, [r2.id]);
  model.addEvent(doc, { rowId: r2.id, label: 'Sitzung "A"', start: U(2026, 3, 3, 10), end: U(2026, 3, 3, 12, 15),
    endMax: U(2026, 3, 3, 13), tags: ["Entscheidung", "intern"], notes: "Zeile 1\nZeile 2", color: "#aa3377",
    source: "https://example.org/a?b=1;c=\"2\"" });
  model.addEvent(doc, { rowId: doc.rows[0].id, label: "Erstmeldung", start: U(2026, 3, 3, 6, 40), startMin: U(2026, 3, 3, 6),
    source: "-- Lagebericht Nr. 4" });
  const csv = exporter.toCSV(doc);
  assert.ok(csv.startsWith("﻿Group;Row;Label;Start;End;Earliest start;Latest end;Tags;Color;Notes;Source\r\n"));
  assert.match(csv, /;'-- Lagebericht Nr\. 4\r\n/, "formula guard on the source too");
  assert.match(csv, /"Lage; intern";Erstmeldung;2026-03-03 06:40;;2026-03-03 06:00;/);
  const table = importer.parseCSV(csv);
  const map = importer.guessMapping(table[0]);
  assert.deepEqual(map, { group: 0, row: 1, label: 2, start: 3, end: 4, startMin: 5, endMax: 6, tags: 7, color: 8, notes: 9, source: 10 });
  const doc2 = model.createDocument();
  const res = importer.apply(doc2, table, map, {});
  assert.equal(res.added, 2); assert.equal(res.groupsCreated, 1);
  const strip = d => d.events.map(e => ({ row: d.rows.find(r => r.id === e.rowId).name, label: e.label, start: e.start, end: e.end,
    startMin: e.startMin, endMax: e.endMax, tags: e.tags, color: e.color, notes: e.notes, source: e.source })).sort((x, y) => x.start - y.start);
  assert.deepEqual(strip(doc2), strip(doc));
  assert.deepEqual(doc2.groups.map(g => g.name), ["Behörden"]);
  assert.equal(doc2.rows.find(r => r.name === "Krisenstab").groupId, doc2.groups[0].id);
  // a lone "Group" column still means the row (backwards compatible)
  assert.deepEqual(importer.guessMapping(["Group", "Label", "Date"]).row, 0);
  assert.equal(exporter.toCSV(doc, { delimiter: ",", bom: false, events: [] }), "Group,Row,Label,Start,End,Earliest start,Latest end,Tags,Color,Notes,Source\r\n");
});

test("exporter: cells that Excel would read as formulas are guarded and round-trip", () => {
  const doc = model.createDocument();
  model.addEvent(doc, { rowId: doc.rows[0].id, label: "=SUM(A1)", start: time.parse("-0500-03-01"), notes: "@home", tags: ["+1"] });
  const csv = exporter.toCSV(doc);
  assert.match(csv, /;'=SUM\(A1\);'-0500-03-01;/);
  assert.match(csv, /;'\+1;;'@home/);
  const doc2 = model.createDocument();
  const t = importer.parseCSV(csv);
  importer.apply(doc2, t, importer.guessMapping(t[0]), {});
  const e = doc2.events[0];
  assert.equal(e.label, "=SUM(A1)"); assert.equal(e.notes, "@home"); assert.deepEqual(e.tags, ["+1"]);
  assert.equal(e.start, time.parse("-0500-03-01"));
});

test("security: unsafe or prototype-named ids from a file are replaced and references remapped", () => {
  const X = '"><img src=x onerror=alert(1)>';
  const d = model.fromJSON({
    groups: [{ id: X + "g", name: "G" }],
    rows: [{ id: X + "r", name: "R", groupId: X + "g" }, { id: "constructor", name: "R2" }, { id: "__proto__", name: "R3" }],
    events: [{ id: X + "e", rowId: X + "r", label: "A", start: "2026-01-01" },
             { id: "ok_id-1", rowId: "constructor", label: "B", start: "2026-01-02", tags: ["constructor", "toString"] }],
    links: [{ id: X, from: X + "e", to: "ok_id-1" }],
    views: [{ id: X, name: "V", start: "2026-01-01", end: "2026-01-02" }],
    phases: [{ id: "<p>", time: "2026-01-01" }], spans: [{ id: "a b", start: "2026-01-01" }],
  });
  const ids = [].concat(d.groups, d.rows, d.events, d.links, d.views, d.phases, d.spans).map(x => x.id);
  ids.forEach(id => assert.match(id, /^[A-Za-z0-9_-]+$/));
  ["constructor", "__proto__"].forEach(bad => assert.ok(!ids.includes(bad)));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(d.rows[0].groupId, d.groups[0].id);          // membership kept
  assert.equal(d.events[0].rowId, d.rows[0].id);            // row reference remapped
  assert.equal(d.events[1].rowId, d.rows[1].id);            // "constructor" row remapped, not dangling
  assert.equal(d.events[1].id, "ok_id-1");                  // safe ids are kept
  assert.deepEqual(d.events[1].tags, ["constructor", "toString"]);
  assert.equal(d.links.length, 1);
  assert.deepEqual([d.links[0].from, d.links[0].to], [d.events[0].id, "ok_id-1"]);
});

test("security: importer handles row and group names that match Object.prototype keys", () => {
  const doc = model.createDocument();
  const res = importer.apply(doc, importer.parseCSV("Row;Group;Label;Start\nconstructor;toString;A;2026-01-01\n__proto__;;B;2026-01-02\n"), null, { hasHeader: true });
  assert.equal(res.added, 2);
  assert.deepEqual(doc.rows.map(r => r.name).sort(), ["__proto__", "constructor"]);
  assert.equal(doc.groups[0].name, "toString");
  doc.events.forEach(e => assert.ok(doc.rows.some(r => r.id === e.rowId)));
});

test("parse: two-digit years in DD.MM.YY follow Excel (00–29 = 20xx, 30–99 = 19xx)", () => {
  assert.equal(time.parse("15.12.26"), Date.UTC(2026, 11, 15));
  assert.equal(time.parse("1.3.29 9:05"), Date.UTC(2029, 2, 1, 9, 5));
  assert.equal(time.parse("01.03.30"), Date.UTC(1930, 2, 1));
  assert.equal(time.parse("31.12.99"), Date.UTC(1999, 11, 31));
  // leading zeros, ISO and signed years keep their literal year
  assert.equal(new Date(time.parse("15.12.0026")).getUTCFullYear(), 26);
  assert.equal(new Date(time.parse("0026-12-15")).getUTCFullYear(), 26);
  assert.equal(new Date(time.parse("15.12.-26")).getUTCFullYear(), -26);
  assert.equal(new Date(time.parse("15.12.126")).getUTCFullYear(), 126);
  assert.equal(importer.cellTime("01.03.26"), Date.UTC(2026, 2, 1), "imports too");
});

test("importer: whole-number Excel date serials are dates, not years", () => {
  assert.equal(importer.cellTime("45292"), Date.UTC(2024, 0, 1));
  assert.equal(importer.cellTime(45293), Date.UTC(2024, 0, 2));
  assert.equal(importer.cellTime("45292,5"), Date.UTC(2024, 0, 1, 12));
  assert.equal(importer.cellTime("9999"), Date.UTC(9999, 0, 1), "four digits stay a year");
  assert.equal(new Date(importer.cellTime("-45292")).getUTCFullYear(), -45292, "negative numbers are years");
  const doc = model.createDocument();
  importer.apply(doc, [["Label", "Start", "End"], ["A", "45292", "45293"]], importer.guessMapping(["Label", "Start", "End"]), { hasHeader: true });
  assert.equal(time.format(doc.events[0].start), "2024-01-01");
  assert.equal(time.format(doc.events[0].end), "2024-01-02");
});

test("model: a span opacity that is not a number gets the default, not NaN", () => {
  const doc = model.fromJSON({ rows: [{ id: "r" }], events: [], spans: [
    { start: "2026", end: "2027", opacity: "abc" }, { start: "2026", end: "2027", opacity: "0.5" },
    { start: "2026", end: "2027", opacity: 7 }, { start: "2026", end: "2027" }] });
  assert.deepEqual(doc.spans.map(s => s.opacity), [0.18, 0.5, 1, 0.18]);
  const again = model.toJSON(model.fromJSON(model.toJSON(doc)));
  assert.equal(again, model.toJSON(doc), "stable round trip");
});

test("model: optional lists of the wrong type in a file are ignored, not an error", () => {
  const doc = model.fromJSON({ rows: [{ id: "r", name: "R" }], events: [{ rowId: "r", start: "2026" }],
    groups: {}, phases: "x", spans: 3, links: { a: 1 }, views: true });
  assert.equal(doc.events.length, 1);
  for (const k of ["groups", "phases", "spans", "links", "views"]) assert.deepEqual(doc[k], [], k);
});

test("model: times stay inside the JS Date range (no NaN, nothing lost on save)", () => {
  const doc = model.createDocument();
  const r = doc.rows[0].id;
  const e = model.addEvent(doc, { rowId: r, start: time.MIN_T - 5e12, end: time.MAX_T + 1e15, startMin: -Infinity, endMax: Infinity });
  assert.equal(e.start, time.MIN_T);
  assert.equal(e.end, time.MAX_T);
  assert.equal(e.startMin, null, "a bound on the limit is no bound");
  assert.equal(e.endMax, null);
  model.update(doc, e.id, { end: NaN });
  assert.equal(e.end, null, "an unusable end makes a milestone, not NaN");
  const sp = model.addSpan(doc, { start: time.MAX_T + 1, end: time.MAX_T + 2 });
  assert.equal(sp.start, time.MAX_T);
  const ph = model.addPhase(doc, { time: time.MIN_T - 1 });
  assert.equal(ph.time, time.MIN_T);
  // shifts stop at the limits
  assert.equal(model.clampShift(0, time.MAX_T - 10, 100), 10);
  assert.equal(model.clampShift(time.MIN_T + 10, 0, -100), -10);
  assert.equal(model.clampShift(0, 1000, 50), 50);
  // the limits survive a round trip; a NaN time is written as null, never as "0NaN-…"
  const back = model.fromJSON(model.toJSON(doc));
  assert.equal(back.events[0].start, time.MIN_T);
  assert.equal(back.events[0].end, null);
  e.start = NaN;
  assert.doesNotMatch(model.toJSON(doc), /NaN/);
  // snapping near the end of time keeps a number
  assert.ok(isFinite(time.snap(time.MAX_T - 1000, "1y", time.DAY)));
  assert.ok(time.snap(time.MAX_T - 1000, "auto", 1e12) <= time.MAX_T);
  assert.equal(time.clamp(time.MAX_T * 2), time.MAX_T);
  assert.equal(time.clamp(null), null);
});

test("store: the undo history is bounded by document size", () => {
  const big = model.createDocument();
  for (let i = 0; i < 5000; i++) model.addEvent(big, { rowId: big.rows[0].id, start: i * 60000 });
  const s = new Store(big);
  for (let i = 0; i < 80; i++) s.change("edit " + i, d => { d.events[0].label = "x" + i; });
  const max = Math.floor(Store.ITEM_BUDGET / 5001);
  assert.ok(max >= Store.MIN_STEPS && max < 80);
  assert.equal(s._undo.length, max, "large documents keep fewer steps");
  assert.equal(s.undoLabel(), "edit 79");
  const small = new Store(model.createDocument());
  for (let i = 0; i < Store.LIMIT + 20; i++) small.change("e", d => { d.title = "t" + i; });
  assert.equal(small._undo.length, Store.LIMIT, "small documents keep the full history");
  while (small.undo());
  assert.equal(small.doc.title, "t19");
});

test("fileio: recovered copies survive new autosaves until restored or discarded", () => {
  const mem = new Map();
  globalThis.localStorage = {
    getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k)
  };
  vm.runInThisContext(fs.readFileSync(path.join(root, "js/core/fileio.js"), "utf8"), { filename: "fileio.js" });
  const fileio = globalThis.TL.fileio;
  const mk = title => { const d = model.createDocument(); d.title = title; model.addEvent(d, { rowId: d.rows[0].id, start: 0 }); return d; };
  // an autosave in the old format (indented file JSON inside a string) is still offered
  mem.set("timeline.autosave.v1", JSON.stringify({ savedAt: 1, name: "a.json", json: model.toJSON(mk("Old")) }));
  let recs = fileio.takeAutosaves();
  assert.deepEqual(recs.map(d => d.title), ["Old"]);
  assert.equal(recs[0]._autosave.name, "a.json");
  // new work is autosaved (compact) while the recovered copy stays
  assert.equal(fileio.autosave(mk("New work")), true);
  const v2 = mem.get("timeline.autosave.v2");
  assert.ok(!/\n/.test(v2) && JSON.parse(v2).doc.title === "New work");
  // another crash: both are offered, newest first
  recs = fileio.takeAutosaves();
  assert.deepEqual(recs.map(d => d.title), ["New work", "Old"]);
  fileio.dropRecovered(recs[1]);
  assert.deepEqual(fileio.takeAutosaves().map(d => d.title), ["New work"]);
  // a failing write (quota) leaves no stale older copy behind
  fileio.autosave(mk("Saved"));
  const set = localStorage.setItem;
  localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
  assert.equal(fileio.autosave(mk("Too big")), false);
  localStorage.setItem = set;
  assert.equal(mem.has("timeline.autosave.v2"), false);
  delete globalThis.localStorage;
});

test("model: event source (URL or citation) is one line of text from a string only", () => {
  const doc = model.createDocument();
  const r = doc.rows[0].id;
  const e = model.addEvent(doc, { rowId: r, start: 0 });
  assert.equal(e.source, "", "default");
  model.update(doc, e.id, { source: "  Kennedy Library,\n\tExComm tapes\u0000 (1962)  " });
  assert.equal(e.source, "Kennedy Library, ExComm tapes (1962)", "control characters become one space, trimmed");
  model.update(doc, e.id, { source: { toString() { return "x"; } } });
  assert.equal(e.source, "", "objects are dropped, not stringified");
  model.update(doc, e.id, { source: "y".repeat(5000) });
  assert.equal(e.source.length, model.SOURCE_MAX);
  model.update(doc, e.id, { source: "a".repeat(model.SOURCE_MAX - 1) + "\u{1F4DA}" });
  assert.equal(e.source, "a".repeat(model.SOURCE_MAX - 1), "no half surrogate pair at the cut");

  model.update(doc, e.id, { source: "https://www.jfklibrary.org/learn/about-jfk/jfk-in-history/cuban-missile-crisis" });
  const f = model.addEvent(doc, { rowId: r, start: 1, notes: "n" });
  const back = model.fromJSON(model.toJSON(doc));
  assert.deepEqual(back.events.map(x => x.source), [e.source, ""], "round trip; empty source stays empty");
  assert.ok(JSON.parse(model.toJSON(doc)).events.every(x => typeof x.source === "string"), "always written, like notes");
  assert.equal(f.source, "");

  const file = JSON.parse(model.toJSON(doc));
  file.events[0].source = ["https://a.example"];
  file.events[1].source = 42;
  delete file.events[0].notes;
  const d2 = model.fromJSON(JSON.stringify(file));
  assert.deepEqual(d2.events.map(x => x.source), ["", ""], "non-strings from a file are ignored");
  delete file.events[0].source; delete file.events[1].source;
  assert.deepEqual(model.fromJSON(JSON.stringify(file)).events.map(x => x.source), ["", ""], "older files load");
  file.events[0].source = "<img src=x onerror=alert(1)>";
  assert.equal(model.fromJSON(JSON.stringify(file)).events[0].source, "<img src=x onerror=alert(1)>", "kept as text (escaped when shown)");
  assert.equal(model.duplicate(doc, [e.id]).length, 1);
  assert.equal(doc.events[doc.events.length - 1].source, e.source, "duplicates keep the source");
});

test("model: only http(s) sources become links", () => {
  assert.equal(model.sourceUrl("https://example.org/x?y=1#z"), "https://example.org/x?y=1#z");
  assert.equal(model.sourceUrl(" HTTP://Example.org "), "http://example.org/");
  for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd",
    "ftp://example.org", "//example.org", "example.org", "https://", "https://exa mple.org", "Kennedy Library, ExComm tapes",
    "java\nscript:alert(1)", "", null, 7, {}]) {
    assert.equal(model.sourceUrl(bad), null, String(bad));
  }
});

test("importer: Source/Quelle and variants map to the source", () => {
  const m = h => importer.guessMapping(h).source;
  assert.equal(m(["Start", "Label", "Source"]), 2);
  assert.equal(m(["Beginn", "Ereignis", "Quelle"]), 2);
  for (const h of ["Sources", "Quellen", "Reference", "Ref", "Ref.", "Referenz", "Beleg", "Belege", "Citation", "Nachweis", "URL", "Source URL"]) {
    assert.equal(m(["Start", h]), 1, h);
  }
  assert.equal(m(["Start", "Notes"]), -1);
  const t = importer.parseCSV("Beginn;Ereignis;Quelle\n1962-10-16;ExComm;\"Kennedy Library,\nExComm tapes\"\n1962-10-22;Rede;\n");
  const doc = model.createDocument();
  importer.apply(doc, t, null, {});
  assert.deepEqual(doc.events.map(e => e.source), ["Kennedy Library, ExComm tapes", ""]);
});
