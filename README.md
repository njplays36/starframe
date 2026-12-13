# Starframe

A 2D animation studio that runs in the browser. Frame-by-frame drawing, onion skin, layers and a timeline — no build step, no dependencies.

![Home screen](docs/home.png)

![Studio](docs/studio.png)

## Run it

Open `index.html` in a browser. That's it — the whole app is three files plus a stylesheet:

```
index.html   markup: home screen, studio layout
styles.css   design tokens and layout
engine.js    project model, drawing primitives, fill, onion skin, GIF encoder, undo
ui.js        tools, timeline, layers, playback, save/open/export
```

To serve it instead:

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

## What it does

**Start screen** — name the project, type a frame rate, set the canvas size (or pick 16:9, square, vertical). *Create project* drops you into the studio.

**Your projects** — every project is saved automatically in this browser (IndexedDB, artwork included) and listed on the start screen with a thumbnail, frame count and last-edited time. Click a card to open it — a loading bar covers the rebuild so big projects do not stutter. Each card's ⋯ menu renames, duplicates, downloads a `.str` copy, or deletes. Search and sort are in the header. In the Starframe desktop app the same library is stored on this computer instead.

**Drawing** — brush with a stabiliser, hard pencil, eraser, line, rectangle, ellipse, fill bucket (tolerance + close gaps), eyedropper, rectangular move/select, freehand lasso select (`A`) — draw a loop, then drag inside it to move the pixels, ⌥-drag to copy — and pan. **Import image** in the options bar drops a picture onto a new layer, scaled to fit and centred. Right-drag paints with the secondary colour. `[` `]` change brush size, `X` swaps colours, `Shift` constrains lines and shapes.

**Animation** — frame-per-layer timeline with thumbnails, add / duplicate / copy / paste / delete / reorder frames, multiple layers (add, duplicate, delete, hide; double-click a layer name to rename it), playback with loop and adjustable fps.

**Onion skin** — previous frames in pink, next frames in green, with counts and opacity.

**Settings** (gear, or `⌘,`) — light or dark theme, reduce motion, default brush size / line smoothing / fill tolerance, right-drag colour, transparency checkerboard, auto-fit on resize, default zoom, onion skin and loop defaults for new projects, timeline frame width, export background and scale, plus the full shortcut list. Everything is saved in the browser and applied on load; *Reset to defaults* puts it all back.

**Colour** — a colour wheel with a triangle mode (hue around the rim, saturation inside), a brightness slider, primary/secondary swatches, recent colours and the palette.

**Also** — multi-step undo/redo, save/open `.str` projects (⌘S saves to your library, ⌘E exports a `.str`), export the current frame as PNG, the animation as an animated GIF, or as WebM video.

## Keyboard

| Key | Action |
| --- | --- |
| `B` `N` `E` `F` `L` `R` `O` `V` `A` `I` `H` | brush, pencil, eraser, fill, line, rect, ellipse, move, lasso, eyedropper, pan |
| `Space` | play / pause |
| `←` `→` `Home` `End` | step frames |
| `⌘Z` / `⇧⌘Z` | undo / redo |
| `⌘D` `⌘C` `⌘V` | duplicate / copy / paste frame |
| `⌘S` | save project file |
| `⌘,` | open / close settings |
| `K` | toggle onion skin |
| `+` `-` `0` | zoom in / out / fit |

## Project file

`.str` holds the project name, canvas size, fps, layers, and every cel as a PNG data URL, so a file opens anywhere the app runs — double-click it, or use Open.

## Licence

MIT
