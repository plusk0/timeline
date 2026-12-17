/* TL.render — pure functions that turn (doc, layout, view, selection) into SVG markup strings.
 *
 * The same functions draw the live view (main.js puts the strings into the #axis/#body <svg>s)
 * and the export (export.js composes them into one standalone <svg>). Everything is styled with
 * presentation attributes, so exported files need no external CSS. Interactive hooks are only
 * data-* attributes (data-id, data-part); they are harmless in exports.
 */
(function () {
  var TL = window.TL = window.TL || {};
  var L = TL.layout, C = L.C, col = L.color;

  var INK = '#1e2b38', MUTED = '#5d6a77', HAIR = '#dfe4e9', GRID = '#edf0f3', GRID_MAJOR = '#d9dfe5';
  var STRIPE = '#f8f9fb', ACCENT = '#1659c7', RULER = '#24323f';
  TL.render = { INK: INK, ACCENT: ACCENT };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function n(v) { return Math.round(v * 10) / 10; } // compact coordinates

  function timeTip(ev) {
    var f = TL.time.format;
    if (ev.end == null) return f(ev.start, 'short');
    return f(ev.start, 'short') + ' – ' + f(ev.end, 'short') + '  (' + TL.time.formatDuration(ev.end - ev.start) + ')';
  }

  function visibleTicks(view) {
    return TL.time.ticks(view.start, view.start + view.width * view.msPerPx, view.width, 64);
  }

  // ---- link routing -------------------------------------------------------------------------
  /* A link leaves the source at its end and enters the target at its start. Rules:
   *  - an outside label (or the time after the bar) sits right of the source, so the link leaves
   *    through the bottom/top edge (never across the label); otherwise it leaves through the right edge;
   *  - with room in front of the target it enters from the left (horizontal arrow);
   *  - if the target starts at, before or just after the source end (touching, overlapping,
   *    backward) it drops straight into the target's top/bottom edge (vertical arrow);
   *  - in the same lane it hops over the labels in between (forward) or under them (backward). */
  var AH = 7; // arrow head length
  function attachRange(b) {
    if (b.moment) return [b.cx, b.cx];
    var inset = Math.min(8, (b.x1 - b.x0) / 2);
    return [b.x0 + inset, b.x1 - inset];
  }
  function edgeY(b, bottom) {
    if (b.moment) return bottom ? b.cy + C.DIAMOND + 1 : b.cy - C.DIAMOND - 1;
    return bottom ? b.y + b.h : b.y;
  }
  function cubic(p0, p1, p2, p3) {
    return {
      d: 'M' + n(p0[0]) + ' ' + n(p0[1]) + 'C' + n(p1[0]) + ' ' + n(p1[1]) + ' ' + n(p2[0]) + ' ' + n(p2[1]) + ' ' + n(p3[0]) + ' ' + n(p3[1]),
      // point at t = 0.5 (control points weighted 1,3,3,1)
      mx: (p0[0] + 3 * p1[0] + 3 * p2[0] + p3[0]) / 8, my: (p0[1] + 3 * p1[1] + 3 * p2[1] + p3[1]) / 8
    };
  }
  function arrowHead(tx, ty, dx, dy) {
    var bx = tx - dx * AH, by = ty - dy * AH, px = -dy * 4, py = dx * 4;
    return 'M' + n(bx + px) + ' ' + n(by + py) + 'L' + n(tx) + ' ' + n(ty) + 'L' + n(bx - px) + ' ' + n(by - py) + 'Z';
  }
  function routeLink(a, b, W) {
    var cl = function (x) { return L.clampX(x, W); };
    var ar = attachRange(a), br = attachRange(b);
    var sideExit = !(L.rightEdge(a) > a.x1);               // right edge of the source is free
    var sx = cl(a.x1 + (a.moment ? 0 : 1)), sy = a.cy;
    var tx = cl(b.x0 - (b.moment ? 0 : 1)), ty = b.cy;
    var c, head, p0;
    if (Math.abs(b.cy - a.cy) >= 1) {
      var down = b.cy > a.cy, sgn = down ? 1 : -1;
      var vx = cl(ar[1]);                                    // vertical exit near the source end
      var x0 = sideExit ? sx : vx;
      if (tx - AH >= x0 + 14) {
        var ex = tx - AH;
        if (sideExit) {
          var dx = Math.max(12, (ex - sx) / 2);
          c = cubic([sx, sy], [sx + dx, sy], [ex - dx, ty], [ex, ty]);
        } else {
          p0 = [vx, edgeY(a, down)];
          c = cubic(p0, [vx, ty], [vx + (ex - vx) * 0.45, ty], [ex, ty]);
        }
        head = arrowHead(tx, ty, 1, 0);
      } else {
        var xs, xt;
        if (ar[0] <= br[1] && br[0] <= ar[1]) xs = xt = Math.min(ar[1], br[1]);   // overlap: straight drop
        else if (br[0] > ar[1]) { xs = ar[1]; xt = br[0]; }                     // just after the end
        else { xs = ar[0]; xt = br[1]; }                                         // entirely before: backward
        xs = cl(xs); xt = cl(xt);
        var y0 = edgeY(a, down), y1 = edgeY(b, !down), ey = y1 - sgn * AH;
        var mid = (y0 + ey) / 2;
        c = cubic([xs, y0], [xs, mid], [xt, mid], [xt, ey]);
        head = arrowHead(xt, y1, 0, sgn);
      }
    } else {
      var fwd = b.x0 >= a.x1;
      if (fwd && sideExit && tx - AH >= sx + 6) {
        c = cubic([sx, sy], [sx + 4, sy], [tx - AH - 4, ty], [tx - AH, ty]);
        head = arrowHead(tx, ty, 1, 0);
      } else {
        // hop over the labels (forward, arrow points down) or under them (backward, points up)
        var top = fwd, s2 = top ? -1 : 1;
        var hx0 = cl(fwd ? ar[1] : ar[0]), hx1 = cl(fwd ? br[0] : br[1]);
        var hy0 = edgeY(a, !top), hy1 = edgeY(b, !top), hey = hy1 + s2 * AH;
        var lift = s2 * Math.min(16, 9 + Math.abs(hx1 - hx0) * 0.02);
        c = cubic([hx0, hy0], [hx0, hy0 + lift * 1.4], [hx1, hey + lift], [hx1, hey]);
        head = arrowHead(hx1, hy1, 0, -s2);
      }
    }
    var xsAll = [sx, tx, a.x0, b.x1];
    return { d: c.d, head: head, mx: c.mx, my: c.my, minX: Math.min.apply(null, xsAll), maxX: Math.max.apply(null, xsAll) };
  }

  // ---- axis + marker band -------------------------------------------------------------------
  /** ctx: {doc, view, sel, live, lay}. Draws ruler (major), ticks (minor) and the marker band. */
  function axis(ctx) {
    var view = ctx.view, W = view.width, out = [];
    var tk = visibleTicks(view);
    var band = ctx.lay && ctx.lay.band || L.markers(ctx.doc);
    var yMinor = C.AXIS_MAJOR, yBand = C.AXIS_MAJOR + C.AXIS_MINOR, H = yBand + band.h;

    out.push('<rect x="0" y="0" width="' + W + '" height="' + C.AXIS_MAJOR + '" fill="' + RULER + '"/>');
    out.push('<rect x="0" y="' + yMinor + '" width="' + W + '" height="' + C.AXIS_MINOR + '" fill="#f3f5f7"/>');
    out.push('<rect x="0" y="' + yBand + '" width="' + W + '" height="' + band.h + '" fill="#ffffff"/>');

    // Minor ticks and labels
    var minorFont = C.MINOR_SIZE + 'px ' + C.FONT_FAMILY;
    var minorY = n(yMinor + C.AXIS_MINOR / 2 + C.MINOR_SIZE * 0.35), majorY = n(C.AXIS_MAJOR / 2 + C.MAJOR_SIZE * 0.37);
    tk.minor.forEach(function (m, i) {
      var x = n(L.xOf(view, m.t));
      out.push('<line x1="' + x + '" y1="' + (yMinor + 4) + '" x2="' + x + '" y2="' + yBand + '" stroke="#c3cbd3"/>');
      var next = tk.minor[i + 1] ? L.xOf(view, tk.minor[i + 1].t) : W + 200;
      var label = L.fit(m.label, next - x - 8, minorFont);
      if (label) out.push('<text x="' + (x + 4) + '" y="' + minorY + '" font-size="' + C.MINOR_SIZE + '" fill="' + MUTED + '">' + esc(label) + '</text>');
    });

    // Major ticks: thin separators in the ruler, labels pinned to the left edge while scrolled past
    var majorFont = '600 ' + C.MAJOR_SIZE + 'px ' + C.FONT_FAMILY;
    tk.major.forEach(function (m, i) {
      var x = L.xOf(view, m.t);
      var next = tk.major[i + 1] ? L.xOf(view, tk.major[i + 1].t) : W + 400;
      if (x >= 0) out.push('<line x1="' + n(x) + '" y1="0" x2="' + n(x) + '" y2="' + C.AXIS_MAJOR + '" stroke="#ffffff" stroke-opacity=".28"/>' +
        '<line x1="' + n(x) + '" y1="' + yMinor + '" x2="' + n(x) + '" y2="' + yBand + '" stroke="#8d99a5"/>');
      var w = L.measure(m.label, majorFont);
      var lx = Math.max(x, 0) + 8;
      if (x < 0) lx = Math.min(lx, next - w - 14); // pushed out by the next label
      if (lx + w > next - 6 && x >= 0) return;
      out.push('<text x="' + n(lx) + '" y="' + majorY + '" font-size="' + C.MAJOR_SIZE + '" font-weight="600" fill="#ffffff">' + esc(m.label) + '</text>');
    });

    // Marker band: span bars in sub-rows (by time overlap), phase flags in their own sub-row below
    var bandFont = C.BAND_SIZE + 'px ' + C.FONT_FAMILY, bandBase = C.BAND_SIZE * 0.35;
    ctx.doc.spans.forEach(function (s) {
      var x0 = L.xOf(view, s.start), x1 = L.xOf(view, s.end);
      if (x1 < -20 || x0 > W + 20) return;
      var sel = ctx.sel && ctx.sel.has(s.id);
      var y = yBand + band.spanY + (band.spanLane[s.id] || 0) * C.SPAN_TIER + 1, h = C.SPAN_TIER - 4;
      var cx0 = L.clampX(x0, W), cx1 = L.clampX(x1, W), w = Math.max(cx1 - cx0, 2);
      out.push('<g data-id="' + s.id + '" data-kind="span">' +
        '<rect data-part="move" x="' + n(cx0) + '" y="' + y + '" width="' + n(w) + '" height="' + h + '" rx="2" fill="' + col.mix(s.color, '#ffffff', 0.55) + '" stroke="' + (sel ? ACCENT : col.deepen(s.color)) + '" stroke-width="' + (sel ? 2 : 1) + '"/>');
      var vx0 = Math.max(x0, 0), vx1 = Math.min(x1, W);
      var label = L.fit(s.label || '', vx1 - vx0 - 10, bandFont);
      if (label) out.push('<text x="' + n(vx0 + 5) + '" y="' + n(y + h / 2 + bandBase) + '" font-size="' + C.BAND_SIZE + '" fill="' + INK + '" pointer-events="none">' + esc(label) + '</text>');
      if (ctx.live) out.push('<rect data-part="l" class="hit-ew" x="' + n(cx0 - 4) + '" y="' + y + '" width="8" height="' + h + '" fill="transparent"/>' +
        '<rect data-part="r" class="hit-ew" x="' + n(cx1 - 4) + '" y="' + y + '" width="8" height="' + h + '" fill="transparent"/>');
      out.push('<title>' + esc((s.label ? s.label + '\n' : '') + TL.time.format(s.start, 'short') + ' – ' + TL.time.format(s.end, 'short') +
        '  (' + TL.time.formatDuration(s.end - s.start) + ')') + '</title></g>');
    });
    // Flags point right from their line; a label is shortened (full text in the tooltip) where the
    // next flag begins, so flags never cover each other.
    var phases = ctx.doc.phases.slice().sort(function (a, b) { return a.time - b.time; });
    var pyTop = yBand + band.phaseY;
    phases.forEach(function (p, i) {
      var x = L.xOf(view, p.time);
      var nextX = i + 1 < phases.length ? L.xOf(view, phases[i + 1].time) : Infinity;
      if (nextX < -4 || x > W + 4) return;
      var sel = ctx.sel && ctx.sel.has(p.id);
      var y = pyTop + 1, h = C.PHASE_TIER - 3;
      var room = nextX - x - 3;
      var label = p.label ? L.fit(p.label, Math.min(room, 400) - 12, bandFont) : '';
      var w = label ? L.measure(label, bandFont) + 10 : 6;
      w = Math.max(4, Math.min(w, room));
      if (x + w < -2) return;
      var deep = col.deepen(p.color);
      out.push('<g data-id="' + p.id + '" data-kind="phase" data-part="move">' +
        '<line x1="' + n(x) + '" y1="' + pyTop + '" x2="' + n(x) + '" y2="' + H + '" stroke="' + (sel ? ACCENT : deep) + '" stroke-width="2"/>' +
        '<path d="M' + n(x) + ' ' + y + 'h' + n(w) + 'l-' + Math.min(4, w / 2) + ' ' + h / 2 + 'l' + Math.min(4, w / 2) + ' ' + h / 2 + 'h-' + n(w) + 'z" fill="' + col.mix(p.color, '#ffffff', 0.82) + '" stroke="' + (sel ? ACCENT : deep) + '" stroke-width="' + (sel ? 2 : 1) + '"/>' +
        (label ? '<text x="' + n(x + 4) + '" y="' + n(y + h / 2 + bandBase) + '" font-size="' + C.BAND_SIZE + '" fill="' + INK + '">' + esc(label) + '</text>' : '') +
        (ctx.live ? '<rect x="' + n(x - 4) + '" y="' + pyTop + '" width="8" height="' + (H - pyTop) + '" fill="transparent"/>' : '') +
        '<title>' + esc((p.label ? p.label + '\n' : '') + TL.time.format(p.time, 'short')) + '</title></g>');
    });

    out.push('<line x1="0" y1="' + (yBand - 0.5) + '" x2="' + W + '" y2="' + (yBand - 0.5) + '" stroke="' + HAIR + '"/>');
    out.push('<line x1="0" y1="' + (H - 0.5) + '" x2="' + W + '" y2="' + (H - 0.5) + '" stroke="#c9d1d9"/>');
    return out.join('');
  }

  /** Label text with the time prefix (settings.labelTimes) set in the muted colour. `label` may be
   *  shortened with an ellipsis; the prefix is muted as far as it is still there. */
  function labelMarkup(label, b) {
    var k = Math.min(b.timeLen || 0, label.length);
    if (!k || label.slice(0, k) !== b.text.slice(0, k)) return esc(label);
    return '<tspan fill="' + MUTED + '">' + esc(label.slice(0, k)) + '</tspan>' + esc(label.slice(k));
  }

  // ---- body (rows) --------------------------------------------------------------------------
  // outside labels: white glyph halo over lines and span shading; draggable like the bar
  var HALO = ' data-part="move" stroke="#ffffff" stroke-opacity=".85" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke"';

  /** Clip path data (even-odd): the whole body minus a box around every visible outside label and
   *  time-after-bar. '' when there are none. Selected labels are bold, so their box is a bit wider. */
  function labelGaps(lay, sel, W, H, visY) {
    var holes = [], hy = C.LABEL_SIZE * 0.62;
    var cl = function (x) { return n(Math.max(-5, Math.min(W + 5, x))); };
    for (var id in lay.boxes) {
      var b = lay.boxes[id], x0, x1;
      if (b.text && !b.inside) { x0 = b.labelX; x1 = b.labelX + b.labelW * (sel.has(id) ? 1.08 : 1); }
      else if (b.after) { x0 = b.afterX; x1 = b.afterX + b.afterW; }
      else continue;
      if (x1 < -2 || x0 > W + 2 || !visY(b.cy - hy, b.cy + hy)) continue;
      holes.push('M' + cl(x0 - 2) + ' ' + n(b.cy - hy) + 'H' + cl(x1 + 2) + 'V' + n(b.cy + hy) + 'H' + cl(x0 - 2) + 'Z');
    }
    return holes.length ? 'M-10 -10H' + (W + 10) + 'V' + (H + 10) + 'H-10Z' + holes.join('') : '';
  }

  /** ctx: {doc, lay, view, height, sel, live, linkFrom, ghost, clipY}.
   *  clipY = {top, bottom} (live view only): rows outside this band are not drawn. */
  function body(ctx) {
    var view = ctx.view, lay = ctx.lay, W = view.width, H = Math.max(ctx.height || 0, lay.height);
    var out = [], sel = ctx.sel || new Set(), clip = ctx.clipY || null;
    var visY = function (y0, y1) { return !clip || (y1 >= clip.top && y0 <= clip.bottom); };
    var tk = visibleTicks(view);

    // Row stripes and separators
    out.push('<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="#ffffff" data-bg="1">' +
      (ctx.live && ctx.emptyTip ? '<title>' + esc(ctx.emptyTip) + '</title>' : '') + '</rect>');
    lay.rows.forEach(function (r) {
      if (!visY(r.y, r.y + r.h)) return;
      if (sel.has(r.row.id)) out.push('<rect x="0" y="' + r.y + '" width="' + W + '" height="' + r.h + '" fill="#eef3fc" data-bg="1"/>');
      else if (r.index % 2 === 1) out.push('<rect x="0" y="' + r.y + '" width="' + W + '" height="' + r.h + '" fill="' + STRIPE + '" data-bg="1"/>');
      out.push('<line x1="0" y1="' + (r.y + r.h - 0.5) + '" x2="' + W + '" y2="' + (r.y + r.h - 0.5) + '" stroke="' + HAIR + '" pointer-events="none"/>');
    });

    // Labels outside their bars (and times after a bar) cut gaps into the vertical lines below them
    // (grid, phase lines, span selection), so no line runs through a label: the white glyph halo
    // alone leaves the space between words open ("26|Oct").
    var gaps = labelGaps(lay, sel, W, H, visY);
    var clipId = ctx.live ? 'tlLabelGaps' : 'tlLabelGapsExport';
    var cut = gaps ? ' clip-path="url(#' + clipId + ')"' : '';
    if (gaps) out.push('<defs><clipPath id="' + clipId + '"><path clip-rule="evenodd" d="' + gaps + '"/></clipPath></defs>');

    // Grid
    var g = [];
    tk.minor.forEach(function (m) { var x = Math.round(L.xOf(view, m.t)) + 0.5; g.push('M' + x + ' 0V' + H); });
    out.push('<path d="' + g.join('') + '" stroke="' + GRID + '" pointer-events="none"' + cut + '/>');
    g = [];
    tk.major.forEach(function (m) { var x = Math.round(L.xOf(view, m.t)) + 0.5; if (x > 0) g.push('M' + x + ' 0V' + H); });
    out.push('<path d="' + g.join('') + '" stroke="' + GRID_MAJOR + '" pointer-events="none"' + cut + '/>');

    // Background spans
    ctx.doc.spans.forEach(function (s) {
      var x0 = L.xOf(view, s.start), x1 = L.xOf(view, s.end);
      if (x1 < 0 || x0 > W) return;
      x0 = L.clampX(x0, W); x1 = L.clampX(x1, W);
      out.push('<rect x="' + n(x0) + '" y="0" width="' + n(Math.max(x1 - x0, 1)) + '" height="' + H + '" fill="' + s.color + '" fill-opacity="' + s.opacity + '" pointer-events="none"/>');
      if (sel.has(s.id)) out.push('<path d="M' + n(x0) + ' 0V' + H + 'M' + n(x1) + ' 0V' + H + '" stroke="' + ACCENT + '" stroke-width="1.5" stroke-dasharray="4 3" pointer-events="none"' + cut + '/>');
    });

    // Phase lines (with a wide transparent hit line so they can be grabbed in the body)
    ctx.doc.phases.forEach(function (p) {
      var x = n(L.xOf(view, p.time));
      if (x < -2 || x > W + 2) return;
      var isSel = sel.has(p.id);
      out.push('<g data-id="' + p.id + '" data-kind="phase" data-part="move">' +
        (ctx.live ? '<line x1="' + x + '" y1="0" x2="' + x + '" y2="' + H + '" stroke="transparent" stroke-width="9"/>' : '') +
        '<line x1="' + x + '" y1="0" x2="' + x + '" y2="' + H + '" stroke="' + (isSel ? ACCENT : col.deepen(p.color)) + '" stroke-width="' + (isSel ? 2 : 1.5) + '"' +
        (p.dash ? ' stroke-dasharray="6 4"' : '') + ' pointer-events="none"' + cut + '/></g>');
    });

    // Events (dragged events float on top of the others)
    var boxes = lay.boxes, evOut = [], floatOut = [], selOut = [];
    ctx.doc.events.forEach(function (ev) {
      var b = boxes[ev.id];
      if (!b) return;
      var right = L.rightEdge(b);
      if (right < -10 || b.x0 > W + 10 || !visY(b.y - 6, b.y + b.h + 6)) return;
      var isSel = sel.has(ev.id), isFrom = ctx.linkFrom === ev.id;
      var c = b.color, deep = col.deepen(c), s = [];
      var bx0 = L.clampX(b.x0, W), bx1 = L.clampX(b.x1, W);
      s.push('<g data-id="' + ev.id + '" data-kind="event"' + (b.floating ? ' opacity=".92"' : '') + '>');
      if (b.moment) {
        var d = C.DIAMOND, x = n(b.cx), y = n(b.cy);
        s.push('<path data-part="move" d="M' + x + ' ' + n(y - d - 1) + 'L' + n(x + d) + ' ' + y + 'L' + x + ' ' + n(y + d + 1) + 'L' + n(x - d) + ' ' + y + 'Z" fill="' + c + '" stroke="' + deep + '" stroke-width="1.25"/>');
      } else {
        var w = bx1 - bx0;
        if (w < 8) {
          s.push('<rect data-part="move" x="' + n(bx0) + '" y="' + n(b.y) + '" width="' + n(w) + '" height="' + b.h + '" rx="1" fill="' + c + '" stroke="' + deep + '" stroke-width="1"/>');
        } else {
          s.push('<rect data-part="move" x="' + n(bx0 + 0.5) + '" y="' + n(b.y + 0.5) + '" width="' + n(w - 1) + '" height="' + (b.h - 1) + '" rx="3" fill="' + col.mix(c, '#ffffff', 0.7) + '" stroke="' + c + '" stroke-width="1"/>' +
            '<rect x="' + n(bx0) + '" y="' + n(b.y) + '" width="3.5" height="' + b.h + '" rx="1.5" fill="' + c + '" pointer-events="none"/>');
        }
      }
      var ty = n(b.cy + C.LABEL_SIZE * 0.344);
      if (b.text) {
        var tx = b.labelX;
        var label = b.inside ? L.fit(b.text, b.x1 - b.x0 - 2 * C.LABEL_PAD - 2) : b.text;
        // Label partly scrolled out to the left: keep it readable at the left edge (inside only)
        if (b.inside && b.x0 < 0 && b.x1 > 60) {
          tx = Math.min(C.LABEL_PAD, b.x1 - b.labelW - C.LABEL_PAD);
          tx = Math.max(tx, b.labelX);
          label = L.fit(b.text, Math.min(b.x1, W) - tx - C.LABEL_PAD);
        }
        s.push('<text x="' + n(tx) + '" y="' + ty + '" font-size="' + C.LABEL_SIZE + '" fill="' + INK + '"' +
          (b.inside ? ' pointer-events="none"' : HALO) + (isSel ? ' font-weight="600"' : '') + '>' + labelMarkup(label, b) + '</text>');
      }
      // the time of an event whose label fits its bar but not together with the time: after the bar
      if (b.after) {
        s.push('<text x="' + n(b.afterX) + '" y="' + ty + '" font-size="' + C.LABEL_SIZE + '" fill="' + MUTED + '"' + HALO + '>' + esc(b.after) + '</text>');
      }
      if (ctx.live && !b.moment && b.x1 - b.x0 >= 10) {
        var ew = Math.min(7, (b.x1 - b.x0) / 3);
        s.push('<rect data-part="l" class="hit-ew" x="' + n(bx0 - 2) + '" y="' + n(b.y) + '" width="' + n(ew + 2) + '" height="' + b.h + '" fill="transparent"/>' +
          '<rect data-part="r" class="hit-ew" x="' + n(bx1 - ew) + '" y="' + n(b.y) + '" width="' + n(ew + 2) + '" height="' + b.h + '" fill="transparent"/>');
      }
      s.push('<title>' + esc((ev.label ? ev.label + '\n' : '') + timeTip(ev) + (ev.notes ? '\n\n' + ev.notes : '')) + '</title></g>');
      (b.floating ? floatOut : evOut).push(s.join(''));

      if (isSel || isFrom) {
        var dash = isFrom && !isSel ? ' stroke-dasharray="4 3"' : '';
        if (b.moment) {
          var dd = C.DIAMOND + 4;
          selOut.push('<path d="M' + n(b.cx) + ' ' + n(b.cy - dd - 1) + 'L' + n(b.cx + dd) + ' ' + n(b.cy) + 'L' + n(b.cx) + ' ' + n(b.cy + dd + 1) + 'L' + n(b.cx - dd) + ' ' + n(b.cy) + 'Z" fill="none" stroke="' + ACCENT + '" stroke-width="2"' + dash + ' pointer-events="none"/>');
        } else {
          selOut.push('<rect x="' + n(bx0 - 3) + '" y="' + n(b.y - 3) + '" width="' + n(bx1 - bx0 + 6) + '" height="' + (b.h + 6) + '" rx="5" fill="none" stroke="' + ACCENT + '" stroke-width="2"' + dash + ' pointer-events="none"/>');
        }
      }
    });

    // Links
    var linkOut = [], linkLabels = [];
    ctx.doc.links.forEach(function (l) {
      var a = boxes[l.from], b = boxes[l.to];
      if (!a || !b) return;
      if (!visY(Math.min(a.y, b.y) - 24, Math.max(a.y + a.h, b.y + b.h) + 24)) return;
      var r = routeLink(a, b, W);
      if (r.maxX < -50 || r.minX > W + 50) return;
      var isSel = sel.has(l.id);
      var color = isSel ? ACCENT : (l.color || '#555555');
      var g = '<g data-id="' + l.id + '" data-kind="link">';
      if (ctx.live) g += '<path d="' + r.d + '" fill="none" stroke="transparent" stroke-width="9"/>';
      g += '<path d="' + r.d + '" fill="none" stroke="' + color + '" stroke-width="' + (isSel ? 2 : 1.4) + '" stroke-opacity="' + (isSel ? 1 : 0.85) + '" pointer-events="none"/>' +
        '<path d="' + r.head + '" fill="' + color + '" pointer-events="none"/>';
      g += '</g>';
      linkOut.push(g);
      if (l.label) {
        // labels go above the events (white halo), the lines below them
        linkLabels.push('<g data-id="' + l.id + '" data-kind="link"><text x="' + n(r.mx) + '" y="' + n(r.my + C.LINK_SIZE * 0.32) + '" font-size="' + C.LINK_SIZE + '" text-anchor="middle" fill="' + col.deepen(color) + '" stroke="#ffffff" stroke-width="3.5" paint-order="stroke" stroke-linejoin="round"' + (isSel ? ' font-weight="600"' : '') + '>' + esc(l.label) + '</text></g>');
      }
    });

    out.push(linkOut.join(''));
    out.push(evOut.join(''));
    out.push(linkLabels.join(''));
    out.push(selOut.join(''));
    out.push(floatOut.join(''));

    // Link handle on a single selected event (live only)
    if (ctx.live && ctx.handleFor && boxes[ctx.handleFor]) {
      var hb = boxes[ctx.handleFor];
      var hx = L.rightEdge(hb) + 11;
      out.push('<g data-id="' + hb.ev.id + '" data-kind="event" data-part="handle" class="link-handle">' +
        '<circle cx="' + n(hx) + '" cy="' + n(hb.cy) + '" r="9" fill="transparent"/>' +
        '<circle cx="' + n(hx) + '" cy="' + n(hb.cy) + '" r="5" fill="#ffffff" stroke="' + ACCENT + '" stroke-width="1.75"/>' +
        '<circle cx="' + n(hx) + '" cy="' + n(hb.cy) + '" r="1.8" fill="' + ACCENT + '"/></g>');
    }
    if (ctx.ghost) {
      var gh = ctx.ghost;
      out.push('<path d="M' + n(gh.x1) + ' ' + n(gh.y1) + 'L' + n(gh.x2) + ' ' + n(gh.y2) + '" stroke="' + ACCENT + '" stroke-width="1.75" stroke-dasharray="5 4" pointer-events="none"/>' +
        '<circle cx="' + n(gh.x2) + '" cy="' + n(gh.y2) + '" r="3.5" fill="' + ACCENT + '" pointer-events="none"/>');
    }
    return out.join('');
  }

  // ---- row headers as SVG (export) ------------------------------------------------------------
  function headers(ctx, width) {
    var out = [], H = Math.max(ctx.height || 0, ctx.lay.height);
    var font = '600 ' + C.HEADER_SIZE + 'px ' + C.FONT_FAMILY;
    out.push('<rect x="0" y="0" width="' + width + '" height="' + H + '" fill="#ffffff"/>');
    ctx.lay.rows.forEach(function (r) {
      if (r.index % 2 === 1) out.push('<rect x="0" y="' + r.y + '" width="' + width + '" height="' + r.h + '" fill="' + STRIPE + '"/>');
      out.push('<rect x="10" y="' + (r.y + C.ROW_PAD + 4) + '" width="4" height="' + (r.h - 2 * C.ROW_PAD - 8) + '" rx="2" fill="' + r.row.color + '"/>');
      out.push('<text x="22" y="' + n(r.y + (r.pad || 0) + C.ROW_PAD + C.LANE_H / 2 + C.HEADER_SIZE * 0.36) + '" font-size="' + C.HEADER_SIZE + '" font-weight="600" fill="' + INK + '">' + esc(L.fit(r.row.name, width - 32, font)) + '</text>');
      out.push('<line x1="0" y1="' + (r.y + r.h - 0.5) + '" x2="' + width + '" y2="' + (r.y + r.h - 0.5) + '" stroke="' + HAIR + '"/>');
    });
    out.push('<line x1="' + (width - 0.5) + '" y1="0" x2="' + (width - 0.5) + '" y2="' + H + '" stroke="#c9d1d9"/>');
    return out.join('');
  }

  TL.render.esc = esc;
  TL.render.axis = axis;
  TL.render.body = body;
  TL.render.headers = headers;
  TL.render.timeTip = timeTip;
  TL.render.routeLink = routeLink;
})();
