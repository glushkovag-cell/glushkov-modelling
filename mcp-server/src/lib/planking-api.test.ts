import { afterEach, describe, expect, it, vi } from "vitest";

process.env.MCP_API_KEY ??= "test-key";
process.env.WP_GRAPHQL_URL ??= "https://cms.example.test/graphql";
process.env.CMS_GALLERY_URL ??= "https://cms.example.test/gallery";
process.env.PLANKING_API_BASE_URL = "https://planking.example.test/";

const { PlankingApiError, calculatePlanking, describePlankingApiError, getPlankingMeta, getPlankingTemplate } =
  await import("./planking-api.js");

afterEach(() => vi.unstubAllGlobals());

function stubFetch(status: number, body: unknown) {
  const fetchMock = vi.fn(async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("planking API client", () => {
  it("reads meta from the configured base URL", async () => {
    const fetchMock = stubFetch(200, { apiVersion: "1", algorithmVersion: "1.0.0" });
    const meta = await getPlankingMeta();
    expect(meta.algorithmVersion).toBe("1.0.0");
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe("https://planking.example.test/api/planking/v1/meta");
  });

  it("posts the body to calculate and template", async () => {
    const fetchMock = stubFetch(200, { ok: true });
    await calculatePlanking({ input: { frameCount: 3 } });
    await getPlankingTemplate({ csv: "x", axis: "surface" });
    const [calcUrl, calcInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const [tplUrl, tplInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(calcUrl).toMatch(/\/api\/planking\/v1\/calculate$/);
    expect(JSON.parse(String(calcInit.body))).toEqual({ input: { frameCount: 3 } });
    expect(tplUrl).toMatch(/\/api\/planking\/v1\/template$/);
    expect(JSON.parse(String(tplInit.body))).toEqual({ csv: "x", axis: "surface" });
  });

  it("turns Worker errors into PlankingApiError with fields and details", async () => {
    stubFetch(422, {
      error: {
        code: "PLANKING_INVALID",
        message: "bad",
        fields: ["plankWidth"],
        details: [{ severity: "error", code: "plank_width_invalid", message: "w > 0", field: "plankWidth" }],
      },
    });
    const error = await getPlankingTemplate({ input: {} }).catch((e) => e);
    expect(error).toBeInstanceOf(PlankingApiError);
    expect(error.code).toBe("PLANKING_INVALID");
    expect(error.status).toBe(422);
    expect(describePlankingApiError(error)).toContain("plank_width_invalid (plankWidth)");
  });

  it("reports invalid JSON and network failures", async () => {
    stubFetch(200, "not json");
    await expect(getPlankingMeta()).rejects.toMatchObject({ code: "BAD_RESPONSE" });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    await expect(getPlankingMeta()).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  });
});
