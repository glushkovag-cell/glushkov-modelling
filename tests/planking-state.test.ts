import test from 'node:test';
import assert from 'node:assert/strict';

import { computePlanks } from '../src/lib/planking/compute.ts';
import { formatInputValue, formatLength, formatWidth } from '../src/lib/planking/format.ts';
import {
    clearSpacings,
    defaultMidship,
    enteredSpacingCount,
    exampleState,
    parseNumber,
    resizeFrames,
    setLength,
    setMidship,
    setSpacing,
    toInput,
    type PlankingFormState,
} from '../src/lib/planking/state.ts';

test('the example state computes without errors', () => {
    const result = computePlanks(toInput(exampleState()));
    assert.equal(result.ok, true);
    assert.equal(result.plankCount, 18);
    assert.equal(result.frames.length, 11);
    assert.equal(result.frames[5]!.source, 'measured');
});

test('parseNumber accepts comma decimals and rejects garbage', () => {
    assert.equal(parseNumber('4,5'), 4.5);
    assert.equal(parseNumber(' 12.25 '), 12.25);
    assert.equal(parseNumber('.5'), 0.5);
    assert.equal(parseNumber(''), null);
    assert.equal(parseNumber('   '), null);
    assert.ok(Number.isNaN(parseNumber('abc')));
    assert.ok(Number.isNaN(parseNumber('1.2.3')));
});

test('default midship is the middle frame', () => {
    assert.equal(defaultMidship(3), 2);
    assert.equal(defaultMidship(11), 6);
    assert.equal(defaultMidship(10), 6);
});

test('growing the frame count keeps the last frame at the end', () => {
    const { state, discardedLengths, discardedSpacings } = resizeFrames(exampleState(), 15);
    assert.equal(state.frameCount, 15);
    assert.equal(state.lengths.length, 15);
    assert.equal(state.spacings.length, 14);
    assert.equal(state.lengths[0], 62);
    assert.equal(state.lengths[5], 88);
    assert.equal(state.lengths[14], 70);
    assert.equal(state.lengths[10], null);
    assert.equal(state.midshipIndex, 6);
    assert.equal(discardedLengths, 0);
    assert.equal(discardedSpacings, 0);
});

test('shrinking discards entered values beyond the new end', () => {
    let state = exampleState();
    state = setLength(state, 9, 75);
    state = setSpacing(state, 9, 12);
    state = setSpacing(state, 2, 10);
    const resized = resizeFrames(state, 8);
    assert.equal(resized.state.lengths[7], 70);
    assert.equal(resized.state.spacings.length, 7);
    assert.equal(resized.state.spacings[1], 10);
    assert.equal(resized.discardedLengths, 1);
    assert.equal(resized.discardedSpacings, 1);
});

test('a midship beyond the new range moves to the middle with its measurement', () => {
    let state = exampleState();
    state = setMidship(state, 9);
    state = setLength(state, 9, 90);
    const resized = resizeFrames(state, 6);
    assert.equal(resized.state.midshipIndex, 4);
    assert.equal(resized.state.lengths[3], 90);
    // Замер бывшего шпангоута 6 (88 мм) стал бы последним, но последний — 70 мм.
    assert.equal(resized.state.lengths[5], 70);
    assert.equal(resized.discardedLengths, 1);
    assert.equal(computePlanks(toInput(resized.state)).ok, true);
});

test('frame count is clamped to the supported range', () => {
    assert.equal(resizeFrames(exampleState(), 1).state.frameCount, 3);
    assert.equal(resizeFrames(exampleState(), 500).state.frameCount, 60);
});

test('setters ignore out-of-range indices', () => {
    const state = exampleState();
    assert.equal(setLength(state, 0, 1), state);
    assert.equal(setSpacing(state, 11, 1), state);
    assert.equal(setMidship(state, 1), state);
    assert.equal(setMidship(state, 11), state);
});

test('entered spacings reach the core and can be cleared', () => {
    let state: PlankingFormState = { ...exampleState(), hullLength: 400 };
    state = setSpacing(state, 1, 20);
    assert.equal(enteredSpacingCount(state), 1);
    const result = computePlanks(toInput(state));
    assert.equal(result.spacings[0]!.source, 'entered');
    assert.equal(result.spacings[0]!.value, 20);
    assert.equal(result.spacings[1]!.value, 380 / 9);
    assert.equal(enteredSpacingCount(clearSpacings(state)), 0);
});

test('an empty plank width surfaces as a field error', () => {
    const result = computePlanks(toInput({ ...exampleState(), plankWidth: null }));
    assert.equal(result.ok, false);
    assert.ok(result.issues.some((i) => i.field === 'plankWidth'));
});

test('formatters round for display', () => {
    assert.equal(formatLength(43.125), '43.1');
    assert.equal(formatWidth(4.3125), '4.31');
    assert.equal(formatWidth(-0.001), '0.00');
    assert.equal(formatWidth(Number.NaN), '—');
    assert.equal(formatInputValue(4.5), '4.5');
    assert.equal(formatInputValue(null), '');
    assert.equal(formatInputValue(1 / 3), '0.333');
});
