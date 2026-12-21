import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { errorResult, jsonResult } from "../lib/tool-result.js";
import { PlankingApiError, describePlankingApiError, getPlankingMeta } from "../lib/planking-api.js";
import { toolArgumentsFromInput } from "../lib/planking-input.js";

const WORKFLOW = [
  "1. Measure the girth of the first frame, the last frame and the midship (more frames improve accuracy) from the keel rabbet to the top plank line.",
  "2. Call calculate_planking with frameCount, plankWidth, midshipIndex and measurements (frame, girth). Add spacings, hullLength, stemToFirst and lastToStern when known.",
  "3. Read summary.plankCount (planks per side), the table widths and the issues; stealer and drop-plank suggestions are in summary and row notes.",
  "4. Call get_planking_plank_template with the same arguments for a 1:1 SVG template of one plank; print it at 100% and check the control ruler.",
  "5. Return the preset to the user: saved as a .json file it opens with Import on the calculator page.",
];

export function registerGetPlankingCalculatorGuide(server: McpServer): void {
  server.registerTool(
    "get_planking_calculator_guide",
    {
      title: "Get planking width calculator guide",
      description:
        "Read-only. Explains the hull planking width calculator of glushkov-modelling.com (/tools/planking-calculator): how to measure frame girths, " +
        "the formulas (plank count N = ceil(midship girth / plank width), width at frame i = girth_i / N, taper = plank width − width), " +
        "limits (3–60 frames), rounding, default hull constants (kH, a, b, minWidth), template axes, table columns, issue codes and " +
        "exampleArguments — the page's demonstration hull ready to pass to calculate_planking. Call it before the first calculation.",
      inputSchema: {},
    },
    async () => {
      try {
        const meta = await getPlankingMeta();
        const exampleInput = meta.exampleInput as Parameters<typeof toolArgumentsFromInput>[0] | undefined;
        return jsonResult({
          ...meta,
          workflow: WORKFLOW,
          exampleArguments: exampleInput ? toolArgumentsFromInput(exampleInput) : undefined,
          tools: {
            calculate_planking: "Table of plank widths per frame, plank count, issues, a preset for the page and optional CSV.",
            get_planking_plank_template: "1:1 SVG template of one plank along the keel or along the hull surface.",
          },
        });
      } catch (error) {
        if (error instanceof PlankingApiError) return errorResult(describePlankingApiError(error));
        throw error;
      }
    },
  );
}
