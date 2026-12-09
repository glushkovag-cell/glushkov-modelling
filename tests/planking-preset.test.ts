import test from 'node:test';
import assert from 'node:assert/strict';

import { computePlanks } from '../src/lib/planking/compute.ts';
import { DEFAULTS } from '../src/lib/planking/constants.ts';
import {
    PRESET_SCHEMA_VERSION,
    buildPreset,
    parsePresetJson,
    serializePreset,
} from '../src/lib/planking/preset.ts';
import { exampleState, setLength, setMidship, setSpacing, toInput, type PlankingFormState } from '../src/lib/planking/state.ts';
import {
    PLANKING_STORAGE_KEY,
    PRINT_AXIS_KEY,
    clearSavedSession,
    loadPrintAxis,
    loadSavedSession,
    savePrintAxis,
    saveSession,
    type PlankingStorage,
} from '../src/lib/planking/storage.ts';

function memoryStorage(initial?: string): PlankingStorage & { value: string | null } {
    const store = {
        value: initial ?? null,
        getItem(key: string) {
            return key === PLANKING_STORAGE_KEY ? store.value : null;
        },
        setItem(key: string, value: string) {
            if (key === PLANKING_STORAGE_KEY) store.value = value;
        },
        removeItem(key: string) {
            if (key === PLANKING_STORAGE_KEY) store.value = null;
        },
    };
    return store;
}

test('the preset round trip restores the example state', () => {
    const state = exampleState();
    const parsed = parsePresetJson(serializePreset(buildPreset(state)));
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.deepEqual(parsed.state, state);
});

test('the preset keeps entered spacings, hull length, method and constants', () => {
    let state: PlankingFormState = exampleState();
    state = setLength(state, 3, 80);
    state = setSpacing(state, 2, 40);
    state = setSpacing(state, 5, 50);
    state = setMidship(state, 7);
    state = { ...state, hullLength: 420, interpolation: 'parabola', plankWidth: 4.5 };
    state = { ...state, constants: { kH: 4.1, a: 1.15, b: 0.5, minWidth: 1.8 } };

    const parsed = parsePresetJson(serializePreset(buildPreset(state)));
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.deepEqual(parsed.state, state);
    assert.equal(parsed.preset.frames.length, 4);
    assert.deepEqual(parsed.preset.spacings, [
        { index: 2, value: 40 },
        { index: 5, value: 50 },
    ]);
});

test('non-finite and non-positive field values are left out of the preset', () => {
    const state = exampleState();
    state.plankWidth = Number.NaN;
    state.lengths[3] = Number.NaN;
    state.lengths[4] = -5;
    state.spacings[2] = 0;
    state.constants.kH = Number.NaN;
    const preset = buildPreset(state);
    assert.equal(preset.plankWidth, null);
    assert.equal(preset.frames.some((frame) => frame.index === 4), false);
    assert.equal(preset.frames.some((frame) => frame.index === 5), false);
    assert.equal(preset.spacings.length, 0);
    assert.equal(preset.constants.kH, 4.47);
    assert.equal(JSON.stringify(preset).includes('null,"length"'), false);

    // Даже испорченная форма сохраняется в читаемый пресет.
    const parsed = parsePresetJson(serializePreset(preset));
    assert.equal(parsed.ok, true);
});

test('unknown keys are ignored', () => {
    const preset = JSON.parse(serializePreset(buildPreset(exampleState()))) as Record<string, unknown>;
    preset.comment = 'from a review';
    preset.frames = (preset.frames as Array<Record<string, unknown>>).map((frame) => ({
        ...frame,
        source: 'measured',
    }));
    const parsed = parsePresetJson(JSON.stringify(preset));
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.deepEqual(parsed.state, exampleState());
});

test('defaults are filled for optional blocks', () => {
    const parsed = parsePresetJson(
        JSON.stringify({
            schemaVersion: PRESET_SCHEMA_VERSION,
            frameCount: 5,
            plankWidth: 5,
            frames: [
                { index: 1, length: 60 },
                { index: 5, length: 80 },
            ],
        }),
    );
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.state.midshipIndex, 3);
    assert.equal(parsed.state.interpolation, 'pchip');
    assert.deepEqual(parsed.state.constants, { ...DEFAULTS });
    assert.deepEqual(parsed.state.spacings, [null, null, null, null]);
});

test('a preset may lack anchors: the core reports them later', () => {
    const parsed = parsePresetJson(
        JSON.stringify({
            schemaVersion: PRESET_SCHEMA_VERSION,
            frameCount: 5,
            plankWidth: 5,
            frames: [{ index: 1, length: 60 }],
        }),
    );
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const result = computePlanks(toInput(parsed.state));
    assert.equal(result.ok, false);
    assert.ok(result.issues.some((issue) => issue.code === 'anchor_missing'));
});

test('invalid JSON and foreign files are rejected', () => {
    const broken = parsePresetJson('{ nope');
    assert.equal(broken.ok, false);
    if (!broken.ok) assert.match(broken.errors[0]!.message, /not valid JSON/);

    const foreign = parsePresetJson(JSON.stringify({ settings: {}, results: [] }));
    assert.equal(foreign.ok, false);
    if (!foreign.ok) assert.match(foreign.errors[0]!.message, /not a planking preset/);

    const newer = parsePresetJson(JSON.stringify({ schemaVersion: PRESET_SCHEMA_VERSION + 1 }));
    assert.equal(newer.ok, false);
    if (!newer.ok) assert.match(newer.errors[0]!.message, /newer version/);

    const old = parsePresetJson(JSON.stringify({ schemaVersion: 0 }));
    assert.equal(old.ok, false);
});

test('field errors are reported with their paths', () => {
    const cases: Array<[string, RegExp]> = [
        ['frameCount', /number of frames/i],
        ['plankWidth', /plank width/i],
        ['midshipIndex', /midship frame/i],
        ['units', /millimetres/i],
        ['constants.kH', /constant kH/i],
    ];
    for (const [path, pattern] of cases) {
        const preset: Record<string, unknown> = {
            schemaVersion: PRESET_SCHEMA_VERSION,
            frameCount: 5,
            plankWidth: 5,
            midshipIndex: 3,
            frames: [{ index: 1, length: 60 }],
        };
        if (path === 'frameCount') preset.frameCount = 2;
        if (path === 'plankWidth') preset.plankWidth = -5;
        if (path === 'midshipIndex') preset.midshipIndex = 6;
        if (path === 'units') preset.units = 'inch';
        if (path === 'constants.kH') preset.constants = { kH: 0 };
        const parsed = parsePresetJson(JSON.stringify(preset));
        assert.equal(parsed.ok, false, path);
        if (parsed.ok) continue;
        const error = parsed.errors.find((item) => item.path === path);
        assert.ok(error, `no error for ${path}: ${JSON.stringify(parsed.errors)}`);
        assert.match(error!.message, pattern);
    }
});

test('frame and spacing entries are validated', () => {
    const base = {
        schemaVersion: PRESET_SCHEMA_VERSION,
        frameCount: 5,
        plankWidth: 5,
        midshipIndex: 3,
    };
    const cases: Array<[unknown, string, RegExp]> = [
        [[{ index: 6, length: 60 }], 'frames[0].index', /frame number/i],
        [[{ index: 1, length: 0 }], 'frames[0].length', /positive/i],
        [[{ index: 1, length: 60 }, { index: 1, length: 61 }], 'frames[1].index', /more than once/i],
        [[{ index: 1 }], 'frames[0].length', /positive/i],
    ];
    for (const [frames, path, pattern] of cases) {
        const parsed = parsePresetJson(JSON.stringify({ ...base, frames }));
        assert.equal(parsed.ok, false, path);
        if (parsed.ok) continue;
        const error = parsed.errors.find((item) => item.path === path);
        assert.ok(error, `no error for ${path}: ${JSON.stringify(parsed.errors)}`);
        assert.match(error!.message, pattern);
    }

    const spacing = parsePresetJson(
        JSON.stringify({ ...base, frames: [], spacings: [{ index: 5, value: 40 }] }),
    );
    assert.equal(spacing.ok, false);
    if (!spacing.ok) assert.ok(spacing.errors.some((item) => item.path === 'spacings[0].index'));
});

test('the saved session round trips through storage', () => {
    const storage = memoryStorage();
    let state = exampleState();
    state = setLength(state, 3, 81.5);
    const savedAt = saveSession(storage, state);
    assert.ok(savedAt);
    assert.ok(storage.value);

    const restored = loadSavedSession(storage);
    assert.ok(restored);
    assert.deepEqual(restored!.state, state);
    assert.equal(restored!.savedAt, savedAt);
});

test('broken, foreign and unavailable storage is ignored', () => {
    assert.equal(loadSavedSession(memoryStorage('{ broken')), null);
    assert.equal(loadSavedSession(memoryStorage(JSON.stringify({ hello: 'world' }))), null);
    assert.equal(loadSavedSession(null), null);
    assert.equal(saveSession(null, exampleState()), null);

    const failing: PlankingStorage = {
        getItem() {
            throw new Error('blocked');
        },
        setItem() {
            throw new Error('blocked');
        },
        removeItem() {
            throw new Error('blocked');
        },
    };
    assert.equal(loadSavedSession(failing), null);
    assert.equal(saveSession(failing, exampleState()), null);
    clearSavedSession(failing);
    clearSavedSession(null);
});

test('the print axis is stored separately from the session', () => {
    const data = new Map<string, string>();
    const storage: PlankingStorage = {
        getItem: (key) => data.get(key) ?? null,
        setItem: (key, value) => void data.set(key, value),
        removeItem: (key) => void data.delete(key),
    };
    assert.equal(loadPrintAxis(storage), 'keel');
    savePrintAxis(storage, 'surface');
    assert.equal(data.get(PRINT_AXIS_KEY), 'surface');
    assert.equal(loadPrintAxis(storage), 'surface');
    savePrintAxis(storage, 'keel');
    assert.equal(loadPrintAxis(storage), 'keel');

    data.set(PRINT_AXIS_KEY, 'diagonal');
    assert.equal(loadPrintAxis(storage), 'keel');
    assert.equal(loadPrintAxis(null), 'keel');

    const failing: PlankingStorage = {
        getItem() {
            throw new Error('blocked');
        },
        setItem() {
            throw new Error('blocked');
        },
        removeItem() {
            throw new Error('blocked');
        },
    };
    assert.equal(loadPrintAxis(failing), 'keel');
    savePrintAxis(failing, 'surface');
});

test('clearing the saved session removes it', () => {
    const storage = memoryStorage();
    saveSession(storage, exampleState());
    assert.ok(storage.value);
    clearSavedSession(storage);
    assert.equal(storage.value, null);
    assert.equal(loadSavedSession(storage), null);
});

test('a v1 preset ends the hull at the frames', () => {
    const v1 = {
        schemaVersion: 1,
        units: 'mm',
        generatedAt: '',
        frameCount: 5,
        plankWidth: 5,
        midshipIndex: 3,
        hullLength: 200,
        interpolation: 'pchip',
        constants: { ...DEFAULTS },
        frames: [
            { index: 1, length: 30 },
            { index: 3, length: 48 },
            { index: 5, length: 36 },
        ],
        spacings: [],
    };
    const parsed = parsePresetJson(JSON.stringify(v1));
    assert.ok(parsed.ok);
    assert.equal(parsed.state.stemToFirst, 0);
    assert.equal(parsed.state.lastToStern, 0);
    assert.equal(computePlanks(toInput(parsed.state)).hullExtent, 200);
});

test('a v2 preset keeps the stem and stern gaps', () => {
    const state = { ...exampleState(), stemToFirst: 12, lastToStern: 7 };
    const preset = buildPreset(state);
    assert.equal(preset.schemaVersion, 2);
    assert.equal(preset.stemToFirst, 12);
    assert.equal(preset.lastToStern, 7);
    const parsed = parsePresetJson(serializePreset(preset));
    assert.ok(parsed.ok);
    assert.equal(parsed.state.stemToFirst, 12);
    assert.equal(parsed.state.lastToStern, 7);

    const defaults = parsePresetJson(serializePreset(buildPreset(exampleState())));
    assert.ok(defaults.ok);
    assert.equal(defaults.state.stemToFirst, null);
    assert.equal(defaults.state.lastToStern, null);
});
