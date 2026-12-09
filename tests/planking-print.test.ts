import test from 'node:test';
import assert from 'node:assert/strict';

import { computePlanks } from '../src/lib/planking/compute.ts';
import { formatWidth } from '../src/lib/planking/format.ts';
import {
    A4_LANDSCAPE,
    CONTROL_RULER_MM,
    plankSvgDocument,
    printPageSvg,
    printTiles,
    stationAxis,
} from '../src/lib/planking/print.ts';
import { exampleState, toInput } from '../src/lib/planking/state.ts';

const result = computePlanks(toInput(exampleState()));
const length = result.hullExtent;
const pageWidth = A4_LANDSCAPE.pageWidthMm - A4_LANDSCAPE.marginMm * 2;
const pageHeight = A4_LANDSCAPE.pageHeightMm - A4_LANDSCAPE.marginMm * 2;

function attribute(markup: string, name: string): string {
    const match = new RegExp(`${name}="([^"]+)"`).exec(markup);
    return match?.[1] ?? '';
}

test('tiles cover the whole length with an overlap', () => {
    const tiles = printTiles(length);
    assert.equal(tiles.length, 2);
    assert.deepEqual(
        tiles.map((tile) => [tile.index, Math.round(tile.from * 100) / 100, Math.round(tile.to * 100) / 100]),
        [
            [1, 0, 273],
            [2, 261, Math.round(length * 100) / 100],
        ],
    );
    assert.equal(tiles[0]!.count, 2);
    assert.ok(Math.abs(tiles[1]!.width - (length - 261)) < 1e-9);
    assert.ok(tiles[1]!.from < tiles[0]!.to, 'tiles must overlap');
    assert.equal(tiles.at(-1)!.to, length);
});

test('short planks fit on one page', () => {
    assert.equal(printTiles(200).length, 1);
    assert.equal(printTiles(200)[0]!.to, 200);
    assert.equal(printTiles(273).length, 1);
    assert.equal(printTiles(0.5).length, 1);
});

test('long planks are split with the same step', () => {
    const tiles = printTiles(600);
    assert.equal(tiles.length, 3);
    assert.deepEqual(
        tiles.map((tile) => tile.from),
        [0, 261, 522],
    );
    assert.equal(tiles.at(-1)!.to, 600);
});

test('the standalone SVG is 1:1 and carries the control ruler', () => {
    const svg = plankSvgDocument(result);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    const width = attribute(svg, 'width');
    const height = attribute(svg, 'height');
    const viewBox = attribute(svg, 'viewBox');
    const documentWidth = Math.round((length + 24) * 100) / 100;
    assert.equal(width, `${documentWidth}mm`);
    assert.equal(viewBox, `0 0 ${documentWidth} ${parseFloat(height)}`);
    assert.ok(parseFloat(height) > 40);
    assert.ok(svg.includes(`${CONTROL_RULER_MM} mm control ruler`));
    assert.ok(svg.includes('Scale 1:1'));
    assert.equal(svg.includes('NaN'), false);
    assert.ok(svg.includes(`1: ${formatWidth(result.frames[0]!.width)}`));
    assert.ok(svg.includes(`stock ${formatWidth(result.plankWidth)}`));
});

test('each print page is a full-size 1:1 area with its own hatch', () => {
    const tiles = printTiles(length);
    const first = printPageSvg(result, tiles[0]!);
    const second = printPageSvg(result, tiles[1]!);

    assert.equal(attribute(first, 'width'), `${pageWidth}mm`);
    assert.equal(attribute(first, 'height'), `${pageHeight}mm`);
    assert.equal(attribute(first, 'viewBox'), `0 0 ${pageWidth} ${pageHeight}`);
    assert.ok(first.includes('page 1 of 2'));
    assert.ok(second.includes('page 2 of 2'));
    assert.ok(first.includes(`pk-print-hatch-${tiles[0]!.index}`));
    assert.ok(second.includes(`pk-print-hatch-${tiles[1]!.index}`));
    assert.equal(first.includes(`pk-print-hatch-${tiles[1]!.index}`), false);
    assert.ok(first.includes(`${CONTROL_RULER_MM} mm control ruler`));
    assert.ok(second.includes(`${CONTROL_RULER_MM} mm control ruler`));
    assert.ok(first.includes('Overlap 12 mm: align the lines marked x 261'));
    assert.ok(second.includes('Overlap 12 mm: align the dashed lines of adjacent sheets.'));
    assert.ok(first.includes('x 261'));
    assert.ok(second.includes('x 261'));
    assert.equal(first.includes('NaN'), false);
    assert.equal(second.includes('NaN'), false);
});

test('each page lists only its own frames', () => {
    const tiles = printTiles(length);
    const first = printPageSvg(result, tiles[0]!);
    const second = printPageSvg(result, tiles[1]!);
    const label = (index: number) => `${index}: ${formatWidth(result.frames[index - 1]!.width)}`;

    assert.ok(first.includes(label(1)), 'page 1 shows frame 1');
    assert.ok(first.includes(label(6)), 'page 1 shows frame 6');
    assert.equal(first.includes(label(7)), false, 'page 1 must not show frame 7');
    assert.ok(second.includes(label(7)), 'page 2 shows frame 7');
    assert.ok(second.includes(label(11)), 'page 2 shows frame 11');
    assert.equal(second.includes(label(6)), false, 'page 2 must not show frame 6');
    assert.ok(first.includes('x = 0–273 mm'));
});

test('a custom layout uses its own printable area', () => {
    const layout = { pageWidthMm: 279, pageHeightMm: 216, marginMm: 10, overlapMm: 10 };
    const tiles = printTiles(length, layout);
    assert.equal(tiles[0]!.to, 259);
    const svg = printPageSvg(result, tiles[0]!, layout);
    assert.equal(attribute(svg, 'width'), '259mm');
    assert.equal(attribute(svg, 'height'), '196mm');
    assert.ok(svg.includes('Overlap 10 mm'));
});

test('stationAxis keeps the keel positions by default', () => {
    const stations = stationAxis(result, 'keel');
    assert.deepEqual(
        stations.positions,
        result.frames.map((frame) => frame.x),
    );
    assert.equal(stations.total, result.hullExtent);
    assert.equal(stations.factor, 1);
});

test('stationAxis develops the hull surface with a small monotone correction', () => {
    const stations = stationAxis(result, 'surface');
    assert.equal(stations.positions.length, result.frames.length);
    // Носовой зазор разворачивается: обвод на форштевне сходится в 0,
    // поэтому участок длиннее расстояния по килю.
    assert.ok(stations.positions[0]! > result.stemGap, 'stem gap develops longer than the keel gap');
    assert.ok(stations.positions[0]! < result.stemGap + result.frames[0]!.length);
    assert.ok(Math.abs(stations.positions.at(-1)! - stations.total) < 1e-9);
    assert.ok(stations.total > result.hullExtent);
    assert.ok(stations.factor > 1 && stations.factor < 1.1, `factor ${stations.factor}`);
    for (let i = 1; i < stations.positions.length; i += 1) {
        assert.ok(stations.positions[i]! > stations.positions[i - 1]!, `position ${i}`);
        assert.ok(stations.positions[i]! >= result.frames[i]!.x - 1e-9, `position ${i} >= keel`);
    }
});

test('the surface development depends on the hull fullness', () => {
    const wide = computePlanks({
        ...toInput(exampleState()),
        constants: { kH: 4.47, a: 2.4, b: 0.51, minWidth: 2 },
    });
    assert.ok(stationAxis(wide, 'surface').factor > stationAxis(result, 'surface').factor);
});

test('a sharper hull develops further and still covers every frame', () => {
    const sharp = computePlanks({
        ...toInput(exampleState()),
        measurements: [
            { index: 1, length: 25 },
            { index: 6, length: 88 },
            { index: 11, length: 25 },
        ],
    });
    const stations = stationAxis(sharp, 'surface');
    assert.ok(stations.factor > 1.01);
    assert.ok(stations.total > sharp.hullExtent);
    const tiles = printTiles(stations.total);
    assert.equal(tiles.at(-1)!.to, stations.total);
});

test('the surface SVG and print page use the developed length', () => {
    const stations = stationAxis(result, 'surface');
    const svg = plankSvgDocument(result, A4_LANDSCAPE, 'surface');
    assert.equal(
        attribute(svg, 'width'),
        `${Math.round((stations.total + 24) * 100) / 100}mm`,
    );
    assert.ok(svg.includes('Hull surface estimate:'));
    assert.ok(svg.includes('along the hull'));
    assert.ok(svg.includes('top plank (sheer line)'));

    const page = printPageSvg(result, printTiles(stations.total)[0]!, A4_LANDSCAPE, 'surface');
    assert.ok(page.includes('s = 0–273 mm along the hull surface (estimate)'));
    assert.ok(page.includes('Hull surface estimate:'));
    assert.equal(page.includes('along the keel'), false);
});

test('the surface axis follows the top plank and develops the end gaps with the same formula', () => {
    const withGaps = computePlanks({ ...toInput(exampleState()), stemToFirst: 20, lastToStern: 10 });
    assert.equal(withGaps.ok, true);
    const stations = stationAxis(withGaps, 'surface');
    const halfBeam = withGaps.constants.a / 2;
    const depth = withGaps.constants.b;
    const first = withGaps.frames[0]!;
    const last = withGaps.frames[withGaps.frames.length - 1]!;

    const expectedFirst = Math.hypot(withGaps.stemGap, halfBeam * first.length);
    const expectedLast = Math.hypot(withGaps.sternGap, halfBeam * last.length);
    const expectedStep = Math.hypot(
        withGaps.frames[1]!.x - first.x,
        halfBeam * (withGaps.frames[1]!.length - first.length),
        depth * (withGaps.frames[1]!.length - first.length),
    );

    assert.ok(Math.abs(stations.positions[0]! - expectedFirst) < 1e-6, 'first gap');
    assert.ok(Math.abs(stations.total - stations.positions.at(-1)! - expectedLast) < 1e-6, 'last gap');
    assert.ok(Math.abs(stations.positions[1]! - stations.positions[0]! - expectedStep) < 1e-6, 'frame step');
});
