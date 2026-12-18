# Timeline

A local timeline editor for processes, crises and historical sequences. It runs offline in Edge or Chrome, also from a USB stick. Nothing to install, no dependencies, no data sent anywhere.

![Timeline with row groups, uncertain dates and the inspector](docs/screenshot.png)

## Start

1. Download `timeline-<version>.zip` from the [latest release](https://github.com/plusk0/timeline/releases/latest) and unzip it.
2. Double-click **`Timeline.cmd`** (opens in Edge as its own window), or open `index.html`.
3. Try the example: ☰ → Open → `examples/cuban-missile-crisis.json`, then press **F5** to present it.

Timelines are plain `.json` files. In Edge/Chrome, *Save* writes back to the same file. Firefox downloads a copy instead.

## Features

- **Events and milestones**, from minutes to millennia, BC dates included
- **Rows and collapsible row groups**; overlapping events stack automatically
- **Uncertain dates**: earliest start / latest end, drawn as fading tails
- **Phase lines, shaded spans and dependency arrows**
- **Tags, search and filter**: dim or hide everything else
- **Table view**: sortable, editable list of all events
- **Saved views and presentation mode**, with presenter clicker support
- **Minimap**; display settings for text size, spacing and times on labels
- **Import** CSV/Excel · **Export** SVG, PNG, PDF, CSV

| Table view (with search) | Presentation mode |
|---|---|
| ![Table view](docs/table.png) | ![Presentation](docs/presentation.png) |

## Using it

Every button has a tooltip with its shortcut. File commands are in the **☰** menu.

| Task | How |
|---|---|
| Add an event | Double-click in a row, or use the toolbar |
| Move / resize | Drag a bar or its edges (Alt = no snapping) |
| Edit details | Select it, then use the inspector: times, tags, uncertainty, colour, notes, source |
| Link events | `L`, then click source and target |
| Group rows | Ctrl-click row headers, then *Group rows*; the chevron collapses the group |
| Zoom / pan | Ctrl+wheel, `+`/`−`, `F` to fit · Shift+wheel or drag the background |
| Search / table | Ctrl+F · `T` |
| Save a view / present | `V` · F5, then PageDown/PageUp, `B` for a black screen, Esc to end |
| Undo / redo | Ctrl+Z / Ctrl+Y |

## Import and export

CSV or Excel (`.xlsx`, first sheet). Column names are recognised in English and German, e.g.:

- Row/Zeile
- Group/Gruppe
- Label/Ereignis
- Start/Beginn
- End/Ende
- Earliest start
- Latest end
- Tags
- Color/Farbe
- Notes/Notizen
- Source/Quelle (also Reference, Ref, Beleg, URL)

Dates like `2026-03-01 14:30` and `01.03.2026 14:30` work. ☰ → Export → CSV writes the same columns, so you can edit in Excel and import again. See `examples/import-example.csv`.

## Development

Plain HTML, CSS and classic JavaScript, with no build step. The structure and API are in [ARCHITECTURE.md](ARCHITECTURE.md).

```sh
npm test                          # unit tests (Node 20+)
scripts/make-release.sh v1.1.0    # dist/timeline-v1.1.0.zip
```

The example is for illustration only; its times are approximate. License: MIT.
