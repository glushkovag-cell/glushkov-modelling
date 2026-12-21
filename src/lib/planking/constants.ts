/**
 * Константы корпуса и выборка, по которой они получены.
 *
 * Константы нужны только для оценки длины корпуса и эскиза борта; на расчёт
 * реек они не влияют.
 *
 * kH = 4,47 — среднее по выборке из пяти судов (HULL_SAMPLES). Здесь G —
 * полуобвод миделя, оценённый как 0,9 · (D + B / 2): коэффициент 0,9
 * учитывает скругление скулы.
 *
 * a = 1,65 и b = 0,47 — по разрезу миделя чертежа Pelig 1:32 (MarisStella,
 * лист 2), снятому с приложенных чертежей: ширина 550 px, глубина 155 px,
 * полуобвод по наружной обшивке ≈ 335 px, откуда B/G ≈ 1,64 и D/G ≈ 0,46.
 * У широкого и мелкого корпуса trabaccolo оценка 0,9 · (D + B/2) завышает
 * полуобвод, поэтому для эскиза взяты измеренные отношения.
 */

import type { PlankingConstants } from './types.ts';

/**
 * Версия алгоритма расчёта. Меняется, когда при тех же входах меняются
 * числа результата (формулы, интерполяция, правила расстановки). Её
 * сообщает API калькулятора (planking-calculator-worker) и MCP-сервер.
 */
export const PLANKING_ALGORITHM_VERSION = '1.0.0';

export interface HullSample {
    name: string;
    /** Длина по орудийной или верхней палубе, футы. */
    length: number;
    /** Ширина, футы. */
    beam: number;
    /** Глубина трюма, футы. */
    depth: number;
    /** Источник размеров (по исследованию в задаче трекера). */
    source: string;
}

export const HULL_SAMPLES: readonly HullSample[] = [
    {
        name: 'HMAV Bounty',
        length: 90.83,
        beam: 24.33,
        depth: 11.33,
        source: 'Wikipedia: HMS Bounty; USNI Proceedings, 1964',
    },
    {
        name: 'Minerva-class frigate',
        length: 141,
        beam: 38.83,
        depth: 13.83,
        source: 'Wikipedia: Minerva-class frigate',
    },
    {
        name: 'HMS Sylph (Albatross-class)',
        length: 96.17,
        beam: 30.67,
        depth: 12.75,
        source: 'Wikipedia: HMS Sylph (1795)',
    },
    {
        name: 'USS St. Louis (1828)',
        length: 127,
        beam: 33.75,
        depth: 15.5,
        source: 'NHHC DANFS: St. Louis',
    },
    {
        name: 'USS Jamestown (1844)',
        length: 157.5,
        beam: 35,
        depth: 16.17,
        source: 'Smithsonian Institution: USS Jamestown',
    },
];

/** Коэффициент скругления скулы в оценке полуобвода. */
export const GIRTH_ROUNDING = 0.9;

/** Оценка полуобвода миделя по ширине и глубине трюма. */
export function estimateHalfGirth(beam: number, depth: number): number {
    return GIRTH_ROUNDING * (depth + beam / 2);
}

export interface DerivedConstant {
    mean: number;
    /** Выборочное стандартное отклонение (n − 1). */
    sd: number;
}

function stats(values: number[]): DerivedConstant {
    const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
    const variance =
        values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1);
    return { mean, sd: Math.sqrt(variance) };
}

/** Пересчёт констант по выборке. Используется тестом, сверяющим DEFAULTS. */
export function deriveConstants(samples: readonly HullSample[] = HULL_SAMPLES): {
    kH: DerivedConstant;
    a: DerivedConstant;
    b: DerivedConstant;
} {
    const girths = samples.map((s) => estimateHalfGirth(s.beam, s.depth));
    return {
        kH: stats(samples.map((s, i) => s.length / girths[i]!)),
        a: stats(samples.map((s, i) => s.beam / girths[i]!)),
        b: stats(samples.map((s, i) => s.depth / girths[i]!)),
    };
}

export const DEFAULTS: Readonly<PlankingConstants> = Object.freeze({
    kH: 4.47,
    a: 1.65,
    b: 0.47,
    minWidth: 2,
});
