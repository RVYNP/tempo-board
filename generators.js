// ---------------------------------------------------------------------------
// DYNAMIK // TYPOPHOTO — Procedural Abstract Plate Generators
// Outputs dramatic high-contrast grayscale tonal plates (#000 .. #fff)
// designed specifically for Pass 1 (lith-film S-curve + 45° Euclidean halftone)
// and Pass 2 (strict two-color Ink/Paper + newsprint grain).
// ---------------------------------------------------------------------------

const TAU = Math.PI * 2;

export const GENERATOR_MODES = [
  {
    id: 'mix',
    label: 'Abstract Mix',
    shortDesc: 'All 8 procedural families, one per slot',
  },
  {
    id: 'photogram',
    label: 'Photogram',
    shortDesc: 'Moholy-Nagy darkroom rayograph & light plumes',
  },
  {
    id: 'moire',
    label: 'Moiré',
    shortDesc: 'Grignani optical tunnels & dual-grating beats',
  },
  {
    id: 'slitscan',
    label: 'Slit-Scan',
    shortDesc: 'Directional speed smears & strobe-echo bands',
  },
  {
    id: 'liquid',
    label: 'Liquid Litho',
    shortDesc: 'Domain-warped ferrofluid & topographic contours',
  },
  {
    id: 'macroglyph',
    label: 'Macro Glyph',
    shortDesc: '500% sculptural counter-forms & film sprockets',
  },
  {
    id: 'shadowfold',
    label: 'Shadow Fold',
    shortDesc: 'Raking-light paper facets & stepped shadow slats',
  },
  {
    id: 'dotlattice',
    label: 'Dot Lattice',
    shortDesc: 'Xylor Jane 45° dot grid & nested diamond bands',
  },
  {
    id: 'woodcut',
    label: 'Woodcut Card',
    shortDesc: 'Portuguese card lozenge, ermine & hatch fills',
  },
];

const CORE_MODES = [
  'photogram',
  'moire',
  'slitscan',
  'liquid',
  'macroglyph',
  'shadowfold',
  'dotlattice',
  'woodcut',
];

const MODE_META_MAP = Object.fromEntries(
  GENERATOR_MODES.map((m) => [m.id, m])
);

// ---------------------------------------------------------------------------
// Deterministic PRNG (Mulberry32)
// ---------------------------------------------------------------------------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function grayHex(v) {
  const c = clamp(Math.round(v), 0, 255);
  return `rgb(${c},${c},${c})`;
}

// Resolve which concrete generator runs for a given slot. In 'mix' the 8 core
// families are seed-shuffled across the 8 slots, so each appears exactly once.
export function resolveSlotMode(mode, slotIndex, seed = 402) {
  if (mode !== 'mix') return MODE_META_MAP[mode] ? mode : 'photogram';
  const rng = mulberry32((seed * 7919 + 131) >>> 0);
  const order = CORE_MODES.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }
  return order[((slotIndex % order.length) + order.length) % order.length];
}

// Integer lattice hash -> [0, 1)
function hash2(i, j, s) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + s) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function getPlateMeta(mode, slotIndex, seed = 402) {
  const resolved = resolveSlotMode(mode, slotIndex, seed);
  const info = MODE_META_MAP[resolved] || MODE_META_MAP.photogram;
  const idxLabel = String(slotIndex + 1).padStart(2, '0');
  return {
    resolvedMode: resolved,
    title: `${idxLabel} · ${info.label}`,
    note: info.shortDesc,
  };
}

// ---------------------------------------------------------------------------
// Pre-allocated Offscreen Scratch Buffer for Liquid Litho (Zero per-frame GC)
// ---------------------------------------------------------------------------
const LIQUID_SIZE = 220;
let liquidCanvas = null;
let liquidCtx = null;
let liquidImgData = null;
let liquidBuf32 = null;

function ensureLiquidBuffer() {
  if (liquidCanvas) return;
  liquidCanvas = document.createElement('canvas');
  liquidCanvas.width = LIQUID_SIZE;
  liquidCanvas.height = LIQUID_SIZE;
  liquidCtx = liquidCanvas.getContext('2d', { alpha: false });
  liquidImgData = liquidCtx.createImageData(LIQUID_SIZE, LIQUID_SIZE);
  liquidBuf32 = new Uint32Array(liquidImgData.data.buffer);
}

// ---------------------------------------------------------------------------
// 1. PHOTOGRAM — Moholy-Nagy Cameraless Rayograph
// ---------------------------------------------------------------------------
function drawPhotogram(ctx, w, h, rng, complexity, chaos, phase) {
  const sPhase = Math.sin(phase * TAU);
  const cPhase = Math.cos(phase * TAU);
  const minDim = Math.min(w, h);

  // Deep darkroom silver-halide ground with subtle diagonal exposure falloff
  const bgAngle = rng() * TAU;
  const bgGrad = ctx.createLinearGradient(
    w * (0.5 - Math.cos(bgAngle) * 0.6),
    h * (0.5 - Math.sin(bgAngle) * 0.6),
    w * (0.5 + Math.cos(bgAngle) * 0.6),
    h * (0.5 + Math.sin(bgAngle) * 0.6)
  );
  bgGrad.addColorStop(0, '#020203');
  bgGrad.addColorStop(0.65, '#0b0b0d');
  bgGrad.addColorStop(1, '#1d1d20');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Soft-to-hard radial light-burn plumes (stunning 45 LPI halftone gradients)
  const plumeCount = 2 + Math.round(complexity * 2.5);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < plumeCount; i++) {
    const px = w * (0.14 + rng() * 0.72) + sPhase * w * (0.04 + chaos * 0.07) * (i % 2 === 0 ? 1 : -1);
    const py = h * (0.14 + rng() * 0.72) + cPhase * h * (0.04 + chaos * 0.06) * (i % 2 === 0 ? -1 : 1);
    const rOuter = minDim * (0.34 + rng() * 0.44);
    const rInner = rOuter * (0.04 + rng() * 0.14);
    const bright = Math.round(215 + rng() * 40);

    const g = ctx.createRadialGradient(px, py, rInner, px, py, rOuter);
    g.addColorStop(0.0, grayHex(bright));
    g.addColorStop(0.32, grayHex(bright * 0.72));
    g.addColorStop(0.68, grayHex(bright * 0.22));
    g.addColorStop(1.0, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, rOuter, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  // Translucent overlapping glass bars & prisms with difference/lighter compositing
  const barCount = 3 + Math.round(complexity * 5);
  for (let i = 0; i < barCount; i++) {
    const cx = w * (0.1 + rng() * 0.8);
    const cy = h * (0.1 + rng() * 0.8);
    const bw = minDim * (0.12 + rng() * 0.58);
    const bh = minDim * (0.05 + rng() * 0.19);
    const baseAng = (rng() - 0.5) * Math.PI;
    const rot = baseAng + sPhase * (0.08 + chaos * 0.22) * (i % 2 === 0 ? 1 : -1);
    const slide = cPhase * minDim * (0.03 + chaos * 0.07);

    ctx.save();
    ctx.translate(cx + Math.cos(baseAng) * slide, cy + Math.sin(baseAng) * slide);
    ctx.rotate(rot);
    ctx.globalCompositeOperation = i % 3 === 0 ? 'difference' : i % 3 === 1 ? 'lighter' : 'screen';

    const barGrad = ctx.createLinearGradient(-bw * 0.5, -bh * 0.5, bw * 0.5, bh * 0.5);
    const hi = Math.round(190 + rng() * 65);
    const lo = Math.round(15 + rng() * 45);
    barGrad.addColorStop(0, grayHex(hi));
    barGrad.addColorStop(0.55, grayHex((hi + lo) * 0.45));
    barGrad.addColorStop(1, grayHex(lo));
    ctx.fillStyle = barGrad;
    ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);

    // Crisp refracted glass edge highlight
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = Math.max(1.2, minDim * 0.004);
    ctx.strokeRect(-bw * 0.5, -bh * 0.5, bw, bh);
    ctx.restore();
  }

  // Floating eclipsed rings & translucent discs
  const ringCount = 2 + Math.round(complexity * 3);
  for (let i = 0; i < ringCount; i++) {
    const rx = w * (0.18 + rng() * 0.64) + cPhase * w * 0.05 * (i % 2 === 0 ? 1 : -1);
    const ry = h * (0.18 + rng() * 0.64) + sPhase * h * 0.05 * (i % 2 === 0 ? -1 : 1);
    const rad = minDim * (0.11 + rng() * 0.25);

    // Soft bright halo disc
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const rg = ctx.createRadialGradient(rx, ry, rad * 0.62, rx, ry, rad * 1.18);
    rg.addColorStop(0, 'rgba(255,255,255,0)');
    rg.addColorStop(0.58, 'rgba(245,245,245,0.92)');
    rg.addColorStop(0.76, 'rgba(255,255,255,1)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(rx, ry, rad * 1.18, 0, TAU);
    ctx.fill();
    ctx.restore();

    // Eclipsing opaque darkroom mask slightly offset
    const ex = rx + rad * (0.12 + chaos * 0.14) * Math.cos(phase * TAU + i * 1.7);
    const ey = ry + rad * (0.12 + chaos * 0.14) * Math.sin(phase * TAU + i * 1.7);
    ctx.save();
    ctx.globalCompositeOperation = i === 0 ? 'source-over' : 'difference';
    ctx.fillStyle = i === 0 ? '#030304' : '#e6e6e6';
    ctx.beginPath();
    ctx.arc(ex, ey, rad * 0.78, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // Razor oblique shadow wedges slicing sharply across the print
  const wedgeCount = 1 + Math.round(complexity * 2);
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  for (let i = 0; i < wedgeCount; i++) {
    const edgeStart = rng() * w;
    const edgeMid = w * (0.2 + rng() * 0.6) + sPhase * w * 0.06;
    const fromTop = rng() > 0.5;
    const wedgeGrad = ctx.createLinearGradient(edgeStart, 0, edgeMid, h);
    wedgeGrad.addColorStop(0, '#000000');
    wedgeGrad.addColorStop(0.75, '#070708');
    wedgeGrad.addColorStop(1, 'rgba(0,0,0,0.65)');
    ctx.fillStyle = wedgeGrad;
    ctx.beginPath();
    if (fromTop) {
      ctx.moveTo(edgeStart, -h * 0.05);
      ctx.lineTo(w * 1.08, -h * 0.05);
      ctx.lineTo(edgeMid, h * (0.45 + rng() * 0.55));
    } else {
      ctx.moveTo(-w * 0.05, h * (0.3 + rng() * 0.5));
      ctx.lineTo(edgeMid, h * 1.08);
      ctx.lineTo(-w * 0.05, h * 1.08);
    }
    ctx.closePath();
    ctx.fill();
  }

  // Subtle silver-halide hairline coordinate threads & contact pinholes
  ctx.globalCompositeOperation = 'difference';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, minDim * 0.003);
  const threadY = h * (0.22 + rng() * 0.56);
  ctx.beginPath();
  ctx.moveTo(0, threadY);
  ctx.lineTo(w, threadY + (rng() - 0.5) * h * 0.25 * chaos);
  ctx.stroke();

  const dotCount = 2 + Math.floor(complexity * 3);
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < dotCount; i++) {
    const dx = w * (0.1 + rng() * 0.8);
    const dy = h * (0.1 + rng() * 0.8);
    const dr = minDim * (0.008 + rng() * 0.014);
    ctx.beginPath();
    ctx.arc(dx, dy, dr, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 2. MOIRÉ — Grignani / Swiss Op-Art Interference
// ---------------------------------------------------------------------------
function drawMoire(ctx, w, h, rng, complexity, chaos, phase) {
  const sPhase = Math.sin(phase * TAU);
  const cPhase = Math.cos(phase * TAU);
  const minDim = Math.min(w, h);
  const variant = Math.floor(rng() * 3); // 0=dual warped grating, 1=elliptical tunnel, 2=hyperbolic spokes
  const darkBase = rng() > 0.45;

  ctx.fillStyle = darkBase ? '#050506' : '#f7f7f7';
  ctx.fillRect(0, 0, w, h);

  if (variant === 0) {
    // Dual off-axis curved line gratings creating bold optical moiré beats
    const baseAngle = (rng() - 0.5) * Math.PI;
    const beatDelta = (0.07 + chaos * 0.16) + sPhase * (0.04 + chaos * 0.05);
    const lineCount = Math.round(18 + complexity * 26);
    const span = Math.hypot(w, h) * 0.72;
    const step = (span * 2) / lineCount;
    const bend = minDim * (0.05 + chaos * 0.22);

    const drawGrating = (angle, shiftPhase, strokeCol, composite) => {
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5);
      ctx.rotate(angle);
      ctx.globalCompositeOperation = composite;
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = step * (0.44 + complexity * 0.08);

      for (let i = -lineCount; i <= lineCount; i++) {
        // The bend follows the line's position, so after one loop each line lands exactly on the next
        const pos = i + shiftPhase;
        const y = pos * step;
        const curve = Math.sin((pos / lineCount) * Math.PI * (2 + chaos * 2) + phase * TAU) * bend;
        ctx.beginPath();
        ctx.moveTo(-span, y - curve * 0.35);
        ctx.quadraticCurveTo(0, y + curve, span, y - curve * 0.35);
        ctx.stroke();
      }
      ctx.restore();
    };

    drawGrating(baseAngle, phase, darkBase ? '#f5f5f5' : '#060607', 'source-over');
    drawGrating(baseAngle + beatDelta, -phase, '#ffffff', 'difference');

    // Dramatic off-center tonal aperture gradient so halftone modulates the moiré
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    const gx = w * (0.25 + rng() * 0.5);
    const gy = h * (0.25 + rng() * 0.5);
    const vg = ctx.createRadialGradient(gx, gy, minDim * 0.08, gx, gy, minDim * 0.85);
    vg.addColorStop(0, '#ffffff');
    vg.addColorStop(0.62, '#c8c8c8');
    vg.addColorStop(1, '#1c1c1e');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  } else if (variant === 1) {
    // Grignani concentric warped elliptical tunnels with dual offset focal rings
    const cx1 = w * (0.3 + rng() * 0.4) + cPhase * w * 0.06;
    const cy1 = h * (0.3 + rng() * 0.4) + sPhase * h * 0.06;
    const cx2 = w - cx1 + (rng() - 0.5) * w * 0.25;
    const cy2 = h - cy1 + (rng() - 0.5) * h * 0.25;
    const squash = 0.52 + rng() * 0.44;
    const rot1 = rng() * Math.PI;
    const rot2 = rot1 + 0.35 + chaos * 0.8;
    const ringCount = Math.round(14 + complexity * 22);
    const maxR = Math.hypot(w, h) * 0.78;
    const spacing = maxR / ringCount;

    const drawRings = (cx, cy, rot, comp, dir) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.scale(1, squash);
      ctx.globalCompositeOperation = comp;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = spacing * 0.48;
      const frac = ((phase * dir) % 1 + 1) % 1;
      // Rings run past the farthest corner, so none appears or vanishes in view when the loop restarts
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const cornerR = (x, y) => Math.hypot((x - cx) * cos + (y - cy) * sin, ((y - cy) * cos - (x - cx) * sin) / squash);
      const reach = Math.max(cornerR(0, 0), cornerR(w, 0), cornerR(0, h), cornerR(w, h)) + spacing;
      for (let i = 0; (i + frac) * spacing < reach; i++) {
        const r = (i + frac) * spacing;
        if (r <= 1) continue;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();
    };

    drawRings(cx1, cy1, rot1, 'difference', 1);
    drawRings(cx2, cy2, rot2, 'difference', -1);

    // Sweeping soft light-tunnel shading across center
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const sg = ctx.createRadialGradient(cx1, cy1, 0, cx1, cy1, minDim * 0.55);
    sg.addColorStop(0, 'rgba(255,255,255,0.65)');
    sg.addColorStop(0.5, 'rgba(130,130,130,0.18)');
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  } else {
    // Hyperbolic wave ribbons + radial spoke interference
    const spokeCx = w * (0.2 + rng() * 0.6);
    const spokeCy = h * (0.2 + rng() * 0.6);
    const spokes = Math.round(18 + complexity * 28);
    const maxR = Math.hypot(w, h) * 1.1;

    ctx.save();
    ctx.translate(spokeCx, spokeCy);
    ctx.rotate(sPhase * 0.14);
    ctx.fillStyle = darkBase ? '#efefef' : '#080809';
    for (let i = 0; i < spokes; i++) {
      const a0 = (i / spokes) * TAU;
      const a1 = ((i + 0.48) / spokes) * TAU;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, maxR, a0, a1);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Intersecting hyperbolic ribbons via difference compositing
    const ribbons = Math.round(8 + complexity * 14);
    const ribStep = h / ribbons;
    const amp = minDim * (0.08 + chaos * 0.22);
    const freq = 1.5 + complexity * 2.5;
    ctx.save();
    ctx.globalCompositeOperation = 'difference';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = ribStep * 0.5;
    for (let i = -2; i <= ribbons + 2; i++) {
      const baseY = i * ribStep;
      ctx.beginPath();
      const segs = 28;
      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const x = u * w;
        const y = baseY + Math.sin(u * TAU * freq + phase * TAU + i * 0.35) * amp;
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// 3. SLIT-SCAN — Directional Speed-Blur Streaks & Strobe-Echo Bands
// ---------------------------------------------------------------------------
function drawSlitScan(ctx, w, h, rng, complexity, chaos, phase) {
  const sPhase = Math.sin(phase * TAU);
  const cPhase = Math.cos(phase * TAU);
  const minDim = Math.min(w, h);
  const vertical = rng() > 0.45;
  const tilt = (rng() - 0.5) * (0.06 + chaos * 0.42);

  // High-contrast ink void base with sweeping velocity glow
  const bg = ctx.createLinearGradient(0, 0, vertical ? w : 0, vertical ? 0 : h);
  bg.addColorStop(0, '#040405');
  bg.addColorStop(0.5, '#19191c');
  bg.addColorStop(1, '#030304');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.rotate(tilt);

  const spanX = w * 0.78;
  const spanY = h * 0.78;

  // Stretched directional velocity smears (crisp head, long halftone decay tail)
  const streakCount = Math.round(16 + complexity * 32);
  for (let i = 0; i < streakCount; i++) {
    const pos = lerp(-1, 1, rng());
    const thick = minDim * (0.012 + rng() * 0.085);
    const len = minDim * (0.45 + rng() * 1.15);
    const dir = rng() > 0.35 ? 1 : -1;
    const speed = 1 + Math.floor(rng() * 2);
    const drift = ((rng() + phase * speed * dir) % 1 + 1) % 1;
    const lead = lerp(-1.1, 1.1, drift);
    const lum = rng() > 0.22 ? Math.round(180 + rng() * 75) : Math.round(rng() * 35);
    const isLight = lum > 100;

    ctx.save();
    ctx.globalCompositeOperation = isLight ? (i % 4 === 0 ? 'screen' : 'source-over') : 'source-over';
    if (vertical) {
      const x = pos * spanX;
      const yHead = lead * spanY;
      const yTail = yHead - dir * len;
      const g = ctx.createLinearGradient(x, yHead, x, yTail);
      g.addColorStop(0, grayHex(lum));
      g.addColorStop(0.18, grayHex(isLight ? lum * 0.85 : lum));
      g.addColorStop(0.65, isLight ? 'rgba(120,120,120,0.22)' : 'rgba(0,0,0,0.45)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - thick * 0.5, Math.min(yHead, yTail), thick, Math.abs(yHead - yTail));
    } else {
      const y = pos * spanY;
      const xHead = lead * spanX;
      const xTail = xHead - dir * len;
      const g = ctx.createLinearGradient(xHead, y, xTail, y);
      g.addColorStop(0, grayHex(lum));
      g.addColorStop(0.18, grayHex(isLight ? lum * 0.85 : lum));
      g.addColorStop(0.65, isLight ? 'rgba(120,120,120,0.22)' : 'rgba(0,0,0,0.45)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(Math.min(xHead, xTail), y - thick * 0.5, Math.abs(xHead - xTail), thick);
    }
    ctx.restore();
  }

  // Stepped strobe-echo geometric arc/monolith trail
  const echoes = 5 + Math.round(complexity * 5);
  const arcBaseR = minDim * (0.14 + rng() * 0.16);
  const echoSpan = minDim * (0.48 + chaos * 0.28);
  const startAngle = rng() * TAU;
  const arcSweep = Math.PI * (0.6 + rng() * 0.9);
  for (let e = 0; e < echoes; e++) {
    const t = e / Math.max(1, echoes - 1);
    const shift = (t - 0.5) * echoSpan + sPhase * minDim * 0.09;
    const alpha = lerp(0.16, 0.96, t);
    const r = arcBaseR * lerp(0.68, 1.15, t);
    ctx.save();
    ctx.globalCompositeOperation = e === echoes - 1 ? 'source-over' : 'screen';
    ctx.strokeStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
    ctx.lineWidth = minDim * lerp(0.012, 0.048, t);
    ctx.beginPath();
    if (vertical) {
      ctx.arc(shift * 0.45, shift, r, startAngle, startAngle + arcSweep);
    } else {
      ctx.arc(shift, shift * 0.35, r, startAngle, startAngle + arcSweep);
    }
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // Chopped focal-plane shutter bands (high-contrast horizontal/vertical slices)
  const bandCount = 2 + Math.round(complexity * 4);
  for (let b = 0; b < bandCount; b++) {
    const u = 0.08 + rng() * 0.84;
    const bw = (0.03 + rng() * 0.09) * (vertical ? h : w);
    const jitter = Math.sin(phase * TAU + b * 2.1) * minDim * (0.04 + chaos * 0.1);
    const invertBand = rng() > 0.45;
    ctx.save();
    ctx.globalCompositeOperation = invertBand ? 'difference' : 'source-over';
    const bGrad = vertical
      ? ctx.createLinearGradient(jitter, u * h, w + jitter, u * h)
      : ctx.createLinearGradient(u * w, jitter, u * w, h + jitter);
    if (invertBand) {
      bGrad.addColorStop(0, '#ffffff');
      bGrad.addColorStop(0.55, '#dcdcdc');
      bGrad.addColorStop(1, '#202020');
    } else {
      bGrad.addColorStop(0, '#000000');
      bGrad.addColorStop(0.7, '#0a0a0b');
      bGrad.addColorStop(1, 'rgba(0,0,0,0.2)');
    }
    ctx.fillStyle = bGrad;
    if (vertical) {
      ctx.fillRect(0, u * h - bw * 0.5 + cPhase * 8, w, bw);
    } else {
      ctx.fillRect(u * w - bw * 0.5 + cPhase * 8, 0, bw, h);
    }
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// 4. LIQUID LITHO — Domain-Warped Ferrofluid / Developer-Bath Contours
// Computes on reusable 220x220 Uint32 ImageData buffer (<4ms) & smooth-upscales
// ---------------------------------------------------------------------------
function drawLiquidLitho(ctx, w, h, rng, complexity, chaos, phase) {
  ensureLiquidBuffer();

  const size = LIQUID_SIZE;
  const invSize = 2.0 / size;
  const ct = Math.cos(phase * TAU) * 0.72;
  const st = Math.sin(phase * TAU) * 0.72;

  const s1 = rng() * TAU;
  const s2 = rng() * TAU;
  const s3 = rng() * TAU;
  const s4 = rng() * TAU;
  const f1 = 2.0 + rng() * 1.8 + complexity * 1.4;
  const f2 = 1.6 + rng() * 1.9 + complexity * 1.2;
  const k1 = 2.6 + complexity * 2.8;
  const k2 = 2.3 + complexity * 2.6;
  const k3 = 3.1 + rng() * 2.2;
  const radialK = 1.2 + rng() * 2.0;
  const warpAmp = 0.35 + chaos * 0.95;
  const warp2Amp = 0.20 + chaos * 0.55;
  const bands = 3.0 + complexity * 6.5;
  const doSecondWarp = complexity > 0.35;
  const invertTone = rng() > 0.62;
  const cxOff = (rng() - 0.5) * 0.45;
  const cyOff = (rng() - 0.5) * 0.45;
  const voidCut = -0.34 + (1.0 - complexity) * 0.12;

  const buf = liquidBuf32;
  let idx = 0;

  for (let py = 0; py < size; py++) {
    const ny = py * invSize - 1.0 + cyOff;
    for (let px = 0; px < size; px++) {
      const nx = px * invSize - 1.0 + cxOff;

      // Pass 1 trigonometric domain warp (seamless periodic loop via ct, st)
      let wx = nx + warpAmp * (
        Math.sin(ny * f1 + ct + s1) * 0.62 +
        Math.cos((nx - ny) * f2 - st + s2) * 0.38
      );
      let wy = ny + warpAmp * (
        Math.cos(nx * f1 - st + s3) * 0.62 +
        Math.sin((nx + ny) * f2 + ct + s4) * 0.38
      );

      if (doSecondWarp) {
        const w2x = wx + warp2Amp * Math.sin(wy * 2.9 - ct * 1.3 + s2);
        const w2y = wy + warp2Amp * Math.cos(wx * 2.9 + st * 1.3 + s1);
        wx = w2x;
        wy = w2y;
      }

      const r2 = wx * wx + wy * wy;
      const v =
        Math.sin(wx * k1 + Math.cos(wy * k2 + ct)) * 0.46 +
        Math.cos(wy * k3 - Math.sin(wx * k2 - st)) * 0.34 +
        Math.sin(r2 * radialK - ct * 1.4 + s4) * 0.20;

      // Crisp terraced topographic iso-bands + ink-wash pooling voids
      let tone;
      if (v < voidCut) {
        // Deep ferrofluid ink pool
        tone = 0.03;
      } else {
        const norm = (v - voidCut) / (1.0 - voidCut); // ~[0, 1]
        const stepped = norm * bands;
        const frac = stepped - Math.floor(stepped);
        // Sharp terrace ridge blended with smooth halftone gradient slope
        const ridge = frac < 0.14 ? 0.06 : frac > 0.84 ? 0.98 : (frac - 0.14) / 0.70;
        const smooth = norm * norm * (3.0 - 2.0 * norm);
        tone = ridge * 0.56 + smooth * 0.44;
      }

      // Subtle radial darkroom bath pool vignette
      const edgeDist = (nx - cxOff) * (nx - cxOff) + (ny - cyOff) * (ny - cyOff);
      tone = clamp(tone - edgeDist * 0.14, 0, 1);

      if (invertTone) tone = 1.0 - tone;

      const g = (tone * 255) | 0;
      buf[idx++] = 0xff000000 | (g << 16) | (g << 8) | g;
    }
  }

  liquidCtx.putImageData(liquidImgData, 0, 0);

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(liquidCanvas, 0, 0, w, h);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 5. MACRO GLYPH — 500% Sculptural Curves, Counter-Forms & Film Sprockets
// Pure abstract sculptural geometry, zero legible words
// ---------------------------------------------------------------------------
const SCULPT_GLYPHS = ['S', 'O', '8', 'G', 'C', 'Q', '0', '3', 'X', 'U', 'R', 'B'];

function drawMacroGlyph(ctx, w, h, rng, complexity, chaos, phase) {
  const sPhase = Math.sin(phase * TAU);
  const cPhase = Math.cos(phase * TAU);
  const minDim = Math.min(w, h);
  const lightGround = rng() > 0.45;

  // Dramatic asymmetric tonal sweep ground (gives Pass 1 halftone gradation)
  const bg = ctx.createLinearGradient(0, 0, w, h);
  if (lightGround) {
    bg.addColorStop(0, '#ffffff');
    bg.addColorStop(0.65, '#dcdcdc');
    bg.addColorStop(1, '#8c8c8c');
  } else {
    bg.addColorStop(0, '#040405');
    bg.addColorStop(0.6, '#141417');
    bg.addColorStop(1, '#3c3c42');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Layer 2-4 giant 500%-scale rotated sculptural glyph forms & counter-arcs with difference/xor
  const layerCount = 2 + Math.round(complexity * 2.2);
  for (let i = 0; i < layerCount; i++) {
    const ch = SCULPT_GLYPHS[Math.floor(rng() * SCULPT_GLYPHS.length)];
    // Push center near/past frame edges so only monumental bowls/stems/counters appear
    const ox = w * (0.05 + rng() * 0.9) + cPhase * w * (0.03 + chaos * 0.06) * (i % 2 === 0 ? 1 : -1);
    const oy = h * (0.05 + rng() * 0.9) + sPhase * h * (0.03 + chaos * 0.06) * (i % 2 === 0 ? -1 : 1);
    const scalePx = minDim * (1.45 + rng() * 1.15); // Extreme macro 450%–650% crop
    const rot = (rng() - 0.5) * Math.PI * 1.8 + sPhase * (0.06 + chaos * 0.16) * (i % 2 === 0 ? 1 : -1);

    ctx.save();
    ctx.translate(ox, oy);
    ctx.rotate(rot);
    ctx.globalCompositeOperation = i === 0 ? 'source-over' : 'difference';

    // Gradient fill on one sculptural layer so bowls carry rich halftone shading
    if (i === 1) {
      const gg = ctx.createLinearGradient(-scalePx * 0.35, -scalePx * 0.35, scalePx * 0.35, scalePx * 0.35);
      gg.addColorStop(0, '#ffffff');
      gg.addColorStop(0.55, '#b8b8b8');
      gg.addColorStop(1, '#1a1a1c');
      ctx.fillStyle = gg;
    } else {
      ctx.fillStyle = lightGround ? (i === 0 ? '#050506' : '#ffffff') : '#f6f6f6';
    }

    ctx.font = `900 ${Math.round(scalePx)}px "Barlow Condensed", "Arial Black", Impact, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  }

  // Parametric Bauhaus counter-arc / thick geometric ring cut via difference
  ctx.save();
  ctx.globalCompositeOperation = 'difference';
  const arcX = w * (0.2 + rng() * 0.6) + sPhase * w * 0.05;
  const arcY = h * (0.2 + rng() * 0.6) + cPhase * h * 0.05;
  const arcR = minDim * (0.26 + rng() * 0.24);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = minDim * (0.08 + complexity * 0.09);
  ctx.beginPath();
  ctx.arc(arcX, arcY, arcR, rng() * TAU, rng() * TAU + Math.PI * 1.25);
  ctx.stroke();
  ctx.restore();

  // Film-edge sprocket strip along left or right margin
  const onRight = rng() > 0.5;
  const stripW = Math.max(14, Math.round(w * 0.068));
  const sx = onRight ? w - stripW : 0;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#040405';
  ctx.fillRect(sx, 0, stripW, h);

  const holeCount = 7;
  const pitch = h / holeCount;
  const holeW = stripW * 0.52;
  const holeH = pitch * 0.44;
  const hx = sx + (stripW - holeW) * 0.5;
  const scrollY = ((phase * pitch) % pitch + pitch) % pitch;
  ctx.fillStyle = '#f8f8f8';
  for (let i = -1; i <= holeCount; i++) {
    const hy = i * pitch + scrollY;
    ctx.fillRect(hx, hy, holeW, holeH);
  }
  ctx.restore();

  // Precision Swiss registration crosshairs (1-2 crisp optical targets)
  const crossCount = 1 + (complexity > 0.55 ? 1 : 0);
  ctx.save();
  ctx.globalCompositeOperation = 'difference';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1.4, minDim * 0.0045);
  for (let i = 0; i < crossCount; i++) {
    const rx = w * (onRight ? 0.16 + rng() * 0.56 : 0.28 + rng() * 0.56);
    const ry = h * (0.16 + rng() * 0.68);
    const cr = minDim * 0.042;
    ctx.beginPath();
    ctx.arc(rx, ry, cr, 0, TAU);
    ctx.moveTo(rx - cr * 1.65, ry);
    ctx.lineTo(rx + cr * 1.65, ry);
    ctx.moveTo(rx, ry - cr * 1.65);
    ctx.lineTo(rx, ry + cr * 1.65);
    ctx.stroke();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 6. SHADOW FOLD — Raking-Light Architectural Facets & Shadow Slats
// ---------------------------------------------------------------------------
function drawShadowFold(ctx, w, h, rng, complexity, chaos, phase) {
  const sPhase = Math.sin(phase * TAU);
  const cPhase = Math.cos(phase * TAU);
  const minDim = Math.min(w, h);

  // Deep black architectural void base
  ctx.fillStyle = '#040405';
  ctx.fillRect(0, 0, w, h);

  // Sharply creased folded paper facets: lit smooth-gradient plane meeting hard cast shadow
  const foldCount = 3 + Math.round(complexity * 4);
  for (let i = 0; i < foldCount; i++) {
    const cx = w * (0.12 + rng() * 0.76) + sPhase * w * (0.03 + chaos * 0.05) * (i % 2 === 0 ? 1 : -1);
    const cy = h * (0.12 + rng() * 0.76) + cPhase * h * (0.03 + chaos * 0.04);
    const angle = (rng() - 0.5) * Math.PI + sPhase * (0.05 + chaos * 0.14);
    const ridgeLen = minDim * (0.55 + rng() * 0.85);
    const wingLit = minDim * (0.24 + rng() * 0.42);
    const wingDark = minDim * (0.20 + rng() * 0.36);

    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const nx = -dy;
    const ny = dx;

    const p0x = cx - dx * ridgeLen * 0.5;
    const p0y = cy - dy * ridgeLen * 0.5;
    const p1x = cx + dx * ridgeLen * 0.5;
    const p1y = cy + dy * ridgeLen * 0.5;

    // Lit slope (crisp highlight right at the crease edge, smooth halftone falloff outward)
    const litGrad = ctx.createLinearGradient(
      cx, cy,
      cx + nx * wingLit, cy + ny * wingLit
    );
    const peak = Math.round(230 + rng() * 25);
    litGrad.addColorStop(0.0, grayHex(peak));
    litGrad.addColorStop(0.45, grayHex(peak * 0.62));
    litGrad.addColorStop(0.85, grayHex(peak * 0.18));
    litGrad.addColorStop(1.0, '#070708');

    ctx.fillStyle = litGrad;
    ctx.beginPath();
    ctx.moveTo(p0x, p0y);
    ctx.lineTo(p1x, p1y);
    ctx.lineTo(p1x + nx * wingLit + dx * wingLit * 0.25, p1y + ny * wingLit + dy * wingLit * 0.25);
    ctx.lineTo(p0x + nx * wingLit - dx * wingLit * 0.25, p0y + ny * wingLit - dy * wingLit * 0.25);
    ctx.closePath();
    ctx.fill();

    // Hard cast shadow facet directly across the razor crease
    const darkGrad = ctx.createLinearGradient(
      cx, cy,
      cx - nx * wingDark, cy - ny * wingDark
    );
    darkGrad.addColorStop(0.0, '#020203');
    darkGrad.addColorStop(0.5, '#121215');
    darkGrad.addColorStop(1.0, '#2c2c30');

    ctx.fillStyle = darkGrad;
    ctx.beginPath();
    ctx.moveTo(p0x, p0y);
    ctx.lineTo(p1x, p1y);
    ctx.lineTo(p1x - nx * wingDark, p1y - ny * wingDark);
    ctx.lineTo(p0x - nx * wingDark, p0y - ny * wingDark);
    ctx.closePath();
    ctx.fill();
  }

  // Diagonal raking sunlight shafts slicing dramatically across the facets
  const shaftCount = 1 + Math.round(complexity * 2);
  const shaftAngle = -0.55 + (rng() - 0.5) * (0.45 + chaos * 0.6);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.translate(w * 0.5, h * 0.5);
  ctx.rotate(shaftAngle);
  const diag = Math.hypot(w, h) * 0.85;
  for (let s = 0; s < shaftCount; s++) {
    const sy = (rng() - 0.5) * minDim * 0.75 + sPhase * minDim * 0.08;
    const sh = minDim * (0.10 + rng() * 0.20);
    const sg = ctx.createLinearGradient(-diag, sy, diag, sy);
    sg.addColorStop(0.0, 'rgba(255,255,255,0)');
    sg.addColorStop(0.22, 'rgba(240,240,240,0.88)');
    sg.addColorStop(0.65, 'rgba(175,175,175,0.45)');
    sg.addColorStop(1.0, 'rgba(0,0,0,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(-diag, sy - sh * 0.5, diag * 2, sh);
  }
  ctx.restore();

  // Venetian-blind stepped shadow slats sweeping cleanly over part of the frame
  const slatAngle = shaftAngle + (rng() > 0.5 ? 0.32 : -0.32);
  const slatCount = Math.round(6 + complexity * 10);
  const slatPitch = (minDim * 1.15) / slatCount;
  const slatDuty = 0.36 + chaos * 0.22;
  const slatShift = ((phase * slatPitch) % slatPitch + slatPitch) % slatPitch;

  ctx.save();
  // Confine slats to a bold diagonal half-plane mask so negative space breathes
  ctx.beginPath();
  if (rng() > 0.5) {
    ctx.moveTo(0, 0);
    ctx.lineTo(w * (0.55 + rng() * 0.35), 0);
    ctx.lineTo(w * (0.25 + rng() * 0.4), h);
    ctx.lineTo(0, h);
  } else {
    ctx.moveTo(w * (0.2 + rng() * 0.35), 0);
    ctx.lineTo(w, 0);
    ctx.lineTo(w, h);
    ctx.lineTo(w * (0.45 + rng() * 0.35), h);
  }
  ctx.closePath();
  ctx.clip();

  ctx.translate(w * 0.5, h * 0.5);
  ctx.rotate(slatAngle);
  ctx.fillStyle = 'rgba(0,0,0,0.86)';
  for (let i = -slatCount; i <= slatCount; i++) {
    const y = i * slatPitch + slatShift;
    ctx.fillRect(-diag, y, diag * 2, slatPitch * slatDuty);
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 7. DOT LATTICE — after Xylor Jane, "Dancing Dogs" (2022, oil on denim)
// 45° lattice of painted dots; concentric diamonds (squares in lattice space)
// band the field, stepping outward one ring per beat. Stepped jogs break the
// rings into meanders; hollow dots stand in for her colour runs.
// ---------------------------------------------------------------------------
const LATTICE_TONES = ['rgb(236,236,236)', 'rgb(128,128,128)', 'rgb(250,250,250)'];

function drawDotLattice(ctx, w, h, rng, complexity, chaos, phase) {
  const minDim = Math.min(w, h);
  ctx.fillStyle = '#0b0b0e';
  ctx.fillRect(0, 0, w, h);

  const cells = Math.round(16 + complexity * 24); // dots across the short side
  const pitch = minDim / cells;
  const dot = pitch * (0.4 + rng() * 0.1);
  const bandPeriod = 3 + Math.floor(rng() * 3);
  const accentRings = rng() > 0.5 ? 2 : 1;
  // One full band period per loop -> seamless, one ring per stepped beat
  const shift = phase * bandPeriod;
  const centers = [[(rng() - 0.5) * cells * 0.3, (rng() - 0.5) * cells * 0.3]];
  if (complexity > 0.5) centers.push([(rng() > 0.5 ? 1 : -1) * cells * 0.75, (rng() > 0.5 ? 1 : -1) * cells * 0.75]);
  const jogChance = 0.08 + chaos * 0.3;
  const hollowChance = 0.35 + chaos * 0.4;
  const salt = Math.floor(rng() * 1e9);
  const span = Math.ceil(Math.hypot(w, h) / pitch / 2) + 1;

  const groupAt = (i, j) => {
    let ring = Infinity;
    for (const [cu, cv] of centers) ring = Math.min(ring, Math.max(Math.abs(i - cu), Math.abs(j - cv)));
    const jog = hash2(i, j, salt) < jogChance ? 1 : 0;
    const k = (((Math.floor(ring - shift) + jog) % bandPeriod) + bandPeriod) % bandPeriod;
    if (k < accentRings) return 1; // mid-tone accent band
    if (k === accentRings && hash2(j, i, salt ^ 0x5bd1) < hollowChance) return 2; // hollow dot run
    return 0; // bright dot field
  };

  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.rotate(Math.PI / 4);
  for (let group = 0; group < 3; group++) {
    const size = group === 1 ? dot * 1.12 : dot;
    ctx.beginPath();
    for (let j = -span; j <= span; j++) {
      for (let i = -span; i <= span; i++) {
        if (groupAt(i, j) === group) ctx.rect(i * pitch - size * 0.5, j * pitch - size * 0.5, size, size);
      }
    }
    ctx.fillStyle = LATTICE_TONES[group];
    ctx.fill();
  }
  // Punch the hollow dots' centres back to ground
  const hole = dot * 0.42;
  ctx.beginPath();
  for (let j = -span; j <= span; j++) {
    for (let i = -span; i <= span; i++) {
      if (groupAt(i, j) === 2) ctx.rect(i * pitch - hole * 0.5, j * pitch - hole * 0.5, hole, hole);
    }
  }
  ctx.fillStyle = '#0b0b0e';
  ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 8. WOODCUT CARD — after the later Portuguese playing-card pattern
// Framed card panels holding abstract garment silhouettes cut from woodcut
// fills: lozenge crosshatch, ermine, hatch, chevron, dotted fur, solid ink,
// plus rosette roundels. Fills slide one pitch per loop; rosettes turn one petal.
// ---------------------------------------------------------------------------
const WOODCUT_FILLS = ['lozenge', 'ermine', 'hatch', 'chevron', 'dots', 'solid'];

function hatchLines(ctx, cx, cy, radius, angle, pitch, shift) {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const off = ((shift % pitch) + pitch) % pitch;
  ctx.beginPath();
  for (let d = -radius - pitch + off; d <= radius; d += pitch) {
    const px = cx - dy * d;
    const py = cy + dx * d;
    ctx.moveTo(px - dx * radius, py - dy * radius);
    ctx.lineTo(px + dx * radius, py + dy * radius);
  }
  ctx.stroke();
}

// Fills the current clip region (bbox bx,by,bw,bh) with a woodcut pattern
function woodcutFill(ctx, kind, bx, by, bw, bh, pitch, phase) {
  const cx = bx + bw * 0.5;
  const cy = by + bh * 0.5;
  const R = Math.hypot(bw, bh) * 0.5 + pitch;
  const slide = phase * pitch;
  switch (kind) {
    case 'solid':
      ctx.fillStyle = '#000';
      ctx.fillRect(bx, by, bw, bh);
      break;
    case 'hatch':
      ctx.fillStyle = '#fff';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = '#000';
      ctx.lineWidth = pitch * 0.4;
      hatchLines(ctx, cx, cy, R, Math.PI / 4, pitch, slide);
      break;
    case 'lozenge':
      ctx.fillStyle = '#000';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = pitch * 0.22;
      hatchLines(ctx, cx, cy, R, Math.PI / 3, pitch * 1.3, slide * 1.3);
      hatchLines(ctx, cx, cy, R, -Math.PI / 3, pitch * 1.3, -slide * 1.3);
      break;
    case 'dots': {
      ctx.fillStyle = '#000';
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = '#fff';
      const sp = pitch * 1.1;
      const d = sp * 0.36; // square dots: cheap, and read as dots through the halftone
      const oy = phase * sp * 2; // two staggered rows per loop
      ctx.beginPath();
      for (let row = -2; row * sp < bh + sp * 2; row++) {
        const y = by + row * sp + oy;
        const ox = (((row % 2) + 2) % 2) * sp * 0.5;
        for (let x = bx - sp + ox; x < bx + bw + sp; x += sp) ctx.rect(x - d * 0.5, y - d * 0.5, d, d);
      }
      ctx.fill();
      break;
    }
    case 'ermine': {
      ctx.fillStyle = '#fff';
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = '#000';
      const sp = pitch * 2.4;
      const s = sp * 0.16;
      const oy = phase * sp * 2;
      ctx.beginPath();
      for (let row = -2; row * sp < bh + sp * 2; row++) {
        const y = by + row * sp + oy;
        const ox = (((row % 2) + 2) % 2) * sp * 0.5;
        for (let x = bx - sp + ox; x < bx + bw + sp; x += sp) {
          // Ermine tail: tapering spike under three spots
          ctx.moveTo(x, y - s * 0.6);
          ctx.lineTo(x + s * 0.7, y + s * 2.2);
          ctx.lineTo(x - s * 0.7, y + s * 2.2);
          ctx.closePath();
          for (let k = -1; k <= 1; k++) {
            const px = x + k * s * 0.9;
            const py = y - s * (k === 0 ? 1.5 : 1.0);
            ctx.rect(px - s * 0.36, py - s * 0.36, s * 0.72, s * 0.72);
          }
        }
      }
      ctx.fill();
      break;
    }
    case 'chevron': {
      ctx.fillStyle = '#fff';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = '#000';
      ctx.lineWidth = pitch * 0.32;
      const period = pitch * 1.6;
      const amp = pitch * 0.55;
      const ox = phase * period;
      ctx.beginPath();
      for (let y = by - pitch; y < by + bh + pitch; y += pitch) {
        let up = true;
        ctx.moveTo(bx - period + ox, y);
        for (let x = bx - period + ox; x < bx + bw + period; x += period * 0.5) {
          ctx.lineTo(x + period * 0.5, y + (up ? -amp : amp));
          up = !up;
        }
      }
      ctx.stroke();
      break;
    }
    default:
      break;
  }
}

function drawRosette(ctx, x, y, r, rot, lw) {
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#000';
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#000';
  for (let p = 0; p < 8; p++) {
    const a = rot + (p / 8) * TAU;
    ctx.beginPath();
    ctx.ellipse(x + Math.cos(a) * r * 0.48, y + Math.sin(a) * r * 0.48, r * 0.3, r * 0.13, a, 0, TAU);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(x, y, r * 0.16, 0, TAU);
  ctx.fill();
}

function drawWoodcutCard(ctx, w, h, rng, complexity, chaos, phase) {
  const minDim = Math.min(w, h);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);

  // 1x1 crop at low complexity up to a 3x2 sheet of cards
  const cols = complexity < 0.45 ? 1 : complexity < 0.8 ? 2 : 3;
  const rows = cols === 1 ? 1 : 2;
  const gap = minDim * 0.03;
  const pw = (w - gap * (cols + 1)) / cols;
  const ph = (h - gap * (rows + 1)) / rows;
  const lw = Math.max(1.5, minDim * 0.012);
  const pitch = Math.max(3, minDim * (0.028 - complexity * 0.01));
  const tilt = (rng() - 0.5) * chaos * 0.5;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = gap + c * (pw + gap);
      const y0 = gap + r * (ph + gap);
      const cx = x0 + pw * 0.5;
      const pick = () => WOODCUT_FILLS[Math.floor(rng() * WOODCUT_FILLS.length)];

      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0, pw, ph);
      ctx.clip();
      // Card ground: plain paper or a light woodcut field
      if (rng() < 0.35) woodcutFill(ctx, rng() < 0.5 ? 'hatch' : 'ermine', x0, y0, pw, ph, pitch * 1.4, phase);
      else {
        ctx.fillStyle = '#fff';
        ctx.fillRect(x0, y0, pw, ph);
      }

      ctx.translate(cx, y0 + ph * 0.5);
      ctx.rotate(tilt * (rng() - 0.5) * 2);
      ctx.translate(-cx, -(y0 + ph * 0.5));

      // Cloak: bell silhouette widening to the hem
      const topY = y0 + ph * (0.12 + rng() * 0.12);
      const hemY = y0 + ph * 1.02;
      const neck = pw * (0.12 + rng() * 0.1);
      const hem = pw * (0.42 + rng() * 0.12);
      const cloak = new Path2D();
      cloak.moveTo(cx - neck, topY);
      cloak.lineTo(cx + neck, topY);
      cloak.quadraticCurveTo(cx + hem * 0.7, y0 + ph * 0.5, cx + hem, hemY);
      cloak.lineTo(cx - hem, hemY);
      cloak.quadraticCurveTo(cx - hem * 0.7, y0 + ph * 0.5, cx - neck, topY);
      cloak.closePath();
      // Fill only the shape's bounds; the clip trims it to the silhouette
      ctx.save();
      ctx.clip(cloak);
      woodcutFill(ctx, pick(), cx - hem, topY, hem * 2, hemY - topY, pitch, phase);
      ctx.restore();
      ctx.strokeStyle = '#000';
      ctx.lineWidth = lw;
      ctx.stroke(cloak);

      // Tabard: lozenge or panel down the centre
      const tw = hem * (0.4 + rng() * 0.25);
      const tTop = topY + ph * 0.14;
      const tBot = y0 + ph * (0.8 + rng() * 0.12);
      const tabard = new Path2D();
      if (rng() < 0.5) {
        const midY = (tTop + tBot) * 0.5;
        tabard.moveTo(cx, tTop);
        tabard.lineTo(cx + tw, midY);
        tabard.lineTo(cx, tBot);
        tabard.lineTo(cx - tw, midY);
      } else {
        tabard.rect(cx - tw * 0.6, tTop, tw * 1.2, tBot - tTop);
      }
      tabard.closePath();
      ctx.save();
      ctx.clip(tabard);
      woodcutFill(ctx, pick(), cx - tw, tTop, tw * 2, tBot - tTop, pitch * 0.8, phase);
      ctx.restore();
      ctx.stroke(tabard);

      // Rosette roundel (the cards' "coins"), turning one petal per loop
      if (rng() < 0.4 + complexity * 0.4) {
        const rr = Math.min(pw, ph) * (0.1 + rng() * 0.06);
        const side = rng() < 0.5 ? -1 : 1;
        drawRosette(ctx, cx + side * pw * 0.3, y0 + ph * 0.2, rr, phase * (TAU / 8), lw * 0.7);
      }
      ctx.restore();

      // Heavy printed card frame
      ctx.strokeStyle = '#000';
      ctx.lineWidth = lw * 1.6;
      ctx.strokeRect(x0, y0, pw, ph);
    }
  }
}

// ---------------------------------------------------------------------------
// Public Entry Point
// ---------------------------------------------------------------------------
export function drawPlate(ctx, width, height, options = {}) {
  const {
    mode = 'mix',
    slotIndex = 0,
    seed = 402,
    complexity = 0.65,
    chaos = 0.45,
    phase = 0,
  } = options;

  const resolvedMode = resolveSlotMode(mode, slotIndex, seed);
  // Deterministic per-slot PRNG independent of phase so geometry topology stays rock-solid
  const slotSeed = ((seed * 2654435761) ^ ((slotIndex + 1) * 2246822519) ^ (resolvedMode.charCodeAt(0) * 3266489917)) >>> 0;
  const rng = mulberry32(slotSeed);

  const comp = clamp(complexity, 0.2, 1.0);
  const ch = clamp(chaos, 0.0, 1.0);
  const ph = ((phase % 1) + 1) % 1;

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;

  switch (resolvedMode) {
    case 'photogram':
      drawPhotogram(ctx, width, height, rng, comp, ch, ph);
      break;
    case 'moire':
      drawMoire(ctx, width, height, rng, comp, ch, ph);
      break;
    case 'slitscan':
      drawSlitScan(ctx, width, height, rng, comp, ch, ph);
      break;
    case 'liquid':
      drawLiquidLitho(ctx, width, height, rng, comp, ch, ph);
      break;
    case 'macroglyph':
      drawMacroGlyph(ctx, width, height, rng, comp, ch, ph);
      break;
    case 'shadowfold':
      drawShadowFold(ctx, width, height, rng, comp, ch, ph);
      break;
    case 'dotlattice':
      drawDotLattice(ctx, width, height, rng, comp, ch, ph);
      break;
    case 'woodcut':
      drawWoodcutCard(ctx, width, height, rng, comp, ch, ph);
      break;
    default:
      drawPhotogram(ctx, width, height, rng, comp, ch, ph);
      break;
  }

  ctx.restore();
  return resolvedMode;
}
