#!/usr/bin/env node
/**
 * Сводка использования инструментов MCP по журналу `tool_call`
 * (src/lib/usage-log.ts).
 *
 * Читает логи PM2 (по умолчанию ~/.pm2/logs/mcp-server-out*.log, включая
 * ротированные .gz) или файлы/stdin и печатает по каждому инструменту:
 * число вызовов, долю is_error, p50/p95/max длительности и самые частые
 * значения записываемых аргументов.
 *
 * Использование:
 *   node scripts/mcp-usage-report.mjs [--since 2026-12-01] [--until 2026-12-31]
 *                                     [--top 5] [--json] [файлы…]
 *   pm2 logs mcp-server --raw --nostream --lines 100000 | node scripts/mcp-usage-report.mjs -
 *
 * --since / --until — даты или ISO-время (UTC); --until не включает границу.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import zlib from "node:zlib";

const MARKER = '{"event":"tool_call"';

function parseArgs(argv) {
    const options = { since: null, until: null, top: 5, json: false, files: [] };

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === "--since") options.since = Date.parse(argv[++i]);
        else if (arg === "--until") options.until = Date.parse(argv[++i]);
        else if (arg === "--top") options.top = Number.parseInt(argv[++i], 10);
        else if (arg === "--json") options.json = true;
        else if (arg === "--help" || arg === "-h") options.help = true;
        else options.files.push(arg);
    }

    for (const key of ["since", "until"]) {
        if (Number.isNaN(options[key])) {
            throw new Error(`Invalid --${key} value`);
        }
    }
    if (!Number.isInteger(options.top) || options.top < 0) {
        throw new Error("Invalid --top value");
    }

    return options;
}

function defaultFiles() {
    const dir = path.join(os.homedir(), ".pm2", "logs");
    if (!fs.existsSync(dir)) return [];
    return fs
        .readdirSync(dir)
        .filter((name) => /^mcp-server-out.*\.log(\.gz)?$/.test(name))
        .map((name) => path.join(dir, name))
        .sort();
}

function openStream(file) {
    if (file === "-") return process.stdin;
    const stream = fs.createReadStream(file);
    return file.endsWith(".gz") ? stream.pipe(zlib.createGunzip()) : stream;
}

/** Достаёт запись из строки лога; PM2 может добавлять префикс со временем. */
export function parseLine(line) {
    const start = line.indexOf(MARKER);
    if (start === -1) return null;
    try {
        const record = JSON.parse(line.slice(start));
        return typeof record.tool === "string" ? record : null;
    } catch {
        return null;
    }
}

function percentile(sorted, p) {
    if (sorted.length === 0) return 0;
    const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[Math.max(0, index)];
}

export function summarize(records, { top = 5 } = {}) {
    const byTool = new Map();

    for (const record of records) {
        let entry = byTool.get(record.tool);
        if (!entry) {
            entry = { calls: 0, errors: 0, durations: [], args: new Map() };
            byTool.set(record.tool, entry);
        }
        entry.calls += 1;
        if (record.is_error) entry.errors += 1;
        if (typeof record.duration_ms === "number") entry.durations.push(record.duration_ms);

        for (const [key, value] of Object.entries(record.args ?? {})) {
            if (!entry.args.has(key)) entry.args.set(key, new Map());
            const counts = entry.args.get(key);
            const label = String(value);
            counts.set(label, (counts.get(label) ?? 0) + 1);
        }
    }

    const tools = [...byTool.entries()]
        .map(([tool, entry]) => {
            const sorted = entry.durations.sort((a, b) => a - b);
            const topArgs = {};
            for (const [key, counts] of entry.args) {
                topArgs[key] = [...counts.entries()]
                    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                    .slice(0, top)
                    .map(([value, count]) => ({ value, count }));
            }
            return {
                tool,
                calls: entry.calls,
                errors: entry.errors,
                error_rate: entry.calls ? entry.errors / entry.calls : 0,
                p50_ms: percentile(sorted, 50),
                p95_ms: percentile(sorted, 95),
                max_ms: sorted.at(-1) ?? 0,
                top_args: topArgs,
            };
        })
        .sort((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool));

    const timestamps = records.map((r) => Date.parse(r.ts)).filter((t) => !Number.isNaN(t));

    return {
        total_calls: records.length,
        from: timestamps.length ? new Date(Math.min(...timestamps)).toISOString() : null,
        to: timestamps.length ? new Date(Math.max(...timestamps)).toISOString() : null,
        tools,
    };
}

function printText(report) {
    console.log(`Вызовов: ${report.total_calls}  период: ${report.from ?? "—"} … ${report.to ?? "—"}\n`);
    if (report.tools.length === 0) return;

    const header = ["tool", "calls", "share", "errors", "p50 ms", "p95 ms", "max ms"];
    const rows = report.tools.map((t) => [
        t.tool,
        String(t.calls),
        `${((t.calls / report.total_calls) * 100).toFixed(1)}%`,
        `${(t.error_rate * 100).toFixed(1)}%`,
        String(t.p50_ms),
        String(t.p95_ms),
        String(t.max_ms),
    ]);
    const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
    const format = (cells) =>
        cells.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join("  ");

    console.log(format(header));
    console.log(widths.map((w) => "-".repeat(w)).join("  "));
    rows.forEach((row) => console.log(format(row)));

    const withArgs = report.tools.filter((t) => Object.keys(t.top_args).length > 0);
    if (withArgs.length > 0) {
        console.log("\nЧастые значения аргументов:");
        for (const t of withArgs) {
            console.log(`  ${t.tool}`);
            for (const [key, values] of Object.entries(t.top_args)) {
                const list = values.map((v) => `${v.value} (${v.count})`).join(", ");
                console.log(`    ${key}: ${list}`);
            }
        }
    }
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
        console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("*/")[0]);
        return;
    }

    const files = options.files.length > 0 ? options.files : defaultFiles();
    if (files.length === 0) {
        console.error("No log files found. Pass files explicitly or '-' for stdin.");
        process.exit(66);
    }

    const records = [];
    for (const file of files) {
        const rl = readline.createInterface({ input: openStream(file), crlfDelay: Infinity });
        for await (const line of rl) {
            const record = parseLine(line);
            if (!record) continue;
            const ts = Date.parse(record.ts);
            if (options.since !== null && !(ts >= options.since)) continue;
            if (options.until !== null && !(ts < options.until)) continue;
            records.push(record);
        }
    }

    const report = summarize(records, { top: options.top });
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else printText(report);
}

if (import.meta.url === `file://${process.argv[1]}`) {
    main().catch((error) => {
        console.error(error.message);
        process.exit(1);
    });
}
