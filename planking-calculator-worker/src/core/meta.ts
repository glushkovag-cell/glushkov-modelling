/**
 * Описание калькулятора для клиентов API (MCP-сервер): формулы, константы,
 * пределы, коды сообщений и готовый пример входа. Числа берутся из ядра.
 */

import {
  CONTROL_RULER_MM,
  DEFAULTS,
  HULL_SAMPLES,
  MAX_FRAMES,
  MIN_FRAMES,
  PLANKING_ALGORITHM_VERSION,
  PRESET_SCHEMA_VERSION,
  buildPreset,
  deriveConstants,
  exampleState,
  toInput,
  type IssueCode,
  type IssueSeverity,
} from './planking';
import { API_VERSION, MAX_BODY_BYTES } from '../constants';
import { TABLE_COLUMNS } from './report';

/** Полный перечень кодов ядра: тип Record гарантирует, что ни один не пропущен. */
const ISSUE_CODES: Record<IssueCode, { severity: IssueSeverity; meaning: string }> = {
  frame_count_invalid: { severity: 'error', meaning: 'Number of frames is not an integer of at least 3.' },
  plank_width_invalid: { severity: 'error', meaning: 'Plank width is missing or not positive.' },
  midship_index_invalid: { severity: 'error', meaning: 'Midship frame is not strictly between the first and the last frame.' },
  anchor_missing: { severity: 'error', meaning: 'Girth at the first, last or midship frame is missing; these three are required.' },
  measurement_index_invalid: { severity: 'error', meaning: 'A measurement refers to a frame that does not exist.' },
  measurement_duplicate: { severity: 'error', meaning: 'A frame is measured more than once.' },
  measurement_invalid: { severity: 'error', meaning: 'A girth value is not positive.' },
  spacing_truncated: { severity: 'info', meaning: 'Spacings beyond the last frame were discarded.' },
  spacing_invalid: { severity: 'error', meaning: 'A spacing is not positive.' },
  spacing_exceeds_hull_length: { severity: 'error', meaning: 'Entered spacings leave no room within the entered hull length.' },
  hull_length_estimate_too_short: { severity: 'warning', meaning: 'Estimated hull length is shorter than the entered spacings; the rest use their mean.' },
  computed_spacing_outlier: { severity: 'warning', meaning: 'Computed spacing is under half or over twice the mean entered spacing; check the hull length.' },
  hull_length_invalid: { severity: 'error', meaning: 'Hull length is not positive.' },
  gap_invalid: { severity: 'error', meaning: 'Stem or stern gap is negative or not a number.' },
  constant_invalid: { severity: 'error', meaning: 'A hull constant is not positive.' },
  interpolated_nonpositive: { severity: 'error', meaning: 'Interpolated girth at a frame is not positive; add a measurement nearby.' },
  midship_not_max: { severity: 'warning', meaning: 'A measured frame is longer than the midship frame.' },
  hull_length_mismatch: { severity: 'warning', meaning: 'All spacings are entered and their sum differs from the entered hull length by more than 0.5 %; the sum is used.' },
  hull_length_estimated: { severity: 'info', meaning: 'Hull length is estimated as kH × midship girth.' },
  stealer_required: { severity: 'warning', meaning: 'N full-width planks do not cover the girth at this frame; fit stealers.' },
  drop_plank_suggested: { severity: 'warning', meaning: 'Plank width at this frame is below minWidth; drop planks here.' },
};

function round(value: number, digits: number): number {
  return Number(value.toFixed(digits));
}

export function metaOf(siteUrl: string) {
  const derived = deriveConstants();
  const example = exampleState();
  const { generatedAt: _generatedAt, ...examplePreset } = buildPreset(example);
  return {
    apiVersion: API_VERSION,
    algorithmVersion: PLANKING_ALGORITHM_VERSION,
    presetSchemaVersion: PRESET_SCHEMA_VERSION,
    calculatorUrl: `${siteUrl}/tools/planking-calculator`,
    units: 'mm',
    limits: { minFrames: MIN_FRAMES, maxFrames: MAX_FRAMES, maxBodyBytes: MAX_BODY_BYTES },
    measuring: [
      'Girth L: the length along a frame from the keel (rabbet) to the sheer line or to the planking boundary, measured on the outside of the frame, in model millimetres.',
      'Required: number of frames n (3…60), plank width w, the midship frame index m (1 < m < n) and girths at frames 1, m and n.',
      'The midship frame is the frame with the longest girth; it sets the plank count. Any other measured frame becomes an extra anchor point.',
      'Optional: spacings along the keel between neighbouring frames (entered ones are kept, the rest share the remaining hull length), the hull length H between the first and the last frame, the stem-to-first-frame and last-frame-to-sternpost gaps.',
    ],
    formulas: [
      'Planks per side: N = ceil(L_mid / w).',
      'Plank width at frame i: w_i = L_i / N.',
      'Taper from the top edge: t_i = w − w_i (negative means stealers are needed).',
      'Stealers when w_i > w: uncovered width L_i − N·w, stealer count ceil(excess / w).',
      'Drop planks when w_i < minWidth: keep floor(L_i / minWidth) planks, drop the rest.',
      'Unmeasured girths: monotone cubic PCHIP (Fritsch–Carlson) over the measured frames by position along the keel.',
      'Spacings: computed spacings share (H − Σ entered) equally; without H, H ≈ kH · L_mid; with all spacings entered, H is their sum.',
      'Default stem gap: one more uniform spacing when spacings are computed, otherwise 0; default stern gap: 0 (transom).',
    ],
    rounding: {
      table: 'girth, x and spacing to 0.1 mm; width and taper to 0.01 mm (as on the website and in its CSV)',
      result: 'unrounded',
    },
    constants: {
      defaults: { ...DEFAULTS },
      meaning: {
        kH: 'Hull length between the first and the last frame divided by the midship half-girth (L / G). Used only to estimate H.',
        a: 'Beam over the half-girth (B / G). Used only for the hull sketch and the surface template axis.',
        b: 'Depth of hold over the half-girth (D / G). Used only for the hull sketch and the surface template axis.',
        minWidth: 'Minimum acceptable plank width, mm; below it the calculator suggests dropping planks.',
      },
      kHSample: {
        mean: round(derived.kH.mean, 3),
        sd: round(derived.kH.sd, 3),
        halfGirth: 'G = 0.9 · (D + B/2)',
        ships: HULL_SAMPLES.map((s) => ({ ...s })),
      },
      abSource: 'a and b are measured on the midship section of the Pelig 1:32 plans (MarisStella, sheet 2).',
    },
    template: {
      axes: {
        keel: 'Stations at the frame positions along the keel, as in the table.',
        surface: 'Approximate development along the hull surface following the top plank (sheer line); uses constants a and b.',
      },
      scale: '1:1, SVG units are millimetres',
      controlRulerMm: CONTROL_RULER_MM,
    },
    tableColumns: TABLE_COLUMNS,
    issueCodes: ISSUE_CODES,
    exampleInput: toInput(example),
    examplePreset,
  };
}
