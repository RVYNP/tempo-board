// ---------------------------------------------------------------------------
// Board spec: every setting that decides what a board looks like, with its type,
// range and default. The app's initial state, JSON export and JSON import all read
// this one table. AGENTS.md documents it.
// ---------------------------------------------------------------------------
import { GENERATOR_MODES } from './generators.js';

const SPEC_VERSION = 3;
const UINT32_MAX = 4294967295;

const integer = (fallback, min, max) => ({ kind: 'integer', default: fallback, min, max });
const number = (fallback, min, max) => ({ kind: 'number', default: fallback, min, max });
const choice = (fallback, values) => ({ kind: 'choice', default: fallback, values });
const bool = (fallback) => ({ kind: 'boolean', default: fallback });
const color = (fallback) => ({ kind: 'color', default: fallback });
const text = (fallback, maxLength) => ({ kind: 'text', default: fallback, maxLength });

export const SPEC_FIELDS = {
  // Grid
  seed: integer(1927, 0, UINT32_MAX),
  gridCols: choice(6, [4, 6, 8]), // even: half per page
  gridRows: choice(8, [6, 8, 10]),
  bezelWidth: number(1, 0.25, 3), // outer frame thickness multiplier
  dividerWidth: number(1, 0.2, 2.5), // inner rule thickness multiplier
  cogAmount: number(1, 0, 1), // share of gear cells shown, the rest become plates

  // Plates (patterns)
  plateMode: choice('mix', GENERATOR_MODES.map((m) => m.id)),
  plateSeed: integer(402, 0, UINT32_MAX),
  complexity: number(0.65, 0.2, 1),
  chaos: number(0.45, 0, 1),
  featuredPhotoOffset: integer(0, 0, 7), // rotates which plate lands in which cell
  livePlates: bool(true),
  frozenPlatePhase: number(0, 0, 1), // plate phase while livePlates is false

  // Print
  inkHex: color('#0B0B0C'),
  paperHex: color('#EFECE3'),
  contrast: number(1.4, 0.7, 2.5),
  lpi: integer(45, 0, 90), // 0 or 1 = hard threshold, no halftone dots
  grain: number(0.3, 0, 0.8),

  // Screen: drawn over the printed board. 'print' with every effect at 0 skips it
  screen: choice('print', ['print', 'crt', 'lcd', 'led']),
  screenDensity: integer(200, 60, 240), // scanlines, pixel rows or diode rows down the board
  glow: number(0, 0, 1),
  tear: number(0, 0, 1),
  datamosh: number(0, 0, 1),
  broken: number(0, 0, 1),
  signal: number(0, 0, 1),
  rgbSplit: number(0, 0, 1),

  // Text. '|' splits a stamp into left/right, '/' splits the hero subhead into lines
  heroWord: text('TEMPO', 24),
  heroSub: text('DYNAMIK DER / GROSS-STADT', 48),
  numeral: text('8', 8),
  numeralTag: text('TAKT / NR.', 32),
  blackoutCue: text('5 SEKUNDEN LANG SCHWARZE LEINWAND', 72),
  headerStamp: text('BAUHAUS · 1927 | BL. 02', 48),
  captionFooter: text('TYPOPHOTO · 1927 · OPTIK / BEWEGUNG', 56),
  captions: {
    kind: 'textList',
    default: [
      'GROSS-STADT · DYNAMIK · KINO-AUGE',
      'TEMPO — SCHNELLER — HALT!',
      'GLAS · STAHL · BETON · LICHT',
      'AUFNAHME 08 · SENKRECHT · BLITZSCHNELL',
    ],
  },
  displayFont: choice('barlow', ['barlow', 'grotesk', 'plexmono', 'georgia']),
  hideTextBlocks: bool(false), // text cells show plates instead, the copy is kept

  // Motion
  fps: choice(12, [8, 12, 24, 60]),
  whip: number(0.85, 0.65, 0.96),
  holdDuration: number(0.85, 0.2, 2.4), // seconds
  cascadeSpeed: number(1, 0.5, 2.2),

  // Playhead
  elapsed: number(0, 0, Infinity), // seconds
  playing: bool(true),
};

export function defaultSpecState() {
  const out = {};
  for (const [key, field] of Object.entries(SPEC_FIELDS)) {
    out[key] = Array.isArray(field.default) ? [...field.default] : field.default;
  }
  return out;
}

// Returns why `value` is not allowed for `field`, or '' when it is fine
function rejectReason(field, value) {
  switch (field.kind) {
    case 'integer':
    case 'number': {
      const ok = field.kind === 'integer' ? Number.isInteger(value) : Number.isFinite(value);
      if (ok && value >= field.min && value <= field.max) return '';
      return field.max === Infinity
        ? `must be a ${field.kind} of ${field.min} or more`
        : `must be a ${field.kind} from ${field.min} to ${field.max}`;
    }
    case 'choice':
      return field.values.includes(value) ? '' : `must be one of ${field.values.join(', ')}`;
    case 'boolean':
      return typeof value === 'boolean' ? '' : 'must be true or false';
    case 'color':
      return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? '' : 'must be a "#RRGGBB" color';
    case 'text':
      return typeof value === 'string' && value.length <= field.maxLength
        ? ''
        : `must be text of at most ${field.maxLength} characters`;
    default:
      return Array.isArray(value) && value.every((v) => typeof v === 'string') ? '' : 'must be a list of strings';
  }
}

export function writeSpec(state) {
  const out = {};
  for (const key of Object.keys(SPEC_FIELDS)) {
    out[key] = Array.isArray(state[key]) ? [...state[key]] : state[key];
  }
  return { version: SPEC_VERSION, source: 'dynamik-typophoto', state: out };
}

// Returns the known fields of `spec.state`. Throws one error listing every bad value;
// fields the board does not have are ignored with a console warning.
export function readSpec(spec) {
  const given = spec?.state;
  if (typeof given !== 'object' || given === null) throw new Error('Board spec needs a "state" object');
  const out = {};
  const problems = [];
  for (const [key, value] of Object.entries(given)) {
    const field = Object.hasOwn(SPEC_FIELDS, key) ? SPEC_FIELDS[key] : null;
    if (!field) {
      console.warn(`Board spec: ignored unknown field "${key}"`);
      continue;
    }
    const why = rejectReason(field, value);
    if (why) problems.push(`${key} ${why} (got ${JSON.stringify(value)})`);
    else out[key] = Array.isArray(value) ? value.map((v) => v.trim()).filter(Boolean) : value;
  }
  if (problems.length > 0) throw new Error(`Board spec rejected: ${problems.join('; ')}`);
  return out;
}
