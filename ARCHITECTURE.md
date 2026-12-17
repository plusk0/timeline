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
`js/core/time.js, model.js, store.js, xlsx.js, importer.js, exporter.js, fileio.js`, then `js/ui/*.js`, then `js/main.js`.
(`js/ui/export.js` adds the image exports to the core `TL.exporter` object; `filter.js` and `table.js` load after `minimap.js`.)

## Document model (in memory)

```js
doc = {
  version: 1,
  title: "Untitled timeline",
  rows:   [{ id, name, color, groupId }],              // order = display order; groupId null = ungrouped
  groups: [{ id, name, color, collapsed }],            // collapsible row groups; a group's rows are
                                                       // contiguous in rows[] (model.normalizeOrder)
  events: [{ id, rowId, label, start, end, color, notes, tags, startMin, endMax }],
          // tags: string[]. startMin/endMax: ms or null = uncertainty ("earliest start" < start,
          // "latest end" > end, or > start for milestones); invalid bounds are dropped.
          // start: ms. end: ms or null (null = single moment / milestone). end >= start.
          // color: "#rrggbb" or null (null = inherit row color)
  phases: [{ id, label, time, color, dash }],          // vertical phase lines. dash: true/false
  spans:  [{ id, label, start, end, color, opacity }], // shaded background spans across all rows (0..1)
  links:  [{ id, from, to, label, color }],            // dependency arrow from event id -> event id
  views:  [{ id, name, start, end, scroll }],          // saved views / presentation stops, in order
                                                       // (time range in ms + vertical scroll in px)
  settings: { textSize: "s"|"m"|"l"|"xl", density: "compact"|"normal"|"roomy",
              presentText: 0.8|1|1.25|1.5, labelTimes: "off"|"start"|"range" },
            // display settings, stored in the file (TL.model.setSettings validates; defaults m/normal/1/off)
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
| `setSettings(doc, patch)` → settings, `normalizeSettings(raw)`, `defaultSettings()`, `SETTINGS` (allowed values) | Display settings; invalid values fall back to defaults. |
| `normalizeTags(v)`, `allTags(doc)` | Tags from array or "a, b; c"; all tags sorted. |
| `moveEvent(ev, delta)` | Shift start/end **and** startMin/endMax (use for drags). |
| `addGroup(doc, props, rowIds)` → group | New group containing rowIds (a group without rows is dropped). |
| `setRowGroup(doc, rowId, groupId\|null)`, `ungroup(doc, groupId)`, `moveGroup(doc, groupId, delta)` | Group membership / dissolve (rows stay) / reorder a whole group. `remove()` of a group = ungroup. |
| `blocks(doc)` → `[{ group\|null, rows }]` | Display blocks in order (ungrouped rows are single-row blocks). `moveRow` is block-aware: within a group, or hopping whole groups. |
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
| `guessMapping(header)` → `{row, group, label, start, end, startMin, endMax, tags, color, notes}` (`FIELDS` lists them) | Column indexes (or -1), matching English and German header names (Row/Group/Zeile/Gruppe/Prozess, Label/Title/Name/Ereignis, Start/Begin/Beginn/Von/Datum, End/Ende/Bis, Color/Farbe, Notes/Notizen/Beschreibung). |
| `apply(doc, table, mapping, {hasHeader})` → `{added, skipped, errors[]}` | Adds events; creates rows by name when missing. Mutates doc (call inside `store.change`). |

## `TL.exporter`

`toCSV(doc, { delimiter=";", bom=true, events? })` → CSV text (Excel-friendly; `events` = subset such as the
filtered list). Columns `Group, Row, Label, Start, End, Earliest start, Latest end, Tags, Color, Notes` — the
importer recognises all of them, so export → edit in Excel → import round-trips. `table(doc, events?)` → string[][].

## `TL.xlsx`

`read(arrayBuffer)` → `Promise<string[][]>`: minimal .xlsx reader (zip via `DecompressionStream('deflate-raw')`,
shared strings, first worksheet; date-formatted cells are converted).

## UI (owned by the UI agent)

Rendering, layout (lane stacking of overlapping events, label placement), interaction (drag, resize,
zoom, pan, links), inspector, toolbar, import dialog, and export (SVG / PNG / Print→PDF) live in `js/ui/*`.

Notes on the UI internals other modules rely on:

- Toolbar (`js/ui/toolbar.js`): the **File menu** (☰ in front of the title: New, Open, Save, Save as,
  Import CSV/Excel, Export SVG / PNG / Print or PDF / CSV) holds the rarely used file commands; the bar
  keeps Save, Undo/Redo, the add tools and Link (left), and search, Table, zoom (readout between the
  buttons), Snap, Display, Overview, Save view, Views, Present and Inspector (right). Snap is a magnet
  button with a menu of steps; the button names a fixed step ("1 d"), shows nothing for Auto and is
  faded when Off. `TL.ui.menu(anchor, items, opts)`: items `{icon, label, key, onClick, checked,
  disabled}`, `{sep: true}`, `{heading}`; `checked` makes radio items; a second click on the anchor
  closes the menu. `toolbar.fit()` sets `.tight` (zoom readout hidden, search field narrower) when the
  bar overflows or the title would be cut below 300 px; it runs on resize, title changes and when the
  search field opens or its count appears. Fits 1280 px with the inspector open and the search active.

- `TL.layout.compute(doc, view, opts?)` → `{ rows, rowById, boxes, height, band, topH }`. `band` is
  `TL.layout.markers(doc)`: spans packed into sub-rows by time overlap, phase flags in their own sub-row
  below (zoom independent, so the header does not jump while zooming). `topH` = axis + band height; the
  live view sets the CSS variable `--top-h` from it, the export uses it too.
  `opts.drag = { float: {id: true}, lanes: {id: lane}, rowH: {rowId: px} }` is used during an event drag:
  dragged events float on top in their original lane and rows keep their height from the drag start.
- `TL.render.routeLink(fromBox, toBox, width)` → `{ d, head, mx, my, minX, maxX }`: link path. Leaves the
  source through its right edge, or its bottom/top edge when an outside label (or a time after the bar)
  sits there (`TL.layout.rightEdge(box)` = right end of everything a box draws); enters the target
  from the left when there is room, otherwise drops vertically into its top/bottom edge (touching,
  overlapping and backward links); same-lane links hop over (forward) or under (backward).
- The live body only draws rows within one screen above/below the visible part (`ctx.clipY`); exports
  draw everything. SVG x coordinates are clamped (`TL.layout.clampX`) so very long items stay drawable
  at deep zoom.
- Display settings (`doc.settings`, `js/ui/settings.js`, toolbar "Aa"): a small popover with four
  segmented controls (ARIA radio groups; hints are tooltips), each change one `store.change('Display
  settings')`. `TL.layout.metrics(settings)` (pure) derives the sizes: text size s/m/l/xl scales the
  label, row-name, band and link text by 0.9/1/1.15/1.3 (axis text by 60 % of that) and the bar
  height with it; density compact/normal/roomy scales lane gaps, row padding and the horizontal lane
  gap by 0.8/1/1.25. `compute()` and `markers()` call `TL.layout.useSettings(doc.settings)`, which
  copies the sizes into the shared `C` (render and export read `C`) and clears the text measurement
  cache when they change; main.js copies the row-header sizes to CSS variables (`--rh-size`,
  `--rh-mid`, `--rh-chip`). So editor, presentation and SVG/PNG/print use the same sizes; the
  minimap ignores them. `labelTimes` puts `TL.layout.labelTime(ev, mode, visibleSpan)` in front of
  event labels (measured and stacked with them, drawn in the muted colour): "08:00" / "08:00–09:30"
  when the event has a time of day and less than 2 days are visible (ranges of 24 h or more get
  dates; under a minute collapses to one time), "16 Oct" / "16–22 Oct" up to ~400 days,
  "Oct–Dec 1962" up to ~30 years, then "1962–1965" (spaced dash with negative years: "-500 – -400").
  When a label fits inside its bar only without the time, it stays inside and the time is drawn after
  the bar (`box.after`, `afterX`, `afterW`; part of the lane occupancy), so bars never go empty.
  Outside labels and times after bars cut gaps into the vertical lines below them (grid, phase lines,
  span selection edges) with an even-odd clip path (`tlLabelGaps` live, `tlLabelGapsExport` in
  exports), so no line runs through a label; span shading stays. The row header column fits the
  longest row name: `TL.layout.headerWidth(doc, minW, limitW)` = name + 34 px, at least `minW`, at most
  320 px × text scale (and `limitW`). The live view sets `--header-w` on `.timeline` from it (minimum =
  the stylesheet's `--header-w`, limit 25 % of the window) before measuring the body width; exports use
  a 200 px minimum. Longer names get an ellipsis.
  `presentText` multiplies the presentation scale: `TL.present.scaleFor(w, h, k)` = auto × k, within
  0.75–4 (the pill keeps the automatic scale).
- Saved views, presentation and minimap (`js/ui/views.js`, `settings.js`, `present.js`, `minimap.js`, loaded after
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
- Groups, uncertainty, filter, table (`layout.js`, `render.js`, `filter.js`, `table.js`):
  - `TL.layout.compute` lays out **slots** in `TL.model.blocks` order: `lay.slots` = row slots
    (`{kind:'row', row, group, …}`), the thin header band of an expanded group (`{kind:'band'}`, height
    `C.GROUP_H`) and the **summary row** of a collapsed group (`{kind:'summary', rows, lanes}`).
    `lay.rows`/`rowById` hold only the row slots; `lay.groups` the bands/summaries; `summaryByRow`
    maps rows of collapsed groups to their summary. A summary row draws every member event as a small
    mark (`box.mini`, no label; at most 3 lanes, overflow shares the lane that frees first) in solid
    event colours with a white rim (bars with a dark start cap, diamonds on top), so a filter's dimming
    stays distinguishable from "collapsed". Boxes carry
    `slot`; `stretch` grows rows and summaries, bands keep their height; `slotAt(lay, y)`. Links between
    two events of one collapsed group are not drawn, others attach to the mini marks. Row headers
    (HTML `.gh` / `.rh.in-group`, export `render.headers`) follow the slots; member rows are indented
    by `GROUP_INDENT` (counted in `headerWidth`, as are group names). Collapsing is a doc change
    (`app.toggleGroup(id, all)`: chevron, Alt+click = all groups, double-click on a band/summary);
    presentation and exports render groups but never toggle them. Group UI: row inspector "Group"
    select (None / groups / New group…), Ctrl/Shift+click row headers → "Group rows"; group inspector
    (name, colour, Expanded/Collapsed, move, Ungroup, delete with rows after a confirm); Delete on a
    selected group = ungroup. Row header drag (`interact.rowDropTarget` / `applyRowDrop`, unit-tested):
    the lower half of a band or a member row joins the group, between blocks = ungrouped; group header
    drag = `moveGroup`.
  - Uncertainty: `layout.uncertainty(box)` sets `ux0`/`ux1` (tail ends, px) and `occ0`/`occ1`, which
    lane stacking uses (rows are sorted by earliest start); labels stay positioned from the bar.
    `render.body` draws fading tails (per-colour `linearGradient`s `tlFade…`, `tlFadeX…` in exports) at
    ~36 % bar height, milestones a 3 px whisker; tooltips via `render.uncertaintyText`. Label times of
    uncertain values get "≈" (`layout.isApprox`: start mode = uncertain start, range = either bound).
    The single selected event gets bracket handles at the tail ends ("[" earliest, "]" latest;
    `data-part` `umin`/`umax`; hidden where they would sit on its label or within 6 px of a bar edge,
    which stays resizable). Event drags use `TL.model.moveEvent`; edge resizes shift the matching bound
    by the same delta, and so do typed start/end edits (`TL.inspector.editStart/editEnd`, also used by
    the table and the Duration/Milestone switch), so a typed time never silently drops a bound.
  - Filter (`TL.filter`, UI state `app.filter = {q, tags, hide}`, not saved; reset on opening a file):
    `matcher(doc, f)` (pure): every query word in label/notes/tags/row/group name (case and accent
    insensitive) AND any of the chosen tags. `TL.filter.current()` → `{match, hide}` or null, passed as
    `compute(…, {filter})`: hide = left out of the layout, dim = `box.dim` (opacity `render.DIM`).
    Applies to timeline, table, minimap, presentation and SVG/PNG/print (exports show what the screen
    shows); the CSV export writes only matching events. Toolbar: magnifier → field (Ctrl+F, overriding
    the browser's find; Esc clears the query, then the tags, then closes) with match count, clear and a
    filter popover (tag chips with counts, Dim/Hide). Hiding drops hidden events from the selection.
  - Table view (`TL.table`, `#tableView`, `app.mode` 'timeline' | 'table', key T, remembered in
    localStorage): sortable columns (`table.ordered`, unit-tested), inline editing of label / start /
    end / tags / notes with the inspector's rules (`TL.inspector.editStart/editEnd`), multi-line notes
    read-only; selection shared; ↑/↓ move the selection (or between fields); double-click or the locate
    button → `app.reveal(id, {timeline: true})` centres the event on the timeline. Rebuilt on doc /
    filter / sort changes only (focused field and caret restored), selection changes only toggle classes.
    Timeline-only tools are disabled in the toolbar while the table is shown. The hidden timeline is
    not rendered then; `view.width` is taken from the table's width minus the row header column, so
    the visible range (saved with the file, used for views and new items) stays the timeline's.
  - Inspector: tag chips (`tagEditor`: Enter/comma adds, autocomplete from `allTags`, Backspace removes;
    multi-selection adds/removes for all, partial tags shown outlined) and a "± Uncertainty" disclosure
    (open when the event has bounds; earliest start / latest end, validated against start/end).
