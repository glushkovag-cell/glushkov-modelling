/**
 * Обмен файлами и локальное сохранение калькулятора ширины планки.
 *
 * JSON-пресет восстанавливает состояние полностью; CSV — это ведомость
 * шпангоутов, её импорт заменяет замеры и введённые расстояния. Планка
 * скачивается отдельным SVG в масштабе 1:1 и печатается по листам A4 с
 * контрольной линейкой.
 *
 * Состояние сохраняется в localStorage с задержкой после последнего
 * изменения; при открытии страницы оно восстанавливается.
 */

import { parseCsv, toCsv } from '../lib/planking/csv.ts';
import { parsePresetJson, buildPreset, serializePreset } from '../lib/planking/preset.ts';
import {
    A4_LANDSCAPE,
    plankSvgDocument,
    printPageSvg,
    printTiles,
    stationAxis,
    type PrintAxis,
} from '../lib/planking/print.ts';
import { resizeFrames, type PlankingFormState } from '../lib/planking/state.ts';
import {
    browserStorage,
    loadPrintAxis,
    loadSavedSession,
    savePrintAxis,
    saveSession,
    type PlankingStorage,
} from '../lib/planking/storage.ts';
import type { PlankingResult } from '../lib/planking/types.ts';

export interface FileActionsOptions {
    getState(): PlankingFormState;
    getResult(): PlankingResult | null;
    /** Применить состояние из файла: перестроить таблицу и пересчитать. */
    applyState(state: PlankingFormState): void;
}

export interface FileActions {
    /** Вернуть сохранённое состояние (если оно есть) и показать пометку. */
    restore(): PlankingFormState | null;
    /** Сохранить состояние после изменения (с задержкой). */
    scheduleSave(state: PlankingFormState): void;
    /** Включить или выключить кнопки, которым нужен готовый расчёт. */
    sync(result: PlankingResult | null): void;
}

type ImportError = { path?: string; row?: number; message: string };

const MAX_SHOWN_ERRORS = 8;

function timestamp(): string {
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    return (
        `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
        `-${pad(now.getHours())}${pad(now.getMinutes())}`
    );
}

function clock(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function download(filename: string, content: string, mime: string): void {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
}

export function createFileActions(root: HTMLElement, options: FileActionsOptions): FileActions {
    const status = root.querySelector<HTMLElement>('[data-io-status]');
    const errorsList = root.querySelector<HTMLUListElement>('[data-io-errors]');
    const localNote = root.querySelector<HTMLElement>('[data-local-note]');
    const fileInput = root.querySelector<HTMLInputElement>('[data-import-input]');
    const importButton = root.querySelector<HTMLButtonElement>('[data-import]');
    const exportJson = root.querySelector<HTMLButtonElement>('[data-export="json"]');
    const exportCsv = root.querySelector<HTMLButtonElement>('[data-export="csv"]');
    const exportSvg = root.querySelector<HTMLButtonElement>('[data-export="svg"]');
    const printButton = root.querySelector<HTMLButtonElement>('[data-print]');
    const axisButtons = [...root.querySelectorAll<HTMLButtonElement>('[data-axis]')];
    const axisNote = root.querySelector<HTMLElement>('[data-axis-note]');
    const storage: PlankingStorage | null = browserStorage();
    let axis: PrintAxis = loadPrintAxis(storage);

    let saveTimer: number | null = null;
    let pendingState: PlankingFormState | null = null;
    /** Номер печати: поздний afterprint прошлой печати не должен трогать новую. */
    let printSession = 0;

    const setStatus = (message: string): void => {
        if (status) status.textContent = message;
    };

    const clearErrors = (): void => {
        errorsList?.replaceChildren();
    };

    const showErrors = (title: string, errors: ImportError[]): void => {
        setStatus(title);
        if (!errorsList) return;
        const items = errors.slice(0, MAX_SHOWN_ERRORS).map((error) => {
            const li = document.createElement('li');
            const where = error.row !== undefined ? `Row ${error.row}: ` : error.path ? `${error.path}: ` : '';
            li.textContent = `${where}${error.message}`;
            return li;
        });
        if (errors.length > MAX_SHOWN_ERRORS) {
            const li = document.createElement('li');
            li.textContent = `…and ${errors.length - MAX_SHOWN_ERRORS} more.`;
            items.push(li);
        }
        errorsList.replaceChildren(...items);
    };

    const note = (savedAt: string | null): void => {
        if (!localNote) return;
        if (!storage) {
            localNote.textContent = 'Autosave is unavailable: this browser blocks local storage.';
            return;
        }
        const time = savedAt ? clock(savedAt) : '';
        localNote.textContent = time
            ? `Autosaved in this browser at ${time}.`
            : 'Changes are saved in this browser.';
    };

    note(null);
    applyAxis();

    // --- Ось шаблона 1:1 -------------------------------------------------

    function applyAxis(): void {
        for (const button of axisButtons) {
            button.setAttribute('aria-pressed', String(button.dataset.axis === axis));
        }
        const result = options.getResult();
        if (!axisNote) return;
        if (!result || !result.ok) {
            axisNote.textContent =
                axis === 'surface'
                    ? '1:1 template: stations along the hull surface (estimated development).'
                    : '1:1 template: stations along the keel, as in the table.';
            return;
        }
        const stations = stationAxis(result, axis);
        if (stations.axis === 'keel') {
            axisNote.textContent = '1:1 template: stations along the keel, as in the table.';
            return;
        }
        const extra = stations.total - result.hullLength;
        const percent = (stations.factor - 1) * 100;
        axisNote.textContent =
            `1:1 template: stations along the hull surface — ` +
            `${extra >= 0 ? '+' : '−'}${Math.abs(extra).toFixed(1)} mm ` +
            `(${Math.abs(percent).toFixed(1)}%) against the keel, averaged over the plank bands.`;
    }

    for (const button of axisButtons) {
        button.addEventListener('click', () => {
            const next = button.dataset.axis;
            if (next !== 'keel' && next !== 'surface') return;
            axis = next;
            savePrintAxis(storage, axis);
            applyAxis();
            clearErrors();
            setStatus(
                axis === 'surface'
                    ? '1:1 axis: along the hull surface (estimated development).'
                    : '1:1 axis: along the keel.',
            );
        });
    }

    // --- Сохранение ------------------------------------------------------

    const flushSave = (): void => {
        if (saveTimer !== null) {
            window.clearTimeout(saveTimer);
            saveTimer = null;
        }
        const state = pendingState;
        pendingState = null;
        if (!state) return;
        note(saveSession(storage, state));
    };

    window.addEventListener('pagehide', flushSave);

    // --- Импорт ----------------------------------------------------------

    const applyImport = (text: string, filename: string): void => {
        clearErrors();
        const trimmed = text.replace(/^\uFEFF/, '').trimStart();
        const isJson = trimmed.startsWith('{') || /\.json$/i.test(filename);

        if (isJson) {
            const parsed = parsePresetJson(text);
            if (!parsed.ok) {
                showErrors(`Could not import ${filename}.`, parsed.errors);
                return;
            }
            options.applyState(parsed.state);
            setStatus(`Imported preset ${filename}.`);
            return;
        }

        const state = options.getState();
        const imported = parseCsv(text, { frameCount: state.frameCount });
        if (!imported.ok || !imported.data) {
            showErrors(`Could not import ${filename}.`, imported.errors);
            return;
        }
        let next = resizeFrames(state, imported.data.frameCount).state;
        if (imported.data.lengths) next = { ...next, lengths: imported.data.lengths };
        if (imported.data.spacings) next = { ...next, spacings: imported.data.spacings };
        options.applyState(next);
        const notes = imported.notes.length ? ` ${imported.notes.join(' ')}` : '';
        setStatus(`Imported table ${filename}.${notes}`);
    };

    importButton?.addEventListener('click', () => fileInput?.click());

    fileInput?.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        try {
            const text = await file.text();
            applyImport(text, file.name);
        } catch {
            showErrors(`Could not read ${file.name}.`, [{ message: 'The file could not be read.' }]);
        }
    });

    // --- Экспорт ---------------------------------------------------------

    exportJson?.addEventListener('click', () => {
        clearErrors();
        const preset = buildPreset(options.getState());
        download(`planking-preset-${timestamp()}.json`, serializePreset(preset), 'application/json;charset=utf-8');
        setStatus('Preset downloaded.');
    });

    const needResult = (): PlankingResult | null => {
        const result = options.getResult();
        if (!result || !result.ok) {
            setStatus('Fix the input errors before exporting the table or the plank.');
            return null;
        }
        return result;
    };

    exportCsv?.addEventListener('click', () => {
        clearErrors();
        const result = needResult();
        if (!result) return;
        download(`planking-table-${timestamp()}.csv`, toCsv(result), 'text/csv;charset=utf-8');
        setStatus('Table downloaded.');
    });

    exportSvg?.addEventListener('click', () => {
        clearErrors();
        const result = needResult();
        if (!result) return;
        const content = `<?xml version="1.0" encoding="UTF-8"?>\n${plankSvgDocument(result, A4_LANDSCAPE, axis)}`;
        download(`planking-plank-1to1-${timestamp()}.svg`, content, 'image/svg+xml;charset=utf-8');
        setStatus(
            axis === 'surface'
                ? 'Plank SVG (1:1) downloaded, stations along the hull surface.'
                : 'Plank SVG (1:1) downloaded, stations along the keel.',
        );
    });

    printButton?.addEventListener('click', () => {
        clearErrors();
        const result = needResult();
        if (!result) return;
        document.querySelector('.pk-print-root')?.remove();
        document.getElementById('pk-print-style')?.remove();

        const printRoot = document.createElement('div');
        printRoot.className = 'pk-print-root';
        printRoot.setAttribute('aria-hidden', 'true');
        const stations = stationAxis(result, axis);
        for (const tile of printTiles(stations.total)) {
            const page = document.createElement('div');
            page.className = 'pk-print-page';
            page.innerHTML = printPageSvg(result, tile, A4_LANDSCAPE, axis);
            printRoot.append(page);
        }

        // Размер бумаги задаётся только на время печати планки, иначе он
        // менял бы и обычную печать страницы.
        const style = document.createElement('style');
        style.id = 'pk-print-style';
        style.textContent = '@page { size: A4 landscape; margin: 0; }';
        document.head.append(style);
        document.body.append(printRoot);
        document.body.classList.add('pk-printing');

        printSession += 1;
        const session = printSession;
        const cleanup = (): void => {
            if (session !== printSession) return;
            document.body.classList.remove('pk-printing');
            style.remove();
            printRoot.remove();
        };
        window.addEventListener('afterprint', cleanup, { once: true });

        setStatus('Print dialog: choose A4, 100% scale, no fit-to-page.');
        window.setTimeout(() => window.print(), 60);
    });

    return {
        restore() {
            const saved = loadSavedSession(storage);
            if (!saved) {
                note(null);
                return null;
            }
            note(saved.savedAt);
            const time = saved.savedAt ? clock(saved.savedAt) : '';
            if (localNote) {
                localNote.textContent = time
                    ? `Restored the session saved at ${time}.`
                    : 'Restored the last saved session.';
            }
            return saved.state;
        },
        scheduleSave(state) {
            pendingState = state;
            if (saveTimer !== null) return;
            saveTimer = window.setTimeout(flushSave, 600);
        },
        sync(result) {
            const ready = Boolean(result?.ok);
            for (const button of [exportCsv, exportSvg, printButton]) {
                if (!button) continue;
                button.disabled = !ready;
                button.title = ready ? '' : 'Available when the calculation has no errors.';
            }
            applyAxis();
        },
    };
}
