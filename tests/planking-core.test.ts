import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULTS, HULL_SAMPLES, deriveConstants } from '../src/lib/planking/constants.ts';
import { parabola, pchip } from '../src/lib/planking/interpolate.ts';
import {
    computePlanks,
    estimateHullLength,
    estimateSection,
    framePositions,
    validate,
} from '../src/lib/planking/compute.ts';
import type { PlankingInput } from '../src/lib/planking/types.ts';

const close = (actual: number, expected: number, tol = 1e-6) =>
    assert.ok(Math.abs(actual - expected) <= tol, `expected ${expected}, got ${actual}`);

/** Эталон: 5 шпангоутов, рейка 5 мм, три опорные точки. */
const REFERENCE = (): PlankingInput => ({
    frameCount: 5,
    plankWidth: 5,
    midshipIndex: 3,
    measurements: [
        { index: 1, length: 30 },
        { index: 3, length: 48 },
        { index: 5, length: 36 },
    ],
    spacing: { mode: 'uniform' },
});

const codes = (input: PlankingInput) => validate(input).map((i) => i.code);

// --- Интерполяция ---------------------------------------------------------

test('PCHIP matches SciPy PchipInterpolator on three points', () => {
    const f = pchip([
        { x: 0, y: 30 },
        { x: 2, y: 48 },
        { x: 4, y: 36 },
    ]);
    close(f(0), 30);
    close(f(1), 43.125);
    close(f(2), 48);
    close(f(3), 45.375);
    close(f(4), 36);
});

test('PCHIP matches SciPy on four non-uniform points', () => {
    const f = pchip([
        { x: 0, y: 30 },
        { x: 10, y: 52 },
        { x: 25, y: 50 },
        { x: 40, y: 36 },
    ]);
    const expected: Array<[number, number]> = [
        [5, 44.91666667],
        [15, 51.74074074],
        [20, 51.03703704],
        [30, 47.33333333],
        [35, 42.33333333],
    ];
    for (const [x, y] of expected) close(f(x), y, 1e-6);
});

test('PCHIP does not overshoot the midship maximum', () => {
    const f = pchip([
        { x: 0, y: 30 },
        { x: 2, y: 48 },
        { x: 4, y: 36 },
    ]);
    for (let x = 0; x <= 4; x += 0.05) assert.ok(f(x) <= 48 + 1e-9);
});

test('parabola passes through three points', () => {
    const f = parabola([
        { x: 0, y: 30 },
        { x: 2, y: 48 },
        { x: 4, y: 36 },
    ]);
    close(f(0), 30);
    close(f(1), 42.75);
    close(f(2), 48);
    close(f(4), 36);
});

test('interpolators reject unsorted points', () => {
    assert.throws(() => pchip([{ x: 1, y: 1 }, { x: 0, y: 2 }]), RangeError);
    assert.throws(() => parabola([{ x: 0, y: 1 }, { x: 0, y: 2 }, { x: 1, y: 3 }]), RangeError);
});

// --- Константы -------------------------------------------------------------

test('DEFAULTS reproduce the averaged hull sample', () => {
    assert.equal(HULL_SAMPLES.length, 5);
    const derived = deriveConstants();
    close(derived.kH.mean, DEFAULTS.kH, 0.005);
    close(derived.a.mean, DEFAULTS.a, 0.006);
    close(derived.b.mean, DEFAULTS.b, 0.005);
    close(derived.kH.sd, 0.52, 0.005);
    close(derived.a.sd, 0.06, 0.005);
    close(derived.b.sd, 0.03, 0.005);
});

test('hull length and section estimates use the constants', () => {
    close(estimateHullLength(48, DEFAULTS), 4.47 * 48);
    const section = estimateSection(48, DEFAULTS);
    close(section.beam, 1.2 * 48);
    close(section.depth, 0.51 * 48);
});

// --- Положения шпангоутов ---------------------------------------------------

test('uniform positions span the hull length', () => {
    assert.deepEqual(framePositions(5, { mode: 'uniform' }, 200), [0, 50, 100, 150, 200]);
});

test('manual positions accumulate spacings', () => {
    assert.deepEqual(framePositions(4, { mode: 'manual', spacings: [10, 20, 15] }, 0), [0, 10, 30, 45]);
});

// --- Расчёт реек ------------------------------------------------------------

test('reference example: plank count, widths and taper', () => {
    const result = computePlanks(REFERENCE());
    assert.equal(result.ok, true);
    assert.equal(result.plankCount, 10);
    assert.equal(result.frames.length, 5);

    const widths = result.frames.map((f) => f.width);
    [3, 4.3125, 4.8, 4.5375, 3.6].forEach((w, i) => close(widths[i]!, w));
    [2, 0.6875, 0.2, 0.4625, 1.4].forEach((t, i) => close(result.frames[i]!.taper, t));

    assert.deepEqual(
        result.frames.map((f) => f.source),
        ['measured', 'interpolated', 'measured', 'interpolated', 'measured'],
    );
    assert.ok(result.frames.every((f) => f.stealer === null && f.dropPlank === null));
});

test('uniform result does not depend on the hull length', () => {
    const estimated = computePlanks(REFERENCE());
    const entered = computePlanks({ ...REFERENCE(), hullLength: 1000 });
    assert.equal(estimated.hullLengthSource, 'estimated');
    close(estimated.hullLength, 4.47 * 48);
    assert.equal(entered.hullLengthSource, 'entered');
    assert.equal(entered.hullLength, 1000);
    estimated.frames.forEach((f, i) => close(f.width, entered.frames[i]!.width));
    assert.ok(estimated.issues.some((i) => i.code === 'hull_length_estimated'));
    assert.ok(!entered.issues.some((i) => i.code === 'hull_length_estimated'));
});

test('an exact multiple of the plank width does not add a plank', () => {
    const input = REFERENCE();
    input.plankWidth = 0.1;
    input.measurements = [
        { index: 1, length: 0.3 },
        { index: 3, length: 0.7 },
        { index: 5, length: 0.3 },
    ];
    assert.equal(computePlanks(input).plankCount, 7);
});

test('extra measured frames become anchors', () => {
    const input: PlankingInput = {
        frameCount: 9,
        plankWidth: 5,
        midshipIndex: 3,
        measurements: [
            { index: 1, length: 30 },
            { index: 3, length: 52 },
            { index: 6, length: 50 },
            { index: 9, length: 36 },
        ],
        spacing: { mode: 'manual', spacings: [5, 5, 5, 5, 5, 5, 5, 5] },
    };
    const result = computePlanks(input);
    assert.equal(result.ok, true);
    assert.equal(result.plankCount, 11);
    assert.equal(result.hullLengthSource, 'spacings');
    assert.equal(result.hullLength, 40);
    close(result.frames[1]!.length, 44.91666667);
    close(result.frames[5]!.length, 50);
    assert.equal(result.frames[5]!.source, 'measured');
    close(result.frames[6]!.length, 47.33333333);
});

test('a frame longer than midship needs stealers', () => {
    const input: PlankingInput = {
        frameCount: 5,
        plankWidth: 5,
        midshipIndex: 3,
        measurements: [
            { index: 1, length: 30 },
            { index: 3, length: 48 },
            { index: 4, length: 57 },
            { index: 5, length: 36 },
        ],
        spacing: { mode: 'uniform' },
    };
    const result = computePlanks(input);
    assert.equal(result.ok, true);
    assert.equal(result.plankCount, 10);
    const frame = result.frames[3]!;
    close(frame.width, 5.7);
    close(frame.taper, -0.7);
    assert.ok(frame.stealer);
    close(frame.stealer.excess, 7);
    assert.equal(frame.stealer.count, 2);
    const found = result.issues.map((i) => i.code);
    assert.ok(found.includes('midship_not_max'));
    assert.ok(found.includes('stealer_required'));
});

test('narrow planks suggest drop-planks', () => {
    const input = REFERENCE();
    input.measurements = [
        { index: 1, length: 12 },
        { index: 3, length: 48 },
        { index: 5, length: 36 },
    ];
    const result = computePlanks(input);
    const first = result.frames[0]!;
    close(first.width, 1.2);
    assert.ok(first.dropPlank);
    assert.equal(first.dropPlank.count, 4);
    close(first.dropPlank.widthAfterDrop, 2);
    assert.ok(result.issues.some((i) => i.code === 'drop_plank_suggested' && i.frameIndex === 1));
});

test('minWidth override changes drop-plank threshold', () => {
    const result = computePlanks({ ...REFERENCE(), constants: { minWidth: 3.5 } });
    assert.equal(result.constants.kH, DEFAULTS.kH);
    assert.ok(result.frames[0]!.dropPlank);
    assert.equal(result.frames[4]!.dropPlank, null);
});

test('parabola is used with three anchors and falls back otherwise', () => {
    const three = computePlanks({ ...REFERENCE(), interpolation: 'parabola' });
    assert.equal(three.interpolation, 'parabola');
    close(three.frames[1]!.length, 42.75);

    const four = REFERENCE();
    four.interpolation = 'parabola';
    four.measurements.push({ index: 2, length: 40 });
    const result = computePlanks(four);
    assert.equal(result.interpolation, 'pchip');
    assert.ok(result.issues.some((i) => i.code === 'parabola_fallback'));
});

test('manual spacings override an entered hull length with a warning', () => {
    const input: PlankingInput = {
        ...REFERENCE(),
        spacing: { mode: 'manual', spacings: [50, 50, 50, 50] },
        hullLength: 250,
    };
    const result = computePlanks(input);
    assert.equal(result.hullLength, 200);
    assert.ok(result.issues.some((i) => i.code === 'hull_length_mismatch'));
});

// --- Проверка ввода --------------------------------------------------------

test('required anchors are enforced', () => {
    const input = REFERENCE();
    input.measurements = [{ index: 3, length: 48 }];
    const found = validate(input).filter((i) => i.code === 'anchor_missing').map((i) => i.frameIndex);
    assert.deepEqual(found, [1, 5]);
    const result = computePlanks(input);
    assert.equal(result.ok, false);
    assert.equal(result.frames.length, 0);
    assert.equal(result.plankCount, 0);
});

test('invalid scalar inputs are reported by field', () => {
    assert.ok(codes({ ...REFERENCE(), frameCount: 2 }).includes('frame_count_invalid'));
    assert.ok(codes({ ...REFERENCE(), frameCount: 4.5 }).includes('frame_count_invalid'));
    assert.ok(codes({ ...REFERENCE(), plankWidth: 0 }).includes('plank_width_invalid'));
    assert.ok(codes({ ...REFERENCE(), plankWidth: Number.NaN }).includes('plank_width_invalid'));
    assert.ok(codes({ ...REFERENCE(), midshipIndex: 1 }).includes('midship_index_invalid'));
    assert.ok(codes({ ...REFERENCE(), midshipIndex: 5 }).includes('midship_index_invalid'));
    assert.ok(codes({ ...REFERENCE(), hullLength: -1 }).includes('hull_length_invalid'));
    assert.ok(codes({ ...REFERENCE(), constants: { kH: 0 } }).includes('constant_invalid'));
});

test('measurement problems are reported per frame', () => {
    const input = REFERENCE();
    input.measurements.push({ index: 7, length: 10 }, { index: 3, length: 40 }, { index: 2, length: -1 });
    const found = validate(input);
    assert.ok(found.some((i) => i.code === 'measurement_index_invalid' && i.frameIndex === 7));
    assert.ok(found.some((i) => i.code === 'measurement_duplicate' && i.frameIndex === 3));
    assert.ok(found.some((i) => i.code === 'measurement_invalid' && i.frameIndex === 2));
});

test('manual spacing must match the frame count', () => {
    const short = { ...REFERENCE(), spacing: { mode: 'manual', spacings: [10, 10] } } as PlankingInput;
    assert.ok(codes(short).includes('spacing_count_mismatch'));
    const zero = { ...REFERENCE(), spacing: { mode: 'manual', spacings: [10, 0, 10, 10] } } as PlankingInput;
    assert.ok(codes(zero).includes('spacing_invalid'));
});
