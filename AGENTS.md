# Guide for coding agents

This repository is a web page that draws an animated two-color print board: a grid of columns filled with arrows, gears, stripes, type and generated patterns, moving through a seamless eight-beat loop. A board is fully described by a JSON file, the **board spec**. The same spec gives the same board every time.

It is plain JavaScript modules with no build step. Run every command below from the repository root.

## Make a board and export it

1. Copy `examples/board.json` and change the fields you need. The [spec table](#board-spec) lists them all.
2. Install the export tool's one dependency (once). Python 3.10 or newer is required, and `ffmpeg` if you want MP4 files:

   ```bash
   python3 -m venv .venv
   .venv/bin/python -m pip install playwright
   .venv/bin/python -m playwright install chromium
   ```

3. Export. The tool starts its own server and a headless browser, and closes both when it is done:

   ```bash
   # One still (about 10 seconds)
   .venv/bin/python tools/export_board.py --spec examples/board.json --still out/board.png

   # One full loop as MP4 (one to two minutes)
   .venv/bin/python tools/export_board.py --spec examples/board.json --loop out/board.mp4

   # One full loop as numbered PNG frames
   .venv/bin/python tools/export_board.py --spec examples/board.json --frames out/frames
   ```

4. Open the PNG and look at it. See [Check the result](#check-the-result).

| Option | Meaning |
|---|---|
| `--spec FILE` | Board spec. Without it you get the board the page opens with. |
| `--time SECONDS` | Position in the loop for `--still`. Default: the spec's `elapsed`. |
| `--width PIXELS` | Default 1420. The height is always width ÷ 1.42. For `--loop`, both must be even: 1420 and 2840 work. |

Halftone dots and grain are drawn per pixel, so a different width gives a slightly different texture. Use 1420 or more: below that the smallest type breaks up.

The page loads three.js from jsDelivr and fonts from Google Fonts. Without internet access it does not run.

## Open a board in a browser

```bash
python3 -m http.server 8080
```

- `http://127.0.0.1:8080/` opens the default board.
- `http://127.0.0.1:8080/?spec=examples/board.json` opens a spec. The address is relative to the page. A spec on another site works only if that site allows cross-origin requests.

Opening `index.html` directly from disk does not work, because browsers block JavaScript modules there.

### Script API

`window.dynamik` lets you drive the page from a browser tool:

| Call | Result |
|---|---|
| `await dynamik.ready` | Waits for the fonts and any `?spec=` board. Do this first. It fails if the spec is bad. |
| `await dynamik.load(spec)` | Loads a spec object. |
| `dynamik.spec()` | The current board as a spec object. |
| `dynamik.renderPng(seconds, width)` | A PNG data URL. Defaults: the current position, 1420. |
| `dynamik.loopInfo()` | `{ fps, beatDuration, loopDuration, totalFrames }` |

## Board spec

```json
{ "version": 3, "source": "dynamik-typophoto", "state": { "seed": 4711, "gridCols": 6 } }
```

Only `state` is read. `version` and `source` are written by the app for your information. Fields you leave out keep their current value, which is the default on a freshly loaded page. A value of the wrong type or outside its range rejects the whole spec with an error that names the field. Unknown fields are ignored with a console warning.

[`examples/board.json`](examples/board.json) is a complete spec with every field. The page's EXPORT JSON button writes the same format, and `spec.js` is the source of this table.

### Grid

| Field | Type and range | Default | Effect |
|---|---|---|---|
| `seed` | integer, 0 to 4294967295 | `1927` | Which cell goes where. `1927` with 4 columns and 6 rows is a hand-composed layout. |
| `gridCols` | 4, 6 or 8 | `6` | Columns |
| `gridRows` | 6, 8 or 10 | `8` | Cells in each column |
| `bezelWidth` | number, 0.25 to 3 | `1` | Thickness of the outer frame and margin |
| `dividerWidth` | number, 0.2 to 2.5 | `1` | Thickness of the black rules between cells |
| `cogAmount` | number, 0 to 1 | `1` | Share of gear cells that show a gear. The rest show a pattern. |

### Patterns

| Field | Type and range | Default | Effect |
|---|---|---|---|
| `plateMode` | `mix`, `photogram`, `moire`, `slitscan`, `liquid`, `macroglyph`, `shadowfold`, `dotlattice` or `woodcut` | `mix` | Pattern family. `mix` uses all eight, one for each of the board's eight patterns. |
| `plateSeed` | integer, 0 to 4294967295 | `402` | Variation within the family |
| `complexity` | number, 0.2 to 1 | `0.65` | More and finer shapes |
| `chaos` | number, 0 to 1 | `0.45` | More distortion |
| `featuredPhotoOffset` | integer, 0 to 7 | `0` | Moves the eight patterns round to different cells |
| `livePlates` | boolean | `true` | Patterns move with the loop. `false` freezes them. |
| `frozenPlatePhase` | number, 0 to 1 | `0` | The point in the loop where patterns freeze |

### Print

| Field | Type and range | Default | Effect |
|---|---|---|---|
| `inkHex` | `"#RRGGBB"` | `"#0B0B0C"` | Ink color |
| `paperHex` | `"#RRGGBB"` | `"#EFECE3"` | Paper color |
| `contrast` | number, 0.7 to 2.5 | `1.4` | Contrast of the patterns |
| `lpi` | integer, 0 to 90 | `45` | Halftone lines per inch. Lower means bigger dots. 0 and 1 turn the dots off. |
| `grain` | number, 0 to 0.8 | `0.3` | Paper and film grain |

### Text

All text is printed in capitals. An empty string leaves that spot blank.

| Field | Type and range | Default | Effect |
|---|---|---|---|
| `heroWord` | text, up to 24 characters | `"TEMPO"` | The large word |
| `heroSub` | text, up to 48 | `"DYNAMIK DER / GROSS-STADT"` | Under the large word. `/` starts a new line. |
| `numeral` | text, up to 8 | `"8"` | The large number |
| `numeralTag` | text, up to 32 | `"TAKT / NR."` | Small label by the number |
| `blackoutCue` | text, up to 72 | `"5 SEKUNDEN LANG SCHWARZE LEINWAND"` | The black cell and the black-out banner |
| `blackoutMeta` | text, up to 64 | `"KINO-TAKT // HARD BLACK-OUT \| 05.00 SEC · SCHNITT"` | Small print on the banner. `\|` separates left from right. |
| `headerStamp` | text, up to 48 | `"BAUHAUS · 1927 \| BL. 02"` | Small print above the large word. `\|` separates left from right. |
| `captionFooter` | text, up to 56 | `"TYPOPHOTO · 1927 · OPTIK / BEWEGUNG"` | Small print under each caption |
| `captions` | list of strings | four German captions, see `spec.js` | Caption cells. `·`, `—` and `/` start a new line. |
| `displayFont` | `barlow`, `grotesk`, `plexmono` or `georgia` | `barlow` | Typeface. Georgia is not loaded by the page and must be installed on the machine. |
| `hideTextBlocks` | boolean | `false` | `true` shows patterns in the text cells |
| `blackoutSlam` | boolean | `true` | The full-width black banner that slides in near the end of beat 5 and leaves at the end of beat 6 |

In the table, `\|` is an escaped `|`. Write a plain `|` in JSON.

### Motion and position

| Field | Type and range | Default | Effect |
|---|---|---|---|
| `fps` | 8, 12, 24 or 60 | `12` | Steps per second |
| `whip` | number, 0.65 to 0.96 | `0.85` | How sharply each slide snaps |
| `holdDuration` | number, 0.2 to 2.4 | `0.85` | Seconds each beat stands still before it moves |
| `cascadeSpeed` | number, 0.5 to 2.2 | `1` | Speed of the move. It lasts 0.54 ÷ `cascadeSpeed` seconds. |
| `elapsed` | number, 0 or more | `0` | Position in seconds |
| `playing` | boolean | `true` | Whether the page plays on load. It does not affect exports. |

To show a certain beat, set `elapsed` from these:

- One beat lasts `holdDuration + 0.54 / cascadeSpeed` seconds. A loop is eight beats.
- Beat `n` (1 to 8) starts at `(n - 1) × beat length` and stands still for `holdDuration` seconds. Aim for the middle of that.

In `examples/board.json` a beat is 1.5 seconds, so `7.9` lands on beat 6, with the black-out banner across the board.

Uploaded photos are not part of a spec. A board that uses them is saved with the last pattern family instead.

## Add a pattern

Patterns live in `generators.js`. Each one is a function that paints a grayscale square, which the board then turns into halftone dots.

1. Write the function next to the others:

   ```js
   function drawRings(ctx, w, h, rng, complexity, chaos, phase) {
     ctx.fillStyle = '#000';
     ctx.fillRect(0, 0, w, h);
     const count = Math.round(6 + complexity * 14);
     const cx = w * (0.5 + (rng() - 0.5) * chaos);
     const cy = h * (0.5 + (rng() - 0.5) * chaos);
     const gap = (Math.hypot(w, h) * 1.2) / count;
     ctx.strokeStyle = '#fff';
     ctx.lineWidth = gap * 0.45;
     for (let i = 0; i <= count; i++) {
       ctx.beginPath();
       ctx.arc(cx, cy, (i + phase) * gap, 0, TAU); // moves out by one ring per loop
       ctx.stroke();
     }
   }
   ```

2. Add `{ id: 'rings', label: 'Rings', shortDesc: 'Concentric rings moving outward' }` to the end of `GENERATOR_MODES`. The spec then accepts `"plateMode": "rings"`.
3. Add a case to the `switch` in `drawPlate`:

   ```js
   case 'rings':
     drawRings(ctx, width, height, rng, comp, ch, ph);
     break;
   ```

4. Add a button to `#plate-mode-grid` in `index.html`:

   ```html
   <button class="mode-pill" data-mode="rings" title="Concentric rings moving outward">
     <span>Rings</span>
   </button>
   ```

Rules for a pattern:

- Paint the whole square first. The canvas still holds the previous frame.
- Use grays only. The board adds the ink and paper colors.
- Scale everything from `w` and `h`. Patterns are drawn at 384 pixels when live and 768 when frozen.
- `phase` runs from 0 to 1 over a loop. The picture at 1 must equal the picture at 0.
- Take random numbers only from `rng`, and call it the same number of times whatever `phase` is. Otherwise the pattern flickers.

Leave `CORE_MODES` alone. It is the list `mix` draws from, and changing it changes every existing `mix` board. `mix` also has exactly eight places, so a ninth entry would push one family out.

The number keys cover the first nine modes only.

## Rules that must stay true

1. **Arrows never point at each other.** No `→` may have a `←` in any column to its right, whatever the row, because the columns scroll past each other. `keepArrowsApart` in `grid.js` enforces this, so every layout must go through `buildGridPlan`.
2. **The loop is seamless.** Every track in `grid.js` ends where it starts after eight beats: the columns scroll exactly one full height and the gears make one full turn. The patterns close too. The step rate rounds the loop to whole frames, so for an exact join choose timing where `loopDuration × fps` is a whole number, as `examples/board.json` does.
3. **Text fits its cell.** Type shrinks and wraps to its cell, and is never stretched. The single-line fields fit up to their character limits, but become very small. Keep a caption under about 300 characters and 10 lines. Only the frame cuts text, as cells scroll past it and as the black-out banner slides in and out. While the banner stands still it lies on top of every rule and its text is whole. Set `blackoutSlam` to `false` if the banner must not appear.
4. **Two colors only.** Every pixel is ink, paper or a blend of the two.

## Check the result

```bash
node tools/check_grid.mjs
```

This needs Node 18 or newer. It builds 90,000 layouts and must report 0 for all three counts: facing arrows, loops that do not close, and boards that scroll backwards. Run it after any change to `grid.js`.

Then look at an exported still:

- The colors, words, column count and pattern match the spec.
- Type is Barlow Condensed (a tall, narrow, heavy sans) unless `displayFont` says otherwise.
- The board fills the image, with no blank cells. A text cell is blank only if its text is empty.

Exporting the same spec twice on the same machine gives identical files. To confirm that a code change left the look alone, export a few specs before and after and compare the files.

`check_grid.mjs` covers the movement of the grid, not the patterns. To check that a pattern closes, open the page and run this in its console. It compares the picture just before the loop ends with the one at the start, tile by tile, so a change in one corner counts too:

```js
const { drawPlate } = await import('/generators.js');
const ctx = new OffscreenCanvas(192, 192).getContext('2d', { alpha: false });
const pixels = (seed, phase) => {
  drawPlate(ctx, 192, 192, { mode: 'photogram', seed, phase });
  return ctx.getImageData(0, 0, 192, 192).data;
};
const jumps = [];
for (let seed = 1; seed <= 40; seed++) {
  const [end, start] = [pixels(seed, 0.9999), pixels(seed, 0)];
  const tiles = new Array(144).fill(0); // 12 × 12 tiles of 16 pixels
  for (let i = 0; i < end.length; i += 4) {
    const x = (i / 4) % 192;
    const y = Math.floor(i / 4 / 192);
    tiles[Math.floor(y / 16) * 12 + Math.floor(x / 16)] += Math.abs(end[i] - start[i]) / 256;
  }
  if (Math.max(...tiles) > 20) jumps.push(seed);
}
console.log('seeds that jump:', jumps);
```

Change `mode` to your pattern. The list must be empty. A pattern that moves in whole steps, as `dotlattice` does, may need a closer look by eye.
