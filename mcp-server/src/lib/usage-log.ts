import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/**
 * Журнал использования инструментов для аналитики.
 *
 * На каждый вызов инструмента пишется одна JSON-строка в stdout (её собирает
 * PM2 вместе с остальным выводом процесса):
 *
 *   {"event":"tool_call","ts":"…","tool":"list_builds","duration_ms":412,
 *    "is_error":false,"args":{"status":"completed","limit":20}}
 *
 * Сознательно НЕ пишется:
 * - ничего о клиенте (токен, azp, sub, User-Agent, IP);
 * - текст свободного ввода: `query`, `title`, `name` — только имя ключа;
 * - вложенные объекты и массивы — только имя ключа;
 * - отдельные события об отказах и ошибках: вызовы, отклонённые валидацией
 *   входных параметров до запуска обработчика, в журнал не попадают.
 */

/**
 * Аргументы, значения которых попадают в журнал. Все они — идентификаторы,
 * перечисления или числа с низкой кардинальностью. Аргумент вне списка
 * записывается в `args_keys` без значения.
 */
export const LOGGED_ARG_VALUES: ReadonlySet<string> = new Set([
    // Каталог моделей и галереи
    "buildName",
    "partNumber",
    "partSlug",
    "status",
    "manufacturer",
    "scale",
    "project",
    "match",
    // Уроки и таксономия
    "slug",
    "tag",
    "tagFacet",
    "category",
    "level",
    // Пагинация
    "limit",
    "offset",
    // Калькулятор канатов
    "basis",
    "threadId",
    "dtex",
    "threadsPerStrand",
    "targetDiameterMm",
    // Калькулятор такелажа
    "profileId",
    "profileVersion",
    "scaleDenominator",
    "detail",
    "includeTrace",
    "includeRules",
    "includeNotApplicable",
]);

/** Значения длиннее этого предела обрезаются — защита от аномального ввода. */
const MAX_VALUE_LENGTH = 64;

type LoggedValue = string | number | boolean;

export interface ToolCallRecord {
    event: "tool_call";
    ts: string;
    tool: string;
    duration_ms: number;
    is_error: boolean;
    args?: Record<string, LoggedValue>;
    args_keys?: string[];
}

export interface UsageLogOptions {
    enabled: boolean;
    write?: (line: string) => void;
    now?: () => number;
}

function loggableValue(value: unknown): LoggedValue | undefined {
    if (typeof value === "number") {
        return Number.isFinite(value) ? value : undefined;
    }

    if (typeof value === "boolean") {
        return value;
    }

    if (typeof value === "string") {
        return value.length > MAX_VALUE_LENGTH
            ? value.slice(0, MAX_VALUE_LENGTH)
            : value;
    }

    return undefined;
}

/** Делит аргументы на записываемые значения и имена ключей без значений. */
export function summarizeArgs(
    args: unknown,
): Pick<ToolCallRecord, "args" | "args_keys"> {
    if (!args || typeof args !== "object" || Array.isArray(args)) {
        return {};
    }

    const values: Record<string, LoggedValue> = {};
    const keysOnly: string[] = [];

    for (const [key, value] of Object.entries(args)) {
        if (value === undefined) {
            continue;
        }

        const logged = LOGGED_ARG_VALUES.has(key)
            ? loggableValue(value)
            : undefined;

        if (logged === undefined) {
            keysOnly.push(key);
        } else {
            values[key] = logged;
        }
    }

    return {
        ...(Object.keys(values).length > 0 ? { args: values } : {}),
        ...(keysOnly.length > 0 ? { args_keys: keysOnly.sort() } : {}),
    };
}

function defaultWrite(line: string): void {
    process.stdout.write(`${line}\n`);
}

/**
 * Подменяет `server.registerTool` так, чтобы каждый обработчик инструмента
 * был обёрнут замером времени и записью строки журнала. Вызывать до
 * регистрации инструментов. Сами инструменты не меняются.
 *
 * Ошибка записи журнала никогда не влияет на ответ инструмента.
 */
export function instrumentToolCalls(
    server: McpServer,
    options: UsageLogOptions,
): void {
    if (!options.enabled) {
        return;
    }

    const write = options.write ?? defaultWrite;
    const now = options.now ?? (() => performance.now());
    const original = server.registerTool.bind(server);

    const emit = (record: ToolCallRecord): void => {
        try {
            write(JSON.stringify(record));
        } catch {
            // Журнал не должен ломать вызов инструмента.
        }
    };

    // registerTool перегружен генериками; обёртка прозрачно передаёт
    // аргументы, поэтому достаточно нетипизированного вызова оригинала.
    const patched = (
        name: string,
        config: { inputSchema?: unknown },
        callback: (...params: unknown[]) => unknown,
    ) => {
        // SDK вызывает cb(args, extra), если inputSchema задан, иначе cb(extra).
        const hasArgs = config.inputSchema !== undefined;

        const wrapped = async (...params: unknown[]) => {
            const started = now();
            const ts = new Date().toISOString();
            const argSummary = hasArgs ? summarizeArgs(params[0]) : {};

            const record = (isError: boolean): ToolCallRecord => ({
                event: "tool_call",
                ts,
                tool: name,
                duration_ms: Math.round(now() - started),
                is_error: isError,
                ...argSummary,
            });

            try {
                const result = await callback(...params);
                const isError = Boolean(
                    result &&
                    typeof result === "object" &&
                    (result as { isError?: unknown }).isError === true,
                );
                emit(record(isError));
                return result;
            } catch (error) {
                emit(record(true));
                throw error;
            }
        };

        return (original as unknown as (...a: unknown[]) => unknown)(
            name,
            config,
            wrapped,
        );
    };

    (server as unknown as { registerTool: typeof patched }).registerTool = patched;
}
