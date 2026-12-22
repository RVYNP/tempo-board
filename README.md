# Tempo Board

An animated motion board that runs in the browser, after László Moholy-Nagy's *Dynamik der Gross-Stadt*.

![One full loop of a black and off-white board: columns of arrows, halftones, dot fields, op-art lines, gears and TEMPO type scroll down in steps](docs/loop.gif)

Every board is a grid of tall columns filled with arrows, gears, stripes, numerals, captions and eight families of generated patterns. The columns slide and scroll through an eight-beat loop, stepped at 12 frames per second. Everything is printed in two colors, ink and paper, and can then be shown as a CRT, LCD or LED screen. The same seed and settings always give the same board.

## Colors and grids

Any two colors work, on grids from 4 × 6 to 8 × 10.

| 6 × 8, Signal Red | 4 × 6, Prussian | 8 × 10, Inverted |
|---|---|---|
| ![Red board with TEMPO type, arrows and gears](docs/board-red.png) | ![Dark blue board with four wide columns and the numeral 01](docs/board-prussian.png) | ![Off-white on black board with eight narrow columns](docs/board-inverted.png) |

## Patterns

All eight are drawn by code from a seed, then turned into halftone dots.

| Photogram | Moiré | Slit-Scan | Liquid Litho |
|---|---|---|---|
| ![Overlapping discs and rings with soft shadows](docs/patterns/photogram.png) | ![Checkered rays bursting from one point](docs/patterns/moire.png) | ![Repeated arcs cut by vertical bands](docs/patterns/slitscan.png) | ![Flowing contour lines like ink in water](docs/patterns/liquid.png) |

| Macro Glyph | Shadow Fold | Dot Lattice | Woodcut Card |
|---|---|---|---|
| ![Huge cropped curves with crosshair marks](docs/patterns/macroglyph.png) | ![Folded planes with striped shadows](docs/patterns/shadowfold.png) | ![Diagonal grid of small solid and hollow dots](docs/patterns/dotlattice.png) | ![Four cards with patterned cloak shapes](docs/patterns/woodcut.png) |

## Screens

A board can stay a print, or be shown on one of three screens. These are full-size details:

| CRT | LCD | LED |
|---|---|---|
| ![Detail of the board with scanlines and a soft edge](docs/screens/crt.png) | ![Detail of the board in square pixels with colored edges](docs/screens/lcd.png) | ![Detail of the board in round dots](docs/screens/led.png) |

Six effects work on the print and on every screen. Each has a slider and is off by default.

| Glow | Tear | Datamosh |
|---|---|---|
| ![Light spreading from the paper into the black](docs/screens/glow.png) | ![Horizontal bands shifted sideways](docs/screens/tear.png) | ![Blocks of the board displaced and smeared](docs/screens/datamosh.png) |

| Broken panel | Signal noise | RGB split |
|---|---|---|
| ![Black patches with blue edges and thin colored lines](docs/screens/broken.png) | ![Snow and jagged edges over the board](docs/screens/signal.png) | ![Red and blue shifted apart around every shape](docs/screens/rgbSplit.png) |

This is [`examples/television.json`](examples/television.json), a CRT with some glow, noise and RGB split:

![Mint green board on a curved screen with ON AIR type](docs/board-television.png)

## Quick start

There is nothing to build or install. Serve the folder and open it in a browser with WebGL 2:

```bash
python3 -m http.server 8080
```

Then open <http://127.0.0.1:8080/>. The page loads three.js from jsDelivr and its fonts from Google Fonts, so it needs an internet connection.

To open a saved board, add its address: <http://127.0.0.1:8080/?spec=examples/board.json>.

## Working with a coding agent

[AGENTS.md](AGENTS.md) tells a coding agent how to make a specific board from JSON, export it without opening a window, and add new patterns. You can ask for something like:

> Read AGENTS.md, then make me a dark blue 4 × 6 board that says SIGNAL, and export it as a PNG and an MP4 loop.

A board is a short JSON file. Anything you leave out keeps its default. This one makes the blue board above:

```json
{
  "state": {
    "seed": 4711,
    "gridCols": 4,
    "gridRows": 6,
    "plateSeed": 77,
    "inkHex": "#102C57",
    "paperHex": "#F4EFE2",
    "heroWord": "SIGNAL",
    "heroSub": "MOTION STUDY / SERIES 01",
    "numeral": "01",
    "captions": ["CITY · MOTION · CAMERA-EYE", "GLASS · STEEL · CONCRETE · LIGHT"]
  }
}
```

Save it as `signal.json` and export it, after the one-time setup in [AGENTS.md](AGENTS.md#make-a-board-and-export-it):

```bash
.venv/bin/python tools/export_board.py --spec signal.json --still out/signal.png
```

## What you can change

![The app, with the board on the left and its controls on the right](docs/app.png)

- **Grid:** 4, 6 or 8 columns, 6, 8 or 10 rows, frame and rule thickness, how many gears appear, and a seed that reshuffles the layout.
- **Patterns:** a mix of all eight families, or one of Photogram, Moiré, Slit-Scan, Liquid Litho, Macro Glyph, Shadow Fold, Dot Lattice and Woodcut Card. They have their own seed, plus complexity and chaos sliders.
- **Text:** three sets of ready-made copy, or your own. Click any text on the board to edit it. Type shrinks and wraps to fit its cell.
- **Color:** any ink and paper pair, photo contrast, halftone screen from 0 to 90 LPI, and film grain.
- **Screen:** print, CRT, LCD or LED, the number of lines or diodes, six effects, and six ready-made looks.
- **Motion:** 8, 12, 24 or 60 steps per second, hold time, slide speed and how sharply the slides snap.
- **Photos:** drop your own images onto the board to use them in place of the patterns. They stay in your browser.
- **Export:** a PNG of the current frame, a WebM of one loop, or a JSON file that brings the board back.

Arrows on a board never point at each other.

## Shortcuts

| Key | Action |
|---|---|
| `Space` | Play or pause |
| `←` `→` | Previous or next beat |
| `R` | Shuffle the grid |
| `G` | Regenerate the patterns |
| `1` to `9` | Pick a pattern family (`1` or `0` for the mix) |
| `H` | Show or hide the controls |
| `I` | Open or close the photo guide (`Esc` also closes it) |

Clicking an empty part of the board moves on one beat.

## Files

| File | What it does |
|---|---|
| `index.html`, `style.css` | The page and its controls |
| `app.js` | Drawing, animation, text, export and import |
| `grid.js` | Grid layout, arrow rule and loop movement |
| `generators.js` | The eight pattern families |
| `spec.js` | Every board setting with its range and default |
| `examples/board.json` | A complete board to start from |
| `examples/television.json` | The same kind of board on a CRT |
| `tools/export_board.py` | Exports stills and loops from the command line |
| `tools/check_grid.mjs` | Checks the arrow rule and the loop |

## Inspiration

| Reference | What it became |
|---|---|
| László Moholy-Nagy, *Dynamik der Gross-Stadt*, [pages 120–121](https://haab-digital.klassik-stiftung.de/viewer/image/1773110993/134/) of *Malerei, Photographie, Film* (Bauhausbücher 8, 1925) | The board itself: the heavy black grid, TEMPO, the 8, the gear, the arrow and the "5 Sekunden lang schwarze Leinwand" line |
| Xylor Jane, [*Dancing Dogs*](https://canadanewyork.com/exhibitions/second-saturn-return), 2022, oil on denim over panel | Dot Lattice |
| Playing cards in the [Later Portuguese pattern](https://i-p-c-s.org/pattern/ps-32.html), International Playing-Card Society, Pattern Sheet 32 | Woodcut Card |
| Franco Grignani, *Diacronica 1*, 1965, printed in [*graphic design* no. 28](https://archive.org/details/graphic-design-1967) (Japan, 1967) | Moiré |

This is a new work, not a reproduction. Everything on the board is drawn by code, and none of the originals are included here.

Third-party code and fonts are listed in [THIRD_PARTY.md](THIRD_PARTY.md).

## License

[MIT](LICENSE) © 2026 RVYNP
