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
 * Сглаживающая (fair) кривая по точкам: кубический B-сплайн, подобранный
 * методом наименьших квадратов. В отличие от PCHIP не проходит точно через
 * каждую точку, а даёт плавное очертание корпуса; используется только для
 * рисования верхней диаграммы. При малом числе точек вырождается в PCHIP.
 */
export function fairCurve(points: readonly Point[], controlPoints?: number): (x: number) => number {
    const n = points.length;
    const p = 3;
    if (n < 4) return pchip(points);
    if (n === 4) return pchip(points);
    const count = Math.max(4, Math.min(9, controlPoints ?? Math.round(n / 2) + 1));
    if (count >= n) return pchip(points);

    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const x0 = xs[0]!;
    const x1 = xs[n - 1]!;
    if (!(x1 > x0)) return pchip(points);

    const interior = count - p - 1;
    const knots: number[] = new Array(count + p + 1).fill(x0);
    for (let j = 1; j <= interior; j += 1) {
        knots[p + j] = x0 + ((x1 - x0) * j) / (interior + 1);
    }
    for (let i = count; i <= count + p; i += 1) knots[i] = x1;

    const basis = (i: number, x: number): number => {
        const rec = (index: number, degree: number): number => {
            if (degree === 0) return knots[index]! <= x && x < knots[index + 1]! ? 1 : 0;
            let left = 0;
            let right = 0;
            const d1 = knots[index + degree]! - knots[index]!;
            const d2 = knots[index + degree + 1]! - knots[index + 1]!;
            if (d1 > 0) left = ((x - knots[index]!) / d1) * rec(index, degree - 1);
            if (d2 > 0) right = ((knots[index + degree + 1]! - x) / d2) * rec(index + 1, degree - 1);
            return left + right;
        };
        return rec(i, p);
    };

    // В правом конце базисные функции полуоткрытые; берём предел чуть левее.
    const end = x1 - (x1 - x0) * 1e-9;
    const sampleX = xs.map((x) => Math.min(x, end));
    const design = sampleX.map((x) => Array.from({ length: count }, (_, i) => basis(i, x)));
    const normal: number[][] = Array.from({ length: count }, () => new Array<number>(count).fill(0));
    const rhs = new Array<number>(count).fill(0);
    for (let row = 0; row < n; row += 1) {
        for (let i = 0; i < count; i += 1) {
            const value = design[row]![i]!;
            rhs[i] += value * ys[row]!;
            for (let j = 0; j < count; j += 1) normal[i]![j] += value * design[row]![j]!;
        }
    }
    const trace = normal.reduce((sum, row, i) => sum + row[i]!, 0);
    for (let i = 0; i < count; i += 1) normal[i]![i] += trace * 1e-9;

    // Гауссово исключение с выбором ведущего элемента.
    const size = count;
    for (let i = 0; i < size; i += 1) {
        let pivot = i;
        for (let row = i + 1; row < size; row += 1) {
            if (Math.abs(normal[row]![i]!) > Math.abs(normal[pivot]![i]!)) pivot = row;
        }
        [normal[i], normal[pivot]] = [normal[pivot]!, normal[i]!];
        [rhs[i], rhs[pivot]] = [rhs[pivot]!, rhs[i]!];
        const divisor = normal[i]![i] || 1e-12;
        for (let col = i; col < size; col += 1) normal[i]![col] /= divisor;
        rhs[i] = rhs[i]! / divisor;
        for (let row = 0; row < size; row += 1) {
            if (row === i) continue;
            const factor = normal[row]![i]!;
            if (factor === 0) continue;
            for (let col = i; col < size; col += 1) normal[row]![col] -= factor * normal[i]![col]!;
            rhs[row] = rhs[row]! - factor * rhs[i]!;
        }
    }

    const coefficients = rhs;
    if (coefficients.some((value) => !Number.isFinite(value))) return pchip(points);
    return (x: number): number => {
        const value = Math.min(x, end);
        let sum = 0;
        for (let i = 0; i < count; i += 1) sum += coefficients[i]! * basis(i, value);
        return sum;
    };
}

/**
 * Обвод корпуса по трём обязательным точкам (крайние шпангоуты и мидель).
 *
 * Сначала строится кривая по трём обязательным точкам, затем из остальных
 * замеров остаются только 50 % ближайших к ней — остальные считаются
 * выбросами и отбрасываются (не больше половины точек). По этому набору
 * кривая подбирается заново. Обязательные точки входят в набор всегда.
 */
export function fairHullCurve(
    points: readonly Point[],
    options: { mandatory?: readonly Point[]; keepRatio?: number } = {},
): (x: number) => number {
    const sorted = [...points].sort((a, b) => a.x - b.x);
    if (sorted.length < 5 && !(options.mandatory && options.mandatory.length >= 2)) return fairCurve(sorted);
    const mandatory = (options.mandatory ?? [sorted[0]!, sorted[sorted.length - 1]!])
        .slice()
        .sort((a, b) => a.x - b.x)
        .filter((point, index, list) => index === 0 || point.x > list[index - 1]!.x);
    if (mandatory.length < 2) return fairCurve(sorted);
    const mandatoryX = new Set(mandatory.map((point) => point.x));
    const base = fairCurve(mandatory);
    const rest = sorted.filter((point) => !mandatoryX.has(point.x));
    const ratio = Math.min(1, Math.max(0, options.keepRatio ?? 0.5));
    const keep = Math.max(0, Math.ceil(rest.length * ratio));
    const nearest = rest
        .map((point) => ({ point, deviation: Math.abs(base(point.x) - point.y) }))
        .sort((a, b) => a.deviation - b.deviation)
        .slice(0, keep)
        .map((entry) => entry.point);
    const kept = [...mandatory, ...nearest].sort((a, b) => a.x - b.x);
    return fairCurve(kept);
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
 * Обвод корпуса для шаблона и раскладки: за крайними шпангоутами обвод
 * не продолжается — кромка идёт по ширине крайнего шпангоута, пока не
 * закончится носовой или кормовой зазор.
 */
export function hullGirthCurve(result: PlankingResult): (x: number) => number {
    const curve = curveOf(result);
    const first = result.frames[0];
    const last = result.frames[result.frames.length - 1];
    if (!first || !last) return curve;
    return (x) => (x <= first.x ? first.length : x >= last.x ? last.length : curve(x));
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
