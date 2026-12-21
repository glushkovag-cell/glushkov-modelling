/**
 * Разбор тела запроса /calculate и /template.
 *
 * Данные можно передать ровно одним способом:
 *
 * - `input`  — вход ядра PlankingInput как есть (src/lib/planking/types.ts);
 * - `preset` — JSON-пресет страницы (объект или строка), схема 1 или 2;
 * - `csv`    — ведомость шпангоутов, выгруженная со страницы или из таблицы.
 *
 * С `preset` и `csv` можно передать `settings`: параметры корпуса и рейки,
 * которых нет в CSV, или поправки к пресету. Все три способа сводятся к
 * одному PlankingInput; пресет и CSV разбираются теми же функциями, что и
 * кнопки Import на странице.
 *
 * Здесь проверяется только форма тела. Значения (положительность, наличие
 * опорных замеров, мидель внутри корпуса) проверяет ядро и возвращает их в
 * result.issues — так же, как страница.
 */

import { PlankingError, invalidParams } from './errors';
import {
  DEFAULTS,
  MAX_FRAMES,
  buildPreset,
  defaultMidship,
  parseCsv,
  parsePresetJson,
  resizeFrames,
  toInput,
  type PlankingConstants,
  type PlankingFormState,
  type PlankingInput,
  type PlankingPreset,
} from './planking';

export type InputSource = 'input' | 'preset' | 'csv';

export interface ResolvedRequest {
  source: InputSource;
  input: PlankingInput;
  /** Пресет для кнопки Import на странице; null, если число шпангоутов вне 3…60. */
  preset: PlankingPreset | null;
  /** Сообщения импорта CSV и поправок (не ошибки). */
  notes: string[];
}

const CONSTANT_KEYS = ['kH', 'a', 'b', 'minWidth'] as const;
const SETTING_KEYS = [
  'frameCount',
  'plankWidth',
  'midshipIndex',
  'hullLength',
  'stemToFirst',
  'lastToStern',
  'constants',
] as const;

type Settings = {
  frameCount?: number;
  plankWidth?: number | null;
  midshipIndex?: number;
  hullLength?: number | null;
  stemToFirst?: number | null;
  lastToStern?: number | null;
  constants?: Partial<PlankingConstants>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNumberOrNull(value: unknown): boolean {
  return value === null || isNumber(value);
}

/** Число шпангоутов сверх MAX_FRAMES отклоняется до расчёта: это лимит API. */
function ensureFrameLimit(frameCount: unknown, field: string): void {
  if (isNumber(frameCount) && frameCount > MAX_FRAMES) {
    throw invalidParams(`The number of frames must not exceed ${MAX_FRAMES}.`, [field]);
  }
}

function checkConstants(value: unknown, path: string, fields: string[]): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    fields.push(path);
    return;
  }
  for (const key of Object.keys(value)) {
    if (!(CONSTANT_KEYS as readonly string[]).includes(key) || !isNumber(value[key])) {
      fields.push(`${path}.${key}`);
    }
  }
}

/** Форма PlankingInput: типы полей, без проверки значений. */
function ensurePlankingInput(value: unknown): PlankingInput {
  if (!isRecord(value)) throw invalidParams('input must be a JSON object.', ['input']);
  const fields: string[] = [];

  for (const key of ['frameCount', 'plankWidth', 'midshipIndex'] as const) {
    if (!isNumber(value[key])) fields.push(`input.${key}`);
  }

  if (!Array.isArray(value.measurements)) {
    fields.push('input.measurements');
  } else {
    if (value.measurements.length > MAX_FRAMES) fields.push('input.measurements');
    value.measurements.forEach((entry, i) => {
      if (!isRecord(entry) || !isNumber(entry.index) || !isNumber(entry.length)) {
        fields.push(`input.measurements[${i}]`);
      }
    });
  }

  if (value.spacings !== undefined && value.spacings !== null) {
    if (!Array.isArray(value.spacings) || value.spacings.length > MAX_FRAMES) {
      fields.push('input.spacings');
    } else {
      value.spacings.forEach((entry, i) => {
        if (!isNumberOrNull(entry)) fields.push(`input.spacings[${i}]`);
      });
    }
  }

  for (const key of ['hullLength', 'stemToFirst', 'lastToStern'] as const) {
    if (value[key] !== undefined && !isNumberOrNull(value[key])) fields.push(`input.${key}`);
  }
  checkConstants(value.constants, 'input.constants', fields);

  if (fields.length > 0) {
    throw invalidParams(
      'input must contain numeric frameCount, plankWidth, midshipIndex and a measurements array of {index, length}; optional spacings (numbers or null), hullLength, stemToFirst, lastToStern and constants.',
      fields,
    );
  }
  ensureFrameLimit(value.frameCount, 'input.frameCount');

  const input = value as unknown as PlankingInput;
  return {
    frameCount: input.frameCount,
    plankWidth: input.plankWidth,
    midshipIndex: input.midshipIndex,
    measurements: input.measurements.map(({ index, length }) => ({ index, length })),
    spacings: input.spacings ? input.spacings.slice() : [],
    hullLength: input.hullLength ?? null,
    stemToFirst: input.stemToFirst ?? null,
    lastToStern: input.lastToStern ?? null,
    constants: { ...DEFAULTS, ...(input.constants ?? {}) },
  };
}

function ensureSettings(value: unknown): Settings {
  if (value === undefined) return {};
  if (!isRecord(value)) throw invalidParams('settings must be a JSON object.', ['settings']);
  const fields: string[] = [];
  for (const key of Object.keys(value)) {
    if (!(SETTING_KEYS as readonly string[]).includes(key)) fields.push(`settings.${key}`);
  }
  for (const key of ['frameCount', 'midshipIndex'] as const) {
    if (value[key] !== undefined && !isNumber(value[key])) fields.push(`settings.${key}`);
  }
  for (const key of ['plankWidth', 'hullLength', 'stemToFirst', 'lastToStern'] as const) {
    if (value[key] !== undefined && !isNumberOrNull(value[key])) fields.push(`settings.${key}`);
  }
  checkConstants(value.constants, 'settings.constants', fields);
  if (fields.length > 0) {
    throw invalidParams(
      `settings accepts only ${SETTING_KEYS.join(', ')} with numeric values (null clears a value).`,
      fields,
    );
  }
  ensureFrameLimit(value.frameCount, 'settings.frameCount');
  return value as Settings;
}

/** Состояние формы по входу ядра — только для пресета. */
function stateFromInput(input: PlankingInput): PlankingFormState | null {
  const n = input.frameCount;
  if (!Number.isInteger(n) || n < 3 || n > MAX_FRAMES) return null;
  const lengths: Array<number | null> = new Array(n).fill(null);
  for (const { index, length } of input.measurements) {
    if (Number.isInteger(index) && index >= 1 && index <= n) lengths[index - 1] = length;
  }
  const spacings: Array<number | null> = Array.from(
    { length: n - 1 },
    (_, j) => input.spacings?.[j] ?? null,
  );
  return {
    frameCount: n,
    plankWidth: input.plankWidth,
    midshipIndex: input.midshipIndex,
    hullLength: input.hullLength ?? null,
    stemToFirst: input.stemToFirst ?? null,
    lastToStern: input.lastToStern ?? null,
    lengths,
    spacings,
    constants: { ...DEFAULTS, ...(input.constants ?? {}) },
  };
}

/**
 * Поправки settings поверх состояния. Число шпангоутов меняется правилом
 * страницы (resizeFrames): последний шпангоут остаётся последним.
 */
function applySettings(state: PlankingFormState, settings: Settings, notes: string[]): PlankingFormState {
  let next = state;
  if (settings.frameCount !== undefined && settings.frameCount !== state.frameCount) {
    const resized = resizeFrames(next, settings.frameCount);
    next = resized.state;
    if (resized.discardedLengths > 0) notes.push(`${resized.discardedLengths} girth value(s) discarded by the new frame count.`);
    if (resized.discardedSpacings > 0) notes.push(`${resized.discardedSpacings} spacing value(s) discarded by the new frame count.`);
  }
  next = {
    ...next,
    plankWidth: settings.plankWidth !== undefined ? settings.plankWidth : next.plankWidth,
    midshipIndex: settings.midshipIndex ?? next.midshipIndex,
    hullLength: settings.hullLength !== undefined ? settings.hullLength : next.hullLength,
    stemToFirst: settings.stemToFirst !== undefined ? settings.stemToFirst : next.stemToFirst,
    lastToStern: settings.lastToStern !== undefined ? settings.lastToStern : next.lastToStern,
    constants: { ...next.constants, ...(settings.constants ?? {}) },
  };
  return next;
}

function fromPreset(raw: unknown, settings: Settings): ResolvedRequest {
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
  if (!isRecord(raw) && typeof raw !== 'string') {
    throw new PlankingError('INVALID_PRESET', 'preset must be a preset object or its JSON text.', ['preset']);
  }
  const parsed = parsePresetJson(text);
  if (!parsed.ok) {
    throw new PlankingError(
      'INVALID_PRESET',
      `The preset is invalid: ${parsed.errors.map((e) => (e.path ? `${e.path}: ${e.message}` : e.message)).join(' ')}`,
      parsed.errors.map((e) => (e.path ? `preset.${e.path}` : 'preset')),
      parsed.errors,
    );
  }
  const notes: string[] = [];
  const state = applySettings(parsed.state, settings, notes);
  return { source: 'preset', input: toInput(state), preset: buildPreset(state), notes };
}

function fromCsv(raw: unknown, settings: Settings): ResolvedRequest {
  if (typeof raw !== 'string') throw invalidParams('csv must be a string.', ['csv']);
  const baseCount = Math.max(3, Math.round(settings.frameCount ?? 3));
  const parsed = parseCsv(raw, { frameCount: baseCount });
  if (!parsed.ok || !parsed.data) {
    throw new PlankingError(
      'INVALID_CSV',
      `The CSV is invalid: ${parsed.errors.map((e) => `row ${e.row}: ${e.message}`).join(' ')}`,
      ['csv'],
      parsed.errors,
    );
  }
  const { data } = parsed;
  const n = data.frameCount;
  const state: PlankingFormState = {
    frameCount: n,
    plankWidth: null,
    midshipIndex: defaultMidship(n),
    hullLength: null,
    stemToFirst: null,
    lastToStern: null,
    lengths: data.lengths ?? new Array(n).fill(null),
    spacings: data.spacings ?? new Array(n - 1).fill(null),
    constants: { ...DEFAULTS },
  };
  // Число шпангоутов задаёт CSV: settings.frameCount — только нижняя граница.
  const { frameCount: _ignored, ...rest } = settings;
  const notes = [...parsed.notes];
  const next = applySettings(state, rest, notes);
  return { source: 'csv', input: toInput(next), preset: buildPreset(next), notes };
}

/** Тело запроса → вход ядра. Ровно один источник данных. */
export function resolveRequest(body: unknown): ResolvedRequest {
  if (!isRecord(body)) throw invalidParams('Request body must be a JSON object.');

  const sources = (['input', 'preset', 'csv'] as const).filter((key) => body[key] !== undefined);
  if (sources.length !== 1) {
    throw invalidParams(
      'Provide exactly one data source: input (planking core input), preset (calculator preset JSON) or csv (frames table).',
      sources.length === 0 ? ['input', 'preset', 'csv'] : sources,
    );
  }
  const source = sources[0]!;

  if (source === 'input') {
    if (body.settings !== undefined) {
      throw invalidParams('settings apply only to preset and csv; put the values into input.', ['settings']);
    }
    const input = ensurePlankingInput(body.input);
    const state = stateFromInput(input);
    return { source, input, preset: state ? buildPreset(state) : null, notes: [] };
  }

  const settings = ensureSettings(body.settings);
  return source === 'preset' ? fromPreset(body.preset, settings) : fromCsv(body.csv, settings);
}
