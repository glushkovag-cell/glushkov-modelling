/**
 * Состояние формы калькулятора и его преобразование во вход ядра.
 *
 * Чистые функции без DOM. Состояние хранит только введённые значения:
 * null — значение не введено и рассчитывается ядром. Длины шпангоутов
 * индексируются с 0 (шпангоут 1 — элемент 0), расстояния — n − 1 элементов.
 */

import { DEFAULTS } from './constants.ts';
import type { InterpolationMethod, PlankingConstants, PlankingInput } from './types.ts';

export const MIN_FRAMES = 3;
export const MAX_FRAMES = 60;

export interface PlankingFormState {
    frameCount: number;
    plankWidth: number | null;
    midshipIndex: number;
    hullLength: number | null;
    /** Расстояние от форштевня до первого шпангоута; null — по умолчанию. */
    stemToFirst: number | null;
    /** Расстояние от последнего шпангоута до ахтерштевня; null — 0. */
    lastToStern: number | null;
    interpolation: InterpolationMethod;
    /** n значений; null — интерполяция. */
    lengths: Array<number | null>;
    /** n − 1 значений; null — расчётное расстояние. */
    spacings: Array<number | null>;
    constants: PlankingConstants;
}

/** Номер миделя по умолчанию — средний шпангоут. */
export function defaultMidship(frameCount: number): number {
    return Math.max(2, Math.min(frameCount - 1, Math.round((frameCount + 1) / 2)));
}

/** Пример при первом открытии: 11 шпангоутов, рейка 5 мм. */
export function exampleState(): PlankingFormState {
    const frameCount = 11;
    const lengths: Array<number | null> = new Array(frameCount).fill(null);
    lengths[0] = 62;
    lengths[5] = 88;
    lengths[10] = 70;
    return {
        frameCount,
        plankWidth: 5,
        midshipIndex: 6,
        hullLength: null,
        stemToFirst: null,
        lastToStern: null,
        interpolation: 'pchip',
        lengths,
        spacings: new Array(frameCount - 1).fill(null),
        constants: { ...DEFAULTS },
    };
}

/**
 * Разбор числа из поля ввода. Принимает запятую как десятичный разделитель.
 * Пустая строка — null; нечисловой ввод — NaN (ядро сообщит об ошибке).
 */
export function parseNumber(raw: string): number | null {
    const text = raw.trim().replace(/\s+/g, '').replace(',', '.');
    if (text === '') return null;
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(text)) return Number.NaN;
    return Number(text);
}

export interface ResizeResult {
    state: PlankingFormState;
    /** Сколько введённых длин отброшено. */
    discardedLengths: number;
    /** Сколько введённых расстояний отброшено. */
    discardedSpacings: number;
}

/**
 * Изменение числа шпангоутов.
 *
 * Первый и последний шпангоуты остаются крайними: длина последнего
 * переносится на новый последний номер. Промежуточные длины и введённые
 * расстояния сохраняются по номерам, лишние отбрасываются. Мидель
 * сохраняется, если остаётся промежуточным, иначе ставится в середину.
 */
export function resizeFrames(state: PlankingFormState, requested: number): ResizeResult {
    const n = Math.max(MIN_FRAMES, Math.min(MAX_FRAMES, Math.round(requested)));
    const oldN = state.frameCount;
    if (n === oldN) return { state, discardedLengths: 0, discardedSpacings: 0 };

    const oldLast = state.lengths[oldN - 1] ?? null;
    const lengths: Array<number | null> = new Array(n).fill(null);
    lengths[0] = state.lengths[0] ?? null;
    let discardedLengths = 0;
    for (let i = 1; i < oldN - 1; i += 1) {
        const v = state.lengths[i] ?? null;
        if (i < n - 1) lengths[i] = v;
        else if (v !== null) discardedLengths += 1;
    }
    lengths[n - 1] = oldLast;

    const spacings: Array<number | null> = new Array(n - 1).fill(null);
    let discardedSpacings = 0;
    state.spacings.forEach((v, j) => {
        if (j < n - 1) spacings[j] = v;
        else if (v !== null) discardedSpacings += 1;
    });

    let midshipIndex = state.midshipIndex;
    if (midshipIndex < 2 || midshipIndex > n - 1) {
        const oldMid = state.lengths[state.midshipIndex - 1] ?? null;
        midshipIndex = defaultMidship(n);
        // Замер миделя переносится вместе с ним, если на новом месте пусто.
        if (oldMid !== null && lengths[midshipIndex - 1] === null) {
            lengths[midshipIndex - 1] = oldMid;
            discardedLengths = Math.max(0, discardedLengths - 1);
        }
    }

    return {
        state: { ...state, frameCount: n, lengths, spacings, midshipIndex },
        discardedLengths,
        discardedSpacings,
    };
}

/** Установка длины у шпангоута (1-based). null — вернуть интерполяцию. */
export function setLength(state: PlankingFormState, index: number, value: number | null): PlankingFormState {
    if (index < 1 || index > state.frameCount) return state;
    const lengths = state.lengths.slice();
    lengths[index - 1] = value;
    return { ...state, lengths };
}

/** Установка расстояния между шпангоутами index и index + 1. null — расчётное. */
export function setSpacing(state: PlankingFormState, index: number, value: number | null): PlankingFormState {
    if (index < 1 || index > state.frameCount - 1) return state;
    const spacings = state.spacings.slice();
    spacings[index - 1] = value;
    return { ...state, spacings };
}

/**
 * Перенос миделя на другой шпангоут. Замер старого миделя остаётся на месте
 * как обычная опорная точка.
 */
export function setMidship(state: PlankingFormState, index: number): PlankingFormState {
    if (!Number.isInteger(index) || index < 2 || index > state.frameCount - 1) return state;
    return { ...state, midshipIndex: index };
}

/** Сброс всех введённых расстояний: шпангоуты снова расставлены равномерно. */
export function clearSpacings(state: PlankingFormState): PlankingFormState {
    return { ...state, spacings: new Array(state.frameCount - 1).fill(null) };
}

export function enteredSpacingCount(state: PlankingFormState): number {
    return state.spacings.filter((v) => v !== null).length;
}

/** Вход ядра. Незаполненная ширина рейки передаётся как NaN — ядро вернёт ошибку поля. */
export function toInput(state: PlankingFormState): PlankingInput {
    const measurements = state.lengths.flatMap((length, i) =>
        length === null ? [] : [{ index: i + 1, length }],
    );
    return {
        frameCount: state.frameCount,
        plankWidth: state.plankWidth ?? Number.NaN,
        midshipIndex: state.midshipIndex,
        measurements,
        spacings: state.spacings.slice(),
        hullLength: state.hullLength,
        stemToFirst: state.stemToFirst,
        lastToStern: state.lastToStern,
        interpolation: state.interpolation,
        constants: { ...state.constants },
    };
}
