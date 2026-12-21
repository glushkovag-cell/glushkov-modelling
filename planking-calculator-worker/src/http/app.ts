import { API_VERSION, MAX_BODY_BYTES, ROUTES, SITE_URL } from '../constants';
import { PlankingError, invalidParams } from '../core/errors';
import { metaOf } from '../core/meta';
import {
  PLANKING_ALGORITHM_VERSION,
  computePlanks,
  plankSvgDocument,
  stationAxis,
  toCsv,
  type PrintAxis,
} from '../core/planking';
import { summaryOf, tableOf } from '../core/report';
import { resolveRequest } from '../core/request';
import { corsHeaders } from './cors';
import { errorBody, errorResponse, jsonResponse } from './responses';

function requestIdOf(request: Request): string {
  const ray = request.headers.get('cf-ray');
  return ray && ray.trim() !== '' ? ray.trim() : crypto.randomUUID();
}

/**
 * Читает JSON-тело с ограничением размера. Content-Length проверяется до
 * чтения, фактическая длина — после: заголовок может отсутствовать при
 * chunked-передаче.
 */
async function readJsonBody(request: Request): Promise<unknown> {
  const tooLarge = () =>
    new PlankingError('BODY_TOO_LARGE', `Request body must not exceed ${MAX_BODY_BYTES} bytes.`);

  const declared = request.headers.get('content-length');
  if (declared !== null) {
    const bytes = Number(declared);
    if (Number.isFinite(bytes) && bytes > MAX_BODY_BYTES) throw tooLarge();
  }

  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw tooLarge();
  if (text.trim() === '') throw new PlankingError('BAD_JSON', 'Request body is empty.');

  try {
    return JSON.parse(text);
  } catch {
    throw new PlankingError('BAD_JSON', 'Request body is not valid JSON.');
  }
}

function axisOf(body: unknown): PrintAxis {
  const axis = (body as { axis?: unknown }).axis;
  if (axis === undefined || axis === 'keel') return 'keel';
  if (axis === 'surface') return 'surface';
  throw invalidParams("axis must be 'keel' or 'surface'.", ['axis']);
}

function includeCsvOf(body: unknown): boolean {
  const include = (body as { include?: unknown }).include;
  if (include === undefined) return false;
  if (!Array.isArray(include) || include.some((item) => item !== 'csv')) {
    throw invalidParams("include accepts only ['csv'].", ['include']);
  }
  return include.length > 0;
}

/** Обработчик всех маршрутов Worker. Вынесен из index.ts ради тестов. */
export async function handleRequest(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  const cors = corsHeaders(request.headers.get('origin'));
  const requestId = requestIdOf(request);

  const methodNotAllowed = (allowed: 'GET' | 'POST'): Response =>
    jsonResponse(
      errorBody('METHOD_NOT_ALLOWED', `Use ${allowed} for ${pathname}.`, requestId),
      405,
      { ...cors, allow: allowed },
    );

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }

  try {
    switch (pathname) {
      case ROUTES.health: {
        if (request.method !== 'GET') return methodNotAllowed('GET');
        return jsonResponse(
          { ok: true, apiVersion: API_VERSION, algorithmVersion: PLANKING_ALGORITHM_VERSION },
          200,
          cors,
        );
      }

      case ROUTES.meta: {
        if (request.method !== 'GET') return methodNotAllowed('GET');
        return jsonResponse(metaOf(SITE_URL), 200, cors);
      }

      case ROUTES.calculate: {
        if (request.method !== 'POST') return methodNotAllowed('POST');
        const body = await readJsonBody(request);
        const includeCsv = includeCsvOf(body);
        const resolved = resolveRequest(body);
        const result = computePlanks(resolved.input);
        return jsonResponse(
          {
            apiVersion: API_VERSION,
            algorithmVersion: PLANKING_ALGORITHM_VERSION,
            source: resolved.source,
            ok: result.ok,
            summary: summaryOf(result),
            table: tableOf(result),
            issues: result.issues,
            importNotes: resolved.notes,
            input: resolved.input,
            preset: resolved.preset,
            result,
            ...(includeCsv && result.ok ? { csv: toCsv(result) } : {}),
            calculatorUrl: `${SITE_URL}/tools/planking-calculator`,
          },
          200,
          cors,
        );
      }

      case ROUTES.template: {
        if (request.method !== 'POST') return methodNotAllowed('POST');
        const body = await readJsonBody(request);
        const axis = axisOf(body);
        const resolved = resolveRequest(body);
        const result = computePlanks(resolved.input);
        if (!result.ok) {
          const errors = result.issues.filter((issue) => issue.severity === 'error');
          throw new PlankingError(
            'PLANKING_INVALID',
            `The plank template needs a valid calculation: ${errors.map((issue) => issue.message).join(' ')}`,
            [...new Set(errors.flatMap((issue) => (issue.field ? [issue.field] : [])))],
            errors,
          );
        }
        const stations = stationAxis(result, axis);
        return jsonResponse(
          {
            apiVersion: API_VERSION,
            algorithmVersion: PLANKING_ALGORITHM_VERSION,
            axis: stations.axis,
            templateLengthMm: stations.total,
            keelLengthMm: result.hullExtent,
            surfaceFactor: stations.factor,
            stationsMm: result.frames.map((frame, i) => ({ frame: frame.index, positionMm: stations.positions[i]! })),
            plankCount: result.plankCount,
            plankWidthMm: result.plankWidth,
            svg: plankSvgDocument(result, undefined, axis),
            issues: result.issues,
            calculatorUrl: `${SITE_URL}/tools/planking-calculator`,
          },
          200,
          cors,
        );
      }

      default:
        return jsonResponse(errorBody('NOT_FOUND', `Unknown route: ${pathname}.`, requestId), 404, cors);
    }
  } catch (error) {
    if (error instanceof PlankingError) return errorResponse(error, requestId, cors);
    console.error(JSON.stringify({ event: 'planking_internal_error', requestId, message: String(error) }));
    return jsonResponse(errorBody('INTERNAL', 'Unexpected server error.', requestId), 500, cors);
  }
}
