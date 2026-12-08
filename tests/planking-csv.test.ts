import test from 'node:test';
import assert from 'node:assert/strict';

import { computePlanks } from '../src/lib/planking/compute.ts';
import { CSV_HEADER, parseCsv, toCsv } from '../src/lib/planking/csv.ts';
import { exampleState, setLength, setSpacing, toInput, type PlankingFormState } from '../src/lib/planking/state.ts';

function resultOf(state: PlankingFormState) {
    return computePlanks(toInput(state));
}

test('the export has a BOM, the documented header and one row per frame', () => {
    const result = resultOf(exampleState());
    const csv = toCsv(result);
    assert.equal(csv.startsWith('\uFEFF'), true);
    assert.equal(csv.includes('"Spacing, mm"'), true);
    assert.equal(csv.includes('"Girth L, mm"'), true);
    assert.equal(csv.split('\r\n')[0]!.replace(/^\uFEFF/, '').split(',').length > CSV_HEADER.length, true);
    assert.equal(csv.endsWith('\r\n'), true);
    const lines = csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
    assert.equal(lines.length, result.frames.length + 1);
    assert.equal(lines[1]!.startsWith('1,'), true);
    assert.match(lines[1]!, /measured/);
    assert.match(lines[6]!, /,measured,/);
    assert.match(lines[11]!, /measured/);
});

test('frame warnings are joined in the notes column', () => {
    let state = exampleState();
    state = setLength(state, 8, 95);
    const result = resultOf(state);
    assert.ok(result.issues.some((issue) => issue.code === 'midship_not_max'));
    const csv = toCsv(result);
    const row = csv.split('\r\n').find((line) => line.startsWith('8,'));
    assert.ok(row);
    assert.match(row!, /is longer than the midship frame/);
    assert.match(row!, /stealer/);
    assert.match(row!, / \| /);
    assert.equal(row!.split(',').length, 9);
});

test('importing our own export keeps measured girths and computed spacings', () => {
    const state = exampleState();
    const csv = toCsv(resultOf(state));
    const imported = parseCsv(csv, { frameCount: 11 });
    assert.equal(imported.ok, true);
    if (!imported.ok || !imported.data) return;
    assert.equal(imported.data.frameCount, 11);
    const lengths = imported.data.lengths!;
    assert.equal(lengths.filter((value) => value !== null).length, 3);
    assert.equal(lengths[0], 62);
    assert.equal(lengths[5], 88);
    assert.equal(lengths[10], 70);
    assert.deepEqual(imported.data.spacings, new Array(10).fill(null));
    assert.equal(imported.notes.some((note) => note.includes('interpolated')), true);
    assert.equal(imported.notes.some((note) => note.includes('computed spacing')), true);
});

test('a headerless two-column list imports every girth as measured', () => {
    const imported = parseCsv('1,62\n6,88\n11,70\n', { frameCount: 11 });
    assert.equal(imported.ok, true);
    if (!imported.ok || !imported.data) return;
    assert.equal(imported.data.lengths![0], 62);
    assert.equal(imported.data.lengths![5], 88);
    assert.equal(imported.data.lengths![10], 70);
    assert.equal(imported.data.lengths!.filter((value) => value !== null).length, 3);
    assert.equal(imported.data.spacings, null);
});

test('a third headerless column is a spacing', () => {
    const imported = parseCsv('3,80,40\n', { frameCount: 11 });
    assert.equal(imported.ok, true);
    if (!imported.ok || !imported.data) return;
    assert.equal(imported.data.lengths![2], 80);
    assert.equal(imported.data.spacings![2], 40);
});

test('semicolons, commas as decimals and a sep line are understood', () => {
    const imported = parseCsv(
        '\uFEFFsep=;\r\nFrame;Girth L, mm;Spacing, mm\r\n1;62,5;40,5\r\n2;70,25;\r\n',
        { frameCount: 5 },
    );
    assert.equal(imported.ok, true);
    if (!imported.ok || !imported.data) return;
    assert.equal(imported.data.lengths![0], 62.5);
    assert.equal(imported.data.lengths![1], 70.25);
    assert.equal(imported.data.spacings![0], 40.5);
    assert.equal(imported.data.spacings![1], null);
});

test('a quoted comma in the header does not confuse the delimiter', () => {
    const imported = parseCsv('"Girth, mm";Frame\n62;1\n', { frameCount: 5 });
    assert.equal(imported.ok, true);
    if (!imported.ok || !imported.data) return;
    assert.equal(imported.data.lengths![0], 62);
});

test('leading blank and comment lines are skipped when detecting the delimiter', () => {
    const imported = parseCsv('\n# note\nFrame;Girth L, mm\n1;62\n', { frameCount: 5 });
    assert.equal(imported.ok, true);
    if (!imported.ok || !imported.data) return;
    assert.equal(imported.data.lengths![0], 62);
});

test('tabs and quoted headers work', () => {
    const imported = parseCsv('"Girth L, mm"\tFrame\n62\t1\n', { frameCount: 5 });
    assert.equal(imported.ok, true);
    if (!imported.ok || !imported.data) return;
    assert.equal(imported.data.lengths![0], 62);
});

test('interpolated girths and computed spacings are skipped', () => {
    const csv = [
        'Frame,Girth L mm,Source,Spacing mm,Spacing source',
        '1,62,measured,40,entered',
        '2,70.8,interpolated,40,computed',
        '3,78.1,,,',
    ].join('\n');
    const imported = parseCsv(csv, { frameCount: 3 });
    assert.equal(imported.ok, true);
    if (!imported.ok || !imported.data) return;
    assert.equal(imported.data.lengths![0], 62);
    assert.equal(imported.data.lengths![1], null);
    assert.equal(imported.data.lengths![2], 78.1);
    assert.equal(imported.data.spacings![0], 40);
    assert.equal(imported.data.spacings![1], null);
});

test('the frame count grows to cover the file', () => {
    const imported = parseCsv('Frame,Girth L mm\n1,60\n16,90\n', { frameCount: 11 });
    assert.equal(imported.ok, true);
    if (!imported.ok || !imported.data) return;
    assert.equal(imported.data.frameCount, 16);
    assert.equal(imported.data.lengths!.length, 16);
    assert.equal(imported.data.lengths![15], 90);
    assert.ok(imported.notes.some((note) => note.includes('increased to 16')));
});

test('comments and blank lines are skipped', () => {
    const imported = parseCsv('\n# frame,girth\n1,62\n\n6,88\n', { frameCount: 6 });
    assert.equal(imported.ok, true);
    if (!imported.ok || !imported.data) return;
    assert.equal(imported.data.lengths!.filter((value) => value !== null).length, 2);
});

test('bad rows are reported with their row numbers', () => {
    const cases: Array<[string, RegExp, number]> = [
        ['1,62\nabc,70', /invalid frame/i, 2],
        ['1,-5', /positive/i, 1],
        ['0,62', /invalid frame/i, 1],
        ['1,62\n1,63', /more than once/i, 2],
        ['1,', /no girth/i, 1],
    ];
    for (const [csv, pattern, row] of cases) {
        const imported = parseCsv(csv, { frameCount: 5 });
        assert.equal(imported.ok, false, csv);
        if (imported.ok) continue;
        assert.ok(imported.errors.length > 0);
        assert.match(imported.errors[0]!.message, pattern);
        assert.equal(imported.errors[0]!.row, row);
    }
});

test('a file without usable columns is rejected', () => {
    const imported = parseCsv('Name,Value\nA,1\n', { frameCount: 5 });
    assert.equal(imported.ok, false);
    if (imported.ok) return;
    assert.match(imported.errors[0]!.message, /no frame column/i);

    const empty = parseCsv('   ', { frameCount: 5 });
    assert.equal(empty.ok, false);
});

test('spacings beyond the last frame are rejected', () => {
    const imported = parseCsv('Frame,Girth L mm,Spacing mm\n5,90,40\n', { frameCount: 5 });
    assert.equal(imported.ok, false);
    if (imported.ok) return;
    assert.match(imported.errors[0]!.message, /beyond the last frame/i);
});

test('imported values rebuild the same chart as the original state', () => {
    let state = exampleState();
    state = setLength(state, 3, 79);
    state = setSpacing(state, 4, 45);
    const result = resultOf(state);
    assert.equal(result.ok, true);

    const imported = parseCsv(toCsv(result), { frameCount: state.frameCount });
    assert.equal(imported.ok, true);
    if (!imported.ok || !imported.data) return;

    let next: PlankingFormState = { ...state, lengths: imported.data.lengths!, spacings: imported.data.spacings! };
    const rebuilt = resultOf(next);
    assert.equal(rebuilt.ok, true);
    assert.equal(rebuilt.hullLength, result.hullLength);
    assert.deepEqual(
        rebuilt.frames.map((frame) => frame.width.toFixed(4)),
        result.frames.map((frame) => frame.width.toFixed(4)),
    );
    assert.deepEqual(next.lengths.filter((value) => value !== null).length, 4);
});
