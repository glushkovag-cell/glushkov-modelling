# Planking calculator worker

Cloudflare Worker для калькулятора ширины планки обшивки. Импортирует то же
чистое ядро, что и страница `/tools/planking-calculator`: `src/lib/planking/**`
из корня репозитория (кроме `storage.ts`). Формулы и константы не дублируются.
Состояния у Worker'а нет, данных он не хранит.

Прод-домен: `https://planking-api.glushkov-modelling.com` (Custom Domain
создаётся при первом деплое).

## Маршруты

| Метод | Путь | Назначение |
| --- | --- | --- |
| `GET` | `/api/planking/v1/health` | проверка Worker'а, `apiVersion`, `algorithmVersion` |
| `GET` | `/api/planking/v1/meta` | лимиты, замеры, формулы, округление, константы, оси шаблона, коды предупреждений, пример |
| `POST` | `/api/planking/v1/calculate` | таблица ширин, итог, предупреждения, пресет, CSV |
| `POST` | `/api/planking/v1/template` | шаблон рейки 1:1 в SVG |

CORS разрешён для сайта и локальной разработки (`src/http/cors.ts`).

## Тело запроса

Ровно один источник корпуса:

- `input` — `PlankingInput` ядра (`src/lib/planking/types.ts`);
- `preset` — пресет страницы (schema v2), объект или JSON-строка;
- `csv` — таблица, выгруженная со страницы.

С `preset` и `csv` можно передать `settings` — `frameCount`, `plankWidth`,
`midshipIndex`, `hullLength`, `stemToFirst`, `lastToStern`, `constants`;
они переопределяют импортированные значения (`null` очищает).

`/calculate` дополнительно принимает `include: ["csv"]`; `/template` — `axis`:
`keel` (по умолчанию, как на странице) или `surface`.

```json
{
  "input": {
    "frameCount": 11,
    "plankWidth": 5,
    "midshipIndex": 6,
    "measurements": [
      { "index": 1, "length": 62 },
      { "index": 6, "length": 88 },
      { "index": 11, "length": 70 }
    ]
  }
}
```

Ответ `/calculate`: `ok`, `summary` (число реек, ширина, длины, вставки,
drop-plank), `table` (`columns` + `rows`, округлено как на странице), `issues`,
`importNotes`, `input`, `preset`, неокруглённый `result`, `csv` и
`calculatorUrl`. Ошибки входа ядра приходят со статусом 200 и `ok: false`.

Ответ `/template`: `axis`, `templateLengthMm`, `keelLengthMm`, `surfaceFactor`,
`stationsMm`, `plankCount`, `plankWidthMm`, `svg`, `issues`. Без корректного
расчёта — 422 `PLANKING_INVALID` со списком ошибок в `error.details`.

## Ошибки

`{ "error": { "code", "message", "fields", "details?" }, "requestId" }`:
`BAD_JSON` 400, `NOT_FOUND` 404, `METHOD_NOT_ALLOWED` 405, `BODY_TOO_LARGE`
413 (64 КБ), `INVALID_PARAMS` / `INVALID_PRESET` / `INVALID_CSV` /
`PLANKING_INVALID` 422, `INTERNAL` 500. Больше 60 шпангоутов — 422.

## Разработка

```bash
npm ci
npm run typecheck
npm test
npx wrangler dev
```

Деплой — `.github/workflows/planking-worker-deploy.yml` при push в `main`
(изменения Worker'а или `src/lib/planking/**`), со smoke-тестами
health/meta/calculate/template/CORS. Версия алгоритма —
`PLANKING_ALGORITHM_VERSION` в `src/lib/planking/constants.ts`.
