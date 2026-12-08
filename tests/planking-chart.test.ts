import test from 'node:test';
import assert from 'node:assert/strict';

import {
    curveOf,
    fairCurve,
    inverseLinearMap,
    fairHullCurve,
    labelStride,
    linearMap,
    nearestFrameIndex,
    niceAxis,
    niceStep,
    pathOf,
    plankEdge,
    ribbonPath,
    sampleCurve,
    seamCurves,
    seamLevels,
    stealerRegions,
    svgNumber,
} from '../src/lib/planking/chart.ts';
import { computePlanks } from '../src/lib/planking/compute.ts';
import { exampleState, toInput } from '../src/lib/planking/state.ts';
import type { PlankingInput } from '../src/lib/planking/types.ts';

const EPS = 1e-6;

function exampleResult() {
    return computePlanks(toInput(exampleState()));
}

test('nice steps use 1, 2, 2.5 and 5 on any order of magnitude', () => {
    assert.equal(niceStep(6.5), 10);
    assert.equal(niceStep(2.3), 2.5);
    assert.equal(niceStep(1.4), 2);
    assert.equal(niceStep(0.14), 0.2);
    assert.equal(niceStep(0.9), 1);
});

test('niceAxis covers the range with round ticks', () => {
    const axis = niceAxis(0, 95, 4);
    assert.equal(axis.min, 0);
    assert.equal(axis.max, 100);
    assert.equal(axis.step, 25);
    assert.deepEqual(axis.ticks, [0, 25, 50, 75, 100]);

    const metres = niceAxis(0, 5.6, 4);
    assert.deepEqual(metres.ticks, [0, 2, 4, 6]);
});

test('niceAxis handles a zero and a reversed range', () => {
    assert.deepEqual(niceAxis(0, 0, 4).ticks, [0, 0.25, 0.5, 0.75, 1]);
    assert.equal(niceAxis(5, 5, 4).max > 5, true);
    assert.equal(niceAxis(10, 2, 4).max > 10, true);
});

test('linear maps are inverse to each other', () => {
    const map = linearMap(0, 100, 40, 640);
    const back = inverseLinearMap(0, 100, 40, 640);
    assert.equal(map(0), 40);
    assert.equal(map(100), 640);
    for (const value of [0, 12.5, 50, 99.9]) {
        assert.ok(Math.abs(back(map(value)) - value) < EPS);
    }
    // Нулевой диапазон не даёт NaN.
    assert.ok(Number.isFinite(linearMap(0, 0, 0, 10)(5)));
});

test('the curve passes through every frame', () => {
    const result = exampleResult();
    assert.equal(result.ok, true);
    const curve = curveOf(result);
    for (const frame of result.frames) {
        assert.ok(Math.abs(curve(frame.x) - frame.length) < 1e-6, `frame ${frame.index}`);
    }
});

test('sampling includes both ends and the requested number of points', () => {
    const samples = sampleCurve((x) => x * 2, 3, 10, 8);
    assert.equal(samples.length, 8);
    assert.equal(samples[0]!.x, 3);
    assert.equal(samples[7]!.x, 10);
    assert.equal(samples[0]!.y, 6);
    assert.equal(samples[7]!.y, 20);
});

test('paths are closed and free of NaN', () => {
    const samples = [
        { x: 0, y: 0 },
        { x: 10, y: 5 },
        { x: 20, y: 0 },
    ];
    assert.equal(pathOf(samples), 'M0 0 L10 5 L20 0');
    assert.equal(pathOf(samples, true).endsWith(' Z'), true);
    assert.equal(ribbonPath(samples, samples.map((point) => ({ x: point.x, y: 40 }))).includes('NaN'), false);
    assert.equal(svgNumber(-0.001), '0');
    assert.equal(svgNumber(12.345), '12.35');
});

test('the plank edge follows the core widths', () => {
    const result = exampleResult();
    const edge = plankEdge(result, curveOf(result), 120);
    assert.equal(edge.length, 120);
    for (const frame of result.frames) {
        // Кромка интерполируется: берём функцию, а не выборку в точке шпангоута.
        const width = curveOf(result)(frame.x) / result.plankCount;
        assert.ok(Math.abs(width - frame.width) < 1e-6, `frame ${frame.index}`);
    }
    const minimum = Math.min(...edge.map((point) => point.y));
    assert.ok(minimum > 0);
});

test('seam levels skip the keel and the sheer', () => {
    assert.deepEqual(seamLevels(3), [1, 2]);
    assert.deepEqual(seamLevels(1), []);
    const thinned = seamLevels(100, 40);
    assert.equal(thinned[0], 3);
    assert.equal(thinned.at(-1), 99);
    assert.ok(thinned.length <= 40);
});

test('seam curves divide the girth into equal planks', () => {
    const result = exampleResult();
    const seams = seamCurves(result, curveOf(result), 20);
    assert.equal(seams.length, result.plankCount - 1);
    for (const seam of seams) {
        for (const point of seam.points) {
            const girth = curveOf(result)(point.x);
            assert.ok(Math.abs(point.y - (girth * seam.level) / result.plankCount) < 1e-6);
        }
    }
    const frame = result.frames[5]!;
    for (const seam of seams) {
        const point = seam.points.find((sample) => Math.abs(sample.x - frame.x) < 1e-9);
        if (!point) continue;
        assert.ok(Math.abs(point.y - seam.level * frame.width) < 1e-6);
    }
});

test('the example needs no stealers', () => {
    const result = exampleResult();
    assert.deepEqual(stealerRegions(result.frames), []);
});

test('stealer regions group the frames where the planks do not cover the girth', () => {
    const input: PlankingInput = {
        frameCount: 5,
        plankWidth: 5,
        midshipIndex: 3,
        measurements: [
            { index: 1, length: 60 },
            { index: 3, length: 70 },
            { index: 4, length: 70 },
            { index: 5, length: 90 },
        ],
    };
    const result = computePlanks(input);
    assert.equal(result.ok, true);
    assert.equal(result.plankCount, 14);
    const stealerFrames = result.frames.filter((frame) => frame.stealer);
    assert.deepEqual(
        stealerFrames.map((frame) => frame.index),
        [5],
    );
    const regions = stealerRegions(result.frames);
    assert.equal(regions.length, 1);
    assert.equal(regions[0]!.from, 5);
    assert.equal(regions[0]!.to, 5);
    assert.ok(Math.abs(regions[0]!.excess - (90 - 14 * 5)) < 1e-6);
});

test('nearestFrameIndex picks the closest frame', () => {
    const frames = [
        { index: 1, x: 0 },
        { index: 2, x: 40 },
        { index: 3, x: 90 },
    ];
    assert.equal(nearestFrameIndex(frames, 0), 1);
    assert.equal(nearestFrameIndex(frames, 44), 2);
    assert.equal(nearestFrameIndex(frames, 100), 3);
    assert.equal(nearestFrameIndex([], 10), null);
});

test('label stride grows as the chart gets denser', () => {
    assert.equal(labelStride(11, 700, 26), 1);
    assert.equal(labelStride(60, 700, 26), 3);
    assert.equal(labelStride(3, 300, 26), 1);
    assert.equal(labelStride(11, 0, 26), 1);
});

test('the fair curve approximates the measured points', () => {
    const points = [
        [0, 68], [36, 72], [63, 74], [117, 85], [174, 100], [226, 110],
        [283, 108], [340, 103], [395, 94], [451, 85], [478, 80], [504, 71],
        [531, 60], [600, 48],
    ].map(([x, y]) => ({ x: x!, y: y! }));
    const curve = fairCurve(points);
    for (const point of points) {
        const value = curve(point.x);
        assert.ok(Number.isFinite(value), `finite at ${point.x}`);
        assert.ok(Math.abs(value - point.y) < 3, `residual at ${point.x}: ${value - point.y}`);
    }
    // Это аппроксимация, а не интерполяция: не все точки лежат на линии.
    assert.ok(points.some((point) => Math.abs(curve(point.x) - point.y) > 1e-6));
    assert.ok(Math.abs(curve(0) - 68) < 2);
    assert.ok(Math.abs(curve(600) - 48) < 2);
    // Между точками кривая определена и не выходит далеко за диапазон.
    for (let x = 0; x <= 600; x += 20) {
        const value = curve(x);
        assert.ok(Number.isFinite(value));
        assert.ok(value > 40 && value < 115, `range at ${x}: ${value}`);
    }
});

test('the fair curve interpolates when there are too few points', () => {
    const three = [
        { x: 0, y: 60 },
        { x: 300, y: 90 },
        { x: 600, y: 70 },
    ];
    const curve = fairCurve(three);
    for (const point of three) assert.ok(Math.abs(curve(point.x) - point.y) < 1e-9);
});


const PELIG_POINTS = [
    [0, 68], [36, 72], [63, 74], [117, 85], [174, 100], [226, 110],
    [283, 108], [340, 103], [395, 94], [451, 85], [478, 80], [504, 71],
    [531, 60], [600, 48],
].map(([x, y]) => ({ x: x!, y: y! }));
const PELIG_MANDATORY = [PELIG_POINTS[0]!, PELIG_POINTS[5]!, PELIG_POINTS[13]!];

test('the hull curve keeps the end frames and the midship', () => {
    const curve = fairHullCurve(PELIG_POINTS, { mandatory: PELIG_MANDATORY });
    for (const point of PELIG_MANDATORY) {
        assert.ok(Math.abs(curve(point.x) - point.y) < 1, `anchor at ${point.x}: ${curve(point.x)}`);
    }
    // Остальные точки могут быть отброшены, поэтому кривая не обязана через них проходить.
    const residuals = PELIG_POINTS.map((point) => Math.abs(curve(point.x) - point.y));
    assert.ok(Math.max(...residuals) < 10, `max residual ${Math.max(...residuals)}`);
    assert.ok(Math.max(...residuals) > 1, 'the curve is not an exact interpolation');
    for (let x = 0; x <= 600; x += 20) {
        const value = curve(x);
        assert.ok(Number.isFinite(value), `finite at ${x}`);
        assert.ok(value > 40 && value < 115, `range at ${x}: ${value}`);
    }
});

test('the hull curve does not chase an outlier outside the mandatory points', () => {
    const base = [0, 50, 100, 150, 200, 250, 300, 350, 400].map((x) => ({
        x,
        y: 100 - Math.abs(x - 200) * 0.05,
    }));
    const mandatory = [base[0]!, base[4]!, base[8]!];
    const clean = fairHullCurve(base, { mandatory });
    const outlier = { x: 150, y: 140 };
    const withOutlier = base.map((point) => (point.x === 150 ? outlier : point));
    const curve = fairHullCurve(withOutlier, { mandatory });

    assert.ok(Math.abs(curve(150) - clean(150)) < 5, 'curve stays near the clean trend');
    assert.ok(Math.abs(curve(150) - outlier.y) > 20, 'curve ignores the outlier');
});

test('the hull curve falls back without enough points', () => {
    const four = [
        { x: 0, y: 60 },
        { x: 100, y: 80 },
        { x: 200, y: 70 },
        { x: 300, y: 50 },
    ];
    const curve = fairHullCurve(four);
    for (const point of four) assert.ok(Math.abs(curve(point.x) - point.y) < 1e-9);
});
