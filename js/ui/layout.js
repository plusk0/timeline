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
    HEADER_W: 196,      // live row header column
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
   * Returns { rows: [{row, index, y, h, lanes}], boxes: {id: box}, rowById: {id: rowLayout}, height,
   *           band: markers(doc), topH }
   * box = { ev, row, rowIndex, lane, moment, x0, x1, y, h, cy, inside, text, labelX, labelW, color, floating }
   *
   * opts.drag (during an event drag) = { float: {id: true}, lanes: {id: lane}, rowH: {rowId: px} }:
   * the dragged events do not take part in lane stacking (they float on top in their original lane)
   * and rows keep at least their height from the drag start, so nothing shifts under the pointer.
   */
  function compute(doc, view, opts) {
    var drag = opts && opts.drag || null;
    var rowsOut = [], rowById = {}, boxes = {};
    var byRow = {};
    doc.rows.forEach(function (r) { byRow[r.id] = []; });
    doc.events.forEach(function (e) { if (byRow[e.rowId]) byRow[e.rowId].push(e); });

    var y = 0;
    doc.rows.forEach(function (row, ri) {
      var list = byRow[row.id].slice().sort(function (a, b) {
        return a.start - b.start || ((b.end == null ? a.start : b.end) - (a.end == null ? a.start : a.end)) || (a.id < b.id ? -1 : 1);
      });
      var laneEnds = []; // right-most occupied px per lane
      var floating = [];
      var items = list.map(function (ev) {
        var moment = ev.end == null;
        var label = ev.label || '';
        var lw = label ? measure(label) : 0;
        var b = { ev: ev, row: row, rowIndex: ri, moment: moment, color: ev.color || row.color, labelW: lw, text: label };
        if (moment) {
          var x = xOf(view, ev.start);
          b.x0 = x - C.DIAMOND; b.x1 = x + C.DIAMOND; b.cx = x;
          b.inside = false;
          b.labelX = b.x1 + C.LABEL_GAP;
        } else {
          b.x0 = xOf(view, ev.start);
          b.x1 = Math.max(xOf(view, ev.end), b.x0 + C.MIN_BAR_W);
          b.inside = label && lw + 2 * C.LABEL_PAD + 2 <= b.x1 - b.x0;   // text starts at x0 + PAD + 2
          b.labelX = b.inside ? b.x0 + C.LABEL_PAD + 2 : b.x1 + C.LABEL_GAP;
        }
        if (drag && drag.float[ev.id]) { b.floating = true; floating.push(b); return b; }
        var occEnd = (b.inside || !label) ? b.x1 : b.labelX + lw;
        // first lane whose last occupant ends before this one starts
        var lane = 0;
        while (lane < laneEnds.length && laneEnds[lane] + C.LANE_GAP > b.x0) lane++;
        laneEnds[lane] = occEnd;
        b.lane = lane;
        return b;
      });
      var lanes = Math.max(1, laneEnds.length);
      if (drag && drag.rowH[row.id] != null) {
        lanes = Math.max(lanes, Math.round((drag.rowH[row.id] - 2 * C.ROW_PAD) / C.LANE_H));
      }
      floating.forEach(function (b) { b.lane = Math.max(0, Math.min(lanes - 1, drag.lanes[b.ev.id] || 0)); });
      var h = lanes * C.LANE_H + 2 * C.ROW_PAD;
      var rl = { row: row, index: ri, y: y, h: h, lanes: lanes, pad: 0 };
      items.forEach(function (b) {
        b.y = y + C.ROW_PAD + b.lane * C.LANE_H + (C.LANE_H - C.BAR_H) / 2;
        b.h = C.BAR_H;
        b.cy = b.y + C.BAR_H / 2;
        boxes[b.ev.id] = b;
      });
      rowsOut.push(rl);
      rowById[row.id] = rl;
      y += h;
    });
    var band = markers(doc);
    return { rows: rowsOut, rowById: rowById, boxes: boxes, height: y, band: band, topH: C.AXIS_MAJOR + C.AXIS_MINOR + band.h };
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

  /**
   * Presentation fill: stretches the rows of a computed layout so they fill `avail` px (see
   * fillHeights). Each row's lane block stays vertically centred in its taller row (r.pad = the
   * extra space above it); event boxes move along, lanes keep their spacing. Mutates and returns lay.
   */
  function stretch(lay, avail, maxF, basis) {
    var nat = lay.rows.map(function (r) { return r.h; });
    var hs = fillHeights(nat, avail, maxF || 3, basis);
    var y = 0, shift = [];
    lay.rows.forEach(function (r, i) {
      var pad = Math.floor((hs[i] - r.h) / 2);
      shift[i] = y - r.y + pad;
      r.y = y; r.h = hs[i]; r.pad = pad;
      y += r.h;
    });
    for (var id in lay.boxes) {
      var b = lay.boxes[id], d = shift[b.rowIndex] || 0;
      b.y += d; b.cy += d;
    }
    lay.height = y;
    return lay;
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

  // ---- colour helpers -----------------------------------------------------------------------
  function hexToRgb(h) {
    h = (h || '#888888').replace('#', '');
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

  TL.layout = {
    C: C, measure: measure, fit: fit, xOf: xOf, tOf: tOf, compute: compute, fillHeights: fillHeights, stretch: stretch, rowAt: rowAt, markers: markers, clampX: clampX,
    color: { mix: mix, luminance: luminance, deepen: deepen, hexToRgb: hexToRgb }
  };
})();
