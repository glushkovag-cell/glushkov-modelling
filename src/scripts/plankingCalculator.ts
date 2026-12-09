/**
 * Клиентская часть калькулятора ширины планки обшивки.
 *
 * Состояние формы хранит только введённые значения (src/lib/planking/state.ts);
 * после каждого изменения ядро пересчитывает таблицу целиком. Строки таблицы
 * пересоздаются только при изменении числа шпангоутов; при вводе обновляются
 * значения, подсказки и пометки, поэтому фокус и курсор не сбиваются.
 */

import { DEFAULTS } from '../lib/planking/constants.ts';
import { computePlanks } from '../lib/planking/compute.ts';
import { formatInputValue, formatLength, formatWidth } from '../lib/planking/format.ts';
import {
    clearSpacings,
    enteredSpacingCount,
    exampleState,
    parseNumber,
    resizeFrames,
    setLength,
    setMidship,
    setSpacing,
    toInput,
    type PlankingFormState,
} from '../lib/planking/state.ts';
import type { PlankingConstants, PlankingIssue, PlankingResult } from '../lib/planking/types.ts';
import { createCharts } from './plankingChart.ts';
import { createFileActions } from './plankingFiles.ts';

const root = document.querySelector<HTMLElement>('[data-planking]');
if (root) init(root);

function init(container: HTMLElement): void {
    const $ = <T extends Element>(selector: string): T => {
        const el = container.querySelector<T>(selector);
        if (!el) throw new Error(`Planking calculator: missing ${selector}`);
        return el;
    };

    const panel = $<HTMLElement>('.pk-panel');
    const panelToggle = $<HTMLButtonElement>('[data-panel-toggle]');
    const frameCountInput = $<HTMLInputElement>('[data-field="frameCount"]');
    const plankWidthInput = $<HTMLInputElement>('[data-field="plankWidth"]');
    const midshipSelect = $<HTMLSelectElement>('[data-field="midshipIndex"]');
    const hullLengthInput = $<HTMLInputElement>('[data-field="hullLength"]');
    const interpolationSelect = $<HTMLSelectElement>('[data-field="interpolation"]');
    const anchorFirst = $<HTMLInputElement>('[data-anchor="first"]');
    const anchorMid = $<HTMLInputElement>('[data-anchor="mid"]');
    const anchorLast = $<HTMLInputElement>('[data-anchor="last"]');
    const midLabel = $<HTMLLabelElement>('[data-mid-label]');
    const hullHint = $<HTMLElement>('[data-hull-hint]');
    const spacingHint = $<HTMLElement>('[data-spacing-hint]');
    const clearSpacingsButton = $<HTMLButtonElement>('[data-clear-spacings]');
    const resetConstantsButton = $<HTMLButtonElement>('[data-reset-constants]');
    const resetExampleButton = $<HTMLButtonElement>('[data-reset-example]');
    const status = $<HTMLElement>('[data-status]');
    const summary = $<HTMLElement>('[data-summary]');
    const issuesList = $<HTMLUListElement>('[data-issues]');
    const rows = $<HTMLTableSectionElement>('[data-rows]');
    const tableWrap = $<HTMLElement>('.pk-table-wrap');
    const detailsToggle = $<HTMLButtonElement>('[data-details-toggle]');
    const constantInputs = [...container.querySelectorAll<HTMLInputElement>('[data-constant]')];

    let state: PlankingFormState = exampleState();
    let renderedFrameCount = -1;
    let lastResult: PlankingResult | null = null;
    let firstUpdate = true;

    // Диаграммы живут рядом с таблицей: перетаскивание точки на кривой —
    // такой же ввод замера, как ячейка таблицы.
    const charts = createCharts(container, {
        onLengthChange(index, value) {
            state = setLength(state, index, value);
            update();
        },
    });

    // Файлы, печать и автосохранение. Импорт заменяет состояние целиком,
    // поэтому таблица пересобирается так же, как при смене числа шпангоутов.
    const files = createFileActions(container, {
        getState: () => state,
        getResult: () => lastResult,
        applyState(next) {
            state = next;
            renderedFrameCount = -1;
            update();
        },
    });
    const restored = files.restore();
    if (restored) {
        state = restored;
        renderedFrameCount = -1;
    }

    // --- Обработчики ----------------------------------------------------

    panelToggle.addEventListener('click', () => {
        const collapsed = panel.dataset.collapsed !== 'true';
        panel.dataset.collapsed = String(collapsed);
        panelToggle.setAttribute('aria-expanded', String(!collapsed));
    });

    detailsToggle.addEventListener('click', () => {
        const on = tableWrap.dataset.details !== 'on';
        tableWrap.dataset.details = on ? 'on' : 'off';
        detailsToggle.setAttribute('aria-pressed', String(on));
        detailsToggle.textContent = on ? 'Fewer columns' : 'More columns';
    });

    // Число шпангоутов применяется при выходе из поля: иначе ввод «12»
    // на мгновение создаёт 3 шпангоута и отбрасывает введённые значения.
    const applyFrameCount = () => {
        const value = parseNumber(frameCountInput.value);
        if (value === null || !Number.isFinite(value)) {
            frameCountInput.value = String(state.frameCount);
            return;
        }
        const resized = resizeFrames(state, value);
        state = resized.state;
        frameCountInput.value = String(state.frameCount);
        status.textContent = discardMessage(resized.discardedLengths, resized.discardedSpacings, state.frameCount);
        update();
    };
    frameCountInput.addEventListener('change', applyFrameCount);
    frameCountInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            applyFrameCount();
        }
    });

    plankWidthInput.addEventListener('input', () => {
        state = { ...state, plankWidth: parseNumber(plankWidthInput.value) };
        update();
    });

    midshipSelect.addEventListener('change', () => {
        state = setMidship(state, Number(midshipSelect.value));
        update();
    });

    hullLengthInput.addEventListener('input', () => {
        state = { ...state, hullLength: parseNumber(hullLengthInput.value) };
        update();
    });

    interpolationSelect.addEventListener('change', () => {
        state = { ...state, interpolation: interpolationSelect.value === 'parabola' ? 'parabola' : 'pchip' };
        update();
    });

    const anchorIndex = (input: HTMLInputElement): number => {
        if (input === anchorFirst) return 1;
        if (input === anchorLast) return state.frameCount;
        return state.midshipIndex;
    };
    for (const input of [anchorFirst, anchorMid, anchorLast]) {
        input.addEventListener('input', () => {
            state = setLength(state, anchorIndex(input), parseNumber(input.value));
            update();
        });
    }

    for (const input of constantInputs) {
        input.addEventListener('input', () => {
            const key = input.dataset.constant as keyof PlankingConstants;
            const value = parseNumber(input.value);
            state = { ...state, constants: { ...state.constants, [key]: value ?? DEFAULTS[key] } };
            update();
        });
    }

    clearSpacingsButton.addEventListener('click', () => {
        state = clearSpacings(state);
        status.textContent = 'Entered spacings cleared; frames are spaced evenly.';
        update();
    });

    resetConstantsButton.addEventListener('click', () => {
        state = { ...state, constants: { ...DEFAULTS } };
        for (const input of constantInputs) input.value = '';
        update();
    });

    resetExampleButton.addEventListener('click', () => {
        if (!window.confirm('Replace all entered values with the example?')) return;
        state = exampleState();
        status.textContent = 'Example restored.';
        update();
    });

    // Ввод в ячейках таблицы — через делегирование.
    rows.addEventListener('input', (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement)) return;
        const value = parseNumber(input.value);
        if (input.dataset.kind === 'stem-gap') {
            state = { ...state, stemToFirst: value };
            update();
            return;
        }
        if (input.dataset.kind === 'stern-gap') {
            state = { ...state, lastToStern: value };
            update();
            return;
        }
        const index = Number(input.dataset.index);
        if (input.dataset.kind === 'length') state = setLength(state, index, value);
        else if (input.dataset.kind === 'spacing') state = setSpacing(state, index, value);
        else return;
        update();
    });

    // После ухода из поля значение приводится к единому виду (4,5 → 4.5).
    container.addEventListener('focusout', (event) => {
        if (event.target instanceof HTMLInputElement) window.setTimeout(update, 0);
    });

    // Фокус в ячейке таблицы подсвечивает тот же шпангоут на диаграммах.
    rows.addEventListener('focusin', (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement)) return;
        const index = Number(input.dataset.index);
        if (Number.isInteger(index)) charts.select(index);
    });
    rows.addEventListener('focusout', () => charts.select(null));

    update();

    // --- Отрисовка ------------------------------------------------------

    function update(): void {
        const result = computePlanks(toInput(state));
        lastResult = result;
        if (renderedFrameCount !== state.frameCount) {
            buildRows(state.frameCount);
            buildMidshipOptions(state.frameCount);
            renderedFrameCount = state.frameCount;
        }
        renderPanel(result);
        renderSummary(result);
        renderIssues(result);
        renderRows(result);
        charts.render(result, state);
        files.sync(result);
        // Первая отрисовка не сохраняется: пока пользователь ничего не менял,
        // в localStorage не должно появляться состояние примера.
        if (firstUpdate) firstUpdate = false;
        else files.scheduleSave(state);
    }

    /** Значение поля, если пользователь сейчас его не редактирует. */
    function sync(input: HTMLInputElement, value: number | null): void {
        if (document.activeElement === input) return;
        const next = formatInputValue(value);
        const current = parseNumber(input.value);
        // Невалидный ввод не стирается: пользователь должен видеть, что исправить.
        if (current !== null && Number.isNaN(current)) return;
        if (input.value !== next) input.value = next;
    }

    function renderPanel(result: PlankingResult): void {
        if (document.activeElement !== frameCountInput) frameCountInput.value = String(state.frameCount);
        sync(plankWidthInput, state.plankWidth);
        midshipSelect.value = String(state.midshipIndex);
        sync(hullLengthInput, state.hullLength);
        interpolationSelect.value = state.interpolation;
        for (const input of constantInputs) {
            const key = input.dataset.constant as keyof PlankingConstants;
            const value = state.constants[key];
            sync(input, value === DEFAULTS[key] ? null : value);
        }

        sync(anchorFirst, state.lengths[0] ?? null);
        sync(anchorMid, state.lengths[state.midshipIndex - 1] ?? null);
        sync(anchorLast, state.lengths[state.frameCount - 1] ?? null);
        anchorLast.previousElementSibling!.textContent = `Last (${state.frameCount})`;
        anchorFirst.previousElementSibling!.textContent = 'First (1)';
        midLabel.textContent = `Mid (${state.midshipIndex})`;

        hullLengthInput.placeholder = result.ok ? formatLength(result.hullLength) : '';
        hullHint.textContent = result.ok ? hullHintText(result) : '';

        const entered = enteredSpacingCount(state);
        spacingHint.textContent =
            entered === 0
                ? 'Frames are spaced evenly. Enter spacings in the table (More columns on a phone); entered values stay fixed.'
                : `${entered} of ${state.frameCount - 1} spacings entered; the rest share the remaining hull length.`;
        clearSpacingsButton.disabled = entered === 0;

        const fields: Array<[HTMLElement, (i: PlankingIssue) => boolean]> = [
            [frameCountInput, (i) => i.field === 'frameCount'],
            [plankWidthInput, (i) => i.field === 'plankWidth'],
            [midshipSelect, (i) => i.field === 'midshipIndex'],
            [hullLengthInput, (i) => i.field === 'hullLength' && i.severity === 'error'],
            [anchorFirst, (i) => isFrameError(i, 1)],
            [anchorMid, (i) => isFrameError(i, state.midshipIndex)],
            [anchorLast, (i) => isFrameError(i, state.frameCount)],
            ...constantInputs.map(
                (input): [HTMLElement, (i: PlankingIssue) => boolean] => [
                    input,
                    (i) => i.field === `constants.${input.dataset.constant}`,
                ],
            ),
        ];
        for (const [element, match] of fields) {
            const issue = result.issues.find((i) => i.severity === 'error' && match(i));
            markField(element, issue);
        }
    }

    function renderSummary(result: PlankingResult): void {
        const errors = result.issues.filter((i) => i.severity === 'error').length;
        if (!result.ok) {
            summary.innerHTML = '';
            const p = document.createElement('p');
            p.className = 'pk-summary__error';
            p.style.margin = '0';
            p.textContent = `Fix ${errors} input ${errors === 1 ? 'error' : 'errors'} to calculate.`;
            summary.append(p);
            return;
        }
        const mid = result.frames[result.midshipIndex - 1]!;
        const narrowest = result.frames.reduce((min, f) => (f.width < min.width ? f : min));
        const warnings = result.issues.filter((i) => i.severity === 'warning').length;
        summary.replaceChildren(
            summaryItem('Planks per side', String(result.plankCount)),
            summaryItem('At midship', formatWidth(mid.width), 'mm'),
            summaryItem('Narrowest', formatWidth(narrowest.width), `mm · frame ${narrowest.index}`),
            summaryItem('Warnings', String(warnings)),
        );
    }

    function renderIssues(result: PlankingResult): void {
        // Предупреждения по конкретным шпангоутам показываются в строках таблицы.
        const general = result.issues.filter(
            (i) => i.frameIndex === undefined || i.severity === 'error' || i.code === 'midship_not_max',
        );
        issuesList.replaceChildren(
            ...general.map((issue) => {
                const li = document.createElement('li');
                li.className = `pk-issue pk-issue--${issue.severity}`;
                li.textContent = issue.message;
                return li;
            }),
        );
    }

    function buildRows(frameCount: number): void {
        const fragment = document.createDocumentFragment();

        // Строка носового зазора: сегмент stem–1 без данных шпангоута.
        const stem = document.createElement('tr');
        stem.className = 'pk-row--gap';
        stem.dataset.gap = 'stem';
        stem.innerHTML = `
          <th scope="row"><span class="pk-frame">stem–1</span></th>
          <td class="pk-col-detail">
            <input class="pk-input pk-cell-input" type="text" inputmode="decimal" autocomplete="off"
                   data-kind="stem-gap"
                   aria-label="Distance from the stem to frame 1, mm" />
            <span class="pk-source" data-role="gap-source"></span>
          </td>
          <td class="pk-col-detail pk-num" data-role="x">0</td>
          <td class="pk-num">—</td>
          <td class="pk-num">—</td>
          <td class="pk-num">—</td>
          <td class="pk-col-detail"></td>`;
        fragment.append(stem);

        for (let index = 1; index <= frameCount; index += 1) {
            const tr = document.createElement('tr');
            tr.dataset.frame = String(index);
            const pair = index < frameCount ? `${index}–${index + 1}` : `${index}–stern`;
            tr.innerHTML = `
              <th scope="row"><span class="pk-frame">${pair}</span><span class="pk-frame-tag" hidden>MID</span></th>
              <td class="pk-col-detail">${
                  index < frameCount
                      ? `<input class="pk-input pk-cell-input" type="text" inputmode="decimal" autocomplete="off"
                           data-kind="spacing" data-index="${index}"
                           aria-label="Spacing between frames ${index} and ${index + 1}, mm" />
                         <span class="pk-source" data-role="spacing-source"></span>`
                      : `<input class="pk-input pk-cell-input" type="text" inputmode="decimal" autocomplete="off"
                           data-kind="stern-gap"
                           aria-label="Distance from frame ${index} to the sternpost, mm" />
                         <span class="pk-source" data-role="gap-source"></span>`
              }</td>
              <td class="pk-col-detail pk-num" data-role="x"></td>
              <td>
                <input class="pk-input pk-cell-input" type="text" inputmode="decimal" autocomplete="off"
                       data-kind="length" data-index="${index}" aria-label="Girth at frame ${index}, mm" />
                <span class="pk-source" data-role="length-source"></span>
              </td>
              <td class="pk-num" data-role="width"></td>
              <td class="pk-num" data-role="taper"></td>
              <td class="pk-col-detail"><ul class="pk-notes" data-role="notes"></ul></td>`;
            fragment.append(tr);
        }
        rows.replaceChildren(fragment);
    }

    function buildMidshipOptions(frameCount: number): void {
        midshipSelect.replaceChildren(
            ...Array.from({ length: frameCount - 2 }, (_, i) => {
                const option = document.createElement('option');
                option.value = String(i + 2);
                option.textContent = `Frame ${i + 2}`;
                return option;
            }),
        );
    }

    function renderRows(result: PlankingResult): void {
        const stemRow = rows.querySelector<HTMLTableRowElement>('tr[data-gap="stem"]');
        if (stemRow) {
            const input = stemRow.querySelector<HTMLInputElement>('[data-kind="stem-gap"]')!;
            sync(input, state.stemToFirst);
            input.placeholder = result.ok ? formatLength(result.stemGap) : '—';
            const source = stemRow.querySelector<HTMLElement>('[data-role="gap-source"]')!;
            source.dataset.source = state.stemToFirst !== null ? 'entered' : 'auto';
            source.textContent = state.stemToFirst !== null ? 'entered' : 'auto';
            markField(input, result.issues.find((issue) => issue.field === 'stemToFirst'));
            stemRow.querySelector<HTMLElement>('[data-role="x"]')!.textContent = '0';
        }

        for (const tr of rows.querySelectorAll<HTMLTableRowElement>('tr[data-frame]')) {
            const index = Number(tr.dataset.frame);
            const frame = result.ok ? result.frames[index - 1] : undefined;
            const isMid = index === state.midshipIndex;
            tr.dataset.midship = String(isMid);
            tr.querySelector<HTMLElement>('.pk-frame-tag')!.hidden = !isMid;

            const lengthInput = tr.querySelector<HTMLInputElement>('[data-kind="length"]')!;
            sync(lengthInput, state.lengths[index - 1] ?? null);
            lengthInput.placeholder = frame ? formatLength(frame.length) : '—';
            const lengthSource = tr.querySelector<HTMLElement>('[data-role="length-source"]')!;
            const measured = state.lengths[index - 1] !== null;
            const anchor = index === 1 || index === state.frameCount || isMid;
            lengthSource.dataset.source = measured ? 'measured' : 'interpolated';
            lengthSource.textContent = measured ? 'measured' : anchor ? 'required' : 'interpolated';
            markField(lengthInput, result.issues.find((i) => isFrameError(i, index)));

            const spacingInput = tr.querySelector<HTMLInputElement>('[data-kind="spacing"]');
            if (spacingInput) {
                const entered = state.spacings[index - 1] ?? null;
                sync(spacingInput, entered);
                const spacing = result.ok ? result.spacings[index - 1] : undefined;
                spacingInput.placeholder = spacing ? formatLength(spacing.value) : '—';
                const source = tr.querySelector<HTMLElement>('[data-role="spacing-source"]')!;
                source.dataset.source = entered !== null ? 'entered' : 'computed';
                source.textContent = entered !== null ? 'entered' : 'computed';
                markField(
                    spacingInput,
                    result.issues.find((i) => i.code === 'spacing_invalid' && i.frameIndex === index),
                );
            }

            const sternInput = tr.querySelector<HTMLInputElement>('[data-kind="stern-gap"]');
            if (sternInput) {
                sync(sternInput, state.lastToStern);
                sternInput.placeholder = result.ok ? formatLength(result.sternGap) : '—';
                const source = tr.querySelector<HTMLElement>('[data-role="gap-source"]')!;
                source.dataset.source = state.lastToStern !== null ? 'entered' : 'auto';
                source.textContent = state.lastToStern !== null ? 'entered' : 'auto';
                markField(sternInput, result.issues.find((issue) => issue.field === 'lastToStern'));
            }

            tr.querySelector<HTMLElement>('[data-role="x"]')!.textContent = frame ? formatLength(frame.x) : '—';
            tr.querySelector<HTMLElement>('[data-role="width"]')!.textContent = frame ? formatWidth(frame.width) : '—';
            const taper = tr.querySelector<HTMLElement>('[data-role="taper"]')!;
            taper.textContent = frame ? formatWidth(frame.taper) : '—';
            taper.classList.toggle('pk-num--warn', Boolean(frame && frame.taper < 0));

            const notes = tr.querySelector<HTMLUListElement>('[data-role="notes"]')!;
            notes.replaceChildren(
                ...result.issues
                    .filter((i) => i.frameIndex === index && i.severity !== 'info')
                    .map((issue) => {
                        const li = document.createElement('li');
                        if (issue.severity === 'error') li.className = 'pk-notes__error';
                        li.textContent = noteText(issue);
                        return li;
                    }),
            );
        }
    }
}

// --- Вспомогательные функции ---------------------------------------------

function isFrameError(issue: PlankingIssue, index: number): boolean {
    return (
        issue.severity === 'error' &&
        issue.frameIndex === index &&
        (issue.field === 'measurements' || issue.code === 'interpolated_nonpositive')
    );
}

function markField(element: HTMLElement, issue: PlankingIssue | undefined): void {
    const holder = element.closest('.pk-field') ?? element.parentElement;
    const existing = holder?.querySelector<HTMLElement>(':scope > .pk-field-error');
    if (issue) {
        element.setAttribute('aria-invalid', 'true');
        // В таблице сообщение выводится в колонке Notes, в панели — под полем.
        if (holder?.classList.contains('pk-field')) {
            const message = existing ?? document.createElement('p');
            message.className = 'pk-field-error';
            message.textContent = issue.message;
            if (!existing) holder.append(message);
        }
    } else {
        element.removeAttribute('aria-invalid');
        existing?.remove();
    }
}

function summaryItem(label: string, value: string, unit?: string): HTMLElement {
    const item = document.createElement('div');
    item.className = 'pk-summary__item';
    const l = document.createElement('span');
    l.className = 'pk-summary__label';
    l.textContent = label;
    const v = document.createElement('span');
    v.className = 'pk-summary__value';
    v.textContent = value;
    if (unit) {
        const small = document.createElement('small');
        small.textContent = ` ${unit}`;
        v.append(small);
    }
    item.append(l, v);
    return item;
}

function hullHintText(result: PlankingResult): string {
    const total = `Stem to sternpost: ${formatLength(result.hullExtent)} mm.`;
    switch (result.hullLengthSource) {
        case 'estimated':
            return `Estimated from the midship girth: ${formatLength(result.hullLength)} mm between the first and last frames. ${total}`;
        case 'spacings':
            return `Sum of spacings: ${formatLength(result.hullLength)} mm between the first and last frames. ${total}`;
        default:
            return total;
    }
}

/** Короткая форма сообщения для колонки Notes: без префикса «Frame N:». */
function noteText(issue: PlankingIssue): string {
    return issue.message.replace(/^Frame \d+:\s*/, '');
}

function discardMessage(lengths: number, spacings: number, frameCount: number): string {
    const parts: string[] = [];
    if (lengths > 0) parts.push(`${lengths} measured ${lengths === 1 ? 'girth' : 'girths'}`);
    if (spacings > 0) parts.push(`${spacings} entered ${spacings === 1 ? 'spacing' : 'spacings'}`);
    return parts.length ? `${parts.join(' and ')} beyond frame ${frameCount} discarded.` : '';
}
