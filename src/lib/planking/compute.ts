/**
 * Расчёт сужения реек обшивки по шпангоутам.
 *
 * 1. Число реек на борт: N = ceil(L_mid / w).
 * 2. Ширина рейки у шпангоута i: w_i = L_i / N.
 * 3. Сужение верхней кромки: t_i = w − w_i.
 *
 * Если w_i > w, N реек не закрывают обвод — нужны вставки (stealers).
 * Если w_i < minWidth, предлагается выпустить часть реек (drop-planks).
 *
 * Недостающие L_i интерполируются по опорным точкам: первый и последний
 * шпангоуты, мидель и любые другие измеренные шпангоуты. Константы корпуса
 * используются только для оценки длины корпуса и эскиза сечений.
 */

import { DEFAULTS } from './constants.ts';
import { parabola, pchip, type Point } from './interpolate.ts';
import type {
    FrameResult,
    HullLengthSource,
    InterpolationMethod,
    PlankingConstants,
    PlankingInput,
    PlankingIssue,
    PlankingResult,
    SectionEstimate,
} from './types.ts';

/** Допуск сравнения, мм. Защищает ceil и сравнения от ошибок округления. */
const EPS = 1e-9;

/** Расхождение введённой длины корпуса и суммы шагов, при котором выдаётся предупреждение. */
const HULL_MISMATCH_TOLERANCE = 0.005;

function isPositive(v: unknown): v is number {
    return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function isIndex(v: unknown): v is number {
    return typeof v === 'number' && Number.isInteger(v);
}

export function resolveConstants(overrides?: Partial<PlankingConstants>): PlankingConstants {
    return { ...DEFAULTS, ...(overrides ?? {}) };
}

/** Оценка расстояния от первого до последнего шпангоута: k_h · G, G = L_mid. */
export function estimateHullLength(midshipLength: number, constants: PlankingConstants): number {
    return constants.kH * midshipLength;
}

/** Оценка ширины по палубе и высоты шпангоута по длине вдоль борта. */
export function estimateSection(length: number, constants: PlankingConstants): SectionEstimate {
    return { beam: constants.a * length, depth: constants.b * length };
}

/** Положения шпангоутов вдоль киля, x_1 = 0. */
export function framePositions(frameCount: number, spacing: PlankingInput['spacing'], hullLength: number): number[] {
    if (spacing.mode === 'manual') {
        const xs = [0];
        for (const s of spacing.spacings) xs.push(xs[xs.length - 1]! + s);
        return xs;
    }
    const step = hullLength / (frameCount - 1);
    return Array.from({ length: frameCount }, (_, i) => i * step);
}

/** Проверка входных данных. Возвращает все найденные ошибки. */
export function validate(input: PlankingInput): PlankingIssue[] {
    const issues: PlankingIssue[] = [];
    const error = (code: PlankingIssue['code'], message: string, extra: Partial<PlankingIssue> = {}) =>
        issues.push({ severity: 'error', code, message, ...extra });

    const n = input.frameCount;
    const nValid = isIndex(n) && n >= 3;
    if (!nValid) error('frame_count_invalid', 'Number of frames must be an integer of at least 3.', { field: 'frameCount' });

    if (!isPositive(input.plankWidth)) {
        error('plank_width_invalid', 'Plank width must be a positive number.', { field: 'plankWidth' });
    }

    const m = input.midshipIndex;
    const mValid = nValid && isIndex(m) && m > 1 && m < n;
    if (nValid && !mValid) {
        error('midship_index_invalid', `Midship frame must be between 2 and ${n - 1}.`, { field: 'midshipIndex' });
    }

    const seen = new Set<number>();
    for (const item of input.measurements) {
        if (!isIndex(item.index) || (nValid && (item.index < 1 || item.index > n))) {
            error('measurement_index_invalid', `Frame ${String(item.index)} does not exist.`, {
                field: 'measurements',
                frameIndex: item.index,
            });
            continue;
        }
        if (seen.has(item.index)) {
            error('measurement_duplicate', `Frame ${item.index} is measured more than once.`, {
                field: 'measurements',
                frameIndex: item.index,
            });
            continue;
        }
        seen.add(item.index);
        if (!isPositive(item.length)) {
            error('measurement_invalid', `Length at frame ${item.index} must be a positive number.`, {
                field: 'measurements',
                frameIndex: item.index,
            });
        }
    }

    if (nValid) {
        const anchors: Array<[number, string]> = [
            [1, 'first frame'],
            [n, 'last frame'],
        ];
        if (mValid) anchors.push([m, 'midship frame']);
        for (const [index, label] of anchors) {
            if (!seen.has(index)) {
                error('anchor_missing', `Length at the ${label} (${index}) is required.`, {
                    field: 'measurements',
                    frameIndex: index,
                });
            }
        }
    }

    if (input.spacing.mode === 'manual') {
        const spacings = input.spacing.spacings;
        if (nValid && spacings.length !== n - 1) {
            error('spacing_count_mismatch', `Manual spacing needs ${n - 1} values, got ${spacings.length}.`, {
                field: 'spacing',
            });
        }
        spacings.forEach((s, i) => {
            if (!isPositive(s)) {
                error('spacing_invalid', `Spacing between frames ${i + 1} and ${i + 2} must be positive.`, {
                    field: 'spacing',
                    frameIndex: i + 1,
                });
            }
        });
    }

    if (input.hullLength !== undefined && input.hullLength !== null && !isPositive(input.hullLength)) {
        error('hull_length_invalid', 'Hull length must be a positive number.', { field: 'hullLength' });
    }

    const constants = resolveConstants(input.constants);
    for (const key of ['kH', 'a', 'b', 'minWidth'] as const) {
        if (!isPositive(constants[key])) {
            error('constant_invalid', `Constant ${key} must be a positive number.`, { field: `constants.${key}` });
        }
    }

    return issues;
}

function emptyResult(
    input: PlankingInput,
    issues: PlankingIssue[],
    constants: PlankingConstants,
    interpolation: InterpolationMethod,
): PlankingResult {
    return {
        ok: false,
        issues,
        plankCount: 0,
        plankWidth: input.plankWidth,
        midshipIndex: input.midshipIndex,
        hullLength: 0,
        hullLengthSource: 'estimated',
        interpolation,
        constants,
        frames: [],
    };
}

/** Полный расчёт. При ошибках ввода возвращает ok = false и пустую таблицу. */
export function computePlanks(input: PlankingInput): PlankingResult {
    const constants = resolveConstants(input.constants);
    const requested: InterpolationMethod = input.interpolation ?? 'pchip';
    const issues = validate(input);
    if (issues.some((i) => i.severity === 'error')) {
        return emptyResult(input, issues, constants, requested);
    }

    const n = input.frameCount;
    const w = input.plankWidth;
    const measured = new Map(input.measurements.map((m) => [m.index, m.length]));
    const midLength = measured.get(input.midshipIndex)!;

    // Длина корпуса и её источник.
    let hullLength: number;
    let hullLengthSource: HullLengthSource;
    if (input.spacing.mode === 'manual') {
        hullLength = input.spacing.spacings.reduce((sum, s) => sum + s, 0);
        hullLengthSource = 'spacings';
        const entered = input.hullLength;
        if (isPositive(entered) && Math.abs(entered - hullLength) / hullLength > HULL_MISMATCH_TOLERANCE) {
            issues.push({
                severity: 'warning',
                code: 'hull_length_mismatch',
                message: `Entered hull length ${entered} mm differs from the sum of spacings ${hullLength} mm; spacings are used.`,
                field: 'hullLength',
            });
        }
    } else if (isPositive(input.hullLength)) {
        hullLength = input.hullLength;
        hullLengthSource = 'entered';
    } else {
        hullLength = estimateHullLength(midLength, constants);
        hullLengthSource = 'estimated';
        issues.push({
            severity: 'info',
            code: 'hull_length_estimated',
            message: 'Hull length is estimated from the midship length; it affects only the sketch.',
            field: 'hullLength',
        });
    }

    const xs = framePositions(n, input.spacing, hullLength);

    // Опорные точки и интерполяция.
    const anchors: Point[] = [...measured.entries()]
        .sort((p, q) => p[0] - q[0])
        .map(([index, length]) => ({ x: xs[index - 1]!, y: length }));

    let interpolation = requested;
    if (interpolation === 'parabola' && anchors.length !== 3) {
        interpolation = 'pchip';
        issues.push({
            severity: 'warning',
            code: 'parabola_fallback',
            message: 'A parabola needs exactly three measured frames; monotone cubic (PCHIP) is used instead.',
            field: 'interpolation',
        });
    }
    const curve = interpolation === 'parabola' ? parabola(anchors) : pchip(anchors);

    for (const [index, length] of measured) {
        if (index !== input.midshipIndex && length > midLength + EPS) {
            issues.push({
                severity: 'warning',
                code: 'midship_not_max',
                message: `Frame ${index} (${length} mm) is longer than the midship frame (${midLength} mm).`,
                frameIndex: index,
            });
        }
    }

    const plankCount = Math.ceil(midLength / w - EPS);

    const frames: FrameResult[] = [];
    for (let index = 1; index <= n; index += 1) {
        const x = xs[index - 1]!;
        const isMeasured = measured.has(index);
        const length = isMeasured ? measured.get(index)! : curve(x);
        if (!(length > 0)) {
            issues.push({
                severity: 'error',
                code: 'interpolated_nonpositive',
                message: `Interpolated length at frame ${index} is not positive; add a measurement nearby.`,
                frameIndex: index,
            });
            continue;
        }

        const width = length / plankCount;
        const taper = w - width;

        let stealer: FrameResult['stealer'] = null;
        if (width > w + EPS) {
            const excess = length - plankCount * w;
            stealer = { excess, count: Math.ceil(excess / w - EPS) };
            issues.push({
                severity: 'warning',
                code: 'stealer_required',
                message: `Frame ${index}: ${plankCount} planks leave ${excess.toFixed(2)} mm uncovered; fit ${stealer.count} stealer(s).`,
                frameIndex: index,
            });
        }

        let dropPlank: FrameResult['dropPlank'] = null;
        if (width < constants.minWidth - EPS) {
            const remaining = Math.max(1, Math.floor(length / constants.minWidth + EPS));
            const count = plankCount - remaining;
            if (count > 0) {
                dropPlank = { count, widthAfterDrop: length / remaining };
                issues.push({
                    severity: 'warning',
                    code: 'drop_plank_suggested',
                    message: `Frame ${index}: plank width ${width.toFixed(2)} mm is below ${constants.minWidth} mm; drop ${count} plank(s).`,
                    frameIndex: index,
                });
            }
        }

        frames.push({
            index,
            x,
            length,
            source: isMeasured ? 'measured' : 'interpolated',
            width,
            taper,
            section: estimateSection(length, constants),
            stealer,
            dropPlank,
        });
    }

    const ok = !issues.some((i) => i.severity === 'error');
    return {
        ok,
        issues,
        plankCount: ok ? plankCount : 0,
        plankWidth: w,
        midshipIndex: input.midshipIndex,
        hullLength,
        hullLengthSource,
        interpolation,
        constants,
        frames: ok ? frames : [],
    };
}
