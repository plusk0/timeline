# Architecture

A dependency-free timeline editor that runs from `index.html` over `file://` (Edge/Chrome, also from a USB stick).

## Constraints

- **Classic `<script>` tags, no ES modules** (Chromium blocks modules on `file://`). Every file attaches to the global `window.TL`.
- **No libraries, CDNs or web fonts.** The `.xlsx` reader and everything else is hand-written.
- **Times are UTC-naive milliseconds**: no time zones, no DST. `"2026-03-01 14:30"` is `Date.UTC(2026, 2, 1, 14, 30)`. Negative years work.
- **UI is English and clutter-free**: icon buttons, hints only in tooltips.
- **Opened files are untrusted.** `fromJSON` keeps only IDs matching `[A-Za-z0-9_-]{1,64}` (others are regenerated and their references remapped), colours must be hex, and all text goes through `render.esc`. Only `http(s)` sources become links (`model.sourceUrl`). A Content-Security-Policy in `index.html` blocks inline script as a second line of defence. Maps keyed by names or IDs use `Object.create(null)`.

## Files

| Path | Purpose |
|---|---|
| `js/core/time.js` | parse/format dates, calendar maths, axis ticks, snapping |
| `js/core/model.js` | document model, mutations, normalisation, JSON (de)serialisation |
| `js/core/store.js` | undo/redo (snapshots), dirty flag, change events |
| `js/core/fileio.js` | open/save (File System Access API, download fallback), autosave to localStorage |
| `js/core/importer.js`, `xlsx.js` | CSV/TSV/XLSX → table → events; column mapping (EN/DE) |
| `js/core/exporter.js` | CSV export (`;`, BOM, Excel formula guard); round-trips through the importer |
| `js/ui/layout.js` | pure layout: rows/groups as slots, lane stacking, labels, display-setting metrics |
| `js/ui/render.js` | SVG strings for axis, body and headers, shared by the live view and exports |
| `js/ui/interact.js` | pointer and keyboard: drag/resize, zoom/pan, links, row drag |
| `js/ui/inspector.js`, `table.js` | item editing; table view |
| `js/ui/toolbar.js`, `dialogs.js`, `icons.js` | toolbar and menus, popovers/toasts/import dialog, inline SVG icons |
| `js/ui/filter.js`, `views.js`, `present.js`, `minimap.js`, `settings.js` | search/filter, saved views, presentation, minimap, display settings |
| `js/ui/export.js` | SVG, PNG and print/PDF export (adds to `TL.exporter`) |
| `js/main.js` | app state (`TL.app`), render loop, commands, file lifecycle |

Scripts load in the order of the table: core first, then `js/ui/*`, then `main.js`. `index.html` holds the exact order.

## Document

```js
{
  title,
  rows:     [{ id, name, color, groupId }],               // display order; a group's rows are contiguous
  groups:   [{ id, name, color, collapsed }],
  events:   [{ id, rowId, label, start, end, startMin, endMax, tags, color, notes, source }],
            // end null = milestone; startMin/endMax = uncertainty or null; color null = row colour;
            // source = URL or citation, one line, "" if none (shown in inspector and table only)
  phases:   [{ id, label, time, color, dash }],
  spans:    [{ id, label, start, end, color, opacity }],
  links:    [{ id, from, to, label, color }],
  views:    [{ id, name, start, end, scroll }],            // saved views / presentation stops
  settings: { textSize, density, presentText, labelTimes },
  view:     { start, end }                                 // last visible range
}
```

- **On disk:** JSON with times as `"YYYY-MM-DD HH:MM"` strings (`model.toJSON` / `fromJSON`).
- **Loading:** `fromJSON` validates, fills defaults and repairs dangling references, so older files keep loading.
- **Edits:** all go through `TL.model` helpers, which keep the invariants: `end ≥ start`, valid uncertainty bounds, contiguous groups and cascading removes.

## Key mechanisms

- **Undo:** use `store.change(label, fn)` for single edits. Drags use `store.begin()` → mutate + `preview()` → `end(label)`, which gives one undo step per gesture, and `cancel()` on Esc. Selection, zoom and filter are UI state, not part of the document.
- **Rendering:**
  - Changes are batched with `requestAnimationFrame`.
  - `layout.compute(doc, view, opts)` produces the geometry: rows, group bands, collapsed summary rows, lanes and boxes. `render.*` turns it into SVG. Exports call the same functions, so editor, presentation and exports look the same.
  - Display settings feed `layout.metrics`.
- **Labels:** each lane reserves room for its labels (and times shown after bars), so labels never overlap. Labels cut gaps into the vertical lines underneath them. Links route around labels.
- **Presentation:**
  - Text scales as `min(w/1280, h/720)` × the presentation text setting, so every 16:9 screen gets the same layout.
  - Each saved range is shown exactly.
  - Rows stretch to fill the height, up to 3× (`layout.stretch`).
  - Jumps animate along a smooth zoom path (van Wijk & Nuij).
  - Editing is off while presenting.
- **Filter:** `filter.matcher` matches query words against label, notes, source, tags, row and group, plus any of the chosen tags. Events that don't match are dimmed or hidden in the timeline, table, minimap, presentation and exports. The CSV export writes only the matching events.

## Tests

`npm test` runs `tests/core.test.js` (time, model, store, importer/exporter) and `tests/ui.test.js` (the pure layout, routing, filter and view logic, with text measurement stubbed). Browser behaviour was checked with headless Chromium scripts, which are not part of the repo.
