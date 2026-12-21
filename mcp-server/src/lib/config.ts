/**
 * Централизованная загрузка и валидация конфигурации из переменных окружения.
 * Запускать процесс с --env-file=.env (Node.js >=20.6) либо через PM2 node-args.
 */

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === "") {
    throw new Error(`Required environment variable is missing: ${name}`);
  }
  return value;
}

function optionalEnv(name: string, fallback: string): string {
  const value = process.env[name];
  return value && value.trim() !== "" ? value : fallback;
}

export const config = {
  host: optionalEnv("HOST", "127.0.0.1"),
  port: Number(optionalEnv("PORT", "4322")),

  mcpApiKey: requireEnv("MCP_API_KEY"),

  // OAuth 2.1 для параллельного /mcp-oauth.
  // Пустые значения разрешены до включения OAuth в production.
  oauthIssuer: optionalEnv("OAUTH_ISSUER", "").replace(/\/$/, ""),
  oauthJwksUri: optionalEnv("OAUTH_JWKS_URI", ""),
  oauthAudience: optionalEnv("OAUTH_AUDIENCE", ""),
  oauthRequiredScope: optionalEnv("OAUTH_REQUIRED_SCOPE", "content:read"),
  oauthResourceMetadataUri: optionalEnv("OAUTH_RESOURCE_METADATA_URI", ""),

  // Запросы с заголовком Origin разрешены только для перечисленных источников.
  // Пустой список — fail closed: браузерные Origin отклоняются, а обращения
  // server-to-server (без Origin) продолжают работать.
  allowedOrigins: optionalEnv("MCP_ALLOWED_ORIGINS", "")
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0),

  wpGraphqlUrl: requireEnv("WP_GRAPHQL_URL"),
  // Заголовок X-GraphQL-Secret — та же защита, что использует Astro-сайт (src/lib/wordpress.ts).
  // Без него эндпоинт возвращает 404 (Cloudflare/WAF).
  wpGraphqlSecret: optionalEnv("WP_GRAPHQL_SECRET", ""),
  wpReadonlyUsername: optionalEnv("WP_READONLY_USERNAME", ""),
  wpReadonlyAppPassword: optionalEnv("WP_READONLY_APP_PASSWORD", ""),

  // Корневой каталог галереи на файловой системе VPS (см. Этап 0/1: подтверждён доступ пользователя deploy).
  galleryManifestPath: optionalEnv("GALLERY_MANIFEST_PATH", "/var/www/cms/gallery"),

  // Публичный базовый URL, по которому /var/www/cms/gallery раздаётся веб-сервером
  // (та же переменная, что использует Astro-сайт в src/lib/gallery.ts) — нужен,
  // чтобы строить рабочие ссылки на изображения, а не голые относительные пути.
  cmsGalleryUrl: requireEnv("CMS_GALLERY_URL").replace(/\/$/, ""),

  // Базовый URL JSON API калькулятора канатов (Cloudflare Worker).
  // Вынесен в переменную, чтобы можно было проверить новые версии Worker
  // до переключения production и чтобы тесты не ходили в сеть.
  ropeApiBaseUrl: optionalEnv(
    "ROPE_API_BASE_URL",
    "https://api.glushkov-modelling.com",
  ).replace(/\/$/, ""),

  // Базовый URL JSON API калькулятора толщин такелажа (Cloudflare Worker
  // rigging-calculator-worker). Тот же Worker вызывает страница
  // /tools/rigging-diameters, поэтому расчёты в MCP и на сайте совпадают.
  riggingApiBaseUrl: optionalEnv(
    "RIGGING_API_BASE_URL",
    "https://rigging-api.glushkov-modelling.com",
  ).replace(/\/$/, ""),

  // Базовый URL JSON API калькулятора ширины планки обшивки (Cloudflare
  // Worker planking-calculator-worker). Worker импортирует ядро страницы
  // /tools/planking-calculator, поэтому расчёты в MCP и на сайте совпадают.
  plankingApiBaseUrl: optionalEnv(
    "PLANKING_API_BASE_URL",
    "https://planking-api.glushkov-modelling.com",
  ).replace(/\/$/, ""),

  // Журнал вызовов инструментов для аналитики (src/lib/usage-log.ts).
  // По умолчанию включён; MCP_USAGE_LOG=off отключает запись без правки кода.
  usageLogEnabled: optionalEnv("MCP_USAGE_LOG", "on").trim().toLowerCase() !== "off",

  // Лимиты по умолчанию для read-only инструментов
  defaultResponseLimit: 50,
  requestTimeoutMs: 8000,
} as const;
