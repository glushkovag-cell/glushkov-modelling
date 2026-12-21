import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { errorResult } from "../lib/tool-result.js";
import {
  PlankingApiError,
  describePlankingApiError,
  getPlankingTemplate,
  type PlankingTemplateResponse,
} from "../lib/planking-api.js";
import {
  PlankingArgumentsError,
  buildPlankingRequest,
  plankingInputSchema,
  type PlankingToolArgs,
} from "../lib/planking-input.js";

const inputSchema = {
  ...plankingInputSchema,
  axis: z.enum(["keel", "surface"]).optional()
    .describe("keel (default): frame stations at their keel positions, as on the page. surface: stations stretched to the hull-surface length (estimate)."),
  svgDelivery: z.enum(["resource", "text"]).optional()
    .describe("resource (default): the SVG as an embedded image/svg+xml resource. text: the SVG markup as a second text block, for clients without resource support."),
};

/** Длины в сводке — до 0,1 мм, как `xMm` в таблице; SVG остаётся неокруглённым. */
const roundMm = (value: number): number => Math.round(value * 10) / 10;

export function registerGetPlankingPlankTemplate(server: McpServer): void {
  server.registerTool(
    "get_planking_plank_template",
    {
      title: "Get 1:1 plank template",
      description:
        "Read-only. Builds the 1:1 SVG template of one plank, the same drawing the calculator page prints: plank outline with its width at every frame station, " +
        "stem and stern ends, labels and a 100 mm control ruler. Takes the same hull arguments as calculate_planking plus axis (keel | surface). " +
        "The SVG uses millimetre units; print at 100% scale and check the ruler. Returns a short summary (template length, stations) and the SVG.",
      inputSchema,
    },
    async (args) => {
      const { axis = "keel", svgDelivery = "resource", ...hull } = args;
      let body;
      try {
        body = buildPlankingRequest(hull as PlankingToolArgs);
      } catch (error) {
        if (error instanceof PlankingArgumentsError) return errorResult(error.message);
        throw error;
      }
      body.axis = axis;

      let data: PlankingTemplateResponse;
      try {
        data = await getPlankingTemplate(body);
      } catch (error) {
        if (error instanceof PlankingApiError) return errorResult(describePlankingApiError(error));
        throw error;
      }

      const { svg, ...summary } = data;
      const fileName = `plank-template-${axis}-${Math.round(data.templateLengthMm)}mm.svg`;
      const text = JSON.stringify({
        ...summary,
        templateLengthMm: roundMm(data.templateLengthMm),
        keelLengthMm: roundMm(data.keelLengthMm),
        stationsMm: data.stationsMm.map((station) => ({ ...station, positionMm: roundMm(station.positionMm) })),
        fileName,
        printHint: "Save the SVG, print at 100% (no fit-to-page) and check that the control ruler measures 100 mm.",
      });

      if (svgDelivery === "text") {
        return { content: [{ type: "text", text }, { type: "text", text: svg }] };
      }
      return {
        content: [
          { type: "text", text },
          {
            type: "resource",
            resource: { uri: `planking://template/${fileName}`, mimeType: "image/svg+xml", text: svg },
          },
        ],
      };
    },
  );
}
