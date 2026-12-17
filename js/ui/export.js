/* TL.exporter (UI part) — standalone SVG / PNG / Print(PDF) of the current visible time range, all
 * rows. Extends the core TL.exporter (CSV, js/core/exporter.js). opts.filter = TL.filter.current():
 * hidden events stay hidden, dimmed ones stay dimmed (the export shows what the timeline shows). */
(function () {
  var TL = window.TL = window.TL || {};
  var C = TL.layout.C;
  var TITLE_H = 40, K = TL.render.COLORS;

  /** Builds a standalone SVG string. view = {start, msPerPx, width}. */
  function svg(doc, view, opts) {
    opts = opts || {};
    var lay = TL.layout.compute(doc, view, { filter: opts.filter || null });   // also applies doc.settings to C (sizes)
    var HEADER_W = TL.layout.headerWidth(doc, C.HEADER_W);   // fits the row names, as in the editor
    var TOP_H = lay.topH;
    var W = HEADER_W + view.width;
    var bodyH = Math.max(lay.height, C.LANE_H + 2 * C.ROW_PAD);
    var top = opts.title === false ? 0 : TITLE_H;
    var H = top + TOP_H + bodyH;
    var ctx = { doc: doc, lay: lay, view: view, height: bodyH, sel: new Set(), live: false };
    var esc = TL.render.esc;
    // visible range for the header: dates only when it spans more than two days
    var t0 = view.start, t1 = view.start + view.width * view.msPerPx, T = TL.time;
    var range = t1 - t0 > 2 * T.DAY
      ? T.format(T.floor(t0, 'day', 1), 'short') + ' – ' + T.format(T.floor(t1, 'day', 1), 'short')
      : T.format(Math.round(t0 / 60000) * 60000, 'short') + ' – ' + T.format(Math.round(t1 / 60000) * 60000, 'short');
    var s = [];
    s.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '"' +
      ' font-family="' + esc(C.FONT_FAMILY) + '" font-size="' + C.LABEL_SIZE + '" text-rendering="geometricPrecision">');
    s.push('<title>' + esc(doc.title || 'Timeline') + '</title>');
    s.push('<defs><clipPath id="tlClipBody"><rect x="0" y="0" width="' + view.width + '" height="' + (TOP_H + bodyH) + '"/></clipPath></defs>');
    s.push('<rect width="' + W + '" height="' + H + '" fill="' + K.PAPER + '"/>');
    if (top) {
      s.push('<text x="12" y="26" font-size="17" font-weight="600" fill="' + K.INK + '">' + esc(doc.title || 'Timeline') + '</text>');
      s.push('<text x="' + (W - 12) + '" y="26" font-size="12" fill="' + K.MUTED + '" text-anchor="end">' + esc(range) + '</text>');
    }
    // corner cell
    s.push('<rect x="0" y="' + top + '" width="' + HEADER_W + '" height="' + TOP_H + '" fill="' + K.CHROME + '"/>');
    s.push('<line x1="0" y1="' + (top + TOP_H - 0.5) + '" x2="' + HEADER_W + '" y2="' + (top + TOP_H - 0.5) + '" stroke="' + K.LINE + '"/>');
    s.push('<g transform="translate(' + HEADER_W + ',' + top + ')" clip-path="url(#tlClipBody)">');
    s.push(TL.render.axis(ctx));
    s.push('<g transform="translate(0,' + TOP_H + ')">' + TL.render.body(ctx) + '</g>');
    s.push('</g>');
    s.push('<g transform="translate(0,' + (top + TOP_H) + ')">' + TL.render.headers(ctx, HEADER_W) + '</g>');
    s.push('<line x1="' + (HEADER_W - 0.5) + '" y1="' + top + '" x2="' + (HEADER_W - 0.5) + '" y2="' + H + '" stroke="' + K.LINE + '"/>');
    s.push('<rect x="0.5" y="' + (top + 0.5) + '" width="' + (W - 1) + '" height="' + (H - top - 1) + '" fill="none" stroke="' + K.LINE + '"/>');
    s.push('</svg>');
    return { text: s.join(''), width: W, height: H };
  }

  function baseName(doc) {
    return (doc.title || 'timeline').replace(/[\\/:*?"<>|]+/g, '').trim().replace(/\s+/g, '_') || 'timeline';
  }

  function exportSVG(doc, view, opts) {
    var r = svg(doc, view, opts);
    var blob = new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n', r.text], { type: 'image/svg+xml' });
    TL.fileio.download(blob, baseName(doc) + '.svg');
  }

  /** Renders the SVG onto a canvas at `scale`x and downloads a PNG. Resolves when done. */
  function exportPNG(doc, view, scale, opts) {
    scale = scale || 2;
    var r = svg(doc, view, opts);
    return new Promise(function (resolve, reject) {
      var img = new Image();
      // data: URL rather than blob: — works from file:// without tainting the canvas
      img.onload = function () {
        try {
          var canvas = document.createElement('canvas');
          var maxSide = 16000; // browser canvas limit safety
          var sc = Math.min(scale, maxSide / r.width, maxSide / r.height);
          canvas.width = Math.round(r.width * sc);
          canvas.height = Math.round(r.height * sc);
          var g = canvas.getContext('2d');
          g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
          g.drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(function (blob) {
            if (!blob) { reject(new Error('PNG encoding failed')); return; }
            TL.fileio.download(blob, baseName(doc) + '.png');
            resolve();
          }, 'image/png');
        } catch (e) { reject(e); }
      };
      img.onerror = function () { reject(new Error('Could not render the image')); };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(r.text);
    });
  }

  /** Puts the SVG into #printArea and opens the print dialog (user picks "Save as PDF"). */
  function print(doc, view, opts) {
    var area = document.getElementById('printArea');
    area.innerHTML = svg(doc, view, opts).text;
    var cleanup = function () { area.innerHTML = ''; window.removeEventListener('afterprint', cleanup); };
    window.addEventListener('afterprint', cleanup);
    setTimeout(function () { window.print(); }, 30);
  }

  TL.exporter = TL.exporter || {};
  TL.exporter.svg = svg;
  TL.exporter.exportSVG = exportSVG;
  TL.exporter.exportPNG = exportPNG;
  TL.exporter.print = print;
  TL.exporter.baseName = baseName;
})();
