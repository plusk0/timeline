// Unit tests for the DOM-free parts of the UI: marker band layout, drag-frozen lane layout,
// link routing, saved-view jump animation path, minimap mapping, presentation text scale, display
// settings (size derivation, times on labels), search/tag filter, row groups (summary rows, drops),
// uncertainty geometry and table sorting. Text width is stubbed (6.5 px per character) instead of measured on a canvas.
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
for (const f of ["js/core/time.js", "js/core/model.js", "js/ui/layout.js", "js/ui/render.js",
  "js/ui/views.js", "js/ui/minimap.js", "js/ui/present.js"]) {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), "utf8"), { filename: f });
}
const { time, model, layout, render, views, minimap, present } = globalThis.TL;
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

// ---- saved views: jump animation ---------------------------------------------------------------
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, (msg || "") + ` ${a} vs ${b}`);

test("views: ease-in-out is symmetric and hits the endpoints", () => {
  assert.equal(views.ease(0), 0);
  assert.equal(views.ease(1), 1);
  close(views.ease(0.5), 0.5, 1e-12);
  for (const t of [0.1, 0.3, 0.45]) close(views.ease(t) + views.ease(1 - t), 1, 1e-12);
  assert.ok(views.ease(0.1) < 0.1 && views.ease(0.9) > 0.9, "slow in, slow out");
});

test("views: zoom path starts and ends exactly on the two ranges", () => {
  const a = { start: 0, end: 10 * H }, b = { start: 50 * H, end: 52 * H };
  const p = views.zoomPath(a, b);
  assert.deepEqual(p.at(0), a);
  assert.deepEqual(p.at(1), b);
  const m = p.at(0.5);
  assert.ok(m.end > m.start && isFinite(m.start) && isFinite(m.end));
});

test("views: a pure zoom runs in log space around a fixed centre", () => {
  const a = { start: -500 * H, end: 500 * H }, b = { start: -H, end: H };   // 500x zoom in
  const p = views.zoomPath(a, b);
  for (const t of [0.25, 0.5, 0.75]) {
    const r = p.at(t), w = r.end - r.start;
    close((r.start + r.end) / 2, 0, 1e-6 * H, "centre stays");
    close(Math.log(w), Math.log(1000 * H) + t * (Math.log(2 * H) - Math.log(1000 * H)), 1e-9, "log-linear span");
  }
});

test("views: a long pan zooms out on the way and moves the centre monotonically", () => {
  const w = 10 * H, a = { start: 0, end: w }, b = { start: 200 * H, end: 200 * H + w };
  const p = views.zoomPath(a, b);
  let last = -Infinity;
  for (let i = 1; i < 20; i++) {
    const r = p.at(i / 20), c = (r.start + r.end) / 2;
    assert.ok(c > last, "centre moves forward");
    last = c;
  }
  const mid = p.at(0.5);
  assert.ok(mid.end - mid.start > 2 * w, "zoomed out in the middle");
  close((mid.start + mid.end) / 2, 105 * H, 1e-6 * H, "symmetric path passes the midpoint");
});

test("views: extreme ranges (minutes to millennia) stay finite", () => {
  const Y = 365.25 * time.DAY;
  const a = { start: 0, end: 60000 }, b = { start: -3000 * Y, end: 2000 * Y };
  for (const [x, y] of [[a, b], [b, a], [a, { start: 5000 * Y, end: 5000 * Y + 60000 }]]) {
    const p = views.zoomPath(x, y);
    assert.ok(isFinite(p.S) && p.S > 0);
    for (let i = 0; i <= 10; i++) {
      const r = p.at(i / 10);
      assert.ok(isFinite(r.start) && isFinite(r.end) && r.end > r.start, JSON.stringify(r));
    }
  }
  assert.equal(views.duration(0), 500);
  assert.equal(views.duration(100), 750);
});

test("views: range text is compact and drops the clock for long ranges", () => {
  const t = Date.UTC(1962, 9, 14, 6, 30);
  assert.equal(views.rangeText(t, t + 10 * time.DAY), "14 – 24 Oct 1962");
  assert.equal(views.rangeText(t, t + 30 * time.DAY), "14 Oct – 13 Nov 1962");
  assert.equal(views.rangeText(t, Date.UTC(1963, 1, 2)), "14 Oct 1962 – 2 Feb 1963");
  assert.equal(views.rangeText(t, t + 3 * H), "14 Oct 1962 06:30 – 09:30");
  assert.equal(views.rangeText(Date.UTC(1962, 9, 14), Date.UTC(1962, 9, 15, 12)), "14 Oct 1962 00:00 – 15 Oct 1962 12:00");
  assert.equal(views.rangeText(Date.UTC(-500, 0, 1), Date.UTC(-300, 0, 1)), "1 Jan -500 – 1 Jan -300");
});

// ---- minimap ------------------------------------------------------------------------------------
test("minimap: domain covers events, phases, spans and saved views, padded", () => {
  const doc = model.createDocument();
  assert.equal(minimap.domain(doc), null, "empty document");
  model.addEvent(doc, { rowId: doc.rows[0].id, start: 10 * H, end: 20 * H });
  let d = minimap.domain(doc);
  close(d.start, 10 * H - 0.3 * H, 1);
  close(d.end, 20 * H + 0.3 * H, 1);
  model.addView(doc, { start: 0, end: 40 * H });
  d = minimap.domain(doc);
  assert.ok(d.start < 0 && d.end > 40 * H);
  const one = model.createDocument();
  model.addPhase(one, { time: 5 * H });
  d = minimap.domain(one);
  assert.ok(d.end - d.start > 2 * time.DAY, "a single moment still gets a range");
});

test("minimap: x <-> time mapping and frame hit testing", () => {
  const sc = minimap.scale({ start: 100, end: 1100 }, 500);   // 2 ms per px
  assert.equal(sc.msPerPx, 2);
  assert.equal(sc.xOf(100), 0);
  assert.equal(sc.xOf(1100), 500);
  assert.equal(sc.tOf(250), 600);
  for (const x of [0, 37.5, 499]) close(sc.xOf(sc.tOf(x)), x, 1e-9);
  // frame from 100 to 200 px
  assert.equal(minimap.hitFrame(100, 200, 50), "out");
  assert.equal(minimap.hitFrame(100, 200, 97), "l", "a little outside the left edge");
  assert.equal(minimap.hitFrame(100, 200, 102), "l");
  assert.equal(minimap.hitFrame(100, 200, 150), "move");
  assert.equal(minimap.hitFrame(100, 200, 199), "r");
  assert.equal(minimap.hitFrame(100, 200, 204), "r");
  assert.equal(minimap.hitFrame(100, 200, 260), "out");
  // a very narrow frame can still be moved in the middle
  assert.equal(minimap.hitFrame(100, 106, 103), "move");
});

test("minimap: one band per row, at least 1 px high", () => {
  const b = minimap.bands(3, 15, 39);
  assert.deepEqual(b.map((x) => x.y), [15, 23, 31]);
  assert.ok(b.every((x) => x.h === 8));
  assert.ok(minimap.bands(200, 15, 39).every((x) => x.h === 1));
  assert.deepEqual(minimap.bands(0, 0, 10), []);
});

test("presentation: scale makes every screen look like (at least) 1280x720", () => {
  assert.equal(present.scaleFor(1024, 768), 1);
  assert.equal(present.scaleFor(1280, 720), 1);
  assert.equal(present.scaleFor(1920, 1080), 1.5);
  assert.equal(present.scaleFor(1920, 1200), 1.5);
  assert.equal(present.scaleFor(2560, 1440), 2);
  assert.equal(present.scaleFor(3840, 2160), 3);
  assert.equal(present.scaleFor(3440, 1440), 2, "ultra-wide: limited by the height");
  assert.equal(present.scaleFor(7680, 4320), 3, "capped");
});

test("minimap: density counts events per pixel column, moments 2 px wide", () => {
  const sc = minimap.scale({ start: 0, end: 100 }, 100);   // 1 ms per px
  const d = minimap.density([{ start: 10, end: 20 }, { start: 15, end: 30 }, { start: 50, end: null }, { start: -50, end: 5 }], sc, 100);
  assert.equal(d.length, 100);
  assert.equal(d[12], 1);
  assert.equal(d[17], 2);
  assert.equal(d[25], 1);
  assert.equal(d[49], 1); assert.equal(d[50], 1); assert.equal(d[51], 0);
  assert.equal(d[0], 1, "clipped at the left edge");
  assert.equal(d[99], 0);
});

test("minimap: crowded view markers are spread apart, in order, near their places", () => {
  const sp = minimap.spread;
  assert.deepEqual(sp([10, 100, 200], 16, 0, 300), [10, 100, 200], "room: unchanged");
  const a = sp([100, 100, 102], 16, 0, 300);
  assert.ok(a[1] - a[0] >= 16 - 1e-9 && a[2] - a[1] >= 16 - 1e-9, String(a));
  assert.ok(Math.abs((a[0] + a[1] + a[2]) / 3 - (100 + 100 + 102) / 3) < 1e-9, "centred on the mean");
  const b = sp([295, 290], 16, 8, 292);   // at the right edge, out of order
  assert.ok(b[1] < b[0] && b[0] <= 292 && b[0] - b[1] >= 16 - 1e-9, String(b));
  const c = sp([5, 6, 7, 8], 10, 8, 500);
  assert.equal(c[0], 8, "kept inside");
  assert.deepEqual(c.map((x) => x - 8), [0, 10, 20, 30]);
  assert.deepEqual(sp([], 10, 0, 10), []);
});

test("presentation fill: spare height is shared evenly, each row at most 2x its natural height", () => {
  const f = layout.fillHeights;
  assert.deepEqual(f([40, 40, 40], 120, 2), [40, 40, 40], "already full: unchanged");
  assert.deepEqual(f([40, 40, 40], 100, 2), [40, 40, 40], "overflowing: unchanged (scrolls as before)");
  assert.deepEqual(f([40, 40, 40], 180, 2), [60, 60, 60], "even share");
  assert.deepEqual(f([40, 40, 40], 1000, 2), [80, 80, 80], "capped at 2x");
  assert.deepEqual(f([40], 1000, 2), [80]);
  assert.deepEqual(f([], 500, 2), []);
  // even extra padding, not proportional; the small row is capped and hands its share on
  assert.deepEqual(f([40, 96], 200, 2), [72, 128]);
  assert.deepEqual(f([40, 96], 260, 2), [80, 180]);
  // integers that never exceed the space; the remainder goes to the top rows
  const h = f([40, 68, 40], 251, 2);
  assert.ok(h.every(Number.isInteger));
  assert.equal(h.reduce((a, b) => a + b, 0), 251);
  assert.deepEqual(h, [75, 102, 74]);
});

test("presentation fill: stretch keeps lane blocks centred and moves boxes along", () => {
  const doc = doc2();
  const [r1, r2] = doc.rows;
  const a = model.addEvent(doc, { rowId: r1.id, start: 0, end: 2 * H, label: "a" });
  const b = model.addEvent(doc, { rowId: r1.id, start: H, end: 3 * H, label: "b" });   // second lane
  const c = model.addEvent(doc, { rowId: r2.id, start: 0, end: null, label: "c" });
  const nat = layout.compute(doc, view);
  const lay = layout.stretch(layout.compute(doc, view), 1000, 2);
  assert.deepEqual(lay.rows.map(r => r.h), nat.rows.map(r => 2 * r.h));
  assert.equal(lay.height, 2 * nat.height);
  assert.equal(lay.rows[1].y, lay.rows[0].h);
  lay.rows.forEach((r, i) => {
    assert.equal(r.pad, (r.h - nat.rows[i].h) / 2);
  });
  for (const e of [a, b, c]) {
    const r = lay.rowById[e.rowId], r0 = nat.rowById[e.rowId], d = r.y + r.pad - r0.y;
    assert.equal(lay.boxes[e.id].y, nat.boxes[e.id].y + d);
    assert.equal(lay.boxes[e.id].cy, nat.boxes[e.id].cy + d);
    assert.equal(lay.boxes[e.id].h, nat.boxes[e.id].h, "bars keep their thickness");
  }
  assert.equal(lay.boxes[b.id].y - lay.boxes[a.id].y, layout.C.LANE_H, "lanes keep their spacing");
  assert.equal(layout.rowAt(lay, lay.rows[1].y + 1).row.id, r2.id, "hit-testing follows");
  // already full: nothing moves
  const full = layout.stretch(layout.compute(doc, view), nat.height - 5, 2);
  assert.deepEqual(full.rows.map(r => [r.y, r.h, r.pad]), nat.rows.map(r => [r.y, r.h, 0]));
});

test("presentation fill: a basis (target heights of a jump) keeps the caps steady while lanes change", () => {
  const f = layout.fillHeights;
  // caps measured against the basis instead of the natural heights
  assert.deepEqual(f([40, 96], 1000, 3, [96, 96]), [232, 288]);
  assert.deepEqual(f([40, 68], 1000, 3, [54, null]), [148, 204], "missing basis entries fall back to the natural height");
  // a lane appearing in a capped row: without a basis the row jumps by 3 lane heights, with one by one
  assert.equal(f([68, 68], 1000, 3)[0] - f([40, 68], 1000, 3)[0], 3 * layout.C.LANE_H);
  assert.equal(f([68, 68], 1000, 3, [68, 68])[0] - f([40, 68], 1000, 3, [68, 68])[0], layout.C.LANE_H);
  // never more than the space there is
  for (const nat of [[40, 68], [68, 68], [96, 40]]) {
    assert.ok(f(nat, 300, 3, [68, 68]).reduce((a, b) => a + b, 0) <= 300);
  }
  // when the basis equals the natural heights nothing changes
  assert.deepEqual(f([40, 96, 68], 700, 3, [40, 96, 68]), f([40, 96, 68], 700, 3));
  // stretch passes it on
  const doc = doc2();
  model.addEvent(doc, { rowId: doc.rows[0].id, start: 0, end: H, label: "a" });
  const nat = layout.compute(doc, view).rows.map(r => r.h);
  const lay = layout.stretch(layout.compute(doc, view), 1000, 3, nat.map(h => h + layout.C.LANE_H));
  assert.deepEqual(lay.rows.map(r => r.h), nat.map(h => h + 2 * (h + layout.C.LANE_H)));
});

// ---- display settings ---------------------------------------------------------------------------
test("display settings: default sizes are the classic ones; text size and density scale them", () => {
  const def = layout.metrics(model.defaultSettings());
  assert.deepEqual([def.LABEL_SIZE, def.BAR_H, def.LANE_H, def.ROW_PAD, def.AXIS_MAJOR, def.AXIS_MINOR, def.BAND, def.SPAN_TIER, def.PHASE_TIER, def.LANE_GAP],
    [12.5, 20, 28, 6, 24, 22, 22, 18, 19, 10]);
  assert.deepEqual(layout.metrics(null), def, "missing settings = defaults");
  const sizes = model.SETTINGS.textSize.map((t) => layout.metrics({ textSize: t, density: "normal" }));
  for (let i = 1; i < sizes.length; i++) {
    assert.ok(sizes[i].LABEL_SIZE > sizes[i - 1].LABEL_SIZE && sizes[i].LANE_H > sizes[i - 1].LANE_H);
    // axis text follows, but changes less than the labels
    assert.ok(sizes[i].MINOR_SIZE > sizes[i - 1].MINOR_SIZE);
    assert.ok(Math.abs(sizes[i].MINOR_SIZE / 11.5 - 1) <= Math.abs(sizes[i].LABEL_SIZE / 12.5 - 1) + 0.01);
  }
  const dens = model.SETTINGS.density.map((d) => layout.metrics({ textSize: "m", density: d }));
  assert.ok(dens[0].LANE_H < dens[1].LANE_H && dens[1].LANE_H < dens[2].LANE_H);
  assert.ok(dens[0].ROW_PAD < dens[1].ROW_PAD && dens[1].ROW_PAD < dens[2].ROW_PAD);
  assert.ok(dens.every((m) => m.BAR_H === 20), "bars follow the text size only");
  // every combination: the text fits its bar, the bar its lane, the moment diamond its bar
  for (const t of model.SETTINGS.textSize) for (const d of model.SETTINGS.density) {
    const m = layout.metrics({ textSize: t, density: d });
    assert.ok(m.LABEL_SIZE <= m.BAR_H - 5, t + "/" + d + ": label fits the bar");
    assert.ok(m.BAR_H + 4 <= m.LANE_H, t + "/" + d + ": gap between lanes");
    assert.ok(2 * (m.DIAMOND + 1) <= m.BAR_H + 1, t + "/" + d + ": diamond");
    assert.equal(m.LABEL_FONT, m.LABEL_SIZE + "px " + layout.C.FONT_FAMILY);
  }
});

test("display settings: compute applies the document's settings to the shared sizes", () => {
  const doc = doc2();
  model.addEvent(doc, { rowId: doc.rows[0].id, start: 0, end: 2 * H, label: "a" });
  const normal = layout.compute(doc, view);
  model.setSettings(doc, { textSize: "xl", density: "roomy" });
  const big = layout.compute(doc, view);
  assert.equal(layout.C.LABEL_SIZE, layout.metrics(doc.settings).LABEL_SIZE);
  assert.ok(big.height > normal.height && big.topH > normal.topH);
  const box = big.boxes[doc.events[0].id];
  assert.equal(box.h, layout.C.BAR_H);
  assert.equal(box.labelW, 1 * 6.5, "measured with the stubbed canvas");
  model.setSettings(doc, model.defaultSettings());
  assert.equal(layout.compute(doc, view).height, normal.height, "back to the defaults");
});

test("display settings: label times follow the zoom (clock, day, month, year)", () => {
  const t = (s) => time.parse(s), lt = layout.labelTime, D = time.DAY, Y = 365.25 * D;
  const ev = { start: t("1962-10-16 08:00"), end: t("1962-10-16 09:30") };
  assert.equal(lt(ev, "off", D), "");
  assert.equal(lt(ev, "start", D), "08:00");
  assert.equal(lt(ev, "range", D), "08:00–09:30");
  assert.equal(lt({ start: t("1962-10-16 22:00"), end: t("1962-10-17 01:30") }, "range", D), "22:00–01:30", "short ranges across midnight keep the clock");
  assert.equal(lt({ start: ev.start, end: null }, "range", D), "08:00", "moment: one value");
  assert.equal(lt(ev, "range", 20 * D), "16 Oct", "days visible: date, same day once");
  assert.equal(lt({ start: t("1962-10-16"), end: t("1962-10-22") }, "range", D), "16–22 Oct", "whole days: dates even when zoomed in");
  assert.equal(lt({ start: t("1962-10-16 11:50"), end: t("1962-10-22 19:00") }, "range", D), "16–22 Oct", "24 h or more: dates, not misleading hours");
  assert.equal(lt({ start: t("1962-09-30"), end: t("1962-10-02") }, "range", 20 * D), "30 Sep–2 Oct");
  assert.equal(lt({ start: t("1962-10-16"), end: t("1962-12-02") }, "range", 3 * Y), "Oct–Dec 1962");
  assert.equal(lt({ start: t("1962-10-16"), end: t("1963-01-02") }, "range", 3 * Y), "Oct 1962–Jan 1963");
  assert.equal(lt({ start: t("1962-10-16"), end: t("1965-01-02") }, "range", 100 * Y), "1962–1965");
  assert.equal(lt({ start: t("1962-10-16"), end: t("1962-11-02") }, "range", 100 * Y), "1962");
  assert.equal(lt({ start: t("-0500-03-01"), end: null }, "start", 1000 * Y), "-500");
});

test("display settings: label times are part of the label (measured, stacked, marked for muting)", () => {
  const doc = model.createDocument();
  const r = doc.rows[0].id;
  const a = model.addEvent(doc, { rowId: r, start: 0, end: H / 2, label: "a" });
  const b = model.addEvent(doc, { rowId: r, start: 2 * H, end: 3 * H, label: "b" });
  model.addEvent(doc, { rowId: r, start: 4 * H, end: 5 * H, label: "" });
  const plain = layout.compute(doc, view);
  assert.equal(plain.rowById[r].lanes, 1);
  model.setSettings(doc, { labelTimes: "range" });
  const lay = layout.compute(doc, view);
  const ba = lay.boxes[a.id];
  assert.equal(ba.text, "00:00–00:30 a");
  assert.equal(ba.timeLen, "00:00–00:30".length);
  assert.equal(ba.labelW, ba.text.length * 6.5);
  assert.equal(lay.boxes[doc.events[2].id].text, "", "no label, no time");
  // the longer outside label of `a` now reaches into `b`, which moves to a second lane
  assert.equal(lay.rowById[r].lanes, 2);
  assert.notEqual(lay.boxes[a.id].lane, lay.boxes[b.id].lane);
  model.setSettings(doc, model.defaultSettings());
  layout.compute(doc, view);
});

test("presentation: the text setting multiplies the automatic scale, within limits", () => {
  assert.equal(present.scaleFor(1920, 1080, 1), 1.5);
  assert.equal(present.scaleFor(1920, 1080, 1.25), 1.9);   // 1.875 rounded to 0.05
  assert.equal(present.scaleFor(1920, 1080, 0.8), 1.2);
  assert.equal(present.scaleFor(1280, 720, 0.8), 0.8);
  assert.equal(present.scaleFor(3840, 2160, 1.5), 4, "capped");
  assert.equal(present.scaleFor(1920, 1080, undefined), 1.5);
});

test("label times: a label that fits its bar stays inside, the time follows the bar", () => {
  const doc = doc2();
  const [r1, r2] = doc.rows;
  // 80 px bar: "ExComm" (39 px) fits, "00:00–02:00 ExComm" (117 px) does not
  const a = model.addEvent(doc, { rowId: r1.id, start: 0, end: 2 * H, label: "ExComm" });
  const b = model.addEvent(doc, { rowId: r1.id, start: 2.5 * H, end: 3 * H, label: "" });
  const c = model.addEvent(doc, { rowId: r2.id, start: 10 * H, end: 12 * H, label: "far" });
  model.setSettings(doc, { labelTimes: "range" });
  const lay = layout.compute(doc, view);
  const A = lay.boxes[a.id], C = layout.C;
  assert.equal(A.inside, true);
  assert.equal(A.text, "ExComm");
  assert.equal(A.timeLen, 0, "nothing to mute inside");
  assert.equal(A.after, "00:00–02:00");
  assert.equal(A.afterX, A.x1 + C.LABEL_GAP);
  assert.equal(layout.rightEdge(A), A.afterX + A.after.length * 6.5);
  assert.equal(A.right, layout.rightEdge(A));
  // the time occupies the lane: the next event (starting 20 px after the bar) moves down a lane
  assert.notEqual(lay.boxes[b.id].lane, A.lane);
  // a link leaves through the bottom edge instead of crossing the time
  const r = render.routeLink(A, lay.boxes[c.id], view.width);
  const p0 = r.d.match(/-?[\d.]+/g).map(Number);
  assert.ok(Math.abs(p0[1] - (A.y + A.h)) < 0.2, "starts at the bottom edge: " + r.d);
  // a label that does not fit even alone goes outside with its time in front, as before
  model.update(doc, a.id, { label: "ExComm deliberations of the crisis" });
  const B = layout.compute(doc, view).boxes[a.id];
  assert.equal(B.inside, false);
  assert.equal(B.after, "");
  assert.equal(B.text, "00:00–02:00 ExComm deliberations of the crisis");
  model.setSettings(doc, model.defaultSettings());
  layout.compute(doc, view);
});

test("label times: odd cases (very short events, negative years)", () => {
  const t = (s) => time.parse(s), lt = layout.labelTime, D = time.DAY, Y = 365.25 * D;
  const s = t("1962-10-16 08:00");
  assert.equal(lt({ start: s, end: s + 20000 }, "range", D), "08:00", "under a minute: one clock time");
  assert.equal(lt({ start: s, end: s + 60000 }, "range", D), "08:00–08:01");
  assert.equal(lt({ start: t("-0500-03-01"), end: t("-0400-01-01") }, "range", 1000 * Y), "-500 – -400", "spaced dash between negative years");
  assert.equal(lt({ start: t("-0044-03-15"), end: t("-0044-05-01") }, "range", 3 * Y), "Mar – May -44");
  assert.equal(lt({ start: t("1962-12-30"), end: t("1963-01-02") }, "range", 20 * D), "30 Dec–2 Jan", "across a year boundary");
});

test("row header width: fits the longest name, within a minimum and a text-size dependent maximum", () => {
  const doc = model.createDocument();
  assert.equal(layout.headerWidth(doc, 196), 196, "short names keep the minimum");
  doc.rows[0].name = "x".repeat(40);                                   // 260 px stubbed
  assert.equal(layout.headerWidth(doc, 196), 260 + layout.HEADER_CHROME);
  assert.equal(layout.headerWidth(doc, 196, 250), 250, "limited (share of the window)");
  assert.equal(layout.headerWidth(doc, 196, 100), 196, "never below the minimum");
  doc.rows[0].name = "x".repeat(80);
  assert.equal(layout.headerWidth(doc, 196), 320, "capped at text size M");
  model.setSettings(doc, { textSize: "xl" });
  assert.equal(layout.headerWidth(doc, 196), Math.round(320 * 1.3), "the cap grows with the text");
  model.setSettings(doc, model.defaultSettings());
  layout.compute(doc, view);
});

test("render: lines below outside labels are cut (phase lines, grid), inside labels need no cut", () => {
  const doc = model.createDocument();
  const r = doc.rows[0].id;
  const ev = model.addEvent(doc, { rowId: r, start: 0, end: H / 4, label: "a long outside label" });
  model.addPhase(doc, { time: H, label: "P" });
  const ctx = (live) => { const lay = layout.compute(doc, view); return { doc, lay, view, height: lay.height, sel: new Set(), live }; };
  let svg = render.body(ctx(false));
  assert.match(svg, /<clipPath id="tlLabelGapsExport"><path clip-rule="evenodd" d="M-10 -10H1010V[\d.]+H-10ZM[^"]+Z"\/><\/clipPath>/);
  assert.match(svg, /data-kind="phase"[^]*?<line [^>]*clip-path="url\(#tlLabelGapsExport\)"/, "phase line is cut");
  assert.match(render.body(ctx(true)), /id="tlLabelGaps"/, "live view uses its own id (print puts both in one page)");
  model.update(doc, ev.id, { label: "in", end: 4 * H });
  svg = render.body(ctx(false));
  assert.doesNotMatch(svg, /clipPath|clip-path/, "only inside labels: nothing to cut");
});

// ---- search / tag filter, groups, uncertainty, table ----------------------------------------------
for (const f of ["js/ui/filter.js", "js/ui/table.js", "js/ui/interact.js", "js/ui/inspector.js"]) {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), "utf8"), { filename: f });
}
const { filter, table, interact, inspector } = globalThis.TL;

/** A document with a group (2 rows) and an ungrouped row, tags and uncertainty. */
function groupedDoc() {
  const doc = model.createDocument();
  const [a] = doc.rows;
  a.name = "Kremlin";
  const b = model.addRow(doc, { name: "Presidium" });
  const c = model.addRow(doc, { name: "United Nations" });
  const g = model.addGroup(doc, { name: "Moscow" }, [a.id, b.id]);
  const e1 = model.addEvent(doc, { rowId: a.id, start: 0, end: 2 * H, label: "First letter", tags: ["Diplomacy"], notes: "Long and emotional",
    source: "Kennedy Library, ExComm tapes" });
  const e2 = model.addEvent(doc, { rowId: b.id, start: H, end: null, label: "Session", tags: ["Military", "Diplomacy"] });
  const e3 = model.addEvent(doc, { rowId: c.id, start: 3 * H, end: 4 * H, label: "Appeal für Frieden", tags: [] });
  return { doc, rows: [a, b, c], g, ev: [e1, e2, e3] };
}

test("filter: words must all occur (label, notes, source, tags, row, group), accents and case ignored", () => {
  const { doc, ev } = groupedDoc();
  assert.equal(filter.matcher(doc, { q: "  ", tags: [] }), null, "inactive filter: no matcher");
  assert.equal(filter.active({ q: "", tags: [] }), false);
  const m = (q, tags) => ev.map(filter.matcher(doc, { q, tags: tags || [] }));
  assert.deepEqual(m("letter"), [true, false, false], "label");
  assert.deepEqual(m("EMOTIONAL"), [true, false, false], "notes, case");
  assert.deepEqual(m("excomm"), [true, false, false], "source");
  assert.deepEqual(m("military"), [false, true, false], "tag text");
  assert.deepEqual(m("presidium"), [false, true, false], "row name");
  assert.deepEqual(m("moscow"), [true, true, false], "group name");
  assert.deepEqual(m("fur"), [false, false, true], "accents folded (für)");
  assert.deepEqual(m("moscow letter"), [true, false, false], "all words (AND)");
  assert.deepEqual(m("", ["diplomacy"]), [true, true, false], "tags: any of, case-insensitive");
  assert.deepEqual(m("", ["Military", "Nope"]), [false, true, false]);
  assert.deepEqual(m("session", ["Diplomacy"]), [false, true, false], "text and tags combine (AND)");
  assert.deepEqual(filter.tagCounts(doc), [{ tag: "Diplomacy", n: 2 }, { tag: "Military", n: 1 }]);
});

test("filter in the layout: hide leaves events out (lanes close up), dim marks them", () => {
  const { doc, ev } = groupedDoc();
  const match = filter.matcher(doc, { q: "letter", tags: [] });
  const hidden = layout.compute(doc, view, { filter: { match, hide: true } });
  assert.deepEqual(Object.keys(hidden.boxes), [ev[0].id]);
  const dim = layout.compute(doc, view, { filter: { match, hide: false } });
  assert.deepEqual(ev.map(e => dim.boxes[e.id].dim), [false, true, true]);
  const svg = render.body({ doc, lay: dim, view, height: dim.height, sel: new Set(), live: false });
  assert.equal((svg.match(new RegExp('data-kind="event" opacity="' + render.DIM + '"', "g")) || []).length, 2, "dimmed events are drawn faintly");
});

test("groups: expanded group = header band + member rows; collapsed = one summary row", () => {
  const { doc, rows, g, ev } = groupedDoc();
  let lay = layout.compute(doc, view);
  assert.deepEqual(lay.slots.map(s => s.kind), ["band", "row", "row", "row"]);
  assert.equal(lay.slots[0].h, layout.C.GROUP_H);
  assert.equal(lay.rows[0].group, g, "member rows know their group");
  assert.equal(lay.rows[2].group, null);
  assert.equal(lay.rows[0].y, layout.C.GROUP_H);
  model.update(doc, g.id, { collapsed: true });
  lay = layout.compute(doc, view);
  assert.deepEqual(lay.slots.map(s => s.kind), ["summary", "row"]);
  assert.deepEqual(lay.rows.map(r => r.row.id), [rows[2].id], "rows of a collapsed group get no row slot");
  assert.equal(lay.summaryByRow[rows[0].id], lay.slots[0]);
  const sm = lay.slots[0];
  for (const e of [ev[0], ev[1]]) {
    const b = lay.boxes[e.id];
    assert.ok(b.mini && b.slot === 0 && b.text === "", "member events are small, unlabelled marks in the summary");
    assert.ok(b.y >= sm.y && b.y + b.h <= sm.y + sm.h);
  }
  assert.ok(sm.h >= layout.C.LANE_H + 2 * layout.C.ROW_PAD, "at least as tall as a one-lane row");
  assert.equal(layout.slotAt(lay, sm.y + 1), sm);
  assert.equal(layout.rowAt(lay, sm.y + sm.h + 1).row.id, rows[2].id);
});

test("groups: the summary row stacks into at most three lanes, overflow shares lanes", () => {
  const doc = model.createDocument();
  const r = doc.rows[0];
  const g = model.addGroup(doc, { name: "G", collapsed: true }, [r.id]);
  for (let i = 0; i < 6; i++) model.addEvent(doc, { rowId: r.id, start: i * 60000, end: 5 * H, label: "e" + i });
  const lay = layout.compute(doc, view);
  const sm = lay.slots[0], lanes = Object.values(lay.boxes).map(b => b.lane);
  assert.equal(sm.kind, "summary");
  assert.equal(sm.lanes, 3);
  assert.ok(lanes.every(l => l >= 0 && l < 3));
  assert.equal(sm.h, Math.max(layout.C.LANE_H + 2 * layout.C.ROW_PAD, 2 * layout.C.ROW_PAD + 3 * layout.C.MINI_LANE));
  assert.ok(g.collapsed);
});

test("groups: presentation stretch keeps header bands at their height", () => {
  const { doc } = groupedDoc();
  const nat = layout.compute(doc, view);
  const lay = layout.stretch(layout.compute(doc, view), 1000, 2);
  assert.equal(lay.slots[0].h, nat.slots[0].h, "band keeps its height");
  assert.deepEqual(lay.rows.map(r => r.h), nat.rows.map(r => 2 * r.h), "rows grow as before");
  assert.equal(lay.rows[0].y, lay.slots[0].h);
  assert.equal(layout.stretchable(lay).length, 3);
});

test("uncertainty: tails reach from the earliest start and to the latest end; they count for lanes, labels stay at the bar", () => {
  const doc = model.createDocument();
  const r = doc.rows[0].id;
  const a = model.addEvent(doc, { rowId: r, start: 4 * H, end: 6 * H, label: "a", startMin: 2 * H, endMax: 9 * H });
  const m = model.addEvent(doc, { rowId: r, start: 12 * H, end: null, label: "m", startMin: 11 * H, endMax: 14 * H });
  let lay = layout.compute(doc, view);
  const ba = lay.boxes[a.id], bm = lay.boxes[m.id];
  assert.equal(ba.ux0, 80); assert.equal(ba.x0, 160); assert.equal(ba.x1, 240); assert.equal(ba.ux1, 360);
  assert.equal(ba.occ0, 80, "the tail counts from the earliest start");
  assert.equal(ba.occ1, 360, "and to the latest end (beyond the outside label)");
  assert.equal(ba.labelX, ba.inside ? ba.x0 + layout.C.LABEL_PAD + 2 : ba.x1 + layout.C.LABEL_GAP, "label positioned from the solid bar");
  assert.equal(bm.ux0, 440); assert.equal(bm.ux1, 560);
  assert.equal(ba.lane, 0); assert.equal(bm.lane, 0);
  // an event that only overlaps a's latest-end tail goes to the next lane
  const c = model.addEvent(doc, { rowId: r, start: 7 * H, end: 7.5 * H, label: "" });
  lay = layout.compute(doc, view);
  assert.equal(lay.boxes[c.id].lane, 1);
  // ... and an event whose earliest start reaches back into another goes below it too
  model.update(doc, c.id, { start: 10 * H, end: 10.5 * H, startMin: 5 * H });
  lay = layout.compute(doc, view);
  assert.equal(lay.boxes[c.id].lane, 1);
  model.update(doc, c.id, { startMin: null });
  lay = layout.compute(doc, view);
  assert.equal(lay.boxes[c.id].lane, 0, "without the tail it fits in lane 0");
  // drawn as fading gradients (export ids differ from the live ones)
  const svg = render.body({ doc, lay, view, height: lay.height, sel: new Set(), live: false });
  assert.match(svg, /<linearGradient id="tlFadeX[0-9a-f]{6}L"/);
  assert.match(svg, /<linearGradient id="tlFadeX[0-9a-f]{6}R"/);
  assert.match(render.timeTip(a), /Starts between .+ and .+\nEnds between .+ and .+/);
  assert.match(render.timeTip(m), /Between .+ and .+/);
});

test("uncertainty: label times get ≈ when the shown time is uncertain", () => {
  const ev = { start: 0, end: H, startMin: null, endMax: 2 * H };
  assert.equal(layout.isApprox(ev, "start"), false, "start mode: only an uncertain start counts");
  assert.equal(layout.isApprox(ev, "range"), true);
  assert.equal(layout.isApprox({ start: 0, end: null, startMin: null, endMax: H }, "start"), true, "milestone: either bound");
  assert.equal(layout.isApprox(ev, "off"), false);
  const doc = model.createDocument();
  const e = model.addEvent(doc, { rowId: doc.rows[0].id, start: Date.UTC(1962, 9, 16), end: null, label: "x", startMin: Date.UTC(1962, 9, 14) });
  model.setSettings(doc, { labelTimes: "start" });
  const lay = layout.compute(doc, { start: Date.UTC(1962, 9, 1), msPerPx: 30 * time.DAY / 1000, width: 1000 });
  assert.equal(lay.boxes[e.id].text, "≈16 Oct x");
  assert.equal(lay.boxes[e.id].timeLen, 7, "the mark is muted with the time");
  model.setSettings(doc, model.defaultSettings());
  layout.compute(doc, view);
});

test("render: links inside one collapsed group are not drawn; links leaving it attach to the summary row", () => {
  const { doc, g, ev } = groupedDoc();
  model.addLink(doc, ev[0].id, ev[1].id);
  const out = model.addLink(doc, ev[1].id, ev[2].id);
  model.update(doc, g.id, { collapsed: true });
  const lay = layout.compute(doc, view);
  const svg = render.body({ doc, lay, view, height: lay.height, sel: new Set(), live: false });
  assert.equal((svg.match(/data-kind="link"/g) || []).length, 1);
  assert.ok(svg.includes('data-id="' + out.id + '" data-kind="link"'));
  const hd = render.headers({ doc, lay, view, height: lay.height }, 200);
  assert.ok(hd.includes(">Moscow<") && hd.includes(">2<"), "export header shows the group and its row count");
});

test("row drag: drop targets join, leave and keep groups contiguous", () => {
  const { doc, rows, g } = groupedDoc();
  const lay = layout.compute(doc, view);
  const [band, r0, r1, r2] = lay.slots;
  // lower half of the band: first in the group
  let t = interact.rowDropTarget(lay, band.y + band.h - 1, r2.row.id);
  assert.deepEqual([t.before, t.groupId], [rows[0].id, g.id]);
  // upper half of the band: before the group, ungrouped
  t = interact.rowDropTarget(lay, band.y + 1, r2.row.id);
  assert.deepEqual([t.before, t.groupId], [rows[0].id, null]);
  // lower half of the group's last row: end of the group
  t = interact.rowDropTarget(lay, r1.y + r1.h - 1, r2.row.id);
  assert.deepEqual([t.before, t.groupId], [rows[2].id, g.id]);
  const d = JSON.parse(JSON.stringify(doc));
  interact.applyRowDrop(d, rows[2].id, t);
  assert.deepEqual(d.rows.map(r => r.name), ["Kremlin", "Presidium", "United Nations"]);
  assert.deepEqual(d.rows.map(r => r.groupId), [g.id, g.id, g.id]);
  // a member dropped below the ungrouped row leaves the group
  t = interact.rowDropTarget(lay, r2.y + r2.h - 1, r0.row.id);
  assert.deepEqual([t.before, t.groupId], [null, null]);
  const d2 = JSON.parse(JSON.stringify(doc));
  interact.applyRowDrop(d2, rows[0].id, t);
  assert.deepEqual(d2.rows.map(r => r.name), ["Presidium", "United Nations", "Kremlin"]);
  assert.deepEqual(model.blocks(d2).map(b => b.group ? b.group.name : b.rows[0].name), ["Moscow", "United Nations", "Kremlin"]);
});

test("table: display order, sorting by column (empty text last), uncertainty text", () => {
  const { doc, ev } = groupedDoc();
  const ids = (k, dir) => table.ordered(doc, doc.events, k, dir).map(e => e.id);
  assert.deepEqual(ids(null, 1), [ev[0].id, ev[1].id, ev[2].id], "rows in order, then start");
  assert.deepEqual(ids("start", -1), [ev[2].id, ev[1].id, ev[0].id]);
  assert.deepEqual(ids("label", 1), [ev[2].id, ev[0].id, ev[1].id]);
  assert.deepEqual(ids("notes", -1)[0], ev[0].id);
  assert.deepEqual(ids("notes", 1)[0], ev[0].id, "empty notes sort last in both directions");
  assert.deepEqual(ids("source", -1)[0], ev[0].id, "empty sources sort last");
  assert.deepEqual(ids("dur", 1)[0], ev[1].id, "milestones have the shortest duration");
  assert.equal(table.uncText({ start: 2 * time.DAY, end: 3 * time.DAY, startMin: 0, endMax: 3 * time.DAY + 6 * H }), "−2 d / +6 h");
  assert.equal(table.uncText({ start: 0, end: null, startMin: null, endMax: null }), "");
});

test("typed start/end edits keep the uncertainty bounds at their distance (as edge drags do)", () => {
  const D = time.DAY;
  const ev = { start: 10 * D, end: 12 * D, startMin: 9 * D, endMax: 13 * D };
  // start typed before the earliest start: the bound moves along instead of being dropped
  assert.deepEqual(inspector.editStart(ev, 5 * D), { start: 5 * D, startMin: 4 * D, endMax: 13 * D });
  // start typed after the end: the event moves, both bounds with it
  assert.deepEqual(inspector.editStart(ev, 20 * D), { start: 20 * D, end: 22 * D, startMin: 19 * D, endMax: 23 * D });
  assert.deepEqual(inspector.editEnd(ev, 15 * D), { end: 15 * D, startMin: 9 * D, endMax: 16 * D });
  // end cleared (milestone): the latest time keeps its distance from the moment
  assert.deepEqual(inspector.editEnd(ev, null), { end: null, startMin: 9 * D, endMax: 11 * D });
  // certain events and spans get no bounds
  assert.deepEqual(inspector.editStart({ start: 0, end: D }, 2 * D), { start: 2 * D, end: 3 * D });
  const doc = model.createDocument();
  const e = model.addEvent(doc, { rowId: doc.rows[0].id, start: ev.start, end: ev.end, startMin: ev.startMin, endMax: ev.endMax });
  model.update(doc, e.id, inspector.editStart(e, 5 * D));
  assert.equal(e.startMin, 4 * D, "the model keeps the moved bound");
});

test("render: collapsed summary marks are solid; uncertainty handles are brackets, never on a bar edge", () => {
  const { doc, g, ev } = groupedDoc();
  model.update(doc, g.id, { collapsed: true });
  let lay = layout.compute(doc, view);
  let svg = render.body({ doc, lay, view, height: lay.height, sel: new Set(), live: true });
  const mini = lay.boxes[ev[0].id];
  assert.ok(mini.mini && mini.h === layout.C.MINI_BAR);
  assert.doesNotMatch(svg.split('data-id="' + ev[0].id + '"')[1].split("</g>")[0], /opacity=/, "collapsed marks are not faded");
  model.update(doc, g.id, { collapsed: false });
  const e = model.addEvent(doc, { rowId: doc.rows[2].id, label: "", start: 10 * H, end: 14 * H, startMin: 6 * H, endMax: 14 * H + 60000 });
  lay = layout.compute(doc, view);
  svg = render.body({ doc, lay, view, height: lay.height, sel: new Set([e.id]), live: true, handleFor: e.id });
  assert.match(svg, /data-part="umin"/, "a handle at the earliest start");
  assert.doesNotMatch(svg, /data-part="umax"/, "no handle on top of the right edge (a 1 min tail)");
});

test("typed edits that move an event stop at the ends of the representable time range", () => {
  const D = time.DAY;
  // end typed before the start near the earliest time: moves back only as far as the limit, keeps the duration
  const ev = { start: time.MIN_T + 10 * D, end: time.MIN_T + 30 * D, startMin: time.MIN_T + 9 * D, endMax: null };
  const p = inspector.editEnd(ev, time.MIN_T + 5 * D);
  assert.equal(p.startMin, time.MIN_T);
  assert.equal(p.end - p.start, 20 * D);
  assert.equal(p.start - p.startMin, D);
  // start typed after the end near the latest time
  const q = inspector.editStart({ start: 0, end: 100 * D }, time.MAX_T - D);
  assert.equal(q.end, time.MAX_T);
  assert.equal(q.end - q.start, 100 * D);
});

test("search Enter: steps through the matches in time order, wrapping; Shift+Enter goes back", () => {
  const evs = [{ id: "c", start: 30 }, { id: "a", start: 10 }, { id: "b", start: 10 }, { id: "d", start: 50 }];
  const step = (cur, dir) => { const e = filter.stepMatch(evs, cur, dir); return e && e.id; };
  assert.equal(step(null, 1), "a", "nothing selected: the first match");
  assert.equal(step(null, -1), "d", "Shift+Enter with nothing selected: the last match");
  assert.equal(step(evs[1], 1), "b", "same start: by id");
  assert.equal(step(evs[2], 1), "c");
  assert.equal(step(evs[3], 1), "a", "wraps around at the end");
  assert.equal(step(evs[1], -1), "d", "and at the start");
  assert.equal(step({ id: "x", start: 40 }, 1), "d", "from an event that does not match: the next one after it");
  assert.equal(step({ id: "x", start: 40 }, -1), "c");
  assert.equal(step({ id: "x", start: 60 }, 1), "a");
  assert.equal(filter.stepMatch([], null, 1), null);
});

test("render: links and the link handle carry tooltips in the live view, not in exports", () => {
  const doc = doc2();
  const [r1, r2] = doc.rows;
  const a = model.addEvent(doc, { rowId: r1.id, start: 0, end: 2 * H, label: "Cause" });
  const b = model.addEvent(doc, { rowId: r2.id, start: 5 * H, end: 6 * H, label: "Effect <1>" });
  const l = model.addLink(doc, a.id, b.id);
  model.update(doc, l.id, { label: "leads to" });
  const lay = layout.compute(doc, view);
  const ctx = (live) => ({ doc, lay, view, height: lay.height, sel: new Set([a.id]), live, handleFor: live ? a.id : null });
  const svg = render.body(ctx(true));
  assert.ok(svg.includes("<title>Cause → Effect &lt;1&gt;\nleads to</title>"), "link: from → to and its label, escaped");
  assert.match(svg, /class="link-handle">[^]*?<title>Drag to another event to link<\/title><\/g>/);
  assert.doesNotMatch(render.body(ctx(false)), /→|Drag to another/, "exports stay without them");
});
