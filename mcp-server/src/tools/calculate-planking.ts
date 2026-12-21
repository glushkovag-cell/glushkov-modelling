import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { errorResult } from "../lib/tool-result.js";
import {
  PlankingApiError,
  calculatePlanking,
  describePlankingApiError,
  type PlankingCalculateResponse,
  type PlankingIssue,
} from "../lib/planking-api.js";
import {
  PlankingArgumentsError,
  buildPlankingRequest,
  plankingInputSchema,
  type PlankingToolArgs,
} from "../lib/planking-input.js";

const inputSchema = {
  ...plankingInputSchema,
  detail: z.enum(["table", "full"]).optional()
    .describe("table (default): summary, rounded table and issues. full: also the unrounded core result and the normalised input."),
  includePreset: z.boolean().optional()
    .describe("Include the preset (schema v2) the calculator page can import. Default true."),
  includeCsv: z.boolean().optional()
    .describe("Include the table as CSV in the page's export format. Default false."),
};

function issueLines(issues: PlankingIssue[]): string {
  return issues
    .map((issue) => {
      const where = [issue.field, issue.frameIndex !== undefined ? `frame ${issue.frameIndex}` : null]
        .filter(Boolean)
        .join(", ");
      return `- ${issue.severity} ${issue.code}${where ? ` (${where})` : ""}: ${issue.message}`;
    })
    .join("\n");
}

function invalidResult(data: PlankingCalculateResponse): CallToolResult {
  const errors = data.issues.filter((issue) => issue.severity === "error");
  return {
    isError: true,
    content: [
      {
        type: "text",
        text:
          `The planking calculation cannot be done: fix the input and call again.\n${issueLines(errors)}\n\n` +
          JSON.stringify({ ok: false, source: data.source, issues: data.issues, importNotes: data.importNotes }),
      },
    ],
  };
}

export function registerCalculatePlanking(server: McpServer): void {
  server.registerTool(
    "calculate_planking",
    {
      title: "Calculate hull plank widths",
      description:
        "Read-only calculation. Computes the planking of a model hull with the same core as glushkov-modelling.com/tools/planking-calculator: " +
        "plank count per side N = ceil(midship girth / plank width), plank width and taper at every frame, frame positions along the keel, " +
        "stealer and drop-plank suggestions, warnings. Give the hull as fields (frameCount, plankWidth, midshipIndex, measurements of frame girths in mm, " +
        "optional spacings and gaps), or as a preset JSON or CSV exported from the page (scalar fields then override imported values; a CSV has no plank width, so pass plankWidth with it). " +
        "Unmeasured frames are interpolated (PCHIP); spacings that are not given are distributed evenly. All lengths are mm of the model. " +
        "Invalid input returns isError with issue codes and fields. Call get_planking_calculator_guide first for measuring rules and an example.",
      inputSchema,
    },
    async (args) => {
      const { detail = "table", includePreset = true, includeCsv = false, ...hull } = args;
      let body;
      try {
        body = buildPlankingRequest(hull as PlankingToolArgs);
      } catch (error) {
        if (error instanceof PlankingArgumentsError) return errorResult(error.message);
        throw error;
      }
      if (includeCsv) body.include = ["csv"];

      let data: PlankingCalculateResponse;
      try {
        data = await calculatePlanking(body);
      } catch (error) {
        if (error instanceof PlankingApiError) return errorResult(describePlankingApiError(error));
        throw error;
      }

      if (!data.ok) return invalidResult(data);

      const output: Record<string, unknown> = {
        apiVersion: data.apiVersion,
        algorithmVersion: data.algorithmVersion,
        source: data.source,
        ok: true,
        summary: data.summary,
        table: data.table,
        issues: data.issues,
      };
      if (data.importNotes.length > 0) output.importNotes = data.importNotes;
      if (includePreset && data.preset) {
        output.preset = data.preset;
        output.presetHint = "Save preset as a .json file; Import on the calculator page restores the form.";
      }
      if (includeCsv && data.csv !== undefined) output.csv = data.csv;
      if (detail === "full") {
        output.input = data.input;
        output.result = data.result;
      }
      output.calculatorUrl = data.calculatorUrl;

      return { content: [{ type: "text", text: JSON.stringify(output) }] };
    },
  );
}
