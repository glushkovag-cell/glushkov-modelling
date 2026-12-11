/**
 * SVG-визуализация калькулятора ширины планки: кривая L(x), шаблон планки
 * и раскладка реек на борту.
 *
 * Геометрия считается в src/lib/planking/chart.ts; здесь — разметка SVG,
 * вкладки на мобильных, наведение, перетаскивание опорных точек и клавиатура.
 *
 * Перетаскивание захватывает указатель на контейнере диаграммы, а не на
 * кружке: при перерисовке SVG (ядро пересчитывает таблицу на каждом шаге)
 * захват и слушатели остаются на месте.
 */

import {
    curveOf,
    fairHullCurve,
    inverseLinearMap,
    labelStride,
    linearMap,
    nearestFrameIndex,
    niceAxis,
    pathOf,
    plankEdge,
    ribbonPath,
    sampleCurve,
    seamCurves,
    stealerRegions,
    svgNumber,
    type Axis,
    type Sample,
} from '../lib/planking/chart.ts';
import { formatLength, formatWidth } from '../lib/planking/format.ts';
import type { PlankingFormState } from '../lib/planking/state.ts';
import type { PlankingResult } from '../lib/planking/types.ts';

type ChartName = 'curve' | 'plank' | 'layout';

const CHART_NAMES: readonly ChartName[] = ['curve', 'plank', 'layout'];

/** Минимальная ширина, на которой ещё имеет смысл рисовать подписи. */
const MIN_WIDTH = 280;

export interface ChartHandlers {
    /** Изменился замер шпангоута (null — вернуть интерполяцию). */
    onLengthChange(index: number, value: number | null): void;
}

export interface ChartsController {
    /** Перерисовать все три диаграммы по результату ядра. */
    render(result: PlankingResult, state: PlankingFormState): void;
    /** Подсветить шпангоут на всех диаграммах (например, из таблицы). */
    select(index: number | null): void;
}

interface Box {
    left: number;
    top: number;
    width: number;
    height: number;
}

/** Обратное преобразование по клику: пиксели SVG → значения и шпангоуты. */
interface CurveHit {
    width: number;
    height: number;
    /** Значение L по вертикальной координате; зажато в пределах оси. */
    valueAt(pixelY: number): number;
    /** Ближайший шпангоут по горизонтальной координате. */
    frameAt(pixelX: number): number | null;
}

interface DragState {
    index: number;
    pointerId: number;
    startY: number;
    moved: boolean;
    /** Ось, замороженная на время жеста, чтобы точки не «убегали» от курсора. */
    axis: Axis;
    /** Геометрия графика на момент нажатия: страница может прокрутиться. */
    rect: { left: number; top: number; width: number; height: number };
    hitWidth: number;
    hitHeight: number;
    /** Сторона подсказки, выбранная в начале жеста: не перескакивает. */
    tipBelow: boolean;
    pending: number | null;
    scheduled: boolean;
}

// --- Разметка SVG --------------------------------------------------------

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function el(name: string, attributes: Record<string, string | number | undefined>, inner = ''): string {
    const attrs = Object.entries(attributes)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => `${key}="${typeof value === 'number' ? svgNumber(value) : esc(String(value))}"`)
        .join(' ');
    return inner ? `<${name} ${attrs}>${inner}</${name}>` : `<${name} ${attrs} />`;
}

function text(
    value: string,
    x: number,
    y: number,
    className: string,
    anchor: 'start' | 'middle' | 'end' = 'middle',
): string {
    return el('text', { class: className, x, y, 'text-anchor': anchor }, esc(value));
}

/** Короткая подпись деления: без хвостовых нулей. */
function tickLabel(value: number): string {
    return String(Number(value.toFixed(2)));
}

/** Ось значений: горизонтальная сетка и подписи слева. */
function valueAxisMarkup(axis: Axis, map: (value: number) => number, box: Box): string {
    return axis.ticks
        .map((tick) => {
            const y = map(tick);
            return (
                el('line', { class: 'pk-grid', x1: box.left, x2: box.left + box.width, y1: y, y2: y }) +
                text(tickLabel(tick), box.left - 8, y + 3.5, 'pk-tick', 'end')
            );
        })
        .join('');
}

/** Вертикальные направляющие шпангоутов; подсвечиваются при выборе. */
function frameGuides(frames: readonly { index: number; x: number }[], sx: (x: number) => number, box: Box): string {
    return frames
        .map((frame) =>
            el('line', {
                class: 'pk-guide',
                'data-guide': frame.index,
                x1: sx(frame.x),
                x2: sx(frame.x),
                y1: box.top,
                y2: box.top + box.height,
            }),
        )
        .join('');
}

/**
 * Подписи номеров шпангоутов: сначала крайние, затем каждый stride-й,
 * остальные добавляются, только если не перекрывают уже принятые.
 */
function pickFrameLabels(
    result: PlankingResult,
    sx: (x: number) => number,
    minGap: number,
): number[] {
    const count = result.frames.length;
    const stride = labelStride(count, sx(result.hullExtent) - sx(0), minGap);
    const wanted: number[] = [];
    for (let index = 1; index <= count; index += 1) {
        if ((index - 1) % stride === 0) wanted.push(index);
    }
    if (!wanted.includes(count)) wanted.push(count);
    const priority = new Set([1, count]);
    const kept = wanted.filter((index) => priority.has(index));
    for (const index of wanted) {
        if (priority.has(index)) continue;
        const x = sx(result.frames[index - 1]!.x);
        if (kept.every((other) => Math.abs(sx(result.frames[other - 1]!.x) - x) >= minGap)) kept.push(index);
    }
    const midship = result.midshipIndex;
    if (!kept.includes(midship)) {
        const x = sx(result.frames[midship - 1]!.x);
        if (kept.every((other) => Math.abs(sx(result.frames[other - 1]!.x) - x) >= minGap)) kept.push(midship);
    }
    return kept.sort((a, b) => a - b);
}

function frameLabelsMarkup(
    result: PlankingResult,
    sx: (x: number) => number,
    y: number,
    minGap: number,
): string {
    return pickFrameLabels(result, sx, minGap)
        .map((index) => {
            const frame = result.frames[index - 1]!;
            const className = index === result.midshipIndex ? 'pk-tick pk-tick--mid' : 'pk-tick';
            return text(String(index), sx(frame.x), y, className);
        })
        .join('');
}

// --- Кривая L(x) ---------------------------------------------------------

function curveChart(
    result: PlankingResult,
    width: number,
    axisOverride?: Axis,
): { markup: string; hit: CurveHit; axis: Axis } {
    const W = Math.max(MIN_WIDTH, Math.round(width));
    const narrow = W < 560;
    const left = narrow ? 38 : 46;
    const right = 14;
    const top = 14;
    const bottom = 38;
    // Пропорция плана корпуса: ширина/высота ~2.8. На узком экране высота
    // не раздувается, а уменьшается вместе с шириной (с нижним пределом
    // для удобства перетаскивания).
    const plotWidth = W - left - right;
    const plotHeight = Math.round(Math.min(210, Math.max(120, plotWidth / 2.9)));
    const height = top + plotHeight + bottom;
    const box: Box = { left, top, width: plotWidth, height: plotHeight };

    // Ось ординат — оценка полуширины корпуса: B/2 = a·L/2 по константам.
    const halfBeam = result.constants.a / 2;
    const lengths = result.frames.map((frame) => frame.length);
    const halfBeams = lengths.map((length) => length * halfBeam);
    const maxLength = Math.max(...lengths);
    const maxHalfBeam = Math.max(...halfBeams);
    const axis = axisOverride ?? niceAxis(0, maxHalfBeam * 1.06, 4);
    const extent = result.hullExtent;
    const sx = linearMap(0, extent, box.left, box.left + box.width);
    const sy = linearMap(axis.min, axis.max, box.top + box.height, box.top);
    const curve = curveOf(result);
    // Линия — сглаживающая кривая по измеренным точкам, чтобы очертание
    // было похоже на корпус сверху; в точках остаются их значения.
    const measured = result.frames
        .filter((frame) => frame.source === 'measured')
        .map((frame) => ({ x: frame.x, y: frame.length * halfBeam }));
    const first = result.frames[0]!;
    const last = result.frames[result.frames.length - 1]!;
    const midshipFrame = result.frames[result.midshipIndex - 1]!;
    // Обязательные точки: форштевень (если есть носовой зазор), первый
    // шпангоут, мидель, последний шпангоут и ахтерштевень (если есть
    // кормовой зазор). В крайних точках полуширина равна нулю.
    const mandatory = [
        ...(result.stemGap > 0 ? [{ x: 0, y: 0 }] : []),
        { x: first.x, y: first.length * halfBeam },
        { x: midshipFrame.x, y: midshipFrame.length * halfBeam },
        { x: last.x, y: last.length * halfBeam },
        ...(result.sternGap > 0 ? [{ x: extent, y: 0 }] : []),
    ];
    const drawCurve = fairHullCurve(measured, { mandatory });
    const points = sampleCurve(drawCurve, 0, extent, narrow ? 100 : 170).map((point) => ({
        x: sx(point.x),
        y: sy(point.y),
    }));
    const line = pathOf(points);
    const area = `${line} L${svgNumber(sx(extent))} ${svgNumber(sy(axis.min))} L${svgNumber(
        sx(0),
    )} ${svgNumber(sy(axis.min))} Z`;

    const markers = result.frames
        .map((frame) => {
            const measured = frame.source === 'measured';
            return el('circle', {
                class: `pk-dot ${measured ? 'pk-dot--measured' : 'pk-dot--interp'}`,
                'data-marker': frame.index,
                cx: sx(frame.x),
                cy: sy(frame.length * halfBeam),
                r: measured ? 4.4 : 3.2,
            });
        })
        .join('');

    // Крайние точки обвода (форштевень и ахтерштевень) — тоже опорные.
    const endMarkers = [
        ...(result.stemGap > 0 ? [{ x: 0, y: 0 }] : []),
        ...(result.sternGap > 0 ? [{ x: extent, y: 0 }] : []),
    ]
        .map((point) =>
            el('circle', {
                class: 'pk-dot pk-dot--end',
                cx: sx(point.x),
                cy: sy(point.y),
                r: 3.4,
            }),
        )
        .join('');

    const midship = result.frames[result.midshipIndex - 1];
    const midshipMark = midship
        ? el('circle', {
              class: 'pk-mid',
              cx: sx(midship.x),
              cy: sy(midship.length * halfBeam),
              r: 9,
          })
        : '';

    // При плотной расстановке кружки не должны перекрывать друг друга:
    // перетаскивание всё равно выбирает ближайший шпангоут по оси x.
    const spacing = box.width / Math.max(1, result.frames.length - 1);
    const hitRadius = Math.max(5, Math.min(narrow ? 18 : 14, spacing * 0.5));
    const handles = result.frames
        .map((frame) => {
            const measured = frame.source === 'measured';
            return el('circle', {
                class: 'pk-hit',
                'data-frame': frame.index,
                cx: sx(frame.x),
                cy: sy(frame.length * halfBeam),
                r: hitRadius,
                tabindex: 0,
                role: 'slider',
                'aria-label': `Girth at frame ${frame.index}, the edited value`,
                'aria-orientation': 'vertical',
                'aria-valuemin': 0.1,
                'aria-valuemax': Number((axis.max / halfBeam).toFixed(1)),
                'aria-valuenow': Number(frame.length.toFixed(1)),
                'aria-valuetext': `girth ${formatLength(frame.length)} millimetres (edited), estimated half-breadth ${formatLength(
                    frame.length * halfBeam,
                )} millimetres, ${frame.source}`,
                'data-measured': measured ? 'true' : 'false',
            });
        })
        .join('');

    const markup = el(
        'svg',
        {
            class: 'pk-chart__svg',
            viewBox: `0 0 ${W} ${height}`,
            width: W,
            height,
            role: 'group',
            'aria-label': `Estimated half-breadth from stem to sternpost: ${formatLength(
                Math.min(...halfBeams),
            )} to ${formatLength(maxHalfBeam)} millimetres on ${result.frames.length} frames, from girths ${formatLength(
                Math.min(...lengths),
            )} to ${formatLength(maxLength)} millimetres`,
        },
        valueAxisMarkup(axis, sy, box) +
            frameGuides(result.frames, sx, box) +
            el('line', {
                class: 'pk-axis',
                x1: box.left,
                x2: box.left + box.width,
                y1: sy(axis.min),
                y2: sy(axis.min),
            }) +
            el('path', { class: 'pk-area', d: area }) +
            el('path', { class: 'pk-curve', d: line }) +
            midshipMark +
            markers +
            endMarkers +
            handles +
            text('B/2, mm', box.left, top - 4, 'pk-note', 'start') +
            frameLabelsMarkup(result, sx, box.top + box.height + 18, 22),
    );

    const millimetresPerPixel = extent / Math.max(1, box.width);
    const hit: CurveHit = {
        width: W,
        height,
        valueAt(pixelY) {
            // Пиксель → полуширина → замер длины вдоль борта (вход ядра).
            const raw = inverseLinearMap(axis.min, axis.max, box.top + box.height, box.top)(pixelY);
            const length = raw / halfBeam;
            return Math.min(axis.max / halfBeam, Math.max(0.1, length));
        },
        frameAt(pixelX) {
            const modelX = inverseLinearMap(0, extent, box.left, box.left + box.width)(pixelX);
            const index = nearestFrameIndex(result.frames, modelX);
            if (index === null) return null;
            const frame = result.frames[index - 1]!;
            return Math.abs(frame.x - modelX) <= 22 * millimetresPerPixel ? index : null;
        },
    };

    return { markup, hit, axis };
}

// --- Планка --------------------------------------------------------------

function plankChart(result: PlankingResult, width: number): string {
    const W = Math.max(MIN_WIDTH, Math.round(width));
    const narrow = W < 560;
    const height = narrow ? 200 : 216;
    const left = narrow ? 38 : 46;
    const right = 14;
    const top = 18;
    const bottom = narrow ? 52 : 50;
    const box: Box = { left, top, width: W - left - right, height: height - top - bottom };

    const stock = result.plankWidth;
    const minWidth = result.constants.minWidth;
    const maxWidth = Math.max(stock, ...result.frames.map((frame) => frame.width));
    const axis = niceAxis(0, maxWidth * 1.12, narrow ? 3 : 4);
    const sx = linearMap(0, result.hullExtent, box.left, box.left + box.width);
    const sy = linearMap(axis.min, axis.max, box.top + box.height, box.top);
    const baseY = sy(0);
    const stockY = sy(stock);

    const edge = plankEdge(result, curveOf(result), narrow ? 100 : 170);
    const edgeScreen = edge.map((point) => ({ x: sx(point.x), y: sy(point.y) }));
    const stockLine: Sample[] = edge.map((point) => ({ x: sx(point.x), y: stockY }));
    const baseLine: Sample[] = edge.map((point) => ({ x: sx(point.x), y: baseY }));

    // Снятый при сужении материал: между полной шириной и фактической кромкой.
    const removedTop: Sample[] = edge.map((point) => ({ x: sx(point.x), y: sy(Math.min(point.y, stock)) }));
    const removed = ribbonPath(stockLine, removedTop);
    // Недостающая ширина: кромка выше полной ширины рейки.
    const stealerTop: Sample[] = edge.map((point) => ({ x: sx(point.x), y: sy(Math.max(point.y, stock)) }));
    const stealer = stealerRegions(result.frames).length > 0 ? ribbonPath(stealerTop, stockLine) : '';

    const ticks = result.frames
        .map((frame) =>
            el('line', {
                class: 'pk-frame-tick',
                'data-guide': frame.index,
                x1: sx(frame.x),
                x2: sx(frame.x),
                y1: baseY,
                y2: sy(Math.min(frame.width, axis.max)),
            }),
        )
        .join('');

    const labelIndices = pickFrameLabels(result, sx, narrow ? 34 : 40);
    const labels = labelIndices
        .map((index) => {
            const frame = result.frames[index - 1]!;
            const x = sx(frame.x);
            return (
                text(formatWidth(frame.width), x, baseY + 16, 'pk-tick pk-tick--value') +
                text(String(index), x, baseY + 33, index === result.midshipIndex ? 'pk-tick pk-tick--mid' : 'pk-tick')
            );
        })
        .join('');

    const minMark =
        minWidth < axis.max
            ? el('line', {
                  class: 'pk-plank__min',
                  x1: box.left,
                  x2: box.left + box.width,
                  y1: sy(minWidth),
                  y2: sy(minWidth),
              }) + text(`min ${formatWidth(minWidth)}`, box.left + box.width - 4, sy(minWidth) - 4, 'pk-note', 'end')
            : '';

    return el(
        'svg',
        {
            class: 'pk-chart__svg',
            viewBox: `0 0 ${W} ${height}`,
            width: W,
            height,
            role: 'img',
            'aria-label': `Plank template: stock width ${formatWidth(stock)} millimetres, widths at the frames from ${formatWidth(
                Math.min(...result.frames.map((frame) => frame.width)),
            )} to ${formatWidth(maxWidth)} millimetres`,
        },
        `<defs>
           <pattern id="pk-hatch-removed" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
             <line x1="0" y1="0" x2="0" y2="6" stroke="var(--color-text-faint)" stroke-width="1" />
           </pattern>
           <pattern id="pk-hatch-stealer" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
             <line x1="0" y1="0" x2="0" y2="6" stroke="var(--pk-warn)" stroke-width="1.4" />
           </pattern>
         </defs>` +
            valueAxisMarkup(axis, sy, box) +
            el('rect', {
                class: 'pk-plank__stock',
                x: box.left,
                y: stockY,
                width: box.width,
                height: baseY - stockY,
            }) +
            el('path', { class: 'pk-plank__kept', d: ribbonPath(edgeScreen, baseLine) }) +
            (removed ? el('path', { class: 'pk-plank__removed', d: removed }) : '') +
            (stealer ? el('path', { class: 'pk-plank__stealer', d: stealer }) : '') +
            ticks +
            el('line', { class: 'pk-plank__stock-line', x1: box.left, x2: box.left + box.width, y1: stockY, y2: stockY }) +
            minMark +
            el('path', { class: 'pk-plank__edge', d: pathOf(edgeScreen) }) +
            el('line', { class: 'pk-axis', x1: box.left, x2: box.left + box.width, y1: baseY, y2: baseY }) +
            text('mm', box.left, top - 6, 'pk-note', 'start') +
            text(`stock ${formatWidth(stock)}`, box.left + 6, stockY - 5, 'pk-note', 'start') +
            labels,
    );
}

// --- Раскладка реек ------------------------------------------------------

function layoutChart(result: PlankingResult, width: number): string {
    const W = Math.max(MIN_WIDTH, Math.round(width));
    const narrow = W < 560;
    const height = narrow ? 248 : 268;
    const left = narrow ? 38 : 46;
    const right = 14;
    const top = 14;
    const bottom = 38;
    const box: Box = { left, top, width: W - left - right, height: height - top - bottom };

    const lengths = result.frames.map((frame) => frame.length);
    const maxLength = Math.max(...lengths);
    const axis = niceAxis(0, maxLength * 1.03, 4);
    const sx = linearMap(0, result.hullExtent, box.left, box.left + box.width);
    const sy = linearMap(axis.min, axis.max, box.top + box.height, box.top);
    const curve = curveOf(result);
    const samples = narrow ? 100 : 170;
    const base = sampleCurve(curve, 0, result.hullExtent, samples);
    const hullTop: Sample[] = base.map((point) => ({ x: sx(point.x), y: sy(point.y) }));
    const hullBase: Sample[] = base.map((point) => ({ x: sx(point.x), y: sy(0) }));

    const seams = seamCurves(result, curve, samples, 40)
        .map((seam) => el('path', { class: 'pk-seam', d: pathOf(seam.points.map((point) => ({ x: sx(point.x), y: sy(point.y) }))) }))
        .join('');

    const regions = stealerRegions(result.frames);
    const coverage = result.plankCount * result.plankWidth;
    const coverageMarkup =
        regions.length > 0 && coverage < axis.max
            ? el('path', {
                  class: 'pk-stealer',
                  d: ribbonPath(
                      base.map((point) => ({ x: sx(point.x), y: sy(Math.max(point.y, coverage)) })),
                      base.map((point) => ({ x: sx(point.x), y: sy(Math.min(point.y, coverage)) })),
                  ),
              }) +
              el('line', {
                  class: 'pk-warn-line',
                  x1: box.left,
                  x2: box.left + box.width,
                  y1: sy(coverage),
                  y2: sy(coverage),
              }) +
              text(
                  `${result.plankCount} × ${formatWidth(result.plankWidth)} = ${formatLength(coverage)} mm`,
                  box.left + 4,
                  sy(coverage) + 13,
                  'pk-warn-note',
                  'start',
              )
            : '';

    return el(
        'svg',
        {
            class: 'pk-chart__svg',
            viewBox: `0 0 ${W} ${height}`,
            width: W,
            height,
            role: 'img',
            'aria-label': `Plank layout: ${result.plankCount} planks per side at ${result.frames.length} frames`,
        },
        valueAxisMarkup(axis, sy, box) +
            frameGuides(result.frames, sx, box) +
            el('path', { class: 'pk-hull', d: ribbonPath(hullTop, hullBase) }) +
            seams +
            el('path', { class: 'pk-sheer', d: pathOf(hullTop) }) +
            el('path', { class: 'pk-keel', d: pathOf(hullBase) }) +
            coverageMarkup +
            text('mm from the keel', box.left, top - 4, 'pk-note', 'start') +
            frameLabelsMarkup(result, sx, box.top + box.height + 18, 22),
    );
}

// --- Контроллер ----------------------------------------------------------

export function createCharts(root: HTMLElement, handlers: ChartHandlers): ChartsController {
    const section = root.querySelector<HTMLElement>('[data-charts]') ?? root;
    const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-chart-tab]'));
    const plots = new Map<ChartName, HTMLElement>();

    for (const name of CHART_NAMES) {
        const plot = root.querySelector<HTMLElement>(`[data-chart-plot="${name}"]`);
        if (!plot) throw new Error(`Planking calculator: missing chart plot "${name}"`);
        plots.set(name, plot);
    }

    const curvePlot = plots.get('curve')!;
    const tip = document.createElement('div');
    tip.className = 'pk-chart__tip';
    tip.hidden = true;
    tip.setAttribute('aria-hidden', 'true');
    curvePlot.append(tip);

    let result: PlankingResult | null = null;
    let state: PlankingFormState | null = null;
    let curveHit: CurveHit | null = null;
    let selected: number | null = null;
    let drag: DragState | null = null;
    /** Текущая ось кривой: сохраняется между перерисовками, чтобы не «прыгал» масштаб. */
    let displayAxis: Axis | null = null;
    let lastAxis: Axis = niceAxis(0, 1);
    let editing = false;
    let paintQueued = false;
    let lastRootWidth = -1;

    const editButton = root.querySelector<HTMLButtonElement>('[data-edit-points]');
    function setEditing(next: boolean): void {
        editing = next;
        if (editButton) {
            editButton.setAttribute('aria-pressed', String(editing));
            editButton.textContent = editing ? 'Lock points' : 'Edit points';
        }
        section.dataset.editing = String(editing);
    }
    editButton?.addEventListener('click', () => setEditing(!editing));
    setEditing(false);

    // --- Отрисовка ------------------------------------------------------

    function paint(): void {
        if (!result || !state) return;
        // На мобильном виден только один график: ширину скрытых берём у него.
        const visibleWidth = CHART_NAMES.map((name) => plots.get(name)!.clientWidth).find((width) => width > 0);
        const width = Math.max(MIN_WIDTH, Math.round(visibleWidth ?? root.clientWidth - 32));

        if (!result.ok || result.frames.length === 0) {
            curveHit = null;
            for (const name of CHART_NAMES) {
                const plot = plots.get(name)!;
                plot.innerHTML = `<p class="pk-chart__empty">${
                    result.issues.some((issue) => issue.severity === 'error')
                        ? 'Fix the input errors to see the chart.'
                        : 'The chart appears once the girths are entered.'
                }</p>`;
            }
            return;
        }

        const activeElement = document.activeElement;
        const focusedFrame =
            activeElement instanceof Element && activeElement.classList.contains('pk-hit')
                ? Number(activeElement.getAttribute('data-frame'))
                : null;

        // Ось не пересчитывается на каждом шаге: пока данные помещаются,
        // сохраняем текущую. Иначе при перетаскивании скачут и ось, и точка.
        const halfBeam = result.constants.a / 2;
        const dataMax = Math.max(1, ...result.frames.map((frame) => frame.length * halfBeam));
        // Запас сверху нужен для перетаскивания: иначе точка упирается в
        // верх оси уже через несколько миллиметров.
        if (!displayAxis) displayAxis = niceAxis(0, dataMax * 1.3, 4);
        const fits = dataMax <= displayAxis.max && dataMax >= displayAxis.max * 0.45;
        const axis = drag?.axis ?? (fits ? displayAxis : niceAxis(0, dataMax * 1.3, 4));
        const curve = curveChart(result, width, axis);
        curveHit = curve.hit;
        displayAxis = axis;
        lastAxis = axis;
        const plank = plankChart(result, width);
        const layout = layoutChart(result, width);

        const markup: Record<ChartName, string> = { curve: curve.markup, plank, layout };
        for (const name of CHART_NAMES) {
            const plot = plots.get(name)!;
            plot.innerHTML = markup[name];
            if (name === 'curve') plot.append(tip);
        }

        applyHighlight(selected);
        if (focusedFrame !== null) {
            const handle = curvePlot.querySelector<SVGElement>(`.pk-hit[data-frame="${focusedFrame}"]`);
            handle?.focus({ preventScroll: true });
        }
        if (selected === null) hideTip();
        else showTip(selected);
    }

    function requestPaint(): void {
        if (paintQueued) return;
        paintQueued = true;
        requestAnimationFrame(() => {
            paintQueued = false;
            paint();
        });
    }

    // --- Подсветка и подсказка -----------------------------------------

    function applyHighlight(index: number | null): void {
        for (const element of root.querySelectorAll<SVGElement>('[data-guide]')) {
            element.classList.toggle('is-on', Number(element.getAttribute('data-guide')) === index);
        }
        for (const element of root.querySelectorAll<SVGElement>('[data-marker]')) {
            element.classList.toggle('is-selected', Number(element.getAttribute('data-marker')) === index);
        }
    }

    function showTip(index: number): void {
        if (!result) return;
        const frame = result.frames[index - 1];
        const marker = curvePlot.querySelector<SVGElement>(`[data-marker="${index}"]`);
        if (!frame || !marker || !curveHit) {
            tip.hidden = true;
            return;
        }
        const midship = index === result.midshipIndex ? ' · MID' : '';
        const source = frame.source === 'measured' ? 'measured' : 'interpolated';
        const beam = (frame.length * result.constants.a) / 2;
        // Жирным и цветом — только L: это единственное редактируемое значение,
        // остальные пересчитываются из него.
        tip.innerHTML =
            `<strong>Frame ${index}${midship}</strong>` +
            `<span class="pk-chart__tip-value">L ${formatLength(frame.length)} mm</span>` +
            `<span class="pk-chart__tip-derived">B/2 ${formatLength(beam)} · w ${formatWidth(
                frame.width,
            )} · t ${formatWidth(frame.taper)} mm</span>` +
            `<span class="pk-chart__tip-note">${source}</span>`;
        tip.hidden = false;

        const cx = Number(marker.getAttribute('cx'));
        const cy = Number(marker.getAttribute('cy'));
        const ratioX = curvePlot.clientWidth / curveHit.width || 1;
        const ratioY = curvePlot.clientHeight / curveHit.height || 1;
        const x = Math.min(Math.max(cx * ratioX, 72), Math.max(72, curvePlot.clientWidth - 72));
        const y = cy * ratioY;
        // Сторона подсказки фиксируется на время жеста, чтобы она не
        // перескакивала с «выше точки» на «ниже точки».
        const below = drag?.tipBelow ?? y <= curvePlot.clientHeight - 104;
        tip.dataset.below = String(below);
        tip.style.left = `${x}px`;
        const top = y + (below ? 14 : -84);
        tip.style.top = `${Math.max(2, Math.min(top, curvePlot.clientHeight - 92))}px`;
    }

    function hideTip(): void {
        tip.hidden = true;
    }

    function select(index: number | null): void {
        selected = index;
        applyHighlight(index);
        if (index === null) hideTip();
        else showTip(index);
    }

    // --- Указатель ------------------------------------------------------

    function userPoint(event: PointerEvent): { x: number; y: number } | null {
        if (!curveHit) return null;
        // На время жеста используем геометрию, снятую при нажатии: иначе
        // прокрутка/сдвиг страницы меняют привязку и точка «скачет».
        const rect = drag?.rect ?? curvePlot.getBoundingClientRect();
        const hitWidth = drag?.hitWidth ?? curveHit.width;
        const hitHeight = drag?.hitHeight ?? curveHit.height;
        if (rect.width === 0 || rect.height === 0) return null;
        return {
            x: ((event.clientX - rect.left) / rect.width) * hitWidth,
            y: ((event.clientY - rect.top) / rect.height) * hitHeight,
        };
    }

    function sendLength(index: number, value: number): void {
        const rounded = Math.round(value * 10) / 10;
        if (!(rounded > 0)) return;
        if (state && state.lengths[index - 1] === rounded) return;
        handlers.onLengthChange(index, rounded);
    }

    curvePlot.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        const target = event.target;
        if (!(target instanceof Element)) return;
        const handle = target.closest<SVGElement>('.pk-hit');
        const point = userPoint(event);
        const index = handle
            ? Number(handle.getAttribute('data-frame'))
            : point && curveHit
              ? curveHit.frameAt(point.x)
              : null;
        if (index === null || !Number.isInteger(index) || !curveHit) {
            select(null);
            return;
        }
        select(index);
        if (!editing) return;
        event.preventDefault();
        const marker = curvePlot.querySelector<SVGElement>(`[data-marker="${index}"]`);
        const markerY = marker ? Number(marker.getAttribute('cy')) : 0;
        const ratioY = curvePlot.clientHeight / (curveHit.height || 1);
        const rect = curvePlot.getBoundingClientRect();
        drag = {
            index,
            pointerId: event.pointerId,
            startY: event.clientY,
            moved: false,
            axis: lastAxis,
            rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
            hitWidth: curveHit.width,
            hitHeight: curveHit.height,
            tipBelow: markerY * ratioY <= curvePlot.clientHeight - 104,
            pending: null,
            scheduled: false,
        };
        try {
            curvePlot.setPointerCapture(event.pointerId);
        } catch {
            // Захват не критичен: жест продолжится, пока указатель над графиком.
        }
    });

    // Касание по точке не должно прокручивать страницу: иначе браузер
    // забирает жест и присылает pointercancel вместо pointermove.
    curvePlot.addEventListener(
        'touchstart',
        (event) => {
            if (!editing) return;
            const target = event.target;
            if (target instanceof Element && target.closest('.pk-hit')) event.preventDefault();
        },
        { passive: false },
    );

    curvePlot.addEventListener('pointermove', (event) => {
        if (!drag || event.pointerId !== drag.pointerId) {
            if (event.pointerType === 'mouse' && curveHit) {
                const point = userPoint(event);
                const index = point ? curveHit.frameAt(point.x) : null;
                applyHighlight(index ?? selected);
                if (index !== null) showTip(index);
                else if (selected === null) hideTip();
            }
            return;
        }
        if (!drag.moved) {
            if (Math.abs(event.clientY - drag.startY) < 3) return;
            drag.moved = true;
        }
        const point = userPoint(event);
        if (!point) return;
        const value = curveHit?.valueAt(point.y);
        if (value === undefined) return;
        drag.pending = value;
        if (drag.scheduled) return;
        drag.scheduled = true;
        requestAnimationFrame(() => {
            if (!drag) return;
            drag.scheduled = false;
            const next = drag.pending;
            drag.pending = null;
            if (next === null) return;
            sendLength(drag.index, next);
        });
    });

    const endDrag = (event: PointerEvent): void => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const index = drag.index;
        drag = null;
        try {
            if (curvePlot.hasPointerCapture(event.pointerId)) curvePlot.releasePointerCapture(event.pointerId);
        } catch {
            // Указатель уже отпущен.
        }
        requestPaint();
        if (index !== null) showTip(index);
    };
    curvePlot.addEventListener('pointerup', endDrag);
    curvePlot.addEventListener('pointercancel', endDrag);

    curvePlot.addEventListener('pointerleave', () => {
        if (drag) return;
        applyHighlight(selected);
        if (selected === null) hideTip();
        else showTip(selected);
    });

    curvePlot.addEventListener('focusin', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const handle = target.closest<SVGElement>('.pk-hit');
        if (!handle) return;
        const index = Number(handle.getAttribute('data-frame'));
        if (!Number.isInteger(index)) return;
        select(index);
    });

    curvePlot.addEventListener('keydown', (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const handle = target.closest<SVGElement>('.pk-hit');
        if (!handle) return;
        const index = Number(handle.getAttribute('data-frame'));
        const frame = result?.frames[index - 1];
        if (!frame || !state) return;

        if (event.key === 'Home') {
            const required = index === 1 || index === state.frameCount || index === state.midshipIndex;
            if (required) return;
            event.preventDefault();
            handlers.onLengthChange(index, null);
            return;
        }

        const step = event.shiftKey ? 1 : 0.1;
        let delta: number | null = null;
        if (event.key === 'ArrowUp' || event.key === 'ArrowRight') delta = step;
        else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') delta = -step;
        else if (event.key === 'PageUp') delta = 5;
        else if (event.key === 'PageDown') delta = -5;
        if (delta === null) return;
        event.preventDefault();
        const next = Math.max(0.1, Math.round((frame.length + delta) * 10) / 10);
        handlers.onLengthChange(index, next);
    });

    // --- Вкладки --------------------------------------------------------

    function activate(name: ChartName, focus = false): void {
        section.dataset.active = name;
        for (const tab of tabs) {
            const active = tab.dataset.chartTab === name;
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active ? 0 : -1;
            if (active && focus) tab.focus();
        }
        requestPaint();
    }

    for (const tab of tabs) {
        tab.addEventListener('click', () => {
            const name = tab.dataset.chartTab as ChartName | undefined;
            if (name) activate(name);
        });
    }

    const tabList = root.querySelector<HTMLElement>('[role="tablist"]');
    tabList?.addEventListener('keydown', (event) => {
        const current = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
        const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
        const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
        let next = -1;
        if (forward) next = (current + 1) % tabs.length;
        else if (back) next = (current - 1 + tabs.length) % tabs.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabs.length - 1;
        if (next < 0) return;
        event.preventDefault();
        const name = tabs[next]?.dataset.chartTab as ChartName | undefined;
        if (name) activate(name, true);
    });

    // Ширина графика меняется при повороте экрана и на десктопе.
    const observer = new ResizeObserver(() => {
        const width = root.clientWidth;
        if (Math.abs(width - lastRootWidth) < 1) return;
        lastRootWidth = width;
        requestPaint();
    });
    observer.observe(root);

    return {
        render(nextResult, nextState) {
            result = nextResult;
            state = nextState;
            if (selected !== null && selected > nextState.frameCount) selected = null;
            paint();
        },
        select,
    };
}
