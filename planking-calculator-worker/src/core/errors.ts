/** Единый формат ошибок API калькулятора ширины планки. */
export const ERROR_STATUS = {
  BAD_JSON: 400,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  BODY_TOO_LARGE: 413,
  INVALID_PARAMS: 422,
  INVALID_PRESET: 422,
  INVALID_CSV: 422,
  PLANKING_INVALID: 422,
  INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

export class PlankingError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly fields: readonly string[];
  /** Подробности: ошибки пресета по путям, строки CSV, сообщения ядра. */
  readonly details: readonly unknown[];

  constructor(
    code: ErrorCode,
    message: string,
    fields: readonly string[] = [],
    details: readonly unknown[] = [],
  ) {
    super(message);
    this.name = 'PlankingError';
    this.code = code;
    this.status = ERROR_STATUS[code];
    this.fields = fields;
    this.details = details;
  }
}

export function invalidParams(message: string, fields: readonly string[] = []): PlankingError {
  return new PlankingError('INVALID_PARAMS', message, fields);
}
