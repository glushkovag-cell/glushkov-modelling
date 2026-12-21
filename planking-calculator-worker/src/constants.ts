/** Версия HTTP-контракта. Меняется только при ломающем изменении API. */
export const API_VERSION = '1';

/**
 * Лимит тела запроса. 60 шпангоутов с расстояниями — около 5 КБ JSON;
 * запас нужен для CSV-ведомости, выгруженной с сайта.
 */
export const MAX_BODY_BYTES = 64 * 1024;

export const ROUTES = {
  health: '/api/planking/v1/health',
  meta: '/api/planking/v1/meta',
  calculate: '/api/planking/v1/calculate',
  template: '/api/planking/v1/template',
} as const;

/** Страница калькулятора на сайте — ссылка в ответах API. */
export const SITE_URL = 'https://www.glushkov-modelling.com';
