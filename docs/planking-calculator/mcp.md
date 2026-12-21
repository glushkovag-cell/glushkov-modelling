# MCP-инструменты калькулятора ширины планки обшивки

Три read-only инструмента в MCP-сервере (`mcp-server/`) повторяют страницу
[/tools/planking-calculator](https://www.glushkov-modelling.com/tools/planking-calculator).
Расчётное ядро — Cloudflare Worker `planking-calculator-worker`
(`https://planking-api.glushkov-modelling.com`), который импортирует
`src/lib/planking/**` сайта. В MCP нет ни формул, ни коэффициентов: MCP только
перекладывает аргументы в тело запроса Worker'а.

## Конфигурация

| Переменная | Значение по умолчанию | Назначение |
| --- | --- | --- |
| `PLANKING_API_BASE_URL` | `https://planking-api.glushkov-modelling.com` | базовый URL Worker'а |

Переменная попадает в `.env` на VPS через `mcp-deploy.yml`. Таймаут запроса —
`config.requestTimeoutMs`.

## Поток

```
get_planking_calculator_guide → calculate_planking → get_planking_plank_template
        (Worker /meta)            (Worker /calculate)      (Worker /template)
```

## get_planking_calculator_guide

Без параметров. Ответ Worker'а `/meta` (лимиты, методика замеров, формулы,
округление, константы по умолчанию и примеры kH, оси шаблона, колонки таблицы,
коды предупреждений) плюс `workflow` и `exampleArguments` — демонстрационный
корпус страницы (11 шпангоутов, рейка 5 мм) в формате аргументов
`calculate_planking`.

## calculate_planking

Корпус задаётся одним из трёх способов.

| Вход | Примечание |
| --- | --- |
| `frameCount`, `plankWidth`, `midshipIndex` | 3–60 шпангоутов; ширина рейки, мм; 1 < m < n |
| `measurements[]` | `{ frame, girth }`, мм; обязательны первый, последний и мидель |
| `spacings[]` | `{ afterFrame, spacing }` — расстояние между `afterFrame` и `afterFrame + 1`; остальные — расчётные |
| `hullLength`, `stemToFirst`, `lastToStern` | мм; `null` или отсутствие — как пустое поле на странице |
| `constants` | `kH`, `a`, `b`, `minWidth`; на число реек не влияют |
| `preset` | пресет страницы (schema v2), объект или текст |
| `csv` | таблица, выгруженная со страницы; ширины рейки в ней нет — `plankWidth` обязателен |
| `detail` | `table` (по умолчанию) или `full` — плюс неокруглённый `result` и `input` |
| `includePreset` | по умолчанию `true` |
| `includeCsv` | по умолчанию `false` |

С `preset`/`csv` скалярные поля уходят в `settings` и переопределяют
импортированные значения; `measurements` и `spacings` вместе с ними —
ошибка. `spacings` разворачиваются в массив длины `n − 1` с `null`.

CSV страницы содержит только шпангоуты, обхваты и расстояния, поэтому с `csv`
нужно передать `plankWidth` — без него Worker вернёт `plank_width_invalid`.
`midshipIndex` с `csv` по умолчанию — средний шпангоут `round((n + 1) / 2)`;
если мидель в другом месте, его надо указать. Пресет хранит оба значения,
и с `preset` они необязательны.

Ответ: `summary`, `table` (`columns` + `rows`, округлено как на странице),
`issues`, `importNotes`, `preset` (сохранить как `.json` → Import на странице),
`csv`, `calculatorUrl`. При ошибках входа — `isError: true`, список кодов
(`anchor_missing`, `plank_width_invalid`, …) с полем и шпангоутом.

## get_planking_plank_template

Те же аргументы корпуса плюс:

| Вход | Примечание |
| --- | --- |
| `axis` | `keel` (по умолчанию, как на странице) или `surface` — станции по длине борта (оценка) |
| `svgDelivery` | `resource` (по умолчанию) — встроенный ресурс `image/svg+xml`; `text` — SVG вторым текстовым блоком |

Первый блок — JSON: `templateLengthMm`, `keelLengthMm`, `surfaceFactor`,
`stationsMm`, `plankCount`, `plankWidthMm`, `issues`, `fileName`. Длины
(`templateLengthMm`, `keelLengthMm`, `stationsMm[].positionMm`) округлены до
0,1 мм, как `xMm` в таблице; SVG строит Worker по неокруглённым значениям. SVG — в
миллиметрах, печатать в масштабе 100% и проверить контрольную линейку 100 мм.

## Паритет с сайтом

`mcp-server/test/planking-parity.test.ts` сверяет вход ядра, построенный
страницей (`toInput` из `src/lib/planking/state.ts`), и вход, построенный MCP
из аргументов инструмента, а затем результаты `computePlanks`. Поэтому
`mcp-deploy.yml` запускается и при изменениях `src/lib/planking/**`.

## Ошибки

`PlankingApiError` с кодом контракта Worker'а (`INVALID_PARAMS`,
`INVALID_PRESET`, `INVALID_CSV`, `PLANKING_INVALID`, `BODY_TOO_LARGE`,
`TIMEOUT`, `NETWORK_ERROR`, …). Инструмент возвращает `isError: true` и текст
`Planking calculator API error CODE: message` с полями и кодами из
`error.details`. Ошибки аргументов (нет обязательных полей, `preset` вместе с
`csv`, `afterFrame` вне диапазона) отклоняются до запроса к Worker'у.
