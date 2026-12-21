import type { PlankingError } from '../core/errors';

const CONTENT_TYPE = 'application/json; charset=utf-8';

export function jsonResponse(
  body: unknown,
  status: number,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': CONTENT_TYPE, ...headers },
  });
}

export function errorBody(
  code: string,
  message: string,
  requestId: string,
  fields: readonly string[] = [],
  details: readonly unknown[] = [],
): Record<string, unknown> {
  const error: Record<string, unknown> = { code, message, fields };
  if (details.length > 0) error.details = details;
  return { error, requestId };
}

export function errorResponse(
  error: PlankingError,
  requestId: string,
  headers: Record<string, string> = {},
): Response {
  return jsonResponse(
    errorBody(error.code, error.message, requestId, error.fields, error.details),
    error.status,
    headers,
  );
}
