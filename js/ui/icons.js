/* Inline SVG icon set. 24x24 grid, 1.75 stroke, round caps/joins, currentColor. */
(function () {
  var TL = window.TL = window.TL || {};

  var P = {
    newDoc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 11v6M9 14h6"/>',
    open: '<path d="M3 7.5V6a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1.5"/><path d="M3.2 10.5A1.5 1.5 0 0 1 4.7 9h15.1a1.5 1.5 0 0 1 1.45 1.9l-1.9 7.1A2 2 0 0 1 17.4 19.5H5a2 2 0 0 1-2-2z"/>',
    save: '<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7.5 3v4.5h7V3"/><path d="M7 21v-6.5h10V21"/>',
    saveAs: '<path d="M12 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l3 3v4.5"/><path d="M7.5 3v4.5h7V3"/><path d="M7 21v-6.5h5"/><path d="M15 21v-2.2l4.6-4.6a1.5 1.5 0 0 1 2.2 2.2L17.2 21z"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    importFile: '<path d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/><path d="M12 3v11M7.5 9.5L12 14l4.5-4.5"/>',
    exportFile: '<path d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/><path d="M12 14V3M7.5 7.5L12 3l4.5 4.5"/>',
    addRow: '<path d="M3 6h18M3 12h11M3 18h8"/><path d="M18 14v7M14.5 17.5h7"/>',
    event: '<rect x="2.5" y="8.5" width="13" height="7" rx="1.5"/><path d="M19.5 9v6M16.5 12h6"/>',
    moment: '<path d="M12 3.5l7.5 8.5-7.5 8.5L4.5 12z"/>',
    phase: '<path d="M8 3v18"/><path d="M8 4.5h9l-2 3 2 3H8"/>',
    span: '<rect x="6" y="3.5" width="12" height="17" rx="1" fill="currentColor" fill-opacity=".16" stroke="none"/><path d="M6 3.5v17M18 3.5v17"/>',
    link: '<rect x="2.5" y="4" width="8" height="5" rx="1.2"/><rect x="13.5" y="15" width="8" height="5" rx="1.2"/><path d="M6.5 9v3.5a3 3 0 0 0 3 3h3"/><path d="M10.5 13l2.5 2.5-2.5 2.5"/>',
    zoomIn: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M20 20l-4.6-4.6M10.5 7.5v6M7.5 10.5h6"/>',
    zoomOut: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M20 20l-4.6-4.6M7.5 10.5h6"/>',
    fit: '<path d="M4 9V5h4M16 4h4v5M20 15v4h-4M8 20H4v-5"/><path d="M8 12h8M10 10l-2 2 2 2M14 10l2 2-2 2"/>',
    magnet: '<path d="M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0z"/><path d="M5 8h4M15 8h4"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    duplicate: '<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5"/>',
    up: '<path d="M6 15l6-6 6 6"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    swap: '<path d="M4 8h14M14 4l4 4-4 4"/><path d="M20 16H6M10 12l-4 4 4 4"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9.5" r="1.6"/><path d="M21 16l-5-5-9 9"/>',
    vector: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M10 12l-2 2.5 2 2.5M14 12l2 2.5-2 2.5"/>',
    print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
    viewAdd: '<path d="M7 3h10a1 1 0 0 1 1 1v17l-6-4.5L6 21V4a1 1 0 0 1 1-1z"/><path d="M12 7v6M9 10h6"/>',
    views: '<path d="M10 3h9a1 1 0 0 1 1 1v14.5l-2.5-1.9"/><path d="M5 7h9a1 1 0 0 1 1 1v13l-5-3.8L5 21V8a1 1 0 0 1 1-1z"/>',
    present: '<path d="M2.5 3.5h19"/><path d="M4 3.5V14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V3.5"/><path d="M8 21l4-5 4 5"/><path d="M10.5 7v5l4-2.5z"/>',
    minimap: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 14.5h18"/><rect x="8.5" y="14.5" width="6" height="5.5" fill="currentColor" fill-opacity=".22"/>',
    capture: '<path d="M4 7.5h3l1.6-2.5h6.8L17 7.5h3a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
    prev: '<path d="M15 6l-6 6 6 6"/>',
    next: '<path d="M9 6l6 6-6 6"/>',
    display: '<path d="M2.5 19L7.5 5l5 14M4.3 14.2h6.4"/><circle cx="17.6" cy="15.6" r="3.3"/><path d="M20.9 12.3V19"/>',
    densityCompact: '<path d="M5 8.5h14M5 12h14M5 15.5h14"/>',
    densityNormal: '<path d="M5 6.5h14M5 12h14M5 17.5h14"/>',
    densityRoomy: '<path d="M5 4.5h14M5 12h14M5 19.5h14"/>',
    reset: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 3.5v4.2h4.2"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M20 20l-4.6-4.6"/>',
    filter: '<path d="M3.5 5h17l-6.5 7.5V19l-4 1.5v-8z"/>',
    tag: '<path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3a1.5 1.5 0 0 1 0 2.1l-6.1 6.1a1.5 1.5 0 0 1-2.1 0z"/><circle cx="8" cy="8" r="1.4"/>',
    timeline: '<path d="M3 5.5h18M3 18.5h18"/><rect x="4.5" y="9" width="8" height="2.5" rx="1"/><rect x="9.5" y="13" width="10" height="2.5" rx="1"/>',
    table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9.5h18M3 14.75h18M9 9.5V20"/>',
    group: '<path d="M4 4.5v15"/><path d="M4 4.5h3M4 19.5h3"/><path d="M10 7h10M10 12h10M10 17h10"/>',
    ungroup: '<path d="M4 4.5v4M4 15.5v4"/><path d="M4 4.5h3M4 19.5h3"/><path d="M10 7h10M10 12h10M10 17h10"/>',
    locate: '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
    csv: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M8.5 12h7M8.5 15.5h7M12 12v7"/>',
    menu: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    restore: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v4l3 2"/>'
  };

  /** Returns an inline <svg> string for icon `name`. */
  function icon(name, size) {
    size = size || 18;
    return '<svg class="icon" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (P[name] || '') + '</svg>';
  }

  TL.icons = { get: icon, paths: P };
})();
