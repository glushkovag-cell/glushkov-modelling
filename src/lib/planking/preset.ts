/**
 * JSON-пресет калькулятора ширины планки.
 *
 * Пресет хранит только введённые значения: измеренные шпангоуты, введённые
 * расстояния, ширину рейки, мидель, длину корпуса, метод интерполяции и
 * константы. Расчётные значения не сохраняются — при открытии они
 * восстанавливаются тем же правилом, что и в форме.
 *
 * Схема версионирована: файл другой версии или другого инструмента
 * отклоняется с понятным сообщением, а не подставляется молча.
 */

import { DEFAULTS } from './constants.ts';
import { defaultMidship, MAX_FRAMES, MIN_FRAMES, type PlankingFormState } from './state.ts';
import type { InterpolationMethod, PlankingConstants } from './types.ts';

export const PRESET_SCHEMA_VERSION = 2;

export interface PresetFrame {
    /** Номер шпангоута, 1-based. */
    index: number;
    length: number;
}

export interface PresetSpacing {
    /** Номер шпангоута, после которого введено расстояние, 1-based. */
    index: number;
    value: number;
}

export interface PlankingPreset {
    schemaVersion: number;
    units: 'mm';
    generatedAt: string;
    frameCount: number;
    /** null — поле не заполнено. */
    plankWidth: number | null;
    midshipIndex: number;
    hullLength: number | null;
    /** Расстояние от форштевня до первого шпангоута; null — по умолчанию. */
    stemToFirst: number | null;
    /** Расстояние от последнего шпангоута до ахтерштевня; null — 0. */
    lastToStern: number | null;
    interpolation: InterpolationMethod;
    constants: PlankingConstants;
    frames: PresetFrame[];
    spacings: PresetSpacing[];
}

export interface PresetErrorInfo {
    /** Путь поля в файле, например frames[2].length. */
    path: string;
    message: string;
}

export type PresetParseResult =
    | { ok: true; state: PlankingFormState; preset: PlankingPreset }
    | { ok: false; errors: PresetErrorInfo[] };

function positiveOrNull(value: number | null | undefined): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** Неотрицательное число или null: 0 у зазоров — значимое значение. */
function nonNegativeOrNull(value: number | null | undefined): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Положительное конечное число или запасное значение константы. */
function positiveOr(value: number, fallback: number): number {
    return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Пресет по текущему состоянию формы.
 *
 * Некорректный ввод (пустое поле, нечисло, ноль или минус) в файл не
 * попадает: такой пресет должен читаться обратно, а ядро всё равно
 * показывает ошибку поля в форме.
 */
export function buildPreset(state: PlankingFormState): PlankingPreset {
    const constants: PlankingConstants = {
        kH: positiveOr(state.constants.kH, DEFAULTS.kH),
        a: positiveOr(state.constants.a, DEFAULTS.a),
        b: positiveOr(state.constants.b, DEFAULTS.b),
        minWidth: positiveOr(state.constants.minWidth, DEFAULTS.minWidth),
    };
    return {
        schemaVersion: PRESET_SCHEMA_VERSION,
        units: 'mm',
        generatedAt: new Date().toISOString(),
        frameCount: state.frameCount,
        plankWidth: positiveOrNull(state.plankWidth),
        midshipIndex: state.midshipIndex,
        hullLength: positiveOrNull(state.hullLength),
        stemToFirst: nonNegativeOrNull(state.stemToFirst),
        lastToStern: nonNegativeOrNull(state.lastToStern),
        interpolation: state.interpolation,
        constants,
        frames: state.lengths.flatMap((length, i) => {
            const value = positiveOrNull(length);
            return value === null ? [] : [{ index: i + 1, length: value }];
        }),
        spacings: state.spacings.flatMap((value, j) => {
            const entered = positiveOrNull(value);
            return entered === null ? [] : [{ index: j + 1, value: entered }];
        }),
    };
}

/** Текст пресета для скачивания. */
export function serializePreset(preset: PlankingPreset): string {
    return `${JSON.stringify(preset, null, 2)}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value);
}

function isPositiveNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** Разбор JSON-пресета. Возвращает состояние формы или список ошибок по полям. */
export function parsePresetJson(text: string): PresetParseResult {
    const errors: PresetErrorInfo[] = [];
    const fail = (path: string, message: string) => errors.push({ path, message });

    let parsed: unknown;
    try {
        parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
        return { ok: false, errors: [{ path: '', message: 'The file is not valid JSON.' }] };
    }

    if (!isRecord(parsed)) {
        return { ok: false, errors: [{ path: '', message: 'The file does not contain a planking preset.' }] };
    }

    const version = parsed.schemaVersion;
    if (!isInteger(version)) {
        return {
            ok: false,
            errors: [{ path: 'schemaVersion', message: 'This file is not a planking preset (schemaVersion is missing).' }],
        };
    }
    if (version > PRESET_SCHEMA_VERSION) {
        return {
            ok: false,
            errors: [
                {
                    path: 'schemaVersion',
                    message: `The preset was saved by a newer version of the calculator (schema ${version}); update the page and try again.`,
                },
            ],
        };
    }
    if (version !== 1 && version !== PRESET_SCHEMA_VERSION) {
        return {
            ok: false,
            errors: [{ path: 'schemaVersion', message: `Unsupported preset schema ${version}.` }],
        };
    }

    if (parsed.units !== undefined && parsed.units !== 'mm') {
        fail('units', 'Only millimetres are supported.');
    }

    const frameCount = parsed.frameCount;
    if (!isInteger(frameCount) || frameCount < MIN_FRAMES || frameCount > MAX_FRAMES) {
        fail('frameCount', `The number of frames must be an integer from ${MIN_FRAMES} to ${MAX_FRAMES}.`);
    }
    const n = isInteger(frameCount) && frameCount >= MIN_FRAMES && frameCount <= MAX_FRAMES ? frameCount : 0;

    let plankWidth: number | null = null;
    if (parsed.plankWidth !== undefined && parsed.plankWidth !== null) {
        if (isPositiveNumber(parsed.plankWidth)) plankWidth = parsed.plankWidth;
        else fail('plankWidth', 'Plank width must be a positive number.');
    }

    let hullLength: number | null = null;
    if (parsed.hullLength !== undefined && parsed.hullLength !== null) {
        if (isPositiveNumber(parsed.hullLength)) hullLength = parsed.hullLength;
        else fail('hullLength', 'Hull length must be a positive number.');
    }

    // Схема 1 не знала зазоров: корпус заканчивался шпангоутами.
    let stemToFirst: number | null = version === 1 ? 0 : null;
    let lastToStern: number | null = version === 1 ? 0 : null;
    for (const key of ['stemToFirst', 'lastToStern'] as const) {
        const raw = parsed[key];
        if (raw === undefined || raw === null) continue;
        if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
            if (key === 'stemToFirst') stemToFirst = raw;
            else lastToStern = raw;
        } else {
            fail(key, `${key === 'stemToFirst' ? 'Stem to first frame' : 'Last frame to sternpost'} must be zero or a positive number.`);
        }
    }

    let interpolation: InterpolationMethod = 'pchip';
    if (parsed.interpolation !== undefined) {
        if (parsed.interpolation === 'pchip' || parsed.interpolation === 'parabola') {
            interpolation = parsed.interpolation;
        } else {
            fail('interpolation', 'Unknown interpolation method.');
        }
    }

    const constants: PlankingConstants = { ...DEFAULTS };
    if (parsed.constants !== undefined) {
        if (!isRecord(parsed.constants)) {
            fail('constants', 'Constants must be an object.');
        } else {
            for (const key of ['kH', 'a', 'b', 'minWidth'] as const) {
                const raw = parsed.constants[key];
                if (raw === undefined) continue;
                if (isPositiveNumber(raw)) constants[key] = raw;
                else fail(`constants.${key}`, `Constant ${key} must be a positive number.`);
            }
        }
    }

    const measured = new Map<number, number>();
    if (parsed.frames !== undefined) {
        if (!Array.isArray(parsed.frames)) {
            fail('frames', 'Frames must be an array.');
        } else {
            parsed.frames.forEach((entry, i) => {
                const path = `frames[${i}]`;
                if (!isRecord(entry)) {
                    fail(path, 'A frame entry must be an object.');
                    return;
                }
                const index = entry.index;
                if (!isInteger(index) || index < 1 || (n > 0 && index > n)) {
                    fail(`${path}.index`, `Frame number must be an integer from 1 to ${n || MAX_FRAMES}.`);
                    return;
                }
                if (measured.has(index)) {
                    fail(`${path}.index`, `Frame ${index} is listed more than once.`);
                    return;
                }
                if (!isPositiveNumber(entry.length)) {
                    fail(`${path}.length`, `Length at frame ${index} must be a positive number.`);
                    return;
                }
                measured.set(index, entry.length);
            });
        }
    }

    const entered = new Map<number, number>();
    if (parsed.spacings !== undefined) {
        if (!Array.isArray(parsed.spacings)) {
            fail('spacings', 'Spacings must be an array.');
        } else {
            parsed.spacings.forEach((entry, i) => {
                const path = `spacings[${i}]`;
                if (!isRecord(entry)) {
                    fail(path, 'A spacing entry must be an object.');
                    return;
                }
                const index = entry.index;
                if (!isInteger(index) || index < 1 || (n > 0 && index > n - 1)) {
                    fail(`${path}.index`, `Spacing number must be an integer from 1 to ${n > 0 ? n - 1 : MAX_FRAMES - 1}.`);
                    return;
                }
                if (entered.has(index)) {
                    fail(`${path}.index`, `Spacing ${index} is listed more than once.`);
                    return;
                }
                if (!isPositiveNumber(entry.value)) {
                    fail(`${path}.value`, `Spacing ${index} must be a positive number.`);
                    return;
                }
                entered.set(index, entry.value);
            });
        }
    }

    let midshipIndex = n > 0 ? defaultMidship(n) : 2;
    if (parsed.midshipIndex !== undefined) {
        if (!isInteger(parsed.midshipIndex) || parsed.midshipIndex < 2 || (n > 0 && parsed.midshipIndex > n - 1)) {
            fail('midshipIndex', `Midship frame must be an integer from 2 to ${n > 0 ? n - 1 : 2}.`);
        } else {
            midshipIndex = parsed.midshipIndex;
        }
    }

    if (errors.length > 0) return { ok: false, errors };

    const lengths: Array<number | null> = new Array(n).fill(null);
    for (const [index, length] of measured) lengths[index - 1] = length;
    const spacings: Array<number | null> = new Array(n - 1).fill(null);
    for (const [index, value] of entered) spacings[index - 1] = value;

    const state: PlankingFormState = {
        frameCount: n,
        plankWidth,
        midshipIndex,
        hullLength,
        stemToFirst,
        lastToStern,
        interpolation,
        lengths,
        spacings,
        constants,
    };

    const preset: PlankingPreset = {
        schemaVersion: PRESET_SCHEMA_VERSION,
        units: 'mm',
        generatedAt: typeof parsed.generatedAt === 'string' ? parsed.generatedAt : '',
        frameCount: n,
        plankWidth,
        midshipIndex,
        hullLength,
        stemToFirst,
        lastToStern,
        interpolation,
        constants,
        frames: [...measured.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([index, length]) => ({ index, length })),
        spacings: [...entered.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([index, value]) => ({ index, value })),
    };

    return { ok: true, state, preset };
}
