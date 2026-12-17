# Timeline

A small, local timeline editor for processes, incidents and historical sequences. It needs nothing to install: open `index.html` in Microsoft Edge or Google Chrome. It runs entirely offline, has no dependencies and sends no data anywhere.

## Features

- **Events**: periods that last minutes to years, and single moments (milestones).
- **Rows**: group events by process or actor. Overlapping events in a row stack into lanes automatically, so labels stay readable.
- **Colours and labels**: rows and events have colours. A label sits inside the bar when it fits and to the right of it otherwise.
- **Phase lines**: labelled vertical lines.
- **Spans**: labelled, shaded time ranges across all rows.
- **Dependency arrows**: link one event to the next.
- **Editing**:
  - Type dates in the inspector (`2026-03-01 14:30`, `01.03.2026 14:30`, `2026-03`, `1962`, `-0044-03-15`, …).
  - Or drag the bars: move in time, move to another row, drag an edge to resize.
  - Snapping is adjustable; hold Alt while dragging to turn it off.
- **Zoom**: from minutes to millennia, with an adaptive two-level time axis.
- **Display settings** ("Aa" button): text size S–XL, row spacing, presentation text size and times on labels. They are saved in the timeline file, so exports and presentations look the same on every PC.
- **Minimap**: an overview strip of the whole timeline. Click or drag it to navigate.
- **Saved views and presentation mode**: save important views and step through them full screen with smooth transitions. Works with presenter clickers.
- **Undo/redo**, autosave to the browser as crash recovery, and a warning before closing with unsaved changes.
- **Files**: one timeline is one readable `.json` file. In Edge/Chrome, *Save* writes back to the same file.
- **Import** CSV or Excel `.xlsx`. German and English column names, `;` or `,` separators and Excel dates are recognised.
- **Export** SVG, PNG or PDF (through the print dialog, "Save as PDF").

## Start on Windows 11

1. Download or clone the repository, e.g. *Code → Download ZIP*, and unzip it.
2. Double-click **`Timeline.cmd`**. It opens the app in Edge as its own window.
   You can also open `index.html` in Edge or Chrome directly.
3. Optional: open `examples/cuban-missile-crisis.json` (folder icon) to see an example. It includes 5 saved views; press F5 to present it.

Firefox works too, but it cannot write back to an opened file: *Save* downloads a new copy instead.

## Using it

All buttons have tooltips; hover over them to see what they do and their shortcuts.

| Action | How |
|---|---|
| New event | Double-click empty space in a row, or use the toolbar |
| Move / resize | Drag a bar / drag its left or right edge |
| Edit exact times, colour, notes | Select the item; use the inspector on the right |
| Link two events | Link tool (`L`): click the source, then the target. Or drag the small handle on a selected event |
| Zoom | Ctrl + mouse wheel, `+` / `−`, fit all with `F` |
| Pan in time | Shift + wheel, or drag the empty background |
| Multi-select | Shift- or Ctrl-click |

## Display settings

The **Aa** button opens a small menu:

| Setting | Options | Affects |
|---|---|---|
| Text | S / M / L / XL | Editor, presentation and exports |
| Spacing | compact / normal / roomy | Editor, presentation and exports |
| Presenting | 80% / Auto / 125% / 150% | Text size in presentation mode (Auto fits the screen) |
| Times | Off / Start / Range | Shows times in labels, e.g. "08:00–09:30 Briefing". The format follows the zoom: hours, days, months or years |

Changes can be undone and are saved in the timeline file.

## Presenting

1. Navigate to an important view and press **V** (or the bookmark button) to save it. Repeat for each view.
   The views list (stacked bookmarks button) lets you jump to a view, rename it (double-click), reorder it (drag), update it to the current view (camera) or delete it.
2. Press **F5** (or the play button) to start full screen from the first view. **Shift+F5** starts from the current view.
3. Step through:

| Keys | Action |
|---|---|
| PageDown, →, ↓, Space, Enter, click | Next view (presenter clickers send PageDown/PageUp) |
| PageUp, ←, ↑, Backspace | Previous view |
| Home / End, 1–9 | First / last view, or view n |
| B or `.` | Black screen (any key returns) |
| M | Show/hide minimap |
| Esc | End presentation |

The timeline can't be edited while presenting, so you can't change anything by accident. Each saved time range is shown exactly at any screen resolution, and text is enlarged on large screens and projectors.

**Shortcuts:**

| Keys | Action |
|---|---|
| Ctrl+S / Ctrl+Shift+S | Save / Save as |
| Ctrl+O | Open |
| Ctrl+P | Print / PDF |
| Ctrl+Z / Ctrl+Y | Undo / Redo |
| Delete | Delete selection |
| Ctrl+D | Duplicate |
| Ctrl+A | Select all events |
| Esc | Cancel |
| I | Show/hide inspector |
| M | Show/hide minimap |
| V | Save current view |
| 1–9 | Jump to saved view 1–9 |
| F5 | Present |

## Import format

The first sheet of an `.xlsx`, or any CSV/TSV file. The import dialog guesses which column is which and lets you correct it:

| Field | Recognised headers (examples) |
|---|---|
| Row | Row, Group, Process, Zeile, Gruppe, Prozess, Akteur |
| Label | Label, Title, Name, Event, Ereignis, Bezeichnung |
| Start | Start, Begin, Date, Beginn, Von, Datum |
| End (optional, empty = moment) | End, Until, Ende, Bis |
| Colour (optional, `#rrggbb`) | Color, Farbe |
| Notes (optional) | Notes, Notizen, Beschreibung, Kommentar |

See `examples/import-example.csv`.

## File format

Plain JSON. Times are written as `YYYY-MM-DD HH:MM` without a time zone (what you type is what is stored):

```json
{ "format": "timeline-app", "version": 1, "title": "…",
  "rows":   [{ "id": "r1", "name": "Process A", "color": "#4477aa" }],
  "events": [{ "id": "e1", "rowId": "r1", "label": "Kick-off", "start": "2026-03-01 08:00", "end": "2026-03-01 09:30", "color": null, "notes": "" }],
  "phases": [{ "id": "p1", "label": "Phase 1", "time": "2026-03-01 00:00", "color": "#555555", "dash": true }],
  "spans":  [{ "id": "s1", "label": "Exercise", "start": "2026-03-01 00:00", "end": "2026-03-03 00:00", "color": "#ccbb44", "opacity": 0.18 }],
  "links":  [{ "id": "l1", "from": "e1", "to": "e2", "label": "", "color": "#555555" }],
  "settings": { "textSize": "m", "density": "normal", "presentText": 1, "labelTimes": "off" },
  "views":  [{ "id": "v1", "name": "Overview", "start": "…", "end": "…", "scroll": 0 }],
  "view":   { "start": "…", "end": "…" } }
```

## Development

Plain HTML, CSS and classic JavaScript, with no build step (ES modules don't load from `file://`). The module layout and API are in [ARCHITECTURE.md](ARCHITECTURE.md).

```sh
npm test          # node --test tests/*.test.js  (core logic, Node 20+)
```

The example timeline is for illustration only; its times are approximate.

## License

MIT
