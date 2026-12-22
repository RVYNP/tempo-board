// ---------------------------------------------------------------------------
// Grid plan: which cell goes where, and how columns, dividers and shutters move over
// the 8-beat loop. Pure functions, no DOM, so Node can check them (tools/check_grid.mjs).
// All positions are fractions of the spread [0..1], measured from the top left.
// ---------------------------------------------------------------------------
import { mulberry32 } from './generators.js';

export const SPREAD_ASPECT = 1.42; // 1927 Bauhausbücher double-page spread ratio
export const BEAT_COUNT = 8;
const MARGIN_X = 0.022;
const MARGIN_Y = MARGIN_X * SPREAD_ASPECT;
const RULE_W = 0.0115; // Thick architectural black vertical track
const RULE_H = RULE_W * SPREAD_ASPECT; // Identical physical pixel thickness horizontally
const SPINE_W = RULE_W * 1.45;

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function modPos(v, m) {
  return ((v % m) + m) % m;
}

export function getFrameMetrics(bw, dw) {
  const outerMX = MARGIN_X * bw;
  const outerMY = MARGIN_Y * bw;
  const outerRW = RULE_W * bw;
  const outerRH = RULE_H * bw;
  const innerRW = RULE_W * dw;
  const innerRH = RULE_H * dw;
  const innerSpineW = SPINE_W * dw;
  const pageL = outerMX + outerRW;
  const pageR = 1.0 - outerMX - outerRW;
  const pageT = outerMY + outerRH;
  const pageB = 1.0 - outerMY - outerRH;
  const pageH = Math.max(0.1, pageB - pageT);
  const spineX = 0.5;
  const spineL = spineX - innerSpineW * 0.5;
  const spineR = spineX + innerSpineW * 0.5;
  return { outerMX, outerMY, outerRW, outerRH, innerRW, innerRH, innerSpineW, pageL, pageR, pageT, pageB, pageH, spineL, spineR };
}

// ---------------------------------------------------------------------------
// Architectural Grid Choreography Plan (Seeded & Seamlessly Looping!)
// ---------------------------------------------------------------------------
function buildHeroColumns() {
  // Iconic 1927 Dynamik der Gross-Stadt spread arrangement (Seed 1927)
  // Every column has 6 compartments; heights sum cleanly to totalH (~1.56)
  return [
    // Col 0 (Left Outer)
    [
      { kind: 'heroVert', h: 0.31, invert: false },
      { kind: 'photo', h: 0.36, photoA: 0, photoB: 5, shutterGroup: 0 },
      { kind: 'arrow', h: 0.17, dir: 0, invert: false }, // ↓
      { kind: 'caption', h: 0.16, capIdx: 0, invert: false },
      { kind: 'photo', h: 0.34, photoA: 6, photoB: 1, shutterGroup: 1 },
      { kind: 'stripe', h: 0.22, variant: 0, invert: false },
    ],
    // Col 1 (Left Inner)
    [
      { kind: 'photo', h: 0.35, photoA: 2, photoB: 3, shutterGroup: 1 },
      { kind: 'numeral', h: 0.28, invert: false },
      { kind: 'cog', h: 0.21, invert: false, spinDir: 1 },
      { kind: 'arrow', h: 0.16, dir: 2, invert: false }, // ←
      { kind: 'photo', h: 0.33, photoA: 4, photoB: 7, shutterGroup: 0 },
      { kind: 'heroHoriz', h: 0.23, invert: true },
    ],
    // Col 2 (Right Inner)
    [
      { kind: 'blackout', h: 0.21, invert: false },
      { kind: 'photo', h: 0.38, photoA: 1, photoB: 7, shutterGroup: 0 },
      { kind: 'caption', h: 0.21, capIdx: 1, invert: false },
      { kind: 'arrow', h: 0.20, dir: 1, invert: false }, // →
      { kind: 'photo', h: 0.35, photoA: 3, photoB: 0, shutterGroup: 1 },
      { kind: 'numeral', h: 0.21, invert: true },
    ],
    // Col 3 (Right Outer)
    [
      { kind: 'photo', h: 0.38, photoA: 6, photoB: 4, shutterGroup: 1 },
      { kind: 'arrow', h: 0.18, dir: 3, invert: false }, // ↓ ↓
      { kind: 'photo', h: 0.27, photoA: 7, photoB: 2, shutterGroup: 0 },
      { kind: 'caption', h: 0.17, capIdx: 2, invert: false },
      { kind: 'cog', h: 0.24, invert: true, spinDir: -1 },
      { kind: 'photo', h: 0.32, photoA: 5, photoB: 6, shutterGroup: 1 },
    ],
  ];
}

// Arrows must never point toward one another. Columns scroll at different rates, so rows are
// irrelevant: a → (dir 1) with a ← (dir 2) in any column further right can line up on some beat.
// ← → (apart) and same-column pairs are fine. A legal plan is returned untouched; otherwise the
// existing ← / → directions are redealt in column order (top to bottom within a column), all ←
// first, keeping the count of each. Pure, deterministic, idempotent, and draws no rng().
function keepArrowsApart(columns) {
  const slots = [];
  let firstRightCol = Infinity;
  let lastLeftCol = -1;
  columns.forEach((cells, c) => {
    cells.forEach((cell, i) => {
      if (cell.kind !== 'arrow') return;
      if (cell.dir === 1) {
        slots.push([c, i]);
        if (c < firstRightCol) firstRightCol = c;
      } else if (cell.dir === 2) {
        slots.push([c, i]);
        lastLeftCol = c;
      }
    });
  });
  if (lastLeftCol <= firstRightCol) return columns;
  let lefts = 0;
  for (const [c, i] of slots) if (columns[c][i].dir === 2) lefts++;
  const out = columns.map((cells) => cells.slice());
  slots.forEach(([c, i], n) => {
    out[c][i] = { ...out[c][i], dir: n < lefts ? 2 : 1 };
  });
  return out;
}

function buildSeededColumns(seed, numCols, numRows) {
  if (seed === 1927 && numCols === 4 && numRows === 6) return buildHeroColumns();
  const rng = mulberry32(seed + numCols * 13 + numRows * 31);
  const cols = [];
  const graphicPool = [
    { kind: 'heroVert', invert: false },
    { kind: 'numeral', invert: false },
    { kind: 'cog', invert: false, spinDir: 1 },
    { kind: 'arrow', dir: 0, invert: false },
    { kind: 'arrow', dir: 1, invert: false },
    { kind: 'arrow', dir: 2, invert: false },
    { kind: 'arrow', dir: 3, invert: false },
    { kind: 'caption', capIdx: 0, invert: false },
    { kind: 'caption', capIdx: 1, invert: false },
    { kind: 'caption', capIdx: 2, invert: false },
    { kind: 'caption', capIdx: 3, invert: false },
    { kind: 'blackout', invert: false },
    { kind: 'heroHoriz', invert: true },
    { kind: 'stripe', variant: 0, invert: false },
    { kind: 'cog', invert: true, spinDir: -1 },
    { kind: 'numeral', invert: true },
  ];

  // Preserve hero recognizability when seed === 1927 on expanded grids; shuffle otherwise
  if (seed !== 1927) {
    for (let i = graphicPool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [graphicPool[i], graphicPool[j]] = [graphicPool[j], graphicPool[i]];
    }
  }

  let gCursor = 0;
  let photoCursor = seed === 1927 ? 0 : Math.floor(rng() * 8);
  // Smaller heights for denser row counts so more panes visibly appear simultaneously!
  const densityScale = 6 / Math.max(6, numRows);
  const photoBase = 0.25 * densityScale;
  const photoSpan = 0.12 * densityScale;
  const gfxBase = 0.16 * densityScale;
  const gfxSpan = 0.09 * densityScale;

  for (let c = 0; c < numCols; c++) {
    const cells = [];
    const startPhoto = (c % 2 === 1);
    for (let i = 0; i < numRows; i++) {
      const isPhoto = ((i + (startPhoto ? 0 : 1)) % 2 === 0);
      if (isPhoto) {
        const pA = photoCursor++ % 8;
        const pB = (pA + 2 + Math.floor(rng() * 5)) % 8;
        cells.push({
          kind: 'photo',
          h: photoBase + rng() * photoSpan,
          photoA: pA,
          photoB: pB,
          shutterGroup: (c + i) % 2,
        });
      } else {
        const tmpl = graphicPool[gCursor++ % graphicPool.length];
        cells.push({
          ...tmpl,
          h: gfxBase + rng() * gfxSpan,
          variant: rng() > 0.5 ? 1 : 0,
        });
      }
    }
    cols.push(cells);
  }
  return cols;
}

export function buildGridPlan(seed, numCols, numRows, bw = 1, dw = 1) {
  const rawCols = keepArrowsApart(buildSeededColumns(seed, numCols, numRows));
  const rng = mulberry32(seed + 77 + numCols * 7);
  const half = Math.max(2, Math.floor(numCols / 2));

  // Precompute cumulative Y offsets and totalH per column
  const columns = rawCols.map((cells) => {
    let y = 0;
    const enriched = cells.map((cell) => {
      const out = { ...cell, y0: y };
      y += cell.h;
      return out;
    });
    return { cells: enriched, totalH: y };
  });

  const blackoutY = seed === 1927 ? 0.37 : 0.22 + rng() * 0.42;
  const blackoutH = 0.25;

  // Classic 4-col scroll profile interpolated smoothly across any even column count
  const baseScroll = [
    [0.00, 0.00, 0.00, 0.00],
    [0.00, 0.00, 0.00, 0.00],
    [0.24, 0.32, 0.00, 0.00],
    [0.24, 0.32, 0.22, 0.00],
    [0.44, 0.32, 0.54, 0.36],
    [0.44, 0.52, 0.54, 0.36],
    [0.72, 0.76, 0.78, 0.70],
    [0.72, 0.76, 0.78, 0.70],
    [1.00, 1.00, 1.00, 1.00],
  ];
  const scrollFractions = baseScroll.map((row, kf) => {
    if (numCols === 4) return row;
    if (kf === 0 || kf === 1) return Array(numCols).fill(0.0);
    if (kf === 8) return Array(numCols).fill(1.0);
    return Array.from({ length: numCols }, (_, c) => {
      const u = c / Math.max(1, numCols - 1);
      const fi = u * 3;
      const i0 = Math.floor(fi);
      const i1 = Math.min(3, i0 + 1);
      const base = lerp(row[i0], row[i1], fi - i0);
      const wave = Math.sin((c + kf * 0.7) * 1.4) * 0.07;
      return Math.max(0.0, Math.min(0.96, base + wave));
    });
  });
  // Enforce monotonic downward column scroll across keyframes 0..8
  for (let c = 0; c < numCols; c++) {
    for (let kf = 1; kf < 8; kf++) {
      scrollFractions[kf][c] = Math.max(scrollFractions[kf - 1][c], scrollFractions[kf][c]);
    }
    scrollFractions[8][c] = 1.0;
  }

  let divLTracks;
  let divRTracks;
  if (numCols === 4) {
    const divL0 = seed === 1927 ? 0.255 : 0.21 + rng() * 0.11;
    const divR0 = seed === 1927 ? 0.745 : 0.68 + rng() * 0.11;
    divLTracks = [[divL0, 0.355, 0.335, 0.185, 0.225, 0.290, 0.345, 0.195, divL0]];
    divRTracks = [[divR0, 0.645, 0.690, 0.815, 0.780, 0.700, 0.655, 0.805, divR0]];
  } else {
    const fm = getFrameMetrics(bw, dw);
    const nDiv = half - 1;
    const leftSpan = fm.spineL - fm.pageL;
    const rightSpan = fm.pageR - fm.spineR;
    const ampL = (leftSpan / half) * 0.26;
    const ampR = (rightSpan / half) * 0.26;
    const pattern = [0, 1.0, 0.65, -0.85, -0.35, 0.25, 0.80, -0.75, 0];
    divLTracks = Array.from({ length: nDiv }, (_, k) => {
      const nom = fm.pageL + (leftSpan * (k + 1)) / half;
      const sign = k % 2 === 0 ? 1 : -1;
      return pattern.map((p) => nom + p * ampL * sign);
    });
    divRTracks = Array.from({ length: nDiv }, (_, k) => {
      const nom = fm.spineR + (rightSpan * (k + 1)) / half;
      const sign = k % 2 === 0 ? -1 : 1;
      return pattern.map((p) => nom + p * ampR * sign);
    });
  }

  const shutterTrack = [
    [0.0, 0.0],
    [1.0, 0.0],
    [1.0, 0.0],
    [1.0, 1.0],
    [1.0, 1.0],
    [0.0, 1.0],
    [0.0, 1.0],
    [0.0, 0.0],
    [0.0, 0.0],
  ];

  const cogTrack = [0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0].map((v) => v * Math.PI);

  return {
    columns,
    scrollFractions,
    divLTracks,
    divRTracks,
    shutterTrack,
    cogTrack,
    blackoutY,
    blackoutH,
  };
}

