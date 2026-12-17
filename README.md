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
- **Undo/redo**, autosave to the browser as crash recovery, and a warning before closing with unsaved changes.
- **Files**: one timeline is one readable `.json` file. In Edge/Chrome, *Save* writes back to the same file.
- **Import** CSV or Excel `.xlsx`. German and English column names, `;` or `,` separators and Excel dates are recognised.
- **Export** SVG, PNG or PDF (through the print dialog, "Save as PDF").

## Start on Windows 11

1. Download or clone the repository, e.g. *Code → Download ZIP*, and unzip it.
2. Double-click **`Timeline.cmd`**. It opens the app in Edge as its own window.
   You can also open `index.html` in Edge or Chrome directly.
3. Optional: open `examples/cuban-missile-crisis.json` (folder icon) to see an example.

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
