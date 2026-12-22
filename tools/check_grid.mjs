// Checks the grid rules without a browser: node tools/check_grid.mjs [number of seeds]
//   1. No → arrow has a ← arrow in any column to its right (they would face each other).
//   2. The end of the loop equals the start, so the loop is seamless.
//   3. Columns only ever scroll down.
import { buildGridPlan } from '../grid.js';

const seedCount = Number(process.argv[2] ?? 10000);
const COLS = [4, 6, 8];
const ROWS = [6, 8, 10];
const RIGHT = 1;
const LEFT = 2;

let plans = 0;
let arrows = 0;
let facing = 0;
let openLoops = 0;
let backwards = 0;

function checkPlan(seed, cols, rows) {
  const plan = buildGridPlan(seed, cols, rows);
  plans++;

  let rightsSoFar = 0;
  for (const { cells } of plan.columns) {
    const dirs = cells.filter((cell) => cell.kind === 'arrow').map((cell) => cell.dir);
    arrows += dirs.length;
    facing += rightsSoFar * dirs.filter((dir) => dir === LEFT).length;
    rightsSoFar += dirs.filter((dir) => dir === RIGHT).length;
  }

  const { scrollFractions: scroll, divLTracks, divRTracks, shutterTrack, cogTrack } = plan;
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  const closed = scroll[0].every((v) => near(v, 0)) // 1.0 = one full column height = back at 0
    && scroll[8].every((v) => near(v, 1))
    && [...divLTracks, ...divRTracks].every((track) => near(track[0], track[8]))
    && shutterTrack[0].every((v, i) => near(v, shutterTrack[8][i]))
    && near(cogTrack[8] - cogTrack[0], Math.PI * 2);
  if (!closed) openLoops++;
  if (scroll.some((row, k) => k > 0 && row.some((v, c) => v < scroll[k - 1][c]))) backwards++;
}

// Seed 1927 is hand-composed, so it is always included
const seeds = new Set([1927, ...Array.from({ length: seedCount }, (_, i) => i)]);
for (const seed of seeds) {
  for (const cols of COLS) {
    for (const rows of ROWS) checkPlan(seed, cols, rows);
  }
}

console.log(`${plans} boards (${seeds.size} seeds, ${COLS.length * ROWS.length} grid sizes), ${arrows} arrows`);
console.log(`facing arrow pairs: ${facing}`);
console.log(`loops that do not close: ${openLoops}`);
console.log(`boards that scroll backwards: ${backwards}`);
process.exit(facing + openLoops + backwards === 0 ? 0 : 1);
