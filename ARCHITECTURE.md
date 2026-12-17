# Timeline – architecture & API contract

A local, dependency-free timeline editor. Runs by opening `index.html` in Edge/Chrome
on Windows 11 (file:// URL, no server, no build step, no network).

## Hard constraints

- **Classic `<script>` tags only, no ES modules** (Chrome blocks module scripts on file://).
  Every file attaches to the global namespace `window.TL` (`var TL = window.TL = window.TL || {};`).
- **No external libraries, no CDN, no fonts from the web.** Everything vendored or hand-written.
- Target browsers: Edge/Chrome (Chromium) current. Firefox should still work with download fallbacks.
- All times are **UTC-naive milliseconds** (`number`) in memory. No time zones, no DST. A time
  "2026-03-01 14:30" is `Date.UTC(2026, 2, 1, 14, 30)`. Years before 1970 and negative years work.
- UI language: English. Clutter-free: icon buttons with `title` tooltips, no free-standing help text.

## File ownership

| Path | Owner |
|---|---|
| `js/core/time.js`, `model.js`, `store.js`, `fileio.js`, `importer.js`, `xlsx.js` | core (lead) |
| `tests/core.test.js` | core (lead) |
| `tests/ui.test.js` | UI agent (DOM-free layout/routing tests; canvas text measurement stubbed) |
| `index.html`, `css/*`, `js/ui/*`, `js/main.js` | UI agent |
| `README.md`, `Timeline.cmd`, `examples/*` | lead |

Script load order in `index.html`:
`js/core/time.js, model.js, store.js, xlsx.js, importer.js, fileio.js`, then `js/ui/*.js`, then `js/main.js`.

## Document model (in memory)

```js
doc = {
  version: 1,
  title: "Untitled timeline",
  rows:   [{ id, name, color }],                       // order = display order
  events: [{ id, rowId, label, start, end, color, notes }],
          // start: ms. end: ms or null (null = single moment / milestone). end >= start.
          // color: "#rrggbb" or null (null = inherit row color)
  phases: [{ id, label, time, color, dash }],          // vertical phase lines. dash: true/false
  spans:  [{ id, label, start, end, color, opacity }], // shaded background spans across all rows (0..1)
  links:  [{ id, from, to, label, color }],            // dependency arrow from event id -> event id
  views:  [{ id, name, start, end, scroll }],          // saved views / presentation stops, in order
                                                       // (time range in ms + vertical scroll in px)
  view:   { start, end } | null                        // last visible time range (ms), saved with file
}
```

IDs are strings like `"e_k3j2h1"`, unique within a document.

## `TL.time`

| Function | Description |
|---|---|
| `parse(str)` → `ms \| null` | Accepts `YYYY`, `YYYY-MM`, `YYYY-MM-DD`, `YYYY-MM-DD HH:MM[:SS]`, `YYYY-MM-DDTHH:MM`, German `DD.MM.YYYY[ HH:MM]`, `-500` / `-0500-03-01` (negative years). Returns null if invalid or outside the JS Date range. |
| `MIN_T` / `MAX_T` | Earliest / latest representable time (±8.64e15 ms, about ±275 000 years). |
| `format(ms, mode)` → `string` | `mode`: `"input"` (default: `YYYY-MM-DD HH:MM`, time dropped if exactly 00:00), `"full"` (always with time), `"date"`, `"short"` (human: `1 Mar 2026 14:30`). |
| `formatDuration(ms)` → `string` | `"2 h 15 min"`, `"3 d 4 h"`, `"1 y 2 mo"`… |
| `UNITS` | Ordered array of `{ key, unit, step, approx }`; `unit` in `minute,hour,day,week,month,year`, `approx` = approx. ms. |
| `floor(ms, unit, step)` / `add(ms, unit, n)` | Calendar-correct floor and addition (months/years respect calendar). |
| `ticks(start, end, widthPx, minMinorPx = 60)` → `{ minor: [{t,label}], major: [{t,label}], minorUnit, majorUnit }` | Two-tier adaptive axis for the time range `[start,end]` drawn over `widthPx` pixels. Major ticks carry the context label (e.g. day / month / year), minor ticks the fine label. |
| `snapStep(setting, msPerPx)` → `{unit, step} \| null` | `setting`: `"auto"`, `"off"`, `"1min"`, `"15min"`, `"1h"`, `"1d"`, `"1mo"`, `"1y"`. `auto` picks a step that is ~8 px or more on screen. |
| `snap(ms, setting, msPerPx)` → `ms` | Rounds to nearest snap step (calendar-aware). |

## `TL.model`

| Function | Description |
|---|---|
| `createDocument()` | New doc with one row "Row 1", empty lists, `view: null`. |
| `newId(prefix)` | Unique id. |
| `addRow(doc, props?)` → row | Appends; picks next palette color. |
| `addEvent(doc, props)` → event | Requires `rowId`, `start`. Normalises `end < start` by swapping. |
| `addPhase(doc, props)`, `addSpan(doc, props)`, `addLink(doc, from, to, props?)` | `addLink` returns null for self-links or duplicates. |
| `addView(doc, { name, start, end, scroll, index? })` → view | Saved view / presentation stop. Throws unless `end > start`. `index` inserts at a position. Not counted in `extent()`. |
| `find(doc, id)` → `{ kind, item }` or null | `kind` in `row,event,phase,span,link,view`. |
| `update(doc, id, patch)` | Shallow-assigns patch, re-normalises events/spans (`end >= start`). |
| `remove(doc, ids)` | Removes items, cascading: row → its events → their links. |
| `moveRow(doc, rowId, delta)`, `moveView(doc, viewId, delta)` | Reorder. |
| `duplicate(doc, ids)` → new ids | Copies events/phases/spans (offset none). |
| `extent(doc)` → `{start, end} \| null` | Min/max over events, phases, spans. |
| `PALETTE` | 10 well-distinguishable colors (`#rrggbb`). |
| `toJSON(doc)` → string | Pretty JSON; times serialised as strings via `time.format(ms,"full")`. |
| `fromJSON(str)` → doc | Parses, validates, fills defaults, repairs dangling refs. Throws `Error` with readable message if not a timeline file. |

## `TL.Store` (undo/redo + change notification)

```js
const store = new TL.Store(doc);
store.doc                      // current document (mutate only via the methods below)
store.change(label, fn)        // fn(doc) mutates; snapshot pushed to undo; emits "change"; if fn throws, the doc is restored
store.begin()                  // start a gesture (drag): snapshot kept, no history entry yet
store.preview()                // during gesture after direct mutation of store.doc: emits "change" (no history)
store.end(label)               // finish gesture: pushes the begin() snapshot if doc actually changed
store.cancel()                 // abort gesture: restore begin() snapshot
store.undo(); store.redo(); store.canUndo(); store.canRedo()
store.replace(doc)             // new/opened doc: clears history, dirty=false
store.dirty                    // true after changes since last markSaved()
store.markSaved()
store.on("change", cb)         // cb(store); also "dirty" when dirty flag flips
```

Selection, zoom and scroll are UI state and are **not** in the store (but the UI writes `doc.view`
quietly before saving).

## `TL.fileio`

| Function | Description |
|---|---|
| `open()` → `Promise<{doc, name} \| null>` | File System Access API picker (`.json`), fallback `<input type=file>`. null if cancelled. |
| `save(doc, {saveAs})` → `Promise<name \| null>` | Writes to the remembered handle; `saveAs` or no handle → picker. Fallback: download. |
| `currentName()` / `reset()` | Name of the current file / forget the handle (on New). |
| `autosave(doc)` / `restoreAutosave()` → doc or null / `clearAutosave()` | localStorage crash recovery. |
| `pickFile(accept)` → `Promise<File \| null>` | Generic picker (used by import). |
| `download(blob, filename)` | Trigger a download (used by export). |

## `TL.importer`

| Function | Description |
|---|---|
| `readTable(file)` → `Promise<string[][]>` | `.csv`/`.tsv`/`.txt` (delimiter auto-detected `; , \t`, quoted fields, BOM) or `.xlsx` (first sheet, via `TL.xlsx`). Excel date serials become `YYYY-MM-DD HH:MM` strings. |
| `guessMapping(header)` → `{row, label, start, end, color, notes}` | Column indexes (or -1), matching English and German header names (Row/Group/Zeile/Gruppe/Prozess, Label/Title/Name/Ereignis, Start/Begin/Beginn/Von/Datum, End/Ende/Bis, Color/Farbe, Notes/Notizen/Beschreibung). |
| `apply(doc, table, mapping, {hasHeader})` → `{added, skipped, errors[]}` | Adds events; creates rows by name when missing. Mutates doc (call inside `store.change`). |

## `TL.xlsx`

`read(arrayBuffer)` → `Promise<string[][]>`: minimal .xlsx reader (zip via `DecompressionStream('deflate-raw')`,
shared strings, first worksheet; date-formatted cells are converted).

## UI (owned by the UI agent)

Rendering, layout (lane stacking of overlapping events, label placement), interaction (drag, resize,
zoom, pan, links), inspector, toolbar, import dialog, and export (SVG / PNG / Print→PDF) live in `js/ui/*`.

Notes on the UI internals other modules rely on:

- `TL.layout.compute(doc, view, opts?)` → `{ rows, rowById, boxes, height, band, topH }`. `band` is
  `TL.layout.markers(doc)`: spans packed into sub-rows by time overlap, phase flags in their own sub-row
  below (zoom independent, so the header does not jump while zooming). `topH` = axis + band height; the
  live view sets the CSS variable `--top-h` from it, the export uses it too.
  `opts.drag = { float: {id: true}, lanes: {id: lane}, rowH: {rowId: px} }` is used during an event drag:
  dragged events float on top in their original lane and rows keep their height from the drag start.
- `TL.render.routeLink(fromBox, toBox, width)` → `{ d, head, mx, my, minX, maxX }`: link path. Leaves the
  source through its right edge, or its bottom/top edge when an outside label sits there; enters the target
  from the left when there is room, otherwise drops vertically into its top/bottom edge (touching,
  overlapping and backward links); same-lane links hop over (forward) or under (backward).
- The live body only draws rows within one screen above/below the visible part (`ctx.clipY`); exports
  draw everything. SVG x coordinates are clamped (`TL.layout.clampX`) so very long items stay drawable
  at deep zoom.
- Saved views, presentation and minimap (`js/ui/views.js`, `present.js`, `minimap.js`, loaded after
  `interact.js`):
  - `TL.views`: capture (`V`, inserted after the active view, named after its range, e.g.
    "14 – 24 Oct 1962"; "Update" renames it along while the name is still that range text), jump (`1`–`9`, list, minimap markers),
    list popover (rename, reorder by drag or up/down, update to the current view, delete; all via
    `store.change`; outside clicks close it, except on the overview strip). `app.activeViewId` (UI
    state) is the view last jumped to or saved; prev/next start from it (from its old position when
    it was deleted). Jumping never touches the document (no dirty flag, no undo entry). Jumps animate along `TL.views.zoomPath(a, b)` (van Wijk & Nuij smooth zoom/pan in
    1-D: a pure zoom is log-linear, long pans zoom out on the way), 500–750 ms ease-in-out, vertical
    scroll interpolated; instant with `prefers-reduced-motion`. `app.showExact(start, end)` shows a
    time range exactly across the current body width.
  - `TL.present`: `F5` (from the first view), `Shift+F5` (from the current view), Esc ends. F5 never
    reloads the page. Next: PageDown, →, ↓, Space, Enter, N, click; previous: PageUp, ←, ↑,
    Backspace, P; Home/End, `1`–`9`; `B` or `.` black screen (any key returns); `M` overview.
    Toasts are hidden and the pointer hides after 2.6 s without movement. Opening another document
    ends the presentation.
    `app.presenting` makes the live render drop selection, link handles and hints, and makes
    `interact.js` read-only (drag pans, click = next view, wheel zooms; keys go to `TL.present.onKey`).
    Full screen via `requestFullscreen`, falling back to hiding the chrome only. The timeline is
    scaled with CSS `zoom` (`app.uiScale = scaleFor(w, h)`: min(w/1280, h/720) within 1–3), so every
    16:9 screen shows the 1280×720 layout, enlarged; pointer coordinates are divided by it. The
    indicator pill is scaled by 0.8 × that. Rows fill the screen: after `compute`, the live render
    calls `TL.layout.stretch(lay, scroller.clientHeight, FILL_MAX = 3, basis)` (presenting only;
    editor, exports and print use the natural layout; `--top-h` is set before the scroller is
    measured). `fillHeights` shares the spare height evenly between rows, each at most 3× its natural
    height (water filling, integer px, sum ≤ available); nothing changes when the rows already fill
    the screen. Lane blocks stay centred (`row.pad` = space above them, also used as the header
    name's top margin); boxes move along, so links, hit-testing and `rowAt` follow. Heights depend
    only on the doc, the zoom's lane counts and the available height, so they are recomputed on every
    render (resize, full screen, minimap toggle). During an animated jump (`TL.views.jump()` =
    `{from, to, e}`) the caps are measured against `basis`, the natural heights of the start and
    target views blended by the eased progress (cached per jump), so a lane that appears on the way
    moves things by one lane height as in the editor, not by three; at rest `basis` is null. The
    shown range is locked and re-applied when the screen size changes, until the user pans/zooms.
  - `TL.minimap`: canvas strip in the third grid row of `.timeline`. The document layer is drawn to
    an offscreen canvas only when the doc or size changes (`docChanged()`); each render only blits
    it and draws the viewport frame. Shown state in localStorage (`timeline.minimap`) for the
    editor; separately toggled (default hidden) while presenting. Rows become colour bands when
    each gets at least 4 px; otherwise the strip draws a neutral density chart (events running per
    pixel column, square-root scale). View markers are spread apart when they would overlap. Pure
    helpers `domain`, `scale`, `hitFrame`, `bands`, `density`, `spread` are unit-tested.
