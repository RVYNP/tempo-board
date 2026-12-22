import * as THREE from 'three';
import { GENERATOR_MODES, drawPlate, getPlateMeta } from './generators.js';
import {
  BEAT_COUNT, SPREAD_ASPECT, buildGridPlan, getFrameMetrics, lerp, modPos,
} from './grid.js';
import { SPEC_FIELDS, defaultSpecState, readSpec, writeSpec } from './spec.js';

// ---------------------------------------------------------------------------
// Constants & Procedural Plate Deck
// ---------------------------------------------------------------------------
const PROCEDURAL_SLOT_COUNT = 8;
const STATIC_PLATE_SIZE = 768;
const LIVE_PLATE_SIZE = 384;
const GENERATOR_MODE_MAP = Object.fromEntries(GENERATOR_MODES.map((m) => [m.id, m]));

const BEAT_LABELS = [
  'HOLD · SPREAD LOCK',
  'SLIDE-TOGETHER · COMPRESS',
  'CASCADE DOWN · LEFT STACK',
  'SHUTTER WIPE · REVEAL',
  'CASCADE DOWN · RIGHT STACK',
  'CASCADE DOWN · ALL COLUMNS',
  'SHUTTER SNAP · RECONFIGURE',
  'COUNTER-CASCADE · RETURN',
];

// ---------------------------------------------------------------------------
// Copy Presets & Display Faces
// Every string printed on the spread. '|' splits a stamp into left/right,
// '/' splits the hero subhead into two lines. Empty strings stay empty.
// ---------------------------------------------------------------------------

// [dom key, state key] for every single-line copy input
const TEXT_FIELD_BINDINGS = [
  ['inpHero', 'heroWord'],
  ['inpHeroSub', 'heroSub'],
  ['inpNumeral', 'numeral'],
  ['inpNumeralTag', 'numeralTag'],
  ['inpCue', 'blackoutCue'],
  ['inpHeaderStamp', 'headerStamp'],
  ['inpCaptionFooter', 'captionFooter'],
];

const COPY_KEYS = [...TEXT_FIELD_BINDINGS.map(([, key]) => key), 'captions'];

const COPY_PRESETS = {
  bauhaus: Object.fromEntries(COPY_KEYS.map((key) => [key, SPEC_FIELDS[key].default])),
  english: {
    heroWord: 'SIGNAL',
    heroSub: 'MOTION STUDY / SERIES 01',
    numeral: '01',
    numeralTag: 'FRAME / INDEX',
    blackoutCue: '3 SECONDS HARD BLACK',
    headerStamp: 'STUDIO · 2026 | NO. 01',
    captionFooter: 'TWO-COLOR · 45 LPI · STEPPED 12 FPS',
    captions: [
      'CITY · MOTION · CAMERA-EYE',
      'TEMPO — FASTER — STOP!',
      'GLASS · STEEL · CONCRETE · LIGHT',
      'FRAME 08 · VERTICAL · FLASH-FAST',
    ],
  },
  minimal: {
    heroWord: 'INDEX',
    heroSub: 'GRID / 04',
    numeral: '04',
    numeralTag: 'NO.',
    blackoutCue: 'HOLD',
    headerStamp: '04 | A',
    captionFooter: '45 LPI',
    captions: ['01 · GRID', '02 · HOLD', '03 · CUT', '04 · LOOP'],
  },
};

// One-click screen looks. Effects a preset leaves out are switched off.
const SCREEN_PRESETS = {
  print: { screen: 'print' },
  television: { screen: 'crt', screenDensity: 200, glow: 0.35, signal: 0.15, rgbSplit: 0.15 },
  billboard: { screen: 'led', screenDensity: 120, glow: 0.45 },
  cracked: { screen: 'lcd', screenDensity: 200, broken: 0.7 },
  lostsignal: { screen: 'crt', screenDensity: 200, glow: 0.3, tear: 0.7, signal: 0.6, rgbSplit: 0.3 },
  mosh: { screen: 'lcd', screenDensity: 200, datamosh: 0.75, rgbSplit: 0.3 },
};

// black = hero weight, bold = subhead/cue/caption weight (only weights the page loads)
const DISPLAY_FONTS = {
  barlow: { stack: '"Barlow Condensed", "Arial Narrow", Impact, sans-serif', black: 900, bold: 800 },
  grotesk: { stack: '"Space Grotesk", "Helvetica Neue", Arial, sans-serif', black: 700, bold: 700 },
  plexmono: { stack: '"IBM Plex Mono", ui-monospace, monospace', black: 600, bold: 600 },
  georgia: { stack: 'Georgia, "Times New Roman", serif', black: 700, bold: 700 },
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const state = {
  ...defaultSpecState(), // every setting a board spec carries (spec.js)
  copyPreset: 'bauhaus', // active preset pill, null once copy is hand-edited
  lastProceduralMode: 'mix',
  recording: false,
};

// ---------------------------------------------------------------------------
// Utilities: Exact Cubic-Bezier Whip Solver
// ---------------------------------------------------------------------------
function cubicBezierY(t, p1x) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const x1 = p1x;
  const x2 = 1.0 - p1x;
  // Solve x(u) = t for u in [0, 1] using Newton-Raphson with bisection fallback
  let u = t;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 7; i++) {
    const inv = 1 - u;
    const x = 3 * inv * inv * u * x1 + 3 * inv * u * u * x2 + u * u * u;
    const err = x - t;
    if (Math.abs(err) < 1e-5) break;
    if (err < 0) lo = u;
    else hi = u;
    const dx = 3 * inv * inv * x1 + 6 * inv * u * (x2 - x1) + 3 * u * u * (1 - x2);
    if (Math.abs(dx) > 1e-5) {
      const next = u - err / dx;
      u = next > lo && next < hi ? next : 0.5 * (lo + hi);
    } else {
      u = 0.5 * (lo + hi);
    }
  }
  // y1 = 0, y2 = 1 -> y(u) = 3*(1-u)*u^2 + u^3 = u^2 * (3 - 2u)
  return u * u * (3 - 2 * u);
}

function setSrgbFromHex(vec3, hex) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean, 16);
  vec3.set(
    ((n >> 16) & 255) / 255,
    ((n >> 8) & 255) / 255,
    (n & 255) / 255
  );
  return vec3;
}

// ---------------------------------------------------------------------------
// DOM References
// ---------------------------------------------------------------------------
const dom = {
  app: document.getElementById('app'),
  canvasWrap: document.getElementById('canvas-wrap'),
  canvas: document.getElementById('gl-canvas'),
  btnCollapse: document.getElementById('btn-collapse'),
  btnToggleFloat: document.getElementById('btn-toggle-sidebar-float'),
  hudBeat: document.getElementById('hud-beat-status'),
  hudFps: document.getElementById('hud-fps-badge'),
  hudPlate: document.getElementById('hud-plate-badge'),
  sbBeat: document.getElementById('sb-beat-readout'),
  plateModeGrid: document.getElementById('plate-mode-grid'),
  plateModeDesc: document.getElementById('plate-mode-desc'),
  valPlateSeed: document.getElementById('val-plate-seed'),
  btnRegenPlates: document.getElementById('btn-regen-plates'),
  btnLivePlates: document.getElementById('btn-live-plates'),
  valLivePlates: document.getElementById('val-live-plates'),
  btnPlay: document.getElementById('btn-play'),
  btnPrev: document.getElementById('btn-step-prev'),
  btnNext: document.getElementById('btn-step-next'),
  btnExportPng: document.getElementById('btn-export-png'),
  btnRecordWebm: document.getElementById('btn-record-webm'),
  recBadge: document.getElementById('rec-badge'),
  recLabel: document.getElementById('rec-label'),
  colorPresets: document.getElementById('color-presets'),
  btnSwapColors: document.getElementById('btn-swap-colors'),
  inpInk: document.getElementById('inp-ink'),
  inpPaper: document.getElementById('inp-paper'),
  valInk: document.getElementById('val-ink'),
  valPaper: document.getElementById('val-paper'),
  screenGroup: document.getElementById('screen-group'),
  screenPresets: document.getElementById('screen-presets'),
  fpsGroup: document.getElementById('fps-group'),
  valSeed: document.getElementById('val-seed'),
  btnShuffle: document.getElementById('btn-shuffle'),
  inpHero: document.getElementById('inp-hero'),
  inpNumeral: document.getElementById('inp-numeral'),
  inpCue: document.getElementById('inp-cue'),
  inpCaptions: document.getElementById('inp-captions'),
  inpHeroSub: document.getElementById('inp-hero-sub'),
  inpNumeralTag: document.getElementById('inp-numeral-tag'),
  inpHeaderStamp: document.getElementById('inp-header-stamp'),
  inpCaptionFooter: document.getElementById('inp-caption-footer'),
  selDisplayFont: document.getElementById('sel-display-font'),
  copyPresets: document.getElementById('copy-presets'),
  btnTextBlocks: document.getElementById('btn-text-blocks'),
  valTextBlocks: document.getElementById('val-text-blocks'),
  inpFiles: document.getElementById('inp-files'),
  photoCount: document.getElementById('photo-count'),
  drawerPhotoCount: document.getElementById('drawer-photo-count'),
  btnResetPhotos: document.getElementById('btn-reset-photos'),
  dropOverlay: document.getElementById('drop-overlay'),
  ideasDrawer: document.getElementById('ideas-drawer'),
  btnOpenIdeas: document.getElementById('btn-open-ideas'),
  btnOpenIdeasFloat: document.getElementById('btn-open-ideas-float'),
  btnCloseIdeas: document.getElementById('btn-close-ideas'),
  photoDeckGrid: document.getElementById('photo-deck-grid'),
  colsGroup: document.getElementById('cols-group'),
  rowsGroup: document.getElementById('rows-group'),
  rngScrub: document.getElementById('rng-scrub'),
  valScrub: document.getElementById('val-scrub'),
  btnExportSpec: document.getElementById('btn-export-spec'),
  btnImportSpec: document.getElementById('btn-import-spec'),
  inpImportSpec: document.getElementById('inp-import-spec'),
};

// ---------------------------------------------------------------------------
// Three.js Renderer, Two-Pass Pipeline & Shaders
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({
  canvas: dom.canvas,
  antialias: true,
  preserveDrawingBuffer: true,
  powerPreference: 'high-performance',
});
renderer.setClearColor(0xffffff, 1);
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

const mainScene = new THREE.Scene();
const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 10);
orthoCam.position.z = 5;

const postScene = new THREE.Scene();
const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 10);
postCam.position.z = 5;

const renderTarget = new THREE.WebGLRenderTarget(1420, 1000, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  format: THREE.RGBAFormat,
  depthBuffer: false,
  stencilBuffer: false,
});

// Shared unit plane geometry (1x1 centered at origin)
const unitPlane = new THREE.PlaneGeometry(1, 1);

// ---------------------------------------------------------------------------
// Pass 1 Shader: Compartment Cell (Photo Halftone, Typo Texture, Vector SDF)
// Modes:
//   0 = Photo (Lith-Film S-Curve + 45° Euclidean Halftone Screen, locked to cell motion)
//   1 = Typo / Texture Block (aspect-safe contain/cover with crisp lith threshold)
//   2 = Analytic Moholy-Nagy Arrow (uParam0 = dir: 0=down, 1=right, 2=left, 3=double-down)
//   3 = Analytic Stepped Mechanical Cog / Gear (uRotation = angle)
//   4 = Constructivist Signal Stripes (horizontal/vertical cinema shutter bars)
// ---------------------------------------------------------------------------
const CELL_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec2 vSpreadPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    // Convert world NDC [-1, 1] -> spread [0, 1] top-down (x left->right, y top->bottom)
    vSpreadPos = vec2(wp.x * 0.5 + 0.5, 0.5 - wp.y * 0.5);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const CELL_FRAG = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  varying vec2 vSpreadPos;

  uniform vec4 uClipRect;     // (x0, y0, x1, y1) in spread [0, 1] top-down
  uniform vec4 uCellRect;     // (x0, y0, w, h) of this mesh in spread space
  uniform vec2 uCellOrigin;   // physical plate travel anchor for halftone dot lock
  uniform float uAspect;      // spread width / height (1.42)

  uniform int uMode;          // 0=photo, 1=typo, 2=arrow, 3=cog, 4=stripes
  uniform float uInvert;      // 0.0 normal, 1.0 inverted paper-on-ink
  uniform float uParam0;      // arrow dir / fit mode / stripe count
  uniform float uRotation;    // cog rotation radians

  uniform sampler2D uMap;
  uniform float uTexAspect;   // texture natural width / height
  uniform float uContrast;
  uniform float uLpi;

  // Signed distance helpers for razor-sharp Bauhaus vectors
  float sdBox(vec2 p, vec2 b) {
    vec2 d = abs(p) - b;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  }

  // By Inigo Quilez, MIT license, see THIRD_PARTY.md
  float sdTriangle(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
    vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
    vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;
    vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
    vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
    vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
    float s = sign(e0.x * e2.y - e0.y * e2.x);
    vec2 d = min(min(
      vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
      vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
      vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
    return -sqrt(d.x) * sign(d.y);
  }

  // Returns paper value: 0.0 = pure ink, 1.0 = pure paper
  float renderArrow(vec2 p, vec2 halfExt, float dir) {
    float s = min(halfExt.x, halfExt.y);
    float shaftW = s * 0.28;
    float headW = s * 0.68;
    float headL = s * 0.62;
    float d = 1e5;

    if (dir < 0.5) {
      // Down arrow ↓
      float spanY = min(halfExt.y * 0.78, s * 1.15);
      float tipY = spanY;
      float neckY = tipY - headL;
      float topY = -spanY;
      float dShaft = sdBox(p - vec2(0.0, (topY + neckY) * 0.5), vec2(shaftW * 0.5, (neckY - topY) * 0.52));
      float dHead = sdTriangle(p, vec2(-headW, neckY), vec2(headW, neckY), vec2(0.0, tipY));
      d = min(dShaft, dHead);
    } else if (dir < 1.5) {
      // Right arrow →
      float spanX = min(halfExt.x * 0.78, s * 1.25);
      float tipX = spanX;
      float neckX = tipX - headL;
      float leftX = -spanX;
      float dShaft = sdBox(p - vec2((leftX + neckX) * 0.5, 0.0), vec2((neckX - leftX) * 0.52, shaftW * 0.5));
      float dHead = sdTriangle(p, vec2(neckX, -headW), vec2(neckX, headW), vec2(tipX, 0.0));
      d = min(dShaft, dHead);
    } else if (dir < 2.5) {
      // Left arrow ←
      float spanX = min(halfExt.x * 0.78, s * 1.25);
      float tipX = -spanX;
      float neckX = tipX + headL;
      float rightX = spanX;
      float dShaft = sdBox(p - vec2((rightX + neckX) * 0.5, 0.0), vec2((rightX - neckX) * 0.52, shaftW * 0.5));
      float dHead = sdTriangle(p, vec2(neckX, -headW), vec2(neckX, headW), vec2(tipX, 0.0));
      d = min(dShaft, dHead);
    } else {
      // Double downward arrows ↓ ↓
      float spanY = min(halfExt.y * 0.76, s * 1.05);
      float sep = min(halfExt.x * 0.44, s * 0.58);
      float sw = s * 0.20;
      float hw = s * 0.42;
      float hl = s * 0.48;
      float tipY = spanY;
      float neckY = tipY - hl;
      float topY = -spanY;
      vec2 q = vec2(abs(p.x) - sep, p.y);
      float dShaft = sdBox(q - vec2(0.0, (topY + neckY) * 0.5), vec2(sw * 0.5, (neckY - topY) * 0.52));
      float dHead = sdTriangle(q, vec2(-hw, neckY), vec2(hw, neckY), vec2(0.0, tipY));
      d = min(dShaft, dHead);
    }

    float aa = max(fwidth(d), 0.0012);
    return smoothstep(-aa, aa, d);
  }

  float renderCog(vec2 p, vec2 halfExt, float rot) {
    float rOuter = min(halfExt.x, halfExt.y) * 0.78;
    float c = cos(rot), s = sin(rot);
    vec2 rp = mat2(c, -s, s, c) * p;
    float r = length(rp);
    float ang = atan(rp.y, rp.x);

    // 14 crisp trapezoidal mechanical teeth
    float teeth = 14.0;
    float toothWave = smoothstep(0.08, 0.24, cos(ang * teeth));
    float gearR = rOuter * (0.80 + 0.20 * toothWave);
    float dOuter = r - gearR;

    // Inner cutout ring + 4 heavy Bauhaus spokes + central axle hub
    float innerHole = rOuter * 0.54;
    float hubR = rOuter * 0.24;
    float axleHole = rOuter * 0.095;

    float dBody = max(dOuter, innerHole - r);
    // 4 orthogonal spokes
    float spokeW = rOuter * 0.095;
    float dSpokeH = sdBox(rp, vec2(innerHole * 1.05, spokeW));
    float dSpokeV = sdBox(rp, vec2(spokeW, innerHole * 1.05));
    float dSpokes = min(dSpokeH, dSpokeV);
    float dHub = max(r - hubR, axleHole - r);

    float d = min(dBody, min(dSpokes, dHub));
    // Clip spokes cleanly inside outer rim and outside axle hole
    d = max(d, axleHole - r);
    float aa = max(fwidth(d), 0.0012);
    return smoothstep(-aa, aa, d);
  }

  float renderStripes(vec2 p, vec2 halfExt, float variant) {
    // Bold constructivist rhythm bars + directional notch
    float bandCount = variant > 0.5 ? 7.0 : 5.0;
    float coord = variant > 0.5 ? (p.x / max(halfExt.x, 0.01)) : (p.y / max(halfExt.y, 0.01));
    float wave = fract((coord * 0.5 + 0.5) * bandCount);
    // Clean margins inside compartment
    float borderPad = 0.86;
    if (abs(p.x) > halfExt.x * borderPad || abs(p.y) > halfExt.y * borderPad) {
      return 1.0;
    }
    float edge = 0.46;
    float aa = max(fwidth(wave), 0.01);
    return smoothstep(edge - aa, edge + aa, wave);
  }

  void main() {
    // Razor-sharp physical compartment clip (strictly behind thick black architectural beams)
    if (
      vSpreadPos.x < uClipRect.x || vSpreadPos.x > uClipRect.z ||
      vSpreadPos.y < uClipRect.y || vSpreadPos.y > uClipRect.w
    ) {
      discard;
    }

    float paperVal = 1.0;
    float isPhoto = 0.0;

    // Local coordinates in physical aspect-corrected space centered on cell
    vec2 cellCenter = uCellRect.xy + uCellRect.zw * 0.5;
    vec2 localPhys = (vSpreadPos - cellCenter) * vec2(uAspect, 1.0);
    vec2 halfExt = uCellRect.zw * 0.5 * vec2(uAspect, 1.0);

    if (uMode == 0) {
      // PHOTOGRAPH: Physical plate cover-crop anchored against stable reference width
      // so compressing a column physically masks/crops the photo like a sliding shutter!
      isPhoto = 1.0;
      float refW = max(uCellRect.z, 0.25);
      float frameAspect = (refW * uAspect) / max(uCellRect.w, 0.001);
      vec2 refHalf = vec2(refW * 0.5, uCellRect.w * 0.5);
      vec2 rel = (vSpreadPos - cellCenter) / max(refHalf, vec2(0.001)); // ~[-1, 1]
      vec2 uvPhoto = rel * 0.5 + 0.5;
      uvPhoto.y = 1.0 - uvPhoto.y; // Flip top-down spread to GL texture bottom-up

      // Cover crop for photo's natural aspect ratio
      if (uTexAspect > frameAspect) {
        float scaleX = frameAspect / uTexAspect;
        uvPhoto.x = (uvPhoto.x - 0.5) * scaleX + 0.5;
      } else {
        float scaleY = uTexAspect / frameAspect;
        uvPhoto.y = (uvPhoto.y - 0.5) * scaleY + 0.5;
      }

      vec3 rgb = texture2D(uMap, clamp(uvPhoto, 0.002, 0.998)).rgb;
      float lum = dot(rgb, vec3(0.299, 0.587, 0.114));

      // Lith-Film High-Contrast S-Curve
      lum = clamp((lum - 0.5) * uContrast + 0.52, 0.0, 1.0);
      lum = mix(lum, lum * lum * (3.0 - 2.0 * lum), 0.38);

      if (uLpi > 1.5) {
        // Authentic 45-degree Euclidean halftone screen locked to physical plate
        // Spread physical width ~ 11.2 inches
        vec2 plateInches = (vSpreadPos - uCellOrigin) * vec2(11.2, 11.2 / uAspect);
        vec2 rot = mat2(0.70710678, -0.70710678, 0.70710678, 0.70710678) * plateInches * uLpi;
        float spot = 0.5 + 0.25 * (cos(6.2831853 * rot.x) + cos(6.2831853 * rot.y));
        // Crush extreme highlights and deep shadows into solid ink/paper like lith film
        float tone = smoothstep(0.05, 0.95, lum);
        float aa = clamp(fwidth(spot) * 0.75, 0.015, 0.14);
        paperVal = smoothstep(spot - aa, spot + aa, tone);
      } else {
        // Pure 0-LPI stark lith-film threshold
        paperVal = smoothstep(0.46, 0.54, lum);
      }
    } else if (uMode == 1) {
      // TYPO / CUE TEXTURE: Always aspect-preserving contain so letters never stretch or crop.
      // uParam0: 0 = paper fill outside bounds, 1 = solid ink fill outside bounds (blackout blocks)
      float cellPhysAspect = (uCellRect.z * uAspect) / max(uCellRect.w, 0.001);
      vec2 uvT = vec2(
        (vSpreadPos.x - uCellRect.x) / max(uCellRect.z, 0.001),
        1.0 - (vSpreadPos.y - uCellRect.y) / max(uCellRect.w, 0.001)
      );

      if (cellPhysAspect > uTexAspect) {
        float sx = cellPhysAspect / uTexAspect;
        uvT.x = (uvT.x - 0.5) * sx + 0.5;
      } else {
        float sy = uTexAspect / cellPhysAspect;
        uvT.y = (uvT.y - 0.5) * sy + 0.5;
      }

      if (uvT.x < 0.0 || uvT.x > 1.0 || uvT.y < 0.0 || uvT.y > 1.0) {
        paperVal = uParam0 >= 0.5 ? 0.0 : 1.0;
      } else {
        float s = texture2D(uMap, uvT).r;
        paperVal = smoothstep(0.42, 0.58, s);
      }
    } else if (uMode == 2) {
      paperVal = renderArrow(localPhys, halfExt, uParam0);
    } else if (uMode == 3) {
      paperVal = renderCog(localPhys, halfExt, uRotation);
    } else {
      paperVal = renderStripes(localPhys, halfExt, uParam0);
    }

    if (uInvert > 0.5) {
      paperVal = 1.0 - paperVal;
    }

    gl_FragColor = vec4(paperVal, isPhoto, 0.0, 1.0);
  }
`;

// Solid-ink architectural beam shader (supports clip rect too so internal dividers clip cleanly!)
const RULE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vSpreadPos;
  uniform vec4 uClipRect;
  void main() {
    if (
      vSpreadPos.x < uClipRect.x || vSpreadPos.x > uClipRect.z ||
      vSpreadPos.y < uClipRect.y || vSpreadPos.y > uClipRect.w
    ) {
      discard;
    }
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
  }
`;

// ---------------------------------------------------------------------------
// Pass 2 Shader: STRICTLY TWO-COLOR Lith-Film Duotone + Paper Grain Compositor
// Every single pixel maps strictly between uInkColor and uPaperColor.
// ---------------------------------------------------------------------------
const POST_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// By David Hoskins, MIT license, see THIRD_PARTY.md
const HASH_GLSL = /* glsl */ `
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
`;

const POST_FRAG = /* glsl */ `
  precision highp float;

  varying vec2 vUv;

  uniform sampler2D uSceneTex;
  uniform vec3 uInkColor;
  uniform vec3 uPaperColor;
  uniform float uGrain;
  uniform float uSeedTime;
  uniform vec2 uResolution;

  // High-frequency stochastic film & newsprint fiber hash
  ${HASH_GLSL}
  float paperFiber(vec2 px) {
    float g1 = hash12(floor(px));
    float g2 = hash12(floor(px * 0.5) + 17.3);
    float g3 = hash12(floor(vec2(px.x * 0.25, px.y * 0.9)) + 41.7);
    return (g1 * 0.55 + g2 * 0.30 + g3 * 0.15) - 0.5;
  }

  void main() {
    vec4 src = texture2D(uSceneTex, vUv);
    float paperVal = src.r;
    float isPhoto = src.g;

    vec2 px = vUv * uResolution;
    // Subtle paper grain stays locked to the physical print sheet; tiny stepped jitter on photos
    float staticPaper = paperFiber(px);
    float photoGrain = (hash12(floor(px) + vec2(uSeedTime * 13.7, uSeedTime * 7.3)) - 0.5);

    // Tactile lithographic newsprint fiber + subtle letterpress ink break-up
    float grainAmt = uGrain;
    // Slightly stronger speckle in halftone photos & subtle micro-bite on paper/ink edges
    float edgeMask = 1.0 - abs(paperVal * 2.0 - 1.0);
    float texDelta = staticPaper * grainAmt * (0.14 + 0.18 * edgeMask)
                   + photoGrain * grainAmt * isPhoto * 0.16;

    // Subtle 1927 book-spread center fold line right along x = 0.50 (strictly ink-toned!)
    float spineDist = abs(vUv.x - 0.5);
    float foldShade = smoothstep(0.008, 0.0, spineDist) * 0.055;

    float finalMix = clamp(paperVal + texDelta - foldShade, 0.0, 1.0);

    // STRICTLY TWO-COLOR: Pure linear blend between Ink and Paper, zero third colors!
    vec3 col = mix(uInkColor, uPaperColor, finalMix);
    gl_FragColor = vec4(col, 1.0);
  }
`;

// ---------------------------------------------------------------------------
// Post Quad
// ---------------------------------------------------------------------------
const postMat = new THREE.ShaderMaterial({
  vertexShader: POST_VERT,
  fragmentShader: POST_FRAG,
  uniforms: {
    uSceneTex: { value: renderTarget.texture },
    uInkColor: { value: setSrgbFromHex(new THREE.Vector3(), state.inkHex) },
    uPaperColor: { value: setSrgbFromHex(new THREE.Vector3(), state.paperHex) },
    uGrain: { value: state.grain },
    uSeedTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1420, 1000) },
  },
  depthTest: false,
  depthWrite: false,
});
const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMat);
postScene.add(postQuad);

function drawPass(material, target) {
  postQuad.material = material;
  renderer.setRenderTarget(target);
  renderer.render(postScene, postCam);
}

// ---------------------------------------------------------------------------
// Screen Looks: passes over the printed board, skipped while the look is plain print
//   printed board -> glitch (picture faults) -> blur (light spill) -> screen (CRT, LCD, LED)
// Patterns are counted across the board, never in pixels, so every export width shows
// the same number. All randomness is hash12 of the seed and the frame within the loop.
// ---------------------------------------------------------------------------
const EFFECT_KEYS = ['glow', 'tear', 'datamosh', 'broken', 'signal', 'rgbSplit'];
const GLITCH_KEYS = EFFECT_KEYS.filter((key) => key !== 'glow');
const BLUR_ROWS = 200; // fixed, so light spreads equally far at every export width

const makeScreenTarget = (w, h, options) => new THREE.WebGLRenderTarget(w, h, {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  depthBuffer: false,
  ...options,
});
const printTarget = makeScreenTarget(1420, 1000);
// Mipmaps give the average color under a diode or a beam
const pictureTarget = makeScreenTarget(1420, 1000, {
  minFilter: THREE.LinearMipmapLinearFilter,
  generateMipmaps: true,
});
const blurTargets = [0, 1].map(() => makeScreenTarget(Math.round(BLUR_ROWS * SPREAD_ASPECT), BLUR_ROWS));

const SCREEN_GLSL = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uPicture;
  const float ASPECT = ${SPREAD_ASPECT.toFixed(4)};
  vec3 toLight(vec3 c) { return pow(max(c, 0.0), vec3(2.2)); }
  vec3 toSrgb(vec3 c) { return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)); }
`;

const GLITCH_FRAG = /* glsl */ `
  ${SCREEN_GLSL}
  uniform float uFrame;      // frame within the loop, at most 12 a second
  uniform float uLoopPhase;
  uniform vec2 uSeed;
  uniform float uRows;
  uniform float uTear;
  uniform float uDatamosh;
  uniform float uBroken;
  uniform float uSignal;
  uniform float uRgbSplit;
  ${HASH_GLSL}

  float rnd(float a, float b) { return hash12(vec2(a, b) + uSeed); }

  float smoothNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 t = smoothstep(0.0, 1.0, fract(p));
    return mix(
      mix(rnd(i.x, i.y), rnd(i.x + 1.0, i.y), t.x),
      mix(rnd(i.x, i.y + 1.0), rnd(i.x + 1.0, i.y + 1.0), t.x),
      t.y
    );
  }

  void main() {
    vec2 uv = vUv;
    float hold = floor(uFrame / 2.0);
    float slowHold = floor(uFrame / 4.0);
    float split = uRgbSplit * 0.012;

    // Datamosh: groups of blocks show a displaced, dragged-out part of the picture
    float moshed = 0.0;
    float blockTint = 0.0;
    if (uDatamosh > 0.0) {
      vec2 grid = vec2(42.0, 30.0);
      vec2 block = floor(uv * grid);
      vec2 group = floor(block / vec2(5.0, 3.0));
      float id = group.x + group.y * 16.0;
      float groupOn = step(1.0 - 0.6 * uDatamosh, rnd(id, slowHold + 200.0));
      moshed = groupOn * step(0.15, rnd(block.x + block.y * 64.0, slowHold + 300.0));
      vec2 drift = vec2(rnd(id, 401.0), rnd(id, 402.0)) - 0.5;
      drift = floor(drift * vec2(16.0, 10.0) * (0.4 + 0.2 * mod(uFrame, 4.0)) + 0.5);
      vec2 inside = fract(uv * grid);
      inside.y *= rnd(id, 403.0) < 0.6 ? 0.1 : 1.0;
      uv = mix(uv, (block + drift + inside) / grid, moshed);
      blockTint = (rnd(block.x + block.y * 64.0, slowHold + 500.0) - 0.5) * moshed;
    }

    // Tear: wide and thin bands lose sync and slide sideways
    if (uTear > 0.0) {
      float wide = floor(vUv.y * 7.0 + rnd(hold, 11.0));
      float thin = floor(vUv.y * 41.0 + rnd(hold, 12.0));
      float wideOn = step(1.0 - 0.45 * uTear, rnd(wide, hold + 600.0));
      float thinOn = step(1.0 - 0.30 * uTear, rnd(thin, hold + 700.0));
      uv.x += wideOn * (rnd(wide, hold + 800.0) - 0.5) * 0.40 * uTear;
      uv.x += thinOn * (rnd(thin, hold + 900.0) - 0.5) * 0.16 * uTear;
      split += max(wideOn, thinOn) * 0.004 * uTear;
    }

    // Signal: a band rolls down three times per loop, every line jitters
    float rolling = 0.0;
    if (uSignal > 0.0) {
      float y = fract(vUv.y + uLoopPhase * 3.0);
      rolling = smoothstep(0.0, 0.02, y) * (1.0 - smoothstep(0.14, 0.18, y));
      uv.x += (rnd(floor(vUv.y * 250.0), uFrame + 1000.0) - 0.5) * (0.006 + 0.05 * rolling) * uSignal;
    }

    uv = vec2(fract(uv.x), clamp(uv.y, 0.0, 1.0));
    vec3 col = texture2D(uPicture, uv).rgb;
    if (split > 0.0) {
      col.r = texture2D(uPicture, uv + vec2(split, 0.0)).r;
      col.b = texture2D(uPicture, uv - vec2(split, 0.0)).b;
    }

    if (moshed > 0.5) {
      col = floor(col * 5.0 + 0.5) / 5.0;
      col += vec3(blockTint, -blockTint * 0.6, blockTint * 0.4) * 0.45 * uDatamosh;
    }

    if (uSignal > 0.0) {
      vec2 speck = floor(vUv * vec2(355.0, 500.0));
      float snow = hash12(speck + uSeed + vec2(uFrame * 17.0, uFrame * 31.0));
      col += (snow - 0.5) * (0.35 + 0.65 * rolling) * uSignal;
      vec2 dash = floor(vUv * vec2(18.0, 250.0));
      float dropout = step(1.0 - 0.012 * uSignal, rnd(dash.x + dash.y * 32.0, uFrame + 1100.0));
      col = mix(col, vec3(1.0), dropout * 0.85);
    }

    // Broken: the panel itself is damaged, so this ignores the shifts above
    if (uBroken > 0.0) {
      vec2 p = vUv * vec2(ASPECT, 1.0);
      float d = 10.0;
      for (int i = 0; i < 3; i++) {
        float n = float(i);
        vec2 center = vec2(rnd(n, 21.0) * ASPECT, rnd(n, 22.0));
        d = min(d, length(p - center) - (0.05 + 0.22 * rnd(n, 23.0)) * uBroken);
      }
      d += ((smoothNoise(p * 7.0 + 40.0) - 0.5) * 0.16 + (smoothNoise(p * 31.0 + 80.0) - 0.5) * 0.03) * uBroken;
      float dead = 1.0 - smoothstep(-0.002, 0.002, d);
      float bleed = exp(-max(d, 0.0) * 30.0) * (1.0 - dead);
      vec3 bleedCol = mix(vec3(0.45, 0.05, 0.85), vec3(0.05, 0.75, 0.95), smoothNoise(p * 5.0 + 120.0));

      // Stuck columns, one screen column wide, run in from the top or the bottom edge
      float column = floor(vUv.x * floor(uRows * ASPECT));
      float reach = rnd(column, 33.0) * 1.5;
      float fromEdge = rnd(column, 34.0) < 0.5 ? vUv.y : 1.0 - vUv.y;
      float stuck = step(1.0 - 0.09 * uBroken, rnd(column, 31.0)) * step(fromEdge, reach)
                  * step(0.12, rnd(column, hold + 1200.0));
      float pick = rnd(column, 35.0) * 5.0;
      vec3 stuckCol = pick < 1.0 ? vec3(1.0, 0.1, 0.2) : pick < 2.0 ? vec3(0.1, 1.0, 0.35)
                    : pick < 3.0 ? vec3(0.15, 0.3, 1.0) : pick < 4.0 ? vec3(1.0) : vec3(0.0);

      col = mix(col, bleedCol, bleed * 0.8);
      col = mix(col, stuckCol, stuck);
      col = mix(col, vec3(0.02, 0.015, 0.03), dead);
    }

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

const BLUR_FRAG = /* glsl */ `
  ${SCREEN_GLSL}
  uniform vec2 uStep;
  uniform float uLod;
  void main() {
    vec3 sum = vec3(0.0);
    float total = 0.0;
    for (int i = -12; i <= 12; i++) {
      float x = float(i);
      float w = exp(-x * x / 40.0);
      sum += toLight(texture2DLodEXT(uPicture, vUv + uStep * x, uLod).rgb) * w;
      total += w;
    }
    gl_FragColor = vec4(toSrgb(sum / total), 1.0);
  }
`;

const SCREEN_FRAG = /* glsl */ `
  ${SCREEN_GLSL}
  uniform sampler2D uBlur;
  uniform int uScreen;       // 0=print, 1=crt, 2=lcd, 3=led
  uniform float uRows;
  uniform float uGlow;
  uniform vec2 uResolution;

  // Average light in a box of the given size, from nine mipmapped samples
  vec3 averageLight(vec2 uv, vec2 size) {
    float lod = log2(max(1.0, size.y * uResolution.y / 3.0));
    vec3 sum = vec3(0.0);
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        sum += toLight(texture2DLodEXT(uPicture, uv + vec2(float(x), float(y)) * size / 3.0, lod).rgb);
      }
    }
    return sum / 9.0;
  }

  // Both patterns below are averaged over the pixel's footprint (in periods), which keeps
  // fine ones from beating against the pixel grid
  float wave(float x, float footprint) {
    float a = 3.14159265 * footprint;
    return cos(6.2831853 * x) * sin(a) / a * (1.0 - smoothstep(0.25, 0.5, footprint));
  }
  float litBefore(float x, float width) { return floor(x) * width + min(fract(x), width); }
  float stripe(float x, float width, float footprint) {
    float h = 0.5 * footprint;
    return (litBefore(x + h, width) - litBefore(x - h, width)) / footprint;
  }

  void main() {
    vec2 cells = vec2(floor(uRows * ASPECT), uRows);
    vec2 footprint = cells / uResolution;
    vec3 blur = toLight(texture2D(uBlur, vUv).rgb);
    vec3 light;

    if (uScreen == 1) {
      // CRT: curved face, one beam line per row, vertical red, green and blue phosphor
      vec2 p = vUv * 2.0 - 1.0;
      vec2 bent = p * (1.0 + vec2(0.030, 0.045) * p.yx * p.yx);
      vec2 uv = bent * 0.5 + 0.5;
      // Distance outside the rounded face, in half board heights
      vec2 past = (abs(bent) - 1.0) * vec2(ASPECT, 1.0) + 0.07;
      float outside = length(max(past, 0.0)) + min(max(past.x, past.y), 0.0) - 0.07;
      float face = clamp(0.5 - outside * 0.5 * uResolution.y, 0.0, 1.0);
      light = averageLight(uv, vec2(0.7 / cells.x, 0.9 / cells.y));
      float level = dot(light, vec3(0.2126, 0.7152, 0.0722));
      // Bright lines grow wider and close the gap between them
      float beam = 1.0 + mix(0.85, 0.45, level) * wave(uv.y * cells.y + 0.5, footprint.y);
      vec3 phosphor = 1.0 + 0.45 * vec3(
        wave(uv.x * cells.x, footprint.x),
        wave(uv.x * cells.x - 1.0 / 3.0, footprint.x),
        wave(uv.x * cells.x - 2.0 / 3.0, footprint.x)
      );
      float corner = 1.0 - 0.35 * dot(p * p, p * p) * 0.5;
      light = (light * beam * phosphor + toLight(texture2D(uBlur, uv).rgb) * 0.04 + 0.002) * corner * face;
      blur *= face;
    } else if (uScreen == 2) {
      // LCD: square pixels, each three color stripes behind a black grid. Every stripe
      // shows the part of the picture it covers, which keeps type sharper
      vec2 at = vUv * cells;
      vec2 cell = floor(at);
      vec2 part = vec2(0.5, 1.0) / cells;
      vec3 pixel = vec3(
        averageLight((cell + vec2(1.0 / 6.0, 0.5)) / cells, part).r,
        averageLight((cell + 0.5) / cells, part).g,
        averageLight((cell + vec2(5.0 / 6.0, 0.5)) / cells, part).b
      );
      float row = stripe(at.y - 0.07, 0.86, footprint.y);
      vec3 stripes = vec3(
        stripe(at.x - 0.04, 0.26, footprint.x),
        stripe(at.x - 0.04 - 1.0 / 3.0, 0.26, footprint.x),
        stripe(at.x - 0.04 - 2.0 / 3.0, 0.26, footprint.x)
      );
      light = pixel * (0.45 + 1.80 * stripes) * mix(0.35, 1.0, row) + vec3(0.003, 0.003, 0.005);
    } else if (uScreen == 3) {
      // LED: one round diode per cell on a dark board
      vec2 at = vUv * cells;
      vec3 diode = averageLight((floor(at) + 0.5) / cells, 1.0 / cells);
      float d = length(fract(at) - 0.5);
      float soft = max(0.5 * footprint.y, 0.03);
      float lens = (1.0 - smoothstep(0.41 - soft, 0.41 + soft, d)) * (1.0 - 1.2 * d * d);
      light = vec3(0.004) + diode * (1.45 * lens + 0.05);
    } else {
      light = toLight(texture2D(uPicture, vUv).rgb);
    }

    light = min(light, 1.0);
    light += (1.0 - light) * blur * uGlow * 0.4;
    gl_FragColor = vec4(toSrgb(light), 1.0);
  }
`;

const makeScreenMaterial = (fragmentShader, uniforms) => new THREE.ShaderMaterial({
  vertexShader: POST_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false,
});

const glitchMat = makeScreenMaterial(GLITCH_FRAG, {
  uPicture: { value: printTarget.texture },
  uFrame: { value: 0 },
  uLoopPhase: { value: 0 },
  uSeed: { value: new THREE.Vector2() },
  uRows: { value: 0 },
  uTear: { value: 0 },
  uDatamosh: { value: 0 },
  uBroken: { value: 0 },
  uSignal: { value: 0 },
  uRgbSplit: { value: 0 },
});
const blurMats = [
  makeScreenMaterial(BLUR_FRAG, {
    uPicture: { value: pictureTarget.texture },
    uStep: { value: new THREE.Vector2(1 / blurTargets[0].width, 0) },
    uLod: { value: 0 },
  }),
  makeScreenMaterial(BLUR_FRAG, {
    uPicture: { value: blurTargets[0].texture },
    uStep: { value: new THREE.Vector2(0, 1 / BLUR_ROWS) },
    uLod: { value: 0 },
  }),
];
const screenMat = makeScreenMaterial(SCREEN_FRAG, {
  uPicture: { value: pictureTarget.texture },
  uBlur: { value: blurTargets[1].texture },
  uScreen: { value: 0 },
  uRows: { value: 0 },
  uGlow: { value: 0 },
  uResolution: { value: postMat.uniforms.uResolution.value }, // shared with the print pass
});

function hasScreenLook() {
  return state.screen !== 'print' || EFFECT_KEYS.some((key) => state[key] > 0);
}

// Expects the print pass uniforms to be set
function renderScreenLook(loopPhase, loopFrame) {
  if (GLITCH_KEYS.some((key) => state[key] > 0)) {
    drawPass(postMat, printTarget);
    const u = glitchMat.uniforms;
    u.uFrame.value = Math.floor(loopFrame / Math.max(1, Math.round(state.fps / 12)));
    u.uLoopPhase.value = loopPhase;
    u.uSeed.value.set(state.seed % 997, state.seed % 991);
    u.uRows.value = state.screenDensity;
    u.uTear.value = state.tear;
    u.uDatamosh.value = state.datamosh;
    u.uBroken.value = state.broken;
    u.uSignal.value = state.signal;
    u.uRgbSplit.value = state.rgbSplit;
    drawPass(glitchMat, pictureTarget);
  } else {
    drawPass(postMat, pictureTarget);
  }

  if (state.glow > 0 || state.screen === 'crt') {
    blurMats[0].uniforms.uLod.value = Math.max(0, Math.log2(pictureTarget.height / BLUR_ROWS));
    blurMats.forEach((mat, i) => drawPass(mat, blurTargets[i]));
  }

  screenMat.uniforms.uScreen.value = SPEC_FIELDS.screen.values.indexOf(state.screen);
  screenMat.uniforms.uRows.value = state.screenDensity;
  screenMat.uniforms.uGlow.value = state.glow;
  drawPass(screenMat, null);
}

// Pool capacities & fallback texture
const MAX_CELL_MESHES = 220;
const MAX_RULE_MESHES = 220;

const fallbackTex = (() => {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 4;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 4, 4);
  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  return t;
})();

function computeColBounds(fm, divLList, divRList) {
  const bounds = [];
  const halfIRW = fm.innerRW * 0.5;
  let prev = fm.pageL;
  for (let i = 0; i < divLList.length; i++) {
    const d = divLList[i];
    bounds.push([prev, d - halfIRW]);
    prev = d + halfIRW;
  }
  bounds.push([prev, fm.spineL]);
  prev = fm.spineR;
  for (let i = 0; i < divRList.length; i++) {
    const d = divRList[i];
    bounds.push([prev, d - halfIRW]);
    prev = d + halfIRW;
  }
  bounds.push([prev, fm.pageR]);
  return bounds;
}

function shouldShowCog(c, i, amount = state.cogAmount) {
  if (amount <= 0.001) return false;
  if (amount >= 0.999) return true;
  const h = (((c + 1) * 73856093) ^ ((i + 1) * 19349663)) >>> 0;
  return (h % 100) / 100 < amount;
}

// Pre-Allocated Reusable Mesh Pools (Zero Allocations During Render Loop)
// ---------------------------------------------------------------------------
const cellPool = [];
for (let i = 0; i < MAX_CELL_MESHES; i++) {
  const mat = new THREE.ShaderMaterial({
    vertexShader: CELL_VERT,
    fragmentShader: CELL_FRAG,
    uniforms: {
      uClipRect: { value: new THREE.Vector4(0, 0, 1, 1) },
      uCellRect: { value: new THREE.Vector4(0, 0, 1, 1) },
      uCellOrigin: { value: new THREE.Vector2(0, 0) },
      uAspect: { value: SPREAD_ASPECT },
      uMode: { value: 0 },
      uInvert: { value: 0 },
      uParam0: { value: 0 },
      uRotation: { value: 0 },
      uMap: { value: fallbackTex },
      uTexAspect: { value: 1.0 },
      uContrast: { value: state.contrast },
      uLpi: { value: state.lpi },
    },
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(unitPlane, mat);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mainScene.add(mesh);
  cellPool.push(mesh);
}

const rulePool = [];
for (let i = 0; i < MAX_RULE_MESHES; i++) {
  const mat = new THREE.ShaderMaterial({
    vertexShader: CELL_VERT,
    fragmentShader: RULE_FRAG,
    uniforms: {
      uClipRect: { value: new THREE.Vector4(0, 0, 1, 1) },
    },
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(unitPlane, mat);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mainScene.add(mesh);
  rulePool.push(mesh);
}

// ---------------------------------------------------------------------------
// Crisp Procedural Bauhaus Typophoto CanvasTexture Cache
// ---------------------------------------------------------------------------
const typoTextures = {
  heroVert: null,
  heroHoriz: null,
  numeral: null,
  blackoutCell: null,
  captions: [],
};

function makeCanvasTex(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return { tex, canvas, aspect: canvas.width / canvas.height };
}

function disposeTexEntry(entry) {
  if (entry && entry.tex) entry.tex.dispose();
}

const monoStamp = (px) => `600 ${px}px "IBM Plex Mono", monospace`;

function displayFont(px, heavy = true) {
  const f = DISPLAY_FONTS[state.displayFont] || DISPLAY_FONTS.barlow;
  return `${heavy ? f.black : f.bold} ${px}px ${f.stack}`;
}

// Sets ctx.font to the display face at `px`, shrunk so the widest of `lines` fits `maxW`.
function fitDisplayFont(ctx, lines, px, maxW, heavy = true) {
  ctx.font = displayFont(px, heavy);
  let widest = 0;
  for (const ln of lines) widest = Math.max(widest, ctx.measureText(ln).width);
  if (widest > maxW) {
    px = Math.max(8, Math.floor(px * (maxW / widest)));
    ctx.font = displayFont(px, heavy);
  }
  return px;
}

function loadDisplayFont() {
  if (!document.fonts) return Promise.resolve();
  return Promise.all([document.fonts.load(displayFont(100, true)), document.fonts.load(displayFont(100, false))]);
}

function cleanCopy(text) {
  return (text || '').trim().toUpperCase();
}

// 'LEFT | RIGHT' -> ['LEFT', 'RIGHT']; without the separator -> [whole, ''].
function splitCopy(text, sep) {
  const s = cleanCopy(text);
  const i = s.indexOf(sep);
  return i < 0 ? [s, ''] : [s.slice(0, i).trim(), s.slice(i + sep.length).trim()];
}

// Deterministic pixel-measured balanced line wrapper bounded by BOTH maxW and maxH.
// Guarantees zero overflow/clipping regardless of copy length, font face, or box aspect ratio.
function wrapWordsToWidth(ctx, words, maxW) {
  const lines = [];
  let cur = '';
  for (const rawW of words) {
    if (!rawW) continue;
    const candidate = cur ? `${cur} ${rawW}` : rawW;
    if (cur && ctx.measureText(candidate).width > maxW) {
      lines.push(cur);
      cur = rawW;
    } else {
      cur = candidate;
    }
  }
  if (cur) lines.push(cur);
  // Balance a trailing short orphan line deterministically when 2+ lines exist
  if (lines.length >= 2) {
    const last = lines[lines.length - 1];
    const prevWords = lines[lines.length - 2].split(' ');
    if (prevWords.length >= 3) {
      const moved = prevWords[prevWords.length - 1];
      const nextLast = `${moved} ${last}`;
      const nextPrev = prevWords.slice(0, -1).join(' ');
      if (ctx.measureText(nextLast).width <= maxW &&
          Math.abs(ctx.measureText(nextPrev).width - ctx.measureText(nextLast).width) <
          Math.abs(ctx.measureText(lines[lines.length - 2]).width - ctx.measureText(last).width)) {
        lines[lines.length - 2] = nextPrev;
        lines[lines.length - 1] = nextLast;
      }
    }
  }
  return lines;
}

function wrapLinesDeterministic(ctx, text, maxW, maxH, startPx, minPx, lineHeight) {
  const segments = cleanCopy(text)
    .split(/[\n·—/]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return { px: minPx, lines: [] };

  let best = null;
  for (let px = Math.floor(startPx); px >= minPx; px -= 2) {
    ctx.font = displayFont(px, false);
    const wrapped = [];
    let widestWord = 0;
    for (const seg of segments) {
      const words = seg.split(/\s+/).filter(Boolean);
      for (const w of words) {
        widestWord = Math.max(widestWord, ctx.measureText(w).width);
      }
      wrapped.push(...wrapWordsToWidth(ctx, words, maxW));
    }
    const totalH = wrapped.length * px * lineHeight;
    if (widestWord <= maxW && totalH <= maxH) {
      return { px, lines: wrapped };
    }
    best = { px, lines: wrapped };
  }
  return best || { px: minPx, lines: segments };
}

function buildHeroWordVerticalTex() {
  const word = cleanCopy(state.heroWord);
  const [stampL, stampR] = splitCopy(state.headerStamp, '|');
  const subLines = splitCopy(state.heroSub, '/').filter(Boolean);
  const c = document.createElement('canvas');
  c.width = 768;
  c.height = 1024;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.fillStyle = '#000000';
  // Top thick Bauhaus registration bar + tiny catalog code
  ctx.fillRect(42, 38, c.width - 84, 24);
  ctx.font = monoStamp(28);
  ctx.textBaseline = 'top';
  const stampMaxW = (c.width - 84) / 2 - 12;
  ctx.textAlign = 'left';
  if (stampL) ctx.fillText(stampL, 42, 78, stampMaxW);
  ctx.textAlign = 'right';
  if (stampR) ctx.fillText(stampR, c.width - 42, 78, stampMaxW);

  // Monumental giant word filling frame
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (word) {
    fitDisplayFont(ctx, [word], 310, c.width - 72);
    ctx.fillText(word, c.width / 2, c.height * 0.43);
  }

  // Secondary kinetic echo bar + sub-rule underneath (classic Moholy-Nagy rhythm)
  ctx.fillRect(42, c.height * 0.63, c.width - 84, 18);
  if (subLines.length > 0) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    // Keep clear of the directional triangle on the right and bottom heavy bar
    const subTop = Math.round(c.height * 0.67);
    const subMaxH = c.height - 92 - subTop;
    const fitted = wrapLinesDeterministic(ctx, state.heroSub, c.width - 42 - 152, subMaxH, 74, 24, 1.06);
    ctx.font = displayFont(fitted.px, false);
    fitted.lines.forEach((ln, idx) => ctx.fillText(ln, 42, subTop + idx * fitted.px * 1.06, c.width - 42 - 152));
  }

  // Small solid directional triangle + bottom heavy bar
  ctx.beginPath();
  ctx.moveTo(c.width - 132, c.height * 0.71);
  ctx.lineTo(c.width - 42, c.height * 0.76);
  ctx.lineTo(c.width - 132, c.height * 0.81);
  ctx.closePath();
  ctx.fill();

  ctx.fillRect(42, c.height - 70, c.width - 84, 30);
  ctx.restore();
  return makeCanvasTex(c);
}

function buildHeroWordHorizTex() {
  const word = cleanCopy(state.heroWord);
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.fillStyle = '#000000';
  ctx.fillRect(36, 30, c.width - 72, 16);
  ctx.fillRect(36, c.height - 46, c.width - 72, 16);

  if (word) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fitDisplayFont(ctx, [word], 350, c.width - 88);
    ctx.fillText(word, c.width / 2, c.height * 0.53);
  }
  return makeCanvasTex(c);
}

function buildNumeralTex() {
  const num = cleanCopy(state.numeral);
  const tag = cleanCopy(state.numeralTag);
  const c = document.createElement('canvas');
  c.width = 768;
  c.height = 768;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.fillStyle = '#000000';
  // Corner optical framing marks
  ctx.fillRect(38, 38, 96, 14);
  ctx.fillRect(38, 38, 14, 96);
  ctx.fillRect(c.width - 134, c.height - 52, 96, 14);
  ctx.fillRect(c.width - 52, c.height - 134, 14, 96);

  // Small index caption top right (clear of the top-left corner mark)
  if (tag) {
    ctx.font = monoStamp(28);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(tag, c.width - 44, 42, c.width - 44 - 150);
  }

  // Oversized monumental numeral
  if (num) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const startPx = num.length === 1 ? 610 : num.length === 2 ? 480 : 340;
    fitDisplayFont(ctx, [num], startPx, c.width - 120);
    ctx.fillText(num, c.width * 0.49, c.height * 0.54);
  }

  // Bold architectural underline bar
  ctx.fillRect(46, c.height - 96, 220, 22);
  return makeCanvasTex(c);
}

function buildBlackoutCellTex() {
  const cue = cleanCopy(state.blackoutCue);
  const c = document.createElement('canvas');
  c.width = 960;
  c.height = 600;
  const ctx = c.getContext('2d');
  // Rendered paper-on-ink directly (white text on pure black field)
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(44, 44, c.width - 88, 12);
  ctx.fillRect(44, c.height - 56, c.width - 88, 12);

  if (cue) {
    const fitted = wrapLinesDeterministic(ctx, cue, c.width - 108, c.height - 158, 136, 28, 1.02);
    ctx.font = displayFont(fitted.px, false);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lh = fitted.px * 1.02;
    const startY = c.height * 0.5 - ((fitted.lines.length - 1) * lh) * 0.5 + 4;
    fitted.lines.forEach((line, idx) => ctx.fillText(line, c.width / 2, startY + idx * lh, c.width - 104));
  }

  return makeCanvasTex(c);
}

function buildCaptionTex(text, index) {
  const clean = cleanCopy(text);
  const footer = cleanCopy(state.captionFooter);
  const c = document.createElement('canvas');
  c.width = 900;
  c.height = 540;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.fillStyle = '#000000';
  // Asymmetric heavy Bauhaus top-left slug bar + frame code
  ctx.fillRect(42, 40, 260, 28);
  ctx.font = monoStamp(28);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(`FIG. 0${(index % 9) + 1}`, c.width - 42, 40);

  // Horizontal hairline rule
  ctx.fillRect(42, 92, c.width - 84, 7);

  // Deterministic pixel-measured balanced wrapping respecting both maxW and box height
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  if (clean) {
    const maxW = c.width - 84;
    const maxH = c.height - 116 - 118;
    const fitted = wrapLinesDeterministic(ctx, clean, maxW, maxH, 114, 24, 1.04);
    ctx.font = displayFont(fitted.px, false);
    const totalH = fitted.lines.length * fitted.px * 1.04;
    let y = 118 + Math.max(0, (maxH - totalH) * 0.25);
    fitted.lines.forEach((ln) => {
      ctx.fillText(ln, 42, y, maxW);
      y += fitted.px * 1.04;
    });
  }

  // Bottom micro-spec line + directional solid arrows
  ctx.fillRect(42, c.height - 96, c.width - 84, 7);
  if (footer) {
    ctx.font = monoStamp(26);
    ctx.fillText(footer, 42, c.height - 74, c.width - 84 - 110);
  }

  // Two crisp directional triangles on bottom right
  for (let i = 0; i < 2; i++) {
    const bx = c.width - 102 + i * 36;
    const by = c.height - 62;
    ctx.beginPath();
    ctx.moveTo(bx, by - 14);
    ctx.lineTo(bx + 22, by);
    ctx.lineTo(bx, by + 14);
    ctx.closePath();
    ctx.fill();
  }

  return makeCanvasTex(c);
}

function rebuildTypoTextures() {
  disposeTexEntry(typoTextures.heroVert);
  disposeTexEntry(typoTextures.heroHoriz);
  disposeTexEntry(typoTextures.numeral);
  disposeTexEntry(typoTextures.blackoutCell);
  typoTextures.captions.forEach(disposeTexEntry);

  typoTextures.heroVert = buildHeroWordVerticalTex();
  typoTextures.heroHoriz = buildHeroWordHorizTex();
  typoTextures.numeral = buildNumeralTex();
  typoTextures.blackoutCell = buildBlackoutCellTex();

  // No captions -> caption compartments keep their frame but print nothing
  const capList = state.captions.length > 0 ? state.captions : [''];
  typoTextures.captions = capList.map((txt, idx) => buildCaptionTex(txt, idx));
}

// ---------------------------------------------------------------------------
// Click-to-Edit Hit Rects (spread [0..1] coords, refilled every rendered frame)
// ---------------------------------------------------------------------------
const TEXT_KINDS = new Set(['heroVert', 'heroHoriz', 'numeral', 'blackout', 'caption']);
const TEXT_KIND_FIELD = {
  heroVert: 'inpHero',
  heroHoriz: 'inpHero',
  numeral: 'inpNumeral',
  blackout: 'inpCue',
  caption: 'inpCaptions',
};
const MAX_TEXT_HITS = 48;
const textHits = Array.from({ length: MAX_TEXT_HITS }, () => ({ x0: 0, y0: 0, x1: 0, y1: 0, kind: '', capIdx: 0 }));
let textHitCount = 0;

function pushTextHit(x0, y0, x1, y1, kind, capIdx = 0) {
  if (textHitCount >= MAX_TEXT_HITS || x1 <= x0 || y1 <= y0) return;
  const h = textHits[textHitCount++];
  h.x0 = x0;
  h.y0 = y0;
  h.x1 = x1;
  h.y1 = y1;
  h.kind = kind;
  h.capIdx = capIdx;
}

// Topmost text block under the pointer (the one pushed last), or null
function hitTestText(clientX, clientY) {
  const r = dom.canvas.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  const u = (clientX - r.left) / r.width;
  const v = (clientY - r.top) / r.height;
  for (let i = textHitCount - 1; i >= 0; i--) {
    const h = textHits[i];
    if (u >= h.x0 && u <= h.x1 && v >= h.y0 && v <= h.y1) return h;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Pre-Allocated Procedural Abstract Plate Deck (Zero Per-Frame Allocations)
// ---------------------------------------------------------------------------
function createProceduralTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  return tex;
}

const proceduralDeck = Array.from({ length: PROCEDURAL_SLOT_COUNT }, () => {
  const canvas = document.createElement('canvas');
  canvas.width = LIVE_PLATE_SIZE;
  canvas.height = LIVE_PLATE_SIZE;
  const ctx = canvas.getContext('2d', { alpha: false });
  const tex = createProceduralTexture(canvas);
  return {
    canvas,
    ctx,
    tex,
    aspect: 1.0,
    url: '',
    title: '',
    note: '',
  };
});

let lastProceduralStepIdx = -1;
let proceduralDirty = true;
let proceduralThumbsDirty = true;

function isProceduralMode() {
  return state.plateMode !== 'photos';
}

function ensureProceduralSlotSize(slot, targetSize) {
  if (slot.canvas.width === targetSize && slot.canvas.height === targetSize) return;
  slot.canvas.width = targetSize;
  slot.canvas.height = targetSize;
  // Recreate CanvasTexture only on static<->live resolution switch (WebGL2 immutable storage safe)
  if (slot.tex) slot.tex.dispose();
  slot.tex = createProceduralTexture(slot.canvas);
}

function renderProceduralPlates(phase, refreshThumbs = false) {
  const targetSize = state.livePlates ? LIVE_PLATE_SIZE : STATIC_PLATE_SIZE;
  for (let i = 0; i < proceduralDeck.length; i++) {
    const slot = proceduralDeck[i];
    ensureProceduralSlotSize(slot, targetSize);
    drawPlate(slot.ctx, targetSize, targetSize, {
      mode: state.plateMode,
      slotIndex: i,
      seed: state.plateSeed,
      complexity: state.complexity,
      chaos: state.chaos,
      phase,
    });
    slot.tex.needsUpdate = true;

    if (refreshThumbs) {
      const meta = getPlateMeta(state.plateMode, i, state.plateSeed);
      slot.title = meta.title;
      slot.note = meta.note;
      slot.url = slot.canvas.toDataURL('image/jpeg', 0.7);
    }
  }
}

function markProceduralDirty(refreshThumbs = false) {
  proceduralDirty = true;
  if (refreshThumbs) proceduralThumbsDirty = true;
  lastProceduralStepIdx = -1;
}

function syncPlateModeUI() {
  const modeInfo = GENERATOR_MODE_MAP[state.plateMode];
  dom.plateModeGrid.querySelectorAll('.mode-pill').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.mode === state.plateMode);
  });

  if (modeInfo) {
    dom.plateModeDesc.textContent = modeInfo.shortDesc;
    dom.hudPlate.textContent = modeInfo.label.toUpperCase();
  } else {
    dom.plateModeDesc.textContent = 'Custom user plates mapped to strict 2-color halftone';
    dom.hudPlate.textContent = 'CUSTOM PLATES';
  }

  dom.valPlateSeed.textContent = `PLATE SEED ${state.plateSeed}`;
  dom.btnLivePlates.classList.toggle('is-on', state.livePlates);
  dom.btnLivePlates.setAttribute('aria-pressed', state.livePlates ? 'true' : 'false');
  dom.valLivePlates.textContent = state.livePlates ? 'ON' : 'OFF';
}

function setPlateMode(mode) {
  state.plateMode = mode;
  state.featuredPhotoOffset = 0;
  if (mode !== 'photos') {
    state.lastProceduralMode = mode;
    markProceduralDirty(true);
  } else if (photoDeck.length === 0) {
    state.plateMode = state.lastProceduralMode || 'mix';
    markProceduralDirty(true);
  }
  syncPlateModeUI();
  if (mode === 'photos') {
    updatePhotoDeckUI();
  }
}

function regeneratePlates() {
  state.plateSeed = Math.floor(Math.random() * 8999) + 100;
  if (!isProceduralMode()) {
    state.plateMode = state.lastProceduralMode || 'mix';
  }
  state.featuredPhotoOffset = 0;
  markProceduralDirty(true);
  syncPlateModeUI();
}

function setLivePlates(enabled) {
  if (state.livePlates === enabled) return;
  if (!enabled) {
    const beatDur = getBeatDuration();
    const loopDur = beatDur * BEAT_COUNT;
    const steppedT = Math.floor(state.elapsed * state.fps) / state.fps;
    state.frozenPlatePhase = modPos(steppedT, loopDur) / loopDur;
  }
  state.livePlates = enabled;
  markProceduralDirty(true);
  syncPlateModeUI();
}

// ---------------------------------------------------------------------------
// Custom User Plate Loader (Drag & Drop / Multi-File; Procedural by Default)
// ---------------------------------------------------------------------------
let photoDeck = []; // Array of { tex, aspect, url, title, note, objectUrl? }

function loadPhotoFromUrl(url, title, note, objectUrl = null) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const tex = new THREE.Texture(img);
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
      resolve({
        tex,
        aspect: img.naturalWidth / Math.max(1, img.naturalHeight),
        url,
        title,
        note,
        objectUrl,
      });
    };
    img.onerror = () => {
      resolve({
        tex: fallbackTex,
        aspect: 1.33,
        url,
        title,
        note: 'Load fallback',
        objectUrl,
      });
    };
    img.src = url;
  });
}

function disposeCustomDeck() {
  for (const item of photoDeck) {
    if (item.tex && item.tex !== fallbackTex) item.tex.dispose();
    if (item.objectUrl) URL.revokeObjectURL(item.objectUrl);
  }
  photoDeck = [];
}

async function loadUserFiles(fileList) {
  const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
  if (files.length === 0) return;

  disposeCustomDeck();
  state.plateMode = 'photos';
  state.featuredPhotoOffset = 0;

  const loaded = await Promise.all(
    files.map((file, idx) => {
      const objUrl = URL.createObjectURL(file);
      const cleanName = file.name.replace(/\.[^.]+$/, '');
      return loadPhotoFromUrl(objUrl, cleanName, `Custom plate #${idx + 1}`, objUrl);
    })
  );
  photoDeck = loaded;
  syncPlateModeUI();
  updatePhotoDeckUI();
}

function getActiveDeck() {
  return isProceduralMode() ? proceduralDeck : photoDeck;
}

function getPhotoAt(slotIndex) {
  const deck = getActiveDeck();
  if (deck.length === 0) {
    return { tex: fallbackTex, aspect: 1.33 };
  }
  const idx = modPos(slotIndex + state.featuredPhotoOffset, deck.length);
  return deck[idx];
}

function updatePhotoDeckUI() {
  const deck = getActiveDeck();
  const count = deck.length;
  if (isProceduralMode()) {
    const modeInfo = GENERATOR_MODE_MAP[state.plateMode];
    const modeTag = modeInfo ? modeInfo.label.toUpperCase() : 'ABSTRACT';
    dom.photoCount.textContent = `${count} ${modeTag}`;
    dom.drawerPhotoCount.textContent = `${count} PROCEDURAL`;
  } else {
    dom.photoCount.textContent = `${count} CUSTOM ${count === 1 ? 'PLATE' : 'PLATES'}`;
    dom.drawerPhotoCount.textContent = `${count} LOADED`;
  }

  dom.photoDeckGrid.innerHTML = '';
  deck.forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.className = 'deck-item' + (idx === modPos(state.featuredPhotoOffset, Math.max(1, count)) ? ' is-featured' : '');
    btn.title = 'Click to spotlight this plate in the hero compartment';
    btn.innerHTML = `
      <img src="${item.url}" alt="${item.title}" loading="lazy" />
      <div class="deck-meta">
        <div class="deck-name">${item.title}</div>
        <div class="deck-note">${item.note}</div>
      </div>
    `;
    btn.addEventListener('click', () => {
      state.featuredPhotoOffset = idx;
      updatePhotoDeckUI();
    });
    dom.photoDeckGrid.appendChild(btn);
  });
}

// ---------------------------------------------------------------------------
// Loop Timing & Beat Evaluation
// ---------------------------------------------------------------------------
function getBeatDuration() {
  const moveDur = 0.54 / state.cascadeSpeed;
  return state.holdDuration + moveDur;
}

function getLoopDuration() {
  return getBeatDuration() * BEAT_COUNT;
}

function evaluateChoreography(rawTime, plan) {
  // Quantize to stepped mechanical FPS (12 fps default, zero smooth tween mush!)
  const steppedFrameIdx = Math.floor(rawTime * state.fps);
  const steppedT = steppedFrameIdx / state.fps;
  const beatDur = getBeatDuration();
  const loopDur = beatDur * BEAT_COUNT;
  const tInLoop = modPos(steppedT, loopDur);
  const loopPhase = tInLoop / loopDur;

  const beatIdx = Math.min(BEAT_COUNT - 1, Math.floor(tInLoop / beatDur));
  const localT = tInLoop - beatIdx * beatDur;
  const isHold = localT < state.holdDuration;
  const moveDur = Math.max(0.05, beatDur - state.holdDuration);
  const rawMoveProgress = isHold ? 0 : Math.min(1, (localT - state.holdDuration) / moveDur);
  const ease = cubicBezierY(rawMoveProgress, state.whip);

  const k0 = beatIdx;
  const k1 = beatIdx + 1;

  const divLs = plan.divLTracks.map((tr) => lerp(tr[k0], tr[k1], ease));
  const divRs = plan.divRTracks.map((tr) => lerp(tr[k0], tr[k1], ease));
  const shutter0 = lerp(plan.shutterTrack[k0][0], plan.shutterTrack[k1][0], ease);
  const shutter1 = lerp(plan.shutterTrack[k0][1], plan.shutterTrack[k1][1], ease);
  const cogAngle = lerp(plan.cogTrack[k0], plan.cogTrack[k1], ease);

  const colScroll = plan.columns.map((col, c) => {
    const f = lerp(plan.scrollFractions[k0][c], plan.scrollFractions[k1][c], ease);
    return f * col.totalH;
  });

  return {
    steppedFrameIdx,
    steppedT,
    loopPhase,
    beatIdx,
    isHold,
    divLs,
    divRs,
    shutter: [shutter0, shutter1],
    cogAngle,
    colScroll,
  };
}

// ---------------------------------------------------------------------------
// Scene Placement Helpers (Spread [0..1] Top-Down -> Ortho NDC [-1..1])
// ---------------------------------------------------------------------------
// Higher layers print on top. Depth testing is off, so the draw order has to say so.
function setMeshRect(mesh, x0, y0, w, h, layer) {
  const cx = x0 + w * 0.5;
  const cy = y0 + h * 0.5;
  mesh.position.set(cx * 2 - 1, 1 - cy * 2, 0);
  mesh.renderOrder = layer;
  mesh.scale.set(w * 2, h * 2, 1);
  mesh.visible = true;
}

function renderFrame(timeSec) {
  const ch = evaluateChoreography(timeSec, gridPlan);

  // Re-draw procedural plates ONLY when dirty or when the quantized stepped frame advances
  if (isProceduralMode()) {
    if (proceduralDirty) {
      const phase = state.livePlates ? ch.loopPhase : state.frozenPlatePhase;
      renderProceduralPlates(phase, proceduralThumbsDirty);
      lastProceduralStepIdx = ch.steppedFrameIdx;
      proceduralDirty = false;
      if (proceduralThumbsDirty) {
        proceduralThumbsDirty = false;
        updatePhotoDeckUI();
      }
    } else if (state.livePlates && ch.steppedFrameIdx !== lastProceduralStepIdx) {
      renderProceduralPlates(ch.loopPhase, false);
      lastProceduralStepIdx = ch.steppedFrameIdx;
    }
  }

  // Update lightweight HUD readouts
  const beatNum = String(ch.beatIdx + 1).padStart(2, '0');
  dom.hudBeat.textContent = `BEAT ${beatNum}/08 · ${ch.isHold ? 'HOLD' : BEAT_LABELS[ch.beatIdx]}`;
  dom.sbBeat.textContent = `${beatNum} / 08`;
  if (document.activeElement !== dom.rngScrub) {
    dom.rngScrub.value = ch.loopPhase.toFixed(3);
    dom.valScrub.textContent = `${Math.round(ch.loopPhase * 100)}%`;
  }

  // Reset pool visibility + click-to-edit hit rects
  textHitCount = 0;
  for (let i = 0; i < MAX_CELL_MESHES; i++) cellPool[i].visible = false;
  for (let i = 0; i < MAX_RULE_MESHES; i++) rulePool[i].visible = false;

  let cellIdx = 0;
  let ruleIdx = 0;

  const allocCell = () => (cellIdx < MAX_CELL_MESHES ? cellPool[cellIdx++] : null);
  const allocRule = () => (ruleIdx < MAX_RULE_MESHES ? rulePool[ruleIdx++] : null);

  const fm = getFrameMetrics(state.bezelWidth, state.dividerWidth);
  const { outerMX, outerMY, outerRW, outerRH, innerRW, innerRH, innerSpineW, pageL, pageR, pageT, pageB, pageH, spineL, spineR } = fm;
  const colBounds = computeColBounds(fm, ch.divLs, ch.divRs);

  // 1. Place all cascading column compartments + moving internal horizontal divider bars
  for (let c = 0; c < colBounds.length; c++) {
    const [colX0, colX1] = colBounds[c];
    const colW = colX1 - colX0;
    if (colW <= 0.005) continue;

    const col = gridPlan.columns[c];
    const scroll = ch.colScroll[c];
    const totalH = col.totalH;

    for (let i = 0; i < col.cells.length; i++) {
      const cell = col.cells[i];
      // Compute wrapped Y in [0, totalH), check both primary and wrap-around ghost so
      // compartments seamlessly enter from top and exit bottom with zero gap!
      const rawTop = modPos(cell.y0 + scroll, totalH);
      const candidates = [rawTop, rawTop - totalH];

      for (let copy = 0; copy < 2; copy++) {
        const cy0 = pageT + candidates[copy] * pageH;
        const chH = cell.h * pageH;
        const cy1 = cy0 + chH;

        if (cy1 < pageT - innerRH || cy0 > pageB + innerRH) continue;

        const innerH = Math.max(0.004, chH - innerRH);

        // Moving horizontal thick black divider rule attached to bottom of this compartment
        const hRule = allocRule();
        if (hRule) {
          hRule.material.uniforms.uClipRect.value.set(colX0, pageT, colX1, pageB);
          setMeshRect(hRule, colX0, cy1 - innerRH, colW, innerRH, 0.35);
        }

        if (cell.kind === 'photo') {
          const shT = ch.shutter[cell.shutterGroup];
          const photoA = getPhotoAt(cell.photoA);
          const photoB = getPhotoAt(cell.photoB);
          const splitX = lerp(colX0, colX1, shT);

          // Photo A (being closed or fully open when shT === 0)
          if (shT < 0.995) {
            const mA = allocCell();
            if (mA) {
              const u = mA.material.uniforms;
              u.uClipRect.value.set(Math.max(colX0, splitX), pageT, colX1, pageB);
              u.uCellRect.value.set(colX0, cy0, colW, innerH);
              u.uCellOrigin.value.set(colX0, cy0);
              u.uMode.value = 0;
              u.uInvert.value = 0;
              u.uMap.value = photoA.tex;
              u.uTexAspect.value = photoA.aspect;
              u.uContrast.value = state.contrast;
              u.uLpi.value = state.lpi;
              setMeshRect(mA, colX0, cy0, colW, innerH, 0.1);
            }
          }

          // Photo B (physically uncovered behind the sweeping black divider bar!)
          if (shT > 0.005) {
            const mB = allocCell();
            if (mB) {
              const u = mB.material.uniforms;
              u.uClipRect.value.set(colX0, pageT, Math.min(colX1, splitX), pageB);
              u.uCellRect.value.set(colX0, cy0, colW, innerH);
              u.uCellOrigin.value.set(colX0, cy0);
              u.uMode.value = 0;
              u.uInvert.value = 0;
              u.uMap.value = photoB.tex;
              u.uTexAspect.value = photoB.aspect;
              u.uContrast.value = state.contrast;
              u.uLpi.value = state.lpi;
              setMeshRect(mB, colX0, cy0, colW, innerH, 0.12);
            }
          }

          // Physical moving vertical black shutter bar sweeping between Photo A & Photo B
          if (shT > 0.005 && shT < 0.995) {
            const sRule = allocRule();
            if (sRule) {
              sRule.material.uniforms.uClipRect.value.set(colX0, Math.max(pageT, cy0), colX1, Math.min(pageB, cy1));
              setMeshRect(sRule, splitX - innerRW * 0.55, cy0, innerRW * 1.1, innerH, 0.38);
            }
          }
        } else {
          const m = allocCell();
          if (m) {
            const u = m.material.uniforms;
            u.uClipRect.value.set(colX0, pageT, colX1, pageB);
            u.uCellRect.value.set(colX0, cy0, colW, innerH);
            u.uCellOrigin.value.set(colX0, cy0);
            u.uInvert.value = cell.invert ? 1.0 : 0.0;
            u.uContrast.value = state.contrast;
            u.uLpi.value = state.lpi;

            const isText = TEXT_KINDS.has(cell.kind);
            if (isText && state.hideTextBlocks) {
              // Text blocks off: the compartment shows an abstract procedural plate instead
              const plate = proceduralDeck[(c * 5 + i) % PROCEDURAL_SLOT_COUNT];
              u.uMode.value = 0;
              u.uMap.value = plate.tex;
              u.uTexAspect.value = plate.aspect;
            } else if (cell.kind === 'heroVert') {
              u.uMode.value = 1;
              u.uParam0.value = 0;
              u.uMap.value = typoTextures.heroVert.tex;
              u.uTexAspect.value = typoTextures.heroVert.aspect;
            } else if (cell.kind === 'heroHoriz') {
              u.uMode.value = 1;
              u.uParam0.value = 0;
              u.uMap.value = typoTextures.heroHoriz.tex;
              u.uTexAspect.value = typoTextures.heroHoriz.aspect;
            } else if (cell.kind === 'numeral') {
              u.uMode.value = 1;
              u.uParam0.value = 0;
              u.uMap.value = typoTextures.numeral.tex;
              u.uTexAspect.value = typoTextures.numeral.aspect;
            } else if (cell.kind === 'blackout') {
              u.uMode.value = 1;
              u.uParam0.value = 1;
              u.uMap.value = typoTextures.blackoutCell.tex;
              u.uTexAspect.value = typoTextures.blackoutCell.aspect;
            } else if (cell.kind === 'caption') {
              const cap = typoTextures.captions[cell.capIdx % typoTextures.captions.length];
              u.uMode.value = 1;
              u.uParam0.value = 0;
              u.uMap.value = cap.tex;
              u.uTexAspect.value = cap.aspect;
            } else if (cell.kind === 'arrow') {
              u.uMode.value = 2;
              u.uParam0.value = cell.dir || 0;
            } else if (cell.kind === 'cog') {
              if (shouldShowCog(c, i)) {
                u.uMode.value = 3;
                u.uRotation.value = ch.cogAngle * (cell.spinDir || 1);
              } else {
                const plate = proceduralDeck[(c * 3 + i) % PROCEDURAL_SLOT_COUNT];
                u.uMode.value = 0;
                u.uMap.value = plate.tex;
                u.uTexAspect.value = plate.aspect;
              }
            } else if (cell.kind === 'stripe') {
              u.uMode.value = 4;
              u.uParam0.value = cell.variant || 0;
            }

            setMeshRect(m, colX0, cy0, colW, innerH, 0.14);
            if (isText && !state.hideTextBlocks) {
              pushTextHit(colX0, Math.max(pageT, cy0), colX1, Math.min(pageB, cy0 + innerH), cell.kind, cell.capIdx || 0);
            }
          }
        }
      }
    }
  }

  // 2. Heavy Structural Vertical Tracks + Architectural Perimeter Frame Beams
  const placeBeam = (x, y, w, h, layer) => {
    const r = allocRule();
    if (!r) return;
    r.material.uniforms.uClipRect.value.set(0, 0, 1, 1);
    setMeshRect(r, x, y, w, h, layer);
  };

  // Perimeter heavy architectural frame (driven by bezelWidth)
  placeBeam(outerMX, outerMY, 1.0 - outerMX * 2, outerRH, 0.55); // Top beam
  placeBeam(outerMX, 1.0 - outerMY - outerRH, 1.0 - outerMX * 2, outerRH, 0.55); // Bottom beam
  placeBeam(outerMX, outerMY, outerRW, 1.0 - outerMY * 2, 0.55); // Left outer beam
  placeBeam(1.0 - outerMX - outerRW, outerMY, outerRW, 1.0 - outerMY * 2, 0.55); // Right outer beam

  // Center double-page spread structural spine beam
  placeBeam(spineL, pageT, innerSpineW, pageH, 0.56);

  // Sliding intra-page vertical divider beams
  for (const d of [...ch.divLs, ...ch.divRs]) {
    placeBeam(d - innerRW * 0.5, pageT, innerRW, pageH, 0.54);
  }

  // Pass 1 -> Render crisp grayscale ink-coverage spread into offscreen target
  renderer.setRenderTarget(renderTarget);
  renderer.clear();
  renderer.render(mainScene, orthoCam);

  // Pass 2 -> Strict Two-Color Lith-Film Duotone + Paper Grain Compositor to screen
  setSrgbFromHex(postMat.uniforms.uInkColor.value, state.inkHex);
  setSrgbFromHex(postMat.uniforms.uPaperColor.value, state.paperHex);
  postMat.uniforms.uGrain.value = state.grain;
  postMat.uniforms.uSeedTime.value = ch.steppedT;
  if (!hasScreenLook()) {
    drawPass(postMat, null);
    return;
  }
  // Pass 3 -> Screen look. Its grain restarts with the loop; plain print keeps counting up
  const loopFrame = Math.round(ch.loopPhase * getLoopDuration() * state.fps);
  postMat.uniforms.uSeedTime.value = loopFrame / state.fps;
  renderScreenLook(ch.loopPhase, loopFrame);
}

// ---------------------------------------------------------------------------
// Responsive Crisp Sizing (Exact 1.42:1 Bauhaus Double-Page Spread Ratio)
// ---------------------------------------------------------------------------
function resizeCanvas() {
  const rect = dom.canvasWrap.getBoundingClientRect();
  const availW = Math.max(320, rect.width);
  const availH = Math.max(240, rect.height);

  let cssW = availW;
  let cssH = cssW / SPREAD_ASPECT;
  if (cssH > availH) {
    cssH = availH;
    cssW = cssH * SPREAD_ASPECT;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pxW = Math.round(cssW * dpr);
  const pxH = Math.round(cssH * dpr);

  dom.canvas.style.width = `${Math.floor(cssW)}px`;
  dom.canvas.style.height = `${Math.floor(cssH)}px`;

  setRenderSize(pxW, pxH);
}

function setRenderSize(pxW, pxH) {
  renderer.setSize(pxW, pxH, false);
  renderTarget.setSize(pxW, pxH);
  printTarget.setSize(pxW, pxH);
  pictureTarget.setSize(pxW, pxH);
  postMat.uniforms.uResolution.value.set(pxW, pxH);
}

// ---------------------------------------------------------------------------
// PNG Export & Seamless Loop WebM Recording
// ---------------------------------------------------------------------------
function exportPng() {
  // Ensure fresh buffer frame before capture
  renderFrame(state.elapsed);
  const link = document.createElement('a');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  link.download = `dynamik-typophoto-${state.seed}-${stamp}.png`;
  link.href = dom.canvas.toDataURL('image/png');
  link.click();
}

let mediaRecorder = null;
let recChunks = [];
let recTargetDur = 0;

function pickWebmMime() {
  const types = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const t of types) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) {
      return t;
    }
  }
  return '';
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
  state.recording = false;
  dom.recBadge.hidden = true;
  dom.btnRecordWebm.classList.remove('is-recording');
  dom.btnRecordWebm.textContent = 'REC LOOP WEBM';
}

function toggleRecordLoop() {
  if (state.recording) {
    stopRecording();
    return;
  }
  if (typeof MediaRecorder === 'undefined' || !dom.canvas.captureStream) {
    alert('WebM MediaRecorder is not supported in this browser.');
    return;
  }

  // Snap cleanly to start of loop (Beat 0) and ensure playback is running
  state.elapsed = 0;
  lastProceduralStepIdx = -1;
  setPlaying(true);

  const loopDur = getLoopDuration();
  recTargetDur = loopDur;
  recChunks = [];

  const captureFps = Math.max(24, state.fps);
  const stream = dom.canvas.captureStream(captureFps);
  const mime = pickWebmMime();
  mediaRecorder = new MediaRecorder(
    stream,
    mime ? { mimeType: mime, videoBitsPerSecond: 10_000_000 } : { videoBitsPerSecond: 10_000_000 }
  );

  mediaRecorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) recChunks.push(ev.data);
  };
  mediaRecorder.onstop = () => {
    const blob = new Blob(recChunks, { type: mime || 'video/webm' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dynamik-typophoto-loop-seed${state.seed}.webm`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  mediaRecorder.start(120);
  state.recording = true;
  dom.recBadge.hidden = false;
  dom.btnRecordWebm.classList.add('is-recording');
  dom.btnRecordWebm.textContent = 'STOP REC';
}

// ---------------------------------------------------------------------------
// UI Binding & Keyboard Shortcuts
// ---------------------------------------------------------------------------
function setColors(ink, paper) {
  state.inkHex = ink.toUpperCase();
  state.paperHex = paper.toUpperCase();
  syncColorUI();
}

function syncColorUI() {
  dom.inpInk.value = state.inkHex;
  dom.inpPaper.value = state.paperHex;
  dom.valInk.textContent = state.inkHex;
  dom.valPaper.textContent = state.paperHex;
  dom.colorPresets.querySelectorAll('.preset-chip').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.ink === state.inkHex && btn.dataset.paper === state.paperHex);
  });
}

let gridPlan = null;

function rebuildGridPlan() {
  gridPlan = buildGridPlan(state.seed, state.gridCols, state.gridRows, state.bezelWidth, state.dividerWidth);
}

function jumpToBeat(beatIndex) {
  const idx = modPos(beatIndex, BEAT_COUNT);
  state.elapsed = idx * getBeatDuration() + 0.01;
}

function shuffleGrid() {
  state.seed = (Math.floor(Math.random() * 8999) + 1000);
  dom.valSeed.textContent = `SEED ${state.seed}`;
  rebuildGridPlan();
}

function toggleSidebar() {
  dom.app.classList.toggle('sidebar-collapsed');
  // Re-measure canvas smoothly after sidebar slide completes
  setTimeout(resizeCanvas, 170);
}

function setToggleUI(btn, badge, on) {
  btn.classList.toggle('is-on', on);
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  badge.textContent = on ? 'ON' : 'OFF';
}

function syncCopyPresetPills() {
  dom.copyPresets.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.copy === state.copyPreset);
  });
}

function syncTypoUI() {
  for (const [domKey, stateKey] of TEXT_FIELD_BINDINGS) dom[domKey].value = state[stateKey];
  dom.inpCaptions.value = state.captions.join('\n');
  dom.selDisplayFont.value = state.displayFont;
  setToggleUI(dom.btnTextBlocks, dom.valTextBlocks, !state.hideTextBlocks);
  syncCopyPresetPills();
}

function applyCopyPreset(id) {
  if (id === 'notext') {
    // Copy is kept; only the text compartments switch off
    state.hideTextBlocks = true;
  } else {
    const preset = COPY_PRESETS[id];
    if (!preset) return;
    Object.assign(state, preset, { captions: [...preset.captions] });
    state.hideTextBlocks = false;
    rebuildTypoTextures();
  }
  state.copyPreset = id;
  syncTypoUI();
}

function matchingCopyPreset() {
  if (state.hideTextBlocks) return 'notext';
  const same = (preset) => COPY_KEYS.every((key) => String(preset[key]) === String(state[key]));
  return Object.keys(COPY_PRESETS).find((id) => same(COPY_PRESETS[id])) ?? null;
}

// Copy pills describe copy, 'No Text' describes the TEXT BLOCKS toggle: editing copy leaves it lit
function onCopyEdited() {
  if (state.copyPreset !== null && state.copyPreset !== 'notext') {
    state.copyPreset = null;
    syncCopyPresetPills();
  }
}

// Selects the textarea line feeding caption slot `capIdx` (blank lines are skipped, as in state.captions)
function selectCaptionLine(el, capIdx) {
  if (state.captions.length === 0) return;
  const target = capIdx % state.captions.length;
  let start = 0;
  let n = 0;
  for (const line of el.value.split('\n')) {
    const end = start + line.length;
    if (line.trim()) {
      if (n === target) {
        el.setSelectionRange(start, end);
        return;
      }
      n++;
    }
    start = end + 1;
  }
}

function focusTextFieldFor(hit) {
  const el = dom[TEXT_KIND_FIELD[hit.kind]];
  if (dom.app.classList.contains('sidebar-collapsed')) toggleSidebar();
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.focus({ preventScroll: true });
  if (hit.kind === 'caption') selectCaptionLine(el, hit.capIdx);
  else el.select();
  // Restart the accent-ring flash even on repeated clicks
  el.classList.remove('is-flash');
  void el.offsetWidth;
  el.classList.add('is-flash');
}

function setIdeasDrawer(open) {
  dom.ideasDrawer.classList.toggle('is-open', open);
  dom.ideasDrawer.setAttribute('aria-hidden', open ? 'false' : 'true');
}

// [input id, output id, state key, label] for every slider that only sets a number
const twoDecimals = (v) => v.toFixed(2);
const times = (v) => `${v.toFixed(2)}×`;
const SLIDERS = [
  ['rng-frame-width', 'val-frame-width', 'bezelWidth', times],
  ['rng-rule-width', 'val-rule-width', 'dividerWidth', times],
  ['rng-cog-amount', 'val-cog-amount', 'cogAmount', (v) => `${Math.round(v * 100)}%`],
  ['rng-complexity', 'val-complexity', 'complexity', twoDecimals],
  ['rng-chaos', 'val-chaos', 'chaos', twoDecimals],
  ['rng-contrast', 'val-contrast', 'contrast', twoDecimals],
  ['rng-lpi', 'val-lpi', 'lpi', (v) => (v <= 1 ? 'LITHO' : `${v} LPI`)],
  ['rng-grain', 'val-grain', 'grain', twoDecimals],
  ['rng-screen-density', 'val-screen-density', 'screenDensity', (v) => `${v} ROWS`],
  ['rng-glow', 'val-glow', 'glow', twoDecimals],
  ['rng-tear', 'val-tear', 'tear', twoDecimals],
  ['rng-datamosh', 'val-datamosh', 'datamosh', twoDecimals],
  ['rng-broken', 'val-broken', 'broken', twoDecimals],
  ['rng-signal', 'val-signal', 'signal', twoDecimals],
  ['rng-rgb-split', 'val-rgb-split', 'rgbSplit', twoDecimals],
  ['rng-whip', 'val-whip', 'whip', twoDecimals],
  ['rng-hold', 'val-hold', 'holdDuration', (v) => `${v.toFixed(2)}s`],
  ['rng-cascade', 'val-cascade', 'cascadeSpeed', times],
].map(([input, output, key, label]) => ({
  input: document.getElementById(input), output: document.getElementById(output), key, label,
}));

function syncSliderOutput({ output, key, label }) {
  output.textContent = label(state[key]);
}

function syncSegGroup(group, attr, value) {
  group.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('is-active', b.dataset[attr] === String(value)));
}

function screenPresetState(preset) {
  return { ...Object.fromEntries(EFFECT_KEYS.map((key) => [key, 0])), ...preset };
}

function syncScreenUI() {
  syncSegGroup(dom.screenGroup, 'screen', state.screen);
  dom.screenPresets.querySelectorAll('[data-look]').forEach((btn) => {
    const look = screenPresetState(SCREEN_PRESETS[btn.dataset.look]);
    btn.classList.toggle('is-active', Object.keys(look).every((key) => look[key] === state[key]));
  });
}

function setPlaying(on) {
  state.playing = on;
  dom.btnPlay.textContent = on ? 'PAUSE' : 'PLAY';
}

function stepBeat(delta) {
  const currentBeat = Math.floor(modPos(state.elapsed, getLoopDuration()) / getBeatDuration());
  jumpToBeat(currentBeat + delta);
}

// Pushes every setting from state into the sidebar
function syncControls() {
  for (const s of SLIDERS) {
    s.input.value = state[s.key];
    syncSliderOutput(s);
  }
  syncSegGroup(dom.colsGroup, 'cols', state.gridCols);
  syncSegGroup(dom.rowsGroup, 'rows', state.gridRows);
  syncSegGroup(dom.fpsGroup, 'fps', state.fps);
  dom.hudFps.textContent = `${state.fps} FPS`;
  dom.valSeed.textContent = `SEED ${state.seed}`;
  setPlaying(state.playing);
  syncScreenUI();
  syncColorUI();
  syncTypoUI();
  syncPlateModeUI();
}

// ---------------------------------------------------------------------------
// Board Spec JSON (export, import, ?spec=URL)
// ---------------------------------------------------------------------------
function currentSpec() {
  // Uploaded photos are not part of a spec: the last procedural mode stands in for them
  return writeSpec(isProceduralMode() ? state : { ...state, plateMode: state.lastProceduralMode });
}

function exportSpecJson() {
  const blob = new Blob([JSON.stringify(currentSpec(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `dynamik-board-seed${state.seed}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Fields missing from the spec keep their current value. Throws if a value is not allowed.
async function loadSpec(spec) {
  const next = readSpec(spec);
  Object.assign(state, next);
  if (next.plateMode) state.lastProceduralMode = next.plateMode;
  state.copyPreset = matchingCopyPreset();
  rebuildGridPlan();
  syncControls();
  markProceduralDirty(true);
  await loadDisplayFont();
  rebuildTypoTextures();
}

async function loadSpecFromUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Board spec ${url}: HTTP ${res.status}`);
  await loadSpec(await res.json());
}

function bindUI() {
  dom.btnCollapse.addEventListener('click', toggleSidebar);
  dom.btnToggleFloat.addEventListener('click', toggleSidebar);

  dom.btnOpenIdeas.addEventListener('click', () => setIdeasDrawer(true));
  dom.btnOpenIdeasFloat.addEventListener('click', () => {
    setIdeasDrawer(!dom.ideasDrawer.classList.contains('is-open'));
  });
  dom.btnCloseIdeas.addEventListener('click', () => setIdeasDrawer(false));

  // Transport & Capture
  dom.btnPlay.addEventListener('click', () => setPlaying(!state.playing));
  dom.btnPrev.addEventListener('click', () => stepBeat(-1));
  dom.btnNext.addEventListener('click', () => stepBeat(1));
  dom.rngScrub.addEventListener('input', (e) => {
    const frac = parseFloat(e.target.value);
    setPlaying(false);
    state.elapsed = frac * getLoopDuration();
    dom.valScrub.textContent = `${Math.round(frac * 100)}%`;
  });
  dom.btnExportPng.addEventListener('click', exportPng);
  dom.btnRecordWebm.addEventListener('click', toggleRecordLoop);
  dom.btnExportSpec.addEventListener('click', exportSpecJson);
  dom.btnImportSpec.addEventListener('click', () => dom.inpImportSpec.click());
  dom.inpImportSpec.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    try {
      await loadSpec(JSON.parse(await file.text()));
    } catch (err) {
      alert(err.message);
    }
  });

  for (const s of SLIDERS) {
    s.input.addEventListener('input', () => {
      state[s.key] = parseFloat(s.input.value);
      syncSliderOutput(s);
    });
  }

  // Grid
  dom.colsGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cols]');
    if (!btn) return;
    state.gridCols = Number(btn.dataset.cols);
    syncSegGroup(dom.colsGroup, 'cols', state.gridCols);
    rebuildGridPlan();
  });
  dom.rowsGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rows]');
    if (!btn) return;
    state.gridRows = Number(btn.dataset.rows);
    syncSegGroup(dom.rowsGroup, 'rows', state.gridRows);
    rebuildGridPlan();
  });
  // Divider positions depend on the frame and rule thickness
  for (const id of ['rng-frame-width', 'rng-rule-width']) {
    document.getElementById(id).addEventListener('input', rebuildGridPlan);
  }

  // Canvas: click text to edit it, click anywhere else to advance one beat
  let downX = 0;
  let downY = 0;
  let downValid = false;
  dom.canvas.addEventListener('pointerdown', (e) => {
    downX = e.clientX;
    downY = e.clientY;
    downValid = true;
  });
  dom.canvas.addEventListener('click', (e) => {
    const isDrag = !downValid || Math.hypot(e.clientX - downX, e.clientY - downY) > 6;
    downValid = false;
    if (isDrag) return;
    const hit = hitTestText(e.clientX, e.clientY);
    if (hit) focusTextFieldFor(hit);
    else stepBeat(1);
  });

  // Procedural Abstract Plate Controls
  dom.plateModeGrid.addEventListener('click', (e) => {
    const pill = e.target.closest('.mode-pill');
    if (!pill) return;
    setPlateMode(pill.dataset.mode);
  });

  dom.btnRegenPlates.addEventListener('click', regeneratePlates);
  dom.btnLivePlates.addEventListener('click', () => setLivePlates(!state.livePlates));

  // Redraw plates while dragging, refresh the deck thumbnails on release
  for (const id of ['rng-complexity', 'rng-chaos']) {
    const input = document.getElementById(id);
    input.addEventListener('input', () => markProceduralDirty(false));
    input.addEventListener('change', () => markProceduralDirty(true));
  }

  dom.colorPresets.addEventListener('click', (e) => {
    const chip = e.target.closest('.preset-chip');
    if (!chip) return;
    setColors(chip.dataset.ink, chip.dataset.paper);
  });
  dom.btnSwapColors.addEventListener('click', () => setColors(state.paperHex, state.inkHex));
  dom.inpInk.addEventListener('input', (e) => setColors(e.target.value, state.paperHex));
  dom.inpPaper.addEventListener('input', (e) => setColors(state.inkHex, e.target.value));

  // Screen
  dom.screenGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-screen]');
    if (!btn) return;
    state.screen = btn.dataset.screen;
    syncScreenUI();
  });
  dom.screenPresets.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-look]');
    if (!btn) return;
    Object.assign(state, screenPresetState(SCREEN_PRESETS[btn.dataset.look]));
    syncControls();
  });
  document.getElementById('screen-section').addEventListener('input', syncScreenUI);

  dom.fpsGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.fps = Number(btn.dataset.fps);
    syncSegGroup(dom.fpsGroup, 'fps', state.fps);
    dom.hudFps.textContent = `${state.fps} FPS`;
  });

  dom.btnShuffle.addEventListener('click', shuffleGrid);

  // Live editable copy (empty stays empty)
  for (const [domKey, stateKey] of TEXT_FIELD_BINDINGS) {
    dom[domKey].addEventListener('input', (e) => {
      state[stateKey] = e.target.value;
      onCopyEdited();
      rebuildTypoTextures();
    });
  }
  dom.inpCaptions.addEventListener('input', (e) => {
    state.captions = e.target.value
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    onCopyEdited();
    rebuildTypoTextures();
  });
  dom.copyPresets.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-copy]');
    if (btn) applyCopyPreset(btn.dataset.copy);
  });
  dom.btnTextBlocks.addEventListener('click', () => {
    state.hideTextBlocks = !state.hideTextBlocks;
    state.copyPreset = matchingCopyPreset();
    syncTypoUI();
  });
  dom.selDisplayFont.addEventListener('change', (e) => {
    state.displayFont = e.target.value;
    rebuildTypoTextures();
    // Web faces not yet used by the page load lazily: re-rasterize once they arrive
    loadDisplayFont().then(rebuildTypoTextures);
  });

  // File input & Reset
  dom.inpFiles.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) {
      loadUserFiles(e.target.files);
      e.target.value = '';
    }
  });
  dom.btnResetPhotos.addEventListener('click', () => {
    disposeCustomDeck();
    setPlateMode('mix');
  });

  // Full-window drag & drop photography ingest
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    dom.dropOverlay.classList.add('is-visible');
  });
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dom.dropOverlay.classList.remove('is-visible');
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    dom.dropOverlay.classList.remove('is-visible');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      loadUserFiles(e.dataTransfer.files);
    }
  });

  // Keyboard shortcuts (ignored while typing inside inputs/textarea)
  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.code === 'Space') {
      e.preventDefault();
      setPlaying(!state.playing);
    } else if (e.key === 'h' || e.key === 'H') {
      toggleSidebar();
    } else if (e.key === 'i' || e.key === 'I') {
      setIdeasDrawer(!dom.ideasDrawer.classList.contains('is-open'));
    } else if (e.key === 'r' || e.key === 'R') {
      shuffleGrid();
    } else if (e.key === 'g' || e.key === 'G') {
      regeneratePlates();
    } else if (e.key >= '1' && e.key <= '9') {
      const idx = parseInt(e.key, 10) - 1;
      if (GENERATOR_MODES[idx]) setPlateMode(GENERATOR_MODES[idx].id);
    } else if (e.key === '0') {
      setPlateMode('mix');
    } else if (e.key === 'ArrowRight') {
      stepBeat(1);
    } else if (e.key === 'ArrowLeft') {
      stepBeat(-1);
    } else if (e.key === 'Escape') {
      setIdeasDrawer(false);
    }
  });

  window.addEventListener('resize', resizeCanvas);
}


// ---------------------------------------------------------------------------
// Animation Loop
// ---------------------------------------------------------------------------
let lastFrameTime = 0;

function tick(nowMs) {
  requestAnimationFrame(tick);

  if (!lastFrameTime) lastFrameTime = nowMs;
  const dt = Math.min(0.1, (nowMs - lastFrameTime) / 1000);
  lastFrameTime = nowMs;

  if (state.playing) {
    state.elapsed += dt;
  }

  renderFrame(state.elapsed);

  if (state.recording) {
    dom.recLabel.textContent = `REC ${state.elapsed.toFixed(1)}s / ${recTargetDur.toFixed(1)}s`;
    if (state.elapsed >= recTargetDur) {
      stopRecording();
    }
  }
}

// ---------------------------------------------------------------------------
// Script API (used by tools/export_board.py, documented in AGENTS.md)
// ---------------------------------------------------------------------------
function loopInfo() {
  const loopDuration = getLoopDuration();
  return {
    fps: state.fps,
    beatDuration: getBeatDuration(),
    loopDuration,
    totalFrames: Math.round(loopDuration * state.fps),
  };
}

// Renders the board at `timeSec` and `width` pixels, returns a PNG data URL
function renderPng(timeSec = state.elapsed, width = 1420) {
  setRenderSize(width, Math.round(width / SPREAD_ASPECT));
  renderFrame(timeSec);
  const url = dom.canvas.toDataURL('image/png');
  resizeCanvas();
  return url;
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------
// Resolves once web fonts are in and the board from ?spec=URL, if any, is loaded
async function finishLoading() {
  await Promise.all([document.fonts.ready, loadDisplayFont()]);
  // Re-rasterize typophoto & macro-glyph textures cleanly with the web fonts
  rebuildTypoTextures();
  if (isProceduralMode()) markProceduralDirty(true);
  const specUrl = new URLSearchParams(window.location.search).get('spec');
  if (specUrl) await loadSpecFromUrl(specUrl);
}

rebuildGridPlan();
rebuildTypoTextures();
bindUI();
syncControls();
resizeCanvas();

// Render initial All-Abstract Mix procedural plates immediately on first paint
renderProceduralPlates(0, true);
lastProceduralStepIdx = 0;
proceduralDirty = false;
proceduralThumbsDirty = false;
updatePhotoDeckUI();

window.dynamik = { ready: finishLoading(), spec: currentSpec, load: loadSpec, loopInfo, renderPng };
requestAnimationFrame(tick);
