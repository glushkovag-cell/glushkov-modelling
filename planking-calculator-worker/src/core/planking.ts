/**
 * Мост к общему расчётному ядру сайта.
 *
 * Ядро src/lib/planking остаётся единственным источником формул: Worker не
 * содержит копии расчёта, интерполяции, разбора пресета или CSV и вызывает те
 * же чистые функции, что и страница /tools/planking-calculator.
 */

export { computePlanks } from '../../../src/lib/planking/compute.ts';
export {
  DEFAULTS,
  HULL_SAMPLES,
  PLANKING_ALGORITHM_VERSION,
  deriveConstants,
} from '../../../src/lib/planking/constants.ts';
export { noteText, parseCsv, toCsv } from '../../../src/lib/planking/csv.ts';
export { formatLength, formatWidth } from '../../../src/lib/planking/format.ts';
export {
  PRESET_SCHEMA_VERSION,
  buildPreset,
  parsePresetJson,
} from '../../../src/lib/planking/preset.ts';
export { CONTROL_RULER_MM, plankSvgDocument, stationAxis } from '../../../src/lib/planking/print.ts';
export {
  MAX_FRAMES,
  MIN_FRAMES,
  defaultMidship,
  exampleState,
  resizeFrames,
  toInput,
} from '../../../src/lib/planking/state.ts';
export type { PlankingPreset } from '../../../src/lib/planking/preset.ts';
export type { PrintAxis } from '../../../src/lib/planking/print.ts';
export type { PlankingFormState } from '../../../src/lib/planking/state.ts';
export type {
  IssueCode,
  IssueSeverity,
  PlankingConstants,
  PlankingInput,
  PlankingIssue,
  PlankingResult,
} from '../../../src/lib/planking/types.ts';
