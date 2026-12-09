/**
 * Геометрия SVG-визуализации калькулятора ширины планки.
 *
 * Чистые функции без DOM: отображение модели в пиксели, выборка кривой,
 * кромка планки и линии раскладки. Рендеринг и взаимодействие —
 * src/scripts/plankingChart.ts. Все длины — в миллиметрах модели.
 */

import { parabola, pchip, type Point } from './interpolate.ts';
import type { FrameResult, PlankingResult } from './types.ts';

export interface Sample {
    x: number;
    y: number;
}

/** Ось с круглым шагом делений. */
export interface Axis {
    min: number;
    max: number;
    step: number;
    ticks: number[];
}

/** Участок, где N реек полной ширины не закрывают обвод. */
export interface StealerRegion {
    /** Первый шпангоут участка, 1-based. */
    from: number;
    /** Последний шпангоут участка, 1-based. */
    to: number;
    /** Наибольшая незакрытая ширина, мм. */
    excess: number;
}

/** Округление координаты для вывода в SVG. */
export function svgNumber(value: number): string {
    if (!Number.isFinite(value)) return '0';
    const rounded = Math.round(value * 100) / 100;
    return String(Object.is(rounded, -0) ? 0 : rounded);
}

/** Округление значения деления, чтобы 0.3 не превращалось в 0.30000000000000004. */
function clean(value: number): number {
    return Number(value.toPrecision(12));
}

/** «Круглый» шаг делений: 1, 2, 2.5 или 5 на нужном порядке. */
export function niceStep(raw: number): number {
    if (!(raw > 0) || !Number.isFinite(raw)) return 1;
    const exponent = Math.floor(Math.log10(raw));
    const magnitude = 10 ** exponent;
    const norm = raw / magnitude;
    const multiplier = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
    return clean(multiplier * magnitude);
}

/**
 * Ось, покрывающая диапазон круглыми делениями.
 * target — желаемое число промежутков между делениями.
 */
export function niceAxis(min: number, max: number, target = 4): Axis {
    const low = Number.isFinite(min) ? min : 0;
    let high = Number.isFinite(max) ? max : 1;
    if (!(high > low)) high = low + 1;
    const step = niceStep((high - low) / Math.max(1, target));
    const start = clean(Math.floor(low / step + 1e-9) * step);
    const end = clean(Math.ceil(high / step - 1e-9) * step);
    const ticks: number[] = [];
    for (let i = 0; start + i * step <= end + step * 1e-9; i += 1) ticks.push(clean(start + i * step));
    return { min: start, max: end, step, ticks };
}

/** Линейное отображение значений домена в диапазон. */
export function linearMap(d0: number, d1: number, r0: number, r1: number): (value: number) => number {
    const span = d1 - d0 || 1;
    return (value) => r0 + ((value - d0) / span) * (r1 - r0);
}

/** Обратное отображение: пиксель → значение домена. */
export function inverseLinearMap(d0: number, d1: number, r0: number, r1: number): (pixel: number) => number {
    const span = r1 - r0 || 1;
    return (pixel) => d0 + ((pixel - r0) / span) * (d1 - d0);
}

/**
 * Функция L(x) по результату ядра: те же опорные точки (измеренные
 * шпангоуты) и тот же метод интерполяции. Если опорных точек меньше двух,
 * кривая строится по всем шпангоутам.
 */
export function curveOf(result: PlankingResult): (x: number) => number {
    const measured: Point[] = result.frames
        .filter((frame) => frame.source === 'measured')
        .map((frame) => ({ x: frame.x, y: frame.length }));
    const points = measured.length >= 2 ? measured : result.frames.map((frame) => ({ x: frame.x, y: frame.length }));
    if (points.length < 2) {
        const value = result.frames[0]?.length ?? result.plankWidth;
        return () => value;
    }
    if (result.interpolation === 'parabola' && points.length === 3) return parabola(points);
    return pchip(points);
}

/**
 * Обвод корпуса по обязательным точкам.
 *
 * Обязательные точки — форштевень и/или ахтерштевень (если зазоры больше
 * нуля), первый и последний шпангоуты и мидель. Сначала по ним строится
 * кривая PCHIP, затем из остальных замеров остаются только 50 % ближайших
 * к ней — остальные считаются выбросами и отбрасываются (не больше половины
 * точек). Итоговая кривая — PCHIP по обязательным и оставшимся точкам: она
 * проходит через них и не выходит за их диапазон, поэтому короткий носовой
 * зазор не даёт горба. Обязательные точки входят в набор всегда.
 */
export function fairHullCurve(
    points: readonly Point[],
    options: { mandatory?: readonly Point[]; keepRatio?: number } = {},
): (x: number) => number {
    const sorted = [...points].sort((a, b) => a.x - b.x);
    if (sorted.length < 5 && !(options.mandatory && options.mandatory.length >= 2)) return pchip(sorted);
    const mandatory = (options.mandatory ?? [sorted[0]!, sorted[sorted.length - 1]!])
        .slice()
        .sort((a, b) => a.x - b.x)
        .filter((point, index, list) => index === 0 || point.x > list[index - 1]!.x);
    if (mandatory.length < 2) return pchip(sorted);
    const mandatoryX = new Set(mandatory.map((point) => point.x));
    // Первая кривая — монотонный PCHIP по обязательным точкам: он не даёт
    // выбросов за пределы опорных значений. B-сплайн здесь перелетал при
    // коротком носовом зазоре (20 мм) и давал горб над миделем.
    const base = pchip(mandatory);
    const rest = sorted.filter((point) => !mandatoryX.has(point.x));
    const ratio = Math.min(1, Math.max(0, options.keepRatio ?? 0.5));
    const keep = Math.max(0, Math.ceil(rest.length * ratio));
    const nearest = rest
        .map((point) => ({ point, deviation: Math.abs(base(point.x) - point.y) }))
        .sort((a, b) => a.deviation - b.deviation)
        .slice(0, keep)
        .map((entry) => entry.point);
    const kept = [...mandatory, ...nearest].sort((a, b) => a.x - b.x);
    // Итоговая кривая — PCHIP по оставшимся точкам: проходит через них,
    // но не выходит за их диапазон, поэтому горбов не возникает.
    return pchip(kept);
}

/** Равномерная выборка функции на отрезке, включая концы. */
export function sampleCurve(
    curve: (x: number) => number,
    from: number,
    to: number,
    count = 160,
): Sample[] {
    const n = Math.max(2, Math.min(600, Math.round(count)));
    const span = to - from;
    return Array.from({ length: n }, (_, i) => {
        const x = from + (span * i) / (n - 1);
        return { x, y: curve(x) };
    });
}

/**
 * Обвод корпуса для шаблона и раскладки: на форштевне и ахтерштевне обвод
 * сходится в точку (полуобвод 0), поэтому кромка планки в зазорах плавно
 * сходит к нулю, а не идёт по ширине крайнего шпангоута.
 */
export function hullGirthCurve(result: PlankingResult): (x: number) => number {
    const points = [
        ...(result.stemGap > 0 ? [{ x: 0, y: 0 }] : []),
        ...result.frames.map((frame) => ({ x: frame.x, y: frame.length })),
        ...(result.sternGap > 0 ? [{ x: result.hullExtent, y: 0 }] : []),
    ];
    return pchip(points);
}

/** Путь по точкам в координатах SVG. */
export function pathOf(points: readonly Sample[], close = false): string {
    if (points.length === 0) return '';
    const parts = points.map((point, i) => `${i === 0 ? 'M' : 'L'}${svgNumber(point.x)} ${svgNumber(point.y)}`);
    return `${parts.join(' ')}${close ? ' Z' : ''}`;
}

/** Замкнутая полоса между двумя кромками одинаковой длины. */
export function ribbonPath(top: readonly Sample[], bottom: readonly Sample[]): string {
    if (top.length === 0) return '';
    const upper = top.map(
        (point, i) => `${i === 0 ? 'M' : 'L'}${svgNumber(point.x)} ${svgNumber(point.y)}`,
    );
    const lower = [...bottom]
        .reverse()
        .map((point) => `L${svgNumber(point.x)} ${svgNumber(point.y)}`);
    return `${upper.join(' ')} ${lower.join(' ')} Z`;
}

/** Кромка планки: w(x) = L(x) / N, мм от нижней (килевой) кромки. */
export function plankEdge(
    result: PlankingResult,
    curve: (x: number) => number,
    count = 160,
): Sample[] {
    const planks = result.plankCount;
    return sampleCurve(curve, 0, result.hullExtent, count).map((point) => ({
        x: point.x,
        y: point.y / planks,
    }));
}

/**
 * Уровни швов раскладки: j = 1…N−1 (j = 0 — киль, j = N — верхняя линия).
 * При большом N прореживаются, иначе линии сливаются.
 */
export function seamLevels(plankCount: number, maxLines = 40): number[] {
    if (plankCount <= 1) return [];
    const step = Math.max(1, Math.ceil(plankCount / Math.max(1, maxLines)));
    const levels: number[] = [];
    for (let level = step; level < plankCount; level += step) levels.push(level);
    return levels;
}

/** Линии швов раскладки: y_j(x) = j · L(x) / N. */
export function seamCurves(
    result: PlankingResult,
    curve: (x: number) => number,
    count = 160,
    maxLines = 40,
): Array<{ level: number; points: Sample[] }> {
    const planks = result.plankCount;
    if (!(planks > 0)) return [];
    const base = sampleCurve(curve, 0, result.hullExtent, count);
    return seamLevels(planks, maxLines).map((level) => ({
        level,
        points: base.map((point) => ({ x: point.x, y: (point.y * level) / planks })),
    }));
}

/** Группировка шпангоутов с нехваткой ширины в непрерывные участки. */
export function stealerRegions(frames: readonly FrameResult[]): StealerRegion[] {
    const regions: StealerRegion[] = [];
    let current: StealerRegion | null = null;
    for (const frame of frames) {
        if (frame.stealer) {
            if (current) {
                current.to = frame.index;
                current.excess = Math.max(current.excess, frame.stealer.excess);
            } else {
                current = { from: frame.index, to: frame.index, excess: frame.stealer.excess };
                regions.push(current);
            }
        } else {
            current = null;
        }
    }
    return regions;
}

/** Ближайший шпангоут к положению x (мм). Null, если шпангоутов нет. */
export function nearestFrameIndex(frames: readonly { index: number; x: number }[], x: number): number | null {
    let best: number | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const frame of frames) {
        const distance = Math.abs(frame.x - x);
        if (distance < bestDistance) {
            bestDistance = distance;
            best = frame.index;
        }
    }
    return best;
}

/** Через сколько шпангоутов подписывать ось, чтобы подписи не слипались. */
export function labelStride(count: number, width: number, minGap = 26): number {
    if (count <= 1 || !(width > 0)) return 1;
    const step = width / (count - 1);
    return Math.max(1, Math.ceil(minGap / step));
}
