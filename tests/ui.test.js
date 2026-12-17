// Unit tests for the DOM-free parts of the UI: marker band layout, drag-frozen lane layout,
// link routing. Text width is stubbed (6.5 px per character) instead of measured on a canvas.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
globalThis.window = globalThis;
globalThis.document = {
  createElement: () => ({ getContext: () => ({ font: "", measureText: (t) => ({ width: t.length * 6.5 }) }) })
};
for (const f of ["js/core/time.js", "js/core/model.js", "js/ui/layout.js", "js/ui/render.js"]) {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), "utf8"), { filename: f });
}
const { time, model, layout, render } = globalThis.TL;
const H = time.HOUR;
const view = { start: 0, msPerPx: H / 40, width: 1000 };   // 40 px per hour

function doc2() {
  const doc = model.createDocument();
  model.addRow(doc, { name: "Second" });
  return doc;
}

test("marker band: spans stack by time overlap, phases get their own sub-row", () => {
  const doc = model.createDocument();
  assert.equal(layout.markers(doc).h, layout.C.BAND, "empty band keeps the minimum height");
  const a = model.addSpan(doc, { start: 0, end: 10 * H });
  const b = model.addSpan(doc, { start: 5 * H, end: 20 * H });
  const c = model.addSpan(doc, { start: 10 * H, end: 12 * H });   // touches a: may share its sub-row
  const m = layout.markers(doc);
  assert.equal(m.spanLanes, 2);
  assert.deepEqual([m.spanLane[a.id], m.spanLane[b.id], m.spanLane[c.id]], [0, 1, 0]);
  model.addPhase(doc, { time: 3 * H, label: "P" });
  const m2 = layout.markers(doc);
  assert.equal(m2.phaseY, m2.spanY + 2 * layout.C.SPAN_TIER);
  assert.ok(m2.h >= m2.phaseY + layout.C.PHASE_TIER);
  const lay = layout.compute(doc, view);
  assert.equal(lay.topH, layout.C.AXIS_MAJOR + layout.C.AXIS_MINOR + m2.h);
});

test("drag layout: rows keep their height, dragged events float", () => {
  const doc = doc2();
  const [r1, r2] = doc.rows;
  const e1 = model.addEvent(doc, { rowId: r1.id, start: 0, end: 2 * H, label: "a" });
  const e2 = model.addEvent(doc, { rowId: r1.id, start: H, end: 3 * H, label: "b" });
  model.addEvent(doc, { rowId: r2.id, start: 0, end: 2 * H, label: "c" });
  const before = layout.compute(doc, view);
  assert.equal(before.rowById[r1.id].lanes, 2);
  const rowH = {};
  before.rows.forEach(r => { rowH[r.row.id] = r.h; });
  // move e2 into row 2 on top of "c": without freezing, row 1 would shrink and row 2 grow
  e2.rowId = r2.id;
  const drag = { float: { [e2.id]: true }, lanes: { [e2.id]: before.boxes[e2.id].lane }, rowH };
  const during = layout.compute(doc, view, { drag });
  assert.deepEqual(during.rows.map(r => r.h), before.rows.map(r => r.h));
  assert.equal(during.boxes[e2.id].floating, true);
  assert.equal(during.boxes[e2.id].lane, 0, "lane clamped to the target row's lanes");
  assert.equal(during.boxes[e1.id].lane, 0);
  const after = layout.compute(doc, view);
  assert.equal(after.rowById[r1.id].lanes, 1);
  assert.equal(after.rowById[r2.id].lanes, 2);
});

function routed(setup) {
  const doc = doc2();
  const [r1, r2] = doc.rows;
  const [a, b] = setup(doc, r1, r2);
  const lay = layout.compute(doc, view);
  const r = render.routeLink(lay.boxes[a.id], lay.boxes[b.id], view.width);
  assert.ok(!/NaN|Infinity/.test(r.d + r.head), "finite path");
  return { r, A: lay.boxes[a.id], B: lay.boxes[b.id] };
}
// the arrow head is "M base1 L tip L base2 Z"; returns tip and direction (base -> tip)
function head(r) {
  const p = r.head.match(/-?[\d.]+/g).map(Number);
  return { tip: [p[2], p[3]], dir: [Math.sign(Math.round(p[2] - (p[0] + p[4]) / 2)), Math.sign(Math.round(p[3] - (p[1] + p[5]) / 2))] };
}

test("link routing: forward with room enters the target from the left", () => {
  const { r, B } = routed((d, r1, r2) => [
    model.addEvent(d, { rowId: r1.id, start: 0, end: 2 * H, label: "x" }),
    model.addEvent(d, { rowId: r2.id, start: 4 * H, end: 6 * H, label: "y" })]);
  const h = head(r);
  assert.deepEqual(h.dir, [1, 0]);
  assert.ok(Math.abs(h.tip[0] - (B.x0 - 1)) < 0.2 && Math.abs(h.tip[1] - B.cy) < 0.2);
});

test("link routing: touching/overlapping targets get a vertical arrow, no loop", () => {
  for (const [s2, e2] of [[2, 3], [1, 3]]) {   // touching, overlapping
    const { r, A, B } = routed((d, r1, r2) => [
      model.addEvent(d, { rowId: r1.id, start: 0, end: 2 * H, label: "ExComm deliberations" }),
      model.addEvent(d, { rowId: r2.id, start: s2 * H, end: e2 * H, label: "TV" })]);
    const h = head(r);
    assert.deepEqual(h.dir, [0, 1], "arrow points down into the target");
    assert.ok(Math.abs(h.tip[1] - B.y) < 0.2, "ends on the target's top edge");
    assert.ok(h.tip[0] >= B.x0 && h.tip[0] <= B.x1);
    // the path never leaves the horizontal range spanned by both bars (no detour/loop)
    const xs = r.d.match(/-?[\d.]+/g).map(Number).filter((_, i) => i % 2 === 0);
    assert.ok(Math.min(...xs) >= A.x0 - 0.5 && Math.max(...xs) <= Math.max(A.x1, B.x1) + 0.5, r.d);
  }
});

test("link routing: an outside label is never crossed; same-lane links hop over", () => {
  const { r, A } = routed((d, r1) => [
    model.addEvent(d, { rowId: r1.id, start: 0, end: H / 4, label: "short with outside label" }),
    model.addEvent(d, { rowId: r1.id, start: 8 * H, end: 9 * H, label: "z" })]);
  assert.equal(A.inside, false);
  const ys = r.d.match(/-?[\d.]+/g).map(Number).filter((_, i) => i % 2 === 1);
  assert.ok(Math.max(...ys) <= A.y + 0.01, "stays above the label line: " + r.d);
  assert.deepEqual(head(r).dir, [0, 1]);
});
