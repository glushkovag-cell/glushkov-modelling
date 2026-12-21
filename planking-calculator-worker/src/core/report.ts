/**
 * Ответ расчёта: полный результат ядра плюс таблица в том виде, в каком её
 * показывает страница и выгружает CSV (длины и x — 0,1 мм, w и t — 0,01 мм).
 * Округление делают те же функции format.ts, что и страница.
 */

import {
  formatLength,
  formatWidth,
  noteText,
  type PlankingResult,
} from './planking';

export const TABLE_COLUMNS = [
  'frame',
  'spacingMm',
  'spacingSource',
  'xMm',
  'girthMm',
  'source',
  'widthMm',
  'taperMm',
  'notes',
] as const;

export type TableRow = [
  number,
  number | null,
  'entered' | 'computed' | null,
  number,
  number,
  'measured' | 'interpolated',
  number,
  number,
  string,
];

function rounded(text: string): number {
  return Number(text);
}

/** Строки таблицы: шпангоут и сегмент вдоль киля после него (последний — без сегмента). */
export function tableOf(result: PlankingResult): { columns: typeof TABLE_COLUMNS; rows: TableRow[] } {
  const rows = result.frames.map((frame, i): TableRow => {
    const spacing = result.spacings[i];
    const notes = result.issues
      .filter((issue) => issue.frameIndex === frame.index && issue.severity !== 'info')
      .map(noteText)
      .join(' | ');
    return [
      frame.index,
      spacing ? rounded(formatLength(spacing.value)) : null,
      spacing ? spacing.source : null,
      rounded(formatLength(frame.x)),
      rounded(formatLength(frame.length)),
      frame.source,
      rounded(formatWidth(frame.width)),
      rounded(formatWidth(frame.taper)),
      notes,
    ];
  });
  return { columns: TABLE_COLUMNS, rows };
}

/** Итог, как в строке над таблицей страницы, плюс списки шпангоутов с советами. */
export function summaryOf(result: PlankingResult) {
  return {
    ok: result.ok,
    frameCount: result.frames.length,
    plankCount: result.plankCount,
    plankWidthMm: result.plankWidth,
    midshipIndex: result.midshipIndex,
    hullLengthMm: rounded(formatLength(result.hullLength)),
    hullLengthSource: result.hullLengthSource,
    stemGapMm: rounded(formatLength(result.stemGap)),
    sternGapMm: rounded(formatLength(result.sternGap)),
    hullExtentMm: rounded(formatLength(result.hullExtent)),
    measuredFrames: result.frames.filter((f) => f.source === 'measured').map((f) => f.index),
    narrowestWidthMm:
      result.frames.length > 0 ? rounded(formatWidth(Math.min(...result.frames.map((f) => f.width)))) : null,
    stealerFrames: result.frames
      .filter((f) => f.stealer)
      .map((f) => ({ frame: f.index, excessMm: rounded(formatWidth(f.stealer!.excess)), count: f.stealer!.count })),
    dropPlankFrames: result.frames
      .filter((f) => f.dropPlank)
      .map((f) => ({
        frame: f.index,
        count: f.dropPlank!.count,
        widthAfterDropMm: rounded(formatWidth(f.dropPlank!.widthAfterDrop)),
      })),
  };
}
