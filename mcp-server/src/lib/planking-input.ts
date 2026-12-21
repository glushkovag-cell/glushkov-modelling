import { z } from "zod";
import type { PlankingRequestBody } from "./planking-api.js";

/**
 * Аргументы MCP-инструментов калькулятора ширины планки и их перевод в тело
 * запроса Worker'а. Здесь только перекладка полей: проверку значений
 * (якорные замеры, диапазоны, суммы расстояний) выполняет ядро в Worker'е.
 *
 * Три способа задать корпус — как на странице /tools/planking-calculator:
 * поля формы, пресет JSON (кнопка «Сохранить пресет») или CSV-таблица.
 */

export const MAX_FRAMES = 60;

const mm = (what: string) => z.number().finite().describe(`${what}, mm of the model.`);

const constantsSchema = z
  .object({
    kH: z.number().finite().positive().optional().describe("L / G — hull length to midship half-girth. Default 4.47."),
    a: z.number().finite().positive().optional().describe("B / G — hull beam to half-girth. Default 1.65."),
    b: z.number().finite().positive().optional().describe("D / G — depth of hold to half-girth. Default 0.47."),
    minWidth: z.number().finite().positive().optional().describe("Minimum plank width, mm; narrower planks get a drop-plank suggestion. Default 2."),
  })
  .strict();

export const plankingInputSchema = {
  frameCount: z.number().int().min(3).max(MAX_FRAMES).optional()
    .describe("Number of frames n (3–60). Required unless preset or csv is given; with preset/csv it overrides the imported value."),
  plankWidth: z.number().finite().positive().optional()
    .describe("Width w of the available plank strip, mm. Required with fields and with csv (the page's CSV has no plank width); optional with preset, where it overrides the saved value."),
  midshipIndex: z.number().int().min(2).max(MAX_FRAMES - 1).optional()
    .describe("Index m of the midship (widest) frame, 1 < m < n. Required with fields; optional with preset (overrides the saved value) and with csv, where it defaults to the middle frame round((n + 1) / 2) — pass it when the midship is elsewhere."),
  measurements: z
    .array(z.object({
      frame: z.number().int().min(1).max(MAX_FRAMES).describe("Frame index, 1-based from the bow."),
      girth: mm("Girth along the frame from the keel rabbet to the top plank line"),
    }).strict())
    .max(MAX_FRAMES)
    .optional()
    .describe("Measured girths. First frame, last frame and the midship are required; the rest are interpolated (PCHIP). Fields mode only."),
  spacings: z
    .array(z.object({
      afterFrame: z.number().int().min(1).max(MAX_FRAMES - 1).describe("Spacing between frame afterFrame and afterFrame + 1."),
      spacing: mm("Distance along the keel between the two frames"),
    }).strict())
    .max(MAX_FRAMES - 1)
    .optional()
    .describe("Manually measured frame spacings. Omitted spacings are distributed evenly over the remaining hull length. Fields mode only."),
  hullLength: mm("Keel distance H from the first to the last frame").nullable().optional()
    .describe("Distance H along the keel from the first to the last frame, mm. Omit or null to estimate it from the midship girth (kH)."),
  stemToFirst: mm("Keel distance from the stem to the first frame").nullable().optional()
    .describe("Distance from the stem to frame 1, mm. Omit/null: one even spacing (or 0 when all spacings are given); 0: the hull ends at frame 1."),
  lastToStern: mm("Keel distance from the last frame to the sternpost").nullable().optional()
    .describe("Distance from the last frame to the sternpost, mm. Omit/null or 0: the hull ends at the last frame (transom)."),
  constants: constantsSchema.optional()
    .describe("Averaged hull constants. They affect only the hull-length estimate and reference values, not the plank count."),
  preset: z.union([z.string().min(1), z.record(z.string(), z.unknown())]).optional()
    .describe("A preset saved on the calculator page (schema v2), as a JSON object or its text. Other scalar fields override preset values."),
  csv: z.string().min(1).max(60_000).optional()
    .describe("A table exported from the calculator page (CSV with the page's header). The CSV holds frames, girths and spacings only: plankWidth is required, midshipIndex defaults to the middle frame, other scalar fields override imported values."),
};

export type PlankingToolArgs = {
  frameCount?: number;
  plankWidth?: number;
  midshipIndex?: number;
  measurements?: Array<{ frame: number; girth: number }>;
  spacings?: Array<{ afterFrame: number; spacing: number }>;
  hullLength?: number | null;
  stemToFirst?: number | null;
  lastToStern?: number | null;
  constants?: { kH?: number; a?: number; b?: number; minWidth?: number };
  preset?: string | Record<string, unknown>;
  csv?: string;
};

/** Ошибка сборки запроса — до обращения к Worker'у. */
export class PlankingArgumentsError extends Error {
  constructor(message: string, readonly fields: string[] = []) {
    super(message);
    this.name = "PlankingArgumentsError";
  }
}

const SETTING_KEYS = [
  "frameCount",
  "plankWidth",
  "midshipIndex",
  "hullLength",
  "stemToFirst",
  "lastToStern",
  "constants",
] as const;

/** Переводит аргументы инструмента в тело POST /calculate или /template. */
export function buildPlankingRequest(args: PlankingToolArgs): PlankingRequestBody {
  const hasPreset = args.preset !== undefined;
  const hasCsv = args.csv !== undefined;

  if (hasPreset && hasCsv) {
    throw new PlankingArgumentsError("Pass either preset or csv, not both.", ["preset", "csv"]);
  }

  if (hasPreset || hasCsv) {
    const conflicting = (["measurements", "spacings"] as const).filter((key) => args[key] !== undefined);
    if (conflicting.length > 0) {
      throw new PlankingArgumentsError(
        `${conflicting.join(" and ")} cannot be combined with ${hasPreset ? "preset" : "csv"}: the imported data already contains them.`,
        [...conflicting],
      );
    }
    const settings: Record<string, unknown> = {};
    for (const key of SETTING_KEYS) {
      if (args[key] !== undefined) settings[key] = args[key];
    }
    const body: PlankingRequestBody = hasPreset ? { preset: args.preset } : { csv: args.csv };
    if (Object.keys(settings).length > 0) body.settings = settings;
    return body;
  }

  const missing = (["frameCount", "plankWidth", "midshipIndex", "measurements"] as const).filter(
    (key) => args[key] === undefined,
  );
  if (missing.length > 0) {
    throw new PlankingArgumentsError(
      `Missing ${missing.join(", ")}. Give frameCount, plankWidth, midshipIndex and measurements, or pass a preset or csv from the calculator page.`,
      [...missing],
    );
  }

  const frameCount = args.frameCount as number;
  const spacings: Array<number | null> = new Array(frameCount - 1).fill(null);
  const seen = new Set<number>();
  for (const item of args.spacings ?? []) {
    if (item.afterFrame > frameCount - 1) {
      throw new PlankingArgumentsError(
        `spacings: afterFrame ${item.afterFrame} is outside 1..${frameCount - 1} for ${frameCount} frames.`,
        ["spacings"],
      );
    }
    if (seen.has(item.afterFrame)) {
      throw new PlankingArgumentsError(`spacings: afterFrame ${item.afterFrame} is given twice.`, ["spacings"]);
    }
    seen.add(item.afterFrame);
    spacings[item.afterFrame - 1] = item.spacing;
  }

  const input: Record<string, unknown> = {
    frameCount,
    plankWidth: args.plankWidth,
    midshipIndex: args.midshipIndex,
    measurements: (args.measurements ?? []).map((item) => ({ index: item.frame, length: item.girth })),
    spacings,
    hullLength: args.hullLength ?? null,
    stemToFirst: args.stemToFirst ?? null,
    lastToStern: args.lastToStern ?? null,
  };
  if (args.constants !== undefined) input.constants = { ...args.constants };
  return { input };
}

/** Обратное преобразование входа ядра в аргументы инструмента — для примеров в справке. */
export function toolArgumentsFromInput(input: {
  frameCount: number;
  plankWidth: number;
  midshipIndex: number;
  measurements: Array<{ index: number; length: number }>;
  spacings?: Array<number | null>;
  hullLength?: number | null;
  stemToFirst?: number | null;
  lastToStern?: number | null;
}): PlankingToolArgs {
  const args: PlankingToolArgs = {
    frameCount: input.frameCount,
    plankWidth: input.plankWidth,
    midshipIndex: input.midshipIndex,
    measurements: input.measurements.map((item) => ({ frame: item.index, girth: item.length })),
  };
  const spacings = (input.spacings ?? []).flatMap((value, i) =>
    typeof value === "number" ? [{ afterFrame: i + 1, spacing: value }] : [],
  );
  if (spacings.length > 0) args.spacings = spacings;
  if (typeof input.hullLength === "number") args.hullLength = input.hullLength;
  if (typeof input.stemToFirst === "number") args.stemToFirst = input.stemToFirst;
  if (typeof input.lastToStern === "number") args.lastToStern = input.lastToStern;
  return args;
}
