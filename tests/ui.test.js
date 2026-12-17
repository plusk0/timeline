// Unit tests for the DOM-free parts of the UI: marker band layout, drag-frozen lane layout,
// link routing, saved-view jump animation path, minimap mapping, presentation text scale, display
// settings (size derivation, times on labels). Text width is stubbed (6.5 px per character) instead of measured on a canvas.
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
