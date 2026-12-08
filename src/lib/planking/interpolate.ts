/**
 * Интерполяция длины вдоль шпангоута L(x) по опорным точкам.
 *
 * Основной метод — монотонная кубическая PCHIP (Fritsch–Carlson, концевые
 * производные по трёхточечной формуле, как в SciPy PchipInterpolator). Она
 * проходит через опорные точки, не выходит за их диапазон на каждом участке
 * и сохраняет максимум в опорной точке миделя.
 *
 * Запасной вариант — парабола Лагранжа ровно по трём точкам. Она гладкая,
 * но может превысить значение на миделе.
 */

export interface Point {
    x: number;
    y: number;
}

function sign(v: number): number {
    return v > 0 ? 1 : v < 0 ? -1 : 0;
}

function endSlope(h0: number, h1: number, d0: number, d1: number): number {
    const m = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
    if (sign(m) !== sign(d0)) return 0;
    if (sign(d0) !== sign(d1) && Math.abs(m) > Math.abs(3 * d0)) return 3 * d0;
    return m;
}

/** Строит функцию PCHIP. Точки должны идти по возрастанию x, минимум две. */
export function pchip(points: readonly Point[]): (x: number) => number {
    const n = points.length;
    if (n < 2) throw new RangeError('PCHIP requires at least two points');
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    for (let i = 1; i < n; i += 1) {
        if (!(xs[i]! > xs[i - 1]!)) throw new RangeError('x must be strictly increasing');
    }

    const h: number[] = [];
    const d: number[] = [];
    for (let i = 0; i < n - 1; i += 1) {
        h.push(xs[i + 1]! - xs[i]!);
        d.push((ys[i + 1]! - ys[i]!) / h[i]!);
    }

    const m = new Array<number>(n).fill(0);
    if (n === 2) {
        m[0] = d[0]!;
        m[1] = d[0]!;
    } else {
        for (let i = 1; i < n - 1; i += 1) {
            const dl = d[i - 1]!;
            const dr = d[i]!;
            if (sign(dl) * sign(dr) <= 0) {
                m[i] = 0;
            } else {
                // Взвешенное гармоническое среднее Fritsch–Butland.
                const w1 = 2 * h[i]! + h[i - 1]!;
                const w2 = h[i]! + 2 * h[i - 1]!;
                m[i] = (w1 + w2) / (w1 / dl + w2 / dr);
            }
        }
        m[0] = endSlope(h[0]!, h[1]!, d[0]!, d[1]!);
        m[n - 1] = endSlope(h[n - 2]!, h[n - 3]!, d[n - 2]!, d[n - 3]!);
    }

    return (x: number): number => {
        let k = 0;
        if (x >= xs[n - 1]!) k = n - 2;
        else while (k < n - 2 && x > xs[k + 1]!) k += 1;
        const hk = h[k]!;
        const t = (x - xs[k]!) / hk;
        const t2 = t * t;
        const t3 = t2 * t;
        return (
            (2 * t3 - 3 * t2 + 1) * ys[k]! +
            (t3 - 2 * t2 + t) * hk * m[k]! +
            (-2 * t3 + 3 * t2) * ys[k + 1]! +
            (t3 - t2) * hk * m[k + 1]!
        );
    };
}

/** Парабола Лагранжа ровно по трём точкам. */
export function parabola(points: readonly Point[]): (x: number) => number {
    if (points.length !== 3) throw new RangeError('Parabola requires exactly three points');
    const [p0, p1, p2] = points as [Point, Point, Point];
    if (!(p0.x < p1.x && p1.x < p2.x)) throw new RangeError('x must be strictly increasing');
    return (x: number): number =>
        (p0.y * ((x - p1.x) * (x - p2.x))) / ((p0.x - p1.x) * (p0.x - p2.x)) +
        (p1.y * ((x - p0.x) * (x - p2.x))) / ((p1.x - p0.x) * (p1.x - p2.x)) +
        (p2.y * ((x - p0.x) * (x - p1.x))) / ((p2.x - p0.x) * (p2.x - p1.x));
}
