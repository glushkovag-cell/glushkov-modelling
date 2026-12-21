import { config } from "./config.js";

/**
 * Клиент калькулятора ширины планки обшивки.
 *
 * Расчётное ядро — Cloudflare Worker planking-calculator-worker
 * (`https://planking-api.glushkov-modelling.com`), который импортирует то же
 * ядро src/lib/planking, что и страница /tools/planking-calculator. Формул и
 * коэффициентов здесь нет: MCP-сервер передаёт входы Worker'у и возвращает
 * его результат.
 */

const API_PREFIX = "/api/planking/v1";

/** Тело запроса Worker'а: ровно один из input | preset | csv. */
export interface PlankingRequestBody {
  input?: Record<string, unknown>;
  preset?: unknown;
  csv?: string;
  settings?: Record<string, unknown>;
  include?: string[];
  axis?: "keel" | "surface";
}

export interface PlankingIssue {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  frameIndex?: number;
  field?: string;
  [key: string]: unknown;
}

export interface PlankingCalculateResponse {
  apiVersion: string;
  algorithmVersion: string;
  source: "input" | "preset" | "csv";
  ok: boolean;
  summary: Record<string, unknown>;
  table: { columns: string[]; rows: unknown[][] };
  issues: PlankingIssue[];
  importNotes: unknown[];
  input: Record<string, unknown>;
  preset: Record<string, unknown> | null;
  result: Record<string, unknown>;
  csv?: string;
  calculatorUrl: string;
}

export interface PlankingTemplateResponse {
  apiVersion: string;
  algorithmVersion: string;
  axis: "keel" | "surface";
  templateLengthMm: number;
  keelLengthMm: number;
  surfaceFactor: number;
  stationsMm: Array<{ frame: number; positionMm: number; [key: string]: unknown }>;
  plankCount: number;
  plankWidthMm: number;
  svg: string;
  issues: PlankingIssue[];
  calculatorUrl?: string;
}

export type PlankingMeta = Record<string, unknown> & {
  apiVersion: string;
  algorithmVersion: string;
};

interface WorkerErrorBody {
  error?: { code?: unknown; message?: unknown; fields?: unknown; details?: unknown };
}

export class PlankingApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly fields: string[] = [],
    readonly details: unknown[] = [],
  ) {
    super(message);
    this.name = "PlankingApiError";
  }
}

async function requestJson<TResponse>(path: string, init: RequestInit, label: string): Promise<TResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.requestTimeoutMs);

  try {
    const response = await fetch(`${config.plankingApiBaseUrl}${API_PREFIX}${path}`, {
      ...init,
      signal: controller.signal,
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const error = (payload as WorkerErrorBody | null)?.error;
      const code = typeof error?.code === "string" ? error.code : `HTTP_${response.status}`;
      const message =
        typeof error?.message === "string"
          ? error.message
          : `Planking ${label} request returned HTTP ${response.status}`;
      const fields = Array.isArray(error?.fields)
        ? error.fields.filter((field): field is string => typeof field === "string")
        : [];
      const details = Array.isArray(error?.details) ? error.details : [];

      console.error(JSON.stringify({ event: "planking_api_error", label, status: response.status, code }));
      throw new PlankingApiError(code, message, response.status, fields, details);
    }

    if (payload === null || typeof payload !== "object") {
      throw new PlankingApiError("BAD_RESPONSE", `Planking ${label} response is not valid JSON.`, response.status);
    }

    return payload as TResponse;
  } catch (error) {
    if (error instanceof PlankingApiError) throw error;

    if (controller.signal.aborted) {
      console.error(JSON.stringify({ event: "planking_api_timeout", label, timeout_ms: config.requestTimeoutMs }));
      throw new PlankingApiError(
        "TIMEOUT",
        `Planking ${label} request timed out after ${config.requestTimeoutMs} ms`,
        0,
      );
    }

    console.error(JSON.stringify({
      event: "planking_api_unreachable",
      label,
      message: error instanceof Error ? error.message : String(error),
    }));
    throw new PlankingApiError("NETWORK_ERROR", `Planking ${label} source is unreachable.`, 0);
  } finally {
    clearTimeout(timeout);
  }
}

function post<T>(path: string, body: PlankingRequestBody, label: string): Promise<T> {
  return requestJson<T>(
    path,
    {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    label,
  );
}

/** Справка Worker'а: лимиты, методика замеров, формулы, константы, пример. */
export function getPlankingMeta(): Promise<PlankingMeta> {
  return requestJson<PlankingMeta>("/meta", { method: "GET", headers: { accept: "application/json" } }, "meta");
}

/** Расчёт таблицы ширин. ok:false (ошибки входа) приходит как 200 с issues. */
export function calculatePlanking(body: PlankingRequestBody): Promise<PlankingCalculateResponse> {
  return post<PlankingCalculateResponse>("/calculate", body, "calculate");
}

/** Шаблон рейки 1:1 в SVG. Ошибки входа — 422 PLANKING_INVALID. */
export function getPlankingTemplate(body: PlankingRequestBody): Promise<PlankingTemplateResponse> {
  return post<PlankingTemplateResponse>("/template", body, "template");
}

/** Текст ошибки API для ответа инструмента. */
export function describePlankingApiError(error: PlankingApiError): string {
  const lines = [`Planking calculator API error ${error.code}: ${error.message}`];
  if (error.fields.length > 0) lines.push(`Fields: ${error.fields.join(", ")}`);
  for (const detail of error.details.slice(0, 20)) {
    const issue = detail as Partial<PlankingIssue>;
    if (issue && typeof issue.code === "string") {
      lines.push(`- ${issue.code}${issue.field ? ` (${issue.field})` : ""}: ${issue.message ?? ""}`);
    }
  }
  return lines.join("\n");
}
