/* TL.layout — geometry: time<->px mapping, text measurement, lane stacking per row.
 *
 * Lane stacking is done in screen pixels (not in time), because a label drawn to the right of a
 * short bar occupies space too: an event "occupies" [x0, x1 + label] and the next event in the same
 * lane must start after that. So lanes depend on the zoom level, which is what keeps labels apart.
 */
(function () {
  var TL = window.TL = window.TL || {};

  var FONT_FAMILY = '"Segoe UI", "Segoe UI Variable Text", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';

  var C = {
    FONT_FAMILY: FONT_FAMILY,
    LABEL_FONT: '12.5px ' + FONT_FAMILY,
    LABEL_SIZE: 12.5,
    HEADER_W: 196,      // minimum live row header column (CSS --header-w); see headerWidth()
    AXIS_MAJOR: 24,     // dark ruler tier
    AXIS_MINOR: 22,     // light tick tier
    BAND: 22,           // minimum height of the marker band (span bars, phase flags)
    SPAN_TIER: 18,      // one sub-row of span bars in the marker band
    PHASE_TIER: 19,     // the sub-row of phase flags (below the spans, next to the rows)
    LANE_H: 28,         // height of one sub-lane
    BAR_H: 20,          // height of an event bar
    ROW_PAD: 6,         // vertical padding inside a row
    LABEL_PAD: 6,       // padding of a label inside a bar
    LABEL_GAP: 6,       // distance of an outside label from the bar/diamond
    LANE_GAP: 10,       // minimum horizontal gap between occupants of a lane
    DIAMOND: 7,         // half-diagonal of a moment diamond
    MIN_BAR_W: 3
  };
  C.TOP_H = C.AXIS_MAJOR + C.AXIS_MINOR + C.BAND;   // minimum; the real value is lay.topH

  // ---- display settings → sizes ----------------------------------------------------------------
  /* doc.settings.textSize scales all timeline text; bars grow with the text so labels still fit.
   * doc.settings.density scales the vertical gaps (between lanes, row padding) and the horizontal gap
   * between lane occupants. Axis text grows a little less than the labels (it is a ruler, not content). */
  var TEXT_SCALE = { s: 0.9, m: 1, l: 1.15, xl: 1.3 };
  var DENSITY_SCALE = { compact: 0.8, normal: 1, roomy: 1.25 };
  function r1(v) { return Math.round(v * 10) / 10; }

  /** Pure: the size constants for a settings object (missing/invalid values = defaults). */
  function metrics(settings) {
    var st = settings || {};
    var t = TEXT_SCALE[st.textSize] || 1, d = DENSITY_SCALE[st.density] || 1;
    var a = 1 + (t - 1) * 0.6;                         // axis text: 60 % of the label growth
    var barH = Math.round(20 * t);
    var m = {
      TEXT_SCALE: t, DENSITY: d,
      LABEL_SIZE: r1(12.5 * t),
      HEADER_SIZE: r1(12.5 * t),
      BAND_SIZE: r1(11.5 * t),
      LINK_SIZE: r1(11 * t),
      MINOR_SIZE: r1(11.5 * a),
      MAJOR_SIZE: r1(12 * a),
      AXIS_MAJOR: Math.round(24 * a),
      AXIS_MINOR: Math.round(22 * a),
      BAND: Math.round(22 * t),
      SPAN_TIER: Math.round(18 * t),
      PHASE_TIER: Math.round(19 * t),
      BAR_H: barH,
      LANE_H: barH + Math.max(4, Math.round(8 * t * d)),
      ROW_PAD: Math.max(3, Math.round(6 * t * d)),
      LABEL_PAD: Math.round(6 * t),
      LABEL_GAP: Math.round(6 * t),
      LANE_GAP: Math.round(10 * t * d),
      DIAMOND: r1(barH * 0.35),
      GROUP_H: Math.round(24 * t),                       // header band of an expanded group
      MINI_BAR: Math.max(5, Math.round(7 * t)),          // summary row of a collapsed group
      MINI_LANE: Math.max(5, Math.round(7 * t)) + Math.max(4, Math.round(5 * t * d))
    };
    m.LABEL_FONT = m.LABEL_SIZE + 'px ' + FONT_FAMILY;
    m.TOP_H = m.AXIS_MAJOR + m.AXIS_MINOR + m.BAND;
    return m;
  }

  var appliedKey = null;
  /** Makes C follow the document's display settings (C is shared, so render/export see the same
   *  sizes). Cheap when nothing changed; clears the text measurement cache when the fonts change. */
  function useSettings(settings) {
    var st = settings || {};
    var key = (st.textSize || '') + '|' + (st.density || '');
    if (key === appliedKey) return C;
    appliedKey = key;
    Object.assign(C, metrics(st));
    if (cache) cache.clear();
    return C;
  }

  /** Keeps SVG coordinates of items that reach far outside the view in a range browsers draw
   *  reliably (at deep zoom a century-long bar can be 1e10 px wide). */
  function clampX(x, W) { return x < -2000 ? -2000 : x > W + 2000 ? W + 2000 : x; }

  // ---- text measurement (canvas, cached) ---------------------------------------------------
  var ctx2d = null, cache = new Map();
  function measure(text, font) {
    font = font || C.LABEL_FONT;
    var key = font + '\u0000' + text;
    var w = cache.get(key);
    if (w !== undefined) return w;
    if (!ctx2d) ctx2d = document.createElement('canvas').getContext('2d');
    ctx2d.font = font;
    w = ctx2d.measureText(text).width;
    if (cache.size > 20000) cache.clear();
    cache.set(key, w);
    return w;
  }

  /** Shortens `text` with an ellipsis so it fits into maxW px. */
  function fit(text, maxW, font) {
    if (measure(text, font) <= maxW) return text;
    var lo = 0, hi = text.length;
    while (lo < hi) {
      var mid = (lo + hi + 1) >> 1;
      if (measure(text.slice(0, mid) + '…', font) <= maxW) lo = mid; else hi = mid - 1;
    }
    return lo > 0 ? text.slice(0, lo) + '…' : '';
  }

  // ---- mapping ------------------------------------------------------------------------------
  function xOf(view, t) { return (t - view.start) / view.msPerPx; }
  function tOf(view, x) { return view.start + x * view.msPerPx; }

  /**
   * Marker band layout (zoom independent, so the band height does not jump while zooming):
   * spans are packed into sub-rows by time overlap, phase flags get their own sub-row below.
   * Returns { spanLane: {id: lane}, spanLanes, phases: bool, h, spanY, phaseY } (y relative to band top).
   */
  function markers(doc) {
    useSettings(doc.settings);
    var spans = doc.spans.slice().sort(function (a, b) { return a.start - b.start || b.end - a.end; });
    var ends = [], lane = {};
    spans.forEach(function (sp) {
      var i = 0;
      while (i < ends.length && ends[i] > sp.start) i++;
      ends[i] = Math.max(sp.end, sp.start);
      lane[sp.id] = i;
    });
    var hasP = doc.phases.length > 0;
    var inner = ends.length * C.SPAN_TIER + (hasP ? C.PHASE_TIER : 0);
    return {
      spanLane: lane, spanLanes: ends.length, phases: hasP,
      h: Math.max(C.BAND, 3 + inner + 1), spanY: 3, phaseY: 3 + ends.length * C.SPAN_TIER
    };
  }

  /**
   * Computes the full layout of the document for a view {start, msPerPx, width}.
   * Returns { rows, rowById, groups, slots, boxes, height, band: markers(doc), topH }:
   *  - slots: everything stacked vertically, in display order (TL.model.blocks): row slots
   *    { kind: 'row', row, index, y, h, lanes, pad, group }, the thin header band of an expanded
   *    group { kind: 'band', group, y, h, rows } and the summary row of a collapsed group
   *    { kind: 'summary', group, rows, y, h, lanes, pad };
   *  - rows / rowById: the row slots only (rows inside collapsed groups have none);
   *  - groups: the band and summary slots; summaryByRow: {rowId: summary slot} for collapsed rows.
   * box = { ev, row, rowIndex, slot, lane, moment, x0, x1, y, h, cy, inside, text, labelX, labelW,
   *         color, floating, dim, ux0, ux1 (uncertainty tail ends or null), occ0, occ1, mini }
   * Events in a collapsed group get small "mini" boxes in the group's summary row (no labels).
   *
   * opts.drag (during an event drag) = { float: {id: true}, lanes: {id: lane}, rowH: {rowId: px} }:
   * the dragged events do not take part in lane stacking (they float on top in their original lane)
   * and rows keep at least their height from the drag start, so nothing shifts under the pointer.
   * opts.filter = { match(ev) -> bool, hide }: events that do not match are left out (hide) or
   * marked dim (box.dim).
   */
  function compute(doc, view, opts) {
    useSettings(doc.settings);
    var drag = opts && opts.drag || null;
    var filter = opts && opts.filter || null;
    var times = doc.settings && doc.settings.labelTimes;
    var span = view.width * view.msPerPx;
    var rowsOut = [], rowById = {}, boxes = {}, slots = [], groupsOut = [], summaryByRow = {};
    var byRow = {}, rowIndex = {};
    doc.rows.forEach(function (r, i) { byRow[r.id] = []; rowIndex[r.id] = i; });
    doc.events.forEach(function (e) {
      if (!byRow[e.rowId]) return;
      if (filter && filter.hide && !filter.match(e)) return;
      byRow[e.rowId].push(e);
    });
    var dimmed = function (e) { return !!filter && !filter.hide && !filter.match(e); };
    var blocks = TL.model && TL.model.blocks && doc.groups ? TL.model.blocks(doc) : doc.rows.map(function (r) { return { group: null, rows: [r] }; });

    var y = 0;
    function layoutRow(row, group) {
      var ri = rowIndex[row.id], si = slots.length;
      var list = byRow[row.id].slice().sort(function (a, b) {
        return occStart(a) - occStart(b) || a.start - b.start || ((b.end == null ? a.start : b.end) - (a.end == null ? a.start : a.end)) || (a.id < b.id ? -1 : 1);
      });
      var laneEnds = []; // right-most occupied px per lane
      var floating = [];
      var items = list.map(function (ev) {
        var moment = ev.end == null;
        var name = ev.label || '';
        var tt = name && times && times !== 'off' ? labelTime(ev, times, span) : '';
        if (tt && isApprox(ev, times)) tt = APPROX + tt;
        var label = tt ? tt + ' ' + name : name;
        var lw = label ? measure(label) : 0;
        var b = { ev: ev, row: row, rowIndex: ri, slot: si, moment: moment, color: ev.color || row.color, labelW: lw, text: label, timeLen: tt.length,
          after: '', afterX: 0, afterW: 0, dim: dimmed(ev) };
        if (moment) {
          var x = xOf(view, ev.start);
          b.x0 = x - C.DIAMOND; b.x1 = x + C.DIAMOND; b.cx = x;
          b.inside = false;
          b.labelX = b.x1 + C.LABEL_GAP;
        } else {
          b.x0 = xOf(view, ev.start);
          b.x1 = Math.max(xOf(view, ev.end), b.x0 + C.MIN_BAR_W);
          var room = b.x1 - b.x0 - 2 * C.LABEL_PAD - 2;                  // text starts at x0 + PAD + 2
          b.inside = !!label && lw <= room;
          if (!b.inside && tt && measure(name) <= room) {
            // the label fits its bar, only the time does not: the label stays inside and the time
            // follows the bar (instead of the whole text moving out and leaving the bar empty)
            b.inside = true; b.text = name; b.labelW = measure(name); b.timeLen = 0;
            b.after = tt; b.afterW = measure(tt); b.afterX = b.x1 + C.LABEL_GAP;
          }
          b.labelX = b.inside ? b.x0 + C.LABEL_PAD + 2 : b.x1 + C.LABEL_GAP;
        }
        b.right = rightEdge(b);
        uncertainty(b, view);
        if (drag && drag.float[ev.id]) { b.floating = true; floating.push(b); return b; }
        // first lane whose last occupant ends before this one (including its uncertainty) starts
        var lane = 0;
        while (lane < laneEnds.length && laneEnds[lane] + C.LANE_GAP > b.occ0) lane++;
        laneEnds[lane] = b.occ1;
        b.lane = lane;
        return b;
      });
      var lanes = Math.max(1, laneEnds.length);
      if (drag && drag.rowH[row.id] != null) {
        lanes = Math.max(lanes, Math.round((drag.rowH[row.id] - 2 * C.ROW_PAD) / C.LANE_H));
      }
      floating.forEach(function (b) { b.lane = Math.max(0, Math.min(lanes - 1, drag.lanes[b.ev.id] || 0)); });
      var h = lanes * C.LANE_H + 2 * C.ROW_PAD;
      var rl = { kind: 'row', row: row, index: ri, slot: si, y: y, h: h, lanes: lanes, pad: 0, group: group || null };
      items.forEach(function (b) {
        b.y = y + C.ROW_PAD + b.lane * C.LANE_H + (C.LANE_H - C.BAR_H) / 2;
        b.h = C.BAR_H;
        b.cy = b.y + C.BAR_H / 2;
        boxes[b.ev.id] = b;
      });
      slots.push(rl);
      rowsOut.push(rl);
      rowById[row.id] = rl;
      y += h;
    }

    blocks.forEach(function (bl) {
      var g = bl.group;
      if (!g) { layoutRow(bl.rows[0], null); return; }
      if (g.collapsed) {
        var sm = summary(g, bl.rows, byRow, rowIndex, view, y, slots.length, dimmed);
        sm.boxes.forEach(function (b) { boxes[b.ev.id] = b; });
        delete sm.boxes;
        bl.rows.forEach(function (r) { summaryByRow[r.id] = sm; });
        slots.push(sm); groupsOut.push(sm);
        y += sm.h;
        return;
      }
      var band = { kind: 'band', group: g, rows: bl.rows, slot: slots.length, y: y, h: C.GROUP_H, pad: 0 };
      slots.push(band); groupsOut.push(band);
      y += band.h;
      bl.rows.forEach(function (r) { layoutRow(r, g); });
    });
    var band = markers(doc);
    return { rows: rowsOut, rowById: rowById, groups: groupsOut, slots: slots, summaryByRow: summaryByRow,
      boxes: boxes, height: y, band: band, topH: C.AXIS_MAJOR + C.AXIS_MINOR + band.h };
  }

  // ---- uncertainty ----------------------------------------------------------------------------
  /** Left end of what an event occupies in time (its earliest possible start). */
  function occStart(ev) { return ev.startMin != null ? Math.min(ev.startMin, ev.start) : ev.start; }
  /**
   * Uncertainty tails of a box (pure geometry, mutates b): ux0 = x of the earliest start (or null),
   * ux1 = x of the latest end (or null); occ0 / occ1 = horizontal extent that counts for lane
   * stacking (bar, label, time after the bar, and both tails). Labels keep their place at the bar.
   */
  function uncertainty(b, view) {
    var ev = b.ev;
    b.ux0 = ev.startMin != null && ev.startMin < ev.start ? xOf(view, ev.startMin) : null;
    var last = ev.end == null ? ev.start : ev.end;
    b.ux1 = ev.endMax != null && ev.endMax > last ? xOf(view, ev.endMax) : null;
    b.occ0 = b.ux0 != null ? Math.min(b.ux0, b.x0) : b.x0;
    b.occ1 = Math.max(b.right != null ? b.right : rightEdge(b), b.ux1 != null ? b.ux1 : -Infinity);
    return b;
  }
  /** Whether the time shown in front of a label is uncertain (then it gets the APPROX mark):
   *  "start" mode: the start (or a milestone) has an earliest bound; "range": either bound. */
  var APPROX = '≈';   // ≈
  function isApprox(ev, mode) {
    if (!mode || mode === 'off') return false;
    if (ev.startMin != null) return true;
    return (mode === 'range' || ev.end == null) && ev.endMax != null;
  }

  // ---- collapsed groups: summary row ----------------------------------------------------------
  var SUMMARY_LANES = 3;
  /**
   * Summary row of a collapsed group: every member event drawn small (thin bars, small diamonds,
   * no labels), packed by pixel overlap into at most SUMMARY_LANES lanes (crowded events share the
   * lane that frees up first). Returns the slot { kind: 'summary', group, rows, y, h, lanes, pad,
   * boxes: [mini boxes] }. Pure apart from text-free geometry.
   */
  function summary(group, rows, byRow, rowIndex, view, y, si, dimmed) {
    var list = [];
    rows.forEach(function (r) { byRow[r.id].forEach(function (e) { list.push({ ev: e, row: r }); }); });
    list.sort(function (a, b) { return a.ev.start - b.ev.start || (a.ev.id < b.ev.id ? -1 : 1); });
    var r = C.MINI_BAR / 2 + 2, ends = [], gap = 3, out = [];   // r: half width of a small diamond
    list.forEach(function (it) {
      var ev = it.ev, moment = ev.end == null, b;
      if (moment) {
        var x = xOf(view, ev.start);
        b = { x0: x - r, x1: x + r, cx: x };
      } else {
        var x0 = xOf(view, ev.start);
        b = { x0: x0, x1: Math.max(xOf(view, ev.end), x0 + 2) };
      }
      var lane = 0;
      while (lane < ends.length && ends[lane] + gap > b.x0) lane++;
      if (lane >= SUMMARY_LANES) {
        lane = 0;
        for (var k = 1; k < ends.length; k++) if (ends[k] < ends[lane]) lane = k;
      }
      ends[lane] = Math.max(ends[lane] == null ? -Infinity : ends[lane], b.x1);
      b.ev = ev; b.row = it.row; b.rowIndex = rowIndex[it.row.id]; b.slot = si; b.moment = moment; b.mini = true;
      b.color = ev.color || it.row.color; b.text = ''; b.labelW = 0; b.inside = true; b.after = ''; b.afterX = 0; b.afterW = 0;
      b.lane = lane; b.dim = dimmed(ev); b.right = b.x1; b.ux0 = b.ux1 = null; b.occ0 = b.x0; b.occ1 = b.x1;
      out.push(b);
    });
    var lanes = Math.max(1, ends.length);
    var h = Math.max(C.LANE_H + 2 * C.ROW_PAD, 2 * C.ROW_PAD + lanes * C.MINI_LANE);
    var top = y + Math.round((h - lanes * C.MINI_LANE) / 2);
    out.forEach(function (b) {
      b.y = top + b.lane * C.MINI_LANE + (C.MINI_LANE - C.MINI_BAR) / 2;
      b.h = C.MINI_BAR;
      b.cy = b.y + C.MINI_BAR / 2;
    });
    return { kind: 'summary', group: group, rows: rows, slot: si, y: y, h: h, lanes: lanes, pad: 0, boxes: out };
  }

  /**
   * Heights that fill `avail` px (presentation): the spare height is shared evenly between the rows
   * (equal extra padding reads calmer than extra space in proportion to the lanes), but no row gets
   * more extra than (maxF - 1) × its natural height; capped rows hand their share on to the others
   * ("water filling"). Rows that already fill the space keep their heights. Integers, sum <= avail.
   * `basis` (optional, px per row) replaces the natural heights as the measure of the caps: during an
   * animated jump it holds the target's heights, so a lane appearing on the way changes the row by
   * one lane height (as in the editor) instead of maxF lane heights.
   */
  function fillHeights(nat, avail, maxF, basis) {
    var total = 0, k = nat.length;
    nat.forEach(function (h) { total += h; });
    var spare = Math.floor(avail - total);
    if (!k || !(spare > 0)) return nat.slice();
    var cap = nat.map(function (h, i) { return Math.max(0, (basis && basis[i] != null ? basis[i] : h) * (maxF - 1)); });
    var order = cap.map(function (c, i) { return i; }).sort(function (a, b) { return cap[a] - cap[b]; });
    var left = spare, s = Infinity;
    for (var j = 0; j < order.length; j++) {
      var share = left / (order.length - j);
      if (cap[order[j]] >= share) { s = share; break; }
      left -= cap[order[j]];
    }
    var extra = cap.map(function (c) { return Math.floor(Math.min(c, s)); });
    var used = 0;
    extra.forEach(function (e) { used += e; });
    // hand the rounding remainder out one px at a time, top row first, as long as there is room
    for (var i = 0; used < spare && i < k; i++) {
      if (extra[i] + 1 <= cap[i]) { extra[i]++; used++; }
    }
    return nat.map(function (h, i) { return h + extra[i]; });
  }

  /** The slots that grow when the presentation fills the screen: rows and summary rows (group
   *  header bands keep their height). Their natural heights are what `basis` refers to. */
  function stretchable(lay) {
    return (lay.slots || lay.rows).filter(function (s) { return s.kind !== 'band'; });
  }

  /**
   * Presentation fill: stretches the rows of a computed layout so they fill `avail` px (see
   * fillHeights). Each row's lane block stays vertically centred in its taller row (r.pad = the
   * extra space above it); event boxes move along, lanes keep their spacing. Group header bands
   * keep their height. Mutates and returns lay.
   */
  function stretch(lay, avail, maxF, basis) {
    var slots = lay.slots || lay.rows, grow = stretchable(lay), fixed = 0;
    slots.forEach(function (s) { if (s.kind === 'band') fixed += s.h; });
    var hs = fillHeights(grow.map(function (r) { return r.h; }), avail - fixed, maxF || 3, basis);
    var y = 0, shift = [], gi = 0;
    slots.forEach(function (r, i) {
      var h = r.kind === 'band' ? r.h : hs[gi++];
      var pad = Math.floor((h - r.h) / 2);
      shift[i] = y - r.y + pad;
      r.y = y; r.h = h; r.pad = pad;
      y += r.h;
    });
    for (var id in lay.boxes) {
      var b = lay.boxes[id], d = shift[b.slot != null ? b.slot : b.rowIndex] || 0;
      b.y += d; b.cy += d;
    }
    lay.height = y;
    return lay;
  }

  /** Slot (row, group band or summary row) at body y, or null past the end / without rows. */
  function slotAt(lay, y) {
    var slots = lay.slots || lay.rows;
    for (var i = 0; i < slots.length; i++) if (y >= slots[i].y && y < slots[i].y + slots[i].h) return slots[i];
    return null;
  }

  /** Row layout at body y (clamped to first/last row), or null if there are no rows. */
  function rowAt(lay, y) {
    if (!lay.rows.length) return null;
    for (var i = 0; i < lay.rows.length; i++) {
      var r = lay.rows[i];
      if (y < r.y + r.h) return r;
    }
    return lay.rows[lay.rows.length - 1];
  }

  /** Right end of everything a box draws: the bar/diamond, an outside label, or the time after the
   *  bar. (Boxes built by hand, e.g. in tests, may lack `right`.) */
  function rightEdge(b) {
    if (b.after) return b.afterX + b.afterW;
    return b.inside || !b.text ? b.x1 : b.labelX + b.labelW;
  }

  // ---- row header column ----------------------------------------------------------------------
  var HEADER_CHROME = 34;   // colour chip, gaps and padding around the name (HTML header and export)
  var HEADER_MAX = 320;
  var GROUP_INDENT = 12;    // member rows of a group are indented by this much
  var GROUP_CHROME = 40;    // chevron + colour chip + count of a group header (beyond HEADER_CHROME)     // at text size M; scales with the text size
  /**
   * Width of the row header column: wide enough for the longest row name at the current text size,
   * at least `minW`, at most HEADER_MAX × text scale (and `limitW` when given, e.g. a share of the
   * window). Longer names are shortened with an ellipsis.
   */
  function headerWidth(doc, minW, limitW) {
    useSettings(doc.settings);
    var font = '600 ' + C.HEADER_SIZE + 'px ' + FONT_FAMILY, need = 0;
    doc.rows.forEach(function (r) { if (r.name) need = Math.max(need, measure(r.name, font) + (r.groupId ? GROUP_INDENT : 0)); });
    // group names sit after a chevron, a colour chip and before a row count
    (doc.groups || []).forEach(function (g) { if (g.name) need = Math.max(need, measure(g.name, font) + GROUP_CHROME); });
    var max = Math.round(HEADER_MAX * C.TEXT_SCALE);
    if (limitW > 0) max = Math.min(max, limitW);
    return Math.max(minW, Math.min(max, Math.ceil(need) + HEADER_CHROME));
  }

  // ---- times in labels ----------------------------------------------------------------------
  /**
   * Compact time text put in front of an event label (settings.labelTimes "start" / "range").
   * The precision follows what is visible, so the text stays short at every zoom level:
   *  - clock "08:00" / "08:00–09:30" / "22:00–01:30": the event has a time of day and less than 2 days
   *    are visible (a range of 24 h or more is shown with dates instead);
   *  - day "16 Oct" / "16–18 Oct" / "30 Sep–2 Oct": up to about a year visible, or whole days;
   *  - month "Oct 1962" / "Oct–Dec 1962": up to about 30 years visible;
   *  - year "1962" / "1962–1965": beyond that.
   * Moments (end null) and ranges that collapse to the same text show one value.
   */
  function labelTime(ev, mode, span) {
    if (!mode || mode === 'off' || ev.start == null || !isFinite(ev.start)) return '';
    var T = TL.time, DAY = T.DAY, M = T.MONTHS;
    var end = mode === 'range' && ev.end != null && ev.end > ev.start ? ev.end : null;
    var p = function (t) { var d = new Date(t); return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() }; };
    var a = p(ev.start), b = end != null ? p(end) : null;
    var clock = function (q) { return (q.h < 10 ? '0' : '') + q.h + ':' + (q.mi < 10 ? '0' : '') + q.mi; };
    var hasClock = a.h || a.mi || (b && (b.h || b.mi));
    var yr = String;   // astronomical years, as on the axis
    // a dash between negative years ("-500–-400") is hard to read: spaced then
    var dash = a.y < 0 || (b && b.y < 0) ? ' – ' : '–';
    var out;
    // a range of a day or more would read as hours of one day: it gets dates instead
    var multiDay = b && end - ev.start >= DAY;
    if (hasClock && span < 2 * DAY && !multiDay) {
      // very short events (under a minute) collapse to one clock time
      out = clock(a) + (b && clock(b) !== clock(a) ? '–' + clock(b) : '');
    } else if (span < 400 * DAY) {
      var dm = function (q) { return q.d + ' ' + M[q.mo]; };
      if (!b || (a.y === b.y && a.mo === b.mo && a.d === b.d)) out = dm(a);
      else if (a.y === b.y && a.mo === b.mo) out = a.d + dash + dm(b);
      else out = dm(a) + dash + dm(b);
    } else if (span < 30 * 365.25 * DAY) {
      var my = function (q) { return M[q.mo] + ' ' + yr(q.y); };
      if (!b || (a.y === b.y && a.mo === b.mo)) out = my(a);
      else if (a.y === b.y) out = M[a.mo] + dash + my(b);
      else out = my(a) + dash + my(b);
    } else {
      out = yr(a.y) + (b && b.y !== a.y ? dash + yr(b.y) : '');
    }
    return out;
  }

  // ---- colour helpers -----------------------------------------------------------------------
  function hexToRgb(h) {
    h = (h || TL.model.FALLBACK_COLOR).replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgbToHex(c) {
    return '#' + c.map(function (v) { v = Math.max(0, Math.min(255, Math.round(v))); return (v < 16 ? '0' : '') + v.toString(16); }).join('');
  }
  /** Mix colour a toward colour b by f (0..1). */
  function mix(a, b, f) {
    var x = hexToRgb(a), y = hexToRgb(b);
    return rgbToHex([x[0] + (y[0] - x[0]) * f, x[1] + (y[1] - x[1]) * f, x[2] + (y[2] - x[2]) * f]);
  }
  /** Relative luminance 0..1. */
  function luminance(hex) {
    var c = hexToRgb(hex).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  /** A darker shade of a colour for strokes/text on white (keeps very dark colours as they are). */
  function deepen(hex) {
    var l = luminance(hex);
    return l > 0.25 ? mix(hex, '#1e2b38', l > 0.5 ? 0.55 : 0.35) : hex;
  }

  useSettings(null);

  TL.layout = {
    C: C, metrics: metrics, slotAt: slotAt, stretchable: stretchable, uncertainty: uncertainty, isApprox: isApprox, APPROX: APPROX, summary: summary, GROUP_INDENT: GROUP_INDENT, useSettings: useSettings, labelTime: labelTime, rightEdge: rightEdge, headerWidth: headerWidth, HEADER_CHROME: HEADER_CHROME, measure: measure, fit: fit, xOf: xOf, tOf: tOf, compute: compute, fillHeights: fillHeights, stretch: stretch, rowAt: rowAt, markers: markers, clampX: clampX,
    color: { mix: mix, luminance: luminance, deepen: deepen, hexToRgb: hexToRgb }
  };
})();
