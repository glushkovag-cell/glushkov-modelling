/**
 * Таблица калькулятора в CSV и обратно.
 *
 * Экспорт — полная ведомость шпангоутов (включая расчётные значения и
 * примечания), чтобы её можно было открыть в таблице и распечатать.
 *
 * Импорт — обмен данными, а не восстановление состояния: любое непустое
 * значение длины становится замером, непустое расстояние — введённым. Чтобы
 * круговой рейс «экспорт → импорт» не закреплял расчётные расстояния,
 * строки, помеченные в колонках источника как interpolated / computed,
 * пропускаются. Для точного восстановления состояния есть JSON-пресет.
 */

import { formatLength, formatWidth } from './format.ts';
import { MAX_FRAMES, MIN_FRAMES } from './state.ts';
import type { PlankingIssue, PlankingResult } from './types.ts';

export const CSV_HEADER = [
    'Frame',
    'Spacing, mm',
    'Spacing source',
    'x, mm',
    'Girth L, mm',
    'Width w, mm',
    'Taper t, mm',
    'Source',
    'Notes',
] as const;

function csvCell(value: string): string {
    return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** Примечание без префикса «Frame N:» — строка таблицы уже про этот шпангоут. */
export function noteText(issue: PlankingIssue): string {
    return issue.message.replace(/^Frame \d+:\s*/, '');
}

export function toCsv(result: PlankingResult): string {
    const lines = [CSV_HEADER.map(csvCell).join(',')];
    result.frames.forEach((frame, i) => {
        const spacing = result.spacings[i];
        const notes = result.issues
            .filter((issue) => issue.frameIndex === frame.index && issue.severity !== 'info')
            .map(noteText)
            .join(' | ');
        lines.push(
            [
                String(frame.index),
                spacing ? formatLength(spacing.value) : '',
                spacing ? spacing.source : '',
                formatLength(frame.x),
                formatLength(frame.length),
                formatWidth(frame.width),
                formatWidth(frame.taper),
                frame.source,
                notes,
            ]
                .map(csvCell)
                .join(','),
        );
    });
    return `\uFEFF${lines.join('\r\n')}\r\n`;
}

// --- Разбор --------------------------------------------------------------

export interface CsvError {
    /** Номер записи в файле, 1-based (заголовок — запись 1). */
    row: number;
    message: string;
}

export interface CsvImportData {
    /** Число шпангоутов после импорта: не меньше текущего. */
    frameCount: number;
    /** null — колонки нет, значения не трогаем. Иначе — полная замена. */
    lengths: Array<number | null> | null;
    spacings: Array<number | null> | null;
}

export interface CsvImportResult {
    ok: boolean;
    errors: CsvError[];
    notes: string[];
    data?: CsvImportData;
}

type ColumnKey = 'frame' | 'length' | 'spacing' | 'source' | 'spacingSource';

function classifyHeader(cell: string): ColumnKey | null {
    const header = cell.toLowerCase().replace(/\s+/g, ' ').trim();
    if (header === '') return null;
    if (header.includes('spacing source')) return 'spacingSource';
    if (header.includes('spacing')) return 'spacing';
    if (header.includes('girth') || header.includes('length')) return 'length';
    if (/^(frame|№|index)\b/.test(header) || header === 'no' || header === 'no.') return 'frame';
    if (/^source\b|^measured\b|^источник/.test(header)) return 'source';
    return null;
}

/** Число символов вне кавычек: запятые в заголовках не считаются. */
function countOutsideQuotes(text: string, char: string): number {
    let count = 0;
    let inQuotes = false;
    for (const current of text) {
        if (current === '"') inQuotes = !inQuotes;
        else if (!inQuotes && current === char) count += 1;
    }
    return count;
}

/** Разделитель полей по первой содержательной строке. */
function detectDelimiter(text: string): string {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    let line = '';
    for (const candidate of lines) {
        const trimmed = candidate.trim();
        if (trimmed === '' || trimmed.startsWith('#')) continue;
        line = candidate;
        break;
    }
    if (/^sep=.$/i.test(line.trim())) return line.trim().slice(4);
    const counts: Array<[string, number]> = [
        [';', countOutsideQuotes(line, ';')],
        ['\t', countOutsideQuotes(line, '\t')],
        [',', countOutsideQuotes(line, ',')],
    ];
    counts.sort((a, b) => b[1] - a[1]);
    return counts[0]![1] > 0 ? counts[0]![0] : ',';
}

/** RFC 4180-подобный разбор: кавычки, удвоенные кавычки, CRLF. */
function splitRows(text: string, delimiter: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let inQuotes = false;
    const source = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < source.length; i += 1) {
        const char = source[i]!;
        if (inQuotes) {
            if (char === '"') {
                if (source[i + 1] === '"') {
                    field += '"';
                    i += 1;
                } else {
                    inQuotes = false;
                }
            } else {
                field += char;
            }
            continue;
        }
        if (char === '"') {
            inQuotes = true;
        } else if (char === delimiter) {
            row.push(field);
            field = '';
        } else if (char === '\n' || char === '\r') {
            if (char === '\r' && source[i + 1] === '\n') i += 1;
            row.push(field);
            field = '';
            if (row.some((cell) => cell.trim() !== '')) rows.push(row);
            row = [];
        } else {
            field += char;
        }
    }
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
    return rows;
}

/** Число с точкой или запятой в качестве десятичного разделителя. */
function parseCsvNumber(raw: string): number {
    const text = raw.replace(/\s/g, '');
    if (text === '') return Number.NaN;
    const normalized = text.includes('.') ? text : text.replace(',', '.');
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(normalized)) return Number.NaN;
    return Number(normalized);
}

function isNumericCell(raw: string): boolean {
    return Number.isFinite(parseCsvNumber(raw));
}

function readColumns(header: readonly string[]): Partial<Record<ColumnKey, number>> {
    const columns: Partial<Record<ColumnKey, number>> = {};
    header.forEach((cell, i) => {
        const key = classifyHeader(cell);
        if (key && columns[key] === undefined) columns[key] = i;
    });
    return columns;
}

/**
 * Разбор CSV. Разделитель, порядок колонок и десятичный разделитель
 * определяются по файлу; заголовок необязателен.
 */
export function parseCsv(
    text: string,
    options: { frameCount: number; maxFrames?: number },
): CsvImportResult {
    const maxFrames = options.maxFrames ?? MAX_FRAMES;
    const errors: CsvError[] = [];
    const notes: string[] = [];

    if (text.trim() === '') {
        return { ok: false, errors: [{ row: 1, message: 'The file is empty.' }], notes };
    }

    const clean = text.replace(/^\uFEFF/, '');
    const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
    const sepMatch = /^sep=(.)$/i.exec(firstLine.trim());
    const delimiter = sepMatch ? sepMatch[1]! : detectDelimiter(clean);
    const body = sepMatch ? clean.slice(firstLine.length).replace(/^\r?\n/, '') : clean;

    const rows = splitRows(body, delimiter).filter((row) => !(row[0] ?? '').trim().startsWith('#'));
    if (rows.length === 0) {
        return { ok: false, errors: [{ row: 1, message: 'The file has no data rows.' }], notes };
    }

    const hasHeader = !isNumericCell(rows[0]![0] ?? '');
    const header = hasHeader ? rows[0]! : [];
    const dataRows = hasHeader ? rows.slice(1) : rows;
    const columns: Partial<Record<ColumnKey, number>> = hasHeader
        ? readColumns(header)
        : dataRows.some((row) => (row[2] ?? '').trim() !== '')
          ? { frame: 0, length: 1, spacing: 2 }
          : { frame: 0, length: 1 };

    if (columns.frame === undefined) {
        return { ok: false, errors: [{ row: 1, message: 'No frame column found.' }], notes };
    }
    if (columns.length === undefined && columns.spacing === undefined) {
        return {
            ok: false,
            errors: [{ row: 1, message: 'No girth or spacing column found.' }],
            notes,
        };
    }

    const lengths = new Map<number, number>();
    const spacings = new Map<number, number>();
    const spacingRows = new Map<number, number>();
    let maxFrame = 0;
    let skippedInterpolated = 0;
    let skippedComputed = 0;

    const firstRowNumber = hasHeader ? 2 : 1;

    dataRows.forEach((cells, i) => {
        const rowNumber = firstRowNumber + i;
        const cell = (key: ColumnKey): string => {
            const index = columns[key];
            return index === undefined ? '' : (cells[index] ?? '').trim();
        };
        const frameRaw = cell('frame');
        const frame = parseCsvNumber(frameRaw);
        if (!Number.isInteger(frame) || frame < 1) {
            if (frameRaw !== '') errors.push({ row: rowNumber, message: `Invalid frame number "${frameRaw}".` });
            return;
        }
        if (frame > maxFrames) {
            errors.push({ row: rowNumber, message: `Frame ${frame} is beyond the maximum of ${maxFrames}.` });
            return;
        }

        const lengthRaw = columns.length === undefined ? '' : cell('length');
        if (lengthRaw !== '') {
            const length = parseCsvNumber(lengthRaw);
            if (!Number.isFinite(length) || length <= 0) {
                errors.push({ row: rowNumber, message: `Girth at frame ${frame} must be a positive number.` });
            } else if (cell('source').toLowerCase() === 'interpolated') {
                skippedInterpolated += 1;
            } else if (lengths.has(frame)) {
                errors.push({ row: rowNumber, message: `Frame ${frame} is listed more than once.` });
            } else {
                lengths.set(frame, length);
                maxFrame = Math.max(maxFrame, frame);
            }
        }

        const spacingRaw = columns.spacing === undefined ? '' : cell('spacing');
        if (spacingRaw !== '') {
            const spacing = parseCsvNumber(spacingRaw);
            if (!Number.isFinite(spacing) || spacing <= 0) {
                errors.push({ row: rowNumber, message: `Spacing after frame ${frame} must be a positive number.` });
            } else if (cell('spacingSource').toLowerCase() === 'computed') {
                skippedComputed += 1;
            } else if (spacings.has(frame)) {
                errors.push({ row: rowNumber, message: `Spacing ${frame} is listed more than once.` });
            } else {
                spacings.set(frame, spacing);
                spacingRows.set(frame, rowNumber);
            }
        }
    });

    if (errors.length === 0 && lengths.size === 0 && spacings.size === 0) {
        errors.push({ row: 1, message: 'No girth or spacing values found.' });
    }
    if (errors.length > 0) return { ok: false, errors, notes };

    // Число шпангоутов задают замеры: расстояние не может «продлить» корпус.
    const frameCount = Math.max(Math.min(Math.max(options.frameCount, MIN_FRAMES), maxFrames), maxFrame);
    for (const [index, row] of spacingRows) {
        if (index > frameCount - 1) {
            errors.push({ row, message: `Spacing ${index} is beyond the last frame (${frameCount}).` });
        }
    }
    if (errors.length > 0) return { ok: false, errors, notes };
    if (frameCount > options.frameCount) notes.push(`Frame count increased to ${frameCount}.`);
    if (skippedInterpolated > 0) {
        notes.push(`${skippedInterpolated} interpolated girth(s) ignored; clear the Source cell to import a value as measured.`);
    }
    if (skippedComputed > 0) {
        notes.push(`${skippedComputed} computed spacing(s) ignored; enter the value to fix a spacing.`);
    }

    let importedLengths: Array<number | null> | null = null;
    if (columns.length !== undefined) {
        importedLengths = new Array<number | null>(frameCount).fill(null);
        for (const [index, value] of lengths) importedLengths[index - 1] = value;
    }
    let importedSpacings: Array<number | null> | null = null;
    if (columns.spacing !== undefined) {
        importedSpacings = new Array<number | null>(frameCount - 1).fill(null);
        for (const [index, value] of spacings) importedSpacings[index - 1] = value;
    }

    return {
        ok: true,
        errors: [],
        notes,
        data: { frameCount, lengths: importedLengths, spacings: importedSpacings },
    };
}
