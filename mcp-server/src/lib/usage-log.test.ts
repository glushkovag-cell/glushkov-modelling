import { describe, expect, it } from "vitest";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
    instrumentToolCalls,
    summarizeArgs,
    type ToolCallRecord,
} from "./usage-log.js";

async function connect(server: McpServer) {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "usage-log-test", version: "1.0.0" });
    await Promise.all([
        server.connect(serverTransport),
        client.connect(clientTransport),
    ]);
    return client;
}

function makeServer(lines: string[], enabled = true) {
    const server = new McpServer({ name: "t", version: "0" });
    let clock = 0;
    instrumentToolCalls(server, {
        enabled,
        write: (line) => lines.push(line),
        now: () => (clock += 5),
    });

    server.registerTool(
        "search_content",
        {
            inputSchema: {
                query: z.string(),
                limit: z.number().int().default(10),
            },
        },
        async () => ({ content: [{ type: "text", text: "ok" }] }),
    );

    server.registerTool(
        "list_rope_threads",
        { inputSchema: {} },
        async () => ({ content: [{ type: "text", text: "[]" }] }),
    );

    server.registerTool(
        "get_build_details",
        { inputSchema: { buildName: z.string() } },
        async () => ({ isError: true, content: [{ type: "text", text: "not found" }] }),
    );

    server.registerTool(
        "boom",
        { inputSchema: {} },
        async () => {
            throw new Error("upstream failed");
        },
    );

    return server;
}

describe("summarizeArgs", () => {
    it("keeps whitelisted scalar values and reduces the rest to key names", () => {
        expect(
            summarizeArgs({
                query: "rigging of a private sloop",
                title: "Planking",
                name: "Bounty",
                slug: "hull-planking",
                limit: 20,
                includeTrace: false,
                masts: [{ mastId: "main" }],
                profileId: { nested: true },
                status: undefined,
            }),
        ).toEqual({
            args: { slug: "hull-planking", limit: 20, includeTrace: false },
            args_keys: ["masts", "name", "profileId", "query", "title"],
        });
    });

    it("truncates long whitelisted strings", () => {
        const { args } = summarizeArgs({ slug: "x".repeat(200) });
        expect(args?.slug).toHaveLength(64);
    });

    it("returns nothing for empty or non-object input", () => {
        expect(summarizeArgs({})).toEqual({});
        expect(summarizeArgs(undefined)).toEqual({});
        expect(summarizeArgs([1, 2])).toEqual({});
    });
});

describe("instrumentToolCalls", () => {
    it("writes one tool_call line per call without free-text values", async () => {
        const lines: string[] = [];
        const server = makeServer(lines);
        const client = await connect(server);

        await client.callTool({
            name: "search_content",
            arguments: { query: "secret personal text", limit: 3 },
        });

        expect(lines).toHaveLength(1);
        expect(lines[0]).not.toContain("secret personal text");

        const record = JSON.parse(lines[0]) as ToolCallRecord;
        expect(record).toMatchObject({
            event: "tool_call",
            tool: "search_content",
            duration_ms: 5,
            is_error: false,
            args: { limit: 3 },
            args_keys: ["query"],
        });
        expect(Number.isNaN(Date.parse(record.ts))).toBe(false);

        await client.close();
        await server.close();
    });

    it("omits args for tools without parameters", async () => {
        const lines: string[] = [];
        const server = makeServer(lines);
        const client = await connect(server);

        await client.callTool({ name: "list_rope_threads", arguments: {} });

        const record = JSON.parse(lines[0]) as ToolCallRecord;
        expect(record.tool).toBe("list_rope_threads");
        expect(record.args).toBeUndefined();
        expect(record.args_keys).toBeUndefined();

        await client.close();
        await server.close();
    });

    it("marks isError results and thrown handlers as is_error", async () => {
        const lines: string[] = [];
        const server = makeServer(lines);
        const client = await connect(server);

        await client.callTool({
            name: "get_build_details",
            arguments: { buildName: "unknown" },
        });
        const thrown = await client.callTool({ name: "boom", arguments: {} });

        expect(thrown.isError).toBe(true);
        expect(lines.map((line) => JSON.parse(line))).toEqual([
            expect.objectContaining({ tool: "get_build_details", is_error: true, args: { buildName: "unknown" } }),
            expect.objectContaining({ tool: "boom", is_error: true }),
        ]);

        await client.close();
        await server.close();
    });

    it("does not log calls rejected by input validation", async () => {
        const lines: string[] = [];
        const server = makeServer(lines);
        const client = await connect(server);

        await client.callTool({ name: "search_content", arguments: {} });
        expect(lines).toHaveLength(0);

        await client.close();
        await server.close();
    });

    it("writes nothing when disabled", async () => {
        const lines: string[] = [];
        const server = makeServer(lines, false);
        const client = await connect(server);

        await client.callTool({ name: "list_rope_threads", arguments: {} });
        expect(lines).toHaveLength(0);

        await client.close();
        await server.close();
    });

    it("never fails the tool call when writing the log fails", async () => {
        const server = new McpServer({ name: "t", version: "0" });
        instrumentToolCalls(server, {
            enabled: true,
            write: () => {
                throw new Error("stdout closed");
            },
        });
        server.registerTool(
            "list_rope_threads",
            { inputSchema: {} },
            async () => ({ content: [{ type: "text", text: "[]" }] }),
        );
        const client = await connect(server);

        const result = await client.callTool({ name: "list_rope_threads", arguments: {} });
        expect(result.isError).toBeFalsy();

        await client.close();
        await server.close();
    });
});
