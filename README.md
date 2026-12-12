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

**Drawing** — brush with a stabiliser, hard pencil, eraser, line, rectangle, ellipse, fill bucket (tolerance + close gaps), eyedropper, move/select, pan. Right-drag paints with the secondary colour. `[` `]` change brush size, `X` swaps colours, `Shift` constrains lines and shapes.

**Animation** — frame-per-layer timeline with thumbnails, add / duplicate / copy / paste / delete / reorder frames, multiple layers (add, duplicate, delete, hide, rename), playback with loop and adjustable fps.

**Onion skin** — previous frames in pink, next frames in green, with counts and opacity.

**Also** — multi-step undo/redo, palette plus recent colours, save/open `.starframe.json` projects, export the current frame as PNG, the animation as an animated GIF, or as WebM video.

## Keyboard

| Key | Action |
| --- | --- |
| `B` `N` `E` `F` `L` `R` `O` `V` `I` `H` | brush, pencil, eraser, fill, line, rect, ellipse, move, eyedropper, pan |
| `Space` | play / pause |
| `←` `→` `Home` `End` | step frames |
| `⌘Z` / `⇧⌘Z` | undo / redo |
| `⌘D` `⌘C` `⌘V` | duplicate / copy / paste frame |
| `⌘S` | save project file |
| `K` | toggle onion skin |
| `+` `-` `0` | zoom in / out / fit |

## Project file

`.starframe.json` holds the project name, canvas size, fps, layers, and every cel as a PNG data URL, so a file opens anywhere the app runs.

## Licence

MIT
