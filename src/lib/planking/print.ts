/**
 * Планка в масштабе 1:1 для печати.
 *
 * Единица измерения в SVG — миллиметр: корневой элемент получает
 * width/height в mm и viewBox с теми же числами, поэтому 1 единица = 1 мм
 * на бумаге при печати 100 %. На каждом листе есть контрольная линейка
 * 100 мм: по ней проверяют, что принтер не уменьшил изображение.
 *
 * Ось шаблона задаётся режимом:
 * - keel — положения шпангоутов вдоль киля (как в таблице);
 * - surface — приблизительная развёртка вдоль борта: расстояния между
 *   шпангоутами считаются по оценке сечения (полуширина a·L/2, высота b·L),
 *   а не по прямой вдоль киля.
 *
 * Длинную планку A4 не вмещает, поэтому печать разбита на листы с
 * перекрытием: линии с одинаковой координатой помогают совместить листы.
 */

import { hullGirthCurve, sampleCurve } from './chart.ts';
import { formatLength, formatWidth } from './format.ts';
import { pchip } from './interpolate.ts';
import type { PlankingResult } from './types.ts';

export interface PrintLayout {
    pageWidthMm: number;
    pageHeightMm: number;
    marginMm: number;
    /** Перекрытие соседних листов, мм. */
    overlapMm: number;
}

export const A4_LANDSCAPE: PrintLayout = {
    pageWidthMm: 297,
    pageHeightMm: 210,
    marginMm: 12,
    overlapMm: 12,
};

/** Длина контрольной линейки, мм. */
export const CONTROL_RULER_MM = 100;

/** Режим оси шаблона: вдоль киля или вдоль борта (развёртка). */
export type PrintAxis = 'keel' | 'surface';

export interface StationAxis {
    axis: PrintAxis;
    /** Положение каждого шпангоута на шаблоне, мм от первого. */
    positions: number[];
    /** Полная длина шаблона, мм. */
    total: number;
    /** Отношение длины развёртки к длине вдоль киля. */
    factor: number;
}

/**
 * Оценка положения шпангоутов на развёртке.
 *
 * Сечение шпангоута приближается четвертью эллипса: полуширина a·L/2,
 * высота b·L. Точка на относительной высоте u (доля обвода) в сечении:
 * (a/2·sin θ, b·(1 − cos θ))·L, где θ = u·π/2.
 *
 * Расстояние между соседними шпангоутами вдоль поверхности:
 * sqrt(Δx² + (ΔL·|p(u)|)²). Для одного шаблона на все рейки берётся
 * среднее по u = 0…1 с шагом 0,1: индивидуальные рейки отличаются на доли
 * миллиметра, отдельного шаблона на каждую рейку калькулятор не делает.
 */
export function stationAxis(result: PlankingResult, axis: PrintAxis = 'keel'): StationAxis {
    const frames = result.frames;
    const positions = frames.map((frame) => frame.x);
    if (axis === 'keel' || frames.length < 2) {
        return { axis: 'keel', positions, total: result.hullExtent, factor: 1 };
    }

    const { a, b } = result.constants;
    const halfBeam = a / 2;
    const framesTop = frames.map((frame) => ({
        x: frame.x,
        y: halfBeam * frame.length,
        z: b * frame.length,
    }));
    const firstTop = framesTop[0]!;
    const lastTop = framesTop[framesTop.length - 1]!;

    // Верхняя рейка (sheer line): у форштевня и ахтерштевня полуширина 0,
    // а высота равна высоте крайнего шпангоута. Одна и та же формула
    // 3D-расстояния работает и для шагов, и для зазоров — отдельных формул нет.
    const points = [
        ...(result.stemGap > 0 ? [{ x: 0, y: 0, z: firstTop.z }] : []),
        ...framesTop,
        ...(result.sternGap > 0 ? [{ x: result.hullExtent, y: 0, z: lastTop.z }] : []),
    ];
    const start = result.stemGap > 0 ? 1 : 0;
    const distance = (p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number }) =>
        Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);

    let total = 0;
    const topPositions: number[] = [];
    for (let i = 0; i < frames.length; i += 1) {
        if (i > 0 || start === 1) {
            total += distance(points[start + i - 1]!, points[start + i]!);
        }
        topPositions.push(total);
    }
    if (result.sternGap > 0) {
        total += distance(points[start + frames.length - 1]!, points[start + frames.length]!);
    }

    return { axis: 'surface', positions: topPositions, total, factor: total / result.hullExtent };
}

export interface PrintTile {
    /** Номер листа, 1-based. */
    index: number;
    count: number;
    /** Начало участка на шаблоне, мм. */
    from: number;
    /** Конец участка, мм. */
    to: number;
    /** Ширина занятой части листа, мм. */
    width: number;
    /** Абсолютная координата начала следующего листа; null у последнего. */
    nextFrom: number | null;
}

/** Разбиение длины на листы с перекрытием. */
export function printTiles(lengthMm: number, layout: PrintLayout = A4_LANDSCAPE): PrintTile[] {
    const pageWidth = Math.max(1, layout.pageWidthMm - 2 * layout.marginMm);
    const overlap = Math.max(0, Math.min(layout.overlapMm, pageWidth / 2));
    const step = Math.max(1, pageWidth - overlap);
    const count = lengthMm <= pageWidth ? 1 : Math.ceil((lengthMm - pageWidth) / step) + 1;
    return Array.from({ length: count }, (_, i) => {
        const from = i * step;
        const to = Math.min(lengthMm, from + pageWidth);
        const nextFrom = i + 1 < count ? (i + 1) * step : null;
        return { index: i + 1, count, from, to, width: to - from, nextFrom };
    });
}

// --- Разметка SVG --------------------------------------------------------

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function mm(value: number): string {
    return String(Math.round(value * 100) / 100);
}

/** Подпись длины без хвостового нуля: 273, а не 273.0. */
function mmLabel(value: number): string {
    return String(Math.round(value * 10) / 10);
}

function el(name: string, attributes: Record<string, string | number>, inner = ''): string {
    const attrs = Object.entries(attributes)
        .map(([key, value]) => `${key}="${typeof value === 'number' ? mm(value) : esc(String(value))}"`)
        .join(' ');
    return inner ? `<${name} ${attrs}>${inner}</${name}>` : `<${name} ${attrs} />`;
}

function text(
    value: string,
    x: number,
    y: number,
    size: number,
    options: { anchor?: 'start' | 'middle' | 'end'; bold?: boolean; fill?: string } = {},
): string {
    return el(
        'text',
        {
            x,
            y,
            'font-size': size,
            'font-family': 'Helvetica, Arial, sans-serif',
            'text-anchor': options.anchor ?? 'start',
            fill: options.fill ?? '#1a1a1a',
            ...(options.bold ? { 'font-weight': 'bold' } : {}),
        },
        esc(value),
    );
}

function path(points: Array<{ x: number; y: number }>, close = false): string {
    if (points.length === 0) return '';
    const d = points
        .map((point, i) => `${i === 0 ? 'M' : 'L'}${mm(point.x)} ${mm(point.y)}`)
        .join(' ');
    return close ? `${d} Z` : d;
}

function hatchPattern(id: string): string {
    return `<pattern id="${id}" width="2.4" height="2.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="2.4" stroke="#8a8a8a" stroke-width="0.18" />
      </pattern>`;
}

interface EdgePoint {
    /** Координата вдоль шаблона, мм. */
    x: number;
    /** Ширина рейки в этой точке, мм. */
    y: number;
}

/** Кромка планки на участке [from, to] в координатах шаблона. */
function edgePoints(
    result: PlankingResult,
    stations: StationAxis,
    from: number,
    to: number,
    samples = 240,
): EdgePoint[] {
    const planks = Math.max(1, result.plankCount);
    const frames = result.frames;
    const girthAt = hullGirthCurve(result);
    if (stations.axis === 'keel') {
        return sampleCurve(girthAt, from, to, samples).map((point) => ({ x: point.x, y: point.y / planks }));
    }
    // Обратное отображение развёртки в положение вдоль киля; крайние точки
    // (форштевень и ахтерштевень) добавляют прямые участки зазоров.
    const stationPoints = [
        ...(result.stemGap > 0 ? [{ x: 0, y: 0 }] : []),
        ...frames.map((frame, i) => ({ x: stations.positions[i]!, y: frame.x })),
        ...(result.sternGap > 0 ? [{ x: stations.total, y: result.hullExtent }] : []),
    ];
    const xOfS = pchip(stationPoints);
    return sampleCurve((s) => girthAt(xOfS(s)), from, to, samples).map((point) => ({
        x: point.x,
        y: point.y / planks,
    }));
}

interface StripOptions {
    /** Преобразование координаты шаблона в координату листа. */
    mapX(x: number): number;
    /** y килевой кромки планки. */
    bottomY: number;
    from: number;
    to: number;
    hatchId: string;
    /** Минимальный шаг подписей шпангоутов, мм. */
    labelGap: number;
    /** Правая граница листа: подписи у края прижимаются внутрь. */
    rightLimit: number;
    /** Точки кромки в координатах шаблона. */
    edge: EdgePoint[];
    /** Положения шпангоутов на шаблоне. */
    positions: number[];
}

/** Планка, штриховка снятого материала, метки шпангоутов и подписи. */
function stripMarkup(result: PlankingResult, options: StripOptions): string {
    const stock = result.plankWidth;
    const edge = options.edge;
    const bottom = options.bottomY;
    const stockY = bottom - stock;

    const edgeScreen = edge.map((point) => ({ x: options.mapX(point.x), y: bottom - point.y }));
    const removedTop = edge.map((point) => ({
        x: options.mapX(point.x),
        y: bottom - Math.min(point.y, stock),
    }));
    const stockLine = edge.map((point) => ({ x: options.mapX(point.x), y: stockY }));
    const baseLine = edge.map((point) => ({ x: options.mapX(point.x), y: bottom }));

    const kept = [...edgeScreen, ...baseLine.reverse()];
    const removed = [...stockLine, ...removedTop.reverse()];

    const frames = result.frames
        .map((frame, i) => ({ frame, position: options.positions[i]! }))
        .filter(({ position }) => position >= options.from - 1e-9 && position <= options.to + 1e-9);

    const labels: string[] = [];
    let lastLabel = Number.NEGATIVE_INFINITY;
    for (const { frame, position } of frames) {
        const x = options.mapX(position);
        const label = `${frame.index}: ${formatWidth(frame.width)}`;
        if (x - lastLabel >= options.labelGap) {
            // Подпись у самого края прижимается внутрь, иначе SVG её обрежет.
            const anchor = x < 12 ? 'start' : x > options.rightLimit - 12 ? 'end' : 'middle';
            const labelX = x < 12 ? 2 : x > options.rightLimit - 12 ? options.rightLimit - 2 : x;
            labels.push(text(label, labelX, bottom + 5.5, 3, { anchor }));
            lastLabel = x;
        }
    }

    const ticks = frames
        .map(({ frame, position }) =>
            el('line', {
                x1: options.mapX(position),
                y1: bottom - frame.width - 1.5,
                x2: options.mapX(position),
                y2: bottom + 2.5,
                stroke: '#555',
                'stroke-width': 0.18,
            }),
        )
        .join('');

    return (
        el('path', { d: path(removed, true), fill: `url(#${options.hatchId})`, stroke: 'none' }) +
        el('path', { d: path(kept, true), fill: '#ffffff', stroke: '#1a1a1a', 'stroke-width': 0.3 }) +
        el('line', {
            x1: options.mapX(options.from),
            y1: stockY,
            x2: options.mapX(options.to),
            y2: stockY,
            stroke: '#777',
            'stroke-width': 0.18,
            'stroke-dasharray': '2 1.4',
        }) +
        ticks +
        labels.join('')
    );
}

function rulerMarkup(x: number, y: number, lengthMm = CONTROL_RULER_MM): string {
    const ticks: string[] = [];
    for (let value = 0; value <= lengthMm; value += 10) {
        const major = value % 50 === 0;
        ticks.push(
            el('line', {
                x1: x + value,
                y1: y,
                x2: x + value,
                y2: y - (major ? 4 : 2.5),
                stroke: '#1a1a1a',
                'stroke-width': 0.2,
            }),
        );
        if (major) {
            // Крайние подписи прижимаются внутрь, чтобы не обрезаться полем.
            const edge = value === 0 ? 'start' : value === lengthMm ? 'end' : 'middle';
            ticks.push(text(String(value), x + value, y + 4, 2.8, { anchor: edge }));
        }
    }
    return (
        el('line', { x1: x, y1: y, x2: x + lengthMm, y2: y, stroke: '#1a1a1a', 'stroke-width': 0.25 }) +
        ticks.join('') +
        text(`${lengthMm} mm control ruler — measure it after printing`, x, y - 5.5, 3, { fill: '#444' })
    );
}

function summaryLine(result: PlankingResult, stations: StationAxis): string {
    const length =
        stations.axis === 'surface'
            ? `${formatLength(stations.total)} mm along the hull`
            : `${formatLength(stations.total)} mm along the keel`;
    return `${result.plankCount} planks per side · stock ${formatWidth(result.plankWidth)} mm · ${length}`;
}

/** Прибавка развёртки к длине вдоль киля, мм и проценты. */
function surfaceEstimate(stations: StationAxis, result: PlankingResult): string {
    const extra = stations.total - result.hullExtent;
    const percent = (stations.factor - 1) * 100;
    const sign = extra >= 0 ? '+' : '−';
    return `${sign}${formatLength(Math.abs(extra))} mm (${Math.abs(percent).toFixed(1)}% vs the keel)`;
}

/** Строка о режиме оси: для киля — пояснение, для развёртки — оценка. */
function axisNote(stations: StationAxis, result: PlankingResult): string {
    return stations.axis === 'surface'
        ? `Hull surface estimate: ${surfaceEstimate(stations, result)}; the template follows the top plank (sheer line).`
        : 'Stations along the keel, as in the table.';
}

function axisWord(stations: StationAxis): string {
    return stations.axis === 'surface' ? 'along the hull surface (estimate)' : 'along the keel';
}

function axisLetter(stations: StationAxis): string {
    return stations.axis === 'surface' ? 's' : 'x';
}

/** Отдельный SVG-файл с планкой в масштабе 1:1. */
export function plankSvgDocument(
    result: PlankingResult,
    layout: PrintLayout = A4_LANDSCAPE,
    axis: PrintAxis = 'keel',
): string {
    const stations = stationAxis(result, axis);
    const margin = Math.max(8, layout.marginMm);
    const width = margin * 2 + stations.total;
    const stock = result.plankWidth;
    const maxWidth = Math.max(stock, ...result.frames.map((frame) => frame.width));
    const top = 36;
    const bottomY = top + maxWidth;
    const rulerY = bottomY + 18;
    const height = rulerY + 12;
    const edge = edgePoints(result, stations, 0, stations.total);

    return el(
        'svg',
        {
            xmlns: 'http://www.w3.org/2000/svg',
            width: `${mm(width)}mm`,
            height: `${mm(height)}mm`,
            viewBox: `0 0 ${mm(width)} ${mm(height)}`,
        },
        `<title>Plank template, 1:1</title>` +
            `<defs>${hatchPattern('pk-print-hatch')}</defs>` +
            el('rect', { x: 0, y: 0, width, height, fill: '#ffffff' }) +
            text('Plank template', margin, 12, 4.6, { bold: true }) +
            text(summaryLine(result, stations), margin, 18.5, 3.2, { fill: '#444' }) +
            text('Scale 1:1 — 1 mm on paper is 1 mm on the model', margin, 23.5, 3, { fill: '#444' }) +
            text(axisNote(stations, result), margin, 29, 2.9, {
                fill: stations.axis === 'surface' ? '#333' : '#777',
            }) +
            stripMarkup(result, {
                mapX: (x) => margin + x,
                bottomY,
                from: 0,
                to: stations.total,
                hatchId: 'pk-print-hatch',
                labelGap: 16,
                rightLimit: width,
                edge,
                positions: stations.positions,
            }) +
            rulerMarkup(margin, rulerY) +
            text(
                stations.axis === 'surface'
                    ? 'Measure the control ruler first. Stations follow the top plank (sheer line), approximate.'
                    : 'Measure the control ruler first. Length follows the frame stations along the keel.',
                margin,
                height - 3,
                2.8,
                { fill: '#555' },
            ),
    );
}

/**
 * Линия начала следующего листа: та же абсолютная координата, что и
 * стартовая линия следующего листа, — по ним совмещают перекрытие.
 */
function joinMarkup(tile: PrintTile, bottomY: number, letter: string): string {
    if (tile.nextFrom === null) return '';
    const x = tile.nextFrom - tile.from;
    return (
        el('line', {
            x1: x,
            y1: 18,
            x2: x,
            y2: bottomY + 8,
            stroke: '#b0b0b0',
            'stroke-width': 0.2,
            'stroke-dasharray': '1.5 1.5',
        }) + text(`${letter} ${mmLabel(tile.nextFrom)}`, x + 1.5, 21.5, 2.8, { fill: '#666' })
    );
}

/** Один печатный лист A4: участок планки 1:1, подписи и контрольная линейка. */
export function printPageSvg(
    result: PlankingResult,
    tile: PrintTile,
    layout: PrintLayout = A4_LANDSCAPE,
    axis: PrintAxis = 'keel',
): string {
    const stations = stationAxis(result, axis);
    const width = layout.pageWidthMm - layout.marginMm * 2;
    const height = layout.pageHeightMm - layout.marginMm * 2;
    const stock = result.plankWidth;
    const maxWidth = Math.max(stock, ...result.frames.map((frame) => frame.width));
    const bottomY = 26 + maxWidth;
    const hatchId = `pk-print-hatch-${tile.index}`;
    const letter = axisLetter(stations);
    const edge = edgePoints(result, stations, tile.from, tile.to);

    const frames = result.frames
        .map((frame, i) => ({ frame, position: stations.positions[i]! }))
        .filter(({ position }) => position >= tile.from - 1e-9 && position <= tile.to + 1e-9);
    const range = frames.length
        ? `frames ${frames[0]!.frame.index}–${frames[frames.length - 1]!.frame.index}`
        : 'no frames';
    const surfaceLine =
        stations.axis === 'surface'
            ? `Hull surface estimate: ${surfaceEstimate(stations, result)}.`
            : '';

    return el(
        'svg',
        {
            xmlns: 'http://www.w3.org/2000/svg',
            width: `${mm(width)}mm`,
            height: `${mm(height)}mm`,
            viewBox: `0 0 ${mm(width)} ${mm(height)}`,
        },
        `<title>Plank template, 1:1, page ${tile.index} of ${tile.count}</title>` +
            `<defs>${hatchPattern(hatchId)}</defs>` +
            el('rect', { x: 0, y: 0, width, height, fill: '#ffffff' }) +
            text('Plank template — 1:1', 0, 6, 4.2, { bold: true }) +
            text(
                `${summaryLine(result, stations)} · page ${tile.index} of ${tile.count}`,
                0,
                11.5,
                3.1,
                { fill: '#444' },
            ) +
            text(
                `${letter} = ${mmLabel(tile.from)}–${mmLabel(tile.to)} mm ${axisWord(stations)} · ${range}`,
                0,
                16,
                3.1,
                { fill: '#444' },
            ) +
            stripMarkup(result, {
                mapX: (x) => x - tile.from,
                bottomY,
                from: tile.from,
                to: tile.to,
                hatchId,
                labelGap: 15,
                rightLimit: width,
                edge,
                positions: stations.positions,
            }) +
            el('line', {
                x1: 0,
                y1: 18,
                x2: 0,
                y2: bottomY + 8,
                stroke: '#b0b0b0',
                'stroke-width': 0.2,
                'stroke-dasharray': '1.5 1.5',
            }) +
            text(`${letter} ${mmLabel(tile.from)}`, 1.5, 21.5, 2.8, { fill: '#666' }) +
            joinMarkup(tile, bottomY, letter) +
            el('line', {
                x1: tile.width,
                y1: 18,
                x2: tile.width,
                y2: bottomY + 8,
                stroke: '#b0b0b0',
                'stroke-width': 0.2,
                'stroke-dasharray': '1.5 1.5',
            }) +
            rulerMarkup(0, 48) +
            text('Scale 1:1. Print at 100% — do not use fit-to-page.', 0, 66, 3.2, { fill: '#333' }) +
            text('Measure the control ruler: it must be exactly 100 mm.', 0, 71, 3.2, { fill: '#333' }) +
            text(
                tile.nextFrom === null
                    ? `Overlap ${mmLabel(layout.overlapMm)} mm: align the dashed lines of adjacent sheets.`
                    : `Overlap ${mmLabel(layout.overlapMm)} mm: align the lines marked ${letter} ${mmLabel(
                          tile.nextFrom,
                      )}.`,
                0,
                76,
                3.2,
                { fill: '#333' },
            ) +
            (surfaceLine ? text(surfaceLine, 0, 81, 3.2, { fill: '#333' }) : '') +
            text(
                stations.axis === 'surface'
                    ? 'Stations follow the top plank (sheer line); approximate, not a substitute for measuring the model.'
                    : 'Length follows the frame stations along the keel, not the developed plank length.',
                0,
                height - 3,
                2.9,
                { fill: '#555' },
            ),
    );
}
